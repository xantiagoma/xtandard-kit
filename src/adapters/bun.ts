/**
 * Bun adapter. Bun serves web-standard handlers natively, so the panel's
 * `fetch` is passed straight through; {@link toBunFetch} binds it and turns
 * Bun's `server` argument into the handler's {@link ConnectionInfo}
 * (`server.requestIP(request)`), so the handler sees the socket address as
 * `info.ip`.
 *
 * ```ts
 * import { toBunFetch } from "@xtandard/kit/adapters/bun";
 *
 * Bun.serve({ port: 3000, fetch: toBunFetch(panel.fetch) });
 * ```
 *
 * @module
 */

import { connectionInfo, type ConnectionInfo, type FetchHandler } from "./node.ts";

/** A `Bun.serve` `fetch` callback. */
export type BunFetch<Server = unknown> = (
  request: Request,
  server: Server,
) => Response | Promise<Response>;

/**
 * The {@link ConnectionInfo} of a request Bun is serving: `server.requestIP(request)`'s address.
 * `{}` when `server` has no `requestIP` (or it throws, or returns `null` for a Unix socket).
 */
export function bunConnectionInfo(request: Request, server: unknown): ConnectionInfo {
  const requestIP = (server as { requestIP?: unknown } | null | undefined)?.requestIP;
  if (typeof requestIP !== "function") return {};
  try {
    const address = (requestIP as (r: Request) => { address?: unknown } | null).call(
      server,
      request,
    );
    return connectionInfo(address?.address);
  } catch {
    return {};
  }
}

/**
 * Pass a fetch handler to `Bun.serve` (or `export default { fetch }`). The handler gets
 * `{ ip: server.requestIP(request).address }` as its second argument.
 */
export function toBunFetch<Server = unknown>(fetch: FetchHandler): BunFetch<Server> {
  return (request, server) => fetch(request, bunConnectionInfo(request, server));
}
