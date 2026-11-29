import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from '../server/db.js';
import { links } from '../server/links.js';
import { batchItemOf } from '../server/routes/samples.js';
import { call, freshApp, login, seedUser, TEST_DATABASE_URL, type TestApp } from './helpers.js';

// A TrueBatch API batch (E2E 30 Nov 2026): its API is a MATERIAL of master data, not a product, so its release sample
// (and an in-process sample of its lab request) is a material sample whose lot number is the batch number, tested
// against the material's effective specification; TrueBatch API takes only a MATERIAL CoA. A product batch of another
// edition stays a product sample.

const API = '00000000-0000-0000-0000-0000000000a1';
let t: TestApp;
let provider: Sql;
const S = { api: '', tb: '' };
const cookies: Record<string, string> = {};
const specs: Record<string, number> = {};
const item = (itemId: string, code: string, name: string) => ({ itemId, code, name, version: 1, active: true });
const batchFact = (schema: string) => `create table ${schema}.batch_fact_v1 (batch_id uuid default gen_random_uuid(), batch_number text, product_code text, strength text,
  record_kind text, status text, issued_at timestamptz, completed_at timestamptz, released boolean, read_at timestamptz default now(), data_as_of timestamptz default now(),
  product_name text, good_quantity numeric, good_unit text);
  create table ${schema}.lab_request_v1 (request_id text, batch_no text, product_code text, stage_title text, step_key text, step_title text, tests jsonb,
  requested_at timestamptz, status text);`;

beforeAll(async () => {
  t = await freshApp(async (db) => {
    S.api = `${db.schema}_api`; S.tb = `${db.schema}_tb`;
    await db.owner.unsafe(`create schema ${S.api}; create schema ${S.tb}; ${batchFact(S.api)} ${batchFact(S.tb)}
      insert into ${S.api}.batch_fact_v1 (batch_number, product_code, product_name, record_kind, status, completed_at, released, good_quantity, good_unit) values
        ('TA260006', 'API-PCMR', 'Paracetamol, recrystallised', 'PROCESSING', 'COMPLETED', now(), false, 17.69, 'kg'),
        ('TA260009', 'API-NONE', 'Not in master data', 'PROCESSING', 'COMPLETED', now(), false, 1, 'kg');
      insert into ${S.api}.lab_request_v1 values ('TA260006/dry', 'TA260006', 'API-PCMR', 'Recrystallisation', 'dry', 'Dry', '[{"name":"lod","code":"dry.lod","label":"LOD","unit":"%","individual":null}]', now() - interval '1 hour', 'open');
      insert into ${S.tb}.batch_fact_v1 (batch_number, product_code, product_name, record_kind, status, completed_at, released, good_quantity, good_unit) values
        ('B26001', 'FG-001', 'Examplol 500 mg tablets', 'PROCESSING', 'COMPLETED', now(), false, 98000, 'tablets');
      grant usage on schema ${S.api}, ${S.tb} to lims_app; grant select on all tables in schema ${S.api}, ${S.tb} to lims_app;`);
    provider = connect(TEST_DATABASE_URL, { role: 'lims_app', link: true });
    return links({ truebatch: provider, truebatch_api: provider }, { truebatch: S.tb, truebatch_api: S.api });
  });
  t.master.materials_.push({ ...item(API, 'API-PCMR', 'Paracetamol, recrystallised'), category: 'API', unit: 'kg' });
  t.master.products_.push({ ...item('prd-1', 'FG-001', 'Examplol 500 mg tablets'), strength: '500 mg', dosageForm: 'tablet' });
  for (const [name, perms] of Object.entries({ author: ['lims.master.author'], sampler: ['lims.sample.register'], analyst: ['lims.analysis.perform', 'lims.view'] } as const)) {
    await seedUser(t.owner, name, [...perms]);
    cookies[name] = (await login(t.app, name)).cookie;
  }
  const test = (over: object = {}) => ({ key: 'assay', name: 'Assay', method: { masterId: 1, code: 'QC-M-001', name: 'Assay by HPLC' }, result: 'run/result/result', limitType: 'range',
    limit: { low: '98.0', high: '102.0', unit: '%' }, values: {}, use: 'release and stability', ...over });
  const header = (of: string, itemId: string, number: string, type: string, over: object = {}) => ({ of, itemId, code: '', name: '', type, number, pharmacopoeia: 'In-house', ...over });
  for (const [k, doc] of [
    ['api', { header: header('material', API, 'SPEC-API-PCMR', 'Active substance', { sampling: { plan: 'square root' } }), tests: [test()] }],
    ['apiIpc', { header: header('material', API, 'SPEC-IP-API-PCMR', 'In-process'), tests: [test({ key: 'lod', name: 'LOD', ipcField: 'dry.lod', use: 'release' })] }],
    ['fg', { header: header('product', 'prd-1', 'SPEC-FG-001', 'Finished product'), tests: [test()] }]] as const) {
    const r = await as('author', 'POST', '/api/masters', { kind: 'spec', doc });
    expect(r.statusCode, r.body).toBe(200);
    specs[k] = (r.json() as { id: number }).id;
    for (const s of ['in_review', 'approved', 'effective']) await t.owner`update master_versions set state = ${s} where id = ${specs[k]!}`;
  }
});
afterAll(async () => {
  await provider?.end();
  for (const s of Object.values(S)) if (s) await t.owner.unsafe(`drop schema if exists ${s} cascade`);
  await t?.close();
});
const as = (who: string, method: 'GET' | 'POST', url: string, body?: object) => call(t.app, cookies[who]!, method, url, body);

describe('a TrueBatch API batch is sampled as a material', () => {
  it('only TrueBatch API makes a material; every other edition a product', () => {
    expect(batchItemOf('truebatch_api')).toBe('material');
    for (const e of ['truebatch', 'truebatch_packing', 'truebatch_injectables', 'truebatch_capsules', 'truebatch_liquids', undefined] as const) expect(batchItemOf(e)).toBe('product');
  });

  it('waits with the material\'s effective specification; a tablets batch keeps its product specification', async () => {
    const r = (await as('sampler', 'GET', '/api/sample-requests')).json() as { requests: { lotNo: string; of: string; itemId: string | null; specs: { number: string }[]; noSpec: string | null }[] };
    const by = Object.fromEntries(r.requests.map((x) => [x.lotNo, x]));
    expect(by.TA260006).toMatchObject({ of: 'material', itemId: API, noSpec: null });
    expect(by.TA260006!.specs.map((s) => s.number)).toEqual(['SPEC-API-PCMR', 'SPEC-IP-API-PCMR']);
    expect(by.TA260009).toMatchObject({ of: 'material', noSpec: 'Material API-NONE of batch TA260009 is not in master data.' });
    expect(by.B26001).toMatchObject({ of: 'product', noSpec: null });
    expect(by.B26001!.specs.map((s) => s.number)).toEqual(['SPEC-FG-001']);
  });

  it('registers as a material sample of the batch; its CoA row (coa_v1) will be a MATERIAL one of the API', async () => {
    const r = await as('sampler', 'POST', '/api/samples', { source: 'truebatch', batchNumber: 'TA260006', specVersionId: specs.api, quantity: '55 g', received: 2, sampled: [1, 2], purpose: 'release' });
    expect(r.statusCode, r.body).toBe(200);
    const { id } = r.json() as { id: number };
    const [s] = await t.owner<{ item: { of: string; itemId: string; code: string }; lot_no: string }[]>`select item, lot_no from samples where id = ${id}`;
    expect(s).toMatchObject({ lot_no: 'TA260006', item: { of: 'material', itemId: API, code: 'API-PCMR' } });
    // Once only; the list shows it.
    expect((await as('sampler', 'POST', '/api/samples', { source: 'truebatch', batchNumber: 'TA260006', specVersionId: specs.api, quantity: '55 g', received: 2, sampled: [1, 2], purpose: 'release' })).json().problems[0])
      .toMatch(/TA260006 already has its release sample LS\d{7}/);
    const list = (await as('sampler', 'GET', '/api/sample-requests')).json() as { requests: { lotNo: string; sampleNo: string | null }[] };
    expect(list.requests.find((x) => x.lotNo === 'TA260006')!.sampleNo).toMatch(/^LS\d{7}$/);
    // A product specification is not the API's.
    expect((await as('sampler', 'POST', '/api/samples', { source: 'truebatch', batchNumber: 'TA260006', specVersionId: specs.fg, quantity: '55 g', purpose: 'stability' })).json().error).toBe('not_effective');
  });

  it('a tablets batch still registers as a product sample', async () => {
    const r = await as('sampler', 'POST', '/api/samples', { source: 'truebatch', batchNumber: 'B26001', specVersionId: specs.fg, quantity: '60 tablets', purpose: 'release' });
    expect(r.statusCode, r.body).toBe(200);
    const [s] = await t.owner<{ item: { of: string; code: string } }[]>`select item from samples where id = ${(r.json() as { id: number }).id}`;
    expect(s!.item).toMatchObject({ of: 'product', code: 'FG-001' });
  });

  it('an in-process request of a TrueBatch API batch is tested against the material\'s in-process specification', async () => {
    const l = (await as('analyst', 'GET', '/api/lab-requests')).json() as { requests: { requestId: string; spec: { number: string } | null; problems: string[] }[] };
    expect(l.requests.find((x) => x.requestId === 'TA260006/dry')).toMatchObject({ spec: { number: 'SPEC-IP-API-PCMR' }, problems: [] });
    const r = await as('analyst', 'POST', '/api/samples/in-process', { edition: 'truebatch_api', requestId: 'TA260006/dry', quantity: '10 g' });
    expect(r.statusCode, r.body).toBe(200);
    const [s] = await t.owner<{ item: { of: string; itemId: string }; purpose: string; spec_version_id: number }[]>`select item, purpose, spec_version_id::int from samples where id = ${(r.json() as { id: number }).id}`;
    expect(s).toMatchObject({ purpose: 'in_process', spec_version_id: specs.apiIpc, item: { of: 'material', itemId: API } });
  });
});
