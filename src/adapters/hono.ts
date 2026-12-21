/**
 * Hono helpers. No `hono` import at runtime: {@link mountPanel} takes the
 * product's (or the user's) `Hono` app structurally, and {@link waitUntilOf}
 * reads the execution context defensively.
 *
 * ```ts
 * import { Hono } from "hono";
 * import { mountPanel } from "@xtandard/kit/adapters/hono";
 *
 * const app = new Hono();
 * mountPanel(app, panel.fetch); // every path, every method
 * ```
 *
 * The handler gets the socket address as `info.ip` ({@link honoConnectionInfo}):
 * read from `c.env` on Bun (the server), Node (`@hono/node-server`'s
 * `incoming`) and Deno (`remoteAddr`). Workers have no socket address; pass
 * `ip` (e.g. Hono's `getConnInfo`) to override.
 *
 * @module
 */

import { bunConnectionInfo } from "./bun.ts";
import { connectionInfo, type ConnectionInfo, type FetchHandler } from "./node.ts";
import { setRequestContext } from "./request-context.ts";

/** The part of a Hono context the helpers read. */
export interface HonoContextLike {
  req: { raw: Request };
  /** The runtime's second `fetch` argument: Bun's server, Node's `{ incoming }`, Deno's info. */
  env?: unknown;
  /** Throws on runtimes without an execution context (Bun, Node). */
  readonly executionCtx?: unknown;
}

/** The part of a Hono app {@link mountPanel} uses. */
export interface HonoAppLike<App> {
  all(path: string, handler: (c: HonoContextLike) => Response | Promise<Response>): App;
}

/** Options for {@link toHonoHandler} and {@link mountPanel}. */
export interface HonoHandlerOptions {
  /**
   * Resolve the socket address yourself, e.g. with Hono's runtime `getConnInfo`:
   * `ip: (c) => getConnInfo(c as Context).remote.address`. Default {@link honoConnectionInfo}.
   */
  ip?: (c: HonoContextLike) => string | undefined;
}

/**
 * The {@link ConnectionInfo} of a Hono request, read from `c.env`: Bun's server
 * (`requestIP`, also as `env.server`), `@hono/node-server`'s
 * `incoming.socket.remoteAddress`, or Deno's `remoteAddr.hostname`. `{}` otherwise
 * (Workers, Vercel, the test client).
 */
export function honoConnectionInfo(c: HonoContextLike): ConnectionInfo {
  const env = c.env as
    | {
        requestIP?: unknown;
        server?: { requestIP?: unknown };
        incoming?: { socket?: { remoteAddress?: unknown } };
        remoteAddr?: { hostname?: unknown };
      }
    | null
    | undefined;
  if (!env || typeof env !== "object") return {};
  if (typeof env.requestIP === "function") return bunConnectionInfo(c.req.raw, env);
  if (typeof env.server?.requestIP === "function") return bunConnectionInfo(c.req.raw, env.server);
  return connectionInfo(env.incoming?.socket?.remoteAddress ?? env.remoteAddr?.hostname);
}

/**
 * A Hono handler that forwards the raw request, and its {@link ConnectionInfo}, to `fetch`. The
 * request carries `c` as its context (`requestContext(request)`, read by `delegatedAuth`), so
 * `c.get("user")` set by your middleware is reused.
 */
export const toHonoHandler =
  (fetch: FetchHandler, options: HonoHandlerOptions = {}) =>
  (c: HonoContextLike): Response | Promise<Response> =>
    fetch(
      setRequestContext(c.req.raw, { adapter: "hono", ctx: c }),
      options.ip ? connectionInfo(options.ip(c)) : honoConnectionInfo(c),
    );

/**
 * Route `path` (default `"*"`, everything) to `fetch` on `app`, for every
 * method. Returns the app, so it chains. With a sub-path, mount both the path
 * and everything below it: `mountPanel(app, fetch, "/webhooks")`.
 */
export function mountPanel<App extends HonoAppLike<App>>(
  app: App,
  fetch: FetchHandler,
  path = "*",
  options: HonoHandlerOptions = {},
): App {
  const handler = toHonoHandler(fetch, options);
  if (path === "*" || path === "/*") return app.all("*", handler);
  const base = path.replace(/\/+$/, "");
  app.all(base, handler);
  return app.all(`${base}/*`, handler);
}

/** Something that can keep work alive past the response (Workers' `ExecutionContext`). */
export interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

/**
 * The context's `waitUntil`, bound and safe to call, or `undefined` on runtimes
 * without one. Hono's `c.executionCtx` getter **throws** outside Workers, and
 * `waitUntil` must be called as a method (li bf20268), so read it here.
 */
export function waitUntilOf(c: HonoContextLike): WaitUntil | undefined {
  try {
    const ctx = c.executionCtx as { waitUntil?: (p: Promise<unknown>) => void } | undefined;
    if (ctx && typeof ctx.waitUntil === "function") {
      return { waitUntil: (p) => ctx.waitUntil?.(p) };
    }
  } catch {
    // No ExecutionContext (Bun / Node).
  }
  return undefined;
}
