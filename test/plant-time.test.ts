import { describe, expect, it } from 'vitest';
import { plantClock, plantDate, plantText } from '../shared/plant-time.js';
import { valueText } from '../server/analysis-record.js';
import { plant } from '../server/pdf.js';
import { plantTime } from '../web/src/api.js';
import { plainClock } from '../web/src/api-floor.js';
import { dayWords } from '../shared/engine/items.js';
import { plainProblem } from '../shared/plain-problem.js';
import { REGISTER_PURPOSES, SAMPLE_PURPOSES, registerPurposeRefusal } from '../shared/engine/sample.js';

// Times are shown in plant time (IST) everywhere, never as raw UTC or ISO text (owner, 15 Nov 2026).
describe('plant time', () => {
  it('a worked line with mixing times reads in plant time, to the minute (17 Nov 2026 run, F20)', () => {
    expect(plantText('2026-11-15T18:23:50Z − 2026-11-15T18:13:19Z = 11 min', true))
      .toBe('15 Nov 2026, 23:53 IST − 15 Nov 2026, 23:43 IST = 11 min');
  });

  it('a time read from the Logbook as PostgreSQL text (cleaned on) reads in plant time; a plain date reads as a date, never ISO', () => {
    expect(plantText('2026-11-15 17:38:16.254+00', true)).toBe('15 Nov 2026, 23:08 IST');
    expect(plantText('MMS lot E26-0001: released, expiry 2029-10-31, retest 2027-04-01')).toBe('MMS lot E26-0001: released, expiry 31 Oct 2029, retest 1 Apr 2027');
    expect(valueText('2026-11-15')).toBe('15 Nov 2026');
    // A lot or analysis code that holds a date-like part is left as it is.
    expect(plantText('Lot A-2026-11-15, LOT2026-11-15X, expiry month 2028-10')).toBe('Lot A-2026-11-15, LOT2026-11-15X, expiry month 2028-10');
    expect(valueText('2026-11-15 17:38:16.254+00')).toBe('15 Nov 2026, 23:08 IST');
  });

  it('a date: 31 Oct 2029', () => {
    expect(['2029-10-31', '2026-01-05', 'not a date'].map(plantDate)).toEqual(['31 Oct 2029', '5 Jan 2026', 'not a date']);
  });

  it('one format on every screen, PDF and message: "30 Nov 2026, 14:05 IST", always the year, never seconds (standard of 30 Nov 2026)', () => {
    const now = new Date('2026-11-17T12:00:00Z');
    expect(plantClock('2026-11-30T08:35:59Z')).toBe('30 Nov 2026, 14:05 IST');
    expect(plantClock('2026-11-15T18:30:05Z', false, now)).toBe('16 Nov 2026, 00:00 IST');
    expect(plantClock('2025-12-31T18:29:00Z', false, now)).toBe('31 Dec 2025, 23:59 IST');
    // 18:30 UTC or later is already the next day at the plant; a one-digit day has no leading zero; midnight is 00:xx.
    expect(plantClock('2025-12-31T18:30:00Z', false, now)).toBe('1 Jan 2026, 00:00 IST');
    expect(plantClock('2026-11-30T19:09:00Z')).toBe('1 Dec 2026, 00:39 IST');
    expect(plantClock('2026-12-01T03:35:00Z')).toBe('1 Dec 2026, 09:05 IST');
    expect(plantClock('2026-11-15T18:30:00Z', true, now)).toBe('16 Nov 2026, 00:00 IST');
    expect(plantClock('not a time')).toBe('not a time');
    // A pulled value (the Logbook's "cleaned on"), the floor clock and the designer's times read alike.
    const t = new Date(Date.now() - 60_000).toISOString();
    expect(new Set([plantText(t.replace('T', ' ').replace('Z', '+00')), plainClock(t), plantTime(t), plantClock(t)]).size).toBe(1);
    expect(plainClock(t)).toMatch(/^\d{1,2} \w{3} \d{4}, \d\d:\d\d IST$/);
  });

  it('a date only: "30 Nov 2026"; a calendar date is never shifted by the zone, an instant gives its plant day', () => {
    expect(plantDate('2026-11-30')).toBe('30 Nov 2026');
    expect(plantDate('2026-12-01')).toBe('1 Dec 2026');
    expect(plantDate('2026-11-30T18:30:00Z')).toBe('1 Dec 2026');
    expect(plantDate('2026-11-30 18:29:00+00')).toBe('30 Nov 2026');
    expect(plantDate(new Date('2026-09-05T20:00:00Z'))).toBe('6 Sep 2026');
    expect(dayWords('2026-09-01')).toBe('1 Sep 2026');
  });

  it('September is "Sep" like every other month, on the screens and in the PDF (never "Sept")', () => {
    const t = '2027-09-30T06:00:00Z';
    expect([plantClock(t, true), plant(t), plantClock(t, false, new Date(t)), plantDate('2027-09-30')]).toEqual(['30 Sep 2027, 11:30 IST', '30 Sep 2027, 11:30 IST', '30 Sep 2027, 11:30 IST', '30 Sep 2027']);
  });
});

// The Register dialog offers only what the server registers; a field's problem never shows the checks' own text.
describe('register purposes and plain problems', () => {
  it('the Register dialog offers the purposes the server registers: never in-process or EM and water', () => {
    expect(REGISTER_PURPOSES).toEqual(['release', 'retest', 'stability', 'investigation']);
    expect(SAMPLE_PURPOSES.filter((p) => registerPurposeRefusal(p)).sort()).toEqual(['in_process', 'monitoring']);
  });

  it('a too-long quantity reads "Quantity: at most 60 characters", not zod\'s own words', () => {
    expect(plainProblem('quantity: Too big: expected string to have <=60 characters')).toBe('Quantity: at most 60 characters');
    expect(plainProblem('lotNumber: Too small: expected string to have >=1 characters')).toBe('Lot number: fill it in');
    expect(plainProblem('specVersionId: Invalid input: expected number, received undefined')).toBe('Spec version: fill it in');
    expect(plainProblem('containers: Too big: expected number to be <=100000')).toBe('Containers: at most 100000');
    expect(plainProblem('received: Invalid input: expected int, received number')).toBe('Received: a whole number');
    expect(plainProblem('purpose: Invalid option: expected one of "release"|"retest"')).toBe('Purpose: pick one of the choices');
    expect(plainProblem('sampled.2: Too small: expected number to be >=1')).toBe('Sampled: at least 1');
    expect(plainProblem(': Unrecognized key: "x"')).toMatch(/^The screen sent something the server does not know/);
    expect(plainProblem('quantity: give the quantity with its unit, e.g. 120 g')).toBe('Quantity: give the quantity with its unit, e.g. 120 g');
    expect(plainProblem('body: Invalid input: expected object, received undefined')).toBe('Fill it in');
    // Problems in plain words already stay as they are.
    for (const p of ['Containers received: give their number.', 'Lot A26-0037 is released in MMS: only a lot in quarantine waits.', 'Give the lot number.', 'OOS260002: closed'])
      expect(plainProblem(p)).toBe(p);
  });
});
