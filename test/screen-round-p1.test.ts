// The QLIMS findings of the 3 Dec 2026 screen round (part 1): QL-2, QL-3, QL-4, QL-5, QL-6, QL-9, QL-10 in their plain
// parts (QL-1 in picks.test.ts; QL-3's certificate, QL-6's list and QL-7 in lab-records.test.ts and oos.test.ts).
import { describe, expect, it } from 'vitest';
import { findBlock } from '../shared/blocks/index.js';
import { askedFields, doneProblems } from '../shared/engine/analysis.js';
import { specIssueText, specSchema } from '../shared/master/spec.js';
import { containerFigure } from '../server/coa.js';
import { ccHint } from '../web/src/designer/cc-hint.js';
import { diveUrl } from '../web/src/oos/api-oos.js';
import { firstOf, matches, searchWords } from '../web/src/components/paging.js';
import type { MasterDoc } from '../shared/master/schema.js';

const lod = findBlock({ id: 'loss-on-drying', version: 1 })!;
const optional = (settings: Record<string, unknown>) => Object.fromEntries(askedFields({} as MasterDoc, lod, settings).map((f) => [f.name, !!f.optional]));

describe('QL-2 constant mass in a loss on drying', () => {
  it('the second weighing after is "if it applies" only when the method does not ask for constant mass', () => {
    expect(optional({ mode: 'loss on drying' })).toMatchObject({ after1: true, after2: true, oven: true });
    expect(optional({ mode: 'loss on drying', maxChange: '0.5 mg' })).toMatchObject({ after1: false, after2: false });
    expect(askedFields({} as MasterDoc, lod, { maxChange: '0.5 mg' }).find((f) => f.name === 'after2')!.label).toBe('Container with the sample, after (again: the method asks for constant mass)');
    // One weighing comes from the dry-to-constant-mass step: one more is needed here.
    expect(optional({ maxChange: '0.5 mg', dried: '20.5 g' })).toMatchObject({ after1: false, after2: true });
  });

  it('the performer is told before signing which weighing constant mass still needs', () => {
    const doc = { header: {}, stages: [{ key: 's', name: 'LOD', kind: 'normal', roomTypes: [], machineTypes: [], role: '', uses: [],
      steps: [{ key: 'lod', block: { id: 'loss-on-drying', version: 1 }, settings: { mode: 'loss on drying', maxChange: '0.5 mg' }, checker: false, flow: { kind: 'none' } }] }] } as unknown as MasterDoc;
    const v = { key: { stage: 0, sub: 1, step: 0, round: 1 }, values: { balance: 'b', tare: '10 g', before: '11 g', after1: '10.99 g' }, results: {}, source: {}, events: [], inputChanged: [] };
    expect(doneProblems(doc, v as never, new Date())).toContain('Container with the sample, after (again: the method asks for constant mass) is not recorded');
    const plain = { ...doc, stages: [{ ...doc.stages[0]!, steps: [{ ...doc.stages[0]!.steps[0]!, settings: { mode: 'loss on drying' } }] }] } as MasterDoc;
    expect(doneProblems(plain, v as never, new Date()).filter((p) => /after/.test(p))).toEqual([]);
  });
});

describe('QL-3 an identity tested container by container on the certificate', () => {
  it('gives each container\'s result, or that every container complies (an older decision)', () => {
    expect(containerFigure({ containers: 2, each: [{ container: 1, figure: '99.1 %', pass: true }, { container: 2, figure: '98.7 %', pass: true }] }, '98.7 %'))
      .toBe('container 1: 99.1 %; container 2: 98.7 %');
    expect(containerFigure({ containers: 2, each: [{ container: 1, figure: '99.1 %', pass: true }, { container: 2, figure: '80.2 %', pass: false }] }, '80.2 %'))
      .toBe('container 1: 99.1 %; container 2: 80.2 % (fails)');
    expect(containerFigure({ containers: 2, pass: true }, '98.7 %')).toBe('Complies, each of 2 containers');
    expect(containerFigure({}, '98.7 %')).toBe('98.7 %');
  });
});

describe('QL-4 a specification draft says what is missing in plain words', () => {
  it('an empty test row: "Test 2: name the test", never a raw field error', () => {
    const header = { of: 'material', itemId: 'x', code: 'EXC-CITO', name: 'Citric acid', type: 'Raw material', number: 'SPEC-EXC-CITO', pharmacopoeia: 'IP' };
    const test = { key: 't1', name: 'Water', method: { masterId: 1, code: 'M', name: 'M' }, result: 'a/b/result', limitType: 'range', values: {}, use: 'release and stability' };
    const empty = { key: 't2', name: '', method: { masterId: 0, code: '', name: '' }, result: 'x/x/result', limitType: 'range', values: {}, use: 'release and stability' };
    const doc = { header, tests: [test, empty] };
    const p = specSchema.safeParse(doc);
    expect(p.success).toBe(false);
    const text = specIssueText(p.error!.issues[0]!.path, doc);
    expect(text).toBe('Test 2: name the test.');
    expect(text).not.toMatch(/tests\.|Too small|expected/);
    expect(specIssueText(['tests', 1, 'method', 'masterId'], { tests: [test, { ...empty, name: 'Assay' }] })).toBe('Test 2 (Assay): pick its method.');
    expect(specIssueText(['header', 'number'])).toBe('Give the specification number.');
    expect(specIssueText(['header', 'reducedTesting', 'months'])).toBe('Reduced testing: a full test at least every 1 to 36 months.');
  });
});

describe('QL-5 the approval\'s change control box', () => {
  const cc = [{ number: 'CC-2026-0213' }];
  it('says nothing is wrong while the box is empty', () => {
    expect(ccHint('', cc, 'ok')).not.toMatch(/not among/);
    expect(ccHint('  ', cc, 'ok')).not.toMatch(/not among/);
    expect(ccHint('CC-2026-0213', cc, 'ok')).not.toMatch(/not among/);
    expect(ccHint('CC-2026-0999', cc, 'ok')).toMatch(/CC-2026-0999 is not among the QA-approved change controls QMS lists/);
  });
  it('says why it is typed: QMS lists none for this item, or QMS is not linked', () => {
    expect(ccHint('', [], 'ok')).toMatch(/QMS lists no QA-approved change control for this item yet: type its number/);
    expect(ccHint('', [], 'absent')).toMatch(/QMS is not linked: the number is typed/);
    expect(ccHint('', [], 'down')).toMatch(/QMS does not answer now/);
  });
});

describe('QL-6 raise the phase II deviation in DIVE', () => {
  it('DIVE is at deviations.<domain>, beside this product', () => {
    expect(diveUrl('lims.demo.example.test', 'https:')).toBe('https://deviations.demo.example.test/');
    expect(diveUrl('localhost')).toBeNull();
    expect(diveUrl('127.0.0.1')).toBeNull();
  });
});

describe('QL-9, QL-10 one search for every list, long lists a page at a time', () => {
  it('a lot number filters any list whose row names it', () => {
    const w = searchWords('E26-0119');
    expect(matches(w, 'E26-0118', 'EXC-CITO')).toBe(false);
    expect(matches(w, 'E26-0119', 'EXC-CITO', ['SPEC-EXC-CITO'])).toBe(true);
    expect(matches(searchWords(''), 'anything')).toBe(true);
    expect(matches(searchWords('cito spec'), null, undefined, ['SPEC-EXC-CITO'])).toBe(true);
  });
  it('the first page and how many are left', () => {
    const rows = Array.from({ length: 60 }, (_, i) => i);
    expect(firstOf(rows, 25)).toEqual({ rows: rows.slice(0, 25), left: 35 });
    expect(firstOf(rows, 75).left).toBe(0);
  });
});
