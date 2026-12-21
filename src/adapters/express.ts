/**
 * Express adapter: a middleware factory over the shared Node bridge
 * (`@xtandard/kit/adapters/node`). No `express` import at runtime — only its
 * types.
 *
 * Mount it before or after body-parser middleware: a body already parsed by
 * `express.json()` / `express.urlencoded()` / `express.text()` /
 * `express.raw()` is re-serialised. Multiple `Set-Cookie` headers are kept and
 * response bodies are streamed with backpressure.
 *
 * ```ts
 * import express from "express";
 * import { toExpressMiddleware } from "@xtandard/kit/adapters/express";
 *
 * const app = express();
 * app.use("/webhooks", toExpressMiddleware(panel.fetch));
 * ```
 *
 * @module
 */

import type { NextFunction, Request as ExRequest, Response as ExResponse } from "express";
import {
  connectionInfo,
  toWebRequest,
  writeWebResponse,
  type ConnectionInfo,
  type FetchHandler,
  type NodeRequest,
  type ToWebRequestOptions,
} from "./node.ts";
import { setRequestContext } from "./request-context.ts";

/** An Express middleware. */
export type ExpressMiddleware = (req: ExRequest, res: ExResponse, next: NextFunction) => void;

/** Options for {@link toExpressMiddleware}. */
export interface ExpressMiddlewareOptions extends ToWebRequestOptions {
  /**
   * Call `next()` (instead of answering) when the handler returns this status,
   * e.g. `404`, so routes mounted after the panel still run. Default: never.
   */
  fallthroughStatus?: number;
}

/**
 * The {@link ConnectionInfo} of an Express request: `req.ip`, which honours the
 * app's `trust proxy` setting (the socket address by default), else the
 * socket's remote address.
 */
export function expressConnectionInfo(req: ExRequest): ConnectionInfo {
  return connectionInfo(req.ip || req.socket?.remoteAddress);
}

/**
 * Serve a fetch handler from Express. Errors go to `next(error)`. The handler
 * gets {@link expressConnectionInfo} as its second argument, and the request
 * carries `req` as its context (`requestContext(request)`, read by
 * `delegatedAuth`), so `req.user` or `req.res.locals` set by your middleware is
 * reused.
 *
 * Use with `app.use(path, middleware)`: the panel sees `req.originalUrl`, so
 * set its `basePath` to the mount path.
 */
export function toExpressMiddleware(
  fetch: FetchHandler,
  options: ExpressMiddlewareOptions = {},
): ExpressMiddleware {
  return (req, res, next) => {
    void (async () => {
      const request = setRequestContext(
        await toWebRequest(req as unknown as NodeRequest, options),
        {
          adapter: "express",
          ctx: req,
        },
      );
      const response = await fetch(request, expressConnectionInfo(req));
      if (
        options.fallthroughStatus !== undefined &&
        response.status === options.fallthroughStatus
      ) {
        await response.body?.cancel().catch(() => undefined);
        next();
        return;
      }
      await writeWebResponse(res, response, request);
    })().catch(next);
  };
}
