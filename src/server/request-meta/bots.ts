/**
 * Bot and link-preview detection from the user agent. A built-in, zero-dependency pattern list in
 * the spirit of `isbot`: crawlers, link-preview unfurlers, uptime monitors, headless browsers and
 * (strict mode only) HTTP libraries.
 *
 * @module
 */

/** Unfurlers that fetch a link to render a preview card (Slack, X, iMessage, …). Substrings, case-insensitive. */
export const PREVIEW_PATTERNS: readonly string[] = [
  "facebookexternalhit",
  "facebookcatalog",
  "meta-externalagent",
  "twitterbot",
  "slackbot",
  "slack-imgproxy",
  "linkedinbot",
  "discordbot",
  "whatsapp",
  "telegrambot",
  "skypeuripreview",
  "microsoftpreview",
  "pinterestbot",
  "redditbot",
  "embedly",
  "iframely",
  "vkshare",
  "mastodon",
  "bluesky",
  "cardyb",
  "applebot",
  "google-pagerenderer",
  "snapchat",
  "line-poker",
  "kakaotalk-scrap",
  "viber",
  "mattermost",
];

/** Crawlers, monitors, headless browsers and scanners. Substrings, case-insensitive. */
export const BOT_PATTERNS: readonly string[] = [
  "bot",
  "crawl",
  "spider",
  "slurp",
  "scrap",
  "preview",
  "monitor",
  "uptime",
  "pingdom",
  "statuscake",
  "headless",
  "phantomjs",
  "puppeteer",
  "playwright",
  "selenium",
  "lighthouse",
  "pagespeed",
  "gtmetrix",
  "feed",
  "rss",
  "archive.org",
  "ia_archiver",
  "google-read-aloud",
  "googleother",
  "google-inspectiontool",
  "mediapartners-google",
  "adsbot",
  "bingpreview",
  "yandex",
  "baiduspider",
  "duckduckgo",
  "petalbot",
  "semrush",
  "ahrefs",
  "mj12bot",
  "dotbot",
  "dataforseo",
  "gptbot",
  "chatgpt-user",
  "oai-searchbot",
  "claudebot",
  "claude-web",
  "anthropic-ai",
  "perplexity",
  "ccbot",
  "bytespider",
  "amazonbot",
  "cohere-ai",
  "diffbot",
  "scanner",
  "nuclei",
  "zgrab",
  "masscan",
  "nmap",
  "check_http",
  "cloudflare-",
  "vercel-",
  "prerender",
];

/**
 * HTTP libraries and API clients. Bots for link clicks (strict mode), but legitimate senders of
 * analytics (server SDKs, scripts), so the lenient check ignores them. Substrings, case-insensitive.
 */
export const HTTP_CLIENT_PATTERNS: readonly string[] = [
  "fetch",
  "curl/",
  "wget/",
  "httpie",
  "python-requests",
  "python-urllib",
  "aiohttp",
  "httpx",
  "go-http-client",
  "java/",
  "okhttp",
  "apache-httpclient",
  "node-fetch",
  "undici",
  "axios/",
  "got (",
  "libwww-perl",
  "ruby",
  "php/",
  "guzzlehttp",
  "postmanruntime",
  "insomnia",
  "dart:io",
];

/** Options for {@link isBot}. */
export interface BotCheckOptions {
  /**
   * `true` (default): a missing or too-short user agent (under 5 characters), a non-browser one
   * (no `Mozilla/`, `Opera/` or `Dalvik/`) and {@link HTTP_CLIENT_PATTERNS} are bots too. This
   * suits link clicks, where only browsers are people.
   *
   * `false`: only {@link PREVIEW_PATTERNS}, {@link BOT_PATTERNS} and `patterns` match. This suits
   * analytics ingest, where server SDKs, scripts and native apps send legitimate traffic.
   */
  strict?: boolean;
  /**
   * Extra patterns that also mark a bot, on top of the built-in lists: substrings
   * (case-insensitive; `""` is ignored) or regular expressions (a `g`/`y` flag's `lastIndex` is
   * ignored).
   */
  patterns?: readonly (string | RegExp)[];
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const toRegex = (list: readonly string[]): RegExp => new RegExp(list.map(escape).join("|"), "i");

const PREVIEW_RE = toRegex(PREVIEW_PATTERNS);
const BOT_RE = toRegex(BOT_PATTERNS);
const HTTP_RE = toRegex(HTTP_CLIENT_PATTERNS);
const BROWSER_RE = /mozilla\/|opera\/|dalvik\//i;

/**
 * True when the user agent belongs to a link-preview unfurler (Slack, X, iMessage, …). A missing
 * user agent is not a preview bot.
 */
export function isPreviewBot(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return PREVIEW_RE.test(userAgent);
}

function matchesAny(userAgent: string, patterns: readonly (string | RegExp)[]): boolean {
  const lower = userAgent.toLowerCase();
  return patterns.some((p) =>
    typeof p === "string" ? p !== "" && lower.includes(p.toLowerCase()) : userAgent.search(p) >= 0,
  );
}

/**
 * True when the user agent looks automated: crawlers, unfurlers, monitors, headless browsers and,
 * in strict mode (the default), HTTP libraries and missing or non-browser user agents too.
 *
 * @example
 * ```ts
 * isBot("curl/8.0"); // true
 * isBot("curl/8.0", { strict: false }); // false: a script may send analytics
 * isBot("Mozilla/5.0 (compatible; bingbot/2.0)", { strict: false }); // true
 * isBot(ua, { patterns: ["my-monitor", /^internal-/] });
 * ```
 */
export function isBot(
  userAgent: string | null | undefined,
  options: BotCheckOptions = {},
): boolean {
  const strict = options.strict ?? true;
  if (!userAgent || userAgent.trim().length < 5) return strict;
  if (options.patterns?.length && matchesAny(userAgent, options.patterns)) return true;
  if (PREVIEW_RE.test(userAgent) || BOT_RE.test(userAgent)) return true;
  if (!strict) return false;
  if (HTTP_RE.test(userAgent)) return true;
  return !BROWSER_RE.test(userAgent);
}
