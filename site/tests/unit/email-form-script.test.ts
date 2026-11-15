// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { mountEmailForms } from "../../src/scripts/email-form";

afterEach(() => vi.unstubAllGlobals());

function form(username: string) {
  document.body.innerHTML = `
    <form data-email-form="${username}" data-state="${username ? "idle" : "unavailable"}">
      <input type="hidden" name="tag" value="hero" />
      <input type="email" name="email" />
      <button type="submit"><span data-label>Join early access</span></button>
      <p data-status></p>
    </form>`;
  return document.querySelector("form")!;
}

test("without an account, a valid address gets the 'opens soon' answer and nothing is sent", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const el = form("");
  mountEmailForms();
  el.querySelector<HTMLInputElement>('input[type="email"]')!.value = "rider@example.com";
  el.dispatchEvent(new Event("submit", { cancelable: true }));
  await Promise.resolve();
  expect(el.querySelector("[data-status]")!.textContent).toContain("Sign-up opens soon");
  expect(fetch).not.toHaveBeenCalled();
});

test("without an account, a bad address still gets the validation message", () => {
  const el = form("");
  mountEmailForms();
  el.querySelector<HTMLInputElement>('input[type="email"]')!.value = "nope";
  el.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(el.querySelector("[data-status]")!.textContent).toMatch(/doesn't look right/);
});
