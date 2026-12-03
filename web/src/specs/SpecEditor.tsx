// One specification version: its header and its tests (tab "Tests"), and the review and approval (tab "Review and
// approval"), with the specification check always beside it. A draft saves itself as it is edited (as the method
// designer); other states are read only. Each test picks an approved or effective method and its result from lists,
// a limit type from a fixed list, and gives the values the method asks the specification for.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, can, type Me } from '../api.js';
import { getProblems, getSpec, getVersion, listMasters, saveSpec, STATE_CHIP, STATE_LABEL, type MasterRow, type SpecVersion } from '../api-designer.js';
import { blocking, type Problem } from '../../../shared/master/checks.js';
import type { Limit, MasterDoc } from '../../../shared/master/schema.js';
import { LIMIT_TYPES, SAMPLING_DETAILS, resultsOf, specIssueText, specNames, specSchema, TEST_USES, type SpecDoc, type SpecTest } from '../../../shared/master/spec.js';
import { CheckPanel } from '../designer/CheckPanel.js';
import { Review } from '../designer/Review.js';
import { newKey, placeOf, unitsOf, unitLabel } from '../designer/model.js';
import { Decimal } from '../designer/ui.js';

type Tab = 'tests' | 'review';
type Save = { kind: 'saved' | 'saving' | 'pending' } | { kind: 'invalid' | 'error'; message: string };

export function SpecEditor({ me, versionId, onBack, onOpen }: { me: Me; versionId: number; onBack: () => void; onOpen: (id: number) => void }) {
  const [v, setV] = useState<SpecVersion | null>(null);
  const [doc, setDoc] = useState<SpecDoc | null>(null);
  const [tab, setTab] = useState<Tab>('tests');
  const [problems, setProblems] = useState<Problem[] | null>(null);
  const [methods, setMethods] = useState<MasterRow[]>([]);
  const [save, setSave] = useState<Save>({ kind: 'saved' });
  const [error, setError] = useState('');
  const timer = useRef<number>();
  const latest = useRef<SpecDoc | null>(null);
  const load = async () => {
    const x = await getSpec(versionId);
    setV(x); setDoc(x.doc); latest.current = x.doc;
    if (x.state !== 'draft') setTab('review');
    setProblems((await getProblems(versionId)).problems);
  };
  useEffect(() => {
    void load().catch((e: Error) => setError(e.message));
    // The methods a test may use: the latest approved or effective version of each.
    void listMasters().then((rows) => setMethods(rows.filter((r) => r.state === 'approved' || r.state === 'effective')
      .filter((r, _, all) => !all.some((o) => o.masterId === r.masterId && o.versionNo > r.versionNo && (o.state === 'approved' || o.state === 'effective')))));
  }, [versionId]);

  // In-process: the TrueBatch fields of the product (its masters' blocks and its lab requests), for each test's pick list.
  const [ipcFields, setIpcFields] = useState<{ name: string; label: string; unit: string | null }[] | null>(null);
  const ipcProduct = doc?.header.type === 'In-process' ? doc.header.code : null;
  useEffect(() => {
    if (!ipcProduct) return;
    void api<{ link: string; fields: { name: string; label: string; unit: string | null }[] }>('GET', `/api/lab-requests/fields?product=${encodeURIComponent(ipcProduct)}`)
      .then((r) => setIpcFields(r.link === 'ok' ? r.fields : null), () => setIpcFields(null));
  }, [ipcProduct]);
  const editable = v?.state === 'draft' && can(me, 'master.author');
  const persist = async (d: SpecDoc) => {
    const p = specSchema.safeParse(d);
    // QL-4: what is missing, in plain words ("Test 2: name the test"); saved as soon as it is given.
    if (!p.success) return setSave({ kind: 'invalid', message: specIssueText(p.error.issues[0]!.path, d) });
    setSave({ kind: 'saving' });
    try {
      await saveSpec(versionId, p.data);
      setSave(latest.current === d ? { kind: 'saved' } : { kind: 'pending' });
      setProblems((await getProblems(versionId)).problems);
    } catch (e) { setSave({ kind: 'error', message: e instanceof ApiError ? e.message || e.code : String(e) }); }
  };
  const change = (next: SpecDoc) => {
    setDoc(next); latest.current = next;
    if (!editable) return;
    setSave({ kind: 'pending' });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void persist(next), 600);
  };
  const flush = async () => { if (timer.current && save.kind === 'pending' && latest.current) { window.clearTimeout(timer.current); await persist(latest.current); } };

  if (error) return <><button className="link dark" onClick={onBack}>← Specifications</button><p className="notice">{error}</p></>;
  if (!v || !doc) return <div className="skel skel-block tall" />;
  const h = doc.header;
  const blocked = problems === null || problems.some(blocking);
  const go = (path: string) => { if (placeOf(path).tab === 'header' || path.startsWith('tests')) setTab('tests'); };
  return (
    <div className="designer-page">
      <div className="d-top">
        <button className="link dark" onClick={async () => { await flush(); onBack(); }}>← Specifications</button>
        <div className="d-title">
          <h1>{h.number} · {h.code} {h.name}</h1>
          <span className="muted">Version {v.versionNo} · {h.type} · {h.pharmacopoeia}{h.edition ? ` ${h.edition}` : ''}{h.market ? ` · ${h.market}` : ''}</span>
          <span className={STATE_CHIP[v.state]}>{STATE_LABEL[v.state]}</span>
          {!editable && <span className="muted small">Read only{v.state === 'draft' ? '' : `: this version is ${STATE_LABEL[v.state].toLowerCase()}`}</span>}
        </div>
        <nav className="subtabs" aria-label="Specification">
          {([['tests', 'Tests'], ['review', 'Review and approval']] as const).map(([k, label]) => (
            <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={async () => { if (k === 'review') await flush(); setTab(k); }}>{label}</button>))}
          {editable && <span className={`save save-${save.kind}`} role="status">
            {save.kind === 'saved' ? 'All changes saved' : save.kind === 'saving' ? 'Saving…' : save.kind === 'pending' ? 'Changes not saved yet' : 'message' in save ? `${save.kind === 'invalid' ? 'Not saved yet' : 'Not saved'}: ${save.message}` : ''}</span>}
        </nav>
      </div>
      <div className="designer">
        <div className="d-main">
          {tab === 'tests' && (
            <fieldset className="plain" disabled={!editable}>
              <div className="card">
                <div className="form-grid">
                  <label>Specification number<input aria-label="Specification number" value={h.number} onChange={(e) => change({ ...doc, header: { ...h, number: e.target.value } })} /></label>
                  <label>Pharmacopoeia<input aria-label="Pharmacopoeia" value={h.pharmacopoeia} onChange={(e) => change({ ...doc, header: { ...h, pharmacopoeia: e.target.value } })} /></label>
                  <label>Edition<input aria-label="Edition" value={h.edition ?? ''} onChange={(e) => change({ ...doc, header: e.target.value ? { ...h, edition: e.target.value } : (({ edition: _, ...x }) => x)(h) })} /></label>
                  <label>Market<input aria-label="Market" value={h.market ?? ''} onChange={(e) => change({ ...doc, header: e.target.value ? { ...h, market: e.target.value } : (({ market: _, ...x }) => x)(h) })} /></label>
                  <label>Reserve quantity<input aria-label="Reserve quantity" placeholder="e.g. 60 tablets: twice the test quantity, except sterility and pyrogen" value={h.reserveQuantity ?? ''}
                    onChange={(e) => change({ ...doc, header: e.target.value ? { ...h, reserveQuantity: e.target.value } : (({ reserveQuantity: _, ...x }) => x)(h) })} /></label>
                  {/* LIMS-05: the sampling plan of a release sample (containers to sample by L19, and how). */}
                  <label>Sampling plan<select aria-label="Sampling plan" value={h.sampling?.plan ?? ''} onChange={(e) => change({ ...doc, header: e.target.value
                    ? { ...h, sampling: { ...h.sampling, plan: e.target.value as 'square root' } } : (({ sampling: _, ...x }) => x)(h) })}>
                    <option value="">none</option><option value="square root">1 + √N containers</option><option value="every container">every container</option></select></label>
                  {h.sampling && SAMPLING_DETAILS.map(([k, label]) => (
                    <label key={k}>{label}<input aria-label={`Sampling ${label}`} value={h.sampling?.[k] ?? ''} onChange={(e) => {
                      const { [k]: _, ...rest } = h.sampling!;
                      change({ ...doc, header: { ...h, sampling: e.target.value ? { ...rest, [k]: e.target.value } : rest } as typeof h });
                    }} /></label>))}
                  {/* LIMS-09: reduced testing on the supplier's certificate, with the periodic full test (the customer's interval). */}
                  <label>Reduced testing<select aria-label="Reduced testing" value={h.reducedTesting ? 'yes' : ''} onChange={(e) => change({ ...doc, header: e.target.value
                    ? { ...h, reducedTesting: { fullEvery: 5, months: 12 } } : (({ reducedTesting: _, ...x }) => x)(h) })}>
                    <option value="">no: every lot tested in full</option><option value="yes">on the supplier's certificate, for a QMS-approved supplier</option></select></label>
                  {h.reducedTesting && <>
                    <label>Full test every (lots)<input aria-label="Full test every (lots)" inputMode="numeric" value={h.reducedTesting.fullEvery}
                      onChange={(e) => change({ ...doc, header: { ...h, reducedTesting: { ...h.reducedTesting!, fullEvery: Number(e.target.value) || 0 } } })} /></label>
                    <label>And at least every (months)<input aria-label="Full test at least every (months)" inputMode="numeric" value={h.reducedTesting.months}
                      onChange={(e) => change({ ...doc, header: { ...h, reducedTesting: { ...h.reducedTesting!, months: Number(e.target.value) || 0 } } })} /></label>
                  </>}
                </div>
              </div>
              {doc.tests.map((t, i) => (
                <TestCard key={t.key} t={t} n={i} methods={methods} ipcFields={ipcProduct ? ipcFields ?? [] : null} problems={(problems ?? []).filter((p) => p.path.startsWith(`tests[${i}]`))}
                  onChange={(x) => change({ ...doc, tests: doc.tests.map((y, j) => (j === i ? x : y)) })}
                  onRemove={() => change({ ...doc, tests: doc.tests.filter((_, j) => j !== i) })} />
              ))}
              <button type="button" className="primary" onClick={() => change({ ...doc, tests: [...doc.tests, newTest(doc.tests.map((x) => x.key))] })} disabled={!methods.length}>Add a test</button>
              {!methods.length && <p className="muted small">A test needs an approved or effective method: approve one in Methods first.</p>}
              {ipcProduct && (() => {
                // An in-process spec may cover some fields only; a request that names a field with no test cannot be tested.
                const open = (ipcFields ?? []).filter((f) => !doc.tests.some((t) => t.ipcField === f.name));
                return open.length > 0 && (
                  <p className="notice small">TrueBatch asks {open.length === 1 ? 'this in-process field' : 'these in-process fields'}, with no test here yet: {open.map((f) => `${f.label} (${f.name})`).join(', ')}.
                    {' '}A batch request that names {open.length === 1 ? 'it' : 'one of them'} can be tested only once an effective version has a test for it.</p>
                );
              })()}
            </fieldset>
          )}
          {tab === 'review' && <Review me={me} version={v} doc={doc} blocked={blocked} onChanged={load} onOpen={onOpen} onGo={go} />}
        </div>
        <CheckPanel doc={doc} state={v.state} problems={problems} onGo={go} />
      </div>
    </div>
  );
}

const newTest = (taken: string[]): SpecTest => ({ key: newKey('test', taken), name: '', method: { masterId: 0, code: '', name: '' }, result: 'x/x/result', limitType: 'range', values: {}, use: 'release and stability' });

const methodDocs = new Map<number, Promise<MasterDoc>>();
/** The document of a method version (cached for the page). */
function useMethodDoc(row: MasterRow | undefined): MasterDoc | null {
  const [doc, setDoc] = useState<MasterDoc | null>(null);
  useEffect(() => {
    if (!row) return setDoc(null);
    let live = true;
    if (!methodDocs.has(row.id)) methodDocs.set(row.id, getVersion(row.id).then((x) => x.doc));
    void methodDocs.get(row.id)!.then((d) => live && setDoc(d));
    return () => { live = false; };
  }, [row?.id]);
  return doc;
}

function TestCard({ t, n, methods, ipcFields, problems, onChange, onRemove }: {
  t: SpecTest; n: number; methods: MasterRow[]; ipcFields: { name: string; label: string; unit: string | null }[] | null; problems: Problem[]; onChange: (t: SpecTest) => void; onRemove: () => void;
}) {
  const row = methods.find((m) => m.masterId === t.method.masterId);
  const mdoc = useMethodDoc(row);
  const results = useMemo(() => (mdoc ? resultsOf(mdoc) : []), [mdoc]);
  const asks = useMemo(() => (mdoc ? specNames(mdoc).filter((x) => x.name !== 'limit') : []), [mdoc]);
  const needsLimit = !['conforms', 'report only'].includes(t.limitType);
  const set = (x: Partial<SpecTest>) => onChange({ ...t, ...x });
  return (
    <div className="card spec-test">
      <div className="d-section-head"><h2>Test {n + 1}{t.name ? `: ${t.name}` : ''}</h2><button type="button" className="link" onClick={onRemove}>Remove</button></div>
      <div className="form-grid">
        <label>Test<input aria-label={`Test ${n + 1} name`} value={t.name} placeholder="e.g. Assay" onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Method
          <select aria-label={`Test ${n + 1} method`} value={t.method.masterId || ''} onChange={(e) => {
            const m = methods.find((x) => x.masterId === Number(e.target.value));
            set(m ? { method: { masterId: m.masterId, code: m.header.code, name: m.header.name }, result: 'x/x/result', values: {} } : { method: { masterId: 0, code: '', name: '' } });
          }}>
            <option value="">(choose a method)</option>
            {methods.map((m) => <option key={m.masterId} value={m.masterId}>{m.header.code} {m.header.name} (version {m.versionNo}, {STATE_LABEL[m.state].toLowerCase()})</option>)}
          </select>
        </label>
        <label>Result of the method
          <select aria-label={`Test ${n + 1} result`} value={t.result} onChange={(e) => set({ result: e.target.value })} disabled={!results.length}>
            <option value="x/x/result">(choose the result)</option>
            {results.map((r) => <option key={r.ref} value={r.ref}>{r.label}</option>)}
          </select>
        </label>
        <label>Applies
          <select aria-label={`Test ${n + 1} applies`} value={t.use} onChange={(e) => set({ use: e.target.value as SpecTest['use'] })}>
            {TEST_USES.map((u) => <option key={u} value={u}>{u === 'release and stability' ? 'at release and on stability' : u === 'release' ? 'at release only' : 'on stability only'}</option>)}
          </select>
        </label>
        {/* In-process: the TrueBatch field this test answers, picked from the product's lab requests (typed only when none is known). */}
        {ipcFields && (ipcFields.length ? (
          <label>TrueBatch field<select aria-label={`Test ${n + 1} TrueBatch field`} value={t.ipcField ?? ''} onChange={(e) => set({ ipcField: e.target.value || undefined })}>
            <option value="">(choose)</option>
            {[...ipcFields, ...(t.ipcField && !ipcFields.some((f) => f.name === t.ipcField) ? [{ name: t.ipcField, label: t.ipcField, unit: null }] : [])]
              .map((f) => <option key={f.name} value={f.name}>{f.label}{f.unit ? ` (${f.unit})` : ''} · {f.name}</option>)}</select></label>
        ) : (
          <label>TrueBatch field<input aria-label={`Test ${n + 1} TrueBatch field`} value={t.ipcField ?? ''} placeholder="no request of this product read yet: its field name"
            onChange={(e) => set({ ipcField: e.target.value.trim() || undefined })} /></label>
        ))}
        {/* LIMS-08: an identity test of a starting material is done on each container sampled. */}
        <label className="check"><input type="checkbox" aria-label={`Test ${n + 1} is an identity test`} checked={!!t.identity}
          onChange={(e) => set({ identity: e.target.checked || undefined })} /> Identity test (each container of a starting material)</label>
        <label>Limit type
          <select aria-label={`Test ${n + 1} limit type`} value={t.limitType} onChange={(e) => {
            const limitType = e.target.value as SpecTest['limitType'];
            const { limit: _l, shelfLifeLimit: _s, conforms: _c, ...rest } = t;
            if (limitType === 'conforms') delete rest.trendLimit;
            // The whole test, not merged into the old one: a conforms or report-only test keeps no limit.
            onChange({ ...rest, limitType, ...(['conforms', 'report only'].includes(limitType) ? {} : t.limit ? { limit: t.limit } : {}) } as SpecTest);
          }}>
            {LIMIT_TYPES.map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
      </div>
      {t.limitType === 'conforms' && <label>The result must show<input aria-label={`Test ${n + 1} conforms`} value={t.conforms ?? ''} placeholder="e.g. The IR spectrum matches the reference spectrum" onChange={(e) => set({ conforms: e.target.value })} /></label>}
      {needsLimit && <LimitInput label={t.limitType === 'release and shelf life' ? 'Release limit' : t.limitType === 'alert and action' ? 'Action limit' : 'Limit'} type={t.limitType} value={t.limit}
        alert={t.limitType === 'alert and action'} onChange={(limit) => onChange(limit ? { ...t, limit } : (({ limit: _, ...x }) => x as SpecTest)(t))} />}
      {t.limitType === 'release and shelf life' && <LimitInput label="Shelf-life limit" type="range" value={t.shelfLifeLimit}
        onChange={(shelfLifeLimit) => onChange(shelfLifeLimit ? { ...t, shelfLifeLimit } : (({ shelfLifeLimit: _, ...x }) => x as SpecTest)(t))} />}
      {t.limitType !== 'conforms' && <LimitInput label="Trend limit (optional)" type="range" value={t.trendLimit}
        onChange={(trendLimit) => onChange(trendLimit ? { ...t, trendLimit } : (({ trendLimit: _, ...x }) => x as SpecTest)(t))} />}
      {asks.length > 0 && (
        <div className="d-section">
          <h3>Values the method asks the specification for</h3>
          <div className="form-grid">
            {asks.map((a) => (
              <label key={a.name}>{a.name} <span className="muted small">({a.where})</span>
                <input aria-label={`Test ${n + 1} ${a.name}`} value={typeof t.values[a.name] === 'string' ? t.values[a.name] as string : ''} placeholder="e.g. 500 mg"
                  onChange={(e) => { const { [a.name]: _, ...rest } = t.values; set({ values: e.target.value ? { ...rest, [a.name]: e.target.value } : rest }); }} />
              </label>
            ))}
          </div>
        </div>
      )}
      {problems.length > 0 && <ul className="small">{problems.map((p, i) => <li key={i} className={p.level === 'error' ? 'error' : 'muted'}>{p.message}</li>)}</ul>}
    </div>
  );
}

/** A limit as its type says: both sides for a range, one for NMT / NLT; alert limits for alert and action. */
function LimitInput({ label, type, value, alert, onChange }: { label: string; type: SpecTest['limitType']; value?: Limit; alert?: boolean; onChange: (l: Limit | undefined) => void }) {
  const l = value ?? { unit: '%' };
  const put = (x: Partial<Limit>) => {
    // The unit is kept as chosen, '' (no unit, e.g. pH) included; only empty numbers are left out.
    const n = { ...l, ...x };
    const next = Object.fromEntries(Object.entries(n).filter(([k, y]) => k !== 'unit' && y !== undefined && y !== '')) as Omit<Limit, 'unit'>;
    onChange(next.low || next.high ? { ...next, unit: n.unit ?? '' } as Limit : undefined);
  };
  const low = type !== 'not more than';
  const high = type !== 'not less than';
  return (
    <div className="limit-row">
      <span className="field-label">{label}</span>
      {low && <>not less than <Decimal label={`${label}: lowest`} placeholder="lowest" value={l.low} onChange={(v) => put({ low: v })} width={6} /></>}
      {low && high && ' and '}
      {high && <>not more than <Decimal label={`${label}: highest`} placeholder="highest" value={l.high} onChange={(v) => put({ high: v })} width={6} /></>}{' '}
      <select aria-label={`${label}: unit`} value={l.unit} onChange={(e) => put({ unit: e.target.value })}>
        {unitsOf().map((u) => <option key={u.symbol} value={u.symbol}>{unitLabel(u.symbol)}</option>)}
      </select>
      {alert && <> · alert below <Decimal label={`${label}: alert low`} value={l.alertLow} onChange={(v) => put({ alertLow: v })} width={6} /> or above <Decimal label={`${label}: alert high`} value={l.alertHigh} onChange={(v) => put({ alertHigh: v })} width={6} /></>}
    </div>
  );
}
