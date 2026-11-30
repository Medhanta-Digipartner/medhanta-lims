// Register a sample (LIMS-05): the lot's or batch's facts as pulled (read-only) and the specification found for it; or,
// while the link is absent or down, the number typed and the item picked from master data (a second person checks it):
// an MMS lot is of a material; a TrueBatch batch of a product, or of a material for a TrueBatch API batch (its API).
// Then the quantity, the containers sampled and the purpose.
import { useEffect, useState, type FormEvent } from 'react';
import { plainError } from '../api-floor.js';
import { loadMasterData, type MasterData } from '../api-designer.js';
import { Picker } from '../designer/ui.js';
import { PROVIDER_NAME } from '../../../shared/engine/links.js';
import { REGISTER_PURPOSES, type SamplePurpose } from '../../../shared/engine/sample.js';
import { plainSource, plantText } from '../../../shared/plant-time.js';
import { SAMPLING_DETAILS, STARTING_MATERIALS, inProcessSpecRefusal, sampledProblem } from '../../../shared/master/spec.js';
import { l19SamplingPlan } from '../../../shared/templates/index.js';
import { SupplierBatchField } from './SupplierBatch.js';
import { PURPOSE_LABEL, registerSample, specsFor, type From, type SampleRequest, type SpecChoice } from './api-samples.js';

// Whether a specification may be picked for a sample of this purpose, the first that may (the default), and why none.
const usable = (x: SpecChoice, purpose: SamplePurpose) => !inProcessSpecRefusal(x, purpose, []);
const firstFor = (specs: SpecChoice[], purpose: SamplePurpose) => specs.find((x) => usable(x, purpose))?.id ?? null;
const noneFor = (specs: SpecChoice[], purpose: SamplePurpose) => inProcessSpecRefusal(specs[0]!, purpose, []) ?? '';

export function RegisterDialog({ from, onDone, onCancel, purpose: initial = 'release' }: { from: SampleRequest | { hand: From }; onDone: (id: number) => void; onCancel: () => void; purpose?: SamplePurpose }) {
  const hand = 'hand' in from ? from.hand : null;
  const source: From = hand ?? (from as SampleRequest).source;
  const what = source === 'mms' ? 'lot' : 'batch';
  const [lotNo, setLotNo] = useState(hand ? '' : (from as SampleRequest).lotNo);
  const [md, setMd] = useState<MasterData | null>(null);
  const [item, setItem] = useState<{ of: 'material' | 'product'; id: string; code: string; name: string } | null>(null);
  const [specs, setSpecs] = useState<SpecChoice[] | null>(hand ? null : (from as SampleRequest).specs);
  const [specId, setSpecId] = useState<number | null>(hand ? null : firstFor((from as SampleRequest).specs, initial));
  const [quantity, setQuantity] = useState('');
  const [supplierBatch, setSupplierBatch] = useState('');
  const [containers, setContainers] = useState('');
  // LIMS-05: the specification's sampling plan: containers received → containers to sample; the numbers sampled.
  const [received, setReceived] = useState('');
  const [sampled, setSampled] = useState('');
  // Only the purposes the server registers (an in-process or EM sample is made elsewhere).
  const [purpose, setPurpose] = useState<SamplePurpose>(REGISTER_PURPOSES.includes(initial) ? initial : 'release');
  const [error, setError] = useState('');
  const [sampledErr, setSampledErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (hand) loadMasterData().then(setMd, (e) => setError(plainError(e))); }, [hand]);
  useEffect(() => {
    if (!hand || !item) return;
    setSpecs(null);
    specsFor(item.of, item.id).then((s) => { setSpecs(s); setSpecId(firstFor(s, purpose)); }, (e) => setError(plainError(e)));
  }, [hand, item, source]);

  // An in-process specification is for in-process samples only (picked from a TrueBatch lab request): not offered
  // for a release, retest or stability sample.
  const offered = specs?.filter((x) => usable(x, purpose)) ?? null;
  const spec = offered?.find((x) => x.id === specId);
  const every = !!spec?.identity && STARTING_MATERIALS.includes(spec.type);
  const planned = purpose === 'release' && !!spec && (!!spec.sampling || every);
  const N = Number(received);
  const plan = planned && Number.isInteger(N) && N >= 1 ? l19SamplingPlan({ mode: every ? 'every container' : spec!.sampling!.plan, containers: String(N), test: 'each container' }) : null;
  const numbers = sampled.split(/[\s,;]+/).filter(Boolean).map(Number);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSampledErr('');
    if (!lotNo.trim()) return setError(`Give the ${what} number.`);
    if (hand && !item) return setError(`Pick the ${source === 'mms' ? 'material' : 'product, or the API (a material) of a TrueBatch API batch'}.`);
    if (!spec) return setError(specs?.length ? noneFor(specs, purpose) : 'There is no effective specification to test it against.');
    if (!/^\d+(\.\d+)?\s*\S/.test(quantity.trim())) return setError('Give the quantity with its unit, e.g. 120 g.');
    const n = containers.trim() ? Number(containers) : undefined;
    if (n !== undefined && (!Number.isInteger(n) || n < 1)) return setError('Containers sampled: a whole number, 1 or more.');
    if (planned && !plan?.ok) return setError('Containers received: a whole number, 1 or more.');
    if (planned && plan?.ok) { const why = sampledProblem(numbers, Number(plan.value.toString()), N); if (why) return setSampledErr(why); }
    setBusy(true);
    try {
      const r = await registerSample({ source, ...(source === 'mms' ? { lotNumber: lotNo.trim() } : { batchNumber: lotNo.trim() }),
        ...(hand ? { byHand: true, itemOf: item!.of, itemId: item!.id } : {}), specVersionId: spec.id, quantity: quantity.trim(), ...(hand && source === 'mms' && supplierBatch.trim() ? { supplierBatch: supplierBatch.trim() } : {}), ...(planned ? { received: N, sampled: numbers } : n ? { containers: n } : {}), purpose });
      onDone(r.id);
    } catch (err) { setError(plainError(err)); setBusy(false); }
  };

  // A TrueBatch batch typed by hand: a product, or a material (the API of a TrueBatch API batch); an MMS lot: a material.
  const pick = (of: 'material' | 'product', list: MasterData['materials'] | MasterData['products'], note?: string) =>
    list.filter((i) => i.active).map((i) => ({ id: `${of}:${i.itemId}`, code: i.code, name: i.name, ...(note ? { note } : {}) }));
  const items = !md ? [] : source === 'mms' ? pick('material', md.materials) : [...pick('product', md.products, 'product'), ...pick('material', md.materials, 'material (API batch)')];
  const picked = (i: { id: string; code: string; name: string }) => {
    const [of, ...id] = i.id.split(':');
    setItem({ of: of as 'material' | 'product', id: id.join(':'), code: i.code, name: i.name });
  };
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Register a sample">
      <form className="card dialog wide" onSubmit={submit}>
        <h2>Register a sample{hand ? ' by hand' : ''}</h2>
        {hand ? (<>
          <p className="notice">{PROVIDER_NAME[source]} is not reachable now. Type the {what} number from its label and pick what it is; the sample is marked
            “typed by hand” and a second person checks it before it is received.</p>
          <label>{what === 'lot' ? 'Lot number' : 'Batch number'}<input aria-label={what === 'lot' ? 'Lot number' : 'Batch number'} maxLength={60} value={lotNo} onChange={(e) => setLotNo(e.target.value)} /></label>
          {source === 'mms' && <SupplierBatchField lot={lotNo} value={supplierBatch} onChange={setSupplierBatch} />}
          {item ? (
            <p><b>{item.code}</b> {item.name} <button type="button" className="link dark" onClick={() => { setItem(null); setSpecs(null); setSpecId(null); }}>Change</button></p>
          ) : md && <Picker label={source === 'mms' ? 'Material' : 'Product or API'} items={items} onPick={picked} />}
        </>) : (
          <dl className="details">
            <dt>{what === 'lot' ? 'Lot' : 'Batch'}</dt><dd><b>{lotNo}</b></dd>
            <dt>What</dt><dd><b>{(from as SampleRequest).code}</b> {(from as SampleRequest).name ?? ''}</dd>
            <dt>From {PROVIDER_NAME[source]}</dt><dd>{plantText(plainSource((from as SampleRequest).shown))}</dd>
          </dl>
        )}
        {specs && offered && (specs.length === 0 ? <p className="error">No effective specification for this item: a sample is tested against the effective version only.</p>
          : offered.length === 0 ? <p className="error">{noneFor(specs, purpose)}</p> : (
          <label>Specification
            <select aria-label="Specification" value={spec?.id ?? ''} onChange={(e) => setSpecId(Number(e.target.value))} disabled={offered.length === 1}>
              {offered.map((s) => <option key={s.id} value={s.id}>{s.number}, version {s.versionNo} ({s.type}{s.market ? `, ${s.market}` : ''})</option>)}
            </select>
          </label>
        ))}
        <div className="form-grid">
          <label>Quantity taken<input aria-label="Quantity" maxLength={60} value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="e.g. 120 g" /></label>
          {planned ? <label>Containers received<input aria-label="Containers received" inputMode="numeric" value={received} onChange={(e) => {
            setReceived(e.target.value);
            const k = Number(e.target.value);
            if (every && Number.isInteger(k) && k >= 1 && k <= 500) setSampled(Array.from({ length: k }, (_, i) => i + 1).join(', '));
          }} /></label>
            : <label>Containers sampled<input aria-label="Containers sampled" inputMode="numeric" value={containers} onChange={(e) => setContainers(e.target.value)} placeholder="optional" /></label>}
          <label>Purpose<select aria-label="Purpose" value={purpose} onChange={(e) => { const p = e.target.value as SamplePurpose; setPurpose(p); if (specs && !specs.some((x) => x.id === specId && usable(x, p))) setSpecId(firstFor(specs, p)); }}>
            {REGISTER_PURPOSES.map((p) => <option key={p} value={p}>{PURPOSE_LABEL[p]}</option>)}</select></label>
        </div>
        {planned && (
          <div className="summary-box" aria-label="Sampling plan">
            <p><b>Sampling plan</b> ({spec!.number}): {plan?.ok ? plan.shown.replace(/; each tested: .*$/, '') : every ? 'every container (identity of each container)' : spec!.sampling!.plan === 'square root' ? '1 + √N containers' : 'every container'}</p>
            {SAMPLING_DETAILS.map(([k, label]) => spec!.sampling?.[k] ? <p key={k} className="small">{label}: {spec!.sampling[k]}</p> : null)}
            <label>Container numbers sampled<input aria-label="Container numbers sampled" value={sampled} onChange={(e) => setSampled(e.target.value)} placeholder="e.g. 1, 4, 9" /></label>
            {plan?.ok && <p className="muted small">Give {plan.value.toString()} container numbers, each from 1 to {N}, none twice.</p>}
            {sampledErr && <p className="error" role="alert">{sampledErr}</p>}
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancel</button>
          <button className="primary" type="submit" disabled={busy}>Register</button>
        </div>
      </form>
    </div>
  );
}
