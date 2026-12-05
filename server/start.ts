import { createHash } from 'node:crypto';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { connect } from './db.js';
import { oidcSignOn } from './signon.js';
import { sqlMaster } from './master.js';
import { scheduleLate } from './late.js';
import { links } from './links.js';
import { TB_EDITIONS } from '../shared/engine/links.js';
import { isDemo, isSimulated } from './demo.js';
import type { Product } from './product.js';

/** Starts the product's server (server/index.ts). */
export async function start(product: Product, webRoot?: string) {
  const config = loadConfig(process.env, product);
  const sql = connect(config.DATABASE_URL, { role: config.DB_APP_ROLE });
  const signOn = oidcSignOn({ issuer: config.OIDC_ISSUER, clientId: config.OIDC_CLIENT_ID, clientSecret: config.OIDC_CLIENT_SECRET,
    redirectUri: config.OIDC_REDIRECT_URI });
  // Signing proofs (PL-05) stay valid across a restart and between instances: the key is derived from the client secret.
  const proofKey = createHash('sha256').update(`medhanta-lims-signing-proof:${config.OIDC_CLIENT_SECRET}`).digest();
  const md = connect(config.MASTER_DATA_DATABASE_URL);
  // The optional links: a connection only for a provider whose link is on.
  const linked = (url?: string) => (url ? connect(url, { link: true }) : null);
  const providers = { deviations: linked(config.DEVIATIONS_DATABASE_URL), qms: linked(config.QMS_DATABASE_URL),
    logbook: linked(config.LOGBOOK_DATABASE_URL), mms: linked(config.MMS_DATABASE_URL),
    recruitment: linked(config.RECRUITMENT_DATABASE_URL), truebatch: linked(config.TRUEBATCH_DATABASE_URL), qual: linked(config.QUAL_DATABASE_URL),
    ...Object.fromEntries(TB_EDITIONS.filter((e) => e !== 'truebatch').map((e) => [e, linked((config as unknown as Record<string, string | undefined>)[`${e.toUpperCase()}_DATABASE_URL`])])) };
  const app = await buildApp({ sql, signOn, proofKey, master: sqlMaster(md), links: links(providers), logger: true, cookieSecure: config.COOKIE_SECURE,
    analysisPrefix: config.ANALYSIS_PREFIX, product, webRoot, demo: isDemo(), simulated: isSimulated() });

  await app.listen({ port: config.PORT, host: config.HOST });
  // A hold time or periodic check that ran over is recorded once (server/late.ts).
  const stopLate = scheduleLate(sql, (msg) => app.log.info(msg));

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, async () => {
      stopLate();
      await app.close();
      await sql.end();
      await md.end();
      for (const p of Object.values(providers)) await p?.end();
      process.exit(0);
    });
  }
}
