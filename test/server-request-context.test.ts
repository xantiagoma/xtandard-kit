/**
 * The framework context reaches `delegatedAuth`: each kit adapter attaches its context to the
 * request it hands the panel, so a principal the framework resolved (Elysia `derive`, Hono
 * `c.set`, Express `req.user`) is reused.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Elysia, t } from "elysia";
import express from "express";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { createPass } from "../src/adapters/elysia.ts";
import { toExpressMiddleware } from "../src/adapters/express.ts";
import { mountPanel } from "../src/adapters/hono.ts";
import { toNodeHandler } from "../src/adapters/node.ts";
import { requestContext, setRequestContext } from "../src/adapters/request-context.ts";
import type { Principal } from "../src/auth/contract.ts";
import { delegatedAuth } from "../src/auth/delegated.ts";
import { authenticate } from "../src/server/http.ts";
import { createPanelHandler } from "../src/server/panel.ts";

type WithUser = { user?: Principal | null };

/** A panel whose API answers with the principal the auth provider resolved. */
function whoamiPanel(auth: ReturnType<typeof delegatedAuth>, basePath = "/panel") {
  return createPanelHandler({
    title: "t",
    globalName: "__T__",
    basePath,
    api: async (request) => {
      const { principal } = await authenticate(request, { auth });
      return Response.json({ principal, adapter: requestContext(request)?.adapter ?? null });
    },
  });
}

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))),
  );
});

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("delegatedAuth gets the framework context", () => {
  it("Elysia: a principal from the parent's derive, on GET and on a rebuilt POST", async () => {
    const auth = delegatedAuth<WithUser>({ authenticate: (_request, ctx) => ctx?.user ?? null });
    const panel = whoamiPanel(auth);
    const { pass, plugin } = createPass({ prefix: "/panel", fetch: panel.fetch });
    const app = new Elysia()
      .derive(({ headers }) => ({ user: headers["x-user"] ? { id: headers["x-user"] } : null }))
      .use(
        new Elysia(plugin)
          .post("/api/items", pass, { body: t.Object({ name: t.String() }) })
          .all("/*", pass),
      );
    const get = await app.handle(
      new Request("http://localhost/panel/api/me", { headers: { "x-user": "u-ely" } }),
    );
    expect(await get.json()).toEqual({ principal: { id: "u-ely" }, adapter: "elysia" });
    const post = await app.handle(
      new Request("http://localhost/panel/api/items", {
        method: "POST",
        headers: { "x-user": "u-post", "content-type": "application/json" },
        body: '{"name":"x"}',
      }),
    );
    expect(await post.json()).toEqual({ principal: { id: "u-post" }, adapter: "elysia" });
  });

  it("Hono: c.get() of a value set by middleware before app.route()", async () => {
    type Env = { Variables: { user: Principal } };
    const auth = delegatedAuth<{ get(key: "user"): Principal | undefined }>({
      authenticate: (_request, c) => c?.get("user") ?? null,
    });
    const sub = mountPanel(new Hono(), whoamiPanel(auth).fetch);
    const app = new Hono<Env>()
      .use(async (c, next) => {
        c.set("user", { id: "u-hono" });
        await next();
      })
      .route("/", sub);
    const res = await app.request("/panel/api/me");
    expect(await res.json()).toEqual({ principal: { id: "u-hono" }, adapter: "hono" });
  });

  it("Express: req.user and req.res.locals from earlier middleware", async () => {
    type Req = { user?: Principal; res?: { locals: { user?: Principal } } };
    const auth = delegatedAuth<Req>({
      authenticate: (_request, req) => req?.user ?? req?.res?.locals.user ?? null,
    });
    const app = express();
    app.use((req, res, next) => {
      if (req.headers["x-locals"]) res.locals.user = { id: "u-locals" };
      else (req as Req).user = { id: "u-express" };
      next();
    });
    app.use("/panel", toExpressMiddleware(whoamiPanel(auth).fetch));
    const base = await listen(createServer(app));
    expect(await (await fetch(`${base}/panel/api/me`)).json()).toEqual({
      principal: { id: "u-express" },
      adapter: "express",
    });
    const locals = await fetch(`${base}/panel/api/me`, { headers: { "x-locals": "1" } });
    expect(await locals.json()).toEqual({ principal: { id: "u-locals" }, adapter: "express" });
  });

  it("Node: the IncomingMessage", async () => {
    const auth = delegatedAuth<{ headers: Record<string, string | string[] | undefined> }>({
      authenticate: (_request, req) => ({ id: `node:${String(req?.headers["x-user"])}` }),
    });
    const base = await listen(createServer(toNodeHandler(whoamiPanel(auth).fetch)));
    const res = await fetch(`${base}/panel/api/me`, { headers: { "x-user": "n1" } });
    expect(await res.json()).toEqual({ principal: { id: "node:n1" }, adapter: "node" });
  });

  it("no adapter: ctx and context are undefined; existing one-argument resolvers still work", async () => {
    const seen: unknown[] = [];
    const auth = delegatedAuth({
      authenticate: (_request, ctx, context) => {
        seen.push(ctx, context);
        return { id: "plain" };
      },
    });
    const res = await whoamiPanel(auth).fetch(new Request("http://h/panel/api/me"));
    expect(await res.json()).toEqual({ principal: { id: "plain" }, adapter: null });
    expect(seen).toEqual([undefined, undefined]);
    const legacy = delegatedAuth({
      authenticate: (request) => ({ id: new URL(request.url).host }),
    });
    expect(await legacy.authenticate(new Request("http://h/"))).toEqual({ id: "h" });
  });

  it("setRequestContext is shared through globalThis and returns the request", () => {
    const request = new Request("http://h/");
    expect(setRequestContext(request, { adapter: "custom", ctx: 1 })).toBe(request);
    const store = (globalThis as Record<symbol, WeakMap<Request, unknown>>)[
      Symbol.for("@xtandard/kit/request-context")
    ];
    expect(store?.get(request)).toEqual({ adapter: "custom", ctx: 1 });
    expect(requestContext(new Request("http://h/"))).toBeUndefined();
  });
});
