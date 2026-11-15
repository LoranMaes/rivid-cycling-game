import { foundingCap } from "./offer";
import type { Plan } from "./types";

export { foundingCap };

export const pricing = {
  eyebrow: "Pricing",
  title: "Half the price of the big names",
  lede: "One subscription, the whole island, every update. Prices include VAT.",
  vatNote: "Prices in euros, VAT included. No payment before launch.",
  cta: "Join early access to claim the founding price",
} as const;

export const plans: Plan[] = [
  {
    id: "monthly",
    name: "Monthly",
    priceEur: 9.99,
    period: "month",
    blurb: "Ride as often as you like and cancel any month.",
    includes: ["The whole island and both roads", "Every update while you subscribe", "Ride files for Strava and Garmin Connect"],
    highlighted: false,
  },
  {
    id: "yearly",
    name: "Yearly",
    priceEur: 89,
    period: "year",
    badge: "Save €30",
    blurb: "Twelve months of riding for the price of nine.",
    includes: ["Everything in Monthly", "One payment a year"],
    highlighted: false,
  },
  {
    id: "founding",
    name: "Founding rider",
    priceEur: 69,
    period: "year",
    badge: `First ${foundingCap} riders`,
    blurb: `For the first ${foundingCap} people on the early-access list. You keep €69 a year for as long as your subscription stays active.`,
    includes: ["Everything in Yearly", "Invites to test builds before launch", "A vote on what we build next"],
    highlighted: true,
  },
];
