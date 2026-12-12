# Request metadata

What a request says about its sender, for products that record traffic (`@xtandard/links` clicks,
`@xtandard/events` ingest). `@xtandard/kit/server/request-meta` has four parts:

- bot and link-preview detection;
- the client IP, and what to keep of it;
- edge-platform geo;
- a small user-agent parser.

It is mechanism only (ADR 0002). Which IP mode is the default, whether bots are dropped and which
geo source to use are each product's decisions. Everything is web-standard (`Request`, Web
Crypto), with no dependencies, so it runs in browsers, Workers, Deno, Bun and Node ≥ 20.

```ts
import {
  clientIp,
  headerGeo,
  isBot,
  lookupGeo,
  protectIp,
} from "@xtandard/kit/server/request-meta";

// A kit handler gets the socket address as its second argument (see "Adapters").
async function record(request: Request, info?: { ip?: string }) {
  const ua = request.headers.get("user-agent");
  if (isBot(ua)) return;
  const ip = clientIp(request, { trustProxy: env.TRUST_PROXY === "true", socketIp: info?.ip });
  const geo = await lookupGeo(headerGeo(), request, ip); // before the IP is hashed or dropped
  const stored = await protectIp(ip, "hash", { salt: env.IP_SALT }, Date.now());
  // …
}
```

## Bots — `isBot(ua, options?)`, `isPreviewBot(ua)`

A built-in pattern list in the spirit of `isbot`, matched as case-insensitive substrings:

| List                   | What it matches                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `PREVIEW_PATTERNS`     | Unfurlers that fetch a link to render a preview card: Slack, X, Facebook, iMessage, … |
| `BOT_PATTERNS`         | Crawlers, AI crawlers, monitors, headless browsers, scanners                          |
| `HTTP_CLIENT_PATTERNS` | HTTP libraries and API clients: `curl/`, `python-requests`, `node-fetch`, `okhttp`, … |

`isPreviewBot(ua)` is true for `PREVIEW_PATTERNS` only; a missing user agent is not a preview bot.

`isBot(ua, { strict, patterns })`:

- **`strict: true`** (default) is the link-click check. A missing or too-short user agent (under
  5 characters), `HTTP_CLIENT_PATTERNS`, and a user agent without `Mozilla/`, `Opera/` or `Dalvik/`
  are bots too.
- **`strict: false`** is the analytics check. Only `PREVIEW_PATTERNS`, `BOT_PATTERNS` and
  `patterns` match, because server SDKs, scripts and native apps send legitimate events.
- **`patterns`** adds patterns to the built-in lists. Strings match as case-insensitive
  substrings (`""` is ignored); regular expressions are tested as-is (a `g` flag's `lastIndex`
  does not leak between calls).

| Product | Call                                     |
| ------- | ---------------------------------------- |
| links   | `isBot(ua)` and `isPreviewBot(ua)`       |
| events  | `isBot(ua, { strict: false, patterns })` |

## The client IP — `clientIp(request, options?)`

```ts
clientIp(request, { trustProxy, headers, socketIp, fallback });
```

- **With `trustProxy`**, the headers are read in order: `cf-connecting-ip`, `true-client-ip`,
  `x-real-ip`, `fly-client-ip`, then `x-forwarded-for` (`FORWARDED_IP_HEADERS`). The first entry
  of the first non-empty header wins. Pass `headers` to read others.
- **Otherwise**, or when no header is set, it returns `socketIp`. That is the connection's address,
  which every kit adapter now passes to the handler as `info.ip` (see [Adapters](ADAPTERS.md)).
- **Then `fallback`**, then `undefined`.

Forwarding headers are only trustworthy behind a proxy that overwrites them; anyone can send them
otherwise. Behind one, `x-forwarded-for`'s first entry is still whatever the client sent if the
proxy appends instead of replacing, so prefer the proxy's own header (`cf-connecting-ip`,
`x-real-ip`) by passing `headers`.

| Product | Call                                                              |
| ------- | ----------------------------------------------------------------- |
| links   | `clientIp(request, { trustProxy: true })`, the behaviour it ships |
| events  | `clientIp(request, { trustProxy, socketIp })`                     |

`normalizeIp(ip)` trims, drops `[…]` and an IPv6 zone, unwraps an IPv4-mapped address
(`::ffff:1.2.3.4`, which Node reports for IPv4 clients on a dual-stack socket) and lowercases. It
is not applied automatically.

## Keeping the IP — `protectIp(ip, mode, options?, at?)`

| Mode                | Stored                                                        |
| ------------------- | ------------------------------------------------------------- |
| `"drop"`            | nothing (`undefined`)                                         |
| `"truncate"`        | the network, `truncateIp(ip)`: IPv4 `/24`, IPv6 `/48`         |
| `"hash"`            | `hashIp(ip, options, at)`: a daily-salted hash, 32 hex chars  |
| `"keep"` / `"full"` | the address as-is (`"full"` is links' name, `"keep"` events') |

A missing IP, and an unknown mode, give `undefined`: an unknown mode keeps nothing. `options` is
`{ salt, scope }`. `at` (epoch ms, default now) picks the UTC day.

- **`hashIp(ip, { salt, scope }, at)`** is the first 32 hex characters of
  `SHA-256("{salt}:{YYYY-MM-DD}|ip|{scope}|{ip}")`, or of `SHA-256("{salt}:{YYYY-MM-DD}|ip|{ip}")`
  without a scope. links hashes without a scope; events scopes by project. The day in the salt
  makes a hash countable within a day and unjoinable across days.
- **`dailySalt(secret, at)`** is `{secret}:{YYYY-MM-DD}`. Without a secret, a per-process random
  value is used, so hashes change on restart. Set a secret in production.
- **`truncateIp(ip)`** zeroes the last IPv4 octet and keeps the first three IPv6 hextets
  (`2001:db8:85a3::`). An IPv4-mapped address keeps its prefix (`::ffff:1.2.3.0`). Whitespace,
  `[…]` brackets and an IPv6 zone (`%eth0`) are dropped first. It fails closed: a value that is
  not an address gives `undefined`, so `protectIp(…, "truncate")` stores nothing.
- **`sha256Hex(text)`** is the lowercase hex SHA-256 of a UTF-8 string.

Product-specific derivations stay in the product, for example links' daily visitor hash
(`dailySalt` + `sha256Hex` over IP, user agent and tenant).

`optedOut(request)` is true when the request sends `DNT: 1` or `Sec-GPC: 1`.

## Geo — `GeoLookup`

```ts
type GeoLookup = (
  request: Request | undefined,
  ip: string | undefined,
) => GeoInfo | null | undefined | Promise<GeoInfo | null | undefined>;

interface GeoInfo {
  country?: string; // ISO 3166-1 alpha-2, uppercase
  continent?: string; // when the platform sends one, uppercase
  region?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
}
```

The built-ins read what edge platforms already attach, so no IP database is needed. Values are
trimmed and URI-decoded, the "unknown" markers (`XX`, `T1`, `unknown`) are dropped, and country and
continent are uppercased.

- **`headerGeo(names?)`** is a lookup over headers. `names` is one `HeaderGeoOptions` set or an
  array of them; the default is `[CLOUDFLARE_GEO_HEADERS, VERCEL_GEO_HEADERS]`. The first set that
  yields a country wins, then the first that yields a region or city, then `null`.
- **`cloudflareGeo()`** reads Workers' `request.cf` when it has a country, and the `cf-ip*` headers
  otherwise.
- **`readGeoHeaders(request, names)`** and **`readCloudflareGeo(request)`** do the same reads
  without the fallback rules. They return a `GeoInfo` (`{}` when nothing is set).
- **`CLOUDFLARE_GEO_HEADERS`**, **`VERCEL_GEO_HEADERS`**, **`CLOUDFRONT_GEO_HEADERS`** and
  **`FASTLY_GEO_HEADERS`** are the platforms' header names.
- **`lookupGeo(lookup, request, ip)`** runs any lookup safely. No lookup, a throw, a rejection or a
  non-object result give `{}`, and fields of the wrong type are dropped.

Derived fields stay in the product. links, for example, fills a continent from the country.

## User agents — `parseUserAgent(ua, { isBot? })`

```ts
parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) … Safari/604.1");
// { device: "mobile", os: "ios", browser: "safari", bot: false }
```

- **`device`** is `desktop`, `mobile`, `tablet`, `tv`, `console`, `bot` or `unknown`.
- **`os`** and **`browser`** are lowercase families, or `unknown`.
- **`bot`** uses strict `isBot` unless you pass `isBot`.

A product that needs more can plug in any parser with the `UserAgentParser` shape.

## What changed from the products' copies

The kit takes the code from links (`src/clicks/{bots,useragent,privacy,geo}.ts`) and events
(`src/ingest/{bots,ip,geo}.ts`). Each product's documented behaviour is a parameter, as the tables
above show (ADR 0010). These are the fixes, which apply to both products:

- **`truncateIp` on compressed IPv6.** It used to drop the `::` gap, so `2001:db8::1` became
  `2001:db8:1::`, which keeps the last hextet and names another network. It now expands the
  address first (`2001:db8:0::`). An IPv4-mapped address is truncated as IPv4 (`::ffff:1.2.3.0`)
  instead of being kept whole. Addresses that were never compressed truncate as before. Stored
  values are strings and keep reading.
- **`truncateIp` on a value that is not an address (0.1.4).** Both copies returned it unchanged,
  so `"truncate"` could store a raw value it could not parse, such as an IPv6 address with a zone
  (`fe80::1%eth0`). It now returns `undefined` and nothing is stored. A zone and brackets are
  stripped first, so those addresses truncate.
- **`clientIp` with an empty header.** A header that is present but empty (`cf-connecting-ip: `)
  used to stop the lookup. The next header is now read. A single-IP header with a list in it
  yields its first entry.
- **`protectIp` with an unknown mode** keeps nothing (`undefined`) instead of falling through.
- **`isBot` with a global regex in `patterns`** no longer depends on the regex's `lastIndex`.
