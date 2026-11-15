// Keeps the early-access forms on the page: validates, sends once, and reports each state.

import { form as copy } from "../content/form";
import type { FormTag } from "../content/types";
import { createSubmitter, isValidEmail, subscribe, type FormState } from "../lib/subscribe";

const submit = createSubmitter(subscribe);

function show(form: HTMLFormElement, state: FormState, message = ""): void {
  form.dataset.state = state;
  form.querySelector<HTMLElement>("[data-status]")!.textContent = message;
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  button.toggleAttribute("aria-busy", state === "sending");
  button.querySelector<HTMLElement>("[data-label]")!.textContent = state === "sending" ? copy.sending : copy.submit;
  form.querySelector<HTMLInputElement>('input[type="email"]')!.setAttribute("aria-invalid", String(state === "invalid"));
}

export function mountEmailForms(): void {
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-email-form]")) {
    if (form.dataset.mounted) continue;
    form.dataset.mounted = "true";
    const email = form.querySelector<HTMLInputElement>('input[type="email"]')!;

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!isValidEmail(email.value)) {
        show(form, "invalid", copy.messages.invalid);
        email.focus();
        return;
      }
      if (!form.dataset.emailForm) {
        // No Buttondown account connected yet: answer honestly, send nothing.
        show(form, "unavailable", copy.messages.unavailable);
        return;
      }
      show(form, "sending");
      const tag = new FormData(form).get("tag") as FormTag;
      const result = await submit({ email: email.value, tag, username: form.dataset.emailForm! });
      if (result === "busy") return;
      if (result === "success") {
        show(form, "success", copy.messages.success);
        // The focused button is hidden now; keep keyboard users on the message rather than the page top.
        form.querySelector<HTMLElement>("[data-status]")!.focus();
      } else {
        show(form, "error", copy.messages.error);
        email.focus();
      }
    });

    // Typing again after a problem clears the message.
    email.addEventListener("input", () => {
      if (form.dataset.state === "invalid" || form.dataset.state === "error") show(form, "idle");
    });
  }
}
