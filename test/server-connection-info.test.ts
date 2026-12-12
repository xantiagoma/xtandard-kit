/** The socket address reaches the handler as `info.ip` through every adapter, the panel and the router. */
import { createServer, request as httpRequest, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bunConnectionInfo, toBunFetch } from "../src/adapters/bun.ts";
import { createPass } from "../src/adapters/elysia.ts";
import { expressConnectionInfo, toExpressMiddleware } from "../src/adapters/express.ts";
import { honoConnectionInfo, mountPanel, toHonoHandler } from "../src/adapters/hono.ts";
import { toNextHandler } from "../src/adapters/next.ts";
import {
  connectionInfo,
  nodeConnectionInfo,
  toNodeHandler,
  type ConnectionInfo,
} from "../src/adapters/node.ts";
import { startServer } from "../src/cli/index.ts";
import { createPanelHandler } from "../src/server/panel.ts";
import { createRouter } from "../src/server/router.ts";

/** A handler that answers with the info it got. */
const echoInfo = (_request: Request, info?: ConnectionInfo) =>
  Response.json({ info: info ?? null });
const infoOf = async (res: Response | Promise<Response>) =>
  ((await (await res).json()) as { info: ConnectionInfo | null }).info;

const LOOPBACK = /^(127\.0\.0\.1|::ffff:127\.0\.0\.1|::1)$/;

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

async function listen(listener: RequestListener): Promise<number> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

function get(port: number, headers: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path: "/x", headers }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve(body));
    });
    req.on("error", reject);
    req.end();
  });
}

const bunServer = (address: string | null) => ({
  requestIP: vi.fn(() => (address === null ? null : { address, family: "IPv4", port: 1 })),
});

describe("connectionInfo helpers", () => {
  it("connectionInfo keeps only a non-empty string", () => {
    expect(connectionInfo("1.2.3.4")).toEqual({ ip: "1.2.3.4" });
    expect(connectionInfo("")).toEqual({});
    expect(connectionInfo(undefined)).toEqual({});
    expect(connectionInfo(42)).toEqual({});
  });

  it("nodeConnectionInfo reads the socket", () => {
    const req = { socket: { remoteAddress: "10.0.0.1" } } as never;
    expect(nodeConnectionInfo(req)).toEqual({ ip: "10.0.0.1" });
    expect(nodeConnectionInfo({ socket: {} } as never)).toEqual({});
    expect(nodeConnectionInfo({} as never)).toEqual({});
  });

  it("bunConnectionInfo calls server.requestIP and tolerates every failure", () => {
    const request = new Request("http://h/");
    const server = bunServer("203.0.113.9");
    expect(bunConnectionInfo(request, server)).toEqual({ ip: "203.0.113.9" });
    expect(server.requestIP).toHaveBeenCalledWith(request);
    expect(bunConnectionInfo(request, bunServer(null))).toEqual({}); // Unix socket
    expect(
      bunConnectionInfo(request, {
        requestIP() {
          throw new Error("not this server's request");
        },
      }),
    ).toEqual({});
    expect(bunConnectionInfo(request, { requestIP: "nope" })).toEqual({});
    expect(bunConnectionInfo(request, null)).toEqual({});
    expect(bunConnectionInfo(request, undefined)).toEqual({});
  });
});

describe("adapters forward info.ip", () => {
  it("node: toNodeHandler", async () => {
    const port = await listen(toNodeHandler(echoInfo));
    const { info } = JSON.parse(await get(port)) as { info: ConnectionInfo };
    expect(info.ip).toMatch(LOOPBACK);
  });

  it("express: req.ip, which honours `trust proxy`", async () => {
    const app = express();
    app.use(toExpressMiddleware(echoInfo));
    const port = await listen(app);
    const direct = JSON.parse(await get(port, { "x-forwarded-for": "198.51.100.7" })) as {
      info: ConnectionInfo;
    };
    expect(direct.info.ip).toMatch(LOOPBACK);

    const trusting = express();
    trusting.set("trust proxy", true);
    trusting.use(toExpressMiddleware(echoInfo));
    const port2 = await listen(trusting);
    const proxied = JSON.parse(await get(port2, { "x-forwarded-for": "198.51.100.7" })) as {
      info: ConnectionInfo;
    };
    expect(proxied.info).toEqual({ ip: "198.51.100.7" });
  });

  it("express: falls back to the socket without req.ip", () => {
    expect(expressConnectionInfo({ socket: { remoteAddress: "10.0.0.2" } } as never)).toEqual({
      ip: "10.0.0.2",
    });
    expect(expressConnectionInfo({ ip: "10.0.0.3", socket: {} } as never)).toEqual({
      ip: "10.0.0.3",
    });
    expect(expressConnectionInfo({} as never)).toEqual({});
  });

  it("bun: toBunFetch turns the server argument into info", async () => {
    expect(
      await infoOf(toBunFetch(echoInfo)(new Request("http://h/"), bunServer("1.2.3.4"))),
    ).toEqual({ ip: "1.2.3.4" });
    expect(await infoOf(toBunFetch(echoInfo)(new Request("http://h/"), { any: "server" }))).toEqual(
      {},
    );
  });

  it("hono: Bun, Node and Deno env shapes", () => {
    const raw = new Request("http://h/");
    const c = (env: unknown) => ({ req: { raw }, env });
    expect(honoConnectionInfo(c(bunServer("1.1.1.1")))).toEqual({ ip: "1.1.1.1" });
    expect(honoConnectionInfo(c({ server: bunServer("2.2.2.2") }))).toEqual({ ip: "2.2.2.2" });
    expect(honoConnectionInfo(c({ incoming: { socket: { remoteAddress: "3.3.3.3" } } }))).toEqual({
      ip: "3.3.3.3",
    });
    expect(honoConnectionInfo(c({ remoteAddr: { hostname: "4.4.4.4", port: 1 } }))).toEqual({
      ip: "4.4.4.4",
    });
    expect(honoConnectionInfo(c({}))).toEqual({});
    expect(honoConnectionInfo(c({ server: {} }))).toEqual({});
    expect(honoConnectionInfo(c(undefined))).toEqual({});
    expect(honoConnectionInfo(c("env"))).toEqual({});
    expect(honoConnectionInfo({ req: { raw } })).toEqual({});
  });

  it("hono: toHonoHandler and mountPanel on a real app, with an ip override", async () => {
    const app = mountPanel(new Hono(), echoInfo);
    const env = { incoming: { socket: { remoteAddress: "5.5.5.5" } } };
    expect(await infoOf(app.request("http://h/x", {}, env))).toEqual({ ip: "5.5.5.5" });
    expect(await infoOf(app.request("http://h/x"))).toEqual({});

    const custom = mountPanel(new Hono(), echoInfo, "/p", { ip: () => "6.6.6.6" });
    expect(await infoOf(custom.request("http://h/p/x"))).toEqual({ ip: "6.6.6.6" });
    const none = toHonoHandler(echoInfo, { ip: () => undefined });
    expect(await infoOf(none({ req: { raw: new Request("http://h/") }, env }))).toEqual({});
  });

  it("elysia: pass and raw read ctx.server, before the body is rebuilt", async () => {
    const { pass, raw } = createPass({ prefix: "/p", fetch: echoInfo });
    const server = bunServer("7.7.7.7");
    const post = new Request("http://h/p/x", { method: "POST", body: "{}" });
    await post.text();
    expect(await infoOf(pass({ request: post, body: { a: 1 }, server }))).toEqual({
      ip: "7.7.7.7",
    });
    expect(server.requestIP).toHaveBeenCalledWith(post); // the original, not the rebuilt request
    expect(await infoOf(pass({ request: new Request("http://h/p/x"), server }))).toEqual({
      ip: "7.7.7.7",
    });
    expect(await infoOf(raw({ request: new Request("http://h/p/x"), server }))).toEqual({
      ip: "7.7.7.7",
    });
    expect(await infoOf(pass({ request: new Request("http://h/p/x"), server: null }))).toEqual({});
    expect(await infoOf(raw({ request: new Request("http://h/p/x") }))).toEqual({});
  });

  it("next: no socket address, an empty info", async () => {
    const { GET } = toNextHandler({ fetch: echoInfo });
    expect(await infoOf(GET(new Request("http://h/"), {}))).toEqual({});
  });
});

describe("startServer forwards info.ip", () => {
  it("over the Node bridge", async () => {
    const server = await startServer(0, echoInfo, { node: true, hostname: "127.0.0.1" });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect((await infoOf(res))?.ip).toMatch(LOOPBACK);
    } finally {
      await server.stop();
    }
  });

  it("under Bun (Bun.serve mocked): server.requestIP", async () => {
    const bunServe = vi.fn(() => ({ port: 1, stop: vi.fn() }));
    (globalThis as { Bun?: unknown }).Bun = { serve: bunServe };
    try {
      const server = await startServer(1, echoInfo);
      const { fetch: bunFetch } = (
        bunServe.mock.calls[0] as unknown as [
          { fetch(r: Request, s: unknown): Response | Promise<Response> },
        ]
      )[0];
      expect(await infoOf(bunFetch(new Request("http://x/"), bunServer("8.8.8.8")))).toEqual({
        ip: "8.8.8.8",
      });
      await server.stop();
    } finally {
      delete (globalThis as { Bun?: unknown }).Bun;
    }
  });
});

describe("the panel and the router pass info on", () => {
  it("createPanelHandler hands info to api(), {} without one", async () => {
    const seen: ConnectionInfo[] = [];
    const panel = createPanelHandler({
      title: "T",
      globalName: "__T__",
      api: (_request, _path, info) => {
        seen.push(info);
        return Response.json({});
      },
    });
    await panel.fetch(new Request("http://h/api/x"), { ip: "9.9.9.9" });
    await panel.fetch(new Request("http://h/api/x"));
    expect(seen).toEqual([{ ip: "9.9.9.9" }, {}]);
  });

  it("createRouter exposes it as call.info", async () => {
    const router = createRouter({
      auth: { authenticate: async () => null },
      authorization: { authorize: async () => true },
      context: {},
      routes: [
        {
          method: "GET",
          path: "/api/ip",
          operationId: "ip",
          summary: "ip",
          tag: "t",
          response: { status: 200, description: "ok" },
          handle: (call) => Response.json(call.info),
        },
      ],
    });
    const panel = createPanelHandler({ title: "T", globalName: "__T__", api: router.handle });
    expect(
      await (await panel.fetch(new Request("http://h/api/ip"), { ip: "1.0.0.1" })).json(),
    ).toEqual({
      ip: "1.0.0.1",
    });
    expect(await (await router.handle(new Request("http://h/api/ip"), "/api/ip"))?.json()).toEqual(
      {},
    );
  });
});
