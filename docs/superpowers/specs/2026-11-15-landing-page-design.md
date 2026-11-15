# Rivid landing page: design

Date: 2026-11-15
Status: draft, awaiting Loran's approval

Items marked **(call)** were decided by the designer, not by Loran, and are open to correction.

References Loran pointed at:
- Three Dribbble shots (golf app with glass nav and a phone over a blurred hero; a cricket app with a big photo hero in a rounded frame and a floating card; "Yogolf" with a dark photographic hero and light sections below with stats and alternating feature rows).
- His own Nolo showcase (`/Volumes/T7/sites/_showcase/nolo/desktop-landing.png`): a full-bleed photo in a rounded frame, an oversized serif headline, a white product card floating bottom right, two quiet trust chips under the button.
- The Aware landing page (`/Volumes/T7/sites/aware-internal-dashboard`, branch `feat/landing-stats-visual`, `apps/web/components/landing/`): a hero, demo scenes, a principles band and a closing band, built from reusable section components.

## 1. Intent

Sell Rivid. A visitor should finish the page wanting it, trusting that it is a serious product, and leave their email for early access.

Rivid is an indoor cycling game: you ride a photorealistic, real-time rendered island on your smart trainer, and the road's gradient is sent to the trainer. It exists because, in Loran's words, Zwift is expensive and, for a team that size, the game has missed its chance on quality. The community is good and the idea is right (riding indoors as a world, not a wall), but the picture is cartoonish because photorealism wasn't feasible when it was built. Now it is. The apps that do look real play filmed video, which Loran dislikes. He wants a photorealistic, AAA-quality, modern game with multiplayer, at a fair price, with room to build a community and push indoor riding further (VR, for example).

The page's argument, agreed with Loran:

1. **A real world, not a cartoon.** Rendered in real time, scanned materials, a sun that follows your clock.
2. **Not a video either.** You ride through it: you choose at the junction, the light changes, the gradient comes from the road under your wheels.
3. **Priced like it should be.** About half of Zwift, with a founding price locked for life.

## 2. Goals

- A single, long landing page at `/` that covers, in this order of importance for selling: what Rivid is, what it does, why it is better (the pros), why it was built, pricing, a short roadmap, and an FAQ.
- One action: **join early access** with an email address. It appears in the hero, under pricing, and in a closing band.
- It feels premium: the quality bar is the three reference shots and Nolo, not a template.
- The pictures are sharp on every screen up to a 5K display, and never pixelated or visibly upscaled.
- Fully responsive from 360 px wide phones to 2560 px wide monitors, with no horizontal scrolling at any width.
- State of the art for performance, SEO and GEO (being quoted correctly by AI answer engines).
- The colours can be changed later in one place, shared with the game.

## 3. Non-goals

- Hosting, a domain and deployment. The output is a static folder; where it is served is a later step.
- Accounts, payments, Stripe, pre-orders.
- A blog, docs, changelog pages or a second language.
- Analytics and cookie banners. No tracking at all in this step, so no cookie consent is needed.
- A light/dark theme toggle.
- Changing the game itself, apart from moving its colour tokens to the shared file (section 6.3) and adding a capture script (section 7).

## 4. Anti-goals

These would make the page a failure even if it works:

- **Overpromising.** Multiplayer, races, workouts, Garmin import, phones and VR exist only on the roadmap, clearly labelled. Nothing on the page implies they work today. Nothing claims "works with [named trainer]": the Bluetooth code has not been tested on real hardware yet (`docs/checkpoint-1.md`), so the page says "built for Bluetooth smart trainers (FTMS)".
- **Running down competitors.** They appear only in one factual price comparison. The rest sells Rivid on its own terms.
- **Pictures that look fake or soft.** If an image can't be made convincing and sharp, it is left out.
- **Generic "AI landing page" look:** centred hero with gradient blobs, three identical icon cards, stock photos of strangers.
- **Hard-coded pixel sizes** in layout or type (section 6.2).

## 5. Approaches

Considered:

- **A. Astro site in a new `site/` workspace package (chosen by Loran).** Static HTML and CSS, JavaScript only where something moves. Built-in responsive images (AVIF/WebP at several widths from one master) serve the sharpness requirement directly. Loran wants to learn Astro.
- **B. Vite and Preact in `site/`, matching the game.** No new framework, but the image pipeline and pre-rendering would be hand-built, with more room to get both wrong.
- Ruled out: a route inside the game client (ships three.js, invisible to search engines, couples marketing to game releases), and Next.js like the Aware page (a server this page doesn't need).

## 6. How it is built

### 6.1 Stack and structure

- `site/` is a new pnpm workspace package beside `client/`. Root scripts: `pnpm site:dev`, `pnpm site:build`, `pnpm site:check`.
- Astro, current stable version at build time, with `output: "static"`, TypeScript in strict mode and `astro check` clean.
- Tailwind CSS v4 through `@tailwindcss/vite`. If that fails on the installed Astro version (a known issue on Astro 6), use `@tailwindcss/postcss` instead. Both are fine.
- **No UI framework (call).** Components are `.astro` files. The few interactive parts (email form, video playback, the hero's live numbers, the FAQ) use small TypeScript modules in `<script>` tags. Preact can be added later if something needs real state.
- `@astrojs/sitemap` for the sitemap. Fonts are self-hosted with `@fontsource-variable/archivo`, the same package the game uses.

Proposed layout:

```
site/
  astro.config.ts
  src/
    pages/index.astro         the landing page: imports sections, nothing else
    pages/privacy.astro       short privacy notice for the email list
    layouts/Base.astro        <html>, <head>, SEO and JSON-LD, skip link, fonts
    components/ui/            reusable building blocks: Button, Container, Section,
                              Eyebrow, Heading, Pill, Card, Picture, LoopVideo,
                              EmailForm, Stat, Icon
    components/sections/      one file per page section (section 6.4)
    content/                  all copy and data as typed TypeScript: site.ts (name,
                              URL, description), features.ts, pricing.ts, roadmap.ts,
                              faq.ts, compare.ts, routes.ts
    lib/                      seo.ts (JSON-LD builders), format.ts (prices)
    scripts/                  client-side modules (form, video, hud ticker)
    styles/global.css         Tailwind import, @theme mapping to brand tokens,
                              fluid type scale
    assets/                   image and video masters (section 7)
  public/                     robots.txt, llms.txt, favicon set, og image
  tests/                      Playwright checks (section 9)
```

Rules: sections compose `ui/` components and read their copy from `content/`. No copy lives in markup, so text, prices and the roadmap can change without touching a component. No component knows which section it is in.

### 6.2 Units and type (Loran's rules)

- No hard-coded px in layout, spacing or type. Pixels are allowed only for purely visual details: borders, hairlines, shadows, outline offsets and blur radii.
- Font sizes are always fluid or relative: a type scale of `clamp(min-rem, rem + vw, max-rem)` steps defined once as Tailwind `@theme` font-size tokens (`text-step--1` to `text-step-6` or similar). Components use the tokens, never a raw size.
- Spacing uses Tailwind's rem-based scale plus a few fluid section-spacing tokens (`clamp()` in rem and vw).
- Arbitrary Tailwind values with px (`w-[320px]`) are not allowed.
- `pnpm site:check` runs a small script that fails on `px` in `site/src`, except in properties on an allow-list (`border*`, `outline*`, `box-shadow`, `text-shadow`, `filter`, `backdrop-filter`, `ring`, `shadow`) and in media files. This turns the rule into a check instead of a promise.

### 6.3 Colours: one place, shared with the game

- New workspace package `brand/` (call: `packages/` isn't used in this repo yet, so a top-level `brand/` folder matches `client/` and `site/`) with `tokens.css`. It holds the raw palette as CSS custom properties (`--rivid-deep`, `--rivid-paper`, `--rivid-sulphur`, `--rivid-cinder`, `--rivid-sea`, …) and the font family.
- The game's `client/src/ui/styles.css` imports it, and its own `--deep`, `--sulphur`, … become aliases of the shared tokens, so nothing else in the game changes. The colours hard-coded in `RideHud.tsx` and `shareCard.ts` stay as they are (out of scope).
- The site maps the tokens into Tailwind with `@theme inline`, by role, not by hue: `--color-surface`, `--color-surface-raised`, `--color-ink`, `--color-ink-muted`, `--color-accent`, `--color-accent-ink`, `--color-line`, plus light-section variants. Components use the role names (`bg-surface`, `text-accent`), so a new palette is one edit in `brand/tokens.css`.
- For now the palette is the game's: sea-at-dusk navy, ash-white paper, sulphur yellow as the one loud colour, cinder red and sea green sparingly.

### 6.4 The page, section by section

Copy is drafted during the build with the `impeccable` and `ogilvy-copywriting` skills, in plain, confident English with no hype words. Every claim must be true of the game today, or sit in the roadmap.

1. **Navigation.** A glass pill floating over the hero (references 1 and 3): logo, anchor links (Ride, Why, Pricing, Roadmap, FAQ), and a "Join early access" button. On phones: logo and button, with a menu sheet for the links. It condenses into a solid bar after the hero.
2. **Hero.** Full-bleed in a rounded frame with a margin around it (Nolo, references 1 and 2). The background is a looping 4K render of the coastal road at golden hour, with a sharp still as poster. Large wide Archivo headline (direction: "Ride a world, not a video."), one supporting line, and the inline email form. A floating card bottom right (Nolo's month-plan card) shows a live slice of the ride display (power, gradient, a mini elevation profile, the rider's dot) whose numbers tick gently, so the product is shown, not described. Two quiet chips under the form: "Built for Bluetooth smart trainers" and "Exports to Strava and Garmin". On phones the card moves below the headline, and the video gives way to the still if the visitor has Save-Data on or prefers reduced motion.
3. **What it is.** One definition sentence written to be quoted ("Rivid is an indoor cycling game in which you ride a photorealistic, real-time rendered island on your smart trainer…"), and a row of hard facts: a 14 km island, 2 roads, 9.3 km coastal loop, 8.5 km and 568 m of climbing, six hairpins.
4. **What it does: features.** Alternating image and text rows (Yogolf), each with one 4K render or crop:
   - *A world that looks real:* real elevation data, scanned materials, film-style light, soft shadows.
   - *The light is yours:* the sun stands where your clock says, and moves as you ride.
   - *Your trainer feels the road:* gradient sent to the trainer, up to what the trainer allows; shift your real gears.
   - *Choose your road:* stay on the loop or turn for the volcano at the junction.
   - *A display you can read from the saddle:* the ride display, shown large.
   - *Every ride counts:* .FIT export with a map for Garmin Connect and Strava, plus the share picture.
5. **Routes.** Two large cards, Coastal loop and Volcano climb, each with a muted video loop that plays when in view, a real elevation profile drawn as SVG from the route data, and its numbers.
6. **Why we built it.** A short editorial section on a light background with a large pull quote: the founder's story from section 1, in first person plural ("we") and unsigned **(call; see open questions)**. Three short points: real not cartoon, a world not a video, fairly priced.
7. **The comparison (the pros).** One honest table: "Rendered in real time", "Ride anywhere on the map, choose your road", "Photorealistic", "Price a month", across "Cartoon-style worlds", "Filmed video routes" and "Rivid". Named prices appear in one line only: Zwift €19.99 a month (Plus €29.99), Rouvy about €19.99 a month, Rivid €9.99. Prices are checked again on the day of the build and dated in a footnote ("prices as listed on … 2026").
8. **Pricing.** Three cards: Monthly €9.99, Yearly €89 (marked "two months free"), and **Founding rider €69 a year**, highlighted: for the first 500 people who join early access, kept for as long as their subscription stays active (Loran's choice). Each lists what is included today. Below: "Join early access to lock the founding price", with the email form. No payment is taken.
9. **Roadmap.** A horizontal timeline (vertical on phones) with three columns and no dates: **Now** (free rides on the island, coastal loop and volcano climb, sun follows your clock, .FIT and Strava export), **Next** (workouts from blocks, Garmin workout import), **Later** (third person, riding together, races, iOS and Android, exploring VR). Platform line: macOS and Windows first.
10. **FAQ.** Native `<details>` elements, written as direct answers for people and AI engines: What is Rivid? Is it a video? Which trainers work? Do I need a power meter? (No: the trainer's power is enough.) Which computers? When does it launch? What does early access cost? What is the founding price? Can I upload to Strava?
11. **Closing band.** A full-width render of the crater rim with one line and the email form again.
12. **Footer.** Logo, anchor links, privacy link, "© 2026 Rivid".

### 6.5 Email sign-up

- Buttondown (call): free up to 100 subscribers, double opt-in for GDPR, a plain HTML form post that works without JavaScript.
- `EmailForm` posts to Buttondown's embed-subscribe endpoint. The Buttondown username comes from a build-time variable (`PUBLIC_BUTTONDOWN_USERNAME`). With JavaScript, the form submits with `fetch` and shows success and error states in place; without it, the visitor lands on Buttondown's confirmation page.
- States designed in full: idle, invalid email (inline message, focus returned), sending, success ("Check your inbox to confirm"), already subscribed, network failure (try again, nothing lost).
- A tag on each sign-up records which form it came from (`hero`, `pricing`, `closing`), so Loran can see what works without analytics.
- A one-line privacy note under each form, linking to `/privacy`: the email is used only to tell you about Rivid's launch and founding price, stored with Buttondown, and you can unsubscribe in one click.
- If the username is not set, the build still works and the form shows a clear developer-only warning in dev.

### 6.6 Motion

Subtle and purposeful (Loran: "subtle motion, not static"): the hero video, the ticking numbers in the hero card, sections easing in on scroll with CSS scroll-driven animations (with no-JS and unsupported-browser fallbacks that simply show the content), a glass nav that condenses, and button feedback. Everything is off under `prefers-reduced-motion`, and videos then show their poster.

## 7. Pictures and video

The page is only as good as its pictures. All product images come from the game itself, rendered at high resolution; nothing is upscaled.

- **Prerequisite:** this worktree has no world or assets yet. Run `pnpm assets:fetch` and `pnpm world:build` first (about 120 MB and 90 seconds).
- **Stills:** a new `client/scripts/marketing.mjs` (or new viewpoints in `screenshot.mjs`) renders a named shot list at 3840×2160 with `quality=sharp`, without the HUD, at chosen times of day, and with the HUD where the shot needs it. Shot list (refined during the build): coastal road at golden hour (hero), the junction, a hairpin from above, out to sea, the crater rim in the morning, sunset on the coast, the ride display on the climb.
- **Masters** are saved as quality-92 JPEG (about 2 to 4 MB each) in `site/src/assets/renders/` and committed, so the site builds without the game. Astro's `<Picture>` generates AVIF and WebP at widths 640 to 3840 with correct `sizes`, so phones download a phone-sized file.
- **Video loops:** `footage.mjs` records the hero and the two route loops at 2560×1440 (hero) and 1920×1080 (routes), 8 to 12 seconds, seamless, encoded as AV1 WebM and H.264 MP4, with a 1280-wide version for phones via `<source media>`. Muted, `playsinline`, no controls, poster from the matching still, loaded only after the page has loaded (hero) or when scrolled near (routes).
- **The existing `client/public/brand/hero.jpg`** (5504×3072) is used where it fits.
- **Gemini (optional):** at most one generated lifestyle image (a rider on a trainer at home, the screen showing Rivid) if a section needs it. It goes on the page only if it is indistinguishable from a photograph and Loran approves it; otherwise the page goes without it. The screen content is composited from a real render, not generated.
- **Share image:** a 1200×630 Open Graph image composed from the hero render, the logo and the headline, generated at build time.
- Every image has meaningful `alt` text; decorative ones have `alt=""`.

## 8. SEO, GEO and performance

**SEO:** one `h1`, a logical heading order, `lang="en"`, a title and meta description from `content/site.ts`, a canonical URL, Open Graph and Twitter cards, the sitemap, `robots.txt`, favicons and a web manifest. JSON-LD in `Base.astro`: `Organization`, `WebSite`, `SoftwareApplication` (category `GameApplication`, operating systems, `offers` with the three prices in EUR) and `FAQPage` built from `content/faq.ts`, so the FAQ markup and the visible FAQ cannot disagree.

**GEO:** the definition sentence near the top; facts as numbers in plain text, not only in images; FAQ answers that make sense quoted alone; `public/llms.txt` with a short factual summary and links; `robots.txt` that allows the AI crawlers (GPTBot, ClaudeBot, PerplexityBot, Google-Extended). The roadmap is worded so an engine can't mistake planned features for current ones.

**Performance budget (mobile, Lighthouse in slow-4G emulation):** Performance, Accessibility, Best Practices and SEO all at least 95. LCP under 2.0 s, CLS under 0.05, INP under 200 ms. JavaScript under 15 kB gzipped in total. One subset variable font file, preloaded. The hero poster is the LCP element, with `fetchpriority="high"` and no lazy loading; everything else lazy-loads.

**Accessibility:** WCAG 2.2 AA. Contrast checked on every text-over-image (with a scrim where needed), visible focus, a skip link, a labelled form with announced status (`aria-live`), keyboard-reachable menu, and reduced motion respected.

## 9. Checks and done

The page is done when:

- `pnpm site:check` passes: `astro check`, the px-unit check and the build.
- A Playwright test passes at 360, 390, 768, 1024, 1440 and 2560 wide: no horizontal scroll, no console errors, every image loads, the email form shows its success and error states (Buttondown mocked).
- Lighthouse meets the budget in section 8 on the built site.
- Screenshots at phone, tablet, laptop and wide desktop sizes are shown to Loran, together with a short screen recording of scrolling the page.
- An `impeccable` finish review has run and its material findings are fixed.
- `README.md` documents `site:dev`, `site:build`, the Buttondown variable and how to re-render the pictures.

## 10. Left to the builder

- Exact copy, headlines and section order within the argument above.
- The exact type scale and spacing values, the shot list and camera positions, and video lengths.
- Component APIs and file names within the structure in section 6.1.
- Icons (inline SVG; no icon font).

## 11. Calls made after the builder check

- **Form states (call).** Buttondown's embed endpoint does not allow cross-origin reads, so a static page cannot tell "already subscribed" from success. The form treats any completed request as success ("Check your inbox to confirm"; Buttondown handles duplicates), and only a network failure as an error. No server function in this step.
- **Domain (call).** The absolute URL lives in `content/site.ts` (default placeholder `https://rivid.app`, overridable with `SITE_URL`). Canonical, sitemap, Open Graph and JSON-LD all read it. Nothing is indexed until hosting is set up, so the placeholder is harmless.
- **Platforms (call).** The page says only what is decided: at launch a desktop app for macOS and Windows, with system requirements published before launch. It does not describe the current dev setup (bridge plus Chrome) and states no minimum hardware. JSON-LD `operatingSystem`: "macOS, Windows".
- **Prices (call).** Shown including VAT, as EU consumer pages require ("incl. VAT" in small print). "Locked for life" is worded as "for as long as your subscription stays active".
- **Name.** Confirmed by Loran: Rivid. The trademark check comes later.

## 12. Loran's answers

- **Early access means beta invites.** People on the list are invited to test builds before launch, in batches, and get the founding price. Buttons say "Join early access"; the FAQ explains that invites go out in batches, with no date promised.
- **Founding offer:** €69 a year, first 500 riders, for as long as the subscription stays active. The page can say "limited to the first 500 riders" but shows no live counter (Buttondown's count isn't readable from a static page).
- **Why section:** unsigned, first person plural.
- **Privacy page:** the data controller is Loran's Belgian sole proprietorship (eenmanszaak), contact info@loranmaes.be. Belgian law requires a business website to show the enterprise number (KBO) and address; the privacy page and footer get clearly marked placeholders for both, which Loran fills in before the page goes live.
