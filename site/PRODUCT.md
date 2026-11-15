# Product

<!-- impeccable:product-schema 1 -->

Source: the approved design `docs/superpowers/specs/2026-11-15-landing-page-design.md` and Loran's interview answers of 2026-11-15. Nothing here is inferred beyond that.

## Platform

web

## Stack

Astro (static output) with Tailwind CSS v4, chosen by Loran. Colour tokens are shared with the game in `brand/tokens.css`.

## Users

Indoor cyclists and triathletes who ride a smart trainer at home, mostly in the evening or in the off-season, and who know Zwift, Rouvy or similar apps. They are deciding whether Rivid is worth leaving their email for, and later paying for.

## Product Purpose

Rivid is an indoor cycling game: you ride a photorealistic, real-time rendered volcanic island on your smart trainer, and the road's gradient is sent to the trainer. This site sells it before launch: success is a visitor joining the early-access list.

## Positioning

The only indoor ride that is both photorealistic and a world you ride through: real-looking like the video apps, free like the cartoon worlds, at about half the big names' price (€9.99/month).

## Operating Context

Visitors arrive from search, AI answers, cycling forums and shared links, on phones and laptops. The product itself runs on a computer in front of a trainer. Today it is a single-player free ride on one island with two roads (coastal loop 9.3 km; volcano climb 8.5 km, 568 m), .FIT export with a map, and a ride display readable from the saddle.

## Capabilities and Constraints

- Early access = invites to test builds in batches before launch, plus the founding price (€69/year, first 500 riders, kept while subscribed). No launch date may be stated.
- Prices incl. VAT: €9.99/month, €89/year.
- Multiplayer, races, workouts, Garmin import, phones and VR are roadmap only. Never claim a named trainer works; say "Bluetooth smart trainers (FTMS)".
- Launch platforms: desktop app for macOS and Windows. No hardware minimums stated.
- Contact info@loranmaes.be; KBO number and address are placeholders until Loran fills them in.

## Brand Commitments

- Name: Rivid. Voice: plain, confident, specific; no hype words; competitors only in one factual price comparison.
- The game's identity is binding: Archivo (wide cut for display and numbers), sea-at-dusk navy, ash-white, sulphur yellow as the one loud colour, cinder red for heart rate. Loran may change the palette later, in `brand/tokens.css`.
- References Loran chose: a full-bleed photo hero in a rounded frame, a glass pill navigation, a product card floating over the hero (his Nolo showcase), and lighter editorial sections lower on the page.
- "Why we built it" is unsigned, first person plural.

## Evidence on Hand

- Renders and loops from the game itself (`site/src/assets/renders/`, `site/public/media/`), the game's ride display, the share picture, and the real route data (`site/src/content/routes.generated.json`).
- No testimonials, users, press, reviews or sign-up counts exist. Never invent them.

## Product Principles

1. Show the game, never stock imagery: every product picture is rendered by Rivid.
2. Claim only what works today; everything else is visibly roadmap.
3. Facts over adjectives: numbers from the real routes.
4. Premium through craft and restraint, not effects.

## Accessibility & Inclusion

WCAG 2.2 AA; reduced motion and Save-Data respected; type scales with the reader's font size (no fixed px in layout or type).
