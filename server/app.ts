import Fastify, { type FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Sql } from './db.js';
import { BACKGROUND_HEADER, SESSION_COOKIE, loadSession } from './auth.js';
import { authRoutes } from './routes/auth.js';
import { masterDataRoutes } from './routes/masterdata.js';
import { masterRoutes } from './routes/masters.js';
import { analysisRoutes } from './routes/analyses.js';
import { sampleRoutes } from './routes/samples.js';
import { inProcessRoutes } from './routes/in-process.js';
import { inventoryRoutes } from './routes/inventory.js';
import { reserveRoutes } from './routes/reserve.js';
import { oosRoutes } from './routes/oos.js';
import { stabilityRoutes } from './routes/stability.js';
import { stabilityEvaluationRoutes } from './routes/stability-evaluation.js';
import { emRoutes } from './routes/em.js';
import { trendRoutes } from './routes/trends.js';
import { outsideRoutes } from './routes/outside.js';
import { formRoutes } from './routes/forms.js';
import { methodReportRoutes } from './routes/method-reports.js';
import { demoRoutes } from './demo.js';
import type { SignOn } from './signon.js';
import { ConnectionOff, NotUsable, type Master } from './master.js';
import { links as noLinks, type Links } from './links.js';
import { LIMS, type Product } from './product.js';
import { hasEncodedUnreserved, isApiUrl } from './path-gate.js';

export const VERSION = '0.1.0';

export interface AppOptions {
  // Connection running as the restricted application role.
  sql: Sql;
  // Sign-on through Medhanta core; tests pass a stand-in.
  signOn: SignOn;
  // Key for the short signing proofs made after core's re-authentication (PL-05); random per process by default.
  proofKey?: Buffer;
  // Master data read live from master_data's views; tests pass a stand-in.
  master: Master;
  // The optional links to Deviations, QMS, Logbook, MMS, Recruitment and TrueBatch; absent by default.
  links?: Links;
  logger?: boolean;
  webRoot?: string;
  // Secure flag on the session cookie; off only for plain-HTTP development.
  cookieSecure?: boolean;
  // The fixed start of every analysis number (LIMS-01).
  analysisPrefix?: string;
  // The product (server/product.ts).
  product?: Product;
  // A demo installation (LIMS_DEMO=1, server/demo.ts): the screens say DEMO and waits may be skipped.
  demo?: boolean;
  // A simulated plant (MEDHANTA_SIMULATED=1, server/demo.ts): its clock runs on fictional dates; every screen says so.
  simulated?: boolean;
}

/** A browser page address (the single-page app answers it). Dotfiles (/.env, /.git/config) and file-like paths (*.map, *.js) are not pages: they get a plain 404. */
const isPagePath = (url: string): boolean => {
  const p = url.split(/[?#]/)[0] ?? '';
  return !/\/\./.test(p) && !/\.[a-z0-9]*[a-z][a-z0-9]*$/i.test(p);
};

export async function buildApp({ sql, signOn, master, links = noLinks(), proofKey = randomBytes(32), logger = false, webRoot, cookieSecure = true, product = LIMS,
  analysisPrefix = product.analysisPrefix, demo = false, simulated = false }: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger, trustProxy: true });
  app.decorate('product', product);
  app.decorate('cookieSecure', cookieSecure);
  app.decorate('proofKey', proofKey);
  app.decorate('master', master);
  app.decorate('links', links);
  app.decorate('analysisPrefix', analysisPrefix);
  app.decorate('demo', demo);
  // A cut master-data link stops the feature with one message (platform D-02, PL-08); an unknown or inactive item is
  // refused at write time (PL-08).
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ConnectionOff) return reply.code(503).send({ error: 'connection_off', message: err.message });
    if (err instanceof NotUsable) return reply.code(409).send({ error: err.code, message: err.message });
    return reply.send(err);
  });
  await app.register(fastifyCookie);

  app.addHook('onRequest', async (req, reply) => {
    if (hasEncodedUnreserved(req.url)) return reply.code(400).send({ error: 'bad_path' });
    if (!isApiUrl(req.url)) return;
    // Writes must be JSON: together with SameSite=Strict cookies this blocks cross-site form posts.
    if (req.method !== 'GET' && req.method !== 'HEAD' && !req.headers['content-type']?.startsWith('application/json')) {
      return reply.code(415).send({ error: 'json_required' });
    }
    const sid = req.cookies[SESSION_COOKIE];
    // Logout reads the stored session itself: an idle or refused session still yields core's logout hint.
    if (sid && req.url !== '/api/logout') req.user = (await loadSession(sql, signOn, sid, !req.headers[BACKGROUND_HEADER])) ?? undefined;
  });

  app.get('/api/health', async (_req, reply) => {
    try {
      const [row] = await sql<{ now: Date }[]>`select now() as now`;
      return { status: 'ok', db: 'ok', serverTime: row!.now.toISOString(), ...(app.demo ? { demo: true } : {}), ...(simulated ? { simulated: true } : {}) };
    } catch {
      return reply.code(503).send({ status: 'error', db: 'unreachable' });
    }
  });

  authRoutes(app, sql, signOn);
  masterDataRoutes(app);
  masterRoutes(app, sql);
  analysisRoutes(app, sql);
  sampleRoutes(app, sql);
  inProcessRoutes(app, sql);
  inventoryRoutes(app, sql);
  reserveRoutes(app, sql);
  oosRoutes(app, sql);
  stabilityRoutes(app, sql);
  stabilityEvaluationRoutes(app, sql);
  emRoutes(app, sql);
  trendRoutes(app, sql);
  outsideRoutes(app, sql);
  formRoutes(app, sql);
  methodReportRoutes(app, sql);
  demoRoutes(app, sql);

  // In production the built web UI is served from the same process.
  const root = webRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
  if (existsSync(path.join(root, 'index.html'))) {
    await app.register(fastifyStatic, { root, allowedPath: (p) => !p.endsWith('.map') });
    app.setNotFoundHandler((req, reply) =>
      isApiUrl(req.url) ? reply.code(404).send({ error: 'not found' }) : (isPagePath(req.url) ? reply.sendFile('index.html') : reply.code(404).send({ error: 'not found' })),
    );
  }

  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    cookieSecure: boolean;
    proofKey: Buffer;
    master: Master;
    links: Links;
    product: Product;
  }
}
