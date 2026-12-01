// Pure time helpers for the booking engine — clinic wall clock is
// America/Santo_Domingo (UTC-4, no DST). Kept dependency-free so the
// slot math can be unit-tested outside the functions.

const CLINIC_TZ = "America/Santo_Domingo";
// Appointments start every 30 minutes, on the hour and half hour
// (clinic policy, user decision 2026-11-17, superseding the hourly
// grid from 2026-11-12). The booking UI's static grid
// (STATIC_SLOT_TIMES_24H) matches this step, so the engine and the
// page offer the same set. The step is independent of the service
// duration: a start is offered only when the whole appointment fits
// in free time, so a finer grid can never create overlaps.
const SLOT_STEP_MINUTES = 30;

function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm).split(":").map((n) => parseInt(n, 10));
  return h * 60 + m;
}

function minutesToTime(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatTime12h(hhmm) {
  let [h, m] = String(hhmm).split(":").map((n) => parseInt(n, 10));
  const suffix = h >= 12 ? "PM" : "AM";
  h = h % 12;
  if (h === 0) h = 12;
  return `${h}:${String(m).padStart(2, "0")} ${suffix}`;
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

// Available start times ("HH:MM") for one day.
// busy: [{start: minutes, end: minutes}] in clinic wall-clock minutes.
// When isToday, starts must be in the future (nowMinutes).
function computeSlots({ openTime, closeTime, durationMinutes, busy, isToday = false, nowMinutes = 0 }) {
  const open = timeToMinutes(openTime);
  const close = timeToMinutes(closeTime);
  const slots = [];
  for (let start = open; start + durationMinutes <= close; start += SLOT_STEP_MINUTES) {
    if (isToday && start <= nowMinutes) continue;
    const end = start + durationMinutes;
    const blocked = busy.some((b) => rangesOverlap(start, end, b.start, b.end));
    if (!blocked) slots.push(minutesToTime(start));
  }
  return slots;
}

// "Now" in the clinic timezone: { dateISO: 'YYYY-MM-DD', minutes }
function clinicNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: CLINIC_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type).value;
  return {
    dateISO: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: parseInt(get("hour"), 10) * 60 + parseInt(get("minute"), 10),
  };
}

// Weekday (0 = Sunday … 6 = Saturday) for a YYYY-MM-DD date, computed in
// UTC so the host timezone can't shift it.
function weekdayOf(dateISO) {
  return new Date(`${dateISO}T12:00:00Z`).getUTCDay();
}

function addDays(dateISO, days) {
  const d = new Date(`${dateISO}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const WEEKDAYS_ES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS_ES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

// '2026-11-20' -> 'viernes 20 de noviembre de 2026'
function formatDateEs(dateISO) {
  const [y, m, d] = dateISO.split("-").map((n) => parseInt(n, 10));
  return `${WEEKDAYS_ES[weekdayOf(dateISO)]} ${d} de ${MONTHS_ES[m - 1]} de ${y}`;
}

// Confirmation-link expiry for a hold: min(24h from now, 3h before
// the appointment), floored so a same-day booking keeps a workable
// window. Shared by the confirmation-request flow and the staff move
// (both mint a token the patient clicks to confirm). Santo Domingo is
// UTC-4 year-round, so the clinic wall clock maps to an absolute
// instant with a fixed offset.
// The 15-minute floor applies ONLY when the computed expiry leaves
// less than a workable window (same-day bookings) — the same rule as
// create_booking in SQL. Applying it unconditionally made every hold
// last until 15 minutes before the appointment, so the 24h cap never
// took effect.
function holdExpiry(dateISO, startHHMM) {
  const start = new Date(`${dateISO}T${startHHMM.slice(0, 5)}:00-04:00`);
  const now = new Date();
  let expiry = new Date(
    Math.min(now.getTime() + 24 * 60 * 60 * 1000, start.getTime() - 3 * 60 * 60 * 1000),
  );
  if (expiry.getTime() < now.getTime() + 15 * 60 * 1000) {
    expiry = new Date(
      Math.max(start.getTime() - 15 * 60 * 1000, now.getTime() + 15 * 60 * 1000),
    );
  }
  return expiry.toISOString();
}

module.exports = {
  CLINIC_TZ,
  SLOT_STEP_MINUTES,
  timeToMinutes,
  minutesToTime,
  formatTime12h,
  rangesOverlap,
  computeSlots,
  clinicNow,
  weekdayOf,
  addDays,
  formatDateEs,
  holdExpiry,
};
