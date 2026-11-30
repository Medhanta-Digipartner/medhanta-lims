import { useEffect, useState } from 'react';
import { plainError } from '../api-floor.js';
import { supplierBatchOf, type SupplierBatch } from './api-samples.js';

/**
 * A material lot's supplier's batch in the Register (by hand) and New study dialogs: pulled when MMS, or an earlier
 * sample or study of the lot, gives it (shown, not typed); typed from the supplier's label only when none does.
 * onChange gets the typed value ('' while pulled or empty): the server takes the pulled one itself.
 */
export function SupplierBatchField({ lot, value, onChange }: { lot: string; value: string; onChange: (typed: string) => void }) {
  const [known, setKnown] = useState<SupplierBatch | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    const l = lot.trim();
    setKnown(undefined);
    setError('');
    if (!l) return;
    let live = true;
    const t = setTimeout(() => supplierBatchOf(l).then((r) => { if (live) { setKnown(r.supplierBatch); if (r.supplierBatch) onChange(''); } }, (e) => live && setError(plainError(e))), 300);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lot]);
  if (!lot.trim() || known === undefined) return error ? <p className="error">{error}</p> : null;
  if (known) return <p aria-label="Supplier's batch">Supplier's batch <b>{known.batch}</b> <span className="muted small">(from {known.from})</span></p>;
  return (
    <label>Supplier's batch (from the supplier's label: MMS and earlier records of this lot do not give it)
      <input aria-label="Supplier's batch" value={value} maxLength={60} onChange={(e) => onChange(e.target.value)} placeholder="optional" /></label>
  );
}

/** The supplier's batch line of a sample or study: as recorded, or as known now with where from. */
export const supplierBatchWords = (b: NonNullable<SupplierBatch>) => (b.from ? `${b.batch} (from ${b.from})` : b.batch);
