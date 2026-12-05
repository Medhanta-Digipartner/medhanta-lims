-- Read-only views for the automated GMP auditor (owner approved, relayed by the lead, 5 Dec 2026). The auditor is one
-- more reader: on the platform its login is granted only the views it reads, by the platform link switch. Each view is
-- computed from the insert-only records when read (nothing stored), like the views before it; ids md5('lims:...'). Names
-- are the printed names of e-signatures (as signed) or the person's full name; logins only where TIDE keys training by
-- them. Columns may be added at the end later, never removed or renamed.
--   oos_investigation_v1  one row per OOS: phase I, its review, phase II deviation, QA's conclusion, retests
--   stability_pull_v1     one row per study x condition x time point: due, window, pulled, late reason and deviation
--   stability_excursion_v1 one row per chamber excursion: period, readings range, deviation, check and impact
--   result_people_v1      one row per published result (result_v1's result_id): analysts, checkers, reviewer, approver
--   lab_item_v1           one row per lab item (standards, reagents, solutions, columns, media, cultures): dates, status
--   analyst_training_v1   one row per signed step that needed training: the skill and the training recorded at signing

do $$
declare
  base text := current_schema();
  rep text := case when current_schema() = 'public' then 'report' else current_schema() || '_report' end;
begin
  perform set_config('search_path', format('%I, %I', rep, base), true);
end $$;

-- status as oos_v1 (OPEN, CONFIRMED, INVALIDATED). phase1_*: the analyst's signed phase I conclusion (lab error found,
-- its cause); phase1_reviewed_*: the supervisor's signed review (null if the latest review step was a return);
-- phase1_returns: how often phase I was returned. conclusion_*: QA's conclusion (reason, the cause of an invalidation),
-- qa_approved_*: its e-signature ('oos_approved'). retest_analysis_numbers: the retests started (their results are in
-- result_v1 by analysis_number). batch_number as oos_v1.
create view oos_investigation_v1 with (security_barrier) as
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
    from oos_events e join users u on u.id = e.person_id where e.oos_id = o.id and e.kind = 'retest'), '[]'::jsonb) as retests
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
left join lateral (select e.payload from oos_events e where e.oos_id = o.id and e.kind = 'phase2' order by e.id desc limit 1) d on true;

-- The schedule as shared/engine/stability.ts computes it: each condition's time points (a matrixing cell's own, when the
-- study is that cell), due T0 + months (the 31st becomes the month's last day), the window +/- pullWindowDays. status:
-- PULLED, OVERDUE (window closed, not pulled), DUE (window open), NOT_YET, by today's plant date (IST). late: the pull
-- was made late, with late_reason and its deviation_number (LIMS-28).
create view stability_pull_v1 with (security_barrier) as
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
  s.cell as matrix_cell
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

-- A chamber excursion as QC entered it (plan 2b-2): the period, the range of the readings, the deviation, the second
-- person's check and QC's impact assessment. The studies in the chamber then: stability_pull_v1 by chamber_code.
create view stability_excursion_v1 with (security_barrier) as
select md5('lims:stability_excursion:' || x.id)::uuid as excursion_id, x.chamber->>'code' as chamber_code, x.chamber->>'name' as chamber_name,
  x.chamber->>'itemId' as chamber_master_id, x.from_at, x.to_at,
  jsonb_array_length(x.readings) as readings,
  (select min((r->>'temperature')::numeric) from jsonb_array_elements(x.readings) r where r->>'temperature' ~ '^-?\d+(\.\d+)?$') as temperature_min,
  (select max((r->>'temperature')::numeric) from jsonb_array_elements(x.readings) r where r->>'temperature' ~ '^-?\d+(\.\d+)?$') as temperature_max,
  (select min((r->>'humidity')::numeric) from jsonb_array_elements(x.readings) r where r->>'humidity' ~ '^\d+(\.\d+)?$') as humidity_min,
  (select max((r->>'humidity')::numeric) from jsonb_array_elements(x.readings) r where r->>'humidity' ~ '^\d+(\.\d+)?$') as humidity_max,
  x.deviation as deviation_number, ru.full_name as recorded_by, x.recorded_at,
  cu.full_name as checked_by, ck.at as checked_at, au.full_name as assessed_by, ass.at as assessed_at, ass.payload->>'text' as impact_assessment,
  now() as read_at, greatest(x.recorded_at, ck.at, ass.at) as data_as_of
from stability_excursions x
join users ru on ru.id = x.recorded_by
left join stability_excursion_events ck on ck.excursion_id = x.id and ck.kind = 'checked'
left join users cu on cu.id = ck.person_id
left join stability_excursion_events ass on ass.excursion_id = x.id and ass.kind = 'assessed'
left join users au on au.id = ass.person_id;

-- Who did what for each result of result_v1 (same result_id): the analysis that gave it (analysis_number), the people
-- who signed its steps as performed (analysts) and as checked (checkers, 'verified'), the second person's review of
-- the analysis ('reviewed') and QC's decision on the sample ('qc_approved' or 'rejected'). An outside lab's result has
-- no analysis: those columns are empty. *_logins: the same people by login, to match TIDE's training_v1.
create view result_people_v1 with (security_barrier) as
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
  now() as read_at, greatest(d.at, gr.signed_at) as data_as_of
from samples s
join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
cross join lateral jsonb_array_elements(coalesce(d.payload->'results', '[]'::jsonb)) r
left join signatures gd on gd.object_type = 'sample_event' and gd.object_id = d.id
left join users du on du.id = gd.user_id
left join analyses a on a.analysis_no = r->>'analysisNo'
left join analysis_events ae on ae.analysis_id = a.id and ae.kind = 'reviewed'
left join signatures gr on gr.object_type = 'analysis_event' and gr.object_id = ae.id
left join users ru on ru.id = gr.user_id;

-- A lab item and its dates as shared/engine/items.ts reads them: expiry (or use-by), the retest date of a reference
-- standard (its latest retest entry, else as received), the end of a reagent's use period after opening, the next
-- re-qualification (working standard) or standardisation (volumetric solution) of the latest checked entry; next_due
-- is the first of them. status, first that applies: DISPOSED (a column: retired), BLOCKED, EXPIRED (a date above is
-- past, plant date), NOT_QUALIFIED (no checked qualification / standardisation, a growth promotion not passed and
-- checked, a culture beyond 5 passages), USABLE.
create view lab_item_v1 with (security_barrier) as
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
  now() as read_at, greatest(i.registered_at, (select max(e.at) from lab_item_events e where e.item_id = i.id)) as data_as_of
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

-- Only trained people sign (owner, 17 Nov 2026): a step that names a TIDE skill records, with its signature, the
-- signer's training as TIDE answered (or ticked by hand while TIDE was not reachable). One row per such signature:
-- the analysis and method, the step, the signer, the skill, where the training came from (TIDE or HAND), its dates,
-- and whether it was valid on the plant date of signing.
create view analyst_training_v1 with (security_barrier) as
select md5('lims:step_event:' || e.id)::uuid as signature_id, an.analysis_no as analysis_number, v.doc->'header'->>'code' as method_code,
  v.version_no as method_version, e.stage, e.sub, e.step, g.meaning, g.printed_name as signed_by, u.username as signer_login, g.signed_at,
  e.payload->'training'->>'code' as skill_code, e.payload->'training'->>'title' as skill_title,
  case when e.payload->'training'->>'from' = 'recruitment' then 'TIDE' else 'HAND' end as training_source,
  case when e.payload->'training'->>'trainedOn' ~ '^\d{4}-\d{2}-\d{2}' then left(e.payload->'training'->>'trainedOn', 10)::date end as trained_on,
  case when e.payload->'training'->>'validUntil' ~ '^\d{4}-\d{2}-\d{2}' then left(e.payload->'training'->>'validUntil', 10)::date end as valid_until,
  (e.payload->'training'->>'from' = 'recruitment' and (e.payload->'training'->>'validUntil' is null
    or left(e.payload->'training'->>'validUntil', 10) >= to_char(g.signed_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'))) as valid_at_signing,
  now() as read_at, g.signed_at as data_as_of
from step_events e
join signatures g on g.object_type = 'step_event' and g.object_id = e.id
join users u on u.id = g.user_id
join analyses an on an.id = e.analysis_id
join master_versions v on v.id = an.master_version_id
where jsonb_typeof(e.payload->'training') = 'object';

revoke all on oos_investigation_v1, stability_pull_v1, stability_excursion_v1, result_people_v1, lab_item_v1, analyst_training_v1 from public;

reset search_path;
