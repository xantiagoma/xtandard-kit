# Changelog

All notable changes to `@xtandard/kit` are documented here. The project uses ZeroVer (`0.x`): a
MINOR bump is breaking, a PATCH bump is a fix or a backwards-compatible addition (ADR 0007). Each
entry names the products it affects: wh = webhooks, fl = flags, au = audit, li = links,
en = entitlements, ev = events.

## v0.1.7

A security fix and backwards-compatible additions (ADR 0007: PATCH); products pick them up through
`^0.1` (refresh lockfiles). The CSRF check is on in every panel as soon as the lockfile resolves
0.1.7. `api-surface --diff` against 0.1.6: 17 added (`checkCsrf`, `csrfVerdict`,
`isSimpleRequest`, `CSRF_HEADER`, `CsrfOptions`, `CsrfVerdict`, `requestContext`,
`setRequestContext`, `RequestContext`, `RequestContextAdapter`, runtime and types), 0 removed.
Products: forward a `csrf` option from their panel options, rebuild their UI (the client's CSRF
header), and rebuild images.

### Security

- **Every panel checks for CSRF, on by default (wh, fl, au, li, en, ev, permissions; reported by
  fl).** Panel handlers had no CSRF defence: product routers parse JSON whatever the
  `Content-Type`, and several actions are bodyless `POST`s, so a cookie-session panel relied on
  `SameSite=Lax` alone. `createPanelHandler` now checks every request that is not `GET`, `HEAD` or
  `OPTIONS` before the product's API. It blocks (`403 { code: "CSRF" }`) a request a cross-site
  page can send without a CORS preflight (a `POST` with no `Content-Type` or a form one, and no
  bearer token) unless `Sec-Fetch-Site` says it is same-origin, or its `Origin` is the request
  host, in the new `csrf.allowedOrigins`, or allowed by the panel's `cors`. Bearer and API-key
  requests, JSON requests, `PUT`/`PATCH`/`DELETE` and non-browser clients (no `Origin`) pass. New
  panel option `csrf: { allowedOrigins, enabled }` (or `false`), and new exports `checkCsrf`,
  `csrfVerdict`, `isSimpleRequest`, `CSRF_HEADER` and `CsrfOptions` from `@xtandard/kit/server`.
  The UI client adds `X-Xtandard-Csrf: 1` to `POST`s without a JSON body, and an explicit
  `cors.headers` list allows it. Unit tests, and browser tests (a cross-site form post is blocked;
  same-origin, an allowed origin, bearer and JSON pass). Deployment recipes in `docs/SERVER.md`.
  Products: forward a `csrf` option from their panel options, and rebuild their UI (#46).

### Added

- **`createDrizzleStorage({ run })`: route every operation through your runner (reported by fl).**
  The driver ran each statement on `db` in auto-commit mode, so an app with row-level security
  everywhere could not set its tenant first. `run: (fn) => db.transaction(async (tx) => { await
  tx.execute(sql`select set_config('app.tenant', …, true)`); return fn(tx); })` runs each operation,
  every statement of it, on the transaction. Type tests, and RLS tests on PGlite and on a live
  Postgres (a tenant role and policy; each tenant sees and writes only its own keys) (#46).
- **`delegatedAuth` receives the framework context (reported by fl).** `authenticate(request, ctx,
  context)` now also gets the context the request arrived with: Elysia's (with `derive` /
  `resolve`), Hono's `c`, Express's `req`, Node's `IncomingMessage`. So a principal the framework
  already resolved is reused. The Elysia, Hono, Express and Node adapters attach it; new exports
  `requestContext`, `setRequestContext`, `RequestContext` and `RequestContextAdapter` from
  `@xtandard/kit/adapters/node`. One-argument resolvers keep working. See `docs/AUTH.md` (#46).

## v0.1.6

Fixes and a backwards-compatible addition (ADR 0007: PATCH); products pick them up through
`^0.1` (refresh lockfiles, rebuild the UI). `api-surface --diff` against 0.1.5: 1 added
(`ShellStackBreakpoint`), 0 removed.

### Fixed

- **The `ShellFrame` header works on narrow panels (all products; reported by fl).** It was one
  `h-14` row that never wrapped, so wide header controls were squeezed or clipped (flags moved its
  switchers into a bar of its own below 1024px). When the header is narrower than the new
  `stackBelow` prop (`"sm"` | `"md"` (default) | `"lg"`), `switcher` and `headerExtra` now move to a
  wrapping row under the brand. The width is measured with a CSS container query, so embeds in a
  narrow column stack too. The title truncates instead of the controls, and comboboxes and selects
  keep `min-w-32`. Wide panels keep the same 56px row. New export: `ShellStackBreakpoint`.
  Browser tests at 390px (viewport, and a column on a wide page) with two comboboxes and a button.
  See `docs/UI.md` (#44).

## v0.1.5

Fixes (ADR 0007: PATCH). `api-surface --diff` against 0.1.4: 4 added (`shareElysia2Types` and
its option and result types), 0 removed. Products must rebuild and release a patch: the fix is in
their published `dist/types-elysia2/`, so a lockfile refresh alone does not reach users.

### Fixed

- **A root-entry engine can be passed to the `/elysia2` API (wh, fl, au, li, en, ev,
  permissions).** `tsc -p tsconfig.elysia2.build.json` emitted its own copy of every module the
  adapter reaches, so the `/elysia2` declarations named a different `Events`, `Catalog`, options
  type, … than the root entry. Code like `eventsPanel({ events })` with `events` from
  `createEvents({ catalog })` failed with "Two different types with this name exist".
  `xtandard-kit fix-elysia2-types` now also runs the new `shareElysia2Types`: every module that does
  not import `elysia` re-exports the pack's own declarations (located by rolldown's
  `//#region src/<module>.d.ts` markers), and only the Elysia-specific declarations stay. A fixture
  test runs the real pack and tsc and type-checks a consumer passing a root object to `/elysia2`.
  No product script changes: rebuild with kit 0.1.5. See `docs/BUILD.md` (#42).

## v0.1.4

Fixes (ADR 0007: PATCH); products pick them up through `^0.1` (refresh lockfiles).
`api-surface --diff` against 0.1.3: 1 added (`MysqlServer`), 0 removed. Rebuild images for the
`truncateIp` privacy fix (#40).

### Fixed

- **The Drizzle MySQL storage works on MariaDB (ev, li, and any product on MariaDB).** `setItem`
  and `compareAndSwap` used `CAST(… AS JSON)`, which MariaDB lacks, so every write failed with a
  syntax error. The driver now detects MariaDB on the first such error, or takes
  `mysqlServer: "mariadb"`, and uses statements without the cast: a trailing-space collision
  keeps the stored row and throws `KeyCollisionError`, and swaps compare canonical JSON text.
  MySQL statements, and the stored format on both, are unchanged. The conformance suite now runs
  on MariaDB 11 in CI (`MARIADB_URL`; the reusable `ci.yml` takes an optional `mariadb-image`).
- **`truncateIp` fails closed (li, ev).** A value that is not an IP address used to be returned
  unchanged, so `protectIp(…, "truncate")` and links' `privacy.ip: "truncate"` could store it raw.
  It now returns `undefined` (nothing is stored). Whitespace, `[…]` brackets and an IPv6 zone
  (`fe80::1%eth0`) are stripped first, so those addresses still truncate. Its return type is now
  `string | undefined`. Rebuild images to pick up this privacy fix.

## v0.1.3

Backwards-compatible additions (ADR 0007: PATCH); products pick them up through `^0.1` (refresh
lockfiles). `api-surface --diff` against 0.1.2: 15 added, 0 removed. No image rebuild needed:
nothing changes until a product switches to the new helpers.

### Added

- **`@xtandard/kit/server/request-meta` (li, ev):** the request-metadata helpers both
  traffic-recording products had copies of: `isBot` / `isPreviewBot` and the pattern lists,
  `clientIp` (forwarding headers only with `trustProxy`; links' behaviour is
  `{ trustProxy: true }`), `protectIp` with `drop | truncate | hash | keep | full`, `hashIp`
  (optional `scope`: events scopes by project, links doesn't), `truncateIp`, `dailySalt`,
  `sha256Hex`, `normalizeIp`, `optedOut`, the geo port (`headerGeo`, `cloudflareGeo`,
  `lookupGeo`, the Cloudflare / Vercel / CloudFront / Fastly header sets) and `parseUserAgent`.
  See `docs/REQUEST_META.md` (#37).
- **The socket address reaches handlers (all products; li and ev read it):** every adapter
  and `startServer` now call the handler as `fetch(request, info)`, with `info.ip` the peer's
  socket address. That is Bun's `server.requestIP`, Node's `req.socket.remoteAddress`, Express's
  `req.ip`, Hono's `c.env` (Bun, `@hono/node-server`, Deno) or Elysia's `ctx.server`. Next.js
  exposes none. The second argument is optional, so existing handlers are unchanged.
  `createPanelHandler` passes it to `api(request, path, info)`, and the router exposes it as
  `call.info`. New exports: `ConnectionInfo`, `connectionInfo`, `nodeConnectionInfo`,
  `bunConnectionInfo`, `expressConnectionInfo`, `honoConnectionInfo`, and `HonoHandlerOptions`
  (`ip` override) (#38).

### Fixed (in the moved code; reaches each product when it switches)

- **`truncateIp` on compressed IPv6 (li, ev):** `2001:db8::1` became `2001:db8:1::`, keeping the
  last hextet; it now expands first (`2001:db8:0::`). IPv4-mapped addresses truncate as IPv4.
- **`clientIp` (li, ev):** an empty forwarding header no longer hides the next one.
- **`protectIp` (li, ev):** an unknown mode keeps nothing.

## v0.1.2

A storage fix. Backwards compatible; products pick it up through `^0.1` (refresh lockfiles).
**Rebuild images:** entitlements (`docker.yml` with `refresh-kit: true`).

### Fixed

- **storage, `watch` unsubscribe (en; any product that watches Redis storage):** calling a watch's
  unsubscribe twice made the Redis driver call `disconnect()` on an already closed subscriber, and
  node-redis rejects that with "The client is closed" (an unhandled rejection). Entitlements'
  engine `close()` unsubscribes twice, so every `close()` over Redis storage hit it. Unsubscribe
  functions from the Redis and file drivers and from `withWatch()` now run once; later calls are
  no-ops. Found by `@xtandard/permissions` (#32).

### Tests

- The conformance suite gains **"unsubscribing twice is a no-op"** for every watchable driver, so
  each product's suite holds its wrapped drivers to it. The fake Redis subscriber
  (`storage/testing`) rejects a second `disconnect()` like node-redis.

### Docs

- `docs/REPORT.md`: the final migration report (#30), listed in the site manifest (#31);
  `docs/STORAGE.md`: the conformance runner closes each case's storage (#29).

## v0.1.1

Fixes and additions found by migrating the five products onto the kit. Backwards compatible.

### Fixed

- **file storage, `legacy: "read-through"` (fl):** a key whose raw segments are valid encoded names
  (`x/a%25/k`, `x/^a`) could read or delete another key's file (`x/a%/k`, `x/A`). The read-through
  path is now used only when it is unambiguous, and the conformance suite also runs in read-through
  mode.
- **server, Node 20.0–20.15** (wh, fl, au, li, en; `engines` allow Node 20): the panel served the "UI
  not built" fallback page instead of the SPA, because `process.getBuiltinModule` is missing there.
  `resolveUiDir` and `isMainModule` now work without it.
- **cli:** `isMainModule` compares a path it can't resolve as written, instead of returning `false`.
- **cli:** `parseArgs` keeps negative numbers and a bare `-` as values (`--value -5`,
  `--limit -1`, `--reason -`). Only `--…` and configured short flags start a new flag (en).
- **ui:** `SectionCard` is a named region: a string `title` labels the `<section>` (`aria-label`),
  as entitlements' card did. It gains `flush`, `id` and `aria-label` props, and its header wraps.
- **storage/mongodb:** `isDuplicateKey` also recognises E11000 inside bulk-write `writeErrors`.
- **tokens, util:** `createScopedTokens` and `createIdGenerator` read the clock late, so fake timers
  that swap the global `Date` (`vi.setSystemTime`) move token expiry and id time.
- **site:** the sync overwrites only the listed public assets, instead of deleting `site/public/`
  (li commits files there).
- **workflows:** `ci.yml` starts ClickHouse with a CI-only password and a health check, and exports
  `CLICKHOUSE_URL`, `CLICKHOUSE_USER` and `CLICKHOUSE_PASSWORD` (li).
- **workflows:** `kit-release.yml` and the product `release.yml` template in `docs/WORKFLOWS.md`
  publish `./pack/<tarball>`. A bare `pack/<tarball>` is read by npm as a GitHub repo, so the
  publish failed (wh, fl, au, li, en: fixed in each product's migration PR).
- **tokens:** `create()` signs the claims `validateClaims` returns, so `verify` yields exactly what
  was signed (a normalising validator was ignored at mint time).

### Added

- **storage:** a `subpath` option on the sqlite, libsql, postgres, mongodb, redis and drizzle
  factories, so errors (a missing peer, a missing `client`/`url`…) name the product's import path.
- **cli:** `storageRegistryFrom(loaders)` builds a CLI storage registry over a product's own entry
  modules, so capability layers and persisted defaults survive. `isMainModule(import.meta.url)`
  accepts a URL (a bare `import.meta` warns in CJS builds).
- **util:** `validateKeySegment(value, path, { maxLength })`.
- **util:** `@xtandard/kit/util/core`, the dependency-free part of `util` (durations, ids, canonical
  JSON, types), which never loads `valibot` (en).
- **server/router:** `readonlyMessage` may be a function of the route (en).
- **cli:** `storageFromEnv` and `resolveStorageConfig` take a `driver` override, e.g. from a
  `--storage` flag (en).
- **storage/drizzle internals:** `DrizzleLikeDatabase` has optional `execute` and `transaction`
  (en's counters).
- **build:** the example runner gets a `seed` step, and `demo` is optional.
- **storage/testing:** a `padSpaceKeys` capability, so the trailing-space case expects
  `KeyCollisionError` on a PAD SPACE MySQL key column (the products' default) instead of failing.
- **storage internals:** `SqliteExecutor.atomic(statements)` runs multi-statement writes all or
  nothing (`BEGIN IMMEDIATE` on bun:sqlite, a write `batch` on libSQL), for product tables (au's
  event log, en's counters). `LibsqlClientLike` gains an optional `batch`.
- **util:** `canonicalStringify` accepts `undefined` members and items, like `JSON.stringify`
  (`CanonicalInput`).

## v0.1.0

The first release: one implementation of the infrastructure the five xtandard products copied from
each other. It takes the best piece of each copy and every bug fix from every copy. See
[`docs/research/inventory.md`](docs/research/inventory.md) for what it replaces, and
[`PLAN.md`](PLAN.md) and [`docs/ADR/`](docs/ADR/) for the design. All five products are affected.

### Storage

- **`@xtandard/kit/storage`.** The neutral `KvStorage` contract with the `watch` and
  `compareAndSwap` capabilities and their guards. `TransactionalKvStorage` is kept as a deprecated
  type only. Also:
  - `withWatch` (spread-safe) and `pgListenNotify` (the channel is a parameter);
  - escaping, canonical-JSON and key-segment helpers.
- **Ten drivers,** with compare-and-swap on every one except Cloudflare KV and unstorage:
  - memory (`onWrite` hook);
  - file: atomic writes, empty-segment encoding, legacy `ignore`/`warn`/`read-through` modes,
    `migrateFileStorage`;
  - `bun:sqlite` and libSQL: one shared core, `GLOB` prefixes;
  - Postgres: `COLLATE "C"` on new tables, `postgresStorageSchema`;
  - MongoDB: `$expr`/`$literal` CAS;
  - Redis and RedisJSON: SCAN results de-duplicated, glob-escaped `PSUBSCRIBE`, an `onWrite` hook,
    sorted-set commands on `RedisLike`;
  - Cloudflare KV;
  - unstorage: trailing-`$` and empty-segment encoding, with legacy read-through;
  - Drizzle on Postgres, MySQL and SQLite: dialect detection, `KeyCollisionError`.

  Peers load lazily, and `…/internals` subpaths expose connections, executors and codecs for product
  capabilities (ADR 0004).
- **Drizzle table factories** `drizzle/{pg,mysql,sqlite}`: `pgKvTable`, `mysqlKvTable`,
  `sqliteKvTable` with a required `name`, `textC`, `binVarchar`, and `keyCollation` options. These
  keep existing schemas stable.
- **Stored data stays compatible (ADR 0005):**
  - writes are canonical JSON;
  - compare-and-swap still works on legacy non-canonical rows, documents and values;
  - new-table DDL only;
  - permanent stored-data fixtures for every product's legacy representations.
- **`@xtandard/kit/storage/testing`:**
  - the runner-injected conformance suite (vitest or `bun:test`): the union of every copy's cases
    plus new regression cases;
  - declared capabilities are checked against the storage, so cases are never skipped silently;
  - `fakeRedis()` with an `eval` hook for a product's own Lua scripts.
- **Fixed in every copy:**
  - MySQL: `getKeys` skipped keys with supplementary characters such as emoji, because an indexed
    `LIKE` on `utf8mb4_bin` misses them. It now uses a range scan plus `startsWith`.
  - MySQL: keys that differ only by trailing spaces collided on a `utf8mb4_bin` key, which is
    PAD SPACE. Reads, removes and swaps are now byte-exact, and a colliding write throws
    `KeyCollisionError` with migration SQL. NO PAD collations are opt-in.
  - unstorage, Postgres and Drizzle: stored strings that look like JSON (`"123"`) came back parsed
    (`123`).
  - Redis CAS treated `{}` and `[]` as equal.
  - A failed connection or DDL is retried instead of being cached forever.
- **Fixed in some copies** (inventory §3.2), now everywhere:
  - file-watch removals and atomic file writes;
  - escaped Redis `PSUBSCRIBE` and SCAN de-duplication;
  - empty key segments;
  - unstorage `$`;
  - Postgres `COLLATE "C"`, SQLite `GLOB`, the Mongo `startsWith` post-filter;
  - canonical JSON;
  - Mongo CAS with `$`-prefixed keys, MySQL Drizzle CAS;
  - `deepEqual` own-properties check.

### Server

- **`auth`:** `none`, `basic` and `delegated`, with a parameterised realm.
- **`authorization`:**
  - `defineActions` (typed action lists → sets and predicates);
  - the role engine with readonly `RolePolicy` arrays, `none` and `delegated`.
- **`hooks`:** the generic before/after runner, `isNamed` for cross-bundle errors, and `hooks/log`
  with `json`, `source` and `describe`.
- **`tokens`:** `createScopedTokens`. It verifies every product's existing portal and viewer tokens,
  rejects an empty secret, supports secret rotation and takes an injectable clock.
- **`util`:**
  - durations, including weeks, and `parseDurationList`;
  - id generators in the three persisted formats (monotonic, integer milliseconds);
  - the validation core: finite JSON values, no trailing `.` in root issue paths,
    `validateKeySegment`, `validateUrl`, `parseInput`.
- **`testing`:** `createTestClock` and `collectingSink`.
- **`server`:**
  - `createPanelHandler`: in-panel `/healthcheck`, `no-cache` SPA HTML, `close()` for background
    tasks;
  - `renderIndexHtml` escapes the title, base href and U+2028;
  - `match()` treats a malformed `%` escape as no match (404), not a 500;
  - name-based `mapError`, including `*TokenError` → 401 across bundles;
  - a throwing auth provider is a 500, not a 401;
  - scoped tokens never fall back to host auth;
  - `node:fs` loads lazily, for Workers.
- **`server/router`:** a declarative router with `405` + `Allow` and a parameterised readonly status,
  plus OpenAPI generated from the route table with an explicit version.
- **Adapters:**
  - one Fetch↔Node bridge for Express and the CLI: it keeps every `Set-Cookie`, streams with
    backpressure, appends multi-value headers and re-serialises parsed bodies;
  - Elysia `createPass` (PATCH/DELETE, stale `content-length`, multi-mount, a `raw` route) on
    Elysia 1 and 2;
  - Hono `mountPanel`/`waitUntilOf`;
  - Next `toNextHandler`.
- **`cli`:**
  - `AUTH_MODE` and `STORAGE_DRIVER` fail closed on unknown values, and empty variables count as
    unset;
  - `storageFromEnv` is generic over product roles, with per-role table names;
  - connection strings stay out of the startup banner;
  - `isMainModule` is the self-run guard.

### UI

- **`@xtandard/kit/ui`, `/ui/embed`, `/ui/styles.css`:** the shared admin shell:
  - primitives, a theme store keyed per product, `createApiClient`, `takeTokenFromUrl`, `bootSpa`;
  - `ShellFrame` + `useShellConfig`, bits, format helpers, `BrandMark`;
  - `createEmbed`;
  - a base stylesheet with `@source` for Tailwind.
- **UI fixes carried over:**
  - the portal waits for `/config`, and a token means portal (wh lacked this);
  - the token is stripped from the URL (wh, au, li lacked this);
  - memory routing keeps the query string, and swapping the token refetches (wh, au, en lacked
    this);
  - the host-theme watcher guards a missing `MutationObserver` (fl lacked this).

### Tooling

- **`@xtandard/kit/build` and the `xtandard-kit` bin:**
  - `scope-embed-css`, `fix-elysia2-types`;
  - `api-surface [--diff]`, the no-removals gate for migrations and kit patches;
  - config factories for vite-plus, the UI, the embed and Playwright;
  - the example runner, reusable embed-CSS and theme test suites, `tsconfig/{base,react}.json`.
- **`@xtandard/kit/site`:** the docs-site tooling (manifest, sync with one pending-guide design, the
  TypeDoc plugin naming each entry after its subpath, API overviews, `defineXtandardSite`).
- **Reusable GitHub workflows:**
  - `ci.yml`: optional services, and redis:8 so RedisJSON runs;
  - `pages.yml`;
  - `docker.yml`: smoke-tested before push, `refresh-kit` for kit patches;
  - `release-prepare.yml`: `npm publish` stays in each repo's own workflow, for trusted publishing.

  The kit's own site is live at https://me.xantiagoma.com/xtandard-kit/.
