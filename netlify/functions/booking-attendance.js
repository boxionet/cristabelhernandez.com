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
  escapeHtml,
} = require("./_booking/email");
const { formatDateEs, formatTime12h } = require("./_booking/time");
const { checkRateLimit, rateLimited } = require("./_booking/rateLimit");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINAL_STATUSES = ["cancelada", "completada", "no_show"];
const LOGO_PATH = "/assets/svgs/cristabel-hernandez-logo.svg";

// The result-page design: real horizontal logo, centered serif
// heading, status badge, details card, full-width button. One shared
// stylesheet for every state; the badge and heading color vary by
// tone. Fully responsive — max-width 600px, 100% width, no fixed
// table. (The old version was a table hardcoded to 600px, which
// overflowed on phones.)
const PAGE_STYLE = `* { box-sizing: border-box; }
body { margin: 0; padding: 0; background: #ffffff; font-family: Arial, Helvetica, sans-serif; }
.wrap { max-width: 600px; margin: 0 auto; padding: 40px 24px 32px; text-align: center; }
.logo { width: 220px; max-width: 70%; height: auto; display: block; margin: 0 auto 36px; }
.badge { width: 72px; height: 72px; border-radius: 50%; color: #ffffff; line-height: 72px; margin: 0 auto 24px; }
h1 { font-family: Georgia, 'Times New Roman', serif; font-size: 30px; line-height: 1.25; font-weight: bold; margin: 0 0 16px; }
.intro { font-size: 16px; line-height: 1.65; color: #1f2937; margin: 0 0 24px; }
.intro2 { font-size: 16px; line-height: 1.65; color: #1f2937; margin: 0 0 28px; }
.card { background: #f2f4ef; border-radius: 12px; padding: 20px 22px; text-align: left; margin: 0 0 28px; }
.row { padding: 10px 0; border-top: 1px solid #e2e6dd; }
.row:first-child { border-top: 0; padding-top: 0; }
.row:last-child { padding-bottom: 0; }
.label { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #849573; font-weight: bold; margin: 0 0 4px; }
.value { font-size: 15px; line-height: 1.5; color: #1f2937; margin: 0; }
.value a { color: #3e4c35; }
.btn { display: block; width: 100%; padding: 15px 20px; background: #3e4c35; color: #ffffff; font-size: 16px; font-weight: bold; text-decoration: none; border-radius: 8px; margin: 0 0 32px; }
.foot { border-top: 1px solid #e5e7eb; padding-top: 20px; font-size: 13px; line-height: 1.7; color: #9ca3af; }
.foot a { color: #3e4c35; }`;

function resultPage({ origin, title, heading, tone, intro, intro2, card, button }) {
  // tone: "confirm" (sage heading + sage check badge), "cancel" (dark
  // heading + red x badge), "neutral" (dark heading, no badge).
  const badge =
    tone === "confirm"
      ? `<div class="badge" style="background:#3e4c35;font-size:34px;">&#10003;</div>`
      : tone === "cancel"
        ? `<div class="badge" style="background:#b91c1c;font-size:30px;">&#10005;</div>`
        : "";
  const headingColor = tone === "confirm" ? "#3e4c35" : "#1f2937";
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${PAGE_STYLE}</style></head>
<body>
  <div class="wrap">
    <img class="logo" src="${origin}${LOGO_PATH}" alt="${CLINIC_NAME}">
    ${badge}
    <h1 style="color:${headingColor};">${heading}</h1>
    ${intro || ""}
    ${intro2 || ""}
    ${card || ""}
    ${button || ""}
    <div class="foot">
      ${CLINIC_NAME}, Calle Beller No. 129, Plaza Metropolis 2do Nivel, Puerto Plata, República Dominicana &middot; <a href="tel:+18293163313">${CLINIC_PHONE}</a><br>
      Si necesitas ayuda, llámanos o responde al correo recordatorio.
    </div>
  </div>
</body></html>`;
}

function pageButton(label, href) {
  return `<a class="btn" href="${href}">${label}</a>`;
}

function treatmentList(items) {
  return (items || [])
    .map((i) => `${escapeHtml(i.service_name)}${i.quantity > 1 ? ` × ${i.quantity}` : ""}`)
    .join("<br>");
}

function detailsCard(rows) {
  const rowsHtml = rows
    .map(([label, value]) => `<div class="row"><p class="label">${label}</p><p class="value">${value}</p></div>`)
    .join("");
  return `<div class="card">${rowsHtml}</div>`;
}

// Confirmed pages: treatment, date, reference, and where to go.
function confirmedCard({ origin, items, when, ref }) {
  const rows = [];
  if (items && items.length > 0) rows.push(["Tratamiento", treatmentList(items)]);
  rows.push(["Fecha y hora", when]);
  rows.push(["Referencia", `<strong>${ref}</strong>`]);
  rows.push([
    "Lugar",
    `Calle Beller No. 129, Plaza Metropolis, 2do Nivel — Puerto Plata<br><a href="${origin}/como-llegar">Cómo llegar</a>`,
  ]);
  return detailsCard(rows);
}

// Cancelled pages: what the cita was, no Lugar row.
function cancelledCard({ items, when, ref }) {
  const rows = [];
  if (items && items.length > 0) rows.push(["Tratamiento", treatmentList(items)]);
  rows.push(["Fecha y hora", when]);
  rows.push(["Referencia", `<strong>${ref}</strong>`]);
  return detailsCard(rows);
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
    tone: "neutral",
    heading: "Este enlace ya no es válido",
    intro: `<p class="intro">El enlace de confirmación no es válido o ya venció. Si tienes dudas sobre tu cita, llámanos al ${CLINIC_PHONE} o responde al correo del recordatorio.</p>`,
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

    // Items for the details card only. A failed load must never
    // break the page — the card just renders without the treatment
    // row.
    async function loadItems() {
      try {
        const { data, error: itemsError } = await supabase
          .from("appointment_services")
          .select("service_name,unit_price,quantity,price_from,price_note")
          .eq("appointment_id", appt.id);
        if (itemsError) throw itemsError;
        return data || [];
      } catch (e) {
        console.error("attendance items load failed", e);
        return [];
      }
    }

    if (action === "confirm") {
      if (FINAL_STATUSES.includes(appt.status)) {
        const items = await loadItems();
        const page = resultPage({
          origin,
          title: "Cita cancelada",
          tone: appt.status === "cancelada" ? "cancel" : "neutral",
          heading: "Esta cita ya fue cancelada",
          intro: `<p class="intro">La cita <strong>${ref}</strong> (${when}) ya fue cancelada, por eso no se puede confirmar la asistencia. Si quieres otra fecha, reserva de nuevo.</p>`,
          card: cancelledCard({ items, when, ref }),
          button: pageButton("Reservar otra fecha", `${origin}/reservar`),
        });
        return respond("already-final", ref, appt.status, page);
      }
      if (appt.status !== "confirmada") {
        const page = resultPage({
          origin,
          title: "Cita pendiente",
          tone: "neutral",
          heading: "Tu cita aún no está confirmada",
          intro: `<p class="intro">La cita <strong>${ref}</strong> (${when}) todavía está pendiente de confirmación por el centro, por eso no se puede confirmar la asistencia desde aquí. Si tienes dudas, llámanos al ${CLINIC_PHONE}.</p>`,
        });
        return respond("not-confirmed", ref, appt.status, page);
      }
      if (started) {
        const page = resultPage({
          origin,
          title: "Cita pasada",
          tone: "neutral",
          heading: "Esta cita ya pasó",
          intro: `<p class="intro">La cita <strong>${ref}</strong> (${when}) ya pasó. Si quieres otra fecha, reserva de nuevo.</p>`,
          button: pageButton("Reservar otra fecha", `${origin}/reservar`),
        });
        return respond("expired", ref, appt.status, page);
      }
      if (appt.patient_confirmed_at) {
        const items = await loadItems();
        const page = resultPage({
          origin,
          title: "Cita confirmada",
          tone: "confirm",
          heading: "¡Tu cita está confirmada!",
          intro: `<p class="intro">Ya habías confirmado tu asistencia. Te esperamos <strong>${when}</strong>.</p>`,
          card: confirmedCard({ origin, items, when, ref }),
          button: pageButton("Ver mi cita", `${origin}/mi-cuenta/`),
        });
        return respond("already-confirmed", ref, appt.status, page);
      }

      const { error: updateError } = await supabase
        .from("appointments")
        .update({ patient_confirmed_at: new Date().toISOString() })
        .eq("id", appt.id);
      if (updateError) throw updateError;

      // Load once: the Dra email and the page card share the items.
      // A failed load must never break the confirmation the patient
      // just saw; the card renders without the treatment row.
      let patient = null;
      let items = [];
      try {
        const loaded = await loadPatientAndItems();
        patient = loaded.patient;
        items = loaded.items;
      } catch (e) {
        console.error("attendance patient/items load failed", e);
      }

      // The Dra's notification must never break the confirmation the
      // patient just saw; the stamp is already saved either way.
      try {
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
        tone: "confirm",
        heading: "¡Tu cita está confirmada!",
        intro: `<p class="intro">Gracias por confirmar. Te esperamos <strong>${when}</strong>.</p>`,
        card: confirmedCard({ origin, items, when, ref }),
        button: pageButton("Ver mi cita", `${origin}/mi-cuenta/`),
      });
      return respond("confirmed", ref, appt.status, page);
    }

    // action === "cancel"
    if (FINAL_STATUSES.includes(appt.status)) {
      const heading =
        appt.status === "cancelada"
          ? "Esta cita ya fue cancelada"
          : "Esta cita ya se completó";
      const items = await loadItems();
      const page = resultPage({
        origin,
        title: "Cita cancelada",
        tone: appt.status === "cancelada" ? "cancel" : "neutral",
        heading,
        intro: `<p class="intro">La cita <strong>${ref}</strong> (${when}) ya está ${appt.status === "cancelada" ? "cancelada" : "completada"}. Si quieres otra fecha, reserva de nuevo.</p>`,
        card: cancelledCard({ items, when, ref }),
        button: pageButton("Reservar otra fecha", `${origin}/reservar`),
      });
      return respond("already-final", ref, appt.status, page);
    }
    if (started) {
      const page = resultPage({
        origin,
        title: "Cita pasada",
        tone: "neutral",
        heading: "Esta cita ya pasó",
        intro: `<p class="intro">La cita <strong>${ref}</strong> (${when}) ya pasó, por eso no se puede cancelar desde aquí. Si tienes dudas, llámanos al ${CLINIC_PHONE}.</p>`,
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

    const items = await loadItems();
    const page = resultPage({
      origin,
      title: "Cita cancelada",
      tone: "cancel",
      heading: "Tu cita fue cancelada",
      intro: `<p class="intro">Cancelamos tu cita <strong>${ref}</strong> (${when}). El espacio quedó libre para otro paciente.</p>`,
      intro2: `<p class="intro2">Si cambias de opinión, puedes reservar otra fecha.</p>`,
      card: cancelledCard({ items, when, ref }),
      button: pageButton("Reservar otra fecha", `${origin}/reservar`),
    });
    return respond("cancelled", ref, "cancelada", page);
  } catch (e) {
    console.error("booking-attendance error", e);
    return respond("invalid", null, null, invalidPage);
  }
};
