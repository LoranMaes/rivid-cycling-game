// Numbers as the page writes them.

const euro = (digits: number) => new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: digits });

export function formatEur(amount: number): string {
  return euro(Number.isInteger(amount) ? 0 : 2).format(amount);
}

export function formatKm(metres: number): string {
  return `${(metres / 1000).toFixed(1)} km`;
}

export function formatM(metres: number): string {
  return `${Math.round(metres)} m`;
}

export function formatPct(percent: number): string {
  return `${Number(percent.toFixed(1))}%`;
}
