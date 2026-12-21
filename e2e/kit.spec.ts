import { expect, test, type Locator, type Page } from "@playwright/test";
import { runEmbedThemeE2e } from "../src/build/testing.ts";

const WRAPPER = ".xtandard-kit-e2e";

async function openEmbed(page: Page, { htmlClass = "", theme = "inherit" } = {}): Promise<void> {
  await page.goto(`/embed.html?theme=${theme}&htmlClass=${htmlClass}`);
  await expect(page.locator(`${WRAPPER} h1`)).toHaveText("Overview");
}

// The shared theme cases, as every product runs them.
runEmbedThemeE2e(
  { test, expect },
  {
    scope: WRAPPER,
    open: (page, host) => openEmbed(page, host),
    openDialog: (page) => page.getByRole("button", { name: "Open dialog" }).click(),
  },
);

test.describe("embed scoping", () => {
  test("the scoped stylesheet leaves the host page alone", async ({ page }) => {
    await openEmbed(page, { theme: "light" });
    // Tailwind's preflight would make the host button transparent and borderless.
    const host = page.locator("#host-button");
    const style = await host.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, border: s.borderTopWidth };
    });
    expect(style.bg).not.toBe("rgba(0, 0, 0, 0)");
    expect(style.border).not.toBe("0px");
    // The host heading keeps the browser's default size; the embed's h1 is styled.
    expect(
      await page.locator("#host-header h2").evaluate((el) => getComputedStyle(el).fontSize),
    ).toBe("24px");
    // The tokens live on the wrapper, not on the host document.
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--background"),
      ),
    ).toBe("");
  });

  test("dialogs portal into the wrapper", async ({ page }) => {
    await openEmbed(page, { theme: "dark" });
    await page.getByRole("button", { name: "Open dialog" }).click();
    await expect(page.locator(`${WRAPPER} [role="dialog"]`)).toBeVisible();
  });
});

test.describe("embed memory routing", () => {
  test("tabs navigate in memory and keep the query string", async ({ page }) => {
    await openEmbed(page, { theme: "light" });
    const url = page.url();
    await page.getByRole("button", { name: "Use tenant acme" }).click();
    await expect(page.getByTestId("where")).toHaveText("/?tenant=acme");
    // The sticky tenant survives tab navigation: only possible when the memory router's
    // searchHook is wired (it used to fall back to the host's location.search).
    await page.getByRole("button", { name: "Events" }).click();
    await expect(page.locator(`${WRAPPER} h1`)).toHaveText("Events");
    await expect(page.getByTestId("where")).toHaveText("/events?tenant=acme");
    await page.getByTestId("shell-brand").click();
    await expect(page.locator(`${WRAPPER} h1`)).toHaveText("Overview");
    await expect(page.getByTestId("where")).toHaveText("/?tenant=acme");
    expect(page.url()).toBe(url);
  });
});

test.describe("standalone SPA", () => {
  test("bootSpa themes <html>, the toggle switches it, and the token leaves the URL", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/?token=kit_tok&tenant=acme#tab=1");
    await expect(page.locator("h1")).toHaveText("Overview");
    // The token is attached (the server answers portal) and stripped from the address bar.
    await expect(page.getByText("Portal", { exact: true })).toBeVisible();
    expect(new URL(page.url()).search).toBe("?tenant=acme");
    expect(new URL(page.url()).hash).toBe("#tab=1");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("button", { name: "Dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "System theme" }).click();
  });

  test("tabs keep the sticky tenant param in browser routing", async ({ page }) => {
    await page.goto("/?tenant=acme");
    await page.getByRole("button", { name: "Events" }).click();
    await expect(page.locator("h1")).toHaveText("Events");
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/events?tenant=acme");
  });
});

test.describe("shell header on a narrow panel", () => {
  const TITLE = "Kit e2e with a rather long product title for narrow panels";
  // The SPA page shares the scoped embed stylesheet, so layout is checked in the embed;
  // `theme=auto` shows the theme toggle, `controls=1` a product-like header.
  const open = async (page: Page, query = "") => {
    await page.goto(`/embed.html?controls=1&theme=auto${query}`);
    await expect(page.locator(`${WRAPPER} h1`)).toHaveText("Overview");
  };
  const box = async (locator: Locator) => {
    const b = await locator.boundingBox();
    expect(b).not.toBeNull();
    return b!;
  };
  const middle = (b: { y: number; height: number }) => b.y + b.height / 2;

  async function expectStacked(page: Page, width: number) {
    const header = page.getByTestId("shell-header");
    const brand = page.getByTestId("shell-brand");
    const project = page.getByRole("combobox", { name: "Project" });
    const env = page.getByRole("combobox", { name: "Environment" });
    const publish = page.getByRole("button", { name: "Publish" });
    const toggle = page.getByRole("button", { name: "Dark theme" });

    // Nothing overflows the header, and every control is fully inside it.
    expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const headerBox = await box(header);
    expect(headerBox.width).toBeLessThanOrEqual(width);
    for (const control of [project, env, publish, toggle]) {
      const b = await box(control);
      expect(b.x).toBeGreaterThanOrEqual(headerBox.x);
      expect(b.x + b.width).toBeLessThanOrEqual(headerBox.x + headerBox.width);
    }
    // Selects keep a usable width (the header's min-w-32 for the one with none of its own).
    expect((await box(project)).width).toBeGreaterThanOrEqual(160);
    expect((await box(env)).width).toBeGreaterThanOrEqual(128);

    // The brand row keeps the toggle; the comboboxes and the button sit on a row below it.
    const brandBox = await box(brand);
    const toggleBox = await box(toggle);
    expect(Math.abs(middle(toggleBox) - middle(brandBox))).toBeLessThan(8);
    expect(brandBox.x + brandBox.width).toBeLessThanOrEqual(toggleBox.x);
    for (const control of [project, env, publish]) {
      expect((await box(control)).y).toBeGreaterThanOrEqual(brandBox.y + brandBox.height);
    }
    // The title is what gives: it truncates, the controls don't.
    const title = brand.getByText(TITLE);
    expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  }

  test("at 390px: controls on their own row, selects keep their width, the title truncates", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await open(page);
    await expectStacked(page, 390);
  });

  test("a 390px column on a wide page stacks too (the header's width, not the viewport's)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, "&width=390");
    await expectStacked(page, 390);
  });

  test("a wide panel keeps one 56px row", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page);
    expect((await box(page.getByTestId("shell-header"))).height).toBe(56);
    const brand = page.getByTestId("shell-brand");
    const brandBox = await box(brand);
    for (const control of [
      page.getByRole("combobox", { name: "Project" }),
      page.getByRole("button", { name: "Publish" }),
      page.getByRole("button", { name: "Dark theme" }),
    ]) {
      expect(Math.abs(middle(await box(control)) - middle(brandBox))).toBeLessThan(8);
    }
    const title = brand.getByText(TITLE);
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
});

// The panel's CSRF check against what a real browser sends (Sec-Fetch-Site, Origin, preflights).
// `127.0.0.1` and `localhost` are different sites: a page on one posting to the other is cross-site.
test.describe("panel CSRF check in a browser", () => {
  const PANEL = "http://localhost:3511";
  const APP = "http://127.0.0.1:3511";

  async function submitForm(page: Page, from: string, action: string) {
    await page.goto(`${from}/form?action=${encodeURIComponent(action)}`);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/do")),
      page.click("button"),
    ]);
    return { status: response.status(), body: await response.text() };
  }

  test("a cross-site form post is blocked", async ({ page }) => {
    const res = await submitForm(page, APP, `${PANEL}/csrf/api/do`);
    expect(res.status).toBe(403);
    expect(res.body).toContain('"code":"CSRF"');
  });

  test("a same-origin form post passes", async ({ page }) => {
    const res = await submitForm(page, PANEL, `${PANEL}/csrf/api/do`);
    expect(res).toEqual({ status: 200, body: '{"ok":true}' });
  });

  test("a form post from an origin the panel's cors allows passes", async ({ page }) => {
    const res = await submitForm(page, APP, `${PANEL}/csrf-cors/api/do`);
    expect(res).toEqual({ status: 200, body: '{"ok":true}' });
  });

  test("cross-site fetch: bearer, JSON and the CSRF header pass; a simple POST does not", async ({
    page,
  }) => {
    await page.goto(`${APP}/form?action=/`);
    const statuses = await page.evaluate(async (url) => {
      const post = async (init: RequestInit) =>
        (await fetch(url, { method: "POST", ...init })).status;
      return {
        bearer: await post({ headers: { authorization: "Bearer t_1" } }),
        json: await post({ headers: { "content-type": "application/json" }, body: "{}" }),
        header: await post({ headers: { "x-xtandard-csrf": "1" } }),
        simple: await post({}),
        textPlain: await post({ headers: { "content-type": "text/plain" }, body: "{}" }),
      };
    }, `${PANEL}/csrf-open/api/do`);
    expect(statuses).toEqual({ bearer: 200, json: 200, header: 200, simple: 403, textPlain: 403 });
  });
});
