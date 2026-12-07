import { product } from '../product.js';
import { remember } from '../session.js';

// Sign-on goes through Medhanta core: the button sends the browser to core's sign-in page.
export function Login({ ended = false }: { ended?: boolean }) {
  return (
    <main className="page narrow login">
      <img className="login-logo" src="/brand/logo.svg" alt="" />
      <h1 className="sr-only">Medhanta QLIMS</h1>
      <p className="muted">{product.about} Sign in with your own Medhanta login.</p>
      <div className="card">
        {ended && <p className="notice" role="status">Your session has ended. Sign in again.</p>}
        <a className="button primary" href="/login" onClick={remember}>Sign in</a>
      </div>
    </main>
  );
}
