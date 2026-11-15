import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, expect, test } from "vitest";
import EmailForm from "../../src/components/ui/EmailForm.astro";

let container: AstroContainer;
beforeAll(async () => {
  container = await AstroContainer.create();
});

test("renders unavailable without a username", async () => {
  const html = await container.renderToString(EmailForm, { props: { tag: "hero", username: "" } });
  expect(html).toMatch(/<input[^>]+type="email"[^>]*disabled/);
  expect(html).toContain("Sign-up opens soon.");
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
