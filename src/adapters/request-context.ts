/**
 * The framework context a request arrived with (Elysia's `ctx`, Hono's `c`, Express's `req`, Node's
 * `IncomingMessage`), attached by the kit adapters so code that only receives the web `Request`
 * (an `AuthProvider`, a product's router) can reuse what the framework already resolved, such as
 * a principal from Elysia's `derive` or Hono's `c.get("user")`.
 *
 * The link is a `WeakMap` keyed by the `Request` object the adapter hands to the panel. It is kept
 * on `globalThis` under a registered symbol, so two copies of the kit (ESM and CJS, or two installs)
 * share it.
 *
 * @module
 */

/** The adapters that attach a context. */
export type RequestContextAdapter = "elysia" | "hono" | "express" | "node" | (string & {});

/** What an adapter attached to a request. */
export interface RequestContext<Ctx = unknown> {
  /** Which adapter attached it. */
  adapter: RequestContextAdapter;
  /**
   * The framework's own context: Elysia's handler context, Hono's `c`, Express's `req` (its
   * `res.locals` is `req.res.locals`), Node's `IncomingMessage`.
   */
  ctx: Ctx;
}

const STORE = Symbol.for("@xtandard/kit/request-context");

function store(): WeakMap<Request, RequestContext> {
  const global = globalThis as { [STORE]?: WeakMap<Request, RequestContext> };
  return (global[STORE] ??= new WeakMap());
}

/**
 * Attach the framework context to `request` and return the request. Adapters call it on the
 * `Request` they pass to the handler; a custom adapter can do the same.
 *
 * @example
 * ```ts
 * const request = setRequestContext(await toWebRequest(req), { adapter: "express", ctx: req });
 * ```
 */
export function setRequestContext<Ctx>(request: Request, context: RequestContext<Ctx>): Request {
  store().set(request, context as RequestContext);
  return request;
}

/** The framework context attached to `request`, or `undefined` (no adapter, or a rebuilt request). */
export function requestContext<Ctx = unknown>(request: Request): RequestContext<Ctx> | undefined {
  return store().get(request) as RequestContext<Ctx> | undefined;
}
