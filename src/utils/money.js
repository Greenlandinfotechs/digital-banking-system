/**
 * Money helpers. Inside the bank, money is ALWAYS an integer number of kobo.
 * Naira (with decimals) only exists at the edges: API input/output and NIBSS calls.
 */

/** "1500.5" or 1500.5 -> 150050 kobo. Rounds to the nearest kobo. */
function toKobo(naira) {
  const value = Number(naira);
  if (!Number.isFinite(value)) throw new Error(`Invalid naira amount: ${naira}`);
  return Math.round(value * 100);
}

/** 150050 kobo -> "1500.50" (string, always 2 decimals) */
function toNaira(kobo) {
  return (Number(kobo) / 100).toFixed(2);
}

module.exports = { toKobo, toNaira };