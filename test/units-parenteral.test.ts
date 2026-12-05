import { describe, expect, it } from 'vitest';
import { Dec } from '../shared/templates/dec.js';
import { convert, findUnit, unit, whyNot } from '../shared/templates/units.js';

describe('parenteral units (injection bulk tests)', () => {
  it('osmolality is mOsm/kg, its own kind; Osm/kg converts', () => {
    expect(unit('mOsm/kg').kind).toBe('osmolality');
    expect(convert(new Dec('0.3'), unit('Osm/kg'), unit('mOsm/kg')).toString()).toBe('300');
    expect(findUnit('mOsmol/kg')?.symbol).toBe('mOsm/kg');
    expect(whyNot(unit('mOsm/kg'), unit('mg/mL'))).toBeTruthy();
  });
  it('dissolved oxygen in mg/L is a mass concentration (1000 mg/L = 1 mg/mL)', () => {
    expect(unit('mg/L').kind).toBe('mass concentration');
    expect(convert(new Dec('1000'), unit('mg/L'), unit('mg/mL')).toString()).toBe('1');
    expect(convert(new Dec('1'), unit('mg/L'), unit('µg/L')).toString()).toBe('1000');
    expect(findUnit('mg/l')?.symbol).toBe('mg/L');
  });
  it('P-2 water and plate counts: CFU/100 mL and CFU/10 mL are counts per volume, CFU/plate a plain count', () => {
    expect(unit('CFU/100 mL').kind).toBe('CFU per volume');
    expect(convert(new Dec('10'), unit('CFU/100 mL'), unit('CFU/mL')).toString()).toBe('0.1');
    expect(convert(new Dec('1'), unit('CFU/10 mL'), unit('CFU/100 mL')).toString()).toBe('10');
    expect([findUnit('cfu/100 ml')?.symbol, findUnit('CFU/100mL')?.symbol, findUnit('cfu/10 mL')?.symbol, findUnit('cfu/plate')?.symbol]).toEqual(['CFU/100 mL', 'CFU/100 mL', 'CFU/10 mL', 'CFU/plate']);
    expect(unit('CFU/plate').kind).toBe('CFU');
    expect(findUnit('CFU/m³')?.kind).toBe('CFU per volume');
    expect(whyNot(unit('CFU/100 mL'), unit('CFU/g'))).toBeTruthy();
  });
});
