// Structured data (schema.org JSON-LD) built from the same content the page shows, so the two
// can't disagree.

import { foundingCap } from "../content/offer";
import type { Faq, Plan } from "../content/types";
import type { Site } from "../content/site";

type Node = Record<string, unknown>;

const id = (s: Site, name: string) => `${s.url}#${name}`;

export function organizationLd(s: Site): Node {
  return {
    "@type": "Organization",
    "@id": id(s, "organization"),
    name: s.name,
    url: s.url,
    logo: new URL("/favicon.svg", s.url).href,
    email: s.contactEmail,
  };
}

export function websiteLd(s: Site): Node {
  return { "@type": "WebSite", "@id": id(s, "website"), name: s.name, url: s.url, description: s.description, inLanguage: "en", publisher: { "@id": id(s, "organization") } };
}

export function softwareApplicationLd(s: Site, plans: Plan[]): Node {
  return {
    "@type": "SoftwareApplication",
    "@id": id(s, "app"),
    name: s.name,
    description: s.definition,
    url: s.url,
    applicationCategory: "GameApplication",
    applicationSubCategory: "Indoor cycling",
    operatingSystem: s.platforms.join(", "),
    publisher: { "@id": id(s, "organization") },
    offers: plans.map((plan) => ({
      "@type": "Offer",
      name: plan.name,
      price: plan.priceEur.toFixed(2),
      priceCurrency: "EUR",
      availability: "https://schema.org/PreOrder",
      url: `${s.url}#pricing`,
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: plan.priceEur.toFixed(2),
        priceCurrency: "EUR",
        valueAddedTaxIncluded: true,
        referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitCode: plan.period === "month" ? "MON" : "ANN" },
      },
      ...(plan.id === "founding" && {
        eligibleQuantity: { "@type": "QuantitativeValue", value: foundingCap },
        description: plan.blurb,
      }),
    })),
  };
}

export function faqPageLd(faqs: Faq[]): Node {
  return {
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({ "@type": "Question", name: faq.question, acceptedAnswer: { "@type": "Answer", text: faq.answer } })),
  };
}

/** One JSON-LD document holding every node, safe to put inside a <script> tag. */
export function jsonLd(...nodes: Node[]): string {
  return JSON.stringify({ "@context": "https://schema.org", "@graph": nodes }).replace(/</g, "\\u003c");
}
