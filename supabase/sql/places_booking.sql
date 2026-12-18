-- بنك الأماكن: الحجز المسبق (تذاكر / حجز طاولة) + رابط الحجز الرسمي
-- آمن لإعادة التشغيل — يضيف أعمدة فقط ولا يغيّر أي بيانات موجودة
alter table public.places add column if not exists booking_type text;
alter table public.places add column if not exists booking_url text;

comment on column public.places.booking_type is
  'الحجز المسبق: tickets (تذاكر) أو table (حجز طاولة) — فارغ = لا يحتاج';
comment on column public.places.booking_url is
  'رابط صفحة الحجز / التذاكر الرسمية — يظهر للعميل في المسار';

notify pgrst, 'reload schema';
