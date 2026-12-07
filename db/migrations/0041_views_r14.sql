-- Round r14 (release 1.28.39, 7 Dec 2026). As 0038 to 0040: computed from the insert-only records when read, columns
-- only ever added at the end, no new view.
-- P-18: a result's analysis number is a list ("LA2600011, LA2600012") when an identity test is done container by
-- container (testStates joins them with ', '). result_people_v1 joined the analyses with "=", so such a result had no
-- analysts, checkers or reviewer; now every analysis listed counts. It also names an outside (contract) lab's result's
-- second check (outside_result_checks), at its end. trend_v1's oos_number had the same "=" join (an OOS of one
-- container's identity was missed) and missed an outside lab's OOS: fixed, no column changed.
-- Auditor round 4: stability_v1 gains `pack` (container_closure was there: the protocol's; pack is the matrixing cell's
-- own pack where it names one, as stability_pull_v1); lab_item_use_v1 gains the item's qualification at the time of use.
-- Reviewed and right as they are (P-18): stability_v1 (study id = any(evaluation's study ids, bigint[])),
-- method_report_v1 (analysis id = any(bigint[])), oos_v1 and oos_investigation_v1 (ids), em_v1 and em_excursion_v1 (one
-- test key), em_trend_review_v1 (one sample number from the trend's key), trend_v1's OOT answer (it keeps the result's
-- analysis number as written, list and all), instrument_use_v1 (like '%balance%' on one equipment type, not a list).

do $$
declare
  base text := current_schema();
  rep text := case when current_schema() = 'public' then 'report' else current_schema() || '_report' end;
begin
  perform set_config('search_path', format('%I, %I', rep, base), true);
end $$;

create or replace view result_people_v1 with (security_barrier) as
select md5('lims:result:' || s.id || ':' || (r->>'key'))::uuid as result_id, s.sample_no as sample_number, s.lot_no as lot_number,
  r->>'key' as test_key, r->>'name' as test_name, r->>'analysisNo' as analysis_number, r->>'method' as method_code,
  array(select g.printed_name from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed'
        where e.analysis_id = any(an.ids) group by g.printed_name order by min(g.signed_at)) as analysts,
  array(select u.username from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed'
        join users u on u.id = g.user_id where e.analysis_id = any(an.ids) group by u.username order by min(g.signed_at)) as analyst_logins,
  (select min(g.signed_at) from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed' where e.analysis_id = any(an.ids)) as performed_from,
  (select max(g.signed_at) from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed' where e.analysis_id = any(an.ids)) as performed_to,
  array(select g.printed_name from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'verified'
        where e.analysis_id = any(an.ids) group by g.printed_name order by min(g.signed_at)) as checkers,
  rv.printed_name as reviewed_by, rv.signed_at as reviewed_at, rv.username as reviewer_login,
  upper(d.kind) as decision, gd.printed_name as approved_by, gd.signed_at as approved_at, du.username as approver_login,
  now() as read_at, greatest(d.at, rv.signed_at, xc.at) as data_as_of,
  array(select u.employee_id from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'performed'
        join users u on u.id = g.user_id where e.analysis_id = any(an.ids) group by u.employee_id order by min(g.signed_at)) as analyst_employee_ids,
  array(select u.employee_id from step_events e join signatures g on g.object_type = 'step_event' and g.object_id = e.id and g.meaning = 'verified'
        join users u on u.id = g.user_id where e.analysis_id = any(an.ids) group by u.employee_id order by min(g.signed_at)) as checker_employee_ids,
  rv.employee_id as reviewer_employee_id, du.employee_id as approver_employee_id,
  -- Added at the end (P-18): every reviewer of the analyses listed (reviewed_by is the latest), and an outside lab's
  -- result: the lab, its report, who typed it and the second person's check (who, when; for a supplier's certificate,
  -- that it holds the required fields).
  array(select g.printed_name from analysis_events ae join signatures g on g.object_type = 'analysis_event' and g.object_id = ae.id
        where ae.analysis_id = any(an.ids) and ae.kind = 'reviewed' group by g.printed_name order by min(g.signed_at)) as reviewers,
  array(select u.employee_id from analysis_events ae join signatures g on g.object_type = 'analysis_event' and g.object_id = ae.id join users u on u.id = g.user_id
        where ae.analysis_id = any(an.ids) and ae.kind = 'reviewed' group by u.employee_id order by min(g.signed_at)) as reviewer_employee_ids,
  x.lab as outside_lab, x.report_no as outside_report_number, xu.full_name as outside_entered_by, x.entered_at as outside_entered_at,
  xcu.full_name as outside_checked_by, xc.at as outside_checked_at, xcu.username as outside_checker_login, xcu.employee_id as outside_checker_employee_id,
  case when x.certificate then xc.certificate_fields end as outside_certificate_fields_checked
from samples s
join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
cross join lateral jsonb_array_elements(coalesce(d.payload->'results', '[]'::jsonb)) r
left join signatures gd on gd.object_type = 'sample_event' and gd.object_id = d.id
left join users du on du.id = gd.user_id
-- The analyses of the result: one number, or several joined with ', ' (an identity test container by container).
cross join lateral (select array(select a.id from analyses a where not (r ? 'outsideLab')
  and a.analysis_no = any(regexp_split_to_array(r->>'analysisNo', '\s*,\s*'))) as ids) an
left join lateral (select g.printed_name, g.signed_at, u.username, u.employee_id from analysis_events ae
  join signatures g on g.object_type = 'analysis_event' and g.object_id = ae.id join users u on u.id = g.user_id
  where ae.analysis_id = any(an.ids) and ae.kind = 'reviewed' order by g.signed_at desc limit 1) rv on true
-- An outside lab's result: its report number stands in place of the analysis number (the same report file preferred).
left join lateral (select o.* from outside_results o where r ? 'outsideLab' and o.sample_id = s.id and o.test_key = r->>'key' and o.report_no = r->>'analysisNo'
  order by (o.sha256 = r->'report'->>'sha256') desc nulls last, o.id desc limit 1) x on true
left join users xu on xu.id = x.entered_by
left join outside_result_checks xc on xc.result_id = x.id
left join users xcu on xcu.id = xc.person_id;

create or replace view trend_v1 with (security_barrier) as
select md5('lims:trend:' || s.id || ':' || (r->>'key'))::uuid as trend_id, s.sample_no as sample_number, s.purpose,
  upper(s.item->>'of') as item_kind, s.item->>'itemId' as item_master_id, s.item->>'code' as item_code, s.item->>'name' as item_name,
  s.lot_no as lot_number, s.monitoring->>'pointCode' as point_code, s.stability->>'studyNo' as study_number,
  (s.stability->>'month')::int as time_point_months, s.stability->>'label' as condition,
  (v.doc->'header'->>'number') || ':' || (r->>'key') as test_key, r->>'name' as test_name, nullif(r->>'value', '')::numeric as value, r->>'unit' as unit, r->>'reported' as reported,
  r->>'limit' as limit_text, lim->>'low' as limit_low, lim->>'high' as limit_high,
  case when (r->>'pass')::boolean is true then 'PASS' when (r->>'pass')::boolean is false then 'FAIL' end as result_status,
  r->>'method' as method_code, r->>'analysisNo' as analysis_number,
  (select o.oos_no from oos o left join analyses a on a.id = o.analysis_id left join outside_results x on x.id = o.outside_result_id
     where o.sample_id = s.id and o.test_key = r->>'key'
       and (a.analysis_no = any(regexp_split_to_array(r->>'analysisNo', '\s*,\s*')) or x.report_no = r->>'analysisNo') order by o.id limit 1) as oos_number,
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

create or replace view stability_v1 with (security_barrier) as
select md5('lims:stability:' || s.id)::uuid as study_id, s.study_no as study_number,
  upper(s.item->>'of') as item_kind, s.item->>'itemId' as item_master_id, s.item->>'code' as item_code, s.item->>'name' as item_name,
  s.lot_no as batch_number, v.doc->'header'->>'number' as protocol_number, v.version_no as protocol_version, v.doc->'header'->>'purpose' as purpose,
  v.doc->'header'->>'containerClosure' as container_closure,
  array(select (case when c->>'code' = 'other' then coalesce(c->>'other', 'other') else c->>'code' end) || ' ' || (c->>'role') from jsonb_array_elements(v.doc->'conditions') c) as conditions,
  s.t0 as placed_on, p.last_month as last_time_point_months,
  case when p.pulled >= coalesce(n.total, 0) then 'COMPLETE' else 'ON_STUDY' end as status,
  case when e.kind = 'shelf life' then e.months end as shelf_life_months,
  case when e.kind = 'retest period' then e.months end as retest_period_months,
  e.condition as evaluation_condition, g.signed_at as evaluation_signed_at,
  now() as read_at, greatest(s.created_at, p.last_at, g.signed_at) as data_as_of,
  -- Added at the end (auditor round 4): the pack the study covers, as stability_pull_v1.pack.
  coalesce((select mx->'levels'->>'pack' from jsonb_array_elements(coalesce(v.doc->'design'->'matrix', '[]'::jsonb)) mx
    where s.cell is not null and mx->>'cell' = s.cell and mx->'levels' ? 'pack' limit 1), v.doc->'header'->>'containerClosure') as pack
from stability_studies s
join master_versions v on v.id = s.protocol_version_id
left join lateral (select count(*)::int as pulled, max((x.payload->>'month')::int) as last_month, max(x.at) as last_at
  from stability_events x where x.study_id = s.id and x.kind = 'pulled') p on true
left join lateral (select sum(coalesce(
    (select jsonb_array_length(m->'months') from jsonb_array_elements(v.doc->'design'->'matrix') m where m->>'cell' = s.cell and m->>'condition' = c->>'key' limit 1),
    jsonb_array_length(c->'months')))::int as total
  from jsonb_array_elements(v.doc->'conditions') c) n on true
left join lateral (select x.id, x.kind, x.months, x.condition from stability_evaluations x where s.id = any(x.study_ids) order by x.id desc limit 1) e on true
left join signatures g on g.object_type = 'stability_evaluation' and g.object_id = e.id;

create or replace view lab_item_use_v1 with (security_barrier) as
select md5('lims:lab_item_use:' || e.id || ':' || f.key)::uuid as use_id, an.analysis_no as analysis_number,
  v.doc->'header'->>'code' as method_code, v.version_no as method_version, s.sample_no as sample_number, s.lot_no as lot_number,
  e.stage, e.sub, e.step, e.round, (v.doc->'stages'->e.stage->>'name') || ' › ' || coalesce(nullif(v.doc->'stages'->e.stage->'steps'->e.step->>'name', ''),
    v.doc->'stages'->e.stage->'steps'->e.step->>'key') as step_name, f.key as field_key,
  md5('lims:lab_item:' || i.id)::uuid as lab_item_id, i.item_no as lab_item_number, i.kind as lab_item_kind, i.name as lab_item_name,
  i.facts->>'lot' as lab_item_lot, i.facts->>'serial' as lab_item_serial,
  e.at as recorded_at, u.full_name as recorded_by, u.employee_id as recorded_by_employee_id, (e.kind = 'corrected') as corrected,
  not exists (select 1 from step_events l where l.analysis_id = e.analysis_id and l.stage = e.stage and l.sub = e.sub and l.step = e.step
    and l.round = e.round and l.id > e.id and l.kind in ('value', 'corrected') and l.payload->'values' ? f.key) as current,
  now() as read_at, e.at as data_as_of,
  -- Added at the end (auditor round 4): the item's latest qualification (working standard) or standardisation (VS)
  -- recorded before this use, and whether a second person had checked it by then (null for other kinds).
  qu.at as qualified_at_use, case when i.kind in ('working', 'vs') then coalesce(qu.checked, false) end as qualification_checked_at_use
from step_events e
cross join lateral jsonb_each(case when jsonb_typeof(e.payload->'values') = 'object' then e.payload->'values' else '{}'::jsonb end) f
join lab_items i on jsonb_typeof(f.value) = 'object' and f.value->>'itemId' ~ '^lab:[0-9]{1,18}$' and i.id = substring(f.value->>'itemId' from 5)::bigint
join analyses an on an.id = e.analysis_id
join master_versions v on v.id = an.master_version_id
left join samples s on s.id = an.sample_id
left join users u on u.id = e.person_id
left join lateral (select q.at, exists (select 1 from lab_item_events k where k.item_id = i.id and k.kind = 'checked' and k.payload->>'of' = q.id::text and k.at <= e.at) as checked
  from lab_item_events q where q.item_id = i.id and q.kind in ('qualified', 'standardised') and q.at <= e.at order by q.id desc limit 1) qu on true
where e.kind in ('value', 'corrected');

reset search_path;
