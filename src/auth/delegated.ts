/**
 * Delegated {@link AuthProvider}. Wraps caller-supplied functions so you can
 * plug in any authentication scheme — JWT/bearer tokens, sessions, API keys,
 * OAuth, an existing middleware — without implementing the {@link AuthProvider}
 * interface by hand.
 *
 * The wrapper normalizes a synchronous-or-asynchronous `authenticate` into the
 * `Promise`-returning shape the contract requires, and forwards an optional
 * `challenge`.
 *
 * `authenticate` also receives the framework context the request arrived with,
 * attached by the kit adapters: Elysia's handler context (with what `derive` /
 * `resolve` added), Hono's `c`, Express's `req`, Node's `IncomingMessage`
 * (see `requestContext` in `@xtandard/kit/adapters/node`). So a principal your
 * framework already resolved is reused instead of authenticating twice.
 * It is `undefined` when the panel is called without a kit adapter (`Bun.serve`,
 * `Elysia.mount`, Next.js, a test).
 *
 * @module
 */

import { requestContext, type RequestContext } from "../adapters/request-context.ts";
import type { AuthProvider, Principal } from "./contract.ts";

export type { RequestContext } from "../adapters/request-context.ts";

/** Options for {@link delegatedAuth}. `Ctx` is your framework's context type. */
export interface DelegatedAuthOptions<Ctx = unknown> {
  /**
   * Resolve the {@link Principal} for a request, or `null` if unauthenticated.
   * May be synchronous or asynchronous. `ctx` is the framework context the
   * adapter attached (Elysia's context, Hono's `c`, Express's `req`), or
   * `undefined`; `context` also names the adapter.
   */
  authenticate: (
    request: Request,
    ctx: Ctx | undefined,
    context: RequestContext<Ctx> | undefined,
  ) => Promise<Principal | null> | Principal | null;
  /**
   * Optional challenge builder, mirroring {@link AuthProvider.challenge}. Return
   * a `Response` (typically a `401`) to prompt for credentials, or `undefined`
   * to fall back to the server's default.
   */
  challenge?: (request: Request) => Response | undefined;
}

/**
 * Create an {@link AuthProvider} from plain functions.
 *
 * @example
 * ```ts
 * import { delegatedAuth } from "@xtandard/kit/auth/delegated";
 *
 * const auth = delegatedAuth({
 *   authenticate: async (request) => {
 *     const token = request.headers.get("authorization")?.replace("Bearer ", "");
 *     return token ? await verifyToken(token) : null;
 *   },
 * });
 * ```
 *
 * @example Reuse the principal your framework resolved
 * ```ts
 * // Elysia: `.derive(({ headers }) => ({ user: await session(headers) }))` before the panel routes
 * const auth = delegatedAuth<{ user?: Principal | null }>({
 *   authenticate: (_request, ctx) => ctx?.user ?? null,
 * });
 *
 * // Hono: `c.set("user", …)` in a middleware before `app.route("/flags", panel)`
 * const auth = delegatedAuth<Context>({ authenticate: (_request, c) => c?.get("user") ?? null });
 *
 * // Express: `req.user` from passport, or `res.locals.user`
 * const auth = delegatedAuth<express.Request>({
 *   authenticate: (_request, req) => req?.user ?? req?.res?.locals.user ?? null,
 * });
 * ```
 */
export function delegatedAuth<Ctx = unknown>(options: DelegatedAuthOptions<Ctx>): AuthProvider {
  const provider: AuthProvider = {
    async authenticate(request: Request): Promise<Principal | null> {
      const context = requestContext<Ctx>(request);
      return await options.authenticate(request, context?.ctx, context);
    },
  };
  if (options.challenge) {
    provider.challenge = options.challenge;
  }
  return provider;
}
