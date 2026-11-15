// The one place competitors appear: three ways to ride indoors, and what each costs a month,
// as listed on `checkedOn`.

export interface Lane {
  id: "cartoon" | "video" | "rivid";
  name: string;
  /** One answer per quality, in the order of `qualities`. */
  answers: [boolean, boolean, boolean, boolean];
}

export const compare = {
  title: "The real look of video. The freedom of a game.",
  lede: "Until now you had to pick one.",
  qualities: ["Looks like a real place", "Drawn live, smooth at any speed", "Choose your road as you ride", "Light follows your clock"],
  lanes: [
    { id: "cartoon", name: "Cartoon-style worlds", answers: [false, true, true, false] },
    { id: "video", name: "Filmed video routes", answers: [true, false, false, false] },
    { id: "rivid", name: "Rivid", answers: [true, true, true, true] },
  ] satisfies Lane[],
  pricesTitle: "A month, in euros",
  prices: [
    { name: "Zwift", perMonthEur: 19.99, note: "Plus €29.99" },
    { name: "Rouvy", perMonthEur: 19.99, note: "single plan" },
    { name: "Rivid", perMonthEur: 9.99, note: "founding riders €69 a year" },
  ],
  checkedOn: "2026-11-15",
  pricesNote: "List prices on the providers' websites, checked 15 November 2026.",
} as const;
