-- إشعارات الجوال لكل طلب جديد في واندرلوم (Web Push) — نفس فكرة مغزى.
-- متى يوصل إشعار لكل أجهزة الـ CRM المفعّلة:
--   1) طلب عميل جديد من الموقع (leads) — ما عدا اللي يدخلها الفريق من داخل الـ CRM
--   2) خطة «فصّل الآن» جديدة، وإيصال تحويل «فصّل الآن»
--   3) إيصال تحويل لفاتورة (صفحة السداد)
--   4) طلب شراكة / انضمام ليدر / انضمام خبير
-- القاعدة ترسل للموقع (pg_net) رقم السجل بس، والموقع يقرأ التفاصيل ويرسل الإشعار.
-- لا يعطّل أي إدخال أبداً: أي خطأ في الإشعار يُتجاهل والسجل ينحفظ عادي.
-- آمن لإعادة التشغيل.

create extension if not exists pg_net;

-- 1) الأجهزة المشتركة (نفس crm_push_subscriptions.sql — لو موجود ما يتغير شي)
create table if not exists public.crm_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_id uuid null references auth.users (id) on delete set null,
  employee_id uuid null references public.employees (id) on delete set null,
  user_agent text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_push_subscriptions_user_idx on public.crm_push_subscriptions (user_id);
alter table public.crm_push_subscriptions enable row level security;
drop policy if exists "crm_push_subscriptions_select_own" on public.crm_push_subscriptions;
create policy "crm_push_subscriptions_select_own" on public.crm_push_subscriptions
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "crm_push_subscriptions_insert_own" on public.crm_push_subscriptions;
create policy "crm_push_subscriptions_insert_own" on public.crm_push_subscriptions
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "crm_push_subscriptions_update_own" on public.crm_push_subscriptions;
create policy "crm_push_subscriptions_update_own" on public.crm_push_subscriptions
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "crm_push_subscriptions_delete_own" on public.crm_push_subscriptions;
create policy "crm_push_subscriptions_delete_own" on public.crm_push_subscriptions
  for delete to authenticated using (user_id = auth.uid());
grant select, insert, update, delete on public.crm_push_subscriptions to authenticated;

-- 2) الإعدادات السرية: رابط الاستقبال وسر الربط ومفاتيح الإشعارات.
--    بدون أي صلاحية للمتصفح (RLS بدون سياسات) — يقرأها الخادم بس.
create table if not exists public.crm_push_config (
  id int primary key default 1 check (id = 1),
  hook_url text not null default 'https://wanderloom-travel.vercel.app/api/push/hook',
  hook_secret text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  vapid_public text,
  vapid_private text,
  created_at timestamptz not null default now()
);
alter table public.crm_push_config enable row level security;
revoke all on public.crm_push_config from anon, authenticated;
insert into public.crm_push_config (id) values (1) on conflict (id) do nothing;

-- 3) يرسل للموقع: أي جدول، أي سجل، ونوع الحدث
create or replace function public.crm_push_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  j jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  ev text := null;
  c record;
begin
  begin
    if tg_table_name = 'leads' then
      -- طلبات الموقع بس (الفريق يدخل من الـ CRM بحسابه). «فصّل الآن» لها إشعارها الخاص.
      if tg_op = 'INSERT' and auth.uid() is null and coalesce(j->>'form_type', '') <> 'tailor_now' then ev := 'new'; end if;
    elsif tg_table_name = 'tailor_plans' then
      if tg_op = 'INSERT' then ev := 'new';
      elsif coalesce(j->>'receipt_url', '') <> '' and coalesce(j->>'receipt_url', '') is distinct from coalesce(o->>'receipt_url', '') then ev := 'receipt';
      end if;
    elsif tg_table_name = 'invoices' then
      if coalesce(j->>'receipt_url', '') <> '' and coalesce(j->>'receipt_url', '') is distinct from coalesce(o->>'receipt_url', '') then ev := 'receipt'; end if;
    elsif tg_table_name in ('partner_applications', 'leaders', 'experts') then
      if tg_op = 'INSERT' and auth.uid() is null and coalesce(j->>'status', 'pending') = 'pending' then ev := 'new'; end if;
    end if;

    if ev is null then return new; end if;

    select hook_url, hook_secret into c from public.crm_push_config where id = 1;
    if c.hook_url is null or c.hook_url = '' then return new; end if;

    perform net.http_post(
      url := c.hook_url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', c.hook_secret),
      body := jsonb_build_object('table', tg_table_name, 'event', ev, 'id', j->>'id'),
      timeout_milliseconds := 20000
    );
  exception when others then
    raise warning 'crm_push_request (%): %', tg_table_name, sqlerrm;
  end;
  return new;
end;
$$;
revoke all on function public.crm_push_request() from public, anon, authenticated;

-- 4) الربط بالجداول (كل جدول لحاله: لو جدول غير موجود يتخطاه)
do $$
declare t text;
begin
  foreach t in array array['leads', 'tailor_plans', 'partner_applications', 'leaders', 'experts'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists crm_push_request on public.%I', t);
      execute format('create trigger crm_push_request after insert on public.%I for each row execute function public.crm_push_request()', t);
    end if;
  end loop;
  -- الإيصالات: عند رفع الإيصال (تحديث receipt_url)
  if to_regclass('public.tailor_plans') is not null then
    drop trigger if exists crm_push_request_receipt on public.tailor_plans;
    create trigger crm_push_request_receipt after update of receipt_url on public.tailor_plans
      for each row execute function public.crm_push_request();
  end if;
  if to_regclass('public.invoices') is not null
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'invoices' and column_name = 'receipt_url') then
    drop trigger if exists crm_push_request_receipt on public.invoices;
    create trigger crm_push_request_receipt after update of receipt_url on public.invoices
      for each row execute function public.crm_push_request();
  end if;
end $$;
