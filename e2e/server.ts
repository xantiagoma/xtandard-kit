/**
 * The e2e server: serves the built test host and a `/config` endpoint (portal when the request
 * carries a bearer token). Unknown paths fall back to the SPA, like a panel's catch-all.
 *
 * For the CSRF check, three kit panels answer `POST …/api/do` with `{ ok: true }`: `/csrf` (no
 * CORS), `/csrf-cors` (CORS for `http://127.0.0.1:<port>`, the "app" origin) and `/csrf-open`
 * (CORS `*`). `/form?action=<url>` is a page with a form posting to `action`; served from
 * `127.0.0.1` it is cross-site to `localhost`.
 */
import { createPanelHandler } from "../src/server/panel.ts";

const root = new URL("../node_modules/.cache/kit-e2e-host/", import.meta.url);
const port = Number(process.env.PORT ?? 3511);

const panel = (basePath: string, cors?: Parameters<typeof createPanelHandler>[0]["cors"]) =>
  createPanelHandler({
    title: "csrf",
    globalName: "__CSRF__",
    basePath,
    ...(cors ? { cors } : {}),
    api: (request, path) => (path === "/api/do" ? Response.json({ ok: true }) : null),
  });
const panels = [
  panel("/csrf-cors", { origin: [`http://127.0.0.1:${port}`], credentials: true }),
  panel("/csrf-open", { origin: "*" }),
  panel("/csrf"),
];

const formPage = (action: string) => `<!doctype html><html><body>
<form method="post" action="${action.replace(/"/g, "&quot;")}"><input name="name" value="x"><button>send</button></form>
</body></html>`;

Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    const { pathname } = url;
    if (pathname === "/healthcheck") return new Response("ok");
    if (pathname === "/form") {
      return new Response(formPage(url.searchParams.get("action") ?? "/"), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    const target = panels.find(
      (p) => pathname === p.basePath || pathname.startsWith(`${p.basePath}/`),
    );
    if (target) return target.fetch(req);
    if (pathname === "/config") {
      const portal = (req.headers.get("authorization") ?? "").startsWith("Bearer ");
      return Response.json({ title: "Kit E2E", portal, readonly: portal });
    }
    const file = Bun.file(new URL(`.${pathname}`, root));
    if (pathname !== "/" && (await file.exists())) return new Response(file);
    return new Response(Bun.file(new URL("spa.html", root)), {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
});
console.log(`e2e server on http://localhost:${port}`);
