reset role;
select case when ok then 'PASS' else 'FAIL' end || '  ' || name || coalesce(case when not ok then '  → ' || detail end, '') from test.results order by n;
select format('%s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
do $$ begin if exists (select 1 from test.results where not ok) then raise exception 'tests failed'; end if; end $$;
