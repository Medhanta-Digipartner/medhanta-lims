// Samples (LIMS-05, LIMS-07): the lots and batches waiting to be sampled (pulled from MMS and TrueBatch), and the
// samples registered, with their computed status. One screen per job: register (RegisterDialog), one sample
// (SampleScreen).
import { useEffect, useState } from 'react';
import { can, plantTime, type Me } from '../api.js';
import { go, plainError } from '../api-floor.js';
import { PROVIDER_NAME, type LinkState } from '../../../shared/engine/links.js';
import { plainSource, plantText } from '../../../shared/plant-time.js';
import { DECISION_CHIP, DECISION_LABEL, PURPOSE_LABEL, STATUS_CHIP, STATUS_LABEL, listSamples, sampleRequests, type From, type Requests, type SampleListRow, type SampleRequest } from './api-samples.js';
import { RegisterDialog } from './RegisterDialog.js';
import { SampleScreen } from './SampleScreen.js';
import { ReserveList, ReserveScreen, RetestDueList } from './Reserve.js';
import { FormsNotBack } from './Paper.js';
import { InProcessRequests } from './InProcess.js';
import { matches, searchWords } from '../components/paging.js';
import { usePaged } from '../components/More.js';
import type { SamplePurpose } from '../../../shared/engine/sample.js';
import '../designer/designer.css';
import '../floor/floor.css';
import './samples.css';

const linkWords = (from: From, s: LinkState) => (s === 'ok' ? `${PROVIDER_NAME[from]} is linked: its ${from === 'mms' ? 'lots' : 'batches'} are listed as read now.`
  : s === 'down' ? `${PROVIDER_NAME[from]} does not answer now: register its ${from === 'mms' ? 'lots' : 'batches'} by hand; a second person checks each one.`
  : `${PROVIDER_NAME[from]} is not linked: register its ${from === 'mms' ? 'lots' : 'batches'} by hand; a second person checks each one.`);

export function Samples({ me, openId }: { me: Me; openId?: number }) {
  const sampler = can(me, 'sample.register');
  const [rows, setRows] = useState<SampleListRow[] | null>(null);
  const [req, setReq] = useState<Requests | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(openId ?? null);
  const [registering, setRegistering] = useState<SampleRequest | { hand: From } | null>(null);
  // LIMS-30, LIMS-31: a reserve sample opened; the purpose of the sample being registered (a retest from the retest-due list).
  const [reserve, setReserve] = useState<number | null>(null);
  const [purpose, setPurpose] = useState<SamplePurpose>('release');
  const [q, setQ] = useState('');
  const load = () => {
    listSamples().then(setRows, (e) => setError(plainError(e)));
    if (sampler) sampleRequests().then(setReq, (e) => setError(plainError(e)));
  };
  useEffect(load, [sampler]);

  if (reserve !== null) return <ReserveScreen id={reserve} onBack={() => { setReserve(null); load(); }} />;
  if (open !== null) return <SampleScreen me={me} id={open} onBack={() => { setOpen(null); load(); if (window.location.hash.startsWith('#/sample/')) go('#/'); }} onOpenReserve={(r) => { setOpen(null); setReserve(r); }} />;
  return <SampleLists me={me} sampler={sampler} rows={rows} req={req} error={error} q={q} setQ={setQ} setOpen={setOpen} setReserve={setReserve}
    register={(r, p) => { setPurpose(p); setRegistering(r); }} registering={registering} purpose={purpose} stopRegistering={() => setRegistering(null)} />;
}

/**
 * The Samples screen's lists. QL-9 (3 Dec 2026): the one search at the top filters every list on the page; QL-10: each
 * long list is shown a page at a time.
 */
function SampleLists({ me, sampler, rows, req, error, q, setQ, setOpen, setReserve, register, registering, purpose, stopRegistering }: {
  me: Me; sampler: boolean; rows: SampleListRow[] | null; req: Requests | null; error: string; q: string; setQ: (q: string) => void;
  setOpen: (id: number) => void; setReserve: (id: number) => void; register: (r: SampleRequest | { hand: From }, p: SamplePurpose) => void;
  registering: SampleRequest | { hand: From } | null; purpose: SamplePurpose; stopRegistering: () => void;
}) {
  const words = searchWords(q);
  const shown = (rows ?? []).filter((r) => matches(words, r.sampleNo, r.item.code, r.item.name, r.lotNo, r.purpose, r.status, r.registeredByName, r.specNumber));
  // A lot sent back to QC by MMS (its release sample decided, the lot waiting again) is offered for a retest sample.
  const found = (req?.requests ?? []).filter((r) => matches(words, r.lotNo, r.code, r.name, r.stock, r.sampleNo, PROVIDER_NAME[r.source], r.specs.map((x) => x.number)));
  const waiting = found.filter((r) => !r.sampleNo || r.releaseDecided);
  const sampled = found.filter((r) => r.sampleNo && !r.releaseDecided);
  const waitingPage = usePaged(waiting, q);
  const samplesPage = usePaged(shown, q);
  return (
    <>
      <div className="home-head">
        <div>
          <h1>Samples</h1>
          <p className="greeting">Each sample is tested against the specification effective when it was registered. Times are plant time (IST).</p>
        </div>
      </div>
      {error && <p className="notice" role="alert">{error}</p>}
      <input className="search" placeholder="Search every list here: sample, lot or batch, item, purpose, status or person" aria-label="Search samples" value={q} onChange={(e) => setQ(e.target.value)} />
      {sampler && (
        <section className="dash-panel samples-waiting" aria-label="Waiting to be sampled">
          <div className="panel-head"><h2>Waiting to be sampled</h2><span className="pill">{waiting.length}</span></div>
          {req === null ? <div className="skel skel-block" /> : (<>
            <ul className="link-states">
              {(['mms', 'truebatch'] as const).map((f) => (
                <li key={f} className={req.links[f] === 'ok' ? 'ok' : 'off'}>
                  {linkWords(f, req.links[f])}
                  {req.links[f] !== 'ok' && <button className="link dark" onClick={() => register({ hand: f }, 'release')}>Register by hand</button>}
                </li>
              ))}
            </ul>
            {waiting.length === 0 ? <p className="muted">{words.length ? 'Nothing waiting matches the search.' : 'Nothing waiting.'}</p> : (
              <div className="table-wrap">
                <table className="masters">
                  <thead><tr><th>Lot or batch</th><th>What</th><th>From</th><th>Specification</th><th /></tr></thead>
                  <tbody>
                    {waitingPage.rows.map((r) => (
                      <tr key={`${r.source}:${r.lotNo}`}>
                        <td><b>{r.lotNo}</b><span className="cell-sub">{r.stock ?? ''}</span></td>
                        <td><b>{r.code}</b><span className="cell-sub">{r.name ?? ''}</span></td>
                        <td>{PROVIDER_NAME[r.source]}<span className="cell-sub">{plantText(plainSource(r.shown))}</span></td>
                        <td>{r.specs.length ? r.specs.map((s) => <span key={s.id} className="cell-line">{s.number}, version {s.versionNo}</span>) : <span className="chip chip-warn">{r.noSpec}</span>}</td>
                        <td>{!r.sampleNo
                          ? <button className="primary" disabled={!r.specs.length} onClick={() => register(r, 'release')} aria-label={`Register ${r.lotNo}`}>Register</button>
                          : r.retestNo ? <span className="cell-sub">retest sample {r.retestNo} waiting for QC</span>
                          : <><button className="primary" disabled={!r.specs.length} onClick={() => register(r, 'retest')} aria-label={`Register the retest sample of ${r.lotNo}`}>Register the retest sample</button>
                            <span className="cell-sub">sent back to QC: release sample {r.sampleNo} decided</span></>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {waitingPage.more}
              </div>
            )}
            {sampled.length > 0 && <p className="muted small">Already sampled for release: {sampled.map((r) => `${r.lotNo} (${r.sampleNo})`).join(', ')}.</p>}
          </>)}
        </section>
      )}
      {(sampler || can(me, 'analysis.perform')) && <InProcessRequests onOpenSample={setOpen} q={q} />}
      {sampler && <RetestDueList onOpenSample={setOpen} onRegister={(r) => register(r, 'retest')} q={q} />}
      <h2>Samples</h2>
      {rows === null ? <div className="skel skel-block" /> : !rows.length ? (
        <div className="card placeholder"><p>No samples yet.</p></div>
      ) : (
        <div className="table-wrap">
          <table className="masters" aria-label="Samples">
            <thead><tr><th>Sample</th><th>Item</th><th>Lot or batch</th><th>Purpose</th><th>Status</th><th>Registered by</th></tr></thead>
            <tbody>
              {samplesPage.rows.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => setOpen(r.id)}>
                  <td><b>{r.sampleNo}</b><span className="cell-sub">{r.specNumber}, version {r.specVersionNo}</span></td>
                  <td><b>{r.item.code}</b><span className="cell-sub">{r.item.name}</span></td>
                  <td>{r.lotNo}{r.byHand && <span className="cell-sub">typed by hand</span>}</td>
                  <td>{PURPOSE_LABEL[r.purpose]}</td>
                  <td>{r.decision && r.status !== 'disposed' ? <span className={DECISION_CHIP[r.decision]}>{DECISION_LABEL[r.decision]}</span> : <span className={STATUS_CHIP[r.status]}>{STATUS_LABEL[r.status]}</span>}</td>
                  <td>{r.registeredByName}<span className="cell-sub">{plantTime(r.registeredAt)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length && <p className="muted">No sample matches the search.</p>}
          {samplesPage.more}
        </div>
      )}
      <FormsNotBack onOpenSample={setOpen} q={q} />
      <ReserveList onOpen={setReserve} q={q} />
      {registering && <RegisterDialog from={registering} purpose={purpose} onCancel={stopRegistering} onDone={(id) => { stopRegistering(); setOpen(id); }} />}
    </>
  );
}
