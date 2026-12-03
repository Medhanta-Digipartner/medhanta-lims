// Screen 7: review and approval. The version in plain sentences, stage by stage, or its changes from the previous
// version; comments; and the workflow (LIMS-01): the author sends it for review, a second person checks it or returns
// it, QA approves it with a change control number, then makes it effective (the previous effective one retires).
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api, can, plantTime, type Me } from '../api.js';
import { addComment, getReview, getVersion, listMasters, loadMasterData, reviewAction, STATE_LABEL, type MasterEvent, type ReviewAction, type ReviewData, type Version } from '../api-designer.js';
import { SignDialog } from '../components/SignDialog.js';
import { ccHint, type CcLink } from './cc-hint.js';
import { describeMaster, diffMasters, docTitle, isSpec, type AnyDoc, type DiffSection, type ResultNames, type Units } from './describe.js';
import { resultsOf } from '../../../shared/master/spec.js';
import { placeLabel } from './model.js';

const EVENT_TEXT: Record<MasterEvent['kind'], string> = { submitted: 'Sent for review', passed: 'Checked (passed)', returned: 'Returned to the author', approved: 'Approved by QA', effective: 'Made effective', retired: 'Retired' };
const SIGNED: Partial<Record<ReviewAction, { meaning: string; what: string }>> = {
  submit: { meaning: 'prepared', what: 'You sign that you prepared this version and send it to a second person to check.' },
  pass: { meaning: 'checked', what: 'You sign that you checked this version, independently of its author, and found it correct.' },
  approve: { meaning: 'approved', what: 'You approve this version for use in production (QA).' },
  retire: { meaning: 'approved', what: 'You approve that this version is taken out of use (QA): nothing new is started from it.' },
};
const BUTTON: Record<ReviewAction, string> = { submit: 'Send for review', pass: 'Pass the check', return: 'Return to the author', approve: 'Approve', 'make-effective': 'Make effective', discard: 'Discard the draft', retire: 'Retire this version' };

export function Review({ me, version, doc, blocked, onChanged, onGo }: {
  me: Me; version: Pick<Version, 'id' | 'versionNo' | 'state'>; doc: AnyDoc; blocked: boolean; onChanged: () => Promise<void>; onOpen: (id: number) => void; onGo: (path: string) => void;
}) {
  const [data, setData] = useState<ReviewData | null>(null);
  const [view, setView] = useState<'plain' | 'changes'>('plain');
  const [doing, setDoing] = useState<ReviewAction | null>(null);
  const [cc, setCc] = useState('');
  const [ccDone, setCcDone] = useState(false);
  const [reasonDone, setReasonDone] = useState(false);
  // QA-approved change controls in QMS, to pick from (empty without the link).
  const [cclist, setCclist] = useState<{ link: CcLink; changes: { number: string; title: string | null; names: 'yes' | 'none' }[] }>({ link: null, changes: [] });
  useEffect(() => {
    if (doing !== 'approve') return;
    let live = true;
    void api<{ link: CcLink; changes: { number: string; title: string | null; names: 'yes' | 'none' }[] }>('GET', `/api/change-controls?version=${version.id}`)
      .then((r) => live && setCclist(r), () => {});
    return () => { live = false; };
  }, [doing, version.id]);
  const changes = cclist.changes;
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const load = async () => setData(await getReview(version.id));
  useEffect(() => { void load(); }, [version.id, version.state]);
  // Master data's units of the materials, named as master data names them (nos for units); without it, as in the master.
  const [units, setUnits] = useState<Units>();
  useEffect(() => { void loadMasterData().then((md) => setUnits(new Map(md.materials.flatMap((m) => (m.unit?.trim() ? [[m.itemId, m.unit.trim()]] : [])))), () => {}); }, []);
  // A specification's tests name their results by the method's step names: read from each method's latest approved or
  // effective version (the versions a test may pick); without them the plain view leaves the result out.
  const [results, setResults] = useState<ResultNames>();
  const methodIds = isSpec(doc) ? [...new Set(doc.tests.map((t) => t.method.masterId))].join(',') : '';
  useEffect(() => {
    if (!methodIds) return;
    void listMasters().then(async (rows) => {
      const ids = methodIds.split(',').map(Number);
      const latest = ids.flatMap((m) => rows.filter((r) => r.masterId === m && (r.state === 'approved' || r.state === 'effective')).sort((a, b) => b.versionNo - a.versionNo).slice(0, 1));
      const docs = await Promise.all(latest.map(async (r) => [r.masterId, (await getVersion(r.id)).doc] as const));
      setResults(new Map(docs.flatMap(([m, d]) => resultsOf(d).map((x) => [`${m}|${x.ref}`, x.label] as const))));
    }, () => {});
  }, [methodIds]);
  if (!data) return <div className="skel skel-block" />;

  const close = () => { setDoing(null); setCc(''); setCcDone(false); setReason(''); setReasonDone(false); setError(''); };
  const done = async () => { close(); await onChanged(); await load(); };
  const run = async (action: ReviewAction, body: object) => {
    try { await reviewAction(version.id, action, body); await done(); }
    catch (e) { setError(e instanceof ApiError ? (e.problems[0] ?? e.message) : String(e)); }
  };
  const shown: ReviewAction[] = (['submit', 'pass', 'return', 'approve', 'make-effective', 'discard', 'retire'] as const).filter((a) =>
    data.actions.includes(a) || (a === 'submit' && version.state === 'draft' && can(me, 'master.author'))
    // QA who typed the change control by hand sees why another person makes the version effective.
    || (a === 'make-effective' && version.state === 'approved' && can(me, 'master.approve')));
  const sections: DiffSection[] = view === 'changes' && data.previous ? diffMasters(data.previous.doc, doc, units, results)
    : describeMaster(doc, units, results).map((s) => ({ ...s, change: 'same', lines: s.lines.map((l) => ({ ...l, change: 'same' })) }));
  const changed = data.previous ? diffMasters(data.previous.doc, doc).filter((s) => s.change !== 'same').length : 0;

  return (
    <div className="review">
      <div className="card review-bar">
        <div>
          <h2>Version {version.versionNo}: {STATE_LABEL[version.state]}</h2>
          <ol className="timeline">
            {data.events.map((e) => (
              <li key={e.id} className={e.kind}>
                <b>{e.payload.discarded ? 'Draft discarded' : EVENT_TEXT[e.kind]}</b> · {e.personName} · {plantTime(e.at)}
                {e.payload.changeControl && <> · change control <b>{e.payload.changeControl}</b></>}
                {e.payload.reason && <div className="muted">Reason: {e.payload.reason}</div>}
              </li>
            ))}
            {!data.events.length && <li className="muted">Not sent for review yet.</li>}
          </ol>
        </div>
        <div className="review-actions">
          {shown.map((a) => {
            const why = a === 'submit' && blocked ? 'Fix the ⛔ problems and answer the ⚠️ calculation checks of the master check first.' : data.refusals[a];
            return (
              <div key={a}>
                <button className={a === 'return' || a === 'discard' || a === 'retire' ? '' : 'primary'} disabled={!!why} onClick={() => { setError(''); setDoing(a); }}>{BUTTON[a]}</button>
                {why && <p className="muted small">{why}</p>}
              </div>
            );
          })}
          {!shown.length && <p className="muted small">Nothing for you to do on this version.</p>}
        </div>
      </div>

      <div className="subtabs">
        <button className={view === 'plain' ? 'on' : ''} onClick={() => setView('plain')}>Plain view</button>
        {data.previous && <button className={view === 'changes' ? 'on' : ''} onClick={() => setView('changes')}>Changes from version {data.previous.versionNo} ({changed} part{changed === 1 ? '' : 's'})</button>}
      </div>
      <div className="card plain-view">
        {sections.filter((s) => view === 'plain' || s.change !== 'same').map((s) => (
          <section key={s.key} className={`pv-section ${s.change}`}>
            <h3>{s.title}{s.change !== 'same' && <span className={`chg ${s.change}`}>{s.change}</span>}</h3>
            {s.lines.length ? s.lines.filter((l) => view === 'plain' || l.change !== 'same').map((l) => (
              <p key={l.key} className={`pv-line ${l.change}`}>
                {l.change !== 'same' && <span className={`chg ${l.change}`}>{l.change}</span>}{l.text}
                {l.was && <span className="was">Was: {l.was}</span>}
              </p>
            )) : <p className="muted">None.</p>}
          </section>
        ))}
        {view === 'changes' && changed === 0 && <p className="muted">No changes from version {data.previous?.versionNo}.</p>}
      </div>

      <Comments me={me} doc={doc} data={data} versionId={version.id} onAdded={load} onGo={onGo} />

      {doing && SIGNED[doing] && (doing !== 'approve' || ccDone) && (doing !== 'retire' || reasonDone) && (
        <SignDialog meaning={SIGNED[doing].meaning} what={SIGNED[doing].what} onCancel={close}
          onSign={async ({ proof }) => {
            const fresh = await getReview(version.id);
            await reviewAction(version.id, doing, { proof, contentHash: fresh.contentHash, ...(doing === 'approve' ? { changeControl: cc } : {}), ...(doing === 'retire' ? { reason } : {}) });
            await done();
          }}>
          <div className="signbox">
            <p><b>{docTitle(doc)}</b>, version {version.versionNo}</p>
            {doing === 'approve' && <p>Change control number: <b>{cc}</b></p>}
            {doing === 'retire' && <p>Reason: <b>{reason}</b></p>}
          </div>
        </SignDialog>
      )}
      {doing === 'approve' && !ccDone && (
        <Dialog title="Approve: change control" onCancel={close} onSubmit={() => (cc.trim() ? setCcDone(true) : setError('Type the change control number.'))} submit="Continue to sign" error={error}>
          <label>Change control number<input autoFocus value={cc} onChange={(e) => setCc(e.target.value)} list="cc-picks" placeholder={changes.length ? 'Pick the change control from QMS' : 'e.g. CC-2026-014'} /></label>
          {changes.length > 0 && <datalist id="cc-picks">{changes.map((c) => <option key={c.number} value={c.number}>{c.title}</option>)}</datalist>}
          <p className="muted small">{ccHint(cc, changes, cclist.link)}</p>
        </Dialog>
      )}
      {doing === 'return' && (
        <Dialog title="Return to the author" onCancel={close} onSubmit={() => (reason.trim() ? void run('return', { reason }) : setError('Say why.'))} submit="Return" error={error}>
          <label>Reason<textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        </Dialog>
      )}
      {doing === 'discard' && (
        <Dialog title="Discard the draft" onCancel={close} onSubmit={() => (reason.trim() ? void run('discard', { reason }) : setError('Say why.'))} submit="Discard the draft" error={error}>
          <p>Version {version.versionNo} is kept as a record, marked retired with your reason; nothing can use it, and a new draft can be made.</p>
          <label>Reason<textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        </Dialog>
      )}
      {doing === 'retire' && !reasonDone && (
        <Dialog title="Retire this version" onCancel={close} onSubmit={() => (reason.trim() ? setReasonDone(true) : setError('Say why.'))} submit="Continue to sign" error={error}>
          <p>{version.state === 'approved' ? <>Version {version.versionNo} never became effective: it is kept as a record, marked retired with your reason, and can never be made effective.</>
            : <>Version {version.versionNo} stops being effective and no other version takes its place: nothing new is started from it (samples, analyses, studies). Work already started keeps it.</>}</p>
          <label>Reason<textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        </Dialog>
      )}
      {doing === 'make-effective' && (
        <Dialog title="Make effective" onCancel={close} onSubmit={() => void run('make-effective', {})} submit="Make effective" error={error}>
          <p>Version {version.versionNo} becomes the effective version: analyses are issued from it. The version effective now, if any, is retired.</p>
        </Dialog>
      )}
    </div>
  );
}

function Dialog({ title, children, onCancel, onSubmit, submit, error }: { title: string; children: React.ReactNode; onCancel: () => void; onSubmit: () => void; submit: string; error: string }) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title}>
      <form className="card dialog" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>
        <h2>{title}</h2>
        {children}
        {error && <p className="error">{error}</p>}
        <div className="actions"><button type="button" onClick={onCancel}>Cancel</button><button className="primary" type="submit">{submit}</button></div>
      </form>
    </div>
  );
}

function Comments({ me, doc, data, versionId, onAdded, onGo }: { me: Me; doc: AnyDoc; data: ReviewData; versionId: number; onAdded: () => Promise<void>; onGo: (path: string) => void }) {
  const [text, setText] = useState('');
  const [path, setPath] = useState('');
  const may = ['master.author', 'master.check', 'master.approve'].some((p) => can(me, p));
  const about = [['header', 'Header'],
    ...('points' in doc ? doc.points.map((_, i) => [`points[${i}]`, placeLabel(doc, `points[${i}]`)])
      : 'conditions' in doc ? doc.conditions.map((_, i) => [`conditions[${i}]`, placeLabel(doc, `conditions[${i}]`)])
      : 'tests' in doc ? doc.tests.map((t, i) => [`tests[${i}]`, `Test › ${t.name}`])
      : doc.stages.flatMap((s, i) => [[`stages[${i}]`, s.name], ...s.steps.map((_, j) => [`stages[${i}].steps[${j}]`, placeLabel(doc, `stages[${i}].steps[${j}]`)])]))];
  return (
    <div className="card comments">
      <h2>Comments</h2>
      {data.comments.map((c) => (
        <div key={c.id} className="comment">
          <div className="muted small">{c.personName} · {plantTime(c.at)}{c.path && <> · about <button type="button" className="link dark small" onClick={() => onGo(c.path!)}>{placeLabel(doc, c.path)}</button></>}</div>
          <p>{c.text}</p>
        </div>
      ))}
      {!data.comments.length && <p className="muted">No comments.</p>}
      {may && (
        <form className="comment-form" onSubmit={async (e) => { e.preventDefault(); if (!text.trim()) return; await addComment(versionId, text.trim(), path || undefined); setText(''); setPath(''); await onAdded(); }}>
          <label>Comment<textarea value={text} onChange={(e) => setText(e.target.value)} /></label>
          <div className="row">
            <select aria-label="Comment about" value={path} onChange={(e) => setPath(e.target.value)}>
              <option value="">About the whole version</option>{about.map(([p, l]) => <option key={p} value={p}>{l}</option>)}
            </select>
            <button type="submit" disabled={!text.trim()}>Add comment</button>
          </div>
        </form>
      )}
    </div>
  );
}
