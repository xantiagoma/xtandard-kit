# Server

The HTTP side of a panel. Each product's `createFetchHandler` is a thin wrapper over these pieces:

- `@xtandard/kit/server`: the panel handler, `index.html`, base path, CORS and the API plumbing.
- `@xtandard/kit/server/router`: an optional declarative router plus an OpenAPI generator.
- `@xtandard/kit/server/request-meta`: bots, the client IP, IP privacy, geo and user agents, for
  products that record traffic ([Request metadata](REQUEST_META.md)).

Everything is web-standard (`Request` → `Response`), so the same handler runs under Bun, Node (via
`@xtandard/kit/adapters/node`), Hono, Elysia, Express, Next.js and Workers.

## The panel — `createPanelHandler`

```ts
import { createPanelHandler, intervalTask, requireOneOf, resolveUiDir } from "@xtandard/kit/server";

export function createFetchHandler(options: WebhooksPanelOptions) {
  requireOneOf("createFetchHandler", options, ["storage", "core"]); // product guard
  const panel = createPanelHandler({
    basePath: options.basePath, // "/webhooks" → everything below is relative to it
    title: options.title ?? "@xtandard/webhooks",
    logoUrl: options.logoUrl,
    readonly: options.readonly,
    globalName: "__WEBHOOKS_CONFIG__", // the SPA's bootstrap global
    uiDir: options.uiDir ?? resolveUiDir(import.meta.url), // the product's dist/ui
    cors: options.cors,
    api: (request, path) => handleApiRequest(request, path, ctx), // product routes
    bootstrap: () => ({ version: VERSION }), // extra bootstrap fields
    openapi: () => buildOpenApiDocument({ … }),
    tasks: [intervalTask("1m", () => core.sweep(), { source: "@xtandard/webhooks" })],
  });
  return { fetch: panel.fetch, close: panel.close, core };
}
```

Request flow:

| Step | Request                                    | Response                                                           |
| ---- | ------------------------------------------ | ------------------------------------------------------------------ |
| 1    | `OPTIONS` (with `cors`)                    | preflight `204`                                                    |
| 2    | not `GET`, `HEAD` or `OPTIONS`             | the [CSRF check](#csrf): `403` for a cross-site form-style request |
| 3    | `GET /healthcheck`                         | `{ ok: true }`, inside the panel (`healthcheck: false` off)        |
| 4    | anything                                   | the product's `api(request, path, info)`, unless it returns `null` |
| 5    | `GET /api/openapi.json`, `/openapi.json`   | `openapi()` (public)                                               |
| 6    | any other method                           | `405`, `Allow: GET, HEAD`                                          |
| 7    | a file in `uiDir`                          | the file; `assets/*` are cached immutable, the rest `no-cache`     |
| 8    | a missing path with an extension (`/x.js`) | `404` (not masked by the SPA)                                      |
| 9    | anything else                              | the SPA `index.html`, `cache-control: no-cache`                    |

- `panel.fetch(request, info?)` takes the adapter's connection info (`info.ip`, the socket address;
  see [Adapters](ADAPTERS.md)) and passes it to `api` as its third argument, or `{}` when it gets
  none.
- `close()` stops every task, once, and is safe to call repeatedly.
- `intervalTask(every, run)` is an `unref`'d timer. A run that rejects is reported, never thrown.
- Only links had steps 3 and 9 before; every panel now has them. An embedded panel gets a
  healthcheck, and an upgrade never serves a stale `index.html` that points at deleted hashed
  assets.

### CSRF

Cookie sessions make every panel mutation a CSRF target: a page on another site can post a form to
the panel, and the browser attaches the cookies (`SameSite=Lax` stops that for `POST`, but not for
a sibling subdomain, nor for cookies set `SameSite=None`). Product routers parse JSON whatever the
`Content-Type`, and several actions are bodyless `POST`s, so a forged form is enough. The panel
therefore checks every request that is not `GET`, `HEAD` or `OPTIONS` before the product's API
runs. **It is on by default.**

A browser sends a cross-site request without a CORS preflight only when it is a _simple_ request:
`POST`, only safelisted headers, and no `Content-Type` or one of `application/x-www-form-urlencoded`,
`multipart/form-data`, `text/plain`. Any other request reaches the panel only after a CORS layer
(the panel's `cors`, or your framework's) allowed its origin. So a mutation passes when:

| Passes                                                                                                       | Why                                                 |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `Authorization` with a scheme other than `Basic` (a bearer token, an API key)                                | a browser never attaches one by itself              |
| a method other than `POST`, a non-form `Content-Type` (`application/json`, `text/csv`), or `X-Xtandard-Csrf` | it was preflighted: a CORS layer allowed its origin |
| `Sec-Fetch-Site: same-origin` (or `none`)                                                                    | the browser says it is same-origin                  |
| `Origin` in `csrf.allowedOrigins`, or allowed by the panel's `cors.origin` (`"*"` trusts nobody)             | you trust that origin                               |
| `Origin` equal to the request host (`Host`, `X-Forwarded-Host`), from a browser without `Sec-Fetch-Site`     | same-origin, from an older browser                  |
| no `Origin` and no `Sec-Fetch-Site`                                                                          | not a browser: curl, a server, a webhook            |

Anything else gets `403 { error, code: "CSRF" }`: a cross-site form post, a bodyless cross-site
`POST`, a `text/plain` body with JSON in it, `Origin: null`. `Basic` credentials are checked like
cookies, because browsers replay them.

```ts
createPanelHandler({
  // …
  csrf: { allowedOrigins: ["https://app.example.com"] }, // or (origin) => boolean
  // csrf: false,                                        // or { enabled: false }: off
});
```

The kit's UI client (`createApiClient`) adds `X-Xtandard-Csrf: 1` to `POST`s that have no JSON body
(bodyless actions, `FormData`, `text/plain`), and an explicit `cors.headers` list always allows that
header in preflights. For a product that answers routes before the panel, `checkCsrf(request,
options, cors)` returns the `403` (or `null`), and `csrfVerdict` returns the reason.

#### Deployment recipes

- **Same origin** (the panel mounted in your app, or served at its own origin with its own SPA):
  nothing to do. Browsers send `Sec-Fetch-Site: same-origin`.
- **Behind a reverse proxy:** nothing to do for current browsers. For browsers without
  `Sec-Fetch-Site`, the proxy must pass the public host as `Host` or `X-Forwarded-Host`.
- **A cross-origin embed with cookies** (the UI on `app.example.com`, the panel on
  `admin.example.com`): set the panel's `cors: { origin: ["https://app.example.com"], credentials:
true }`; that origin is then trusted. If your framework handles CORS instead, JSON and
  `PUT`/`PATCH`/`DELETE` requests already pass. Bodyless `POST`s pass once the UI is built with kit
  0.1.7 or later (it sends `X-Xtandard-Csrf`); until then, list the origin in `csrf.allowedOrigins`.
- **Scripts and services:** use a bearer token or an API key, or send JSON. A request with no
  `Origin` (curl, a backend) is never blocked.
- **Webhook intake and other server-to-server endpoints:** not affected (no `Origin`).
- **Opting out:** `csrf: false`, only when something else already guards mutations (a gateway that
  checks `Origin`, a VPN with no browser access, an anti-CSRF token of your own).

### UI directory and Workers

`resolveUiDir(import.meta.url)` finds the product's built SPA (fl 7475369):

- `./ui` next to the compiled chunk, for npm consumers;
- `<repo>/dist/ui` when running from source.

`node:fs` and `node:path` are loaded lazily, and only when a file is served. On a runtime without
them (Workers without `nodejs_compat`), `resolveUiDir` returns `undefined`. The panel then serves
the API and a small fallback page.

On Node 20.0–20.15, which lacks `process.getBuiltinModule`, `resolveUiDir` cannot check which
directory exists, so it assumes the compiled layout (`./ui`, the npm case). Running from source on
those versions needs an explicit `uiDir`.

## `renderIndexHtml`

```ts
await renderIndexHtml(uiDir, {
  globalName: "__WEBHOOKS_CONFIG__",
  config: { title, basePath, readonly },
});
```

It injects `<base href="<basePath>/">` and `window.<globalName> = <config>` into the built
`index.html`, or into a fallback page when there is none. Everything operator-controlled is escaped:

- the title (HTML);
- the base href (attribute);
- the JSON (`<`, `>`, U+2028/U+2029).

`$` sequences in the config are kept verbatim. Before, only links escaped the base href and U+2028,
and webhooks, flags and audit wrote the title raw.

## API plumbing

For products that keep a hand-written router:

```ts
import {
  authenticate,
  authorize,
  error,
  HttpError,
  intParam,
  json,
  mapError,
  match,
  methodNotAllowed,
} from "@xtandard/kit/server";
```

- `json(data, status?, headers?)`, `error(status, message, extra?)` → `{ error, ...extra }`,
  `methodNotAllowed(allow)` (sets `Allow`), `noContent()`.
- `HttpError(status, message, extra)` short-circuits from inside a handler.
- `match("/api/items/:id", path)` → decoded params or `null`. **A malformed `%` escape is no
  match (404), never a `URIError` (500).**
- `intParam(value, { invalid, positive, name })`: `invalid: "throw"` (400; audit, entitlements) or
  `"ignore"` (webhooks, flags, links). This is part of each product's HTTP contract (ADR 0010).
- `requireOneOf(caller, options, ["storage", "core"])` is the "requires storage or core" guard.

### Errors — `mapError(err, errors)`

```ts
mapError(err, {
  NotFoundError: { status: 404, code: "NOT_FOUND" },
  PortalTokenError: { status: 401, code: "PORTAL_TOKEN" },
  ReadonlyError: { status: 423, code: "READONLY" },
  ValidationError: { status: 400, code: "VALIDATION", extra: (e) => ({ errors: e.errors }) },
  CsvParseError: (e) => error(400, e.message, { code: "BAD_CSV" }),
});
```

- Errors are mapped **by name**, so a class copy from another bundle still maps. flags used
  `instanceof`, which turned those errors into 500s.
- Built-ins, each overridable by an entry with the same name:
  - `HttpError`;
  - `HookDeniedError` from any bundle → its status, `HOOK_DENIED`;
  - a kit `TokenError`, or any error named `*TokenError` (`PortalTokenError`, `ViewerTokenError`,
    also from another bundle) → 401 `TOKEN`;
  - `ValidationError` → 400 with `errors`;
  - `SyntaxError` → 400 "Invalid JSON body".
- Anything else → 500 with the error's message.

### Authentication — `authenticate(request, { auth, scoped })`

```ts
const who = await authenticate(request, {
  auth, // the host's AuthProvider
  scoped: {
    prefix: "whpt_",
    verify: async (token) => (await portalTokens.verify(secret, token)).claims,
    principal: (grant) => ({ id: `portal:${grant.app}`, metadata: { portal: true } }),
  },
});
// who = { principal, scoped: grant | null }
```

- A `Bearer <prefix>…` header takes the scoped lane:
  - a valid token yields the scoped principal;
  - an invalid or expired token **throws** (→ 401), and never falls back to the host's auth.
- Otherwise the host provider runs. **A provider that throws propagates as a 500**; it is not
  turned into 401 (wh 543e1fa; flags lacked it).

### Authorization — `authorize(who, { action, resource, request }, { authorization, scope })`

A scoped principal is decided by `scope(grant, action, resource)` alone. **The host provider is
never consulted for it**, and without `scope` it is denied. Everyone else goes to the host's
`AuthorizationProvider`.

## The declarative router — `@xtandard/kit/server/router`

This is entitlements' design. One route table drives dispatch, authentication, authorization, the
readonly switch, `405` + `Allow`, body validation and the OpenAPI document, so the router and its
docs can't drift. Adopting it is optional.

```ts
import { buildOpenApiDocument, createRouter, type Route } from "@xtandard/kit/server/router";

const ROUTES: Route<Action, Resource, Ctx, Grant>[] = [
  {
    method: "POST",
    path: "/api/endpoints",
    operationId: "createEndpoint",
    summary: "Create an endpoint",
    tag: "endpoints",
    action: "endpoint:write", // absent = public
    body: "EndpointInput", // component schema name (OpenAPI)
    resource: (c) => ({ type: "endpoint", app: c.query.get("app") ?? undefined }),
    response: { status: 201, schema: "Endpoint", description: "Created" },
    handle: async (c) => json(await c.ctx.core.upsertEndpoint(await c.body(endpointSchema)), 201),
  },
];

const router = createRouter({
  routes: ROUTES,
  context: { core },
  auth,
  authorization,
  scoped: { ...scopedAuth, allows: (grant, action, resource) => grant.app === resource.app },
  isMutatingAction,
  readonly: options.readonly, // or () => core.readonly
  readonlyStatus: 403, // 403 wh/fl/li, 423 au/en (ADR 0010)
  readonlyMessage: (route) => `Cannot ${route.operationId}: the panel is readonly.`, // or a string
  errors: ERROR_MAP,
});
createPanelHandler({ …, api: router.handle });
```

For each request:

1. Match the path, collecting the methods it supports (`HEAD` is served by `GET`). A wrong method
   gets `405` with `Allow`; an unknown path under `/api/` gets a JSON `404`; anything else gets
   `null`.
2. Authenticate, for routes with an `action` or with `authenticate: true` (e.g. `/config`).
3. Answer `401`, or the provider's `challenge()`, when there is no principal.
4. Resolve the route's `resource(call)`.
5. Authorize, then apply readonly to mutating actions (`readonlyStatus`, `code: "READONLY"`).
6. Run the handler.

- `call.body(schema)` parses the JSON body once and validates it with valibot. An empty body is
  `{}`, and invalid JSON is a 400.
- `call.info` is the connection info `handle(request, path, info)` received from the panel
  (`info.ip`, the socket address), or `{}`.
- Every thrown error goes through `mapError(err, errors)`.

### OpenAPI

```ts
buildOpenApiDocument({
  routes: router.routes,
  title,
  version: VERSION, // required: the copies hard-coded "0.1.0"
  basePath,
  tags,
  schemas, // components.schemas
  bearerDescription: "Portal tokens (whpt_…)",
  isMutatingAction,
  readonlyStatus: 403,
  operation: (spec, op) => op, // per-operation hook
});
```

Each operation gets:

- path and query parameters, `requestBody` from `body`, and the success response;
- `400` when the route has a body or query parameters;
- `401`/`403` for routes with an action, plus the readonly status for mutating actions;
- `404` when the path has parameters;
- `x-action`, or `security: []` for public routes.

Routes with `hidden: true` are left out.
