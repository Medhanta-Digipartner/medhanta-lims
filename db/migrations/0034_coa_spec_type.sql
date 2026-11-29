-- coa_v1 gains spec_type at its end: the type of the specification the sample was tested against, as written in its
-- header ('Finished product', 'Raw material', 'Active substance', 'In-process', ...). An in-process report (purpose
-- 'in_process', request_id set) is always on an 'In-process' specification; a release sample registered on one before
-- registration refused it (e2e 30 Nov 2026) shows here as purpose 'release' with spec_type 'In-process', so TrueBatch's
-- QC approval can refuse it. The columns before it are unchanged (a published view only ever grows at its end).
do $$
declare
  base text := current_schema();
  rep text := case when current_schema() = 'public' then 'report' else current_schema() || '_report' end;
begin
  perform set_config('search_path', format('%I, %I', rep, base), true);
end $$;

create or replace view coa_v1 with (security_barrier) as
select md5('lims:sample:' || s.id)::uuid as coa_id, d.payload->>'coaNo' as coa_number, s.sample_no as sample_number,
  s.lot_no as lot_number, upper(s.item->>'of') as item_kind, s.item->>'itemId' as item_master_id, s.item->>'code' as item_code,
  s.item->>'name' as item_name, s.purpose, upper(d.kind) as decision, d.at as decided_at,
  (select g.printed_name from signatures g where g.object_type = 'sample_event' and g.object_id = d.id limit 1) as decided_by,
  v.doc->'header'->>'number' as spec_number, v.version_no as spec_version, d.payload->>'reason' as reason,
  now() as read_at, d.at as data_as_of, s.request->>'requestId' as request_id,
  v.doc->'header'->>'type' as spec_type
from samples s
join sample_events d on d.sample_id = s.id and d.kind in ('approved', 'rejected')
join master_versions v on v.id = s.spec_version_id;

revoke all on coa_v1 from public;
