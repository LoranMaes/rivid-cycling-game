// The one place competitors appear: a factual comparison, prices as listed on `checkedOn`.

export type Cell = string | boolean;

export const compare = {
  title: "Everything the other apps make you choose between",
  lede: "Cartoon worlds let you ride freely. Video apps look real but play a recording. Rivid gives you both.",
  caption: "How Rivid compares with cartoon-style worlds and filmed video routes",
  priceLabel: "Price a month",
  columns: ["Cartoon-style worlds", "Filmed video routes", "Rivid"] as const,
  rows: [
    { label: "Looks like a real place", values: [false, true, true] },
    { label: "Drawn live, smooth at any speed", values: [true, false, true] },
    { label: "Choose your road as you ride", values: [true, false, true] },
    { label: "Light follows your time of day", values: [false, false, true] },
  ] satisfies { label: string; values: [Cell, Cell, Cell] }[],
  prices: [
    { name: "Zwift", perMonth: "€19.99", note: "Zwift Plus €29.99" },
    { name: "Rouvy", perMonth: "$19.99", note: "single plan" },
    { name: "Rivid", perMonth: "€9.99", note: "founding riders €69 a year" },
  ],
  checkedOn: "2026-11-15",
  pricesNote: "Monthly list prices on the providers' websites, checked 15 November 2026.",
} as const;
