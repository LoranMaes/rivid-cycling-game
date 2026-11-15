import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, expect, test } from "vitest";
import Button from "../../src/components/ui/Button.astro";
import Heading from "../../src/components/ui/Heading.astro";
import LoopVideo from "../../src/components/ui/LoopVideo.astro";
import Picture from "../../src/components/ui/Picture.astro";
import ElevationProfile from "../../src/components/ui/ElevationProfile.astro";
import still from "../fixtures/still.jpg";

let container: AstroContainer;
beforeAll(async () => {
  container = await AstroContainer.create();
});

test("a button with an href is a link", async () => {
  const html = await container.renderToString(Button, { props: { href: "#pricing" }, slots: { default: "Go" } });
  expect(html).toMatch(/<a[^>]+href="#pricing"/);
  expect(html).not.toContain("<button");
});

test("a button without an href is a button", async () => {
  const html = await container.renderToString(Button, { slots: { default: "Go" } });
  expect(html).toMatch(/<button[^>]+type="button"/);
});

test("headings render their level and a size token", async () => {
  const html = await container.renderToString(Heading, { props: { level: 2, size: "xl" }, slots: { default: "Hi" } });
  expect(html).toMatch(/<h2[^>]+class="[^"]*text-step-5/);
});

test("a priority picture loads eagerly with high priority", async () => {
  const html = await container.renderToString(Picture, { props: { src: still, alt: "A road", sizes: "100vw", priority: true } });
  expect(html).toContain('fetchpriority="high"');
  expect(html).toContain('loading="eager"');
  expect(html).toMatch(/type="image\/avif"/);
});

test("a loop video starts with no sources loaded and a poster in place", async () => {
  const html = await container.renderToString(LoopVideo, {
    props: { sources: [{ src: "/media/loop.webm", type: "video/webm" }], poster: still, alt: "A road", when: "visible", class: "relative aspect-video" },
  });
  expect(html).toMatch(/<video[^>]*\bmuted\b/);
  expect(html).toMatch(/<video[^>]*\bplaysinline\b/);
  expect(html).toMatch(/<video[^>]*preload="none"/);
  expect(html).not.toMatch(/<source[^>]*\ssrc=/);
  expect(html).toContain('data-src="/media/loop.webm"');
  expect(html).toContain("<picture");
});

test("an elevation profile is an image with a label", async () => {
  const html = await container.renderToString(ElevationProfile, {
    props: { points: [[0, 0], [1000, 50]], label: "1.0 km, 50 m of climbing" },
  });
  expect(html).toMatch(/<svg[^>]+role="img"/);
  expect(html).toContain('aria-label="1.0 km, 50 m of climbing"');
});
