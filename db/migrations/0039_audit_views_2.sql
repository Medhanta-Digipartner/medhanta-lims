-- Read-only views for the automated GMP auditor, round 2 (lead, 5 Dec 2026). As 0038: computed from the insert-only
-- records when read (nothing stored), ids md5('lims:...'), plant date IST, columns only ever added at the end. New:
--   em_excursion_v1     one row per EM or water excursion: the result or alarm, its investigation (deviation, its check),
--                       the isolates identified, the status as the screen computes it, QA's closure
--   em_trend_review_v1  one row per EM adverse trend QC acknowledged, with the reason
--   em_plan_v1          one row per monitoring plan version x point x sampling: frequency, state, limits, trend rule
--   method_report_v1    one row per method validation, verification or transfer report, with its review and approval
--   reserve_sample_v1   one row per reserve (retention) sample: kept, inspected, withdrawn, destroyed, status
-- Existing views gain columns at their end: em_v1 (room master id, excursion, closure), trend_v1 (review time, trend
-- limit, QC's OOT answer: when, by whom, reason), sample_v1 (received, people keys, containers received, spec type),
-- result_v1 and coa_v1 (spec type; coa_v1: decider's key, the spec version's change control and effective time), and
-- the round-1 views the employee id of each person they name (users.employee_id = identity employee_v1.id; QLIMS keeps
-- no active flag of its own: active is identity's).
-- Not recorded by QLIMS (product gaps, not invented here): the OOT flag itself (the chart and prediction-interval rules
-- are computed when read and never stored; only QC's answer is), the time a flag was first shown, EM adverse trends not
-- yet acknowledged (computed when read), the risk basis of the monitoring plan, the room of an imported alarm as a
-- master-data id, the storage condition of a reserve sample (its location only), the QMS document revision of a
-- specification version (its QMS change control number is kept).

do $$
declare
  base text := current_schema();
  rep text := case when current_schema() = 'public' then 'report' else current_schema() || '_report' end;
begin
  perform set_config('search_path', format('%I, %I', rep, base), true);
end $$;

-- em_v1 gains at its end: room_master_id (the room's master-data id as taken; null for water), excursion_id (the row of
-- em_excursion_v1) and excursion_closed_at (QA's closure). Columns before them unchanged (0027).

create or replace view em_v1 with (security_barrier) as
select md5('lims:em:' || s.id)::uuid as em_id, s.sample_no as sample_number,
  s.monitoring->>'planNumber' as plan_number, (s.monitoring->>'planVersionNo')::int as plan_version,
  s.monitoring->>'pointCode' as point_code, s.monitoring->>'pointName' as point_name, upper(s.item->>'of') as point_kind,
  case when s.item->>'of' = 'room' then s.item->>'code' end as room_code, s.monitoring->>'grade' as room_grade,
  case when s.item->>'of' = 'water' then s.item->>'code' end as water_system,
  s.monitoring->>'kind' as sampling_kind, s.monitoring->>'state' as state, s.monitoring->>'frequency' as frequency,
  (s.monitoring->>'takenOn')::date as taken_on,
  s.monitoring->>'testKey' as test_key, nullif(r->>'value', '')::numeric as value, r->>'unit' as unit, r->>'shown' as shown,
  r->>'limit' as limit_text, s.monitoring->'limit'->>'alertHigh' as alert_limit, s.monitoring->'limit'->>'high' as action_limit,
  case when r is null then null
    when s.monitoring->>'grade' = 'A' and s.monitoring->>'kind' in ('settle plate', 'contact plate', 'active air', 'glove print', 'personnel', 'micro')
      and nullif(r->>'value', '')::numeric > 0 then 'ACTION'
    when (r->>'pass')::boolean is false then 'ACTION'
    when s.monitoring->'limit'->>'alertHigh' ~ '^\d+(\.\d+)?$' and nullif(r->>'value', '')::numeric > (s.monitoring->'limit'->>'alertHigh')::numeric then 'ALERT'
    else 'NONE' end as level,
  case when x.id is null then 'NONE' when x.closed then 'CLOSED' else 'OPEN' end as excursion_status, x.deviation as deviation_number,
  upper(d.kind) as decision, now() as read_at, greatest(s.registered_at, d.at, x.at) as data_as_of,
  s.registered_at as sampled_at, nullif(s.monitoring->>'batch', '') as batch_number,
  -- Added at the end (auditor round 2): the room's master-data id (null for water), the excursion (em_excursion_v1) and
  -- when QA closed it.
  case when s.item->>'of' = 'room' then s.item->>'itemId' end as room_master_id,
  case when x.id is not null then md5('lims:em_excursion:' || x.id)::uuid end as excursion_id, x.closed_at as excursion_closed_at
from samples s
left join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
left join lateral (select j from jsonb_array_elements(coalesce(d.payload->'results', '[]'::jsonb)) j where j->>'key' = s.monitoring->>'testKey' limit 1) rr(r) on true
left join lateral (select e.id, exists (select 1 from em_excursion_events c where c.excursion_id = e.id and c.kind = 'closed') as closed,
    (select c.payload->>'number' from em_excursion_events c where c.excursion_id = e.id and c.kind = 'deviation' limit 1) as deviation,
    (select max(c.at) from em_excursion_events c where c.excursion_id = e.id) as at,
    (select c.at from em_excursion_events c where c.excursion_id = e.id and c.kind = 'closed' limit 1) as closed_at
  from em_excursions e where e.origin = 'result' and e.sample_id = s.id order by e.id desc limit 1) x on true
where s.purpose = 'monitoring';

-- trend_v1 gains at its end: reviewed_at (the result's review; an out-of-trend flag stands from then until QC answers),
-- trend_limit_low / trend_limit_high (the specification test's trend limit, LIMS-25), and QC's answer to the flag:
-- oot_answered_at, oot_answered_by (+ employee id), oot_reason (oot_answer is already there). The flag itself (trend
-- limit, Nelson rules on the control chart, a stability result's prediction interval) is computed when read, never
-- stored: an approved sample had every flag answered (approval waits for it); a flag not yet answered is on a sample
-- not yet decided, which trend_v1 does not list.

create or replace view trend_v1 with (security_barrier) as
select md5('lims:trend:' || s.id || ':' || (r->>'key'))::uuid as trend_id, s.sample_no as sample_number, s.purpose,
  upper(s.item->>'of') as item_kind, s.item->>'itemId' as item_master_id, s.item->>'code' as item_code, s.item->>'name' as item_name,
  s.lot_no as lot_number, s.monitoring->>'pointCode' as point_code, s.stability->>'studyNo' as study_number,
  (s.stability->>'month')::int as time_point_months, s.stability->>'label' as condition,
  (v.doc->'header'->>'number') || ':' || (r->>'key') as test_key, r->>'name' as test_name, nullif(r->>'value', '')::numeric as value, r->>'unit' as unit, r->>'reported' as reported,
  r->>'limit' as limit_text, lim->>'low' as limit_low, lim->>'high' as limit_high,
  case when (r->>'pass')::boolean is true then 'PASS' when (r->>'pass')::boolean is false then 'FAIL' end as result_status,
  r->>'method' as method_code, r->>'analysisNo' as analysis_number,
  (select o.oos_no from oos o join analyses a on a.id = o.analysis_id where o.sample_id = s.id and o.test_key = r->>'key'
     and a.analysis_no = r->>'analysisNo' order by o.id limit 1) as oos_number,
  oot.payload is not null as out_of_trend, upper(oot.payload->>'answer') as oot_answer,
  v.doc->'header'->>'number' as spec_number, v.version_no as spec_version,
  upper(d.kind) as decision, d.at as decided_at, now() as read_at, d.at as data_as_of,
  -- Added at the end (auditor round 2): when the result was reviewed (an OOT flag stands from then until QC answers it),
  -- the specification's trend limit, and QC's answer: when, by whom, the reason.
  case when r->>'reviewedAt' ~ '^\d{4}-\d{2}-\d{2}' then (r->>'reviewedAt')::timestamptz end as reviewed_at,
  tl.l->>'low' as trend_limit_low, tl.l->>'high' as trend_limit_high,
  oot.at as oot_answered_at, ou.full_name as oot_answered_by, ou.employee_id as oot_answered_by_employee_id, oot.payload->>'reason' as oot_reason
from samples s
join master_versions v on v.id = s.spec_version_id
join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
cross join lateral jsonb_array_elements(coalesce(d.payload->'results', '[]'::jsonb)) r
left join lateral (select case when s.purpose = 'stability' and t->>'limitType' = 'release and shelf life' then t->'shelfLifeLimit' else t->'limit' end
  from jsonb_array_elements(v.doc->'tests') t where t->>'key' = r->>'key' limit 1) l(lim) on true
left join lateral (select e.payload, e.at, e.person_id from sample_events e where e.sample_id = s.id and e.kind = 'oot_answered' and e.payload->>'test' = r->>'key'
  and e.payload->>'analysisNo' = r->>'analysisNo' order by e.id desc limit 1) oot on true
left join users ou on ou.id = oot.person_id
left join lateral (select t->'trendLimit' from jsonb_array_elements(v.doc->'tests') t where t->>'key' = r->>'key' limit 1) tl(l) on true;

-- sample_v1 gains at its end: received_at / received_by (+ employee id: QC's receipt, the first 'received' entry),
-- sampled_by_employee_id, containers_received (the containers of the lot received, typed at sampling where the
-- specification has a sampling plan, LIMS-05) and spec_type (the material category of the specification).

create or replace view sample_v1 with (security_barrier) as
select md5('lims:sample:' || s.id)::uuid as sample_id, s.sample_no as sample_number, s.lot_no as lot_number, upper(s.item->>'of') as item_kind,
  case when s.item->>'itemId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (s.item->>'itemId')::uuid end as item_master_id,
  s.purpose, substring(s.quantity from '^\s*(\d+(?:\.\d+)?)')::numeric as quantity, nullif(trim(substring(s.quantity from '^\s*\d+(?:\.\d+)?\s*(.*)$')), '') as unit,
  s.containers, u.full_name as sampled_by, s.registered_at as sampled_at,
  case when exists (select 1 from sample_events e where e.sample_id = s.id and e.kind = 'disposed') then 'disposed'
    when exists (select 1 from sample_events e where e.sample_id = s.id and e.kind in ('approved', 'rejected')) then 'decided'
    when exists (select 1 from sample_events e where e.sample_id = s.id and e.kind = 'received') then 'received'
    else 'registered' end as status,
  now() as read_at, greatest(s.registered_at, (select max(e.at) from sample_events e where e.sample_id = s.id)) as data_as_of,
  array(select jsonb_array_elements_text(s.sampling->'numbers')::int) as container_numbers, s.request->>'requestId' as request_id,
  -- Added at the end (auditor round 2).
  rc.at as received_at, ru.full_name as received_by, ru.employee_id as received_by_employee_id, u.employee_id as sampled_by_employee_id,
  case when s.sampling->>'received' ~ '^\d+$' then (s.sampling->>'received')::int end as containers_received, sv.doc->'header'->>'type' as spec_type
from samples s join users u on u.id = s.registered_by
left join master_versions sv on sv.id = s.spec_version_id
left join lateral (select e.at, e.person_id from sample_events e where e.sample_id = s.id and e.kind = 'received' order by e.id limit 1) rc on true
left join users ru on ru.id = rc.person_id
where s.item->>'of' in ('material', 'product');

-- result_v1 gains spec_type at its end (as coa_v1's): the material category of the specification (Raw material, Active
-- substance, Packing material, ...).

create or replace view result_v1 with (security_barrier) as
select md5('lims:result:' || s.id || ':' || (r->>'key'))::uuid as result_id, md5('lims:sample:' || s.id)::uuid as coa_id,
  d.payload->>'coaNo' as coa_number, s.sample_no as sample_number, s.lot_no as lot_number, s.item->>'itemId' as item_master_id,
  s.item->>'code' as item_code, r->>'key' as test_key, r->>'name' as test_name, nullif(r->>'value', '')::numeric as value,
  r->>'unit' as unit, r->>'shown' as shown, r->>'limit' as limit_text, (r->>'pass')::boolean as passed,
  r->>'method' as method_code, r->>'analysisNo' as analysis_number, upper(d.kind) as decision, d.at as decided_at,
  now() as read_at, d.at as data_as_of,
  case
    -- No number (a conforms test): its text as decided.
    when nullif(r->>'value', '') is null then coalesce(nullif(r->>'reported', ''), r->>'shown')
    -- Kept with the decision ('1.25 g/mL'): its number only.
    when r->>'reported' ~ '^\s*-?\d' then substring(r->>'reported' from '^\s*(-?\d+(?:\.\d+)?)')
    -- Decided before it was kept: rounded now as the limit is written (the same rule, server/coa.ts reportedFigure).
    when rv.v is not null then rv.v::text
    else r->>'value'
  end as reported,
  r->>'outsideLab' as outside_lab,
  case
    when nullif(r->>'value', '') is null then coalesce(nullif(r->>'reported', ''), r->>'shown')
    when nullif(r->>'reported', '') is not null then r->>'reported'
    else coalesce(rv.v::text, r->>'value') || coalesce(' ' || nullif(r->>'unit', ''), '')
  end as reported_text,
  s.request->>'requestId' as request_id, s.purpose,
  case when jsonb_typeof(r->'individual') = 'array' then array(select x::numeric from jsonb_array_elements_text(r->'individual') x) end as individual_values,
  coalesce(r->>'figure', 'result') as figure, coalesce(r->>'ipcName', r->>'ipcField') as ipc_field,
  case when r->>'ipcName' <> r->>'ipcField' then r->>'ipcField' end as ipc_code,
  coalesce(lim.identity, false) as identity,
  v.doc->'header'->>'type' as spec_type
from samples s
join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
join master_versions v on v.id = s.spec_version_id
cross join lateral jsonb_array_elements(coalesce(d.payload->'results', '[]'::jsonb)) r
left join lateral (
  select coalesce(case when s.purpose = 'stability' then t->'shelfLifeLimit' end, t->'limit') as l, (t->>'identity')::boolean as identity
  from jsonb_array_elements(v.doc->'tests') t where t->>'key' = r->>'key' limit 1) lim on true
left join lateral (
  select round(nullif(r->>'value', '')::numeric, greatest(
    coalesce(length(nullif(split_part(lim.l->>'low', '.', 2), '')), 0),
    coalesce(length(nullif(split_part(lim.l->>'high', '.', 2), '')), 0))) as v
  where lim.l is not null and (lim.l ? 'low' or lim.l ? 'high') and nullif(r->>'value', '') ~ '^-?\d+(\.\d+)?$') rv on true;

-- coa_v1 gains at its end: decided_by_employee_id, spec_change_control (the QMS change control number QA approved the
-- specification version with) and spec_effective_at. The QMS document revision itself is not recorded in QLIMS.

create or replace view coa_v1 with (security_barrier) as
select md5('lims:sample:' || s.id)::uuid as coa_id, d.payload->>'coaNo' as coa_number, s.sample_no as sample_number,
  s.lot_no as lot_number, upper(s.item->>'of') as item_kind, s.item->>'itemId' as item_master_id, s.item->>'code' as item_code,
  s.item->>'name' as item_name, s.purpose, upper(d.kind) as decision, d.at as decided_at,
  (select g.printed_name from signatures g where g.object_type = 'sample_event' and g.object_id = d.id limit 1) as decided_by,
  v.doc->'header'->>'number' as spec_number, v.version_no as spec_version, d.payload->>'reason' as reason,
  now() as read_at, d.at as data_as_of, s.request->>'requestId' as request_id,
  v.doc->'header'->>'type' as spec_type,
  (select u.employee_id from signatures g join users u on u.id = g.user_id where g.object_type = 'sample_event' and g.object_id = d.id limit 1) as decided_by_employee_id,
  (select e.payload->>'changeControl' from master_events e where e.version_id = v.id and e.kind = 'approved' limit 1) as spec_change_control,
  (select e.at from master_events e where e.version_id = v.id and e.kind = 'effective' limit 1) as spec_effective_at
from samples s
join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
join master_versions v on v.id = s.spec_version_id;

-- The round-1 auditor views gain at their end the platform employee id of each person they name (users.employee_id,
-- the sign-on's subject = identity employee_v1.id), and stability_pull_v1 the chamber's master-data id.

create or replace view oos_investigation_v1 with (security_barrier) as
select md5('lims:oos:' || o.id)::uuid as oos_id, o.oos_no as oos_number, s.sample_no as sample_number, s.lot_no as lot_number,
  case when s.item->>'of' = 'product' or 'truebatch' in (s.source->>'from', s.source->>'link') then s.lot_no else s.monitoring->>'batch' end as batch_number,
  upper(s.item->>'of') as item_kind, s.item->>'code' as item_code, s.item->>'name' as item_name,
  coalesce(a.analysis_no, x.report_no) as analysis_number, o.test_key, o.result->>'name' as test_name, o.result->>'shown' as shown,
  o.result->>'limit' as limit_text, coalesce(upper(c.payload->>'outcome'), 'OPEN') as status, o.opened_at,
  (p.id is not null) as phase1_concluded, coalesce(gp.signed_at, p.at) as phase1_concluded_at, coalesce(gp.printed_name, pu.full_name) as phase1_concluded_by,
  (p.payload->>'labError')::boolean as phase1_lab_error, p.payload->>'cause' as phase1_root_cause,
  case when r.kind = 'phase1_reviewed' then gr.printed_name end as phase1_reviewed_by,
  case when r.kind = 'phase1_reviewed' then gr.signed_at end as phase1_reviewed_at,
  (select count(*)::int from oos_events e where e.oos_id = o.id and e.kind = 'phase1_returned') as phase1_returns,
  coalesce(d.payload->>'reference', c.payload->>'deviation') as deviation_number,
  (c.payload->>'outcome' = 'invalidated') as invalidated,
  c.payload->>'reason' as conclusion_reason, c.payload->>'cause' as conclusion_cause,
  gc.printed_name as qa_approved_by, gc.signed_at as qa_approved_at, c.at as closed_at,
  case when c.payload->>'outcome' = 'invalidated' then coalesce((c.payload->>'retests')::int, 1) else 0 end as retests_authorised,
  array(select e.payload->>'analysisNo' from oos_events e where e.oos_id = o.id and e.kind = 'retest' order by e.id) as retest_analysis_numbers,
  x.lab as outside_lab,
  now() as read_at, greatest(o.opened_at, (select max(e.at) from oos_events e where e.oos_id = o.id)) as data_as_of,
  -- Added at the end (auditor cards): the phase Ia checklist answers ({key: {yes, comment}}, the latest), each phase Ib
  -- re-measurement as planned and done ([{what, by, planned_at, value, shown, pass, reference, measured_at, measured_by}]),
  -- and each retest started ([{analysis_number, started_at, started_by}]). A resample (a new sample) is not linked to an
  -- OOS in QLIMS: retests are new analyses of the same sample.
  (select e.payload->'answers' from oos_events e where e.oos_id = o.id and e.kind = 'checklist' order by e.id desc limit 1) as phase1_checklist,
  coalesce((select jsonb_agg(jsonb_build_object('what', pe.payload->>'what', 'by', pe.payload->>'by', 'planned_at', pe.at,
      'value', me.payload->>'value', 'shown', me.payload->>'shown', 'pass', (me.payload->>'pass')::boolean, 'reference', me.payload->>'reference',
      'measured_at', me.at, 'measured_by', mu.full_name) order by pe.id)
    from oos_events pe left join oos_events me on me.oos_id = pe.oos_id and me.kind = 'remeasured' and me.payload->>'plan' = pe.id::text
    left join users mu on mu.id = me.person_id
    where pe.oos_id = o.id and pe.kind = 'plan'), '[]'::jsonb) as remeasurements,
  coalesce((select jsonb_agg(jsonb_build_object('analysis_number', e.payload->>'analysisNo', 'started_at', e.at, 'started_by', u.full_name) order by e.id)
    from oos_events e join users u on u.id = e.person_id where e.oos_id = o.id and e.kind = 'retest'), '[]'::jsonb) as retests,
  coalesce(gpu.employee_id, pu.employee_id) as phase1_concluded_by_employee_id,
  case when r.kind = 'phase1_reviewed' then gru.employee_id end as phase1_reviewed_by_employee_id, gcu.employee_id as qa_approved_by_employee_id
from oos o
join samples s on s.id = o.sample_id
left join analyses a on a.id = o.analysis_id
left join outside_results x on x.id = o.outside_result_id
left join oos_events c on c.oos_id = o.id and c.kind = 'concluded'
left join signatures gc on gc.object_type = 'oos_event' and gc.object_id = c.id
left join lateral (select e.id, e.payload, e.at, e.person_id from oos_events e where e.oos_id = o.id and e.kind = 'phase1_concluded' order by e.id desc limit 1) p on true
left join users pu on pu.id = p.person_id
left join signatures gp on gp.object_type = 'oos_event' and gp.object_id = p.id
left join lateral (select e.id, e.kind from oos_events e where e.oos_id = o.id and e.kind in ('phase1_reviewed', 'phase1_returned') order by e.id desc limit 1) r on true
left join signatures gr on gr.object_type = 'oos_event' and gr.object_id = r.id
left join lateral (select e.payload from oos_events e where e.oos_id = o.id and e.kind = 'phase2' order by e.id desc limit 1) d on true
left join users gpu on gpu.id = gp.user_id
left join users gru on gru.id = gr.user_id
left join users gcu on gcu.id = gc.user_id;

create or replace view stability_pull_v1 with (security_barrier) as
select md5('lims:stability:' || s.id)::uuid as study_id, s.study_no as study_number, s.lot_no as batch_number,
  s.item->>'code' as item_code, s.item->>'name' as item_name, v.doc->'header'->>'number' as protocol_number, v.version_no as protocol_version,
  c->>'key' as condition_key,
  case when c->>'code' = 'other' then coalesce(nullif(trim(c->>'other'), ''), 'other') else c->>'code' end as condition,
  c->>'role' as condition_role, pl.payload->'chamber'->>'code' as chamber_code, s.t0 as placed_on,
  m.month as time_point_months, k.due as due_date, k.due - w.days as window_from, k.due + w.days as window_to,
  pe.at as pulled_at, pu.full_name as pulled_by, pe.payload->>'sampleNo' as sample_number,
  coalesce(jsonb_typeof(pe.payload->'late') = 'object', false) as late,
  pe.payload->'late'->>'reason' as late_reason, pe.payload->'late'->>'deviation' as deviation_number,
  case when pe.id is not null then 'PULLED'
       when (now() at time zone 'Asia/Kolkata')::date > k.due + w.days then 'OVERDUE'
       when (now() at time zone 'Asia/Kolkata')::date >= k.due - w.days then 'DUE'
       else 'NOT_YET' end as status,
  now() as read_at, greatest(s.created_at, pl.at, pe.at) as data_as_of,
  -- Added at the end (auditor cards): the pack the samples are stored in (the protocol's container closure, or the
  -- matrixing cell's own pack level when it names one) and the study's matrixing cell.
  coalesce((select mx->'levels'->>'pack' from jsonb_array_elements(coalesce(v.doc->'design'->'matrix', '[]'::jsonb)) mx
    where s.cell is not null and mx->>'cell' = s.cell and mx->'levels' ? 'pack' limit 1), v.doc->'header'->>'containerClosure') as pack,
  s.cell as matrix_cell,
  pl.payload->'chamber'->>'itemId' as chamber_master_id, pu.employee_id as pulled_by_employee_id
from stability_studies s
join master_versions v on v.id = s.protocol_version_id
cross join lateral jsonb_array_elements(coalesce(v.doc->'conditions', '[]'::jsonb)) c
cross join lateral (select coalesce((select mx->'months' from jsonb_array_elements(coalesce(v.doc->'design'->'matrix', '[]'::jsonb)) mx
  where s.cell is not null and mx->>'cell' = s.cell and mx->>'condition' = c->>'key' limit 1), c->'months', '[]'::jsonb) as months) mm
cross join lateral (select t::int as month from jsonb_array_elements_text(mm.months) t) m
cross join lateral (select (s.t0 + make_interval(months => m.month))::date as due) k
cross join lateral (select coalesce((v.doc->>'pullWindowDays')::int, 0) as days) w
left join lateral (select e.payload, e.at from stability_events e where e.study_id = s.id and e.kind = 'placed' and e.payload->>'condition' = c->>'key' order by e.id limit 1) pl on true
left join stability_events pe on pe.study_id = s.id and pe.kind = 'pulled' and pe.payload->>'condition' = c->>'key' and (pe.payload->>'month')::int = m.month
left join users pu on pu.id = pe.person_id;

create or replace view stability_excursion_v1 with (security_barrier) as
select md5('lims:stability_excursion:' || x.id)::uuid as excursion_id, x.chamber->>'code' as chamber_code, x.chamber->>'name' as chamber_name,
  x.chamber->>'itemId' as chamber_master_id, x.from_at, x.to_at,
  jsonb_array_length(x.readings) as readings,
  (select min((r->>'temperature')::numeric) from jsonb_array_elements(x.readings) r where r->>'temperature' ~ '^-?\d+(\.\d+)?$') as temperature_min,
  (select max((r->>'temperature')::numeric) from jsonb_array_elements(x.readings) r where r->>'temperature' ~ '^-?\d+(\.\d+)?$') as temperature_max,
  (select min((r->>'humidity')::numeric) from jsonb_array_elements(x.readings) r where r->>'humidity' ~ '^\d+(\.\d+)?$') as humidity_min,
  (select max((r->>'humidity')::numeric) from jsonb_array_elements(x.readings) r where r->>'humidity' ~ '^\d+(\.\d+)?$') as humidity_max,
  x.deviation as deviation_number, ru.full_name as recorded_by, x.recorded_at,
  cu.full_name as checked_by, ck.at as checked_at, au.full_name as assessed_by, ass.at as assessed_at, ass.payload->>'text' as impact_assessment,
  now() as read_at, greatest(x.recorded_at, ck.at, ass.at) as data_as_of,
  ru.employee_id as recorded_by_employee_id, cu.employee_id as checked_by_employee_id, au.employee_id as assessed_by_employee_id
from stability_excursions x
join users ru on ru.id = x.recorded_by
left join stability_excursion_events ck on ck.excursion_id = x.id and ck.kind = 'checked'
left join users cu on cu.id = ck.person_id
left join stability_excursion_events ass on ass.excursion_id = x.id and ass.kind = 'assessed'
left join users au on au.id = ass.person_id;

create or replace view result_people_v1 with (security_barrier) as
select md5('lims:result:' || s.id || ':' || (r->>'key'))::uuid as result_id, s.sample_no as sample_number, s.lot_no as lot_number,
  r->>'key' as test_key, r->>'name' as test_name, r->>'analysisNo' as analysis_number, r->>'method' as method_code,
  array(select g.printed_name from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed'
        where e.analysis_id = a.id group by g.printed_name order by min(g.signed_at)) as analysts,
  array(select u.username from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed'
        join users u on u.id = g.user_id where e.analysis_id = a.id group by u.username order by min(g.signed_at)) as analyst_logins,
  (select min(g.signed_at) from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed' where e.analysis_id = a.id) as performed_from,
  (select max(g.signed_at) from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed' where e.analysis_id = a.id) as performed_to,
  array(select g.printed_name from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'verified'
        where e.analysis_id = a.id group by g.printed_name order by min(g.signed_at)) as checkers,
  gr.printed_name as reviewed_by, gr.signed_at as reviewed_at, ru.username as reviewer_login,
  upper(d.kind) as decision, gd.printed_name as approved_by, gd.signed_at as approved_at, du.username as approver_login,
  now() as read_at, greatest(d.at, gr.signed_at) as data_as_of,
  array(select u.employee_id from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed'
        join users u on u.id = g.user_id where e.analysis_id = a.id group by u.employee_id order by min(g.signed_at)) as analyst_employee_ids,
  array(select u.employee_id from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'verified'
        join users u on u.id = g.user_id where e.analysis_id = a.id group by u.employee_id order by min(g.signed_at)) as checker_employee_ids,
  ru.employee_id as reviewer_employee_id, du.employee_id as approver_employee_id
from samples s
join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
cross join lateral jsonb_array_elements(coalesce(d.payload->'results', '[]'::jsonb)) r
left join signatures gd on gd.object_type = 'sample_event' and gd.object_id = d.id
left join users du on du.id = gd.user_id
left join analyses a on a.analysis_no = r->>'analysisNo'
left join analysis_events ae on ae.analysis_id = a.id and ae.kind = 'reviewed'
left join signatures gr on gr.object_type = 'analysis_event' and gr.object_id = ae.id
left join users ru on ru.id = gr.user_id;

create or replace view lab_item_v1 with (security_barrier) as
select md5('lims:lab_item:' || i.id)::uuid as item_id, i.item_no as item_number, i.kind, i.name,
  i.facts->>'lot' as lot, coalesce(i.facts->>'supplier', i.facts->>'source') as supplier, i.facts->>'serial' as serial,
  i.registered_at, ru.full_name as registered_by,
  dt.expiry as expiry_date, dt.retest as retest_date, op.at as opened_at, dt.use_until as use_until_after_opening,
  coalesce(q.at, st.at) as qualified_at, dt.requal as requalification_due, case when i.kind = 'working' then coalesce(q.checked, false) when i.kind = 'vs' then coalesce(st.checked, false) end as qualification_checked,
  case when i.kind = 'medium' then coalesce(gp.passed, false) and gp.checked end as growth_promotion_passed,
  least(dt.expiry, dt.retest, dt.use_until, dt.requal) as next_due,
  case when dp.id is not null then 'DISPOSED'
       when bl.kind = 'blocked' then 'BLOCKED'
       when least(dt.expiry, dt.retest, dt.use_until, dt.requal) < (now() at time zone 'Asia/Kolkata')::date then 'EXPIRED'
       when (i.kind = 'working' and not coalesce(q.checked, false)) or (i.kind = 'vs' and not coalesce(st.checked, false))
         or (i.kind = 'medium' and not (coalesce(gp.passed, false) and coalesce(gp.checked, false)))
         or (i.kind = 'culture' and coalesce((i.facts->>'passage')::int, 0) > 5) then 'NOT_QUALIFIED'
       else 'USABLE' end as status,
  bl.payload->>'reason' as blocked_reason, dp.at as disposed_at,
  now() as read_at, greatest(i.registered_at, (select max(e.at) from lab_item_events e where e.item_id = i.id)) as data_as_of,
  ru.employee_id as registered_by_employee_id
from lab_items i
join users ru on ru.id = i.registered_by
left join lateral (select e.id, e.at from lab_item_events e where e.item_id = i.id and e.kind = 'disposed' limit 1) dp on true
left join lateral (select e.kind, e.payload from lab_item_events e where e.item_id = i.id and e.kind in ('blocked', 'unblocked') order by e.id desc limit 1) bl on true
left join lateral (select e.at from lab_item_events e where e.item_id = i.id and e.kind = 'opened' order by e.id limit 1) op on true
left join lateral (select e.payload, e.at, exists (select 1 from lab_item_events k where k.item_id = i.id and k.kind = 'checked' and k.payload->>'of' = e.id::text) as checked
  from lab_item_events e where e.item_id = i.id and e.kind = 'qualified' order by e.id desc limit 1) q on true
left join lateral (select e.payload, e.at, exists (select 1 from lab_item_events k where k.item_id = i.id and k.kind = 'checked' and k.payload->>'of' = e.id::text) as checked
  from lab_item_events e where e.item_id = i.id and e.kind = 'standardised' order by e.id desc limit 1) st on true
left join lateral (select (e.payload->>'passed')::boolean as passed, exists (select 1 from lab_item_events k where k.item_id = i.id and k.kind = 'checked' and k.payload->>'of' = e.id::text) as checked
  from lab_item_events e where e.item_id = i.id and e.kind = 'growth_promotion' order by e.id desc limit 1) gp on true
left join lateral (select e.payload->>'retestOn' as d from lab_item_events e where e.item_id = i.id and e.kind = 'retest' order by e.id desc limit 1) rt on true
cross join lateral (select
  case when i.facts->>'expiry' ~ '^\d{4}-\d{2}-\d{2}$' then (i.facts->>'expiry')::date end as expiry,
  case when i.kind = 'reference' and coalesce(rt.d, i.facts->>'retestOn') ~ '^\d{4}-\d{2}-\d{2}$' then coalesce(rt.d, i.facts->>'retestOn')::date end as retest,
  case when i.kind = 'reagent' and op.at is not null and (i.facts->>'useDays') ~ '^\d+$'
    then (op.at at time zone 'Asia/Kolkata')::date + (i.facts->>'useDays')::int end as use_until,
  case when i.kind = 'working' and q.checked and q.payload->>'nextDue' ~ '^\d{4}-\d{2}-\d{2}$' then (q.payload->>'nextDue')::date
       when i.kind = 'vs' and st.checked and st.payload->>'nextDue' ~ '^\d{4}-\d{2}-\d{2}$' then (st.payload->>'nextDue')::date end as requal) dt;

create or replace view analyst_training_v1 with (security_barrier) as
select md5('lims:step_event:' || e.id)::uuid as signature_id, an.analysis_no as analysis_number, v.doc->'header'->>'code' as method_code,
  v.version_no as method_version, e.stage, e.sub, e.step, g.meaning, g.printed_name as signed_by, u.username as signer_login, g.signed_at,
  e.payload->'training'->>'code' as skill_code, e.payload->'training'->>'title' as skill_title,
  case when e.payload->'training'->>'from' = 'recruitment' then 'TIDE' else 'HAND' end as training_source,
  case when e.payload->'training'->>'trainedOn' ~ '^\d{4}-\d{2}-\d{2}' then left(e.payload->'training'->>'trainedOn', 10)::date end as trained_on,
  case when e.payload->'training'->>'validUntil' ~ '^\d{4}-\d{2}-\d{2}' then left(e.payload->'training'->>'validUntil', 10)::date end as valid_until,
  (e.payload->'training'->>'from' = 'recruitment' and (e.payload->'training'->>'validUntil' is null
    or left(e.payload->'training'->>'validUntil', 10) >= to_char(g.signed_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'))) as valid_at_signing,
  now() as read_at, g.signed_at as data_as_of,
  u.employee_id as signer_employee_id
from step_events e
join signatures g on g.object_type = 'step_event' and g.object_id = e.id
join users u on u.id = g.user_id
join analyses an on an.id = e.analysis_id
join master_versions v on v.id = an.master_version_id
where jsonb_typeof(e.payload->'training') = 'object';

-- One row per EM or water excursion (LIMS-36, LIMS-37): a reviewed result over its alert or action limit (origin RESULT,
-- recorded when its investigation was opened; em_id and sample_number link to em_v1) or an alarm in an imported daily
-- report of a monitoring system (IMPORT). status as the screen computes it (shared/engine/monitoring.ts
-- excursionStatus): TO_CONFIRM (an imported alarm waits for a second person), INVESTIGATION_TO_OPEN (action, no
-- deviation yet), DEVIATION_TO_CHECK (typed by hand, not yet checked by a second person), ISOLATES_TO_IDENTIFY, OPEN,
-- TREND_WATCH (an alert), CLOSED (QA's closure, its text). isolates: each identification as recorded (genus, species,
-- method, report, identified_at, identified_by); isolates_needed: the sampling's rule (identify) and growth say so.
create view em_excursion_v1 with (security_barrier) as
select md5('lims:em_excursion:' || x.id)::uuid as excursion_id, upper(x.origin) as origin,
  case when s.id is not null then md5('lims:em:' || s.id)::uuid end as em_id, s.sample_no as sample_number,
  i.file_name as import_file_name, i.report_date as import_report_date,
  coalesce(s.monitoring->>'planNumber', x.point->>'plan') as plan_number,
  x.point->>'code' as point_code, x.point->>'name' as point_name, upper(x.point->>'of') as point_kind, x.point->>'where' as point_where,
  case when x.point->>'of' = 'room' then coalesce(s.item->>'code', x.point->>'code') end as room_code,
  case when x.point->>'of' = 'room' then s.item->>'itemId' end as room_master_id,
  x.point->>'grade' as room_grade, x.point->>'kind' as sampling_kind, x.point->>'state' as state,
  coalesce((s.monitoring->>'takenOn')::date, i.report_date) as taken_on, nullif(s.monitoring->>'batch', '') as batch_number,
  upper(x.level) as level, x.result->>'shown' as shown,
  case when x.result->>'value' ~ '^-?\d+(\.\d+)?$' then (x.result->>'value')::numeric end as value, x.result->>'unit' as unit,
  x.result->>'limit' as limit_text, x.result->>'analysisNo' as analysis_number,
  xu.full_name as recorded_by, xu.employee_id as recorded_by_employee_id, x.recorded_at,
  cf.full_name as confirmed_by, cf.employee_id as confirmed_by_employee_id, cf.at as confirmed_at,
  dv.payload->>'number' as deviation_number, coalesce((dv.payload->>'byHand')::boolean, false) as deviation_by_hand,
  dv.full_name as deviation_recorded_by, dv.at as deviation_recorded_at,
  ck.full_name as deviation_checked_by, ck.employee_id as deviation_checked_by_employee_id, ck.at as deviation_checked_at,
  coalesce(x.point->>'identify', 'no') as identify, n.growth, n.isolates_needed,
  coalesce((select jsonb_agg(jsonb_build_object('genus', e.payload->>'genus', 'species', e.payload->>'species', 'method', e.payload->>'method',
      'report', e.payload->>'report', 'identified_at', e.at, 'identified_by', u.full_name) order by e.id)
    from em_excursion_events e join users u on u.id = e.person_id where e.excursion_id = x.id and e.kind = 'isolate'), '[]'::jsonb) as isolates,
  case when cl.id is not null then 'CLOSED'
    when x.origin = 'import' and cf.id is null then 'TO_CONFIRM'
    when x.level = 'alert' then case when n.isolates_needed and not n.identified then 'ISOLATES_TO_IDENTIFY' else 'TREND_WATCH' end
    when dv.id is null then 'INVESTIGATION_TO_OPEN'
    when coalesce((dv.payload->>'byHand')::boolean, false) and ck.id is null then 'DEVIATION_TO_CHECK'
    when n.isolates_needed and not n.identified then 'ISOLATES_TO_IDENTIFY'
    else 'OPEN' end as status,
  cl.at as closed_at, cl.full_name as closed_by, cl.employee_id as closed_by_employee_id, cl.payload->>'text' as closure_text,
  now() as read_at, greatest(x.recorded_at, (select max(e.at) from em_excursion_events e where e.excursion_id = x.id)) as data_as_of
from em_excursions x
join users xu on xu.id = x.recorded_by
left join samples s on s.id = x.sample_id
left join em_imports i on i.id = x.import_id
left join lateral (select e.id, e.at, u.full_name, u.employee_id from em_excursion_events e join users u on u.id = e.person_id
  where e.excursion_id = x.id and e.kind = 'confirmed' order by e.id limit 1) cf on true
left join lateral (select e.id, e.payload, e.at, u.full_name from em_excursion_events e join users u on u.id = e.person_id
  where e.excursion_id = x.id and e.kind = 'deviation' order by e.id desc limit 1) dv on true
left join lateral (select e.id, e.at, u.full_name, u.employee_id from em_excursion_events e join users u on u.id = e.person_id
  where e.excursion_id = x.id and e.kind = 'checked' and e.payload->>'entry' = dv.id::text order by e.id limit 1) ck on true
left join lateral (select e.id, e.payload, e.at, u.full_name, u.employee_id from em_excursion_events e join users u on u.id = e.person_id
  where e.excursion_id = x.id and e.kind = 'closed' order by e.id limit 1) cl on true
cross join lateral (select g.growth, g.growth and (x.point->>'identify' = 'any growth' or (x.point->>'identify' = 'on action' and x.level = 'action')) as isolates_needed,
    exists (select 1 from em_excursion_events e where e.excursion_id = x.id and e.kind = 'isolate') as identified
  from (select coalesce((x.result->>'growth')::boolean, false) as growth) g) n;

-- One row per EM adverse trend QC acknowledged (LIMS-36, EU Annex 1 9.11; em_trend_answers, insert-only, once per
-- trend): REPEATED_ALERTS at a point (n alert-or-action results in its last m samplings, em_plan_v1's rule),
-- ALERTS_ACROSS_A_ROOM in a week, NEW_ORGANISM (a genus and species not identified in the room in the 12 months
-- before). The trends are found when read (shared/engine/em-trends.ts) and not stored: one not yet acknowledged is not
-- here. what: the trend in words as acknowledged (its samples and levels listed); room_code, point_code,
-- sample_number (repeated alerts: the latest of them), week_of (Monday of the week) and the organism come from the
-- trend's key.
create view em_trend_review_v1 with (security_barrier) as
select md5('lims:em_trend:' || a.id)::uuid as review_id, a.key as trend_key, upper(replace(a.kind, ' ', '_')) as kind,
  coalesce(k.room, rs.item->>'code', fs.item->>'code') as room_code, coalesce(k.point, fx.point->>'code') as point_code,
  k.sample_no as sample_number, case when k.week ~ '^\d{4}-\d{2}-\d{2}$' then k.week::date end as week_of,
  fe.payload->>'genus' as genus, fe.payload->>'species' as species,
  a.what, a.reason, u.full_name as acknowledged_by, u.employee_id as acknowledged_by_employee_id, a.at as acknowledged_at,
  now() as read_at, a.at as data_as_of
from em_trend_answers a
join users u on u.id = a.person_id
cross join lateral (select substring(a.key from '^repeat:(.*):[^:]+:[^:]+$') as point, substring(a.key from '^repeat:.*:([^:]+)$') as sample_no,
  substring(a.key from '^room:(.*):[^:]+$') as room, substring(a.key from '^room:.*:([^:]+)$') as week,
  case when a.key ~ '^flora:\d+$' then substring(a.key from '^flora:(\d+)$')::bigint end as isolate_id) k
left join samples rs on rs.sample_no = k.sample_no
left join em_excursion_events fe on fe.id = k.isolate_id and fe.kind = 'isolate'
left join em_excursions fx on fx.id = fe.excursion_id
left join samples fs on fs.id = fx.sample_id;

-- One row per monitoring plan version x point x sampling (LIMS-36, LIMS-37): the plan as written and approved (a master
-- version of kind 'monitoring'; plan_state DRAFT, IN_REVIEW, APPROVED, EFFECTIVE, RETIRED; QA's approval signed with its
-- change control), each point's room (master-data id, code, name, grade as read when the plan was saved) or water
-- system, whether it is critical, what is sampled, how often (per shift: shifts_per_day times a day), in which state,
-- how much, when isolates are identified, the adverse-trend rule (adverse_n alert-or-action results in the last
-- adverse_m samplings; the grade's default when the plan sets none: A and B 2 in 3, C, D and water 3 in 5), and the
-- specification test whose limits apply: as read when the plan was saved (limit_text) and the alert and action limits
-- of that specification's version effective now (spec_version; null when none). The risk basis of the points is not
-- recorded in QLIMS.
create view em_plan_v1 with (security_barrier) as
select md5('lims:em_plan:' || v.id || ':' || (p->>'key') || ':' || (sm->>'key'))::uuid as plan_sampling_id,
  v.doc->'header'->>'number' as plan_number, v.doc->'header'->>'name' as plan_name, v.version_no as plan_version, upper(v.state) as plan_state,
  ap.payload->>'changeControl' as change_control, gap.printed_name as approved_by, gu.employee_id as approved_by_employee_id, ap.at as approved_at,
  ef.at as effective_at, rt.at as retired_at, coalesce((v.doc->'header'->>'shifts')::int, 3) as shifts_per_day,
  p->>'key' as point_key, p->>'code' as point_code, p->>'name' as point_name, upper(p->>'of') as point_kind,
  p->'room'->>'itemId' as room_master_id, p->'room'->>'code' as room_code, p->'room'->>'name' as room_name, p->'room'->>'grade' as room_grade,
  p->>'system' as water_system, coalesce((p->>'critical')::boolean, false) as critical,
  sm->>'key' as sampling_key, sm->>'kind' as sampling_kind, sm->>'state' as state, sm->>'frequency' as frequency, sm->>'quantity' as quantity,
  coalesce(sm->>'identify', 'on action') as identify,
  coalesce((sm->'adverse'->>'n')::int, case when p->'room'->>'grade' in ('A', 'B') then 2 else 3 end) as adverse_n,
  coalesce((sm->'adverse'->>'m')::int, case when p->'room'->>'grade' in ('A', 'B') then 3 else 5 end) as adverse_m,
  sm->'spec'->>'number' as spec_number, sm->'spec'->>'testName' as test_name, sm->'spec'->>'method' as method, sm->'spec'->>'limit' as limit_text,
  sx.version_no as spec_version, sx.t->'limit'->>'alertHigh' as alert_limit, sx.t->'limit'->>'high' as action_limit, sx.t->'limit'->>'unit' as limit_unit,
  now() as read_at, greatest(v.created_at, ap.at, ef.at, rt.at) as data_as_of
from master_versions v
cross join lateral jsonb_array_elements(coalesce(v.doc->'points', '[]'::jsonb)) p
cross join lateral jsonb_array_elements(coalesce(p->'samplings', '[]'::jsonb)) sm
left join master_events ap on ap.version_id = v.id and ap.kind = 'approved'
left join signatures gap on gap.object_type = 'master_event' and gap.object_id = ap.id
left join users gu on gu.id = gap.user_id
left join master_events ef on ef.version_id = v.id and ef.kind = 'effective'
left join master_events rt on rt.version_id = v.id and rt.kind = 'retired'
left join lateral (select x.version_no, t from master_versions x cross join lateral jsonb_array_elements(x.doc->'tests') t
  where x.kind = 'spec' and x.state = 'effective' and x.master_id = (sm->'spec'->>'masterId')::bigint and t->>'key' = sm->'spec'->>'testKey' limit 1) sx on true
where v.kind = 'monitoring';

-- One row per method validation, verification or transfer report (LIMS-02, LIMS-04; method_reports): the method and
-- version it is on, the analyses of validation worksheets it covers, the characteristics found (met or not) and those
-- ICH Q2 asks that are missing, the conclusion, who prepared (signed), reviewed (QC) and approved (QA) it, and status
-- TO_REVIEW, TO_APPROVE (a validation done outside QLIMS goes straight to QA) or APPROVED. A method version may be used
-- once an approved report met for it or an earlier version exists (shared/engine/method-validation.ts methodUse).
create view method_report_v1 with (security_barrier) as
select md5('lims:method_report:' || r.id)::uuid as report_id, r.report_no as report_number, upper(r.kind) as kind, r.outside,
  v.doc->'header'->>'code' as method_code, v.doc->'header'->>'name' as method_name, coalesce(v.doc->'header'->>'origin', 'in-house') as method_origin,
  r.method_version_no as method_version, r.test_type, r.reference, r.sending_lab, r.receiving_lab,
  array(select a.analysis_no from analyses a where a.id = any(r.analysis_ids) order by a.id) as analysis_numbers,
  coalesce((select jsonb_agg(jsonb_build_object('characteristic', c->>'characteristic', 'met', (c->>'met')::boolean))
    from jsonb_array_elements(r.outputs->'characteristics') c), '[]'::jsonb) as characteristics,
  array(select jsonb_array_elements_text(coalesce(r.outputs->'missing', '[]'::jsonb))) as missing_characteristics,
  upper(replace(r.conclusion, ' ', '_')) as conclusion, r.outputs->>'why' as conclusion_text, r.remarks,
  coalesce(gp.printed_name, pu.full_name) as prepared_by, coalesce(gpu.employee_id, pu.employee_id) as prepared_by_employee_id, r.at as prepared_at,
  coalesce(grv.printed_name, rvu.full_name) as reviewed_by, rvu.employee_id as reviewed_by_employee_id, rv.at as reviewed_at,
  coalesce(gap.printed_name, apu.full_name) as approved_by, apu.employee_id as approved_by_employee_id, ap.at as approved_at,
  case when ap.id is not null then 'APPROVED' when r.outside or rv.id is not null then 'TO_APPROVE' else 'TO_REVIEW' end as status,
  now() as read_at, greatest(r.at, rv.at, ap.at) as data_as_of
from method_reports r
join master_versions v on v.id = r.method_version_id
join users pu on pu.id = r.person_id
left join signatures gp on gp.object_type = 'method_report' and gp.object_id = r.id and gp.meaning = 'prepared'
left join users gpu on gpu.id = gp.user_id
left join method_report_events rv on rv.report_id = r.id and rv.kind = 'reviewed'
left join users rvu on rvu.id = rv.person_id
left join signatures grv on grv.object_type = 'method_report_event' and grv.object_id = rv.id
left join method_report_events ap on ap.report_id = r.id and ap.kind = 'approved'
left join users apu on apu.id = ap.person_id
left join signatures gap on gap.object_type = 'method_report_event' and gap.object_id = ap.id;

-- One row per reserve (retention) sample (LIMS-30; reserve_samples): the release sample, lot or batch and specification
-- it was kept from, the quantity the specification asks (required_quantity), how much was kept and is left, where, the
-- keeping rule (expiry: 1 year after the expiry date; distribution: 3 years after complete distribution; starting
-- material: 2 years after release), the date it counts from (keep_from, typed from the batch record or MMS) and
-- kept_until; the yearly visual inspections, each withdrawal with its second-person check, the destruction; status as
-- shared/engine/reserve.ts computes it: DESTROYED, BELOW_REQUIRED_QUANTITY, VISUAL_INSPECTION_OVERDUE (plant date), KEPT.
-- The storage condition is not recorded (the location only).
create view reserve_sample_v1 with (security_barrier) as
select md5('lims:reserve:' || r.id)::uuid as reserve_id, s.sample_no as sample_number, upper(s.item->>'of') as item_kind,
  s.item->>'itemId' as item_master_id, s.item->>'code' as item_code, s.item->>'name' as item_name, s.lot_no as lot_number,
  v.doc->'header'->>'number' as spec_number, v.doc->'header'->>'type' as spec_type, v.doc->'header'->>'reserveQuantity' as required_quantity,
  r.amount as amount_logged, r.unit, r.amount - w.withdrawn as amount_left, r.location, r.rule as keep_rule, r.from_date as keep_from, r.kept_until,
  lu.full_name as logged_by, lu.employee_id as logged_by_employee_id, r.logged_at,
  ins.n as inspections, ins.last_at as last_inspected_at, ins.finding as last_inspection_finding, ins.reason as last_inspection_reason, k.inspection_due,
  w.list as withdrawals,
  ds.at as destroyed_at, ds.full_name as destroyed_by, ds.employee_id as destroyed_by_employee_id, ds.payload->>'reason' as destruction_reason,
  dsc.full_name as destruction_checked_by, dsc.at as destruction_checked_at,
  exists (select 1 from reserve_sample_events e where e.reserve_id = r.id and e.kind in ('withdrawn', 'destroyed')
    and not exists (select 1 from reserve_sample_events c where c.reserve_id = r.id and c.kind = 'checked' and c.payload->>'of' = e.id::text)) as waiting_check,
  case when ds.id is not null then 'DESTROYED'
    when q.amount is not null and (lower(trim(r.unit)) <> lower(q.unit) or r.amount - w.withdrawn < q.amount) then 'BELOW_REQUIRED_QUANTITY'
    when k.inspection_due < (now() at time zone 'Asia/Kolkata')::date then 'VISUAL_INSPECTION_OVERDUE'
    else 'KEPT' end as status,
  now() as read_at, greatest(r.logged_at, (select max(e.at) from reserve_sample_events e where e.reserve_id = r.id)) as data_as_of
from reserve_samples r
join samples s on s.id = r.sample_id
join master_versions v on v.id = s.spec_version_id
join users lu on lu.id = r.logged_by
cross join lateral (select coalesce(sum(case when e.payload->>'amount' ~ '^\d+(\.\d+)?$' then (e.payload->>'amount')::numeric end), 0) as withdrawn,
    coalesce(jsonb_agg(jsonb_build_object('amount', e.payload->>'amount', 'reason', e.payload->>'reason', 'withdrawn_at', e.at, 'withdrawn_by', u.full_name,
      'checked_by', cu.full_name, 'checked_at', c.at) order by e.id), '[]'::jsonb) as list
  from reserve_sample_events e join users u on u.id = e.person_id
  left join reserve_sample_events c on c.reserve_id = e.reserve_id and c.kind = 'checked' and c.payload->>'of' = e.id::text
  left join users cu on cu.id = c.person_id
  where e.reserve_id = r.id and e.kind = 'withdrawn') w
cross join lateral (select count(*)::int as n, max(e.at) as last_at,
    (array_agg(e.payload->>'finding' order by e.id desc))[1] as finding, (array_agg(e.payload->>'reason' order by e.id desc))[1] as reason
  from reserve_sample_events e where e.reserve_id = r.id and e.kind = 'inspected') ins
cross join lateral (select ((coalesce(ins.last_at, r.logged_at) at time zone 'Asia/Kolkata')::date + interval '1 year')::date as inspection_due) k
left join lateral (select e.id, e.payload, e.at, u.full_name, u.employee_id from reserve_sample_events e join users u on u.id = e.person_id
  where e.reserve_id = r.id and e.kind = 'destroyed' limit 1) ds on true
left join lateral (select u.full_name, c.at from reserve_sample_events c join users u on u.id = c.person_id
  where c.reserve_id = r.id and c.kind = 'checked' and c.payload->>'of' = ds.id::text limit 1) dsc on true
cross join lateral (select case when v.doc->'header'->>'reserveQuantity' ~ '^\s*\d+(\.\d+)?\s*\S' then substring(v.doc->'header'->>'reserveQuantity' from '^\s*(\d+(?:\.\d+)?)')::numeric end as amount,
  lower(trim(substring(v.doc->'header'->>'reserveQuantity' from '^\s*\d+(?:\.\d+)?\s*(\S.*)$'))) as unit) q;

revoke all on em_excursion_v1, em_trend_review_v1, em_plan_v1, method_report_v1, reserve_sample_v1 from public;
revoke all on em_v1, trend_v1, sample_v1, result_v1, coa_v1, oos_investigation_v1, stability_pull_v1, stability_excursion_v1, result_people_v1,
  lab_item_v1, analyst_training_v1 from public;

reset search_path;
