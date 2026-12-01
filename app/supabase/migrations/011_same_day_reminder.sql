-- 011: Same-day reminder tracking.
-- booking-reminders (hourly) emails patients ~2h before their
-- appointment and stamps this column so each cita gets the same-day
-- reminder once. Separate from reminder_sent_at (the 24h reminder),
-- so the two reminders fire independently.
--
-- Apply in the Supabase SQL Editor BEFORE deploying the code that
-- reads this column (booking-reminders), or the same-day query fails
-- until the column exists. Safe to apply early: existing rows get
-- NULL, and all current writes behave exactly as before. No new
-- grants needed (a column, not a table).
alter table public.appointments
  add column if not exists same_day_reminder_sent_at timestamptz;
