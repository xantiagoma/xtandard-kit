import { describe, expect, it } from "vitest";
import {
  BOT_PATTERNS,
  CLOUDFLARE_GEO_HEADERS,
  CLOUDFRONT_GEO_HEADERS,
  clientIp,
  cloudflareGeo,
  dailySalt,
  FASTLY_GEO_HEADERS,
  FORWARDED_IP_HEADERS,
  hashIp,
  headerGeo,
  HTTP_CLIENT_PATTERNS,
  isBot,
  isPreviewBot,
  lookupGeo,
  normalizeIp,
  optedOut,
  parseUserAgent,
  PREVIEW_PATTERNS,
  protectIp,
  readCloudflareGeo,
  readGeoHeaders,
  sha256Hex,
  truncateIp,
  VERCEL_GEO_HEADERS,
  type IpMode,
} from "../src/entry-server-request-meta.ts";

const UA = {
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
  androidTablet:
    "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
  ipad: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  macChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
  windowsEdge:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0",
  linuxFirefox: "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0",
  smartTv: "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 SamsungBrowser/4.0 TV",
  googleTv: "Mozilla/5.0 (Linux; GoogleTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0",
  playstation: "Mozilla/5.0 (PlayStation 5 3.11) AppleWebKit/605.1.15 (KHTML, like Gecko)",
  googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  slackbot: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
  twitterbot: "Twitterbot/1.0",
  curl: "curl/8.4.0",
};

describe("bots", () => {
  it("strict (the default): links' semantics", () => {
    for (const ua of [
      UA.googlebot,
      UA.slackbot,
      UA.curl,
      "",
      "abc",
      "    x    ",
      undefined,
      null,
      "python-requests/2.31",
      "Mozilla/5.0 (X11) HeadlessChrome/120",
      "MyApp/1.0 CFNetwork/1410 Darwin/22",
    ]) {
      expect(isBot(ua)).toBe(true);
    }
    for (const ua of [UA.iphone, UA.macChrome, UA.windowsEdge, "Opera/9.80", "Dalvik/2.1.0"]) {
      expect(isBot(ua)).toBe(false);
    }
  });

  it("lenient: only crawler / preview / monitor patterns (events' ingest)", () => {
    const lenient = { strict: false };
    expect(isBot(undefined, lenient)).toBe(false);
    expect(isBot("abc", lenient)).toBe(false);
    expect(isBot("curl/8.0", lenient)).toBe(false);
    expect(isBot("analytics-node/3.0 node-fetch", lenient)).toBe(false);
    expect(isBot("MyApp/1.0 CFNetwork/1410 Darwin/22", lenient)).toBe(false);
    expect(isBot(UA.macChrome, lenient)).toBe(false);
    expect(isBot("Mozilla/5.0 HeadlessChrome/120", lenient)).toBe(true);
    expect(isBot("Mozilla/5.0 (compatible; bingbot/2.0)", lenient)).toBe(true);
    expect(isBot("facebookexternalhit/1.1", lenient)).toBe(true);
  });

  it("extra patterns: substrings (case-insensitive, empty ignored) and regexes", () => {
    expect(isBot(UA.macChrome, { strict: false, patterns: ["Macintosh"] })).toBe(true);
    expect(isBot(UA.macChrome, { strict: false, patterns: [/chrome\/120/i] })).toBe(true);
    expect(isBot(UA.macChrome, { strict: false, patterns: ["", "nope"] })).toBe(false);
    expect(isBot(UA.macChrome, { patterns: [] })).toBe(false);
    const global = /chrome/gi;
    expect(isBot(UA.macChrome, { patterns: [global] })).toBe(true);
    expect(isBot(UA.macChrome, { patterns: [global] })).toBe(true); // lastIndex ignored
  });

  it("preview bots", () => {
    expect(isPreviewBot(UA.slackbot)).toBe(true);
    expect(isPreviewBot(UA.twitterbot)).toBe(true);
    expect(isPreviewBot("facebookexternalhit/1.1")).toBe(true);
    expect(isPreviewBot(UA.googlebot)).toBe(false);
    expect(isPreviewBot(UA.macChrome)).toBe(false);
    expect(isPreviewBot(undefined)).toBe(false);
    expect(isPreviewBot(null)).toBe(false);
  });

  it("the strict lists are links' list, split", () => {
    expect(PREVIEW_PATTERNS).toContain("slackbot");
    expect(BOT_PATTERNS).toContain("crawl");
    expect(BOT_PATTERNS).not.toContain("fetch");
    expect(HTTP_CLIENT_PATTERNS).toContain("fetch");
    expect(new Set([...BOT_PATTERNS, ...HTTP_CLIENT_PATTERNS]).size).toBe(
      BOT_PATTERNS.length + HTTP_CLIENT_PATTERNS.length,
    );
  });
});

describe("user agents", () => {
  it("parses common agents", () => {
    expect(parseUserAgent(UA.iphone)).toEqual({
      device: "mobile",
      os: "ios",
      browser: "safari",
      bot: false,
    });
    expect(parseUserAgent(UA.android)).toMatchObject({
      device: "mobile",
      os: "android",
      browser: "chrome",
    });
    expect(parseUserAgent(UA.androidTablet)).toMatchObject({ device: "tablet", os: "android" });
    expect(parseUserAgent(UA.ipad)).toMatchObject({ device: "tablet", os: "ios" });
    expect(parseUserAgent(UA.windowsEdge)).toMatchObject({
      device: "desktop",
      os: "windows",
      browser: "edge",
    });
    expect(parseUserAgent(UA.linuxFirefox)).toMatchObject({ os: "linux", browser: "firefox" });
    expect(parseUserAgent(UA.smartTv)).toMatchObject({ device: "tv", os: "tv" });
    expect(parseUserAgent(UA.googleTv)).toMatchObject({ device: "tv", os: "linux" });
    expect(parseUserAgent(UA.playstation)).toMatchObject({ device: "console", os: "console" });
    expect(parseUserAgent(UA.googlebot)).toMatchObject({ device: "bot", bot: true });
  });

  it("unknown agents and a custom bot check", () => {
    expect(parseUserAgent("Mozilla/5.0 (Something)")).toEqual({
      device: "unknown",
      os: "unknown",
      browser: "unknown",
      bot: false,
    });
    expect(parseUserAgent(undefined)).toMatchObject({ device: "bot", bot: true });
    expect(parseUserAgent(null, { isBot: () => false })).toMatchObject({ device: "unknown" });
    expect(parseUserAgent(UA.curl, { isBot: () => false }).device).toBe("unknown");
  });
});

describe("clientIp", () => {
  const req = (headers: Record<string, string>) => new Request("http://x/", { headers });

  it("reads forwarding headers only with trustProxy (events' semantics)", () => {
    const r = req({ "x-forwarded-for": "1.1.1.1, 10.0.0.1", "x-real-ip": "2.2.2.2" });
    expect(clientIp(r)).toBeUndefined();
    expect(clientIp(r, { fallback: "3.3.3.3" })).toBe("3.3.3.3");
    expect(clientIp(r, { socketIp: "9.9.9.9", fallback: "3.3.3.3" })).toBe("9.9.9.9");
    expect(clientIp(r, { trustProxy: true })).toBe("2.2.2.2");
    expect(clientIp(req({ "x-forwarded-for": "1.1.1.1, 10.0.0.1" }), { trustProxy: true })).toBe(
      "1.1.1.1",
    );
    expect(clientIp(req({ "cf-connecting-ip": " 4.4.4.4 " }), { trustProxy: true })).toBe(
      "4.4.4.4",
    );
    expect(clientIp(req({}), { trustProxy: true, fallback: "5.5.5.5" })).toBe("5.5.5.5");
    expect(clientIp(req({}), { trustProxy: true, socketIp: "6.6.6.6" })).toBe("6.6.6.6");
    expect(clientIp(req({ "x-forwarded-for": " ," }), { trustProxy: true })).toBeUndefined();
    expect(clientIp(req({}), { socketIp: null })).toBeUndefined();
  });

  it("links' current behaviour is { trustProxy: true }", () => {
    const order = (h: Record<string, string>) => clientIp(req(h), { trustProxy: true });
    const all = {
      "cf-connecting-ip": "1.0.0.1",
      "true-client-ip": "1.0.0.2",
      "x-real-ip": "1.0.0.3",
      "fly-client-ip": "1.0.0.4",
      "x-forwarded-for": "1.0.0.5, 10.0.0.1",
    };
    expect(order(all)).toBe("1.0.0.1");
    const { "cf-connecting-ip": _a, ...two } = all;
    expect(order(two)).toBe("1.0.0.2");
    const { "true-client-ip": _b, ...three } = two;
    expect(order(three)).toBe("1.0.0.3");
    const { "x-real-ip": _c, ...four } = three;
    expect(order(four)).toBe("1.0.0.4");
    const { "fly-client-ip": _d, ...five } = four;
    expect(order(five)).toBe("1.0.0.5");
    expect(FORWARDED_IP_HEADERS).toHaveLength(5);
  });

  it("an empty header falls through to the next one; custom header lists", () => {
    expect(
      clientIp(req({ "cf-connecting-ip": "", "x-real-ip": "2.2.2.2" }), { trustProxy: true }),
    ).toBe("2.2.2.2");
    const r = req({ "x-client-ip": "7.7.7.7", "x-real-ip": "2.2.2.2" });
    expect(clientIp(r, { trustProxy: true, headers: ["x-client-ip"] })).toBe("7.7.7.7");
    expect(clientIp(r, { trustProxy: true, headers: [], socketIp: "8.8.8.8" })).toBe("8.8.8.8");
  });
});

describe("IP privacy", () => {
  it("truncateIp: IPv4 /24, IPv6 /48 (links' and events' outputs)", () => {
    expect(truncateIp("203.0.113.42")).toBe("203.0.113.0");
    expect(truncateIp("1.2.3.4")).toBe("1.2.3.0");
    expect(truncateIp("2001:db8:85a3:8d3:1319:8a2e:370:7348")).toBe("2001:db8:85a3::");
    expect(truncateIp("2001:db8:85a3:0:0:8a2e:370:7334")).toBe("2001:db8:85a3::");
  });

  it("truncateIp: compressed and mapped IPv6 (fixed: used to keep the wrong hextets)", () => {
    expect(truncateIp("2001:db8::1")).toBe("2001:db8:0::");
    expect(truncateIp("2001:DB8:85A3::8A2E:370:7334")).toBe("2001:db8:85a3::");
    expect(truncateIp("::1")).toBe("0:0:0::");
    expect(truncateIp("::")).toBe("0:0:0::");
    expect(truncateIp("fe80::")).toBe("fe80:0:0::");
    expect(truncateIp("::ffff:192.0.2.128")).toBe("::ffff:192.0.2.0");
    expect(truncateIp("0:0:0:0:0:ffff:192.0.2.128")).toBe("0:0:0:0:0:ffff:192.0.2.0");
    expect(truncateIp("64:ff9b::192.0.2.128")).toBe("64:ff9b:0::");
    expect(truncateIp("2001:db8:1:2:3:4:192.0.2.1")).toBe("2001:db8:1::");
  });

  it("truncateIp: drops brackets, whitespace and an IPv6 zone first", () => {
    expect(truncateIp("fe80::1%eth0")).toBe("fe80:0:0::");
    expect(truncateIp("[2001:db8::1]")).toBe("2001:db8:0::");
    expect(truncateIp(" 203.0.113.42 ")).toBe("203.0.113.0");
    expect(truncateIp("::FFFF:192.0.2.128")).toBe("::ffff:192.0.2.0");
  });

  it("truncateIp fails closed: a value that is not an address gives undefined, never the input", async () => {
    for (const bad of [
      "",
      "garbage",
      "1.2.3",
      "1.2.3.4.5",
      "256.1.1.1",
      "1.2.3.x",
      "::ffff:999.0.2.128",
      "%eth0",
      "1:2:3",
      "1::2::3",
      "1:2:3:4:5:6:7:8:9",
      "1:2:3:4::5:6:7:8",
      "zz::1",
      "12345::1",
      "::1:300.1.1.1",
      "::1.2.3",
      "1::x",
    ]) {
      expect(truncateIp(bad)).toBeUndefined();
      expect(await protectIp(bad, "truncate")).toBeUndefined();
    }
  });

  it("normalizeIp", () => {
    expect(normalizeIp(" ::ffff:127.0.0.1 ")).toBe("127.0.0.1");
    expect(normalizeIp("[2001:DB8::1]")).toBe("2001:db8::1");
    expect(normalizeIp("fe80::1%eth0")).toBe("fe80::1");
    expect(normalizeIp("1.2.3.4")).toBe("1.2.3.4");
    expect(normalizeIp("a%b")).toBe("a%b");
  });

  it("dailySalt", () => {
    expect(dailySalt("s", Date.UTC(2026, 0, 2, 23, 59))).toBe("s:2026-01-02");
    expect(dailySalt(undefined, 0)).toMatch(/^[0-9a-f]{32}:1970-01-01$/);
  });

  it("sha256Hex", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("hashIp: links' unscoped and events' scoped inputs", async () => {
    const day = Date.UTC(2026, 0, 2, 1);
    const scoped = await hashIp("1.2.3.4", { scope: "p", salt: "s" }, day);
    expect(scoped).toBe((await sha256Hex("s:2026-01-02|ip|p|1.2.3.4")).slice(0, 32));
    const plain = await hashIp("1.2.3.4", { salt: "s" }, day);
    expect(plain).toBe((await sha256Hex("s:2026-01-02|ip|1.2.3.4")).slice(0, 32));
    expect(plain).toMatch(/^[0-9a-f]{32}$/);
    expect(await hashIp("1.2.3.4", { scope: "p", salt: "s" }, day + 3600_000 * 20)).toBe(scoped);
    expect(await hashIp("1.2.3.4", { scope: "p", salt: "s" }, day + 86_400_000)).not.toBe(scoped);
    expect(await hashIp("1.2.3.4", { scope: "q", salt: "s" }, day)).not.toBe(scoped);
    expect(await hashIp("1.2.3.4", { scope: "p", salt: "t" }, day)).not.toBe(scoped);
    expect(await hashIp("1.2.3.4", { scope: "" }, day)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("protectIp: every mode of both products", async () => {
    const at = Date.parse("2026-06-01T00:00:00Z");
    const o = { salt: "s" };
    expect(await protectIp("1.2.3.4", "drop", o, at)).toBeUndefined();
    expect(await protectIp("1.2.3.4", "truncate", o, at)).toBe("1.2.3.0");
    expect(await protectIp("1.2.3.4", "keep", o, at)).toBe("1.2.3.4");
    expect(await protectIp("1.2.3.4", "full", o, at)).toBe("1.2.3.4");
    const h = await protectIp("1.2.3.4", "hash", o, at);
    expect(h).toBe(await hashIp("1.2.3.4", o, at));
    expect(await protectIp("1.2.3.4", "hash", o, at + 86_400_000)).not.toBe(h);
    expect(await protectIp(null, "keep", o, at)).toBeUndefined();
    expect(await protectIp(undefined, "hash", o, at)).toBeUndefined();
    expect(await protectIp("", "keep")).toBeUndefined();
    expect(await protectIp("1.2.3.4", "bogus" as IpMode)).toBeUndefined(); // fails closed
    expect(await protectIp("1.2.3.4", "hash")).toMatch(/^[0-9a-f]{32}$/);
  });

  it("optedOut: DNT and GPC", () => {
    const req = (headers: Record<string, string>) => new Request("http://x/", { headers });
    expect(optedOut(req({ dnt: "1" }))).toBe(true);
    expect(optedOut(req({ "sec-gpc": "1" }))).toBe(true);
    expect(optedOut(req({ dnt: "0" }))).toBe(false);
    expect(optedOut(req({}))).toBe(false);
  });
});

describe("geo", () => {
  const req = (headers: Record<string, string>) => new Request("http://x/", { headers });

  it("headerGeo: Cloudflare then Vercel by default (events' semantics)", async () => {
    const geo = headerGeo();
    expect(await geo(req({ "cf-ipcountry": "de", "cf-ipcity": "Berlin" }), undefined)).toEqual({
      country: "DE",
      city: "Berlin",
    });
    expect(
      await geo(
        req({
          "x-vercel-ip-country": "US",
          "x-vercel-ip-country-region": "CA",
          "x-vercel-ip-city": "San%20Francisco",
        }),
        undefined,
      ),
    ).toEqual({ country: "US", region: "CA", city: "San Francisco" });
    expect(await geo(req({ "cf-ipcountry": "XX" }), undefined)).toBeNull();
    expect(await geo(req({ "cf-ipcountry": "T1" }), undefined)).toBeNull();
    expect(await geo(req({ "cf-ipcity": "Somewhere" }), undefined)).toEqual({ city: "Somewhere" });
    expect(
      await geo(req({ "cf-region": "BY", "x-vercel-ip-country-region": "CA" }), undefined),
    ).toEqual({ region: "BY" });
    expect(await geo(req({ "cf-ipcontinent": "eu" }), undefined)).toBeNull();
    expect(await geo(undefined, "1.2.3.4")).toBeNull();
  });

  it("headerGeo with explicit names, one set or several", async () => {
    const one = headerGeo({ country: "x-country", region: "x-region" });
    expect(await one(req({ "x-country": "fr", "x-region": "IDF" }), undefined)).toEqual({
      country: "FR",
      region: "IDF",
    });
    const many = headerGeo([CLOUDFRONT_GEO_HEADERS, FASTLY_GEO_HEADERS]);
    expect(await many(req({ "fastly-geo-country": "nl" }), undefined)).toEqual({ country: "NL" });
  });

  it("readGeoHeaders: every field, markers dropped, values decoded", () => {
    const r = req({
      "cf-ipcountry": " jp ",
      "cf-ipcontinent": "as",
      "cf-region": "Tokyo",
      "cf-ipcity": "Shinjuku%20City",
      "cf-iplatitude": "35.69",
      "cf-iplongitude": "139.70",
    });
    expect(readGeoHeaders(r, CLOUDFLARE_GEO_HEADERS)).toEqual({
      country: "JP",
      continent: "AS",
      region: "Tokyo",
      city: "Shinjuku City",
      latitude: 35.69,
      longitude: 139.7,
    });
    expect(
      readGeoHeaders(
        req({
          "x-vercel-ip-city": "%E0%A4%A",
          "x-vercel-ip-latitude": "north",
          "x-vercel-ip-longitude": "unknown",
          "x-vercel-ip-country": "  ",
        }),
        VERCEL_GEO_HEADERS,
      ),
    ).toEqual({ city: "%E0%A4%A" });
    expect(readGeoHeaders(r, {})).toEqual({});
  });

  it("cloudflareGeo: request.cf first, then the headers (links' semantics)", async () => {
    const cf = Object.assign(new Request("https://x"), {
      cf: { country: "jp", city: "Tokyo", continent: "AS", latitude: "35.6", longitude: 139.7 },
    });
    expect(await cloudflareGeo()(cf, undefined)).toEqual({
      country: "JP",
      continent: "AS",
      city: "Tokyo",
      latitude: 35.6,
      longitude: 139.7,
    });
    const noCountry = Object.assign(req({ "cf-ipcountry": "fr" }), { cf: { city: "Paris" } });
    expect(await cloudflareGeo()(noCountry, undefined)).toEqual({ country: "FR" });
    expect(await cloudflareGeo()(req({ "cf-ipcountry": "XX" }), undefined)).toBeNull();
    expect(await cloudflareGeo()(undefined, undefined)).toBeNull();
    expect(readCloudflareGeo(Object.assign(new Request("https://x"), { cf: "nope" }))).toEqual({});
    expect(readCloudflareGeo(new Request("https://x"))).toEqual({});
  });

  it("lookupGeo is safe and sanitizes", async () => {
    expect(await lookupGeo(undefined, undefined, "1.1.1.1")).toEqual({});
    expect(
      await lookupGeo(
        () => {
          throw new Error("boom");
        },
        undefined,
        undefined,
      ),
    ).toEqual({});
    expect(await lookupGeo(() => Promise.reject(new Error("x")), undefined, undefined)).toEqual({});
    expect(await lookupGeo(() => null, undefined, undefined)).toEqual({});
    expect(await lookupGeo(() => "DE" as never, undefined, undefined)).toEqual({});
    expect(
      await lookupGeo(
        async (_r, ip) => ({
          country: "de",
          continent: "eu",
          region: "BE",
          city: ip as string,
          latitude: 52.5,
          longitude: 13.4,
        }),
        undefined,
        "Berlin",
      ),
    ).toEqual({
      country: "DE",
      continent: "EU",
      region: "BE",
      city: "Berlin",
      latitude: 52.5,
      longitude: 13.4,
    });
    expect(
      await lookupGeo(
        () =>
          ({ country: 1, region: "", city: null, latitude: Number.NaN, longitude: "1" }) as never,
        undefined,
        undefined,
      ),
    ).toEqual({});
  });
});
