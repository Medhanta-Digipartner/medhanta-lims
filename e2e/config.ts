import type { Permission } from '../server/auth.js';

// Overridable so two working copies can run their browser tests side by side.
export const E2E_PORT = Number(process.env.E2E_PORT ?? 8291);
export const E2E_SCHEMA = process.env.E2E_SCHEMA ?? 'e2e';
// Recruitment's stand-in training_v1 (e2e/server.ts).
export const E2E_RECRUITMENT = `${E2E_SCHEMA}_rc`;
// MMS's stand-in lot_v1 and lot_test_v1: the lots waiting to be sampled (e2e/server.ts).
export const E2E_MMS = `${E2E_SCHEMA}_mms`;
// Qualification's stand-in qualification_v1: the instruments' qualification (e2e/server.ts, LIMS-12).
export const E2E_QUAL = `${E2E_SCHEMA}_ql`;
// TrueBatch's batch_fact_v1 and the Logbook's equipment_status_v1 (the stability journey creates them and drops them
// after; while they are not there, both links answer "not linked", as the other journeys expect).
export const E2E_TB = `${E2E_SCHEMA}_tb`;
export const E2E_LB = `${E2E_SCHEMA}_lb`;
// The material of the samples journey, as master data and MMS name it.
export const E2E_MATERIAL_ID = '00000000-0000-4000-8000-000000000012';
// The material of the retest journey (LIMS-31): a released lot past its retest date in MMS.
export const E2E_RETEST_ID = '00000000-0000-4000-8000-000000000031';
// The product of the OOS journey (TrueBatch is not linked: its batch is registered by hand).
export const E2E_PRODUCT_ID = '00000000-0000-4000-8000-000000000101';
// The product of the stability evaluation journey (its own, so the other journeys' studies are not in its evaluation).
export const E2E_STAB_PRODUCT_ID = '00000000-0000-4000-8000-000000000102';
// The EM journey's specification item (an EM specification is written for a master-data material) and its grade B room.
export const E2E_EM_ID = '00000000-0000-4000-8000-000000000201';
// The product of the trends journey (its own, so the other journeys' results are not on its chart).
export const E2E_TREND_PRODUCT_ID = '00000000-0000-4000-8000-000000000103';
// The reduced testing journey (LIMS-09): QMS's stand-in supplier_approval_v1 (only that view: the QMS link stays "not
// linked" for change control), its packing material, and the manufacturer and supplier as master data names them.
export const E2E_QMS = `${E2E_SCHEMA}_qms`;
export const E2E_PACK_ID = '00000000-0000-4000-8000-000000000041';
export const E2E_MAKER_ID = '00000000-0000-4000-8000-0000000000f1';
export const E2E_TRADER_ID = '00000000-0000-4000-8000-0000000000f2';
// The in-process journey: TrueBatch Liquids' stand-in lab_request_v1 (only that view: its batches stay "not linked"),
// and its product.
export const E2E_LQ = `${E2E_SCHEMA}_lq`;
export const E2E_IPC_PRODUCT_ID = '00000000-0000-4000-8000-000000000104';
// The specification-pick journey (e2e 30 Nov 2026): a bulk oral solution with an in-process and a release specification,
// and a starting material whose identity is tested on each container (its lot RM-ID1 waits in MMS).
export const E2E_SPK_PRODUCT_ID = '00000000-0000-4000-8000-000000000105';
export const E2E_IDENT_ID = '00000000-0000-4000-8000-000000000077';
// Invented test people and the Medhanta QLIMS permissions core gives them.
export const USERS: Record<string, Permission[]> = {
  op1: ['lims.analysis.perform'],
  chk1: ['lims.analysis.check'],
  qa1: ['lims.qc.approve', 'lims.master.approve'],
  // Makes a version effective when the change control was typed by hand (no QMS link).
  qa2: ['lims.master.approve'],
  // The review journey: the second person who reviews (and closes a deviation note typed by hand).
  rev1: ['lims.analysis.review', 'lims.qc.approve'],
  // A reviewer who checked a step of the analysis: nobody reviews their own work (LIMS-41).
  rev2: ['lims.analysis.review', 'lims.analysis.check'],
  // Writes the fixture method and starts the analysis of the floor journey.
  iss1: ['lims.master.author', 'lims.analysis.perform'],
  // The method designer journey: an author and a second-person checker (qa1 approves).
  author1: ['lims.master.author'],
  mcheck1: ['lims.master.check'],
  // The samples journey: registers, receives and stores a sample.
  smp1: ['lims.sample.register'],
  // The OOS journey: the second person who checks a sample typed by hand, QA who concludes an OOS, and QC who decides.
  smp2: ['lims.sample.register'],
  qaoos1: ['lims.oos.approve'],
  qc1: ['lims.qc.approve', 'lims.view'],
  // The paper journey (LIMS-06, LIMS-22, LIMS-54): an analyst and a reviewer who open samples.
  lab1: ['lims.analysis.perform', 'lims.view'],
  lab2: ['lims.analysis.review', 'lims.view'],
  norole: [],
};
