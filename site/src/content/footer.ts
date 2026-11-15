import { site } from "./site";

export const footer = {
  line: "The photorealistic indoor cycling game.",
  copyright: `© 2026 ${site.name}`,
  legal: `${site.legal.owner} · Enterprise number ${site.legal.kbo} · ${site.legal.address}`,
  contact: site.contactEmail,
  privacy: { label: "Privacy", href: "/privacy" },
} as const;
