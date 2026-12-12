/**
 * `@xtandard/kit/adapters/bun` — pass a panel to `Bun.serve` (a passthrough:
 * Bun serves web-standard handlers natively).
 *
 * @module
 */

export { bunConnectionInfo, toBunFetch, type BunFetch } from "./adapters/bun.ts";
export type { ConnectionInfo } from "./adapters/node.ts";
