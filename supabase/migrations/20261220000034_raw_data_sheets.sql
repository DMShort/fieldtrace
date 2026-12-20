-- Raw data sheets are part of the Raw data module.
--
-- A raw data sheet is the technician's on-the-job worksheet: the official
-- record of the test (NATA), filled in on site at the time of testing, with
-- equipment, verification checks, uncertainty and full cell history.
--
-- A company without the Raw data module still reports results: the report
-- writer types them into the report's results tables in the office. Those are
-- marked entry = 'office' so nothing presents them as an on-site record.

alter table public.worksheets
  add column if not exists entry text not null default 'site' check (entry in ('site', 'office'));

create or replace function ft.set_worksheet_entry()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then new.entry := old.entry; return new; end if;   -- fixed once created
  new.entry := case when ft.has_module(new.company_id, 'raw_data') then 'site' else 'office' end;
  return new;
end $$;

drop trigger if exists set_entry on public.worksheets;
create trigger set_entry before insert or update on public.worksheets for each row execute function ft.set_worksheet_entry();
