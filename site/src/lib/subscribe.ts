// Early-access sign-up through Buttondown's embed form. Buttondown doesn't allow cross-origin
// reads, so a static page only learns whether the request went out: any completed request counts
// as success (Buttondown handles duplicates and sends the confirmation email), and only a network
// failure is an error.

import type { FormTag } from "../content/types";

export type FormState = "idle" | "invalid" | "sending" | "success" | "error" | "unavailable";
export type SubscribeResult = "success" | "error";

export interface SubscribeInput {
  email: string;
  tag: FormTag;
  username: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(value: string): boolean {
  return EMAIL.test(value.trim());
}

export function subscribeUrl(username: string): string {
  return `https://buttondown.com/api/emails/embed-subscribe/${encodeURIComponent(username)}`;
}

export async function subscribe(input: SubscribeInput, fetchImpl: typeof fetch = fetch): Promise<SubscribeResult> {
  const body = new FormData();
  body.set("email", input.email.trim());
  body.set("tag", input.tag);
  try {
    await fetchImpl(subscribeUrl(input.username), { method: "POST", mode: "no-cors", body });
    return "success";
  } catch {
    return "error";
  }
}

/** Wraps `send` so a second submit while one is in flight is refused instead of sent. */
export function createSubmitter(send: (input: SubscribeInput) => Promise<SubscribeResult>) {
  let busy = false;
  return async (input: SubscribeInput): Promise<SubscribeResult | "busy"> => {
    if (busy) return "busy";
    busy = true;
    try {
      return await send(input);
    } finally {
      busy = false;
    }
  };
}
