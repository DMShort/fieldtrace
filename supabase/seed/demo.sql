-- Demo company with made-up people and clients (all names fictional). The data itself lives in
-- ft.seed_demo() and ft.seed_demo_procedures() so the hosted demo can rebuild itself nightly with ft.reset_demo().
select ft.seed_demo_raw_data(ft.seed_demo_procedures(ft.seed_demo()));
