// Everything the early-access form says, in every state.

export const form = {
  label: "Email address",
  placeholder: "you@example.com",
  submit: "Join early access",
  sending: "Joining…",
  privacy: "Only launch news and your founding price. Unsubscribe in one click.",
  privacyLink: "Privacy",
  messages: {
    invalid: "That email address doesn't look right. Check it and try again.",
    success: "Check your inbox and confirm your address. You're on the list.",
    error: "That didn't go through. Check your connection and try again.",
    unavailable: "Sign-up opens soon.",
  },
} as const;
