// Staff-only move (Panel "Mover"). Admin session required — patients
// can never call this. Unlike the patient reschedule, there is no
// 24-hour window: the Dra may move a cita at any time.
//
// A move is a new date/time, so the cita goes back to 'pendiente' for
// re-confirmation: the Dra confirms it from the Panel, or the patient
// confirms it from the emailed link. The move mints a fresh
// confirmation token (same expiry rule as the confirmation request)
// and emails the patient the new date/time with the link, so the
// patient always hears about the change. The 24-hour reminder flag is
// cleared so the reminder re-fires for the new date. The
// manual-override flag is left alone: the Dra's override choice
// carries over to the new slot. A failed email must not fail a move
// that already exists in the database.
const { randomUUID } = require("crypto");
const { serviceClient, getAuthUser, isAdmin, json, siteOrigin } = require("./_booking/supabase");
const { sendRescheduleConfirmationEmail } = require("./_booking/email");
const { clinicNow, holdExpiry } = require("./_booking/time");
const { checkRateLimit, rateLimited } = require("./_booking/rateLimit");
const { FINAL_STATUSES } = require("./_booking/manage");

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });
  const throttle = await checkRateLimit(event, "booking-move", 10);
  if (!throttle.allowed) return rateLimited(throttle.resetAfter);
  try {
    const body = JSON.parse(event.body || "{}");
    if (!body.appointmentId) return json(400, { error: "bad_request" });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.newDate || ""))
      return json(400, { error: "bad_date" });
    if (!/^\d{2}:\d{2}$/.test(body.newStartTime || ""))
      return json(400, { error: "bad_time" });
    if (body.newDate < clinicNow().dateISO)
      return json(400, { error: "date_in_past" });

    let user = null;
    try {
      user = await getAuthUser(event);
    } catch (e) {
      if (e.statusCode === 401) return json(401, { error: "invalid_token" });
      throw e;
    }
    if (!isAdmin(user)) return json(403, { error: "not_admin" });

    const supabase = serviceClient();
    const { data: appointment, error } = await supabase
      .from("appointments")
      .select("*, patients(email)")
      .eq("id", body.appointmentId)
      .single();
    if (error || !appointment) return json(404, { error: "not_found" });
    if (FINAL_STATUSES.includes(appointment.status))
      return json(409, { error: "already_final" });

    const token = randomUUID();
    const expiresAt = holdExpiry(body.newDate, body.newStartTime);
    const patch = {
      date: body.newDate,
      start_time: body.newStartTime,
      status: "pendiente",
      reminder_sent_at: null,
      confirmation_token: token,
      confirmation_expires_at: expiresAt,
    };
    const { data: updated, error: updateError } = await supabase
      .from("appointments")
      .update(patch)
      .eq("id", appointment.id)
      .select()
      .single();
    if (updateError) {
      if (updateError.code === "23P01") return json(409, { error: "slot_taken" });
      throw updateError;
    }

    const { data: items } = await supabase
      .from("appointment_services")
      .select("service_name,unit_price,quantity,price_from,price_note")
      .eq("appointment_id", appointment.id);

    const to = appointment.patients?.email || appointment.guest_email || null;
    let emailSent = false;
    if (to) {
      const origin = siteOrigin(event);
      emailSent = await sendRescheduleConfirmationEmail({
        appointment: updated,
        items: items || [],
        confirmUrl: `${origin}/.netlify/functions/booking-confirm?token=${token}`,
        portalUrl: `${origin}/mi-cuenta/`,
        to,
      });
    }

    return json(200, {
      status: updated.status,
      emailSent,
      date: updated.date,
      startTime: String(updated.start_time).slice(0, 5),
    });
  } catch (e) {
    console.error("booking-move error", e);
    return json(500, { error: "move_failed" });
  }
};
