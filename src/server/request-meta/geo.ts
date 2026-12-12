/**
 * The geo port: a {@link GeoLookup} turns a request and its client IP into a {@link GeoInfo}. The
 * built-ins read what edge platforms already attach to every request (Cloudflare's `request.cf`
 * and `cf-ip*` headers, Vercel's `x-vercel-ip-*`, CloudFront's and Fastly's), so no IP database is
 * needed. For self-hosting, wrap any lookup (e.g. MaxMind) in a `GeoLookup` function.
 *
 * Derived fields (a continent from the country, say) are a product's business: the kit only reads
 * and cleans what the platform sends.
 *
 * @module
 */

/** Where a request came from. */
export interface GeoInfo {
  /** ISO 3166-1 alpha-2, uppercase. */
  country?: string;
  /** Two-letter continent code (`EU`, `NA`, …), uppercase, when the platform sends one. */
  continent?: string;
  /** Region / subdivision, as the platform sends it (often ISO 3166-2 without the country). */
  region?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
}

/**
 * Resolve geo for a request and its client IP. The request may be absent (in-process calls). May be
 * async; run it through {@link lookupGeo} to turn errors and malformed results into `{}`.
 */
export type GeoLookup = (
  request: Request | undefined,
  ip: string | undefined,
) => GeoInfo | null | undefined | Promise<GeoInfo | null | undefined>;

/** Header names to read each {@link GeoInfo} field from. */
export interface HeaderGeoOptions {
  country?: string;
  continent?: string;
  region?: string;
  city?: string;
  latitude?: string;
  longitude?: string;
}

/** Cloudflare's geo headers (IP geolocation and the "visitor location" managed transform). */
export const CLOUDFLARE_GEO_HEADERS: Readonly<HeaderGeoOptions> = {
  country: "cf-ipcountry",
  continent: "cf-ipcontinent",
  region: "cf-region",
  city: "cf-ipcity",
  latitude: "cf-iplatitude",
  longitude: "cf-iplongitude",
};

/** Vercel's geo headers. */
export const VERCEL_GEO_HEADERS: Readonly<HeaderGeoOptions> = {
  country: "x-vercel-ip-country",
  region: "x-vercel-ip-country-region",
  city: "x-vercel-ip-city",
  latitude: "x-vercel-ip-latitude",
  longitude: "x-vercel-ip-longitude",
};

/** Amazon CloudFront's viewer headers (enable them in the origin request policy). */
export const CLOUDFRONT_GEO_HEADERS: Readonly<HeaderGeoOptions> = {
  country: "cloudfront-viewer-country",
  region: "cloudfront-viewer-country-region",
  city: "cloudfront-viewer-city",
  latitude: "cloudfront-viewer-latitude",
  longitude: "cloudfront-viewer-longitude",
};

/** Fastly's geo headers (set them from `client.geo.*` in VCL). */
export const FASTLY_GEO_HEADERS: Readonly<HeaderGeoOptions> = {
  country: "fastly-geo-country",
  city: "fastly-geo-city",
};

/** A header value without the "unknown" markers (`XX`, `T1` = Tor, `unknown`), URI-decoded. */
function clean(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  if (!v || v === "XX" || v === "T1" || v.toLowerCase() === "unknown") return undefined;
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

function coordinate(value: unknown): number | undefined {
  const v = typeof value === "number" ? value : clean(value);
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function build(read: (field: keyof HeaderGeoOptions) => unknown): GeoInfo {
  const geo: GeoInfo = {};
  const country = clean(read("country"));
  if (country) geo.country = country.toUpperCase();
  const continent = clean(read("continent"));
  if (continent) geo.continent = continent.toUpperCase();
  const region = clean(read("region"));
  if (region) geo.region = region;
  const city = clean(read("city"));
  if (city) geo.city = city;
  const latitude = coordinate(read("latitude"));
  if (latitude !== undefined) geo.latitude = latitude;
  const longitude = coordinate(read("longitude"));
  if (longitude !== undefined) geo.longitude = longitude;
  return geo;
}

/**
 * Read geo from the named request headers: values are trimmed and URI-decoded, the "unknown"
 * markers (`XX`, `T1`, `unknown`) dropped, country and continent uppercased, coordinates parsed.
 * Missing headers give missing fields; nothing at all gives `{}`.
 */
export function readGeoHeaders(request: Request, names: HeaderGeoOptions): GeoInfo {
  return build((field) => {
    const name = names[field];
    return name ? request.headers.get(name) : undefined;
  });
}

/**
 * Read Cloudflare Workers' `request.cf` (country, continent, region, city, coordinates). `{}` off
 * Workers, or when the object is missing.
 */
export function readCloudflareGeo(request: Request): GeoInfo {
  const cf = (request as Request & { cf?: unknown }).cf;
  if (!cf || typeof cf !== "object") return {};
  const props = cf as Record<string, unknown>;
  return build((field) => props[field]);
}

/**
 * A lookup over request headers. With `names` (one set or several), those headers; without,
 * Cloudflare's then Vercel's. The first set that yields a country wins; otherwise the first that
 * yields a region or city; otherwise `null` (also without a request).
 *
 * @example
 * ```ts
 * headerGeo()(request, ip); // Cloudflare, then Vercel
 * headerGeo({ country: "x-country-code", city: "x-city" }); // any proxy that sets headers
 * headerGeo([CLOUDFRONT_GEO_HEADERS, FASTLY_GEO_HEADERS]);
 * ```
 */
export function headerGeo(names?: HeaderGeoOptions | readonly HeaderGeoOptions[]): GeoLookup {
  const sets: readonly HeaderGeoOptions[] =
    names === undefined
      ? [CLOUDFLARE_GEO_HEADERS, VERCEL_GEO_HEADERS]
      : Array.isArray(names)
        ? names
        : [names as HeaderGeoOptions];
  return (request) => {
    if (!request) return null;
    let fallback: GeoInfo | null = null;
    for (const set of sets) {
      const geo = readGeoHeaders(request, set);
      if (geo.country) return geo;
      if (!fallback && (geo.region || geo.city)) fallback = geo;
    }
    return fallback;
  };
}

/**
 * Cloudflare: `request.cf` on Workers when it has a country, else the `cf-ip*` headers any
 * Cloudflare-proxied origin gets (see {@link CLOUDFLARE_GEO_HEADERS}); `null` when neither has one.
 */
export function cloudflareGeo(): GeoLookup {
  const fromHeaders = headerGeo(CLOUDFLARE_GEO_HEADERS);
  return (request, ip) => {
    if (!request) return null;
    const geo = readCloudflareGeo(request);
    return geo.country ? geo : fromHeaders(request, ip);
  };
}

/**
 * Run a lookup safely: no lookup, a thrown error, a rejected promise or a non-object result give
 * `{}`; fields of the wrong type are dropped, and country and continent uppercased.
 */
export async function lookupGeo(
  lookup: GeoLookup | undefined,
  request: Request | undefined,
  ip: string | undefined,
): Promise<GeoInfo> {
  if (!lookup) return {};
  try {
    const geo = await lookup(request, ip);
    if (!geo || typeof geo !== "object") return {};
    const out: GeoInfo = {};
    const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    const country = str(geo.country);
    if (country) out.country = country.toUpperCase();
    const continent = str(geo.continent);
    if (continent) out.continent = continent.toUpperCase();
    const region = str(geo.region);
    if (region) out.region = region;
    const city = str(geo.city);
    if (city) out.city = city;
    const latitude = num(geo.latitude);
    if (latitude !== undefined) out.latitude = latitude;
    const longitude = num(geo.longitude);
    if (longitude !== undefined) out.longitude = longitude;
    return out;
  } catch {
    return {};
  }
}
