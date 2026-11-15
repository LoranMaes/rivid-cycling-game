---
name: Rivid
description: A ride on a photorealistic volcanic island, sold in the game's own ride-display language.
colors:
  surface: "#0e1f2b"
  surface-raised: "#162c3a"
  control: "#24333d"
  ink: "#f2ecdf"
  ink-muted: "color-mix(in oklab, #f2ecdf 70%, transparent)"
  line: "color-mix(in oklab, #f2ecdf 14%, transparent)"
  glass: "color-mix(in oklab, #0e1f2b 42%, transparent)"
  paper: "#f2ecdf"
  paper-raised: "#e8e0cf"
  paper-ink: "#0e1f2b"
  paper-ink-muted: "color-mix(in oklab, #0e1f2b 68%, transparent)"
  paper-line: "color-mix(in oklab, #0e1f2b 14%, transparent)"
  accent: "#e8c547"
  accent-hover: "#f3d463"
  accent-ink: "#0e1f2b"
  alert: "#e0664a"
  ok: "#86bdb4"
  grade-down: "#86bdb4"
  grade-flat: "#d9d2c3"
  grade-2: "#e8c547"
  grade-4: "#e59a3c"
  grade-6: "#d9692f"
  grade-8: "#c2402f"
typography:
  display:
    fontFamily: "Archivo Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(2.75rem, 1.5rem + 5.2vw, 6rem)"
    fontWeight: 800
    lineHeight: 0.92
    letterSpacing: "-0.035em"
    fontVariation: "\"wdth\" 125"
  headline:
    fontFamily: "Archivo Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(2.5rem, 1.85rem + 3.2vw, 4.5rem)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.035em"
    fontVariation: "\"wdth\" 125"
  headline-section:
    fontFamily: "Archivo Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(2rem, 1.6rem + 2vw, 3.25rem)"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: "-0.035em"
    fontVariation: "\"wdth\" 125"
  title:
    fontFamily: "Archivo Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(1.625rem, 1.4rem + 1.1vw, 2.375rem)"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.015em"
  numeral:
    fontFamily: "Archivo Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(2.5rem, 1.7rem + 3.6vw, 5rem)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.04em"
    fontFeature: "\"tnum\" 1"
    fontVariation: "\"wdth\" 125"
  lede:
    fontFamily: "Archivo Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(1.125rem, 1.06rem + 0.33vw, 1.375rem)"
    fontWeight: 400
    lineHeight: 1.45
  body:
    fontFamily: "Archivo Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(1rem, 0.96rem + 0.2vw, 1.125rem)"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Archivo Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(0.8125rem, 0.78rem + 0.15vw, 0.875rem)"
    fontWeight: 500
    lineHeight: 1.45
rounded:
  frame: "clamp(1.25rem, 0.8rem + 1.6vw, 2.25rem)"
  card: "clamp(1rem, 0.85rem + 0.6vw, 1.5rem)"
  pill: "9999px"
spacing:
  section: "clamp(4.5rem, 3rem + 7vw, 10rem)"
  gutter: "clamp(1rem, 0.5rem + 2.5vw, 3rem)"
  frame: "clamp(0.5rem, 0.25rem + 1vw, 1.25rem)"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0.65em 1.25em"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
    textColor: "{colors.accent-ink}"
  button-primary-lg:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    padding: "0.85em 1.6em"
  button-glass:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0.65em 1.25em"
  email-form:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    padding: "0.375rem"
  panel-dark:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
  panel-light:
    backgroundColor: "{colors.paper-raised}"
    textColor: "{colors.paper-ink}"
    rounded: "{rounded.card}"
  pill-glass:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0.45em 1em 0.45em 0.9em"
  nav-link:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0.5rem 1rem"
---

# Design System: Rivid

## Overview

**Creative North Star: "The Ride Display at Last Light"**

The page is a ride on the island. The game's rendered world is the ground (the hero frame, the feature rows, the route loops, the closing frame) and the game's ride display is the interface language laid over it: wide Archivo numerals, dark rounded slabs with a hairline edge, profiles drawn as grade-coloured bars, and a sulphur rider dot. Nothing is illustrated and nothing is stock; every picture is a render from the game.

The ground is sea-at-dusk navy, the type is ash-white, and one colour is loud. Sulphur marks the action (every primary button, the email submit), the rider, live power, and the founding offer; everything else stays navy, ash, and hairline. One section turns to ash paper for the story and inverts the palette there. Density is generous: sections breathe on a fluid rhythm, reading measures are capped, and big type does the structuring instead of rules and boxes.

All sizes are fluid: clamp() between a 22.5rem phone and a 90rem laptop, in rem and vw, so type and space follow both the screen and the reader's font size. Colours are raw in exactly one file, `brand/tokens.css` (shared with the game); `src/styles/global.css` gives them roles and switches Tailwind's own palette off, so components can only speak in roles.

**Key Characteristics:**
- Rounded frames inset from the viewport, filled edge to edge by renders, text over a navy scrim.
- Glass pill navigation and dark slabs floating over the world.
- Archivo at width 125, weight 800 for display and every number; normal width for prose.
- Sulphur as the one loud colour; steepness as colour (sea green, flat ash, sulphur, amber, orange, cinder).
- Pills for every control; generous fluid radii for every container.
- One ease-out-soft motion grammar; content visible by default.

## Colors

A dusk palette: deep blue-navy ground, warm ash-white type, one sulphur yellow, and a steepness ramp borrowed from the ride display.

### Primary
- **Sulphur** (accent): the one loud colour. Primary buttons, the email submit, the rider dot and its halo, live watts on the ride display, the "now" stage on the roadmap, the Rivid column in the comparison (at 10% as a wash), the founding plan's price and hairline, focus outlines and text selection. Hover lifts to **Sulphur Light** (accent-hover). Text on sulphur is always navy (accent-ink).

### Secondary
- **Cinder Red** (alert): heart rate in the game, problems on the page (form validation and errors). Never decorative.
- **Sea Green** (ok): connected and descending. Shares its value with grade-down.

### Tertiary
- **Grade Ramp** (grade-down, grade-flat, grade-2, grade-4, grade-6, grade-8): steepness as colour, exactly as on the ride display. Used only to fill elevation-profile bars and to colour the live gradient reading. Sea green below zero, flat ash, then sulphur through amber and orange to cinder.

### Neutral
- **Sea at Dusk** (surface): every dark section and the page body.
- **Raised Dusk** (surface-raised): dark panels, the hero frame behind its video, the menu sheet, the dark email shell.
- **Basalt** (control): inactive markers on dark (future roadmap stages).
- **Ash White** (ink): all text on dark. **Ash Muted** (ink-muted, 70%) for supporting copy and units. **Hairline** (line, 14%) for every border, divider and table rule on dark.
- **Glass** (glass, navy at 42%): the see-through base over imagery; in practice glass surfaces use navy at 30-85% with a blur.
- **Ash Paper** (paper / paper-raised): the light story section and its panels. Its text is navy (paper-ink, paper-ink-muted at 68%, paper-line at 14%).

### Named Rules
**The One Loud Colour Rule.** Sulphur is the only saturated colour outside the grade ramp. It marks the action, the rider, live power and the founding offer, and nothing else. If a second thing on screen wants to shout, it does not get sulphur.

**The Steepness Is Colour Rule.** The grade ramp encodes gradient and nothing else. Never use grade-4, grade-6 or grade-8 as decoration, category colour or emphasis.

**The One Source Rule.** Raw colour values live only in `brand/tokens.css`. Components use role tokens (bg-surface, text-ink, bg-accent); a new role is added in `global.css` as a mapping to a brand variable, never as a new hex.

## Typography

**Display Font:** Archivo Variable at width 125 (with system-ui, -apple-system, Segoe UI, sans-serif)
**Body Font:** Archivo Variable at normal width (same fallbacks)

**Character:** One family on two axes. The wide, heavy cut is the game's voice for headlines and numbers, compact and road-sign confident; the normal-width cut carries prose quietly. The self-hosted subset carries weights 400-800 and widths 100-125.

### Hierarchy
- **Display** (800, wide, step-7, 0.92): the hero headline only, capped near 13ch.
- **Headline** (800, wide, step-5, 1): the closing call.
- **Section Headline** (800, wide, step-4, 1.05): every section heading and the paper section's quote, capped at 14-18ch.
- **Title** (600, normal width, step-3, 1.15): feature titles. Route names use step-3 in the wide 800 cut; plan names and roadmap stages use step-1 or step-2 in the wide 800 cut.
- **Numeral** (800, wide, tabular figures, -0.03 to -0.04em): every reading and price. Stat sizes step-2 / step-4 / step-6; units sit beside the number at step--1, semibold, 70% opacity.
- **Lede** (400, step-1, 1.45): section ledes and feature bodies, 34-40rem measure.
- **Body** (400, step-0, 1.55): running text; paragraphs use `text-wrap: pretty`, headings `balance`.
- **Label** (500-600, step--1, 1.45): buttons, nav links, chips, units, notes. Sentence case, no added tracking.

### Named Rules
**The Wide Means Number Or Headline Rule.** Width 125 at weight 800 is for headlines (step-4 and up, plus wide titles) and for numerals. Prose, ledes and labels never go wide.

**The Tabular Rule.** Every live or comparable number (watts, grade, speed, prices, route stats) uses tabular figures so it can tick without jitter.

## Layout

The page rhythm is three fluid tokens. **section** (vertical padding of every section), **gutter** (side padding inside every container), and **frame** (the inset of full-bleed frames from the viewport edge and the nav's offset). Containers are centred at 68rem (reading, the comparison) or 90rem (image rows); the nav caps at 84rem.

Image-and-text rows sit on a 12-column grid from lg (64rem): a 7-column render beside a 5-column text block, alternating sides down the features section. Routes pair two route cards; plans, roadmap stages and the paper section's three points run in threes. Below lg everything stacks in reading order; the hero ride display drops out of the frame to sit just under it on phones, and the nav's anchors move into a right-hand sheet. The email form switches from a stacked rounded block to a single pill at a 26rem container width.

Full-bleed frames (hero, closing) hold their copy bottom-left over a navy scrim graded from transparent to about 85-95% navy, with a fluid inner padding; the hero frame is one screen tall minus twice the frame inset.

**The Unit Rule.** Sizes are rem, em, vw, svh or clamp() of those. px appears only in borders, outlines, shadows and filters.

## Elevation & Depth

Mostly flat, layered by tone and glass. Dark panels are raised by colour (surface-raised on surface) and a hairline, not by shadow. Depth over imagery comes from glass: navy at 30-85% with a large backdrop blur. Shadows exist only on floating things, and one ring treatment marks the rider.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 24px 60px -20px rgb(0 0 0 / 0.55)`): the glass panel floating over the hero (the ride display).
- **Nav Settle** (`box-shadow: 0 12px 40px -12px rgb(0 0 0 / 0.5)`): the nav once it condenses past the hero.
- **Rider Halo** (`box-shadow: 0 0 0 5px` sulphur at 22-30%): a soft sulphur ring around the rider dot, the live chip dot and the roadmap's "now" marker.
- **Accent Hairline** (`box-shadow: 0 0 0 1px` accent): doubles the founding plan's sulphur border.

### Named Rules
**The Glass Over World Rule.** Glass is only for things that float over a render (nav, hero form, hero ride display, chips over imagery). On solid navy, use the dark slab.

## Shapes

Two container radii and the pill. **frame** (the larger, fluid) rounds the full-bleed hero and closing frames; **card** (fluid, about 1-1.5rem) rounds every panel, image figure, route card and the comparison table. Every control (buttons, nav, email form, chips, badges, icon buttons) is a full pill. Icons are 24-unit line drawings with one stroke weight, sized by the surrounding text; primary buttons can end in a navy circle holding a sulphur arrow. Pictures settle into the card radius as they scroll in.

## Components

### Buttons
Confident pills, sulphur when they matter.
- **Shape:** full pill.
- **Primary:** sulphur with navy text, semibold; md at label size (0.65em 1.25em), lg at body size (0.85em 1.6em). With a trailing icon, the end padding tightens to 0.35-0.4em around a 2.1em navy circle with a sulphur icon.
- **Hover / Focus:** background to accent-hover over 200ms ease-out-soft; the icon circle slides 0.12em right over 300ms; press scales to 0.98. Focus is the global 3px sulphur outline at a 3px offset.
- **Glass:** ash text over ash at 10% with a 20% ash hairline and a blur; hover strengthens both.
- **Quiet:** inherits colour, underlined at 40%; the underline turns sulphur on hover.

### Chips
- **Glass pill** (label size, medium): ash hairline at 15%, navy at 35%, blur; optional sulphur dot with its halo. **Accent** and **muted** variants exist. Hero promises sit as a plain row of line icons in sulphur beside muted label text.
- **Plan badge:** a small pill; outlined in sulphur on the founding plan, ash at 10% elsewhere.

### Cards / Containers (Panel)
The ride display's slab.
- **Corner Style:** card radius.
- **Dark:** surface-raised with a hairline. Route cards (render on top, padded body below), plan cards, the ride display on phones.
- **Glass:** navy at 80%, ash hairline at 12%, Float shadow, large blur. The hero ride display.
- **Light:** paper-raised with paper-line, for the paper section.
- **Founding plan:** solid surface with a sulphur border doubled by the Accent Hairline; price and checks in sulphur.
- **Internal Padding:** fluid, roughly 1-2.5rem by component.

### Inputs / Fields (EmailForm)
- **Style:** one pill holding a mail icon, a transparent input and the sulphur submit with its arrow circle; 0.375rem inner padding. Below 26rem of width it stacks inside a 1.75rem-radius block. Tones: glass over renders, dark on navy, light (white at 60%) on paper.
- **Focus:** the shell's hairline strengthens (focus-within) to ash at 40-45%.
- **States:** status text sits under the pill at label size; invalid and error turn it cinder; success replaces the form with a sulphur block of navy text. A privacy line follows in muted label text.

### Navigation
- **Style:** a glass pill fixed at the frame inset: logo left, anchors centred (label size, ash at 80%, pill hover at ash 10%), the primary "Join early access" button right. Over the hero it is see-through (navy 30%); past it, it firms to navy 85% with a hairline and Nav Settle over 500ms.
- **Mobile:** anchors move into a full-height right sheet (surface-raised) with wide 800 step-3 links and a full-width large primary button at the bottom.

### Stat
A reading as the ride display shows it: the number wide, heavy and tabular, its unit small beside it at 70%, an optional label beneath. Three sizes (step-2, step-4, step-6).

### Elevation Profile (signature)
A route's real profile as the ride display draws it: one bar per stretch filled from the grade ramp at 92% opacity, the road's line in ink on top with a non-scaling 2px stroke, and a sulphur rider dot (navy 2px border, Rider Halo) that travels the road as the card scrolls through view. Without JavaScript the dot waits at the start.

### Ride Display (signature)
The hero's glass Panel set in the wide cut: watts in sulphur at step-6, the live gradient coloured by its grade band, cadence and speed on a hairline-divided row, a grade-coloured climb profile with the rider dot, and the route name with distance to the top. It ticks; its first frame is server-rendered.

### LoopVideo / Picture
Renders are the only imagery. Picture serves AVIF and WebP at every useful width, with an optional portrait source below a 3:4 aspect. LoopVideo layers a silent loop over its poster and attaches sources only when motion and data allow, fading in over 700ms.

### Motion
Each section owns one moment; the first screen moves with CSS alone, everything below with GSAP (ScrollTrigger, SplitText), loaded on the visitor's first scroll, touch or key press and never under reduced motion. Effects opt in by data attribute (`src/scripts/motion/`):

- Hero: the headline's words **rise** out of their masks (CSS, 70ms apart); the other parts rise after them; the world **drifts** behind (`data-parallax`).
- Statements **light up** word by word as they scroll past (`data-scrub-words`); closing headlines **rise** word by word (`data-reveal-words`).
- Numbers **count up** from zero on arrival (`data-count`); the real value is in the markup.
- Features are one **scene** on wide screens: a pinned 16:9 frame swaps picture or loop per caption with a bottom-up clip, a rider dot on the rail shows progress; on phones a swipe row of cards.
- Route profiles **draw** left to right with their bars rising and the rider riding the real road (`data-profile`).
- The roadmap is a **road** that draws itself, the rider travelling Now → Later and lighting each stop (`data-road`).
- Groups **rise in turn** (`data-stagger`); price bars **grow** (`data-bar`); the closing picture **zooms out** (`data-zoom`); FAQ answers open on an animated height.

Curves: expo.out for arrivals, linear for anything tied to scroll. Content is visible by default: without a script or with reduced motion, nothing waits to appear.

## Do's and Don'ts

### Do:
- **Do** change colours only in `brand/tokens.css`, and reach them through role tokens (surface, ink, accent, paper, grade-*).
- **Do** set headlines (step-4 and up) and every number in Archivo at width 125, weight 800, with tabular figures for numbers.
- **Do** use the fluid tokens (text-step-*, section, gutter, frame, radius frame and card) before any one-off clamp().
- **Do** keep every control a pill and every container on the card or frame radius.
- **Do** put renders from the game in rounded frames with a navy scrim under any text, and keep that text at 3:1 or better over the brightest pixels behind it.
- **Do** keep motion on ease-out-soft and keep content visible without it.

### Don't:
- **Don't** add a hex value in a component or a second loud colour; sulphur is the only one.
- **Don't** use the grade ramp for anything but steepness.
- **Don't** use px except in borders, outlines, shadows and filters.
- **Don't** use eyebrows or kickers above headings, icon-card grids, or gradient text.
- **Don't** use stock photography, phone mockups or app-store badges; every picture comes from the game.
- **Don't** set prose, ledes or labels in the wide cut.
