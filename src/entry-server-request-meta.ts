/**
 * `@xtandard/kit/server/request-meta` — what a request says about its sender, for products that
 * record traffic: bot and link-preview detection (`isBot`, `isPreviewBot`), the client IP
 * (`clientIp`, which reads forwarding headers only with `trustProxy`) and what to keep of it
 * (`protectIp`: drop, truncate, a daily-salted hash, or as-is), edge-platform geo headers
 * (`headerGeo`, `cloudflareGeo`, `lookupGeo`), a small user-agent parser (`parseUserAgent`) and
 * the DNT / GPC opt-out check.
 *
 * Web standards only (`Request`, Web Crypto), no dependencies: browsers, Workers, Deno, Bun and
 * Node ≥ 20.
 *
 * @module
 */

export {
  BOT_PATTERNS,
  HTTP_CLIENT_PATTERNS,
  isBot,
  isPreviewBot,
  PREVIEW_PATTERNS,
  type BotCheckOptions,
} from "./server/request-meta/bots.ts";
export {
  clientIp,
  dailySalt,
  FORWARDED_IP_HEADERS,
  hashIp,
  normalizeIp,
  optedOut,
  protectIp,
  sha256Hex,
  truncateIp,
  type ClientIpOptions,
  type IpHashOptions,
  type IpMode,
} from "./server/request-meta/ip.ts";
export {
  CLOUDFLARE_GEO_HEADERS,
  CLOUDFRONT_GEO_HEADERS,
  cloudflareGeo,
  FASTLY_GEO_HEADERS,
  headerGeo,
  lookupGeo,
  readCloudflareGeo,
  readGeoHeaders,
  VERCEL_GEO_HEADERS,
  type GeoInfo,
  type GeoLookup,
  type HeaderGeoOptions,
} from "./server/request-meta/geo.ts";
export {
  parseUserAgent,
  type DeviceType,
  type ParsedUserAgent,
  type ParseUserAgentOptions,
  type UserAgentParser,
} from "./server/request-meta/user-agent.ts";
