import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from '../server/db.js';
import { links } from '../server/links.js';
import { call, freshApp, login, seedUser, TEST_DATABASE_URL, type TestApp } from './helpers.js';
import { batchRoomCheck } from '../shared/engine/monitoring.js';
import { c1WithinLimits, Dec } from '../shared/templates/index.js';
import { convert, findUnit, unit, whyNot } from '../shared/templates/units.js';

// Hotfix 19 Nov 2026 (the TrueBatch Oral Liquids release CoA): viscosity units, the batches of every TrueBatch production
// edition, and a release (bulk) sample of a batch still in production.

describe('viscosity units', () => {
  it('LIMS-15 dynamic viscosity in mPa·s (= cP), Pa·s and P converts exactly; kinematic viscosity (mm²/s = cSt) is another kind', () => {
    expect(convert(new Dec('1.25'), unit('Pa·s'), unit('mPa·s')).toString()).toBe('1250');
    expect(convert(new Dec('85'), unit('cP'), unit('mPa·s')).toString()).toBe('85');
    expect(convert(new Dec('1'), unit('P'), unit('mPa·s')).toString()).toBe('100');
    expect(convert(new Dec('20'), unit('cSt'), unit('mm²/s')).toString()).toBe('20');
    expect(whyNot(findUnit('mPa·s')!, findUnit('mm²/s')!)).toMatch(/cannot be converted/);
    expect(whyNot(findUnit('mPa·s')!, findUnit('Pa')!)).toMatch(/cannot be converted/);
    const r = c1WithinLimits({ value: { value: '85', unit: 'mPa·s' }, limit: { low: '50', high: '150', unit: 'mPa·s' } });
    expect(r.ok && r.check?.pass).toBe(true);
  });
});

let t: TestApp;
let provider: Sql;
const S = { tb: '', lq: '', cp: '', lqp: '' };
const cookies: Record<string, string> = {};
const batchTable = (schema: string) => `create table ${schema}.batch_fact_v1 (batch_id uuid default gen_random_uuid(), batch_number text, product_code text, strength text, record_kind text,
  status text, issued_at timestamptz, completed_at timestamptz, released boolean, read_at timestamptz default now(), data_as_of timestamptz default now(),
  product_name text, good_quantity numeric, good_unit text);`;
beforeAll(async () => {
  t = await freshApp(async (db) => {
    S.tb = `${db.schema}_tb`; S.lq = `${db.schema}_lq`; S.cp = `${db.schema}_cp`; S.lqp = `${db.schema}_lqp`;
    await db.owner.unsafe(`create schema ${S.tb}; create schema ${S.lq}; create schema ${S.cp}; create schema ${S.lqp};
      ${batchTable(S.lqp).replace('batch_fact_v1', 'packing_batch_v1')}
      insert into ${S.lqp}.packing_batch_v1 (batch_number, product_code, status, completed_at, released) values ('TLP260004', 'PK-001', 'IN_PRODUCTION', null, false);
      ${batchTable(S.tb)} ${batchTable(S.lq)}
      insert into ${S.tb}.batch_fact_v1 (batch_number, product_code, product_name, status, completed_at, released) values ('TB26001', 'FG-001', 'Examplol 500 mg tablets', 'COMPLETED', now(), false);
      insert into ${S.lq}.batch_fact_v1 (batch_number, product_code, product_name, status, completed_at, released) values
        ('TL260004', 'LQ-001', 'Examplol syrup 125 mg/5 mL', 'IN_PRODUCTION', null, false),
        ('TL260009', 'LQ-001', 'Examplol syrup 125 mg/5 mL', 'RELEASED', now(), true);
      grant usage on schema ${S.tb}, ${S.lq}, ${S.cp}, ${S.lqp} to lims_app; grant select on all tables in schema ${S.tb}, ${S.lq}, ${S.lqp} to lims_app;`);
    provider = connect(TEST_DATABASE_URL, { role: 'lims_app', link: true });
    // Capsules is linked but its view is not there: that edition is down.
    return links({ truebatch: provider, truebatch_liquids: provider, truebatch_capsules: provider, truebatch_liquids_packing: provider },
      { truebatch: S.tb, truebatch_liquids: S.lq, truebatch_capsules: S.cp, truebatch_liquids_packing: S.lqp });
  });
  await seedUser(t.owner, 'sampler', ['lims.sample.register']);
  cookies.sampler = (await login(t.app, 'sampler')).cookie;
});
afterAll(async () => { await provider?.end(); await t.close(); });

describe('the batches of every TrueBatch production edition', () => {
  it('PL-08 batches waiting come from every linked edition, each named by it; an edition that does not answer leaves the others answering', async () => {
    const w = await t.app.links.truebatch.waiting();
    expect(w.state).toBe('ok');
    // A packing edition's packing batches (packing_batch_v1) take their release sample too.
    expect(w.state === 'ok' && w.value.map((b) => [b.batchNumber, b.edition, b.status])).toEqual([['TB26001', 'truebatch', 'COMPLETED'], ['TL260004', 'truebatch_liquids', 'IN_PRODUCTION'],
      ['TLP260004', 'truebatch_liquids_packing', 'IN_PRODUCTION']]);
    const found = await t.app.links.truebatch.batch('TL260004');
    expect(found).toMatchObject({ state: 'ok', value: { batchNumber: 'TL260004', edition: 'truebatch_liquids' } });
    // Not found in those that answer while one is down: down, so it may be typed by hand.
    expect((await t.app.links.truebatch.batch('TC260001')).state).toBe('down');
    const r = await call(t.app, cookies.sampler!, 'GET', '/api/sample-requests');
    expect(r.json().requests.map((x: { lotNo: string; shown: string }) => [x.lotNo, x.shown.split(':')[0]])).toEqual([['TB26001', 'TrueBatch Tablets batch TB26001'], ['TL260004', 'TrueBatch Oral Liquids batch TL260004'],
      ['TLP260004', 'TrueBatch Oral Liquids Packing batch TLP260004']]);
  });

  it('screen round 2 Dec 2026 (D3b): a batch reads with its status in TrueBatch\'s words when the edition gives them (status_text), else its status code in words', async () => {
    await t.owner.unsafe(`alter table ${S.lq}.batch_fact_v1 add column status_text text; update ${S.lq}.batch_fact_v1 set status_text = 'manufacturing complete' where batch_number = 'TL260004'`);
    try {
      const r = await call(t.app, cookies.sampler!, 'GET', '/api/sample-requests');
      const shown = (lot: string) => (r.json().requests as { lotNo: string; shown: string }[]).find((x) => x.lotNo === lot)?.shown;
      expect(shown('TL260004')).toBe('TrueBatch Oral Liquids batch TL260004: LQ-001 Examplol syrup 125 mg/5 mL, manufacturing complete');
      expect(shown('TB26001')).toMatch(/^TrueBatch Tablets batch TB26001: FG-001 Examplol 500 mg tablets, completed, completed /);
    } finally {
      await t.owner.unsafe(`alter table ${S.lq}.batch_fact_v1 drop column status_text`);
    }
  });

  it('LIMS-27 r73: the released packing batches name the bulk they were packed from and their pack type; a view without them reads null', async () => {
    await t.owner.unsafe(`alter table ${S.lqp}.packing_batch_v1 add column bulk_product_code text, add column pack_type text;
      insert into ${S.lqp}.packing_batch_v1 (batch_number, product_code, status, completed_at, released, bulk_product_code, pack_type)
        values ('TLP260005', 'PK-001', 'RELEASED', now(), true, 'LQ-001', 'bottle')`);
    try {
      const r = await t.app.links.truebatch.releasedSince('2000-01-01');
      expect(r.state === 'ok' && r.value.map((b) => [b.batchNumber, b.bulkCode, b.packType])).toEqual([['TL260009', null, null], ['TLP260005', 'LQ-001', 'bottle']]);
    } finally {
      await t.owner.unsafe(`delete from ${S.lqp}.packing_batch_v1 where batch_number = 'TLP260005'; alter table ${S.lqp}.packing_batch_v1 drop column bulk_product_code, drop column pack_type`);
    }
  });
});

// Loop round 5 (1 Dec 2026, TI260034): the rooms a batch used, read from its edition's equipment_use_v1, so a per-batch
// EM sampling of a room the batch never used is refused; the rooms not readable: taken with a warning.
describe('the rooms a batch used (per-batch EM)', () => {
  it('read from the edition that has the batch; an edition without the view answers down', async () => {
    await t.owner.unsafe(`create table ${S.lq}.equipment_use_v1 (batch_number text, equipment_code text, equipment_type text, room_code text, step text);
      insert into ${S.lq}.equipment_use_v1 values ('TL260004', 'EQ-MIX-01', 'Mixer', 'RM-219', 'mix/m'), ('TL260004', 'RM-219', null, 'RM-219', 'mix/lc'), ('TL260009', 'EQ-F-01', 'Filler', 'RM-207', 'fill/f');
      grant select on ${S.lq}.equipment_use_v1 to lims_app;`);
    expect(await t.app.links.truebatch.rooms('truebatch_liquids', 'TL260004')).toEqual({ state: 'ok', value: ['RM-219'] });
    expect((await t.app.links.truebatch.rooms('truebatch', 'TB26001')).state).toBe('down');
  });

  it('a room the batch did not use is refused; not readable: a warning', () => {
    expect(batchRoomCheck('TI260034', 'RM-219', { state: 'ok', value: ['RM-206', 'RM-219'] })).toEqual({});
    expect(batchRoomCheck('TI260034', 'RM-207', { state: 'ok', value: ['RM-206', 'RM-219'] }).refuse)
      .toBe('Batch TI260034 has not used RM-207 (TrueBatch records RM-206, RM-219): a per-batch EM sample is of a room the batch uses. Take the point of the batch\'s room, or wait until TrueBatch records the room (its line clearance).');
    expect(batchRoomCheck('TI260034', 'RM-207', { state: 'down' })).toEqual({ warning: 'The rooms of batch TI260034 could not be read from TrueBatch: check that the batch uses RM-207.' });
  });
});
