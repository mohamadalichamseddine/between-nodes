/**
 * Turns a 32-byte hex word, such as a transfer's data, into a plain decimal string.
 * Large values never come out in exponent notation, such as 1e+21.
 */
export function formatAmount(word: string): string {
  const value = Number(BigInt(word));
  return value.toLocaleString('fullwide', { useGrouping: false });
}
