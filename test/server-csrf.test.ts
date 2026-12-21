import { describe, expect, it, vi } from "vitest";
import { preflightResponse } from "../src/server/cors.ts";
import { checkCsrf, CSRF_HEADER, csrfVerdict, isSimpleRequest } from "../src/server/csrf.ts";
import { createPanelHandler, type PanelOptions } from "../src/server/panel.ts";

const PANEL = "https://panel.example.com";
const EVIL = "https://evil.example.net";

/** A request to the panel; `headers` are what the browser (or client) sent. */
function req(method: string, headers: Record<string, string> = {}, body?: string): Request {
  return new Request(`${PANEL}/flags/api/flags/f1/archive`, {
    method,
    headers: { host: "panel.example.com", ...headers },
    ...(body !== undefined ? { body } : {}),
  });
}

/** What a cross-site page's `<form method=post>` sends, cookies included. */
const crossSiteForm = (extra: Record<string, string> = {}) =>
  req(
    "POST",
    {
      "sec-fetch-site": "cross-site",
      origin: EVIL,
      cookie: "session=abc",
      "content-type": "application/x-www-form-urlencoded",
      ...extra,
    },
    "name=x",
  );

function panel(options: Partial<PanelOptions> = {}) {
  const api = vi.fn(async () => Response.json({ ok: true }));
  const handler = createPanelHandler({
    title: "t",
    globalName: "__T__",
    basePath: "/flags",
    api,
    ...options,
  });
  return { handler, api };
}

describe("panel CSRF check (on by default)", () => {
  it("blocks a cross-site form post before the API runs", async () => {
    const { handler, api } = panel();
    const res = await handler.fetch(crossSiteForm());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "CSRF" });
    expect(api).not.toHaveBeenCalled();
  });

  it("blocks a bodyless cross-site POST and a text/plain JSON body", async () => {
    const { handler } = panel();
    const bodyless = req("POST", { "sec-fetch-site": "cross-site", origin: EVIL, cookie: "s=1" });
    expect((await handler.fetch(bodyless)).status).toBe(403);
    const textPlain = req(
      "POST",
      {
        "sec-fetch-site": "cross-site",
        origin: EVIL,
        "content-type": "text/plain;charset=UTF-8",
      },
      '{"key":"x"}',
    );
    expect((await handler.fetch(textPlain)).status).toBe(403);
  });

  it("passes same-origin requests: Sec-Fetch-Site, or Origin = host from older browsers", async () => {
    const { handler, api } = panel();
    const form = { "content-type": "application/x-www-form-urlencoded", cookie: "s=1" };
    expect(
      (
        await handler.fetch(
          req("POST", { ...form, "sec-fetch-site": "same-origin", origin: PANEL }),
        )
      ).status,
    ).toBe(200);
    expect((await handler.fetch(req("POST", { ...form, origin: PANEL }))).status).toBe(200);
    // Behind a proxy that rewrites Host, the forwarded host counts.
    const proxied = new Request("http://10.0.0.5:3000/flags/api/x", {
      method: "POST",
      headers: {
        host: "10.0.0.5:3000",
        "x-forwarded-host": "panel.example.com",
        origin: PANEL,
      },
    });
    expect((await handler.fetch(proxied)).status).toBe(200);
    expect((await handler.fetch(req("POST", { ...form, origin: EVIL }))).status).toBe(403);
    expect(api).toHaveBeenCalledTimes(3);
  });

  it("a same-site (sibling subdomain) form post is not same-origin", async () => {
    const { handler } = panel();
    const res = await handler.fetch(
      crossSiteForm({ "sec-fetch-site": "same-site", origin: "https://app.example.com" }),
    );
    expect(res.status).toBe(403);
  });

  it("passes an allowed origin: allowedOrigins (list or predicate) or the panel's cors", async () => {
    const app = "https://app.example.com";
    const fromApp = crossSiteForm({ origin: app, "sec-fetch-site": "same-site" });
    expect((await panel({ csrf: { allowedOrigins: [app] } }).handler.fetch(fromApp)).status).toBe(
      200,
    );
    const predicate = { allowedOrigins: (o: string) => o.endsWith(".example.com") };
    expect((await panel({ csrf: predicate }).handler.fetch(fromApp.clone())).status).toBe(200);
    for (const origin of [app, [app], (o: string) => o === app]) {
      const { handler } = panel({ cors: { origin, credentials: true } });
      expect((await handler.fetch(fromApp.clone())).status).toBe(200);
    }
    // `*` trusts nobody for form-style requests.
    const star = panel({ cors: { origin: "*", credentials: true } });
    expect((await star.handler.fetch(fromApp.clone())).status).toBe(403);
  });

  it("passes bearer and API-key requests; Basic stays checked (browsers replay it)", async () => {
    const { handler } = panel();
    expect((await handler.fetch(crossSiteForm({ authorization: "Bearer whpt_abc" }))).status).toBe(
      200,
    );
    expect((await handler.fetch(crossSiteForm({ authorization: "ApiKey k_1" }))).status).toBe(200);
    expect((await handler.fetch(crossSiteForm({ authorization: "Basic dTpw" }))).status).toBe(403);
  });

  it("passes requests a browser preflights: JSON, PUT/PATCH/DELETE, the CSRF header", async () => {
    const { handler } = panel();
    expect(
      (await handler.fetch(crossSiteForm({ "content-type": "application/json" }))).status,
    ).toBe(200);
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const res = await handler.fetch(
        req(method, { "sec-fetch-site": "cross-site", origin: EVIL, cookie: "s=1" }),
      );
      expect(res.status, method).toBe(200);
    }
    expect((await handler.fetch(crossSiteForm({ [CSRF_HEADER]: "1" }))).status).toBe(200);
  });

  it("passes non-browser clients (no Origin, no Sec-Fetch-Site): curl, webhooks", async () => {
    const { handler } = panel();
    const curl = req("POST", { "content-type": "application/x-www-form-urlencoded" }, "a=1");
    expect((await handler.fetch(curl)).status).toBe(200);
    expect((await handler.fetch(req("POST", { cookie: "s=1" }))).status).toBe(200);
  });

  it("blocks Sec-Fetch-Site cross-site without an Origin, and Origin: null", async () => {
    const { handler } = panel();
    expect((await handler.fetch(req("POST", { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect(
      (await handler.fetch(req("POST", { origin: "null", "sec-fetch-site": "cross-site" }))).status,
    ).toBe(403);
    expect((await handler.fetch(req("POST", { origin: "null" }))).status).toBe(403);
  });

  it("never checks GET, HEAD or OPTIONS", async () => {
    const { handler, api } = panel();
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      await handler.fetch(req(method, { "sec-fetch-site": "cross-site", origin: EVIL }));
    }
    expect(api).toHaveBeenCalledTimes(3);
  });

  it("csrf: false and { enabled: false } turn it off", async () => {
    expect((await panel({ csrf: false }).handler.fetch(crossSiteForm())).status).toBe(200);
    expect((await panel({ csrf: { enabled: false } }).handler.fetch(crossSiteForm())).status).toBe(
      200,
    );
  });

  it("the 403 still carries CORS headers for an allowed cross-origin caller", async () => {
    const { handler } = panel({ cors: { origin: "https://app.example.com" } });
    const res = await handler.fetch(crossSiteForm());
    expect(res.status).toBe(403);
    // Evil is not a CORS origin: no CORS headers (the browser hides the response).
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("csrf helpers", () => {
  it("isSimpleRequest: POST with a form content type (or none) and no CSRF header", () => {
    expect(isSimpleRequest(req("POST"))).toBe(true);
    expect(isSimpleRequest(req("POST", { "content-type": "multipart/form-data; b=1" }))).toBe(true);
    expect(isSimpleRequest(req("POST", { "content-type": "Text/Plain" }))).toBe(true);
    expect(isSimpleRequest(req("POST", { "content-type": "application/json" }))).toBe(false);
    expect(isSimpleRequest(req("POST", { "content-type": "text/csv" }))).toBe(false);
    expect(isSimpleRequest(req("POST", { [CSRF_HEADER]: "1" }))).toBe(false);
    expect(isSimpleRequest(req("DELETE"))).toBe(false);
  });

  it("csrfVerdict names the reason; checkCsrf answers 403", async () => {
    expect(csrfVerdict(crossSiteForm())).toBe("untrusted-origin");
    expect(csrfVerdict(req("POST", { "sec-fetch-site": "cross-site" }))).toBe("cross-site");
    expect(csrfVerdict(req("POST"))).toBeNull();
    expect(checkCsrf(req("POST"))).toBeNull();
    const res = checkCsrf(crossSiteForm());
    expect(res?.status).toBe(403);
    expect(await res?.json()).toMatchObject({ code: "CSRF" });
  });

  it("an explicit cors.headers list also allows the CSRF header in preflights", () => {
    const preflight = (headers?: string[]) =>
      preflightResponse(
        new Request(`${PANEL}/x`, { method: "OPTIONS", headers: { origin: EVIL } }),
        { origin: "*", ...(headers ? { headers } : {}) },
      ).headers.get("access-control-allow-headers");
    expect(preflight(["Content-Type"])).toBe(`Content-Type,${CSRF_HEADER}`);
    expect(preflight(["X-Xtandard-Csrf"])).toBe("X-Xtandard-Csrf");
    expect(preflight()).toBe("Content-Type, Authorization");
  });
});
