-- The database half of "sent twice, saved once", run against an empty Postgres
-- that exists only for this. Never run it anywhere else.
--
--   psql -v ON_ERROR_STOP=1 -f test/sql/inquiries.sql
--
-- The files are run in order and then again, because each promises to be safe to
-- repeat.
\set ON_ERROR_STOP on

-- What Supabase and the App have already made by the time these files are run.
create role anon; create role authenticated; create role service_role;
create table public.products (id uuid primary key);
insert into public.products values ('00000000-0000-4000-8000-000000000001');

\ir ../../sql/001_website_inquiries.sql
\ir ../../sql/002_inquiry_state_preferred_size.sql
\ir ../../sql/003_inquiry_sale_snapshot.sql
\ir ../../sql/001_website_inquiries.sql
\ir ../../sql/002_inquiry_state_preferred_size.sql
\ir ../../sql/003_inquiry_sale_snapshot.sql

-- As the endpoint calls it, with the same names, as the role it runs as.
create function pg_temp.send(p_note text, p_state text default 'NJ')
returns table (inquiry_id uuid, duplicate boolean) language sql as $$
  select * from public.create_website_inquiry(
    p_client_submission_id => '00000000-0000-4000-8000-000000000099',
    p_customer_name => 'Test Customer', p_phone => '+12015550123', p_email => null,
    p_state => p_state, p_preferred_size => 'Unsure', p_note => p_note,
    p_items => '[{"product_id": "00000000-0000-4000-8000-000000000001", "product_name": "NOOR",
      "price_snapshot": 260, "regular_price_snapshot": 325, "discount_percent_snapshot": 20,
      "sale_id_snapshot": "00000000-0000-4000-8000-00000000005a", "sale_name_snapshot": "Winter",
      "sort_order": 0}]'::jsonb)
$$;

set role service_role;
create temp table first_try as select * from pg_temp.send('first');
create temp table second_try as select * from pg_temp.send('second');
reset role;

do $$ begin
  assert (select not duplicate from first_try), 'the first is new';
  assert (select duplicate from second_try), 'the second is recognised';
  assert (select inquiry_id from first_try) = (select inquiry_id from second_try), 'and is the same inquiry';
  assert (select count(*) from public.inquiries) = 1, 'one inquiry is saved';
  assert (select note from public.inquiries) = 'first', 'as it was first sent';
  assert (select count(*) from public.inquiry_items) = 1, 'with its piece once';
  assert (select (price_snapshot, regular_price_snapshot, discount_percent_snapshot, sale_name_snapshot)
      = (260::numeric, 325::numeric, 20, 'Winter'::text) from public.inquiry_items), 'at the price offered';
end $$;

-- Refused whole: no inquiry is left behind without its pieces.
do $$ begin
  delete from public.inquiries;
  begin
    perform pg_temp.send('bad', 'ZZ');
    raise exception 'a state that does not exist was accepted';
  exception when invalid_parameter_value then null; end;
  assert (select count(*) from public.inquiries) = 0;
end $$;

-- A visitor cannot reach the records or the function directly.
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated'] loop
    assert not has_table_privilege(r, 'public.inquiries', 'select, insert, update, delete'), r;
    assert not has_table_privilege(r, 'public.inquiry_items', 'select, insert, update, delete'), r;
    assert not has_function_privilege(r,
      'public.create_website_inquiry(uuid, text, text, text, text, text, text, jsonb)', 'execute'), r;
  end loop;
end $$;

\echo 'Inquiries: saved once, at the price offered, and closed to visitors.'
