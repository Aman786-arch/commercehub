// Explicit display-only INR approval. No FX and no inventory authorization.
// Changes require a new approval version and deployment review.
export const portfolioPrices: Record<string, readonly [number, number | null]> = {
  "CH-INR-V1-AUDIO-01-DEFAULT": [299900, 399900],
  "CH-INR-V1-HOME-01-DEFAULT": [1899900, null],
  "CH-INR-V1-TRAVEL-01-DEFAULT": [249900, null],
  "CH-INR-V1-STYLE-01-DEFAULT": [349900, 449900],
  "CH-INR-V1-HOME-02-DEFAULT": [4299900, null],
  "CH-INR-V1-STYLE-02-DEFAULT": [499900, null],
  "CH-INR-V1-AUDIO-02-DEFAULT": [399900, null],
  "CH-INR-V1-HOME-03-DEFAULT": [179900, null],
};
export function approvedPortfolioPrice(variant: { sku: string; currency: string; priceMinor: number; compareAtPriceMinor: number | null }) {
  const approved = Object.hasOwn(portfolioPrices, variant.sku) ? portfolioPrices[variant.sku] : undefined;
  return variant.currency === "INR" && !!approved && approved[0] === variant.priceMinor && approved[1] === variant.compareAtPriceMinor;
}
