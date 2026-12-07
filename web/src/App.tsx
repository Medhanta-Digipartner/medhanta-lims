import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, can, type Me } from './api.js';
import { Login } from './pages/Login.js';
import { MyWork } from './floor/MyWork.js';
import { AnalysisScreen } from './floor/AnalysisScreen.js';
import { go, useRoute } from './api-floor.js';
import { Masters } from './designer/Masters.js';
import { Specs } from './specs/Specs.js';
import { Samples } from './samples/Samples.js';
import { Inventory } from './inventory/Inventory.js';
import { ToReview } from './release/ToReview.js';
import { ReleaseScreen } from './release/ReleaseScreen.js';
import { product } from './product.js';
import { OosList } from './oos/OosList.js';
import { OosScreen } from './oos/OosScreen.js';
import { Stability } from './stability/Stability.js';
import { Em } from './em/Em.js';
import { Trends } from './trends/Trends.js';
import { setServerTime } from './clock.js';
import { onSessionEnd, returnAfterSignIn, sessionEnded } from './session.js';

type Page = 'home' | 'masters' | 'specs' | 'samples' | 'inventory' | 'stability' | 'em' | 'trends';

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  // P-12: a 401 from any call shows Sign in (with one line saying why) instead of a signed-in screen with empty lists.
  const [ended, setEnded] = useState(false);
  const signedIn = useRef(false);
  const returned = useRef(false);
  useEffect(() => onSessionEnd(() => { if (signedIn.current) setEnded(true); signedIn.current = false; setMe(null); }), []);
  const [page, setPage] = useState<Page>('home');
  // A tab clicked again (or from one of its sub-screens) opens the tab's own list: its screen starts afresh.
  const [visit, setVisit] = useState(0);
  // Phone width: the tabs fold behind one Menu button, as in LEAD (desktop shows them as before).
  const [menuOpen, setMenuOpen] = useState(false);
  // A demo installation says so on every screen, the sign-in screen too (GET /api/health needs no session); so does a
  // simulated plant, whose screens then count days from the server's clock (web/src/clock.ts).
  const [demo, setDemo] = useState(false);
  const [simulated, setSimulated] = useState(false);
  useEffect(() => {
    void api<{ demo?: boolean; simulated?: boolean; serverTime?: string }>('GET', '/api/health', undefined, true)
      .then((h) => { setServerTime(h.serverTime); setDemo(!!h.demo); setSimulated(!!h.simulated); }, () => {});
  }, []);
  const banner = <>
    {simulated && <div className="sim-banner" role="note">Simulated demo data · fictional plant</div>}
    {demo && <div className="demo-banner" role="note">DEMO · a demonstration installation, not for GMP use · waits can be skipped</div>}
  </>;
  // Floor screens: #/analysis/12, #/analysis/12/step/0.1.0.1, #/analysis/12/approve (the tablet's back button works); the QC
  // and QA screens: #/release, #/release/12.
  const route = useRoute();
  const release = route.release;
  // The OOS tab: #/oos (the list), #/oos/3 (one OOS).
  const oos = route.oos;

  const refresh = useCallback(async () => {
    try {
      const m = (await api<{ me: Me | null }>('GET', '/api/session')).me;
      if (!m && signedIn.current) return sessionEnded();
      signedIn.current = !!m;
      setMe(m);
      if (m && !returned.current) { returned.current = true; returnAfterSignIn(); }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setMe(null);
      else throw e;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  // Real use of the screen (a tap, a key, e.g. typing 20 tablet weights before saving them) keeps the session alive as a
  // saved entry does, at most one call a minute; the 15-minute idle rule stays for an unattended screen (polls never
  // count), and the session still ends when core's sign-on does (8 hours). An idle-ended session shows Sign in at once.
  useEffect(() => {
    let last = Date.now();
    const used = () => { if (Date.now() - last > 60_000) { last = Date.now(); void refresh(); } };
    window.addEventListener('pointerdown', used);
    window.addEventListener('keydown', used);
    return () => { window.removeEventListener('pointerdown', used); window.removeEventListener('keydown', used); };
  }, [refresh]);
  // A analysis opened from another page (a analysis just issued from the master records) shows on the floor screens.
  useEffect(() => { if (route.analysis) setPage('home'); }, [route.analysis]);
  // Back from an analysis to the sample it was opened from.
  useEffect(() => { if (route.sample) setPage('samples'); }, [route.sample]);

  if (me === undefined) return <>{banner}<main className="page">Loading…</main></>;
  if (me === null) return <>{banner}<Login ended={ended} /></>;

  // Ends the core session too (shared terminals, one person per browser): the browser goes to core's sign-out page.
  const logout = async () => {
    const r = await api<{ logoutUrl: string | null }>('POST', '/api/logout');
    signedIn.current = false;
    setEnded(false);
    setMe(null);
    if (r.logoutUrl) window.location.assign(r.logoutUrl);
  };

  return (
    <>
      {banner}
      <header className="bar" onKeyDown={(e) => { if (e.key === 'Escape') setMenuOpen(false); }}>
        <span className="brand"><img className="brand-mark" src="/brand/mark.svg" alt="" /><b>Medhanta QLIMS</b></span>
        <button type="button" className="menu-btn" aria-expanded={menuOpen} aria-controls="top-menu" onClick={() => setMenuOpen(!menuOpen)}>
          <span className="menu-icon" aria-hidden="true" />Menu
        </button>
        <div id="top-menu" className={menuOpen ? 'menu-panel open' : 'menu-panel'}
          onClick={(e) => { if ((e.target as HTMLElement).closest('nav button')) setMenuOpen(false); }}>
        <nav>
          <button className={page === 'home' && !route.analysis && !release && !oos ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); setPage('home'); go('#/'); }}>My work</button>
          {can(me, 'analysis.review') && (
            <button className={release ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); setPage('home'); go('#/release'); }}>To review</button>
          )}
          {['master.author', 'master.check', 'master.approve', 'analysis.perform', 'analysis.review', 'view'].some((c) => can(me, c)) && (
            <button className={page === 'masters' && !release && !oos ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); setPage('masters'); go('#/'); }}>{product.masters}</button>
          )}
          {['master.author', 'master.check', 'master.approve', 'view'].some((c) => can(me, c)) && (
            <button className={page === 'specs' && !release && !oos ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); setPage('specs'); go('#/'); }}>Specifications</button>
          )}
          {['sample.register', 'view'].some((c) => can(me, c)) && (
            <button className={page === 'samples' && !release && !oos ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); setPage('samples'); go('#/'); }}>Samples</button>
          )}
          {['sample.register', 'qc.approve', 'master.author', 'master.check', 'master.approve', 'view'].some((c) => can(me, c)) && (
            <button className={page === 'stability' && !release && !oos ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); setPage('stability'); go('#/'); }}>Stability</button>
          )}
          {['sample.register', 'qc.approve', 'master.author', 'master.check', 'master.approve', 'view'].some((c) => can(me, c)) && (
            <button className={page === 'em' && !release && !oos ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); setPage('em'); go('#/'); }}>EM and water</button>
          )}
          {['view', 'qc.approve', 'analysis.review', 'sample.register', 'analysis.perform'].some((c) => can(me, c)) && (
            <button className={page === 'trends' && !release && !oos ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); setPage('trends'); go('#/'); }}>Trends</button>
          )}
          {['view', 'analysis.perform', 'analysis.review', 'qc.approve', 'oos.approve'].some((c) => can(me, c)) && (
            <button className={oos ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); go('#/oos'); }}>OOS</button>
          )}
          {['analysis.perform', 'analysis.review', 'view'].some((c) => can(me, c)) && (
            <button className={page === 'inventory' && !release ? 'tab on' : 'tab'} onClick={() => { setVisit((v) => v + 1); setPage('inventory'); go('#/'); }}>Inventory</button>
          )}
        </nav>
        <span className="who">
          {me.fullName}
          <button className="link" onClick={logout}>Log out</button>
        </span>
        </div>
      </header>
      <main className="page" key={visit}>
        {oos ? (oos === 'list' ? <OosList me={me} /> : <OosScreen me={me} id={oos} />) : release ? (release === 'list' ? <ToReview me={me} /> : <ReleaseScreen me={me} id={release} />) : (<>
          {page === 'home' && (route.analysis ? <AnalysisScreen me={me} id={route.analysis} step={route.step} approve={route.approve} /> : <MyWork me={me} />)}
          {page === 'masters' && <Masters me={me} />}
          {page === 'specs' && <Specs me={me} />}
          {page === 'samples' && <Samples key={route.sample ?? 0} me={me} openId={route.sample} />}
          {page === 'inventory' && <Inventory me={me} />}
          {page === 'stability' && <Stability me={me} />}
          {page === 'em' && <Em me={me} />}
          {page === 'trends' && <Trends me={me} />}
        </>)}
      </main>
    </>
  );
}
