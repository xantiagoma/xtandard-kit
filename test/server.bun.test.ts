/** Bun-runtime smoke test: WebCrypto tokens, `node:crypto` scrypt and the id generators under Bun. */
import { expect, test } from "bun:test";
import { basicAuth, hashPassword, verifyPassword } from "../src/auth/basic.ts";
import { createScopedTokens } from "../src/tokens/scoped.ts";
import { createIdGenerator } from "../src/util/id.ts";

test("scoped tokens round-trip under Bun", async () => {
  const tokens = createScopedTokens({
    prefix: "whpt_",
    ttl: "1h",
    validateClaims: (p) => ({ app: String(p.app) }),
  });
  const token = await tokens.create(["new", "old"], { app: "acme" });
  expect((await tokens.verify(["old", "new"], token)).claims).toEqual({ app: "acme" });
  await expect(tokens.create("", { app: "a" })).rejects.toThrow("secret is required");
});

test("scrypt basic auth under Bun", async () => {
  const hash = await hashPassword("s3cret");
  expect(await verifyPassword("s3cret", hash)).toBe(true);
  const auth = basicAuth({ users: [{ username: "ops", passwordHash: hash }] });
  const request = new Request("http://x/", {
    headers: { authorization: `Basic ${btoa("ops:s3cret")}` },
  });
  expect(await auth.authenticate(request)).toEqual({ id: "ops", name: "ops" });
});

test("monotonic ids under Bun", () => {
  const ids = createIdGenerator({ format: "ulid", now: () => 1 });
  const minted = Array.from({ length: 50 }, () => ids.newId("evt"));
  expect([...minted].sort()).toEqual(minted);
});

test("the panel serves static files and the SPA under Bun", async () => {
  const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createPanelHandler } = await import("../src/server/panel.ts");
  const uiDir = await mkdtemp(join(tmpdir(), "kit-bun-ui-"));
  await mkdir(join(uiDir, "assets"));
  await writeFile(join(uiDir, "assets", "a.js"), "1");
  await writeFile(join(uiDir, "index.html"), "<html><head></head></html>");
  const panel = createPanelHandler({ title: "T", globalName: "__T__", basePath: "/p", uiDir });
  expect((await panel.fetch(new Request("http://x/p/assets/a.js"))).status).toBe(200);
  const spa = await panel.fetch(new Request("http://x/p/anything"));
  expect(await spa.text()).toContain('window.__T__={"title":"T","basePath":"/p","readonly":false}');
  expect(await (await panel.fetch(new Request("http://x/p/healthcheck"))).json()).toEqual({
    ok: true,
  });
});

test("startServer uses Bun.serve under Bun, and the Node bridge on request", async () => {
  const { startServer } = await import("../src/cli/index.ts");
  const handler = () => {
    const headers = new Headers();
    headers.append("set-cookie", "a=1");
    headers.append("set-cookie", "b=2");
    return new Response("ok", { headers });
  };
  for (const node of [false, true]) {
    const server = await startServer(0, handler, { node, hostname: "127.0.0.1" });
    const res = await fetch(`http://127.0.0.1:${server.port}/`);
    expect(await res.text()).toBe("ok");
    expect(res.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    await server.stop();
  }
});

test("CLI default registry: sqlite uses the role's sqliteTable (bun:sqlite)", async () => {
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { Database } = await import("bun:sqlite");
  const { storageFromEnv } = await import("../src/cli/index.ts");
  const dir = await mkdtemp(join(tmpdir(), "kit-bun-reg-"));
  const path = join(dir, "webhooks.sqlite");
  const role = {
    name: "STORAGE",
    defaults: { driver: "sqlite", sqlitePath: path, sqliteTable: "xtandard_webhooks" },
  };
  const storage = (await storageFromEnv({ role, env: {} })) as {
    setItem(k: string, v: unknown): Promise<void>;
    getItem(k: string): Promise<unknown>;
    close?(): unknown;
  };
  await storage.setItem("apps:acme", { ok: true });
  expect(await storage.getItem("apps:acme")).toEqual({ ok: true });
  await storage.close?.();
  const db = new Database(path, { readonly: true });
  const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
    name: string;
  }[];
  db.close();
  expect(tables.map((t) => t.name)).toEqual(["xtandard_webhooks"]);
});

test("the socket address reaches the handler as info.ip on real Bun servers", async () => {
  const { startServer } = await import("../src/cli/index.ts");
  const { toBunFetch } = await import("../src/adapters/bun.ts");
  const { mountPanel } = await import("../src/adapters/hono.ts");
  const { createPass } = await import("../src/adapters/elysia.ts");
  const { Hono } = await import("hono");
  const { Elysia } = await import("elysia");
  type Info = { ip?: string };
  const echo = (_r: Request, info?: Info) => Response.json({ info: info ?? null });
  const ipAt = async (port: number, path = "/") =>
    ((await (await fetch(`http://127.0.0.1:${port}${path}`)).json()) as { info: Info }).info.ip;
  const loopback = /^(127\.0\.0\.1|::ffff:127\.0\.0\.1|::1)$/;

  for (const node of [false, true]) {
    const server = await startServer(0, echo, { node, hostname: "127.0.0.1" });
    try {
      expect(await ipAt(server.port)).toMatch(loopback);
    } finally {
      await server.stop();
    }
  }

  const bun = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: toBunFetch(echo) });
  const hono = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: mountPanel(new Hono(), echo).fetch,
  });
  const { pass, raw, plugin } = createPass({ prefix: "/p", fetch: echo });
  const elysia = new Elysia(plugin)
    .get("/raw", raw)
    .all("/*", pass)
    .listen({ port: 0, hostname: "127.0.0.1" });
  try {
    expect(await ipAt(bun.port as number)).toMatch(loopback);
    expect(await ipAt(hono.port as number)).toMatch(loopback);
    const elysiaPort = elysia.server?.port as number;
    expect(await ipAt(elysiaPort, "/p/x")).toMatch(loopback);
    expect(await ipAt(elysiaPort, "/p/raw")).toMatch(loopback);
  } finally {
    await bun.stop(true);
    await hono.stop(true);
    await elysia.stop(true);
  }
});
