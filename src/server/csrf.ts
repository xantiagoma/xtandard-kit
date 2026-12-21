/**
 * Cross-site request forgery defence for the panel handler. `createPanelHandler` runs
 * {@link checkCsrf} before the product's API on every request that is not `GET`, `HEAD` or
 * `OPTIONS`, unless `csrf: false` or `csrf: { enabled: false }`.
 *
 * A browser sends a cross-site request **without a CORS preflight** only when it is a "simple"
 * request: `POST` (or `GET`/`HEAD`), only CORS-safelisted headers, and a `Content-Type` that is
 * absent, `application/x-www-form-urlencoded`, `multipart/form-data` or `text/plain`. That is what
 * a forged form or `fetch(…, { mode: "no-cors" })` can do, cookies included. Any other request
 * reaches the server only after a CORS layer (the panel's `cors`, or the host framework's) allowed
 * its origin. So a mutation passes when any of these holds:
 *
 * 1. It carries `Authorization` with a scheme other than `Basic` (a bearer token or an API key). A
 *    browser never attaches one by itself, so it is not an ambient credential.
 * 2. It could not have been sent without a preflight: a method other than `POST`, a `Content-Type`
 *    other than the three above (e.g. `application/json`), or the {@link CSRF_HEADER} header.
 * 3. The browser says it is same-origin: `Sec-Fetch-Site: same-origin` (or `none`, a user-initiated
 *    navigation).
 * 4. Its `Origin` is trusted: listed in `allowedOrigins`, allowed by the panel's `cors.origin` (a
 *    string, a list or a predicate; `"*"` trusts nobody), or, from a browser that sends no
 *    `Sec-Fetch-Site`, equal to the request's host (`Host`, `X-Forwarded-Host`, or the URL).
 * 5. It is not from a browser: no `Origin` and no `Sec-Fetch-Site` (curl, a server, a webhook).
 *
 * Anything else, a cross-site form post or a bodyless cross-site `POST`, gets `403`
 * `{ error, code: "CSRF" }`.
 *
 * @module
 */

import { CSRF_HEADER, formLike } from "../internal/csrf-header.ts";
import type { CorsOptions } from "./cors.ts";
import { error } from "./http.ts";

export { CSRF_HEADER };

/** Options for the panel's CSRF check (`PanelOptions.csrf`). */
export interface CsrfOptions {
  /** Run the check. Default `true`. */
  enabled?: boolean;
  /**
   * Origins (`"https://app.example.com"`, scheme and host, no path) allowed to send form-style
   * requests with cookies, or a predicate. Origins allowed by the panel's `cors` are trusted too.
   */
  allowedOrigins?: readonly string[] | ((origin: string) => boolean);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Whether a browser could send this request cross-origin without a CORS preflight. */
export function isSimpleRequest(request: Request): boolean {
  const method = request.method.toUpperCase();
  if (method !== "POST") return method === "GET" || method === "HEAD";
  if (request.headers.has(CSRF_HEADER)) return false;
  return formLike(request.headers.get("content-type"));
}

/** `Authorization` with a non-`Basic` scheme: a credential the browser does not attach on its own. */
function hasExplicitCredential(request: Request): boolean {
  const header = request.headers.get("authorization");
  return header !== null && header.trim() !== "" && !/^basic(\s|$)/i.test(header.trim());
}

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
}

function requestHosts(request: Request): string[] {
  const hosts: string[] = [];
  const host = request.headers.get("host");
  if (host) hosts.push(host.trim().toLowerCase());
  const forwarded = request.headers.get("x-forwarded-host");
  if (forwarded) hosts.push(forwarded.split(",")[0]!.trim().toLowerCase());
  try {
    hosts.push(new URL(request.url).host.toLowerCase());
  } catch {
    // A relative URL (never from an adapter): no host to compare.
  }
  return hosts;
}

function trusted(
  origin: string,
  allowed: CsrfOptions["allowedOrigins"],
  cors: CorsOptions | undefined,
): boolean {
  if (typeof allowed === "function" ? allowed(origin) : allowed?.includes(origin)) return true;
  if (!cors || cors.origin === "*") return false;
  const { origin: corsOrigin } = cors;
  return typeof corsOrigin === "string"
    ? corsOrigin === origin
    : Array.isArray(corsOrigin)
      ? corsOrigin.includes(origin)
      : corsOrigin(origin);
}

/** Why {@link csrfVerdict} blocked a request, or `null` when it passes. */
export type CsrfVerdict = null | "cross-site" | "untrusted-origin";

/**
 * Decide whether `request` passes the CSRF check (see the module doc for the rules). `cors` is the
 * panel's CORS option: its allowed origins are trusted.
 */
export function csrfVerdict(
  request: Request,
  options: CsrfOptions = {},
  cors?: CorsOptions,
): CsrfVerdict {
  if (options.enabled === false) return null;
  if (SAFE_METHODS.has(request.method.toUpperCase())) return null;
  if (hasExplicitCredential(request)) return null;
  if (!isSimpleRequest(request)) return null;
  const site = request.headers.get("sec-fetch-site")?.toLowerCase() ?? null;
  if (site === "same-origin" || site === "none") return null;
  const origin = request.headers.get("origin");
  if (origin === null) return site === null ? null : "cross-site";
  if (trusted(origin, options.allowedOrigins, cors)) return null;
  if (site === null) {
    const host = hostOf(origin);
    if (host !== null && requestHosts(request).includes(host)) return null;
  }
  return "untrusted-origin";
}

/**
 * Run the CSRF check: `null` when `request` passes, else a `403` JSON response
 * `{ error, code: "CSRF" }`. For products that answer routes before the panel.
 *
 * @example
 * ```ts
 * const blocked = checkCsrf(request, options.csrf, options.cors);
 * if (blocked) return blocked;
 * ```
 */
export function checkCsrf(
  request: Request,
  options: CsrfOptions = {},
  cors?: CorsOptions,
): Response | null {
  const verdict = csrfVerdict(request, options, cors);
  if (verdict === null) return null;
  return error(
    403,
    "Cross-site request blocked: send it from the panel's origin, as JSON, or with a bearer token",
    { code: "CSRF" },
  );
}
