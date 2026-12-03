import { expect, test, type Browser } from '@playwright/test';
import { connect } from '../server/db.js';
import { TEST_DATABASE_URL } from '../test/helpers.js';
import { small } from '../test/engine-fixture.js';
import { E2E_IDENT_ID, E2E_SCHEMA, E2E_SPK_PRODUCT_ID } from './config.js';
import { logIn } from './helpers.js';

// Two fixes from the end-to-end runs of 30 Nov 2026, on screen:
// - the Register dialog of a release sample offered the IN-PROCESS specification first (SPEC-IP-… sorts before SPEC-…);
//   it now offers the release specification, and an in-process one only for an investigation sample;
// - the Start dialog of an identity test had no container choice (the server refused it after signing): the container is
//   picked in the dialog, needed before signing; a container whose identity analysis is open is not offered; a server
//   refusal shows in the dialog.

async function person(browser: Browser, username: string) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await logIn(page, username);
  const post = async (url: string, data: object) => {
    const r = await page.request.post(url, { data });
    expect(r.ok(), `${url}: ${await r.text()}`).toBe(true);
    return r.json() as Promise<{ id: number; masterId: number }>;
  };
  const proof = async (meaning: string) => /"signProof":"([^"]+)"/.exec(await (await page.request.get(`/sign?meanings=${meaning}`)).text())![1]!;
  const get = async <T>(url: string) => (await page.request.get(url)).json() as Promise<T>;
  return { ctx, page, post, proof, get };
}
async function effective(...ids: number[]) {
  const owner = connect(TEST_DATABASE_URL, { searchPath: E2E_SCHEMA });
  for (const s of ['in_review', 'approved', 'effective']) await owner`update master_versions set state = ${s} where id in ${owner(ids)}`;
  await owner.end();
}

test('LIMS-05 a release sample is registered on the release specification, never on the in-process one', async ({ browser }) => {
  const iss = await person(browser, 'iss1');
  const doc = small([{ name: 'Measurement', steps: [{ key: 'ph', settings: { what: 'pH', unit: '', limit: { spec: 'limit' } } }] }]);
  doc.header = { code: 'QC-M-096', name: 'pH of the solution (specification-pick journey)', technique: 'Other', reference: 'In-house method QC-M-096' };
  const m = await iss.post('/api/masters', { kind: 'method', doc });
  const head = (number: string, type: string) => ({ of: 'product', itemId: E2E_SPK_PRODUCT_ID, code: 'LQ-SPK005', name: 'Demolorin oral solution 5 mg/5 mL', type, number, pharmacopoeia: 'In-house' });
  const ph = { key: 'ph', name: 'pH', method: { masterId: m.masterId, code: 'QC-M-096', name: 'pH' }, result: 's0/ph/readingCheck', limitType: 'range', limit: { low: '4.0', high: '5.0', unit: '' } };
  const ip = await iss.post('/api/masters', { kind: 'spec', doc: { header: head('SPEC-IP-LQ-SPK005', 'In-process'), tests: [{ ...ph, use: 'release', ipcField: 'ph' }] } });
  const rel = await iss.post('/api/masters', { kind: 'spec', doc: { header: head('SPEC-LQ-SPK005', 'Finished product'), tests: [ph] } });
  await effective(m.id, ip.id, rel.id);
  await iss.ctx.close();

  // TrueBatch is not linked here: the batch is registered by hand (the dialog is the same).
  const smp = await person(browser, 'smp1');
  await smp.page.getByRole('button', { name: 'Samples', exact: true }).click();
  await smp.page.getByRole('region', { name: 'Waiting to be sampled' }).getByRole('button', { name: 'Register by hand' }).click();
  const dialog = smp.page.getByRole('dialog', { name: 'Register a sample' });
  await dialog.getByLabel('Batch number').fill('DEM-SPK-01');
  // A TrueBatch batch typed by hand is a product, or the API (a material) of a TrueBatch API batch: both are offered.
  await expect(dialog.getByRole('button', { name: /material \(API batch\)/ }).first()).toBeVisible();
  await dialog.getByLabel('Product or API').fill('LQ-SPK005');
  await dialog.getByRole('button', { name: /LQ-SPK005/ }).click();
  // Release (the default purpose): the release specification only.
  const spec = dialog.getByLabel('Specification');
  await expect(spec).toHaveValue(String(rel.id));
  await expect(spec.locator('option')).toHaveText(['SPEC-LQ-SPK005, version 1 (Finished product)']);
  // An investigation sample may be tested against the in-process one too; back to release, the release one again.
  await dialog.getByLabel('Purpose').selectOption('investigation');
  await expect(spec.locator('option')).toHaveText(['SPEC-LQ-SPK005, version 1 (Finished product)', 'SPEC-IP-LQ-SPK005, version 1 (In-process)']);
  await spec.selectOption(String(ip.id));
  await dialog.getByLabel('Purpose').selectOption('release');
  await expect(spec).toHaveValue(String(rel.id));
  await dialog.getByLabel('Quantity').fill('500 mL');
  await dialog.getByRole('button', { name: 'Register' }).click();
  await expect(smp.page.getByRole('region', { name: 'The sample' })).toContainText('SPEC-LQ-SPK005, version 1');
  // The server refuses it too (a script, an old screen): in plain words.
  const r = await smp.page.request.post('/api/samples', { data: { source: 'truebatch', batchNumber: 'DEM-SPK-02', byHand: true, itemId: E2E_SPK_PRODUCT_ID, specVersionId: ip.id, quantity: '500 mL', purpose: 'release' } });
  expect(r.status()).toBe(409);
  expect((await r.json() as { problems: string[] }).problems[0]).toMatch(/^SPEC-IP-LQ-SPK005 is an in-process specification: .* Register this release sample on SPEC-LQ-SPK005 version 1\.$/);
  await smp.ctx.close();
});

test('LIMS-08 the Start dialog of an identity test asks for the container before signing, and shows the server\'s refusal', async ({ browser }) => {
  test.setTimeout(120_000);
  const iss = await person(browser, 'iss1');
  const method = async (code: string, name: string) => {
    const doc = small([{ name: 'Measurement', steps: [{ key: 'ph', settings: { what: name, unit: '', limit: { spec: 'limit' } } }] }]);
    doc.header = { code, name, technique: 'Other', reference: `In-house method ${code}` };
    return iss.post('/api/masters', { kind: 'method', doc });
  };
  const ir = await method('QC-M-097', 'Identification by IR (identity journey)');
  const ph = await method('QC-M-098', 'pH (identity journey)');
  const t = (key: string, name: string, m: { masterId: number }, code: string, identity: boolean) => ({ key, name, method: { masterId: m.masterId, code, name }, result: 's0/ph/readingCheck',
    limitType: 'range', limit: { low: '95.0', high: '100.0', unit: '' }, ...(identity ? { identity: true } : {}) });
  const spec = await iss.post('/api/masters', { kind: 'spec', doc: {
    header: { of: 'material', itemId: E2E_IDENT_ID, code: '', name: '', type: 'Active substance', number: 'SPEC-API-077', pharmacopoeia: 'In-house', sampling: { plan: 'every container' } },
    tests: [t('ir', 'Identification (IR)', ir, 'QC-M-097', true), t('ph', 'pH of a 1 % solution', ph, 'QC-M-098', false)] } });
  await effective(ir.id, ph.id, spec.id);
  await iss.ctx.close();
  const smp = await person(browser, 'smp1');
  const sample = await smp.post('/api/samples', { source: 'mms', lotNumber: 'RM-ID1', specVersionId: spec.id, quantity: '55 g', received: 2, sampled: [1, 2], purpose: 'release' });
  await smp.post(`/api/samples/${sample.id}/receive`, { condition: 'Amber glass bottle, sealed' });
  await smp.ctx.close();

  const lab = await person(browser, 'lab1');
  const page = lab.page;
  await page.getByRole('button', { name: 'Samples', exact: true }).click();
  await page.getByRole('table', { name: 'Samples' }).getByRole('row', { name: /RM-ID1/ }).click();
  const tests = page.getByRole('region', { name: 'Tests' });
  await tests.getByRole('button', { name: /^Start QC-M-097/ }).click();
  const start = page.getByRole('dialog', { name: 'Start an analysis' });
  const container = start.getByLabel('Container');
  await expect(container.locator('option')).toHaveText(['— pick the container', 'Container 1', 'Container 2']);
  // Not picked: said before signing (no sign window).
  await start.getByRole('button', { name: 'Next: sign' }).click();
  await expect(start.getByRole('alert')).toHaveText('Pick the container this identity test is done on (1 to 2): each container of a starting material is identified.');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await container.selectOption('2');
  await expect(start.getByRole('alert')).toHaveCount(0);
  await start.getByRole('button', { name: 'Next: sign' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'Sign', exact: true }).click();
  await page.waitForURL(/#\/analysis\/\d+$/);
  const analysisNo = (await page.locator('.bno').textContent())!;

  // Back on the sample: container 2's analysis is open, so it is not offered again; a server error (even one without
  // problems listed) shows in this dialog, not only in the closed sign window.
  await page.goto('/');
  await page.getByRole('button', { name: 'Samples', exact: true }).click();
  await page.getByRole('table', { name: 'Samples' }).getByRole('row', { name: /RM-ID1/ }).click();
  await expect(tests).toContainText(`${analysisNo} · container 2`);
  await tests.getByRole('button', { name: /^Start QC-M-097/ }).click();
  await expect(container.locator('option')).toHaveText(['— pick the container', 'Container 1', `Container 2 (${analysisNo} is open)`]);
  await expect(container.locator('option', { hasText: 'Container 2' })).toBeDisabled();
  await container.selectOption('1');
  await page.route('**/api/analyses', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'unavailable', message: 'The server is restarting: try again in a minute.' }) })
    : route.continue());
  await start.getByRole('button', { name: 'Next: sign' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(start.getByRole('alert')).toHaveText('The server is restarting: try again in a minute.');
  await page.unroute('**/api/analyses');
  await start.getByRole('button', { name: 'Cancel' }).click();
  // The pH method does no identity test: no container asked.
  await tests.getByRole('button', { name: /^Start QC-M-098/ }).click();
  await expect(start.getByLabel('Container')).toHaveCount(0);
  await lab.ctx.close();
});

test('LIMS-08 LIMS-24 the retest of a container\'s identity is started on that container, picked in the Start dialog; the supplier\'s batch is shown', async ({ browser }) => {
  test.setTimeout(120_000);
  const iss = await person(browser, 'iss1');
  const doc = small([{ name: 'Measurement', steps: [{ key: 'ph', settings: { what: 'Identification by IR (retest journey)', unit: '', limit: { spec: 'limit' } } }] }]);
  doc.header = { code: 'QC-M-099', name: 'Identification by IR (retest journey)', technique: 'Other', reference: 'In-house method QC-M-099' };
  const ir = await iss.post('/api/masters', { kind: 'method', doc });
  const spec = await iss.post('/api/masters', { kind: 'spec', doc: {
    header: { of: 'material', itemId: E2E_IDENT_ID, code: '', name: '', type: 'Active substance', number: 'SPEC-API-078', pharmacopoeia: 'In-house', sampling: { plan: 'every container' } },
    tests: [{ key: 'ir', name: 'Identification (IR)', method: { masterId: ir.masterId, code: 'QC-M-099', name: 'IR' }, result: 's0/ph/readingCheck', limitType: 'range',
      limit: { low: '95.0', high: '100.0', unit: '' }, identity: true }] } });
  await effective(ir.id, spec.id);
  await iss.ctx.close();
  const smp = await person(browser, 'smp1');
  const sample = await smp.post('/api/samples', { source: 'mms', lotNumber: 'RM-ID2', specVersionId: spec.id, quantity: '55 g', received: 2, sampled: [1, 2], purpose: 'release' });
  await smp.post(`/api/samples/${sample.id}/receive`, { condition: 'Amber glass bottle, sealed' });
  await smp.ctx.close();

  // Container 2's identity is out of its limit: the OOS opens; phase I finds a laboratory error; QA invalidates it.
  const lab = await person(browser, 'lab1');
  const first = await lab.post('/api/analyses', { masterVersionId: ir.id, sampleId: sample.id, container: 2, proof: await lab.proof('issued') });
  const step = (action: string, body: object = {}) => lab.post(`/api/analyses/${first.id}/steps/0.1.0.1/${action}`, body);
  await step('start');
  await step('record', { values: { reading: '90.0' } });
  await step('note', { text: 'Match below the limit: OOS' });
  await step('done', { proof: await lab.proof('performed'), contentHash: (await lab.get<{ steps: { contentHash: string }[] }>(`/api/analyses/${first.id}`)).steps[0]!.contentHash });
  const oosId = (await lab.get<{ oos: { id: number }[] }>(`/api/samples/${sample.id}`)).oos[0]!.id;
  const yes = Object.fromEntries((await lab.get<{ checklist: [string][] }>(`/api/oos/${oosId}`)).checklist.map(([k]) => [k, { yes: true }]));
  await lab.post(`/api/oos/${oosId}/checklist`, { answers: { ...yes, instrument: { yes: false, comment: 'IR not calibrated with polystyrene that day' } } });
  await lab.post(`/api/oos/${oosId}/conclude-phase1`, { labError: true, cause: 'IR not calibrated', proof: await lab.proof('performed'), contentHash: (await lab.get<{ contentHash: string }>(`/api/oos/${oosId}`)).contentHash });
  for (const [who, action, meaning, body] of [['rev1', 'review', 'reviewed', {}], ['qaoos1', 'conclude', 'oos_approved', { outcome: 'invalidated', reason: 'Assignable laboratory cause confirmed', retests: 1 }]] as const) {
    const p = await person(browser, who);
    await p.post(`/api/oos/${oosId}/${action}`, { ...body, proof: await p.proof(meaning), contentHash: (await p.get<{ contentHash: string }>(`/api/oos/${oosId}`)).contentHash });
    await p.ctx.close();
  }

  // The retest from the OOS: the container is the OOS's own (container 2), prefilled; container 1 is not offered.
  const page = lab.page;
  await page.goto(`/#/oos/${oosId}`);
  await page.getByRole('region', { name: 'Retests' }).getByRole('button', { name: /Start the retest/ }).click();
  const start = page.getByRole('dialog', { name: 'Start an analysis' });
  const container = start.getByLabel('Container');
  await expect(container.locator('option')).toHaveText(['— pick the container', 'Container 1 (the OOS is of container 2)', 'Container 2']);
  await expect(container).toHaveValue('2');
  await expect(container.locator('option', { hasText: 'Container 1' })).toBeDisabled();
  await expect(start).toContainText('identity of container 2');
  // A refusal by the server shows in this dialog.
  await page.route('**/api/analyses', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'not_a_retest', problems: ['QA authorised 1 retest: 1 started.'] }) })
    : route.continue());
  await start.getByRole('button', { name: 'Next: sign' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(start.getByRole('alert')).toHaveText('QA authorised 1 retest: 1 started.');
  await page.unroute('**/api/analyses');
  await start.getByRole('button', { name: 'Next: sign' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'Sign', exact: true }).click();
  await page.waitForURL(/#\/analysis\/\d+$/);
  const retest = Number(/#\/analysis\/(\d+)$/.exec(page.url())![1]);
  expect((await lab.get<{ analysis: { container: number } }>(`/api/analyses/${retest}`)).analysis.container).toBe(2);

  // The sample shows the lot's supplier's batch, read from MMS when it was registered.
  await page.goto('/');
  await page.getByRole('button', { name: 'Samples', exact: true }).click();
  await page.getByRole('table', { name: 'Samples' }).getByRole('row', { name: /RM-ID2/ }).click();
  await expect(page.getByRole('region', { name: 'The sample' })).toContainText("Supplier's batchSUP-077-2611");
  await lab.ctx.close();
});
