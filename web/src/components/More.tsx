// A long list shown a page at a time (QL-10): "Show 25 more" under it; the page starts again when the search changes.
import { useEffect, useState } from 'react';
import { PAGE, firstOf } from './paging.js';

export function usePaged<T>(rows: readonly T[], reset: unknown): { rows: T[]; more: JSX.Element | null } {
  const [n, setN] = useState(PAGE);
  useEffect(() => setN(PAGE), [reset]);
  const page = firstOf(rows, n);
  return {
    rows: page.rows,
    more: page.left > 0 ? (
      <div className="more-row">
        <button type="button" onClick={() => setN(n + PAGE)}>Show {Math.min(PAGE, page.left)} more</button>
        <span className="muted small">{page.rows.length} of {rows.length} shown</span>
      </div>
    ) : null,
  };
}
