// Shapes shared by the content modules, the components and the structured data.

export type PlanId = "monthly" | "yearly" | "founding";

export interface Plan {
  id: PlanId;
  name: string;
  /** Price in euros, VAT included. */
  priceEur: number;
  period: "month" | "year";
  /** A short marker on the card, e.g. "Two months free". */
  badge?: string;
  blurb: string;
  includes: string[];
  highlighted: boolean;
}

export interface Faq {
  question: string;
  /** Plain text: it is shown on the page and quoted in the structured data. */
  answer: string;
}

export type FormTag = "hero" | "pricing" | "closing";
