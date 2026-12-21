/**
 * `@xtandard/kit/auth/delegated` — build an auth provider from plain functions
 * (JWT, sessions, API keys, an existing middleware), with the framework context
 * the request arrived with (Elysia's context, Hono's `c`, Express's `req`).
 *
 * @module
 */

export { delegatedAuth, type DelegatedAuthOptions, type RequestContext } from "./auth/delegated.ts";
