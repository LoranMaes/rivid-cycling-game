---
version: 1
slug: "src-pages-index-astro"
primary_target: "src/pages/index.astro"
related_targets: []
---

Scope: the Rivid landing page (`/`), visitor mode Persuade. Audience: indoor cyclists deciding whether to join early access. Action: email sign-up (hero, pricing, closing). Proof: real renders, live ride display, real route data. Constraints: the approved spec and PRODUCT.md.

## Direction contract

THESIS: The page is a ride on the island. The rendered world is the ground of the hero and the big image rows, and the game's ride-display grammar (wide Archivo numerals, dark rounded slabs, gradient-coloured profiles, the sulphur rider dot) is the interface language. Refuses the category default: athlete stock photo, phone mockup, app-store badges, a split hero over a row of icon cards.

OWN-WORLD: Sea-at-dusk navy ground; ash-white type; sulphur only for the action and the rider; cinder only for heart rate; one ash-paper section for the story. Archivo width 125, weight 800 for display and numbers, normal width for prose. Panels are the HUD's slabs: deep navy at 82%, 1px ash line, generous radius, tabular figures. Profiles drawn as the HUD's grade-coloured bars (sulphur → amber → cinder). No eyebrows, no icon-card grids, no gradient text.

PRICING NOTE: the heading "Half the price of the big names" names no one and rests on Loran's approval of the argument line "Priced like it should be. About half of Zwift" (2026-11-15); competitors are named only in the comparison table.

STORY: See a road that looks real with live numbers over it → learn it is drawn live, not filmed → see each capability proven by a render → read why it exists → see it costs half → leave an email.

FIRST VIEWPORT: Rounded frame inset by a fluid margin, filled edge to edge by the coastal-road loop in the evening (amended 2026-11-15 after the finish review: the game holds the island at its last light, so its evening sky is a pale gradient at any hour, and the headline must keep 3:1 over the brightest pixels behind it, tested in tests/e2e/page.spec.ts; the scrim that guarantees that cools the sky. The golden light lives on the road and on the sun at the right, behind the ride display, where no text sits. On phones the dark band starts at 30% because the headline begins there.) Glass pill nav across the top (logo left, anchors centre, "Join early access" right). Bottom-left: headline "Ride a world that looks real." at step-7 wide 800, ash-white over a bottom scrim; one-sentence lede; the email form as one pill (input + sulphur button); two quiet chips. Bottom-right: the live ride-display slab (watts in sulphur, gradient, grade-coloured climb profile with the rider dot), ticking. On phones the slab sits just below the frame instead (amended 2026-11-15 after the finish review: inside the frame it made the phone hero about 1,600 px tall, so the portrait render had to be enlarged about 1.7× at 3× density; outside it the frame stays about one screen tall and the picture stays sharp).

SIGNATURE: the ride display lives on the page. The hero slab ticks, and each route's grade-coloured profile carries a rider dot that travels as the route card scrolls through view (CSS scroll-driven, static fallback). Motion: one ease-out-soft grammar, content visible by default.

FORM: pinned by Loran's brief, fused with the game's own HUD. His words: "Check out the screenshots in the style I'd like to go" (a full-bleed photo hero in a rounded frame, a glass pill nav, a product card floating over the hero) and "Look at my other projects ... These are pages I really like" (Nolo: framed hero with a floating card). He approved the section structure in docs/superpowers/specs/2026-11-15-landing-page-design.md and chose continuous execution, so concept-seed was not run; no seed key.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
