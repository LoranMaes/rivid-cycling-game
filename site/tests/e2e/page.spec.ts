import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { heroBrightestFrameS } from "../../src/content/hero-loop";

const WIDTHS = [360, 390, 768, 1024, 1440, 2560];
const BUTTONDOWN = "https://buttondown.com/api/emails/embed-subscribe/**";

async function scrollThrough(page: Page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
      scrollTo(0, y);
      await new Promise((done) => setTimeout(done, 80));
    }
  });
}

for (const width of WIDTHS) {
  test(`at ${width} wide: no sideways scroll, no console errors, every picture loads`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await scrollThrough(page);
    await page.waitForLoadState("networkidle");
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    // Lazy pictures may still be arriving after the scroll; give them time, then require all of them.
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            [...document.images]
              // Only pictures this layout shows: the desktop scene and the phone cards hide each other,
              // and cards waiting off to the side of a swipe row load when they are swiped in.
              .filter((img) => img.checkVisibility({ checkVisibilityCSS: true }) && img.getBoundingClientRect().left < innerWidth)
              .filter((img) => !img.complete || img.naturalWidth === 0)
              .map((img) => img.currentSrc || img.src),
          ),
        { timeout: 15_000 },
      )
      .toEqual([]);
    expect(errors).toEqual([]);
  });
}

test.describe("the early-access form", () => {
  test("an invalid address shows a message and keeps focus", async ({ page }) => {
    await page.goto("/");
    const form = page.locator("form[data-email-form]").first();
    await form.getByLabel("Email address").fill("not-an-email");
    await form.getByRole("button", { name: "Join early access" }).click();
    await expect(form.locator("[data-status]")).toHaveText(/doesn't look right/);
    await expect(form.getByLabel("Email address")).toBeFocused();
  });

  test("a valid address goes to Buttondown once, with its tag, and shows success", async ({ page }) => {
    const sent: string[] = [];
    await page.route(BUTTONDOWN, async (route) => {
      sent.push(route.request().postData() ?? "");
      await new Promise((done) => setTimeout(done, 300));
      await route.fulfill({ status: 200, body: "" });
    });
    await page.goto("/");
    const form = page.locator("form[data-email-form]").first();
    await form.getByLabel("Email address").fill("rider@example.com");
    await form.getByRole("button", { name: "Join early access" }).dblclick();
    await expect(form.locator("[data-status]")).toHaveText(/Check your inbox/);
    // The button that had focus is hidden on success; focus moves to the message instead of the page.
    await expect(form.locator("[data-status]")).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("rider@example.com");
    expect(sent[0]).toContain("hero");
  });

  test("a network failure shows an error and keeps what was typed", async ({ page }) => {
    await page.route(BUTTONDOWN, (route) => route.abort());
    await page.goto("/");
    const form = page.locator("form[data-email-form]").first();
    await form.getByLabel("Email address").fill("rider@example.com");
    await form.getByRole("button", { name: "Join early access" }).click();
    await expect(form.locator("[data-status]")).toHaveText(/didn't go through/);
    await expect(form.getByLabel("Email address")).toHaveValue("rider@example.com");
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("the form still posts to Buttondown and the FAQ still opens", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("form[data-email-form]").first()).toHaveAttribute("action", "https://buttondown.com/api/emails/embed-subscribe/rivid-test");
    const first = page.locator("#faq details").first();
    await first.locator("summary").click();
    await expect(first).toHaveAttribute("open", "");
  });
});

test.describe("with reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("the hero shows its still and never loads the video", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const video = page.locator("[data-hero] video");
    expect(await video.evaluate((v: HTMLVideoElement) => v.currentSrc)).toBe("");
    await expect(page.locator("[data-hero] picture img")).toBeVisible();
  });
});

test("the phone menu opens, keeps focus inside, and closes with Escape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.locator("dialog[data-menu]");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("dialog"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

for (const width of [390, 1440]) {
  test(`at ${width} wide: no accessibility violations`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await scrollThrough(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
}

/**
 * The headline is white text over a moving picture, so axe can't judge it. Instead: hide the
 * text, photograph what is behind it, and compare the text colour with the brightest 5% of those
 * pixels. Large text needs 3:1.
 */
async function headlineContrast(page: Page): Promise<number> {
  const title = page.locator("#hero-title");
  await title.evaluate((el) => (el.style.color = "transparent"));
  const shot = await title.screenshot();
  await title.evaluate((el) => (el.style.color = ""));
  return page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const channel = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const luminance = (r: number, g: number, b: number) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const values: number[] = [];
    for (let i = 0; i < data.length; i += 4) values.push(luminance(data[i]!, data[i + 1]!, data[i + 2]!));
    values.sort((a, b) => a - b);
    const background = values[Math.floor(values.length * 0.95)]!;
    const text = luminance(0xf2, 0xec, 0xdf);
    return (text + 0.05) / (background + 0.05);
  }, shot.toString("base64"));
}

for (const width of [390, 1440]) {
  test(`at ${width} wide: the headline stays readable over the poster and the brightest video frame`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(await headlineContrast(page)).toBeGreaterThanOrEqual(3);

    // Load the loop by hand, pause it at its brightest moment and show it over the poster.
    await page.locator("[data-hero] video").evaluate(async (video: HTMLVideoElement, at) => {
      for (const source of video.querySelectorAll("source")) source.src = source.dataset.src!;
      video.load();
      await new Promise((done) => video.addEventListener("loadeddata", done, { once: true }));
      video.currentTime = at;
      await new Promise((done) => video.addEventListener("seeked", done, { once: true }));
      video.style.transition = "none";
      video.dataset.playing = "";
    }, heroBrightestFrameS);
    expect(await headlineContrast(page)).toBeGreaterThanOrEqual(3);
  });
}
