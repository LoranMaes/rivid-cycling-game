import { foundingCap } from "./offer";
import type { Plan } from "./types";

export { foundingCap };

export const pricing = {
  title: "Half the price of the big names",
  lede: "One subscription. The whole island. Every update.",
  vatNote: "Prices in euros, VAT included. No payment before launch.",
  cta: "Join early access to claim the founding price",
} as const;

export const plans: Plan[] = [
  {
    id: "monthly",
    name: "Monthly",
    priceEur: 9.99,
    period: "month",
    blurb: "Cancel any month.",
    includes: ["The whole island, both roads", "Every update", "Strava and Garmin files"],
    highlighted: false,
  },
  {
    id: "yearly",
    name: "Yearly",
    priceEur: 89,
    period: "year",
    badge: "Save €30",
    blurb: "Twelve months for the price of nine.",
    includes: ["Everything in Monthly", "One payment a year"],
    highlighted: false,
  },
  {
    id: "founding",
    name: "Founding rider",
    priceEur: 69,
    period: "year",
    badge: `First ${foundingCap} riders`,
    blurb: `The first ${foundingCap} on the list keep €69 a year for as long as their subscription stays active.`,
    includes: ["Everything in Yearly", "Test builds before launch", "A vote on what comes next"],
    highlighted: true,
  },
];
