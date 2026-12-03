// QL-9, QL-10 (3 Dec 2026): one search for every list of a page, and long lists shown a page at a time (a phone page
// was over 100,000 px tall). Plain helpers, used by the Samples and Specifications screens.
export const PAGE = 25;
/** The words of a search box, lower case. */
export const searchWords = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);
/** Whether every word is found in the row's texts (no words: every row). */
export function matches(words: readonly string[], ...parts: unknown[]): boolean {
  if (!words.length) return true;
  const text = parts.flat().filter((x) => x !== null && x !== undefined && x !== false).join(' ').toLowerCase();
  return words.every((w) => text.includes(w));
}
/** The first `n` rows, and how many are left out. */
export const firstOf = <T,>(rows: readonly T[], n: number): { rows: T[]; left: number } => ({ rows: rows.slice(0, n), left: Math.max(0, rows.length - n) });
