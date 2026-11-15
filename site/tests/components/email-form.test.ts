import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, expect, test } from "vitest";
import EmailForm from "../../src/components/ui/EmailForm.astro";

let container: AstroContainer;
beforeAll(async () => {
  container = await AstroContainer.create();
});

test("without a username the form stays usable but posts nowhere", async () => {
  const html = await container.renderToString(EmailForm, { props: { tag: "hero", username: "" } });
  // The attribute, not Tailwind's `disabled:` variant in a class name.
  expect(html).not.toMatch(/<(input|button)[^>]*\sdisabled(?=[\s>=])/);
  expect(html).toContain('data-state="unavailable"');
  expect(html).not.toContain("undefined");
  expect(html).not.toMatch(/action="/);
});

test("posts to Buttondown with the tag", async () => {
  const html = await container.renderToString(EmailForm, { props: { tag: "pricing", username: "rivid" } });
  expect(html).toContain('action="https://buttondown.com/api/emails/embed-subscribe/rivid"');
  expect(html).toMatch(/<input[^>]+name="tag"[^>]+value="pricing"|<input[^>]+value="pricing"[^>]+name="tag"/);
  expect(html).toMatch(/<label[^>]+for="email-pricing"/);
  expect(html).toMatch(/<input[^>]+id="email-pricing"/);
  expect(html).toContain('aria-live="polite"');
  expect(html).toContain('href="/privacy"');
});
