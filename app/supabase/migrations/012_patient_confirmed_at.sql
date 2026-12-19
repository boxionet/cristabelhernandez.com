-- 012: Patient confirmation from the 24h reminder email.
-- The Confirmar button in the 24h confirmation email stamps this
-- column; the Dra's notification ("El paciente confirmó su cita")
-- fires once, keyed on it — a repeat click sees it set and shows
-- the confirmed page without re-emailing her.
--
-- Apply in the Supabase SQL Editor BEFORE deploying the code that
-- reads this column (booking-attendance), or the confirm click fails
-- until the column exists. Safe to apply early: existing rows get
-- NULL, and all current writes behave exactly as before. No new
-- grants needed (a column, not a table).
alter table public.appointments
  add column if not exists patient_confirmed_at timestamptz;
