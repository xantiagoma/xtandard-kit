/**
 * The client IP: where it comes from ({@link clientIp}) and what a product keeps of it
 * ({@link protectIp}: drop, truncate, a daily-salted hash, or as-is).
 *
 * Hashing is `SHA-256("{secret}:{YYYY-MM-DD}|ip|[{scope}|]{ip}")`, the first 16 bytes as hex (32
 * characters). The UTC-day salt rotates daily, so a hash counts uniques within a day and can't be
 * joined across days (or scopes); with a secret it can't be brute-forced from the IPv4 space. Web
 * Crypto only: browsers, Workers, Deno, Bun, Node ≥ 20.
 *
 * @module
 */

/**
 * The headers {@link clientIp} reads when `trustProxy` is set, in order: Cloudflare, Akamai /
 * Cloudflare Enterprise, nginx, Fly.io, then the first `X-Forwarded-For` entry.
 */
export const FORWARDED_IP_HEADERS: readonly string[] = [
  "cf-connecting-ip",
  "true-client-ip",
  "x-real-ip",
  "fly-client-ip",
  "x-forwarded-for",
];

/** Options for {@link clientIp}. */
export interface ClientIpOptions {
  /**
   * Read the forwarding headers (`headers`). Only safe behind a proxy that sets them: anyone can
   * send them otherwise. Default `false`.
   */
  trustProxy?: boolean;
  /**
   * The headers to read with `trustProxy`, in order. The first entry of the first non-empty one
   * wins (a comma-separated list such as `X-Forwarded-For` yields its first address). Default
   * {@link FORWARDED_IP_HEADERS}.
   */
  headers?: readonly string[];
  /**
   * The socket address, as the adapter reports it (`info.ip` of a kit handler, Bun's
   * `server.requestIP(request)`). Used without `trustProxy`, or when no header is set.
   */
  socketIp?: string | null | undefined;
  /** Returned when nothing else yields an address. */
  fallback?: string | undefined;
}

/**
 * The best-effort client IP: with `trustProxy`, the first forwarding header that is set; otherwise
 * (or when none is set) `socketIp`, then `fallback`.
 *
 * @example
 * ```ts
 * import { clientIp } from "@xtandard/kit/server/request-meta";
 *
 * // A kit handler receives the socket address as its second argument.
 * const fetch = (request: Request, info?: { ip?: string }) => {
 *   const ip = clientIp(request, { trustProxy: env.TRUST_PROXY === "true", socketIp: info?.ip });
 *   // …
 * };
 * ```
 */
export function clientIp(request: Request, options: ClientIpOptions = {}): string | undefined {
  if (options.trustProxy) {
    for (const name of options.headers ?? FORWARDED_IP_HEADERS) {
      const first = request.headers.get(name)?.split(",")[0]?.trim();
      if (first) return first;
    }
  }
  return options.socketIp || options.fallback || undefined;
}

const MAPPED_V4 = /^(?:::|(?:0{1,4}:){5})ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/**
 * Normalize an address for storage and comparison: trim, drop `[…]` brackets and an IPv6 zone
 * (`%eth0`), unwrap an IPv4-mapped IPv6 address (`::ffff:1.2.3.4` → `1.2.3.4`, as Node reports
 * IPv4 clients on a dual-stack socket), and lowercase. Anything else is returned trimmed.
 */
export function normalizeIp(ip: string): string {
  let out = ip.trim();
  if (out.startsWith("[") && out.endsWith("]")) out = out.slice(1, -1);
  const zone = out.indexOf("%");
  if (zone >= 0 && out.includes(":")) out = out.slice(0, zone);
  const mapped = MAPPED_V4.exec(out);
  return mapped ? (mapped[1] as string) : out.toLowerCase();
}

/** A dotted-quad IPv4 address with its last octet zeroed, or `undefined` when malformed. */
function truncateV4(ip: string): string | undefined {
  const parts = ip.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return;
  return `${parts.slice(0, 3).join(".")}.0`;
}

/** The 8 hextets of an IPv6 address (an IPv4 tail becomes two), or `undefined` when malformed. */
function hextets(ip: string): number[] | undefined {
  let text = ip;
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = tail.split(".");
    if (v4.length !== 4 || v4.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return;
    const [a, b, c, d] = v4.map(Number) as [number, number, number, number];
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return;
  const parse = (s: string): number[] | undefined => {
    if (s === "") return [];
    const out: number[] = [];
    for (const g of s.split(":")) {
      if (!/^[0-9a-f]{1,4}$/i.test(g)) return;
      out.push(Number.parseInt(g, 16));
    }
    return out;
  };
  const head = parse(halves[0] as string);
  const rest = halves.length === 2 ? parse(halves[1] as string) : [];
  if (!head || !rest) return;
  const known = head.length + rest.length;
  if (halves.length === 2 ? known > 7 : known !== 8) return;
  return [...head, ...Array<number>(8 - known).fill(0), ...rest];
}

/**
 * Truncate an IP to its network: IPv4 keeps the first three octets (`/24`, last octet `0`), IPv6
 * the first three hextets (`/48`, written `2001:db8:85a3::`). An IPv4-mapped IPv6 address is
 * truncated as IPv4 and keeps its prefix (`::ffff:1.2.3.0`). Surrounding whitespace, `[…]` brackets
 * and an IPv6 zone (`%eth0`) are dropped first. It fails closed: a value that is not an address
 * gives `undefined`, never the input (callers store nothing).
 *
 * @example
 * ```ts
 * truncateIp("203.0.113.42"); // "203.0.113.0"
 * truncateIp("2001:db8:85a3:8d3:1319:8a2e:370:7348"); // "2001:db8:85a3::"
 * truncateIp("2001:db8::1"); // "2001:db8:0::"
 * truncateIp("not-an-ip"); // undefined
 * ```
 */
export function truncateIp(ip: string): string | undefined {
  let text = ip.trim();
  if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1);
  if (!text.includes(":")) return truncateV4(text);
  const zone = text.indexOf("%");
  if (zone >= 0) text = text.slice(0, zone);
  const mapped = MAPPED_V4.exec(text);
  if (mapped) {
    const v4 = truncateV4(mapped[1] as string);
    return v4 && `${text.slice(0, text.length - (mapped[1] as string).length).toLowerCase()}${v4}`;
  }
  const groups = hextets(text);
  if (!groups) return;
  return `${groups
    .slice(0, 3)
    .map((g) => g.toString(16))
    .join(":")}::`;
}

const processSalt = (() => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
})();

/**
 * The salt for a given UTC day: `{secret}:{YYYY-MM-DD}`. Without a secret, a per-process random
 * one (hashes then differ across processes and restarts: set a secret in production).
 */
export function dailySalt(secret: string | undefined, at: number): string {
  return `${secret ?? processSalt}:${new Date(at).toISOString().slice(0, 10)}`;
}

/** Lowercase hex SHA-256 of a UTF-8 string (Web Crypto). */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Options for {@link hashIp} and {@link protectIp}. */
export interface IpHashOptions {
  /** Secret mixed into the daily salt. Default: a per-process random value. */
  salt?: string | undefined;
  /**
   * Part of the hash input, so the same IP hashes differently per scope (e.g. a project id). Default:
   * none (`{salt}|ip|{ip}`).
   */
  scope?: string | undefined;
}

/**
 * The daily-salted IP hash: 32 hex characters (16 bytes of SHA-256). Stable within a UTC day,
 * different across days, secrets and scopes.
 */
export async function hashIp(ip: string, options: IpHashOptions, at: number): Promise<string> {
  const scope = options.scope === undefined ? "" : `${options.scope}|`;
  return (await sha256Hex(`${dailySalt(options.salt, at)}|ip|${scope}${ip}`)).slice(0, 32);
}

/**
 * What to keep of a client IP: `"drop"` nothing, `"truncate"` its network ({@link truncateIp}),
 * `"hash"` a daily-salted hash ({@link hashIp}), `"keep"` (alias `"full"`) the address as-is.
 */
export type IpMode = "drop" | "truncate" | "hash" | "keep" | "full";

/**
 * Apply an {@link IpMode}. A missing IP, and an unknown mode, give `undefined` (nothing kept).
 *
 * @example
 * ```ts
 * await protectIp("203.0.113.42", "truncate"); // "203.0.113.0"
 * await protectIp("203.0.113.42", "hash", { salt: env.IP_SALT, scope: project.id }, receivedAt);
 * ```
 */
export async function protectIp(
  ip: string | null | undefined,
  mode: IpMode,
  options: IpHashOptions = {},
  at: number = Date.now(),
): Promise<string | undefined> {
  if (!ip) return undefined;
  switch (mode) {
    case "truncate":
      return truncateIp(ip);
    case "hash":
      return hashIp(ip, options, at);
    case "keep":
    case "full":
      return ip;
    default:
      return undefined;
  }
}

/** Whether the request opted out of tracking: `DNT: 1` or `Sec-GPC: 1`. */
export function optedOut(request: Request): boolean {
  return request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1";
}
