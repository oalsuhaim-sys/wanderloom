-- واندرلوم · الدول المعتمدة ومدنها — مصدر واحد لكل الموقع
-- (نموذج «صمّم رحلتك» ومستشار الوجهة، بنك الأماكن، الفنادق، عروض الأسعار، المسارات…)
-- تُدار من صفحة «بنك الأماكن» → «إدارة الدول».
--
-- آمن تشغيله أكثر من مرة:
--   • ينشئ الجدول إذا ما كان موجود، ويضيف عمود المدن إذا ناقص
--   • يضيف الدول الحالية (23) بمدنها — الدولة الموجودة ما تتغيّر بياناتها،
--     بس لو مدنها فاضية تنعبّى
--   • ما يحذف شي

create table if not exists public.countries (
  id text primary key,
  name_ar text not null,
  name_en text,
  flag text not null default '',
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.countries add column if not exists name_en text;
alter table public.countries add column if not exists cities jsonb not null default '[]'::jsonb;

create index if not exists countries_active_sort_idx
  on public.countries (is_active, sort_order);

alter table public.countries enable row level security;

-- القراءة للجميع (الموقع العام يعرض الدول النشطة فقط).
-- الإضافة والتعديل من النظام تمر عبر الخادم بمفتاح الخدمة، فما تحتاج صلاحية كتابة هنا.
drop policy if exists countries_public_read on public.countries;
create policy countries_public_read
  on public.countries
  for select
  to anon, authenticated
  using (is_active = true);

grant select on public.countries to anon, authenticated;

insert into public.countries (id, name_ar, flag, sort_order, is_active, cities)
values
  ('indonesia', 'إندونيسيا', '🇮🇩', 1, true, '["بالي","جاكرتا","يوجياكارتا"]'::jsonb),
  ('japan', 'اليابان', '🇯🇵', 2, true, '["طوكيو","كيوتو","أوساكا","جزر أوكيناوا","هوكايدو"]'::jsonb),
  ('south_korea', 'كوريا الجنوبية', '🇰🇷', 3, true, '["سيول","بوسان","جزيرة جيجو"]'::jsonb),
  ('china', 'الصين', '🇨🇳', 4, true, '["بكين","شانغهاي","كوانزو"]'::jsonb),
  ('canada', 'كندا', '🇨🇦', 5, true, '["تورونتو","فانكوفر","مونتريال"]'::jsonb),
  ('south_africa', 'جنوب أفريقيا', '🇿🇦', 6, true, '["كيب تاون","جوهانسبرغ"]'::jsonb),
  ('germany', 'ألمانيا', '🇩🇪', 7, true, '["برلين","ميونخ","فرانكفورت"]'::jsonb),
  ('spain', 'إسبانيا', '🇪🇸', 8, true, '["مدريد","برشلونة","ملقا / الأندلس"]'::jsonb),
  ('italy', 'إيطاليا', '🇮🇹', 9, true, '["روما","ميلانو","فينيسيا","فلورنسا"]'::jsonb),
  ('france', 'فرنسا', '🇫🇷', 10, true, '["باريس","نيس","كان"]'::jsonb),
  ('uk', 'بريطانيا', '🇬🇧', 11, true, '["لندن","إدنبرة","مانشستر"]'::jsonb),
  ('usa', 'أمريكا', '🇺🇸', 12, true, '["نيويورك","لوس أنجلوس","ميامي","أورلاندو"]'::jsonb),
  ('portugal', 'البرتغال', '🇵🇹', 13, true, '["لشبونة","بورتو","إقليم الغارف","جزر الآزور","جزيرة ماديرا"]'::jsonb),
  ('belgium', 'بلجيكا', '🇧🇪', 14, true, '["بروكسل","بروج"]'::jsonb),
  ('netherlands', 'هولندا', '🇳🇱', 15, true, '["أمستردام","روتردام","لاهاي"]'::jsonb),
  ('czech', 'التشيك', '🇨🇿', 16, true, '["براغ","كارلوفي فاري"]'::jsonb),
  ('poland', 'بولندا', '🇵🇱', 17, true, '["وارسو","كراكوف"]'::jsonb),
  ('austria', 'النمسا', '🇦🇹', 18, true, '["فيينا","سالزبورغ","زيلامسي"]'::jsonb),
  ('sweden', 'السويد', '🇸🇪', 19, true, '["ستوكهولم","غوتنبرغ"]'::jsonb),
  ('russia', 'روسيا', '🇷🇺', 20, true, '["موسكو","سانت بطرسبرغ"]'::jsonb),
  ('hungary', 'المجر', '🇭🇺', 21, true, '["بودابست"]'::jsonb),
  ('turkey', 'تركيا', '🇹🇷', 22, true, '["اسطنبول","كبادوكيا","أنطاليا","طرابزون","بورصة","سبانجا","بودروم","إزمير"]'::jsonb),
  ('switzerland', 'سويسرا', '🇨🇭', 23, true, '["جنيف","إنترلاكن","زيرمات"]'::jsonb)

on conflict (id) do update set
  cities = case
    when coalesce(jsonb_array_length(public.countries.cities), 0) = 0 then excluded.cities
    else public.countries.cities
  end,
  updated_at = now();

notify pgrst, 'reload schema';

-- النتيجة
select id, name_ar, flag, is_active, jsonb_array_length(cities) as cities_count
from public.countries
order by sort_order, name_ar;
