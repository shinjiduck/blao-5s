-- BLAO 5S cho PostgreSQL 13+ (Neon, Render, Railway, VPS...). Chạy lại nhiều lần vẫn an toàn.
-- `npm run setup` tự chạy tệp này. Cũng có thể dán vào SQL Editor của nhà cung cấp.
begin;
create table if not exists public.blao_lines (
  code text primary key check (code in ('1','2','3','4','5','6','7','8','9','10','11','12','14','Collection')),
  sort_order smallint not null unique
);
insert into public.blao_lines(code, sort_order)
select n::text, n from generate_series(1, 12) as n on conflict do nothing;
insert into public.blao_lines values ('14', 14), ('Collection', 15) on conflict do nothing;

create table if not exists public.blao_reports (
  id uuid primary key default gen_random_uuid(),
  line text not null references public.blao_lines(code),
  person text not null check (length(btrim(person)) between 1 and 100),
  -- Làm tròn đến mili giây để phân trang chính xác.
  created_at timestamptz not null default date_trunc('milliseconds', now()),
  photos text[] not null check (cardinality(photos) between 1 and 5 and array_position(photos, null) is null)
  , violations text[] not null default '{}'
);
alter table public.blao_reports add column if not exists violations text[] not null default '{}';
create index if not exists blao_reports_created_idx on public.blao_reports(created_at desc, id);
create index if not exists blao_reports_line_idx on public.blao_reports(line, created_at desc);
commit;

-- Tổng hợp theo ngày Việt Nam (chạy tay khi cần):
-- select (created_at at time zone 'Asia/Ho_Chi_Minh')::date as ngay, line as chuyen,
--        count(*) as so_bao_cao, sum(cardinality(photos)) as so_anh
-- from public.blao_reports group by 1, 2 order by 1 desc, 2;
