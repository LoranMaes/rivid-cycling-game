# Rivid Landing Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static, premium, responsive landing page for Rivid in a new `site/` workspace package that sells the game and collects early-access emails.

**Architecture:** Astro (static output) with Tailwind v4. Sections are composed from a small `ui/` component library and read all copy from typed `content/` modules. Colours come from a new shared `brand/tokens.css` that the game also reads. Product pictures and loops are rendered from the game at high resolution, committed as masters, and turned into responsive AVIF/WebP by Astro.

**Tech Stack:** Astro 7.4, Tailwind CSS 4.3 (`@tailwindcss/vite`, fallback `@tailwindcss/postcss`), TypeScript strict, Vitest with the Astro Container API, Playwright 1.65 with `@axe-core/playwright`, Lighthouse CLI, `@astrojs/sitemap`, `@fontsource-variable/archivo`, Buttondown embed-subscribe, ffmpeg (libsvtav1, libx264).

**Spec:** `docs/superpowers/specs/2026-11-15-landing-page-design.md`. Read it before any task; section numbers below refer to it.

## Global Constraints

- No hard-coded `px` in layout, spacing or type. `px` only in `border*`, `outline*`, `box-shadow`, `text-shadow`, `filter`, `backdrop-filter`, `ring`, `shadow` (spec 6.2). No Tailwind arbitrary values with px.
- Font sizes only through the fluid `text-step-*` tokens (clamp of rem and vw).
- Components use role colour names (`surface`, `surface-raised`, `ink`, `ink-muted`, `accent`, `accent-ink`, `line`, and `paper-*` for light sections), never hues.
- No copy in markup: every visible string lives in `site/src/content/`.
- Every claim true of the game today, or in the roadmap. Never "works with [named trainer]"; say "Built for Bluetooth smart trainers (FTMS)".
- Prices in EUR incl. VAT: Monthly €9.99, Yearly €89, Founding rider €69/year for the first 500 early-access riders, "for as long as your subscription stays active". Competitors only in the comparison: Zwift €19.99/month (Plus €29.99), Rouvy about €19.99/month, footnoted "as listed on 15 November 2026"; recheck on build day.
- Early access = invites to test builds in batches before launch, plus the founding price. No launch date anywhere.
- Platforms: "a desktop app for macOS and Windows at launch; system requirements before launch". No hardware minimums.
- Why section: unsigned, "we".
- Privacy controller: Loran's Belgian sole proprietorship, contact `info@loranmaes.be`; KBO number and address are visible placeholders `[KBO-NUMBER]` and `[BUSINESS-ADDRESS]`.
- JavaScript shipped to the page under 15 kB gzipped in total. No analytics, no cookies.
- Site URL from `SITE_URL`, default `https://rivid.app`.
- English everywhere. Commit after each task with the attribution line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Use the `impeccable` skill for design direction and polish (Tasks 7–9) and `ogilvy-copywriting` plus `stop-slop` for copy (Task 3).

## Review Focus

1. **Wide headlines at 360 wide.** Archivo at width 125 with long words ("photorealistic") must wrap or scale, never cause horizontal scroll. Test: Task 10 e2e checks `scrollWidth <= clientWidth` at 360.
2. **Text over bright frames.** The sun is in some renders; white text must stay AA over every hero frame. Test: Task 10 runs axe colour-contrast on the hero with the poster and with the video paused at its brightest frame (`currentTime` from `heroBrightestFrameS` in `content/media.ts`).
3. **Double submit.** Enter twice or a double click on the form must send one request. Test: Task 5 unit test `submits once while sending`.
4. **No Buttondown username in a production build.** The form must not post to `/undefined`; it renders disabled with "Sign-up opens soon". Test: Task 5 component test `renders unavailable without a username`.
5. **Autoplay refused** (iOS Low Power Mode, Save-Data, reduced motion). The poster stays, nothing looks broken, no play button appears. Test: Task 4 unit test for `shouldPlay` and Task 10 e2e with `reducedMotion: "reduce"` asserting the video has no `src` set and the poster image is visible.

---

### Task 1: Workspace, shared brand tokens, Tailwind theme and the units check

**Files:**
- Create: `brand/package.json` (`"name": "@rivid/brand"`, `"exports": { "./tokens.css": "./tokens.css" }`), `brand/tokens.css`
- Modify: `pnpm-workspace.yaml` (add `brand`, `site`), root `package.json` (scripts `site:dev`, `site:build`, `site:check`), `client/package.json` (dependency `"@rivid/brand": "workspace:*"`), `client/src/ui/styles.css:8-22`
- Create: `site/package.json`, `site/astro.config.ts`, `site/tsconfig.json`, `site/vitest.config.ts`, `site/src/styles/global.css`, `site/src/pages/index.astro` (placeholder), `site/scripts/check-units.mjs`, `site/.gitignore`
- Test: `site/tests/unit/check-units.test.ts`

**Interfaces:**
- Produces: CSS variables in `brand/tokens.css`: `--rivid-deep #0e1f2b`, `--rivid-deep-2 #162c3a`, `--rivid-basalt #24333d`, `--rivid-paper #f2ecdf`, `--rivid-paper-2` (a slightly darker paper for light-section cards), `--rivid-sulphur #e8c547`, `--rivid-sulphur-hover #f3d463`, `--rivid-cinder #e0664a`, `--rivid-sea #86bdb4`, `--rivid-font "Archivo Variable", system-ui, -apple-system, "Segoe UI", sans-serif`.
- Produces: Tailwind theme tokens in `global.css` via `@theme inline`: colours `surface`, `surface-raised`, `ink`, `ink-muted`, `accent`, `accent-hover`, `accent-ink`, `line`, `paper`, `paper-raised`, `paper-ink`, `paper-ink-muted`, `alert`, `ok`; font `display` (Archivo with `font-variation-settings: "wdth" 125` via a `.font-wide` utility) and `sans`; font sizes `text-step--1` … `text-step-7` as `clamp()` in rem + vw; spacing `--spacing-section` (fluid) and `--spacing-gutter` (fluid); radius `frame` (the hero frame) and `card`.
- Produces: `findPxViolations(source: string, file: string): { file: string; line: number; text: string }[]` exported from `site/scripts/check-units.mjs`; CLI `node scripts/check-units.mjs` scans `site/src/**/*.{astro,css,ts}` and exits 1 on violations.
- Produces: `pnpm --filter site check` = `astro check && node scripts/check-units.mjs && vitest run && astro build`. Root `site:check` runs it.

- [ ] **Step 1: Scaffold `site/`** with `astro@7.4`, `tailwindcss@4.3`, `@tailwindcss/vite@4.3`, `@astrojs/sitemap`, `@astrojs/check`, `typescript`, `vitest`, `@fontsource-variable/archivo`. `astro.config.ts`: `site: process.env.SITE_URL ?? "https://rivid.app"`, `output: "static"`, `integrations: [sitemap()]`, `vite.plugins: [tailwindcss()]`, `image.layout: "constrained"`, `prefetch: false`. If `astro build` fails with the Vite plugin (known Astro 6+ issue), switch to `@tailwindcss/postcss` and note it in the commit message.
- [ ] **Step 2: Write the failing test** `site/tests/unit/check-units.test.ts`:

```ts
import { findPxViolations } from "../../scripts/check-units.mjs";
test("flags px in layout and type", () => {
  expect(findPxViolations(".a { font-size: 18px; }", "a.css")).toHaveLength(1);
  expect(findPxViolations('<div class="w-[320px]">', "a.astro")).toHaveLength(1);
  expect(findPxViolations(".a { padding: 0 12px; }", "a.css")).toHaveLength(1);
});
test("allows px in borders, outlines, shadows and filters", () => {
  const ok = ".a { border: 1px solid; outline-offset: 3px; box-shadow: 0 1px 2px #000; backdrop-filter: blur(20px); }";
  expect(findPxViolations(ok, "a.css")).toEqual([]);
  expect(findPxViolations('<div class="border-[1.5px] shadow-[0_2px_8px_rgb(0_0_0/.3)]">', "a.astro")).toEqual([]);
});
test("ignores words that merely contain px", () => {
  expect(findPxViolations("const pxRatio = 2; // 'px' in a comment about 12px", "a.ts")).toEqual([]);
});
```

- [ ] **Step 3: Run** `pnpm --filter site vitest run tests/unit/check-units.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 4: Implement `findPxViolations`.** Match `\b\d*\.?\d+px\b`; a CSS declaration is allowed when its property is on the allow-list; a Tailwind class with an arbitrary value is allowed when its prefix is `border`, `outline`, `ring`, `shadow`, `drop-shadow`, `blur`, `backdrop-blur`; skip `//` and `/* */` comments.
- [ ] **Step 5: Run the test.** Expected: PASS.
- [ ] **Step 6: Write `brand/tokens.css`** and make `client/src/ui/styles.css` `@import "@rivid/brand/tokens.css";` with `--deep: var(--rivid-deep)` etc. replacing the literal values. Run `pnpm --filter client test && pnpm --filter client typecheck`. Expected: PASS; `pnpm dev:sim` start screen looks unchanged.
- [ ] **Step 7: Write `site/src/styles/global.css`**: `@import "tailwindcss"; @import "@rivid/brand/tokens.css";`, the `@theme inline` block from Interfaces, base styles (`html { color-scheme: dark; }`, body `bg-surface text-ink font-sans`, `:focus-visible` outline in accent, `text-wrap: balance` on headings, `scroll-behavior: smooth` under `prefers-reduced-motion: no-preference`). Placeholder `index.astro` uses `text-step-6 font-wide text-accent` so the build proves the tokens work.
- [ ] **Step 8: Run** `pnpm site:check`. Expected: all pass, `site/dist/index.html` exists.
- [ ] **Step 9: Commit** `feat(site): Astro workspace, shared brand tokens and a units check`.

---

### Task 2: Base layout, SEO and GEO plumbing

**Files:**
- Create: `site/src/content/site.ts`, `site/src/lib/seo.ts`, `site/src/layouts/Base.astro`, `site/public/robots.txt`, `site/public/llms.txt`, `site/public/favicon.svg` (copy `client/public/favicon.svg`), `site/public/site.webmanifest`
- Test: `site/tests/unit/seo.test.ts`

**Interfaces:**
- Consumes: Task 3's `plans` and `faqs` types (define the types here in `content/types.ts` if Task 3 isn't done; Task 3 fills the data).
- Produces: `content/site.ts`:
  `export const site = { name: "Rivid", url: string /* import.meta.env.SITE */, title: string, description: string, definition: string, contactEmail: "info@loranmaes.be", legal: { owner: "Loran Maes (sole proprietorship)", kbo: "[KBO-NUMBER]", address: "[BUSINESS-ADDRESS]" }, buttondownUsername: string /* import.meta.env.PUBLIC_BUTTONDOWN_USERNAME ?? "" */, platforms: ["macOS", "Windows"] } as const`
- Produces: `content/types.ts`: `Plan { id: "monthly" | "yearly" | "founding"; name: string; priceEur: number; period: "month" | "year"; badge?: string; blurb: string; includes: string[]; highlighted: boolean }`, `Faq { question: string; answer: string }`.
- Produces: `lib/seo.ts`: `organizationLd(s: typeof site): object`, `websiteLd(s): object`, `softwareApplicationLd(s, plans: Plan[]): object`, `faqPageLd(faqs: Faq[]): object`, `jsonLd(...nodes: object[]): string` (one `@graph`, `</` escaped).
- Produces: `Base.astro` props `{ title?: string; description?: string; ogImage?: string; noindex?: boolean }`; renders `<html lang="en">`, meta, canonical, OG/Twitter, theme-color `#0e1f2b`, preloaded Archivo woff2 (latin subset only), skip link to `#main`, JSON-LD in `<head>`, `<slot />`.

- [ ] **Step 1: Write failing tests** in `seo.test.ts`:

```ts
test("software application lists every plan as an EUR offer", () => {
  const ld = softwareApplicationLd(site, plans) as any;
  expect(ld["@type"]).toBe("SoftwareApplication");
  expect(ld.applicationCategory).toBe("GameApplication");
  expect(ld.operatingSystem).toBe("macOS, Windows");
  expect(ld.offers.map((o: any) => [o.price, o.priceCurrency])).toEqual([["9.99", "EUR"], ["89.00", "EUR"], ["69.00", "EUR"]]);
});
test("faq page mirrors the visible FAQ", () => {
  const ld = faqPageLd(faqs) as any;
  expect(ld.mainEntity).toHaveLength(faqs.length);
  expect(ld.mainEntity[0].acceptedAnswer.text).toBe(faqs[0].answer);
});
test("json-ld cannot close its script tag", () => {
  expect(jsonLd({ name: "</script><b>" })).not.toContain("</script>");
});
```

- [ ] **Step 2: Run** `pnpm --filter site vitest run tests/unit/seo.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `site.ts`, `types.ts`, `seo.ts` (prices as `toFixed(2)` strings; offer `availability: "https://schema.org/PreOrder"`; the founding offer gets `eligibleQuantity: { value: 500 }` and a description).
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Write `Base.astro`**, `robots.txt` (allow all; explicit `Allow: /` blocks for GPTBot, ClaudeBot, PerplexityBot, Google-Extended; `Sitemap: <url>/sitemap-index.xml` — generate this file from an `src/pages/robots.txt.ts` endpoint instead so it uses `site.url`), and `llms.txt` (also an endpoint, `src/pages/llms.txt.ts`, built from `site.definition`, the facts, plans, roadmap and FAQ, so it can never disagree with the page). Remove the static `public/robots.txt`/`llms.txt` if endpoints are used.
- [ ] **Step 6: Run** `pnpm site:check` and inspect `dist/index.html`, `dist/robots.txt`, `dist/llms.txt`, `dist/sitemap-index.xml`. Expected: canonical uses `https://rivid.app/`, JSON-LD parses with `JSON.parse`.
- [ ] **Step 7: Commit** `feat(site): layout with SEO, structured data, robots and llms.txt`.

---

### Task 3: Content and route facts

**Files:**
- Create: `site/src/content/{features,pricing,roadmap,faq,compare,facts,hero,why,nav,footer,privacy}.ts`, `site/src/content/routes.generated.json`
- Create: `client/scripts/export-route-facts.ts` (run with `tsx`; add `tsx` to client devDependencies; script `"route-facts": "tsx scripts/export-route-facts.ts"`)
- Test: `site/tests/unit/content.test.ts`

**Interfaces:**
- Produces: `routes.generated.json`: `{ id: "loop" | "climb"; name: string; about: string; lengthM: number; climbM: number; averageGradePct: number; maxGradePct: number; profile: [distanceM: number, elevationM: number][] /* ≤ 160 points */ }[]`, generated from `client/public/world` via `createRoute` + `summariseRoute` (`client/src/ride/route.ts`, `profile.ts`), reading files with `node:fs` instead of `fetch`.
- Produces: `pricing.ts`: `plans: Plan[]` (order monthly, yearly, founding), `foundingCap = 500`. `roadmap.ts`: `RoadmapItem { stage: "now" | "next" | "later"; title: string; detail: string }[]` with the spec 6.4 §9 items. `faq.ts`: `faqs: Faq[]` (questions from spec 6.4 §10). `compare.ts`: `{ columns: ["Cartoon-style worlds", "Filmed video routes", "Rivid"]; rows: { label: string; values: [string | boolean, string | boolean, string | boolean] }[]; prices: { name: string; perMonthEur: number; note?: string }[]; checkedOn: "2026-11-15" }`. `facts.ts`: island 14 km, 2 roads, plus values read from `routes.generated.json` (never retyped). `features.ts`: `{ id: string; eyebrow: string; title: string; body: string; image: string /* key into media.ts, Task 6 */; alt: string }[]`. `hero.ts`, `why.ts`, `nav.ts`, `footer.ts`, `privacy.ts`: plain typed copy objects.

- [ ] **Step 1: Write and run `export-route-facts.ts`** (needs `client/public/world`; if missing, copy it from `/Volumes/T7/sites/zwift-clone/client/public/world` or run `pnpm world:build`). Expected: `routes.generated.json` with loop ≈ 9.3 km and climb ≈ 8.5 km / 568 m.
- [ ] **Step 2: Write failing tests** in `content.test.ts`:

```ts
test("prices match the agreed offer", () => {
  expect(plans.map((p) => [p.id, p.priceEur, p.period])).toEqual([["monthly", 9.99, "month"], ["yearly", 89, "year"], ["founding", 69, "year"]]);
  expect(plans.filter((p) => p.highlighted).map((p) => p.id)).toEqual(["founding"]);
  expect(foundingCap).toBe(500);
});
test("nothing outside 'now' is described as available", () => {
  const notNow = roadmap.filter((i) => i.stage !== "now").map((i) => i.title.toLowerCase());
  const today = JSON.stringify([features, hero, facts]).toLowerCase();
  for (const word of ["multiplayer", "race", "workout", "vr", "iphone", "android", "garmin import"]) {
    const re = new RegExp(`\\b${word}`);
    if (notNow.some((t) => re.test(t))) expect(today).not.toMatch(re);
  }
});
test("no named trainer and no launch date", () => {
  const all = JSON.stringify([features, hero, facts, faqs, why, plans, roadmap]);
  expect(all).not.toMatch(/tacx|wahoo|kickr|elite|saris/i);
  expect(all).not.toMatch(/\b(20\d\d|q[1-4]|spring|summer|autumn|winter)\b/i);
});
test("route facts come from the generated file", () => {
  expect(facts.loop.lengthM).toBe(routes.find((r) => r.id === "loop")!.lengthM);
});
```

- [ ] **Step 3: Run** `pnpm --filter site vitest run tests/unit/content.test.ts`. Expected: FAIL.
- [ ] **Step 4: Write the copy.** Load `ogilvy-copywriting` and `stop-slop` first. Headline direction "Ride a world, not a video."; definition sentence as in spec 6.4 §3; the why story from spec section 1, unsigned "we"; FAQ answers that stand alone when quoted. Allowed years: the footer's "© 2026" lives in `footer.ts`, which the date test doesn't scan.
- [ ] **Step 5: Run the tests.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(site): copy, prices, roadmap, FAQ and route facts`.

---

### Task 4: UI component library

**Files:**
- Create: `site/src/components/ui/{Container,Section,Eyebrow,Heading,Button,Pill,Card,Stat,Icon,Picture,LoopVideo,ElevationProfile}.astro`, `site/src/lib/{format,profile-path,video}.ts`, `site/src/scripts/loop-video.ts`
- Test: `site/tests/unit/{format,profile-path,video}.test.ts`, `site/tests/components/ui.test.ts` (Astro Container API, `experimental_AstroContainer` from `astro/container`)

**Interfaces:**
- `format.ts`: `formatEur(amount: number): string` → `"€9.99"`, `"€89"`, `"€69"` (no decimals when whole); `formatKm(m: number): string` → `"9.3 km"`; `formatM(m: number): string` → `"568 m"`.
- `profile-path.ts`: `profilePath(points: [number, number][], w: number, h: number, minSpanM = 40): { line: string; area: string }` — SVG path data in viewBox units; the vertical span is at least `minSpanM` so the flat loop isn't drawn like a mountain (mirrors `client/src/ride/profile.ts`).
- `video.ts`: `shouldPlay(env: { reducedMotion: boolean; saveData: boolean }): boolean`.
- Components (props):
  - `Container { size?: "content" | "wide" | "full" }`
  - `Section { id?: string; tone?: "dark" | "light"; labelledby?: string }` — fluid vertical padding `py-section`
  - `Eyebrow`, `Heading { level: 1 | 2 | 3; size?: "display" | "xl" | "lg" | "md"; wide?: boolean }` — size maps to `text-step-*`, never raw sizes
  - `Button { href?: string; variant?: "primary" | "glass" | "ghost"; size?: "md" | "lg"; type?: "button" | "submit"; icon?: IconName }` — renders `<a>` with `href`, else `<button>`
  - `Pill { tone?: "glass" | "accent" | "muted" }`, `Card { tone?: "dark" | "light" | "glass"; highlighted?: boolean; as?: string }`, `Stat { value: string; label: string }`
  - `Icon { name: IconName; title?: string }` — inline SVG from a typed map (`arrow-right`, `check`, `minus`, `play`, `bolt`, `mountain`, `sun`, `route`, `upload`, `menu`, `close`), `aria-hidden` unless `title`
  - `Picture { src: ImageMetadata; alt: string; sizes: string; priority?: boolean; class?: string }` — wraps `astro:assets` `<Picture formats={["avif","webp"]} widths={[640, 960, 1280, 1920, 2560, 3840]} />`; `priority` sets `loading="eager" fetchpriority="high"`
  - `LoopVideo { sources: { src: string; type: string; media?: string }[]; poster: ImageMetadata; alt: string; when: "load" | "visible" }` — renders the poster `Picture` and a `<video muted playsinline loop preload="none" aria-hidden="true">` whose sources are in `data-src`; `scripts/loop-video.ts` assigns them only if `shouldPlay` and (`when: "load"` after `load`, or `"visible"` via IntersectionObserver), and pauses off-screen
  - `ElevationProfile { points: [number, number][]; label: string }` — `<svg viewBox="0 0 1000 200" role="img" aria-label={label}>` using `profilePath`

- [ ] **Step 1: Write failing unit tests:** `formatEur(9.99) === "€9.99"`, `formatEur(89) === "€89"`, `formatKm(9312) === "9.3 km"`; `profilePath` of a flat line spans at most 1/4 of the height when the rise is 8 m, and fills the height for a 568 m climb, and both paths start with `M0`; `shouldPlay({reducedMotion:true,saveData:false}) === false`, `shouldPlay({reducedMotion:false,saveData:true}) === false`, `shouldPlay({reducedMotion:false,saveData:false}) === true`.
- [ ] **Step 2: Write failing component tests:** `Button` with `href` renders an `<a>`, without renders `<button type="button">`; `Heading level=2 size="xl"` renders `<h2>` with class `text-step-5`; `LoopVideo` renders `muted`, `playsinline`, `preload="none"`, no `src` attribute on any `<source>`, and a poster `<picture>`; `Picture priority` renders `fetchpriority="high"`.
- [ ] **Step 3: Run** `pnpm --filter site vitest run`. Expected: FAIL.
- [ ] **Step 4: Implement** the lib functions and the components.
- [ ] **Step 5: Run** `pnpm site:check`. Expected: PASS (units check included).
- [ ] **Step 6: Commit** `feat(site): reusable UI components`.

---

### Task 5: Email sign-up and the privacy page

**Files:**
- Create: `site/src/lib/subscribe.ts`, `site/src/components/ui/EmailForm.astro`, `site/src/scripts/email-form.ts`, `site/src/pages/privacy.astro`
- Test: `site/tests/unit/subscribe.test.ts`, `site/tests/components/email-form.test.ts`

**Interfaces:**
- `subscribe.ts`: `type FormState = "idle" | "invalid" | "sending" | "success" | "error" | "unavailable"`; `isValidEmail(value: string): boolean`; `subscribeUrl(username: string): string` → `https://buttondown.com/api/emails/embed-subscribe/${encodeURIComponent(username)}`; `subscribe(input: { email: string; tag: "hero" | "pricing" | "closing"; username: string }, fetchImpl?: typeof fetch): Promise<"success" | "error">` — POSTs `FormData` (`email`, `tag`) with `mode: "no-cors"`; a resolved fetch is success, a rejected one is error; `createSubmitter(send: typeof subscribe): (input) => Promise<"success" | "error" | "busy">` returns `"busy"` while a request is in flight.
- `EmailForm { tag: "hero" | "pricing" | "closing"; tone?: "glass" | "dark" | "light"; layout?: "inline" | "stacked" }` — a real `<form method="post" action={subscribeUrl} target="_blank">` with a real `<label>` (visually hidden), `<input type="email" name="email" autocomplete="email" required>`, hidden `tag`, submit `Button`, an `aria-live="polite"` status, and the privacy line linking `/privacy`. Without a username: inputs disabled and status "Sign-up opens soon" (production), plus a console warning in dev.

- [ ] **Step 1: Write failing tests** (`subscribe.test.ts`):

```ts
test("rejects bad addresses", () => {
  for (const bad of ["", "a", "a@", "@b.c", "a b@c.d"]) expect(isValidEmail(bad)).toBe(false);
  expect(isValidEmail("rider@example.com")).toBe(true);
});
test("an opaque response counts as success", async () => {
  const fetchImpl = vi.fn().mockResolvedValue({ type: "opaque", ok: false, status: 0 } as Response);
  expect(await subscribe({ email: "r@x.io", tag: "hero", username: "rivid" }, fetchImpl)).toBe("success");
  expect(fetchImpl.mock.calls[0][0]).toBe("https://buttondown.com/api/emails/embed-subscribe/rivid");
});
test("a network failure is an error", async () => {
  expect(await subscribe({ email: "r@x.io", tag: "hero", username: "rivid" }, vi.fn().mockRejectedValue(new TypeError()))).toBe("error");
});
test("submits once while sending", async () => {
  let release!: () => void;
  const send = vi.fn(() => new Promise<"success">((r) => (release = () => r("success"))));
  const submit = createSubmitter(send);
  const first = submit({ email: "r@x.io", tag: "hero", username: "rivid" });
  expect(await submit({ email: "r@x.io", tag: "hero", username: "rivid" })).toBe("busy");
  release(); expect(await first).toBe("success"); expect(send).toHaveBeenCalledTimes(1);
});
```

  Component test: `renders unavailable without a username` (inputs `disabled`, text "Sign-up opens soon", no `action` containing `undefined`), and `posts to Buttondown with the tag` when a username is passed via a `username` prop override (add an optional `username?: string` prop that defaults to `site.buttondownUsername`, for testing).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `subscribe.ts`, `EmailForm.astro`, `email-form.ts` (enhances every `form[data-email-form]`: validates, sets `sending` (button busy, `aria-busy`), calls the submitter, renders state text from `content/hero.ts` → `form` messages: success "Check your inbox to confirm. You're on the list.", error "That didn't go through. Check your connection and try again.", invalid "That email address doesn't look right."; focus returns to the input on invalid/error, keeps the typed value).
- [ ] **Step 4: Write `privacy.astro`** from `content/privacy.ts` (controller, contact, what is stored, Buttondown as processor, purpose, retention until unsubscribe, rights incl. complaint to the Belgian Data Protection Authority, the two placeholders), using `Base` with `noindex: false`.
- [ ] **Step 5: Run** `pnpm site:check`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(site): early-access form and privacy notice`.

---

### Task 6: Pictures and loops from the game

**Files:**
- Create: `client/scripts/marketing.mjs`
- Modify: `client/scripts/footage.mjs` (configurable size, codec and output dir via options/env; keep its default behaviour for the start screen)
- Create: `site/src/assets/renders/*.jpg`, `site/public/media/*.{webm,mp4}`, `site/src/content/media.ts`, `site/src/pages/og.png.ts` (or a build script) for the 1200×630 share image
- Modify: `client/package.json` (script `"marketing": "node scripts/marketing.mjs"`)

**Interfaces:**
- Produces: `media.ts`: `stills: Record<StillId, ImageMetadata>` (imported masters) with `StillId = "hero" | "junction" | "hairpin" | "out-to-sea" | "crater-morning" | "sunset" | "hud-climb" | "loop-poster" | "climb-poster"`; `loops: Record<"hero" | "loop" | "climb", { sources: { src: string; type: string; media?: string }[]; poster: StillId }>`; `heroBrightestFrameS: number`.

- [ ] **Step 1: Get the world and assets** into this worktree: `rsync -a /Volumes/T7/sites/zwift-clone/client/public/{world,assets}/ client/public/` if present, else `pnpm assets:fetch && pnpm world:build`. Start `pnpm --filter client dev`.
- [ ] **Step 2: Write `marketing.mjs`**: renders each still through `?world&still&dpr=2&…` at a 1920×1080 viewport (3840×2160 output), saves quality-92 JPEG to `site/src/assets/renders/<id>.jpg`. Start from the viewpoints in `screenshot.mjs` and the start screen's footage times; the HUD still uses the ride view (`?ride&route=climb&s=…` with the bridge in `--no-ble` mode, as `flow.mjs` does) at dpr 2.
- [ ] **Step 3: Run it** and check: `sips -g pixelWidth -g pixelHeight site/src/assets/renders/*.jpg` reports 3840×2160 for every file. Open each at 100 % and reject any with aliasing, missing tiles, pop-in or fake-looking elements (spec anti-goal); move the camera and re-render rather than keep a weak shot.
- [ ] **Step 4: Record loops**: hero 2560×1440 and routes 1920×1080 at 30 fps, 10–12 s, cross-faded, at dpr 1 with the large viewport. Encode each as AV1 WebM (`libsvtav1 -crf 34 -preset 6 -pix_fmt yuv420p10le`) and H.264 MP4 (`libx264 -crf 22 -preset slow -movflags +faststart`), plus 1280-wide versions of each for `media="(max-width: 48rem)"`, into `site/public/media/`. Expected: hero desktop files under 6 MB, phone files under 2 MB.
- [ ] **Step 5: Write `media.ts`**, find the brightest hero frame (`ffmpeg -vf signalstats` max YAVG) for `heroBrightestFrameS`, and build the OG image (hero still, logo, headline) at 1200×630.
- [ ] **Step 6: Show Loran the stills** (a contact sheet in the scratchpad) before using them on the page. Optional Gemini lifestyle image only if Loran asks after seeing them.
- [ ] **Step 7: Commit** `feat(site): 4K stills and loops rendered from the game` (masters are committed; `client/public/world` and `assets` stay ignored).

---

### Task 7: Navigation, hero, what it is, features

**Files:**
- Create: `site/src/components/sections/{SiteNav,Hero,HudCard,WhatItIs,Features,FeatureRow}.astro`, `site/src/scripts/{nav,hud-ticker}.ts`, `site/src/lib/hud.ts`
- Modify: `site/src/pages/index.astro`
- Test: `site/tests/unit/hud.test.ts`, `site/tests/components/sections.test.ts`

**Interfaces:**
- `hud.ts`: `hudFrame(tS: number): { watts: number; cadence: number; gradePct: number; speedKmh: number; positionM: number }` — deterministic, smooth (sum of slow sines), watts 180–260, grade from the climb's real profile at `positionM` (moving slowly along `routes.generated.json`'s climb).
- `HudCard {}` renders the frame at `t = 0` server-side (so it reads right without JS) and `hud-ticker.ts` updates it at ~4 Hz only when visible and not reduced-motion. Numbers use `tabular-nums` so the card doesn't jitter.

- [ ] **Step 1: Load the `impeccable` skill** and set the direction against the references in spec section 6.4 (Nolo frame, glass nav, floating product card, wide Archivo display type, sulphur used sparingly). Record the direction in a short `site/DESIGN.md`.
- [ ] **Step 2: Write failing tests:** `hudFrame(0)` equals `hudFrame(0)` (deterministic) and watts within 180–260 for 1,000 samples; consecutive frames 0.25 s apart differ by under 15 W; component test: the page has exactly one `<h1>`, the hero contains an `EmailForm` with `tag="hero"`, the nav links point to `#ride`, `#why`, `#pricing`, `#roadmap`, `#faq`, and every `<img>` has an `alt` attribute.
- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement** the sections per spec 6.4 §1–4. The hero frame: rounded `rounded-frame` with a fluid margin, `min-block-size: 100svh` minus the margin, poster `Picture priority sizes="100vw"`, `LoopVideo when="load"`, a bottom-to-top scrim for contrast, the HUD card bottom right on wide screens and below the headline under `md`. The nav is `position: fixed` glass (`backdrop-blur`, translucent `surface`), condensing via `nav.ts` with an IntersectionObserver on the hero; the phone menu is a `<dialog>`-based sheet, closable with Esc, focus-trapped by the dialog. Features alternate sides on `lg`, stack on phones.
- [ ] **Step 5: Run** `pnpm site:check` and look at `pnpm --filter site preview` at 390, 1440 and 2560 wide (screenshots into the scratchpad).
- [ ] **Step 6: Commit** `feat(site): navigation, hero, what it is and features`.

---

### Task 8: Routes, why, comparison, pricing, roadmap, FAQ, closing, footer

**Files:**
- Create: `site/src/components/sections/{Routes,RouteCard,Why,Compare,Pricing,PlanCard,Roadmap,Faq,ClosingCta,SiteFooter}.astro`
- Modify: `site/src/pages/index.astro`, `site/src/layouts/Base.astro` (FAQ and offers JSON-LD from content)
- Test: extend `site/tests/components/sections.test.ts`

- [ ] **Step 1: Write failing tests:** the pricing section renders three plan cards in order monthly, yearly, founding, with `€9.99`, `€89`, `€69`, the founding card marked (`data-highlighted`), "incl. VAT", and an `EmailForm tag="pricing"`; the comparison renders one row of named prices and the `checkedOn` footnote; the roadmap renders three groups labelled Now, Next, Later with every item from `roadmap.ts`; the FAQ renders a `<details>` per entry with the same question text as `faqPageLd`; the closing band contains `EmailForm tag="closing"`; the footer contains `[KBO-NUMBER]`, `info@loranmaes.be` and a `/privacy` link; `RouteCard` renders an `ElevationProfile` with an `aria-label` naming length and climbing.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** per spec 6.4 §5–12. Comparison is a real `<table>` with a `<caption>`, row headers `th scope="row"`, and booleans as `Icon check/minus` with visually hidden "Yes"/"No"; on phones it scrolls inside its own container (`overflow-x: auto` on the wrapper, never the page) or reflows to stacked cards. Pricing cards are equal height; the founding card is the only sulphur surface. Why is the first light section (`tone="light"`). Roadmap is horizontal on `lg`, vertical with a rail on phones.
- [ ] **Step 4: Run** `pnpm site:check` and screenshot at 390, 1440 and 2560.
- [ ] **Step 5: Commit** `feat(site): routes, why, comparison, pricing, roadmap, FAQ and footer`.

---

### Task 9: Motion and the design pass

**Files:**
- Modify: `site/src/styles/global.css`, section components as needed
- Create: `site/src/scripts/reveal.ts` only if CSS scroll-driven animations need a fallback hook

- [ ] **Step 1: Add motion** per spec 6.6: sections and cards ease in with `animation-timeline: view()` inside `@supports (animation-timeline: view())` and `@media (prefers-reduced-motion: no-preference)`; without support or with reduced motion, content is simply visible (never hidden by default). Button and card hover/press states; the nav condense transition.
- [ ] **Step 2: Run `impeccable`'s critique and polish** on the whole page at 390, 768, 1440 and 2560 wide. Fix material findings: hierarchy, rhythm between dark and light sections, type scale, spacing, image crops (`object-position` per breakpoint), the HUD card's legibility, and anything that reads as a template.
- [ ] **Step 3: Run** `pnpm site:check`. Expected: PASS.
- [ ] **Step 4: Commit** `feat(site): motion and design polish`.

---

### Task 10: End-to-end checks, performance budget and docs

**Files:**
- Create: `site/playwright.config.ts`, `site/tests/e2e/page.spec.ts`, `site/scripts/lighthouse.mjs`
- Modify: `site/package.json` (scripts `e2e`, `lighthouse`), `README.md`

- [ ] **Step 1: Write the e2e spec** (`webServer`: `astro build && astro preview`; Buttondown mocked with `page.route("https://buttondown.com/**", …)`):
  - at widths 360, 390, 768, 1024, 1440, 2560: `document.documentElement.scrollWidth <= clientWidth`; no console errors; every `img` has `naturalWidth > 0` after scrolling to the bottom;
  - the hero form: invalid email shows the invalid message and keeps focus; valid email shows success; with the route aborted, shows the error and keeps the typed value; a double click sends one request;
  - with JavaScript disabled, the form's `action` is the Buttondown URL and the FAQ opens;
  - with `reducedMotion: "reduce"`: hero `<video>` has no `src`/`currentSrc`, poster visible;
  - axe (`@axe-core/playwright`) reports no violations at 390 and 1440, including colour contrast over the hero poster and over the video paused at `heroBrightestFrameS`;
  - the phone menu opens, traps focus, closes with Esc.
- [ ] **Step 2: Run** `pnpm --filter site e2e`. Expected: PASS (fix the page, not the test).
- [ ] **Step 3: Write `lighthouse.mjs`**: runs Lighthouse CLI against the preview with mobile emulation and asserts Performance, Accessibility, Best Practices and SEO ≥ 95, LCP < 2000 ms, CLS < 0.05, and total JS transfer < 15 kB gzipped. Run it. Expected: PASS.
- [ ] **Step 4: Document** in `README.md`: `site:dev`, `site:build`, `site:check`, `e2e`, `lighthouse`, `PUBLIC_BUTTONDOWN_USERNAME`, `SITE_URL`, re-rendering pictures (`pnpm --filter client marketing`, footage), the KBO/address placeholders to fill before going live, and where tokens live.
- [ ] **Step 5: Finish review**: run the `impeccable` finish review (`impeccable-finish-reviewer`) and fix material findings; capture screenshots at 390, 768, 1440, 2560 and a short scroll recording for Loran.
- [ ] **Step 6: Commit** `test(site): end-to-end, accessibility and performance checks; docs`.
