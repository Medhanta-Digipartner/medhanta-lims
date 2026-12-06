-- Read-only view for the automated GMP auditor, round 3 (lead, 6 Dec 2026). As 0038 and 0039: computed from the
-- insert-only records when read (nothing stored), ids md5('lims:...'), columns only ever added at the end. New:
--   lab_item_use_v1   one row per lab item (reference or working standard, reagent, solution, VS, column, medium,
--                     culture) recorded in an analysis step: which item and lot each analysis used (LIMS-14 look-back)
-- An item is recorded in a worksheet field picked from the inventory (its value { itemId: 'lab:<id>', ... }); a later
-- value or correction of the same field in the same step instance replaces it on the screens, the first stays here
-- with current = false (corrected: the row's event was a correction). lab_item_id is lab_item_v1.item_id (expiry,
-- status, qualification there). step_name: the stage and step as the master names them (as instrument_use_v1).

do $$
declare
  base text := current_schema();
  rep text := case when current_schema() = 'public' then 'report' else current_schema() || '_report' end;
begin
  perform set_config('search_path', format('%I, %I', rep, base), true);
end $$;

create view lab_item_use_v1 with (security_barrier) as
select md5('lims:lab_item_use:' || e.id || ':' || f.key)::uuid as use_id, an.analysis_no as analysis_number,
  v.doc->'header'->>'code' as method_code, v.version_no as method_version, s.sample_no as sample_number, s.lot_no as lot_number,
  e.stage, e.sub, e.step, e.round, (v.doc->'stages'->e.stage->>'name') || ' › ' || coalesce(nullif(v.doc->'stages'->e.stage->'steps'->e.step->>'name', ''),
    v.doc->'stages'->e.stage->'steps'->e.step->>'key') as step_name, f.key as field_key,
  md5('lims:lab_item:' || i.id)::uuid as lab_item_id, i.item_no as lab_item_number, i.kind as lab_item_kind, i.name as lab_item_name,
  i.facts->>'lot' as lab_item_lot, i.facts->>'serial' as lab_item_serial,
  e.at as recorded_at, u.full_name as recorded_by, u.employee_id as recorded_by_employee_id, (e.kind = 'corrected') as corrected,
  not exists (select 1 from step_events l where l.analysis_id = e.analysis_id and l.stage = e.stage and l.sub = e.sub and l.step = e.step
    and l.round = e.round and l.id > e.id and l.kind in ('value', 'corrected') and l.payload->'values' ? f.key) as current,
  now() as read_at, e.at as data_as_of
from step_events e
cross join lateral jsonb_each(case when jsonb_typeof(e.payload->'values') = 'object' then e.payload->'values' else '{}'::jsonb end) f
join lab_items i on jsonb_typeof(f.value) = 'object' and f.value->>'itemId' ~ '^lab:[0-9]{1,18}$' and i.id = substring(f.value->>'itemId' from 5)::bigint
join analyses an on an.id = e.analysis_id
join master_versions v on v.id = an.master_version_id
left join samples s on s.id = an.sample_id
left join users u on u.id = e.person_id
where e.kind in ('value', 'corrected');

revoke all on lab_item_use_v1 from public;
comment on view lab_item_use_v1 is 'One row per lab item (standard, reagent, solution, VS, column, medium, culture) recorded in an analysis step: analysis, sample and lot tested, step, the item and its lot, who recorded it and when; current = false when a later value or correction of the same field replaced it.';

reset search_path;
