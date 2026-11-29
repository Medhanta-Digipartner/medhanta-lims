// Invented master data for the browser tests: what core's master_data views would list.
import type { FakeMaster } from '../test/helpers.js';
import { E2E_IDENT_ID, E2E_IPC_PRODUCT_ID, E2E_SPK_PRODUCT_ID, E2E_MAKER_ID, E2E_PACK_ID, E2E_TRADER_ID, E2E_EM_ID, E2E_MATERIAL_ID, E2E_PRODUCT_ID, E2E_RETEST_ID, E2E_STAB_PRODUCT_ID, E2E_TREND_PRODUCT_ID } from './config.js';

const item = (itemId: string, code: string, name: string) => ({ itemId, code, name, version: 1, active: true });
export function seedMasterData(m: FakeMaster) {
  // The lab instruments, standing in the QC laboratory and its instrument room.
  m.equipment_.push(
    { ...item('eq-bal', 'BAL-01', 'Analytical balance 220 g'), kind: 'instrument', type: 'analytical balance', room: 'QCL-01' },
    { ...item('eq-son', 'SON-01', 'Ultrasonic bath'), kind: 'instrument', type: 'sonicator', room: 'QCL-01' },
    { ...item('eq-ovn', 'OVN-01', 'Hot air oven'), kind: 'instrument', type: 'oven', room: 'QCL-01' },
    { ...item('eq-hplc', 'HPLC-01', 'HPLC with UV detector'), kind: 'instrument', type: 'hplc', room: 'INS-01' },
    // Due for requalification in Qualification (e2e/server.ts): never offered (the instruments journey).
    { ...item('eq-bal2', 'BAL-02', 'Analytical balance 120 g'), kind: 'instrument', type: 'analytical balance', room: 'QCL-01' },
    // The stability chambers (the stability journey).
    { ...item('eq-ch1', 'CH-01', 'Stability chamber 30 °C / 75 % RH'), kind: 'equipment', type: 'stability chamber', room: 'STB-01' },
    { ...item('eq-ch2', 'CH-02', 'Stability chamber 40 °C / 75 % RH'), kind: 'equipment', type: 'stability chamber', room: 'STB-01' },
  );
  // The material of the samples journey.
  m.materials_.push({ ...item(E2E_MATERIAL_ID, 'RM-012', 'Demolol (active substance)'), category: 'API', unit: 'kg' });
  // The material of the retest journey.
  m.materials_.push({ ...item(E2E_RETEST_ID, 'RM-031', 'Exampline hydrochloride (active substance)'), category: 'API', unit: 'kg' });
  // The EM journey: its specification's item.
  m.materials_.push({ ...item(E2E_EM_ID, 'QC-EM', 'Environmental monitoring, sterile block'), category: 'EM', unit: 'nos' });
  // The product of the OOS journey.
  m.materials_.push({ ...item(E2E_PACK_ID, 'PM-041', 'Demo PVC film 250 µm'), category: 'Packing', unit: 'kg' });
  m.suppliers_.push({ ...item(E2E_MAKER_ID, 'SUP-DPC', 'Demo Pack Co'), address: 'Unit 4, Demo Packaging Park' }, { ...item(E2E_TRADER_ID, 'SUP-DTR', 'Demo Traders'), address: null });
  m.products_.push({ ...item(E2E_IPC_PRODUCT_ID, 'LQ-IPC125', 'Demolol syrup 125 mg/5 mL'), strength: '125 mg/5 mL', dosageForm: 'Oral solution' });
  m.products_.push({ ...item(E2E_PRODUCT_ID, 'FG-DEM100', 'Demolol 100 mg tablets'), strength: '100 mg', dosageForm: 'Tablet' });
  // The specification-pick journey: its product and its starting material.
  m.products_.push({ ...item(E2E_SPK_PRODUCT_ID, 'LQ-SPK005', 'Demolorin oral solution 5 mg/5 mL'), strength: '5 mg/5 mL', dosageForm: 'Oral solution' });
  m.materials_.push({ ...item(E2E_IDENT_ID, 'RM-077', 'Demolorin hydrochloride (active substance)'), category: 'API', unit: 'kg' });
  // The product of the stability evaluation journey.
  m.products_.push({ ...item(E2E_STAB_PRODUCT_ID, 'FG-DEM200', 'Demolol 200 mg tablets'), strength: '200 mg', dosageForm: 'Tablet' });
  // The product of the trends journey.
  m.products_.push({ ...item(E2E_TREND_PRODUCT_ID, 'FG-TRD050', 'Trendolol 50 mg tablets'), strength: '50 mg', dosageForm: 'Tablet' });
  // These rooms only, not the fixtures' rooms of the server tests.
  m.rooms_.splice(0);
  m.rooms_.push(
    { ...item('rm-qcl', 'QCL-01', 'Wet chemistry laboratory'), area: 'QC laboratory', grade: 'D' },
    { ...item('rm-ins', 'INS-01', 'Instrument room 1'), area: 'Instrument room', grade: 'D' },
    // The EM journey's grade B room.
    { ...item('rm-b101', 'B101', 'Aseptic filling room'), area: 'Sterile block', grade: 'B' },
  );
}
