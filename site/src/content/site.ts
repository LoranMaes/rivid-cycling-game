// Who and what the site is about: the facts every page, the metadata and the structured data share.

export const site = {
  name: "Rivid",
  /** The canonical address, from SITE_URL at build time. */
  url: new URL("/", import.meta.env.SITE).href,
  title: "Rivid · The photorealistic indoor cycling game",
  description:
    "Ride a photorealistic island, rendered in real time, on your smart trainer. The road's gradient goes to your trainer. From €9.99 a month. Join early access.",
  /** One sentence that defines Rivid, written to be quoted on its own. */
  definition:
    "Rivid is an indoor cycling game in which you ride a photorealistic, real-time rendered volcanic island on your smart trainer, and the gradient of the road under your wheels is sent to the trainer.",
  contactEmail: "info@loranmaes.be",
  legal: {
    owner: "Loran Maes, sole proprietorship (eenmanszaak), Belgium",
    kbo: "[KBO-NUMBER]",
    address: "[BUSINESS-ADDRESS]",
  },
  /** Buttondown account that holds the early-access list; empty until it is set. */
  buttondownUsername: (import.meta.env.PUBLIC_BUTTONDOWN_USERNAME as string | undefined) ?? "",
  platforms: ["macOS", "Windows"],
  themeColor: "#0e1f2b",
} as const;

export type Site = typeof site;
