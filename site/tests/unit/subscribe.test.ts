import { expect, test, vi } from "vitest";
import { createSubmitter, isValidEmail, subscribe, subscribeUrl } from "../../src/lib/subscribe";

const input = { email: "r@x.io", tag: "hero", username: "rivid" } as const;

test("rejects bad addresses", () => {
  for (const bad of ["", "a", "a@", "@b.c", "a b@c.d", "a@b"]) expect(isValidEmail(bad), bad).toBe(false);
  expect(isValidEmail("rider@example.com")).toBe(true);
  expect(isValidEmail("  rider@example.com ")).toBe(true);
});

test("the form posts to the Buttondown account", () => {
  expect(subscribeUrl("rivid")).toBe("https://buttondown.com/api/emails/embed-subscribe/rivid");
});

test("an opaque response counts as success", async () => {
  const fetchImpl = vi.fn().mockResolvedValue({ type: "opaque", ok: false, status: 0 } as Response);
  expect(await subscribe(input, fetchImpl)).toBe("success");
  const [url, init] = fetchImpl.mock.calls[0]!;
  expect(url).toBe("https://buttondown.com/api/emails/embed-subscribe/rivid");
  expect(init.mode).toBe("no-cors");
  expect((init.body as FormData).get("email")).toBe("r@x.io");
  expect((init.body as FormData).get("tag")).toBe("hero");
});

test("a network failure is an error", async () => {
  expect(await subscribe(input, vi.fn().mockRejectedValue(new TypeError("offline")))).toBe("error");
});

test("submits once while sending", async () => {
  let release!: () => void;
  const send = vi.fn(() => new Promise<"success">((resolve) => (release = () => resolve("success"))));
  const submit = createSubmitter(send);
  const first = submit(input);
  expect(await submit(input)).toBe("busy");
  release();
  expect(await first).toBe("success");
  expect(send).toHaveBeenCalledTimes(1);
});

test("a finished submission frees the form for the next one", async () => {
  const send = vi.fn().mockResolvedValue("error");
  const submit = createSubmitter(send);
  expect(await submit(input)).toBe("error");
  expect(await submit(input)).toBe("error");
  expect(send).toHaveBeenCalledTimes(2);
});
