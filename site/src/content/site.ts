// Who and what the site is about: the facts every page, the metadata and the structured data share.

export const site = {
  name: "Rivid",
  /** The canonical address, from SITE_URL at build time. */
  url: new URL("/", import.meta.env.SITE).href,
  title: "Rivid · The photorealistic indoor cycling game",
  description:
    "Rivid is the indoor cycling game that looks like the real thing. Ride photorealistic worlds on your smart trainer and feel every climb. From €9.99 a month. Join early access.",
  /** One sentence that defines Rivid, written to be quoted on its own. */
  definition:
    "Rivid is an indoor cycling game in which you ride photorealistic worlds on your smart trainer, and your trainer feels every climb of the road; the first world is a volcanic island with a coast road and a climb.",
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
