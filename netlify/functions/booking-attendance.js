// Patient attendance from the 24h confirmation email.
// GET ?token=<manage_token>&action=confirm|cancel -> result page.
// The token is the appointment's manage_token: stable, never cleared
// (unlike confirmation_token, which is single-use for verification).
//
// Confirm: stamps patient_confirmed_at on a confirmada cita and
// emails the Dra once ("El paciente confirmó su cita"). A repeat
// click sees the stamp and shows the confirmed page without
// re-emailing her. Cancel: sets the cita cancelada, frees the slot,
// and emails the Dra (same notice as a portal cancellation).
//
// Deliberate difference from booking-cancel: NO 24-hour window
// check. The email goes out at 24h precisely so the patient can
// cancel in time, and the link stays valid until the appointment
// starts — a patient who opens the email 5h before can still cancel
// from it instead of no-showing.
const { serviceClient, siteOrigin } = require("./_booking/supabase");
const {
  sendOwnerPatientConfirmedAlert,
  sendCancellationNotice,
  CLINIC_NAME,
  CLINIC_PHONE,
  ICON_URL,
} = require("./_booking/email");
const { formatDateEs, formatTime12h } = require("./_booking/time");
const { checkRateLimit, rateLimited } = require("./_booking/rateLimit");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINAL_STATUSES = ["cancelada", "completada", "no_show"];

function resultPage({ origin, title, heading, body, button }) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#ffffff;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#ffffff;margin:0;padding:0;"><tr><td align="center" style="padding:0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:600px;max-width:600px;background:#ffffff;">
<tr><td style="padding:40px 32px 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="64"><tr><td style="border:1px solid #e5e7eb;border-radius:12px;padding:9px;"><img src="${ICON_URL}" width="44" height="44" alt="${CLINIC_NAME}" style="display:block;border:0;width:44px;height:44px;"></td></tr></table>
<h1 style="font-family:Arial,Helvetica,sans-serif;font-size:28px;line-height:1.25;font-weight:bold;color:#111827;margin:28px 0 16px;">${heading}</h1>
<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.65;color:#1f2937;">${body}</div>
${button || ""}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td style="border-top:1px solid #e5e7eb;margin-top:40px;padding-top:20px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.7;color:#9ca3af;">
${CLINIC_NAME}, Calle Beller No. 129, Plaza Metropolis 2do Nivel, Puerto Plata, República Dominicana &middot; ${CLINIC_PHONE}<br>Si necesitas ayuda, llámanos o responde al correo del recordatorio.
</td></tr></table>
<div style="height:40px;line-height:40px;">&nbsp;</div>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function pageButton(label, href) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:28px 0;"><tr><td align="center" bgcolor="#3e4c35" style="border-radius:8px;background:#3e4c35;"><a href="${href}" style="display:block;padding:15px 20px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px;">${label}</a></td></tr></table>`;
}

exports.handler = async (event) => {
  const throttle = await checkRateLimit(event, "booking-attendance", 10);
  if (!throttle.allowed) return rateLimited(throttle.resetAfter);
  const origin = siteOrigin(event);
  const params = event.queryStringParameters || {};
  const token = params.token || "";
  const action = params.action || "";
  const wantsJson = (event.headers.accept || "").includes("application/json");

  function respond(result, referenceCode, status, page) {
    if (wantsJson) {
      return {
        statusCode: result === "invalid" ? 404 : 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ result, referenceCode: referenceCode || null, status: status || null }),
      };
    }
    return {
      statusCode: result === "invalid" ? 404 : 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
      body: page,
    };
  }

  const invalidPage = resultPage({
    origin,
    title: "Enlace no válido",
    heading: "Este enlace ya no es válido",
    body: `<p style="margin:0 0 14px;">El enlace de confirmación no es válido o ya venció. Si tienes dudas sobre tu cita, llámanos al ${CLINIC_PHONE} o responde al correo del recordatorio.</p>`,
  });

  if (!UUID_RE.test(token) || (action !== "confirm" && action !== "cancel")) {
    return respond("invalid", null, null, invalidPage);
  }

  try {
    const supabase = serviceClient();
    const { data: appt, error } = await supabase
      .from("appointments")
      .select("*")
      .eq("manage_token", token)
      .maybeSingle();
    if (error) throw error;
    if (!appt) return respond("invalid", null, null, invalidPage);

    const when = `${formatDateEs(appt.date)} a las ${formatTime12h(String(appt.start_time).slice(0, 5))}`;
    const ref = appt.reference_code;
    const started = new Date(appt.starts_at).getTime() <= Date.now();

    async function loadPatientAndItems() {
      const [patientRes, itemsRes] = await Promise.all([
        supabase.from("patients").select("full_name,email,phone").eq("id", appt.patient_id).maybeSingle(),
        supabase
          .from("appointment_services")
          .select("service_name,unit_price,quantity,price_from,price_note")
          .eq("appointment_id", appt.id),
      ]);
      return {
        patient: patientRes.data || null,
        items: itemsRes.data || [],
      };
    }

    if (action === "confirm") {
      if (FINAL_STATUSES.includes(appt.status)) {
        const page = resultPage({
          origin,
          title: "Cita cancelada",
          heading: "Esta cita ya fue cancelada",
          body: `<p style="margin:0 0 14px;">La cita <strong>${ref}</strong> (${when}) ya fue cancelada, por eso no se puede confirmar la asistencia. Si quieres otra fecha, reserva de nuevo.</p>`,
          button: pageButton("Reservar otra fecha", `${origin}/reservar`),
        });
        return respond("already-final", ref, appt.status, page);
      }
      if (appt.status !== "confirmada") {
        const page = resultPage({
          origin,
          title: "Cita pendiente",
          heading: "Tu cita aún no está confirmada",
          body: `<p style="margin:0 0 14px;">La cita <strong>${ref}</strong> (${when}) todavía está pendiente de confirmación por el centro, por eso no se puede confirmar la asistencia desde aquí. Si tienes dudas, llámanos al ${CLINIC_PHONE}.</p>`,
        });
        return respond("not-confirmed", ref, appt.status, page);
      }
      if (started) {
        const page = resultPage({
          origin,
          title: "Cita pasada",
          heading: "Esta cita ya pasó",
          body: `<p style="margin:0 0 14px;">La cita <strong>${ref}</strong> (${when}) ya pasó. Si quieres otra fecha, reserva de nuevo.</p>`,
          button: pageButton("Reservar otra fecha", `${origin}/reservar`),
        });
        return respond("expired", ref, appt.status, page);
      }
      if (appt.patient_confirmed_at) {
        const page = resultPage({
          origin,
          title: "Cita confirmada",
          heading: "¡Tu cita está confirmada!",
          body: `<p style="margin:0 0 14px;">Ya habías confirmado tu asistencia. Te esperamos <strong>${when}</strong>.</p><p style="margin:0 0 14px;">Referencia: <strong>${ref}</strong><br>Calle Beller No. 129, Plaza Metropolis, 2do Nivel — Puerto Plata</p>`,
        });
        return respond("already-confirmed", ref, appt.status, page);
      }

      const { error: updateError } = await supabase
        .from("appointments")
        .update({ patient_confirmed_at: new Date().toISOString() })
        .eq("id", appt.id);
      if (updateError) throw updateError;

      // The Dra's notification must never break the confirmation the
      // patient just saw; the stamp is already saved either way.
      try {
        const { patient, items } = await loadPatientAndItems();
        await sendOwnerPatientConfirmedAlert({
          appointment: appt,
          items,
          panelUrl: `${origin}/panel/`,
          patientName: patient ? patient.full_name : null,
          patientEmail: patient ? patient.email : appt.guest_email || null,
          patientPhone: patient ? patient.phone : null,
        });
      } catch (e) {
        console.error("owner patient-confirmed alert failed", e);
      }

      const page = resultPage({
        origin,
        title: "Cita confirmada",
        heading: "¡Tu cita está confirmada!",
        body: `<p style="margin:0 0 14px;">Gracias por confirmar. Te esperamos <strong>${when}</strong>.</p><p style="margin:0 0 14px;">Referencia: <strong>${ref}</strong><br>Calle Beller No. 129, Plaza Metropolis, 2do Nivel — Puerto Plata</p>`,
      });
      return respond("confirmed", ref, appt.status, page);
    }

    // action === "cancel"
    if (FINAL_STATUSES.includes(appt.status)) {
      const heading =
        appt.status === "cancelada"
          ? "Esta cita ya fue cancelada"
          : "Esta cita ya se completó";
      const page = resultPage({
        origin,
        title: "Cita cancelada",
        heading,
        body: `<p style="margin:0 0 14px;">La cita <strong>${ref}</strong> (${when}) ya está ${appt.status === "cancelada" ? "cancelada" : "completada"}. Si quieres otra fecha, reserva de nuevo.</p>`,
        button: pageButton("Reservar otra fecha", `${origin}/reservar`),
      });
      return respond("already-final", ref, appt.status, page);
    }
    if (started) {
      const page = resultPage({
        origin,
        title: "Cita pasada",
        heading: "Esta cita ya pasó",
        body: `<p style="margin:0 0 14px;">La cita <strong>${ref}</strong> (${when}) ya pasó, por eso no se puede cancelar desde aquí. Si tienes dudas, llámanos al ${CLINIC_PHONE}.</p>`,
      });
      return respond("expired", ref, appt.status, page);
    }

    const { error: cancelError } = await supabase
      .from("appointments")
      .update({ status: "cancelada" })
      .eq("id", appt.id);
    if (cancelError) throw cancelError;

    try {
      await sendCancellationNotice({
        appointment: appt,
        when,
        panelUrl: `${origin}/panel/`,
      });
    } catch (e) {
      console.error("cancellation notice failed", e);
    }

    const page = resultPage({
      origin,
      title: "Cita cancelada",
      heading: "Tu cita fue cancelada",
      body: `<p style="margin:0 0 14px;">Cancelamos tu cita <strong>${ref}</strong> (${when}). El espacio quedó libre para otro paciente.</p><p style="margin:0 0 14px;">Si cambias de opinión, puedes reservar otra fecha.</p>`,
      button: pageButton("Reservar otra fecha", `${origin}/reservar`),
    });
    return respond("cancelled", ref, "cancelada", page);
  } catch (e) {
    console.error("booking-attendance error", e);
    return respond("invalid", null, null, invalidPage);
  }
};
