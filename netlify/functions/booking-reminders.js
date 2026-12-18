// Scheduled: appointment reminders (plan §5 notifications).
// Runs hourly. Two reminders, each sent exactly once:
//   * 24-hour reminder: confirmed citas starting 23–25 hours from now.
//   * Same-day reminder: confirmed citas starting 1–3 hours from now
//     (lands ~2h before; the hourly run means the exact lead varies).
// Each stamps its own column (reminder_sent_at /
// same_day_reminder_sent_at) so the two fire independently. Manual
// POSTs also run it (used in tests).
const { serviceClient, siteOrigin } = require("./_booking/supabase");
const { sendReminderEmail, sendSameDayReminderEmail } = require("./_booking/email");

exports.config = { schedule: "0 * * * *" };

exports.handler = async (event) => {
  try {
    const supabase = serviceClient();
    const now = Date.now();
    const origin = siteOrigin(event);
    const portalUrl = `${origin}/mi-cuenta/`;
    const directionsUrl = `${origin}/como-llegar`;

    // Approval model: only Dra-approved ('confirmada') citas are
    // reminded. A 'pendiente' request is not a booking yet — reminding
    // it would tell the patient something the Dra never approved.
    async function runWindow({ fromHours, toHours, flagColumn, send }) {
      const from = new Date(now + fromHours * 60 * 60 * 1000).toISOString();
      const to = new Date(now + toHours * 60 * 60 * 1000).toISOString();
      const { data: rows, error } = await supabase
        .from("appointments")
        .select("*, appointment_services(*), patients(full_name,email)")
        .eq("status", "confirmada")
        .is(flagColumn, null)
        .gte("starts_at", from)
        .lte("starts_at", to);
      if (error) throw error;
      let sent = 0;
      for (const appt of rows || []) {
        const email = (appt.patients && appt.patients.email) || appt.guest_email;
        if (!email) continue;
        const ok = await send({
          appointment: appt,
          items: appt.appointment_services || [],
          portalUrl,
          to: email,
        });
        if (ok) {
          await supabase
            .from("appointments")
            .update({ [flagColumn]: new Date().toISOString() })
            .eq("id", appt.id);
          sent++;
        }
      }
      return { checked: rows ? rows.length : 0, sent };
    }

    // The 24h window runs first, so a same-day failure (e.g. the
    // migration not applied yet) can never block it. The 24h email is
    // the confirmation email (Dec 2026): its buttons carry the
    // appointment's manage_token, handled by booking-attendance.
    const day = await runWindow({
      fromHours: 23,
      toHours: 25,
      flagColumn: "reminder_sent_at",
      send: async (args) => {
        const appt = args.appointment;
        if (!appt.manage_token) {
          console.error("24h reminder skipped: no manage_token", appt.id);
          return false;
        }
        return sendReminderEmail({
          ...args,
          confirmUrl: `${origin}/.netlify/functions/booking-attendance?token=${appt.manage_token}&action=confirm`,
          cancelUrl: `${origin}/.netlify/functions/booking-attendance?token=${appt.manage_token}&action=cancel`,
          directionsUrl,
        });
      },
    });
    const sameDay = await runWindow({
      fromHours: 1,
      toHours: 3,
      flagColumn: "same_day_reminder_sent_at",
      send: sendSameDayReminderEmail,
    });

    console.log(
      `booking-reminders: 24h checked ${day.checked}, sent ${day.sent}; same-day checked ${sameDay.checked}, sent ${sameDay.sent}`,
    );
    return {
      statusCode: 200,
      body: JSON.stringify({ day, sameDay }),
    };
  } catch (e) {
    console.error("booking-reminders error", e);
    return { statusCode: 500, body: JSON.stringify({ error: "reminders_failed" }) };
  }
};
