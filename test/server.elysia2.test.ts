/** createPass against Elysia 2.x (vitest aliases `elysia` to the `elysia-v2` dev dependency). */
import { Elysia, t } from "elysia";
import { describe, expect, it } from "vitest";
import { createPass } from "../src/adapters/elysia.ts";
import { requestContext } from "../src/adapters/request-context.ts";
import { delegatedAuth } from "../src/auth/delegated.ts";

const echo = async (request: Request): Promise<Response> =>
  Response.json({
    method: request.method,
    path: new URL(request.url).pathname,
    body: request.method === "GET" ? null : await request.text(),
    length: request.headers.get("content-length"),
  });

function app(prefix: string) {
  const { pass, raw, plugin } = createPass({ prefix, fetch: echo });
  // Elysia 2 takes (path, hook, handler).
  return new Elysia(plugin)
    .post("/api/items", { body: t.Object({ name: t.String() }) }, pass)
    .patch("/api/items/:id", { body: t.Object({ name: t.String() }) }, pass)
    .delete("/api/items/:id", { body: t.Optional(t.Object({ reason: t.String() })) }, pass)
    .post("/api/import", { body: t.String() }, pass)
    .post("/intake", { parse: "none" }, raw)
    .all("/*", pass);
}

const req = (path: string, method: string, body?: string, type = "application/json") =>
  new Request(`http://localhost${path}`, {
    method,
    ...(body !== undefined ? { body, headers: { "content-type": type } } : {}),
  });

describe("createPass on Elysia 2", () => {
  it("rebuilds parsed bodies for POST, PATCH and DELETE", async () => {
    const a = app("/panel");
    for (const [path, method, body] of [
      ["/panel/api/items", "POST", '{"name":"x"}'],
      ["/panel/api/items/1", "PATCH", '{"name":"y"}'],
      ["/panel/api/items/1", "DELETE", '{"reason":"z"}'],
    ] as const) {
      const res = await a.handle(req(path, method, body));
      expect(await res.json()).toMatchObject({ method, path, body, length: null });
    }
  });

  it("passes a string body through, keeps raw routes untouched, and serves the catch-all", async () => {
    const a = app("/panel");
    const csv = await a.handle(req("/panel/api/import", "POST", "name,url\na,b", "text/plain"));
    expect((await csv.json()).body).toBe("name,url\na,b");
    const intake = await a.handle(req("/panel/intake", "POST", '{ "sig" : 1 }'));
    expect((await intake.json()).body).toBe('{ "sig" : 1 }');
    const spa = await a.handle(req("/panel/deliveries/d1", "GET"));
    expect(await spa.json()).toMatchObject({ method: "GET", path: "/panel/deliveries/d1" });
  });

  it("two mounts with different prefixes are not deduplicated (seed)", async () => {
    const both = new Elysia().use(app("/one")).use(app("/two"));
    expect((await both.handle(req("/one/x", "GET"))).status).toBe(200);
    expect((await both.handle(req("/two/x", "GET"))).status).toBe(200);
  });

  it("delegatedAuth gets the Elysia context: a principal from the parent's derive", async () => {
    const auth = delegatedAuth<{ user?: { id: string } | null }>({
      authenticate: (_request, ctx) => ctx?.user ?? null,
    });
    const whoami = async (request: Request) =>
      Response.json({
        principal: await auth.authenticate(request),
        adapter: requestContext(request)?.adapter,
      });
    const { pass, plugin } = createPass({ prefix: "/panel", fetch: whoami });
    const a = new Elysia()
      .derive(({ headers }) => ({ user: headers["x-user"] ? { id: headers["x-user"] } : null }))
      .use(
        new Elysia(plugin)
          .post("/api/items", { body: t.Object({ name: t.String() }) }, pass)
          .all("/*", pass),
      );
    const get = await a.handle(
      new Request("http://localhost/panel/api/me", { headers: { "x-user": "u2" } }),
    );
    expect(await get.json()).toEqual({ principal: { id: "u2" }, adapter: "elysia" });
    const post = await a.handle(
      new Request("http://localhost/panel/api/items", {
        method: "POST",
        headers: { "x-user": "u3", "content-type": "application/json" },
        body: '{"name":"x"}',
      }),
    );
    expect(await post.json()).toEqual({ principal: { id: "u3" }, adapter: "elysia" });
  });
});
