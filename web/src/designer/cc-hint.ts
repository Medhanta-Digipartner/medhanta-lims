// The approval's change control box (QL-5, 3 Dec 2026): what it says under the number, in plain words. Nothing is
// flagged while the box is empty; a number typed that QMS does not list for this version is flagged once it is typed.
export type CcLink = 'ok' | 'down' | 'absent' | null;
export function ccHint(typed: string, changes: readonly { number: string }[], link: CcLink): string {
  const base = 'The QA-approved change control under which this version is introduced.';
  const t = typed.trim();
  if (link === 'ok') {
    if (!changes.length) return `${base} QMS lists no QA-approved change control for this item yet: type its number.`;
    if (!t || changes.some((c) => c.number === t)) return `${base} Pick it from the QMS list.`;
    return `${base} ${t} is not among the QA-approved change controls QMS lists for this version.`;
  }
  if (link === null) return base;
  return `${base} QMS ${link === 'down' ? 'does not answer now' : 'is not linked'}: the number is typed, and another person makes the version effective.`;
}
