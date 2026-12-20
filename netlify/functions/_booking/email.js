// Booking emails via Resend — same sender/recipients as the existing
// send-booking-email.js so the clinic's mail setup stays consistent.
//
// DESIGN (v2, Nov 2026): simple, Supabase-style. White background, the
// clinic logo icon (the favicon mark, hosted on the live site) in a
// bordered rounded square, bold headline, plain body, one full-width
// button, gray footer with the address. Every send carries BOTH an
// html part (buttons, no visible raw URLs) and a text part (the full
// URLs, for clients that strip HTML). The sender shows the clinic
// name, not a bare address.
//
// USER-FACING LANGUAGE: the Dra "confirms" a request; a request she
// declines is "not confirmed" — never "approved / not approved".
const { Resend } = require("resend");
const { formatDateEs, formatTime12h, timeToMinutes, minutesToTime } = require("./time");

const OWNER_EMAIL = "cristabel@cristabelhernandez.com";
const FROM_EMAIL = "cristabel@mail.cristabelhernandez.com";
const CLINIC_NAME = "Centro Estético Dra. Cristabel Hernández";
const FROM = `${CLINIC_NAME} <${FROM_EMAIL}>`;
const CLINIC_ADDRESS = "Calle Beller No. 129, Plaza Metropolis 2do Nivel, Puerto Plata";
const CLINIC_PHONE = "(829) 316-3313";
const MAP_LINK =
  "https://www.google.com/maps/place/Dra.+Cristabel+Hern%C3%A1ndez+-+Medicina+Est%C3%A9tica,+regenerativa+y+antienvejecimiento/@19.7948341,-70.6881958,678m/data=!3m1!1e3!4m6!3m5!1s0x8eb1ef32ad8b0575:0x38e44379a6429fa7!8m2!3d19.7946178!4d-70.6871262!16s%2Fg%2F11zgy_vn4p?entry=ttu&g_ep=EgoyMDI2MTEwMy4wIKXMDSoASAFQAw%3D%3D";
// Apple Maps link for the same place (used by the /como-llegar
// redirect for iPhones, and by the confirmation email's directions).
const APPLE_MAPS_URL =
  "https://maps.apple.com/?q=Calle+Beller+No.+129,+Plaza+Metropolis,+Puerto+Plata&ll=19.7946178,-70.6871262";
// The clinic's Google review form (from the owner's review
// solicitation link) — the button in the review-request email.
const GOOGLE_REVIEW_URL =
  "https://search.google.com/local/writereview?placeid=ChIJdQWLrTLvsY4Rp59CpnlD5Dg&source=g.page.m.ia._&laa=nmx-review-solicitation-ia2";
// The favicon mark, already live on production — absolute URL because
// email clients load images outside the site.
const ICON_URL = "https://cristabelhernandez.com/assets/favicons/apple-touch-icon.png";

const SAGE_DARK = "#3e4c35";
const INK = "#111827";
const BODY = "#1f2937";
const MUTED = "#6b7280";
const FAINT = "#9ca3af";
const RULE = "#e5e7eb";
const LINK = "#2563eb";
const SANS = "Arial,Helvetica,sans-serif";

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function emailParagraph(text) {
  return `<p style="margin:0 0 14px;">${text}</p>`;
}

// Patient's first name for the greeting ("Hola Luis,"). From the
// verified patient record (patients.full_name) or the guest name on
// the appointment; "" when unknown. Callers escape it for HTML.
function patientFirstName(appointment) {
  const full =
    (appointment.patients && appointment.patients.full_name) ||
    appointment.guest_name ||
    "";
  return full.trim().split(/\s+/)[0] || "";
}

function emailLink(href, text) {
  return `<a href="${href}" style="color:${LINK};">${text}</a>`;
}

function emailButton(label, href) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:28px 0;"><tr><td align="center" bgcolor="${SAGE_DARK}" style="border-radius:8px;background:${SAGE_DARK};"><a href="${href}" style="display:block;padding:15px 20px;font-family:${SANS};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px;">${label}</a></td></tr></table>`;
}

// Full-width action buttons (24h confirmation email). Gmail's iOS app
// shrinks width="100%" tables to their content, so these use a plain
// block <div> instead — the div stretches to the full content width
// (verified Dec 18, 2026: the div variant rendered full-width in the
// Gmail app while every table variant shrank). Sized like the standard
// emailButton (15px padding, 16px font).
function emailBigButton(label, href, variant, margin) {
  const confirm = variant !== "cancel";
  const divStyle = confirm
    ? `background:${SAGE_DARK};border-radius:8px;`
    : "border:2px solid #f3c1c1;border-radius:8px;background:#ffffff;";
  const linkStyle = confirm
    ? `display:block;padding:15px 20px;font-family:${SANS};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;text-align:center;`
    : `display:block;padding:14px 20px;font-family:${SANS};font-size:16px;font-weight:bold;color:#b91c1c;text-decoration:none;text-align:center;`;
  return `<div style="${divStyle}margin:${margin};"><a href="${href}" style="${linkStyle}">${label}</a></div>`;
}

function emailDetails(rows) {
  const trs = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 0;font-family:${SANS};font-size:14px;color:${MUTED};vertical-align:top;width:150px;">${label}</td><td style="padding:6px 0;font-family:${SANS};font-size:16px;color:${BODY};line-height:1.5;">${value}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-top:1px solid ${RULE};border-bottom:1px solid ${RULE};margin:24px 0;padding:6px 0;"><tr><td style="padding:10px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">${trs}</table></td></tr></table>`;
}

function emailShell({ preheader, title, body, staff, compact }) {
  const footerNote = staff
    ? "Aviso automático del sistema de reservas."
    : "Responde a este correo si necesitas ayuda.";
  // Compact variant (24h confirmation email): tighter padding and a
  // slightly smaller headline, matching the approved design.
  const pad = compact ? "32px 24px 0" : "40px 32px 0";
  const h1Size = compact ? 28 : 30;
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#ffffff;">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:#ffffff;">${preheader}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#ffffff;margin:0;padding:0;"><tr><td align="center" style="padding:0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:600px;max-width:600px;background:#ffffff;">
<tr><td style="padding:${pad};">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="64"><tr><td style="border:1px solid ${RULE};border-radius:12px;padding:9px;"><img src="${ICON_URL}" width="44" height="44" alt="${CLINIC_NAME}" style="display:block;border:0;width:44px;height:44px;font-size:11px;line-height:1.2;color:${MUTED};"></td></tr></table>
<h1 style="font-family:${SANS};font-size:${h1Size}px;line-height:1.25;font-weight:bold;color:${INK};margin:28px 0 16px;">${title}</h1>
<div style="font-family:${SANS};font-size:16px;line-height:1.65;color:${BODY};">${body}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td style="border-top:1px solid ${RULE};margin-top:40px;padding-top:20px;font-family:${SANS};font-size:13px;line-height:1.7;color:${FAINT};">
${CLINIC_NAME}, <a href="${MAP_LINK}" style="color:${LINK};">Calle Beller No. 129, Plaza Metropolis 2do Nivel</a>, Puerto Plata, República Dominicana &middot; ${CLINIC_PHONE}<br>${footerNote}
</td></tr></table>
<div style="height:40px;line-height:40px;">&nbsp;</div>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function formatPrice(amount) {
  return `RD$ ${Math.round(amount).toLocaleString("en-US")}`;
}

// The verification/confirmation deadline in Dominican long form
// ("13 de noviembre a las 5:30 p. m."), always clinic time. Used by
// the verification and confirmation-request emails so the patient
// sees the actual deadline, not just "antes de que expire el plazo".
function formatExpiryEs(instantISO) {
  return new Date(instantISO).toLocaleString("es-DO", {
    timeZone: "America/Santo_Domingo",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  });
}

// Plain-text promo breakdown lines (subtotal + discount) for the
// text part of every email that shows totals. Empty when the
// appointment carries no promo snapshot.
function promoTextLines(appointment) {
  if (!appointment.promo_code || appointment.discount_amount == null) {
    return [];
  }
  return [
    `Subtotal: ${formatPrice(appointment.subtotal_price ?? appointment.total_price)}`,
    `Descuento (${appointment.promo_code} · −${appointment.discount_percent}%): −${formatPrice(appointment.discount_amount)}`,
  ];
}

function formatServicePrice(item) {
  let text = formatPrice(item.unit_price);
  if (item.price_from) text = `Desde ${text}`;
  if (item.price_note === "c/ampolla") text += " c/ampolla";
  else if (item.price_note) text += ` (${item.price_note})`;
  return text;
}

function itemsListCell(items) {
  return items
    .map(
      (i) =>
        `${escapeHtml(i.service_name)}${i.quantity > 1 ? ` × ${i.quantity}` : ""} — ${formatServicePrice(i)}`,
    )
    .join("<br>");
}

function itemsListText(items) {
  return items
    .map(
      (i) =>
        `- ${i.service_name}${i.quantity > 1 ? ` x${i.quantity}` : ""}: ${formatServicePrice(i)}`,
    )
    .join("\n");
}

// UTC timestamps for calendar files: Santo Domingo is UTC-4 year-round.
function toUtcStamp(dateISO, hhmm) {
  const [y, mo, d] = dateISO.split("-").map(Number);
  const mins = timeToMinutes(hhmm) + 4 * 60;
  const dt = new Date(Date.UTC(y, mo - 1, d, 0, mins));
  const p = (n) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}${p(dt.getUTCMonth() + 1)}${p(dt.getUTCDate())}T${p(dt.getUTCHours())}${p(dt.getUTCMinutes())}00Z`;
}

function buildIcs({ appointment, summary }) {
  const start = toUtcStamp(appointment.date, appointment.start_time.slice(0, 5));
  const endMins = timeToMinutes(appointment.start_time.slice(0, 5)) + appointment.duration_minutes;
  const end = toUtcStamp(appointment.date, minutesToTime(endMins));
  const now = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Boxionet//Cristabel Booking//ES",
    "BEGIN:VEVENT",
    `UID:${appointment.reference_code}@cristabelhernandez.com`,
    `DTSTAMP:${now}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${summary}`,
    `LOCATION:${CLINIC_ADDRESS}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

function googleCalendarUrl({ appointment, summary }) {
  const start = toUtcStamp(appointment.date, appointment.start_time.slice(0, 5));
  const endMins = timeToMinutes(appointment.start_time.slice(0, 5)) + appointment.duration_minutes;
  const end = toUtcStamp(appointment.date, minutesToTime(endMins));
  const text = encodeURIComponent(summary);
  const dates = `${start}/${end}`;
  const location = encodeURIComponent(CLINIC_ADDRESS);
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${text}&dates=${dates}&location=${location}`;
}

function resendClient() {
  if (!process.env.RESEND_API_KEY) throw new Error("missing_resend_env");
  return new Resend(process.env.RESEND_API_KEY);
}

function appointmentDetailsRows({ appointment, items, when, totalLabel, extra, payNote }) {
  // payNote: how the patient pays at the centro. Most emails say
  // "efectivo" (the booking flow is cash-only today); the 24h
  // confirmation email says "efectivo o transferencia" per the
  // approved design — if transfers become official, change the
  // default here and the booking pages together.
  // Promo snapshot rows (migration 008): the subtotal and the
  // discount sit above the final total, exactly as the cart and the
  // Panel card show them. Absent when no code was applied.
  const promoRows =
    appointment.promo_code && appointment.discount_amount != null
      ? [
          [
            "Subtotal",
            formatPrice(
              appointment.subtotal_price ?? appointment.total_price,
            ),
          ],
          [
            `Descuento (${escapeHtml(appointment.promo_code)} · −${appointment.discount_percent}%)`,
            `−${formatPrice(appointment.discount_amount)}`,
          ],
        ]
      : [];
  return [
    ["Referencia", escapeHtml(appointment.reference_code)],
    ["Fecha", when],
    ["Servicios", itemsListCell(items)],
    ...promoRows,
    [totalLabel, formatPrice(appointment.total_price)],
    ["A pagar en el centro", `${formatPrice(appointment.total_price)} (${payNote || "efectivo"})`],
    ...(extra || []),
  ];
}

// Sends the pair of emails for a new booking. Never throws: a failed
// email must not fail a booking that already exists in the database.
//
// Verify-first workflow: the patient verifies her email BEFORE anything
// reaches the Dra. A guest booking sends ONLY the verification email at
// creation; the clinic alert fires later, from booking-confirm, once the
// email owner clicks the link and the hold becomes pendiente. Verified
// (signed-in) bookings skip verification, so their clinic alert fires at
// creation. Nothing sent before confirmation carries a calendar invite —
// the patient must not treat a pending request as booked. The
// confirmation email (sendApprovalEmail) is the one with the .ics and
// the Google Calendar link.
//
// The two sends are split on purpose: booking-create calls exactly one
// of them depending on identity, and booking-confirm calls the clinic
// alert for web holds. Each returns a boolean and never throws.
async function sendOwnerBookingAlert({ appointment, items, panelUrl, patientName, patientEmail, patientPhone, intro }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const replyTo = patientEmail || OWNER_EMAIL;
    const patientRows = [
      ["Paciente", escapeHtml(patientName || "(ver en el Panel)")],
      ...(patientEmail ? [["Correo", escapeHtml(patientEmail)]] : []),
      ...(patientPhone ? [["Teléfono", escapeHtml(patientPhone)]] : []),
    ];
    const ownerText = [
      intro,
      ``,
      `Referencia: ${appointment.reference_code}`,
      `Fecha: ${when}`,
      `Servicios:`,
      itemsListText(items),
      ...promoTextLines(appointment),
      `${totalLabel}: ${formatPrice(appointment.total_price)} (a pagar en el centro, efectivo)`,
      ``,
      `Paciente: ${patientName || "(ver en el Panel)"}`,
      patientEmail ? `Correo: ${patientEmail}` : "",
      patientPhone ? `Teléfono: ${patientPhone}` : "",
      ``,
      `Ver en el Panel: ${panelUrl}`,
    ]
      .filter(Boolean)
      .join("\n");
    await resend.emails.send({
      from: FROM,
      to: OWNER_EMAIL,
      reply_to: replyTo,
      subject: `Nueva cita por confirmar — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "Nueva cita desde la web, pendiente de confirmación en el Panel.",
        title: "Nueva cita por confirmar",
        staff: true,
        body:
          emailParagraph(intro) +
          emailDetails([...appointmentDetailsRows({ appointment, items, when, totalLabel }), ...patientRows]) +
          emailButton("Ver en el Panel", panelUrl),
      }),
      text: ownerText,
    });
    return true;
  } catch (e) {
    console.error("owner email failed", e);
    return false;
  }
}

// The patient clicked the confirmation link for a STAFF-created cita
// (Panel manual booking): the hold resolved straight to 'confirmada'.
// The Dra created it, but she doesn't watch the Panel constantly —
// this tells her the patient confirmed, so she knows the cita is firm.
// Fires once: the RPC clears the token on success, so a repeat click
// returns 'invalid' and this branch never runs again. Never throws.
async function sendOwnerManualConfirmAlert({ appointment, items, panelUrl, patientName, patientEmail, patientPhone }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const replyTo = patientEmail || OWNER_EMAIL;
    const intro =
      "El paciente confirmó la cita que creaste desde el Panel haciendo clic en el enlace del correo. La cita está confirmada.";
    const patientRows = [
      ["Paciente", escapeHtml(patientName || "(ver en el Panel)")],
      ...(patientEmail ? [["Correo", escapeHtml(patientEmail)]] : []),
      ...(patientPhone ? [["Teléfono", escapeHtml(patientPhone)]] : []),
    ];
    const ownerText = [
      intro,
      ``,
      `Referencia: ${appointment.reference_code}`,
      `Fecha: ${when}`,
      `Servicios:`,
      itemsListText(items),
      ...promoTextLines(appointment),
      `${totalLabel}: ${formatPrice(appointment.total_price)} (a pagar en el centro, efectivo)`,
      ``,
      `Paciente: ${patientName || "(ver en el Panel)"}`,
      patientEmail ? `Correo: ${patientEmail}` : "",
      patientPhone ? `Teléfono: ${patientPhone}` : "",
      ``,
      `Ver en el Panel: ${panelUrl}`,
    ]
      .filter(Boolean)
      .join("\n");
    await resend.emails.send({
      from: FROM,
      to: OWNER_EMAIL,
      reply_to: replyTo,
      subject: `El paciente confirmó su cita — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "El paciente confirmó la cita creada desde el Panel; ya está confirmada.",
        title: "Paciente confirmó su cita",
        staff: true,
        body:
          emailParagraph(intro) +
          emailDetails([...appointmentDetailsRows({ appointment, items, when, totalLabel }), ...patientRows]) +
          emailButton("Ver en el Panel", panelUrl),
      }),
      text: ownerText,
    });
    return true;
  } catch (e) {
    console.error("owner manual-confirm email failed", e);
    return false;
  }
}

const SOURCE_LABELS = {
  web: "Web",
  telefono: "Teléfono",
  whatsapp: "WhatsApp",
  presencial: "Presencial",
};

// Digest of holds that expired unconfirmed and were purged by the
// sweep: the slot is free again, and the Dra may want to follow up
// with the patient to rebook. One email per sweep run, however many
// holds expired. Never throws.
async function sendOwnerExpiredHoldsDigest({ holds, panelUrl }) {
  try {
    const resend = resendClient();
    const count = holds.length;
    const plural = count !== 1;
    const subject = plural
      ? `${count} citas sin confirmar expiraron`
      : `Cita sin confirmar expiró — ${holds[0].reference_code}`;
    const title = plural ? "Citas sin confirmar expiraron" : "Cita sin confirmar expiró";
    const intro = plural
      ? `Estas ${count} citas no fueron confirmadas antes de que venciera el plazo, así que el sistema liberó el horario. Si quieres, contacta a cada paciente para reagendar.`
      : "Esta cita no fue confirmada antes de que venciera el plazo, así que el sistema liberó el horario. Si quieres, contacta al paciente para reagendar.";
    const blocks = holds.map((hold) => {
      const when = `${formatDateEs(hold.date)} a las ${formatTime12h(hold.start_time.slice(0, 5))}`;
      const totalLabel = hold.total_is_estimate ? "Total estimado" : "Total";
      const rows = [
        ["Referencia", escapeHtml(hold.reference_code)],
        ["Fecha", when],
        ["Servicios", itemsListCell(hold.items || [])],
        [totalLabel, formatPrice(hold.total_price)],
        ["Paciente", escapeHtml(hold.patientName || "(sin nombre)")],
        ...(hold.patientEmail ? [["Correo", escapeHtml(hold.patientEmail)]] : []),
        ...(hold.patientPhone ? [["Teléfono", escapeHtml(hold.patientPhone)]] : []),
        ["Origen", SOURCE_LABELS[hold.source] || escapeHtml(hold.source || "")],
      ];
      return emailDetails(rows);
    });
    const textBlocks = holds.map((hold) => {
      const when = `${formatDateEs(hold.date)} a las ${formatTime12h(hold.start_time.slice(0, 5))}`;
      const totalLabel = hold.total_is_estimate ? "Total estimado" : "Total";
      return [
        `Referencia: ${hold.reference_code}`,
        `Fecha: ${when}`,
        `Servicios:`,
        itemsListText(hold.items || []),
        `${totalLabel}: ${formatPrice(hold.total_price)}`,
        `Paciente: ${hold.patientName || "(sin nombre)"}`,
        hold.patientEmail ? `Correo: ${hold.patientEmail}` : "",
        hold.patientPhone ? `Teléfono: ${hold.patientPhone}` : "",
        `Origen: ${SOURCE_LABELS[hold.source] || hold.source || ""}`,
      ]
        .filter(Boolean)
        .join("\n");
    });
    const digestText = [intro, ``, ...textBlocks, ``, `Ver en el Panel: ${panelUrl}`].join("\n\n");
    await resend.emails.send({
      from: FROM,
      to: OWNER_EMAIL,
      subject,
      html: emailShell({
        preheader: intro,
        title,
        staff: true,
        body:
          emailParagraph(intro) +
          blocks.join("") +
          emailButton("Ver en el Panel", panelUrl),
      }),
      text: digestText,
    });
    return true;
  } catch (e) {
    console.error("owner expired-holds email failed", e);
    return false;
  }
}

// The verification email for a guest (web) booking. The button verifies
// the email address — it does NOT confirm the appointment. Only after
// this click does the cita reach the Dra's queue as pendiente.
async function sendPatientVerificationEmail({ appointment, items, confirmUrl, portalUrl, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const deadline = appointment.confirmation_expires_at
      ? formatExpiryEs(appointment.confirmation_expires_at)
      : null;
    const verifyBlock = deadline
      ? `\nIMPORTANTE: verifica tu correo aquí antes del ${deadline} para que tu cita pase a confirmación por el centro: ${confirmUrl}\nSi no lo verificas, el espacio se libera automáticamente.\n`
      : `\nIMPORTANTE: verifica tu correo aquí antes de que expire el plazo para que tu cita pase a confirmación por el centro: ${confirmUrl}\nSi no lo verificas, el espacio se libera automáticamente.\n`;
    const patientText = [
      `Hola,`,
      ``,
      `Recibimos tu solicitud de cita en ${CLINIC_NAME}.`,
      ``,
      `Referencia: ${appointment.reference_code}`,
      `Fecha: ${when}`,
      `Servicios:`,
      itemsListText(items),
      ...promoTextLines(appointment),
      `${totalLabel}: ${formatPrice(appointment.total_price)}`,
      `A pagar en el centro: ${formatPrice(appointment.total_price)} (efectivo)`,
      verifyBlock,
      `Puedes ver y administrar tus citas en: ${portalUrl}`,
      `Si necesitas cambiar o cancelar, hazlo desde tu cuenta o responde a este correo.`,
    ].join("\n");
    const { data } = await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Verifica tu correo para tu cita — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "Verifica tu correo — tu cita pasará a confirmación por el centro.",
        title: "Verifica tu correo",
        body:
          emailParagraph("Hola,") +
          emailParagraph(`Recibimos tu solicitud de cita en el ${CLINIC_NAME}.`) +
          emailParagraph(
            "<strong>Tu cita está apartada.</strong> Verifica tu correo antes de que expire el plazo para que tu cita pase a confirmación por el centro; si no lo verificas, el espacio se libera automáticamente." +
              (deadline
                ? ` Tienes hasta el <strong>${escapeHtml(deadline)}</strong> para verificarlo.`
                : ""),
          ) +
          emailButton("Verificar mi correo", confirmUrl) +
          emailDetails(appointmentDetailsRows({ appointment, items, when, totalLabel })) +
          emailParagraph(
            `Puedes ver y administrar tus citas en ${emailLink(portalUrl, "Mi Cuenta")}. Si necesitas cambiar o cancelar, hazlo desde tu cuenta o responde a este correo.`,
          ),
      }),
      text: patientText,
    });
    return Boolean(data);
  } catch (e) {
    console.error("patient verification email failed", e);
    return false;
  }
}

// The guest clicked "Verificar mi correo": the cita is now pendiente
// awaiting the Dra, and the patient heard nothing after the click.
// This closes that silence: verification received, the clinic will
// confirm shortly. Fires only for web holds (booking-confirm) — a
// staff-hold click resolves straight to confirmada, so there is
// nothing "pending" to tell that patient about.
async function sendPatientVerificationReceivedEmail({ appointment, items, portalUrl, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const firstName = patientFirstName(appointment);
    const greetingHtml = firstName ? `Hola ${escapeHtml(firstName)},` : "Hola,";
    const greetingText = firstName ? `Hola ${firstName},` : "Hola,";
    // Same Resend silent-failure check as sendReminderEmail: the SDK
    // returns { data: null, error } on a 401 instead of throwing.
    const { data, error } = await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Verificamos tu correo — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "Tu correo está verificado. Tu cita espera confirmación por el centro.",
        title: "Tu correo está verificado",
        body:
          emailParagraph(greetingHtml) +
          emailParagraph(
            `Verificamos tu correo. Tu cita está ahora en espera de confirmación por el centro — te avisaremos por correo cuando la Dra la confirme.`,
          ) +
          emailDetails(appointmentDetailsRows({ appointment, items, when, totalLabel })) +
          emailParagraph(
            `Puedes ver tu cita en ${emailLink(portalUrl, "Mi Cuenta")}. Si necesitas cambiar o cancelar, hazlo desde tu cuenta o responde a este correo.`,
          ),
      }),
      text: [
        greetingText,
        ``,
        `Verificamos tu correo. Tu cita está ahora en espera de confirmación por el centro — te avisaremos por correo cuando la Dra la confirme.`,
        ``,
        `Referencia: ${appointment.reference_code}`,
        `Fecha: ${when}`,
        `Servicios:`,
        itemsListText(items),
        ...promoTextLines(appointment),
        `${totalLabel}: ${formatPrice(appointment.total_price)}`,
        `A pagar en el centro: ${formatPrice(appointment.total_price)} (efectivo)`,
        ``,
        `Puedes ver tu cita en: ${portalUrl}`,
        `Si necesitas cambiar o cancelar, hazlo desde tu cuenta o responde a este correo.`,
      ].join("\n"),
    });
    return Boolean(data);
  } catch (e) {
    console.error("patient verification-received email failed", e);
    return false;
  }
}

// A web hold expired unverified: the sweep purged it and freed the
// slot. The patient booked and then heard nothing — this tells them
// the space was released and how to book again. Web holds only:
// staff holds are the Dra's to follow up (she gets the digest).
async function sendPatientHoldExpiredEmail({ appointment, items, bookUrl, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const firstName = patientFirstName(appointment);
    const greetingHtml = firstName ? `Hola ${escapeHtml(firstName)},` : "Hola,";
    const greetingText = firstName ? `Hola ${firstName},` : "Hola,";
    const { data, error } = await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Tu reserva expiró — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "No verificaste tu correo a tiempo; el espacio se liberó.",
        title: "Tu reserva expiró",
        body:
          emailParagraph(greetingHtml) +
          emailParagraph(
            `No verificaste tu correo antes de que venciera el plazo, así que el espacio para tu cita se liberó.`,
          ) +
          emailDetails(appointmentDetailsRows({ appointment, items, when, totalLabel })) +
          emailParagraph(`Si todavía quieres la cita, reserva de nuevo.`) +
          emailButton("Reservar otra fecha", bookUrl),
      }),
      text: [
        greetingText,
        ``,
        `No verificaste tu correo antes de que venciera el plazo, así que el espacio para tu cita se liberó.`,
        ``,
        `Referencia: ${appointment.reference_code}`,
        `Fecha: ${when}`,
        `Servicios:`,
        itemsListText(items),
        ...promoTextLines(appointment),
        `${totalLabel}: ${formatPrice(appointment.total_price)}`,
        ``,
        `Si todavía quieres la cita, reserva de nuevo: ${bookUrl}`,
      ].join("\n"),
    });
    return Boolean(data);
  } catch (e) {
    console.error("patient hold-expired email failed", e);
    return false;
  }
}

// The Dra confirmed a pending request: THIS is the confirmation the
// patient receives, with the calendar invite attached.
async function sendApprovalEmail({ appointment, items, portalUrl, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const summary = `Cita — ${CLINIC_NAME}`;
    const ics = buildIcs({ appointment, summary });
    const gcal = googleCalendarUrl({ appointment, summary });
    await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Tu cita está confirmada — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "¡Tu cita está confirmada! Te esperamos.",
        title: "¡Tu cita está confirmada!",
        body:
          emailParagraph("Hola,") +
          emailParagraph(`¡Tu cita en el ${CLINIC_NAME} está confirmada! Te esperamos.`) +
          emailDetails(appointmentDetailsRows({ appointment, items, when, totalLabel })) +
          emailButton("Agregar a Google Calendar", gcal) +
          emailParagraph("También adjuntamos un archivo .ics para Apple Calendario, Outlook y otros calendarios.") +
          emailParagraph(
            `Puedes ver y administrar tus citas en ${emailLink(portalUrl, "Mi Cuenta")}. Si necesitas cambiar o cancelar, hazlo desde tu cuenta hasta 24 horas antes, o responde a este correo.`,
          ),
      }),
      text: [
        `Hola,`,
        ``,
        `¡Tu cita en ${CLINIC_NAME} está confirmada! Te esperamos.`,
        ``,
        `Referencia: ${appointment.reference_code}`,
        `Fecha: ${when}`,
        `Servicios:`,
        itemsListText(items),
        ...promoTextLines(appointment),
        `${totalLabel}: ${formatPrice(appointment.total_price)}`,
        `A pagar en el centro: ${formatPrice(appointment.total_price)} (efectivo)`,
        ``,
        `Agregar a tu calendario: ${gcal}`,
        `También adjuntamos un archivo .ics para Apple Calendario, Outlook, etc.`,
        ``,
        `Puedes ver y administrar tus citas en: ${portalUrl}`,
        `Si necesitas cambiar o cancelar, hazlo desde tu cuenta hasta 24 horas antes, o responde a este correo.`,
      ].join("\n"),
      attachments: [
        {
          filename: `cita-${appointment.reference_code}.ics`,
          content: Buffer.from(ics).toString("base64"),
        },
      ],
    });
    return true;
  } catch (e) {
    console.error("approval email failed", e);
    return false;
  }
}

// The Dra did not confirm a pending request: the patient hears it from
// the clinic, with a way to find another date.
async function sendRejectionEmail({ appointment, items, portalUrl, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Tu solicitud de cita no fue confirmada — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "No pudimos confirmar tu cita para la fecha solicitada.",
        title: "No pudimos confirmar tu cita",
        body:
          emailParagraph("Hola,") +
          emailParagraph(
            `Lamentamos informarte que tu solicitud de cita en el ${CLINIC_NAME} no pudo ser confirmada para la fecha solicitada:`,
          ) +
          emailDetails([
            ["Referencia", escapeHtml(appointment.reference_code)],
            ["Fecha solicitada", when],
            ["Servicios", itemsListCell(items)],
          ]) +
          emailButton("Reservar otra fecha", portalUrl) +
          emailParagraph(`O llámanos al ${CLINIC_PHONE} y con gusto buscamos otro horario para ti.`),
      }),
      text: [
        `Hola,`,
        ``,
        `Lamentamos informarte que tu solicitud de cita en ${CLINIC_NAME} no pudo ser confirmada para la fecha solicitada:`,
        ``,
        `Referencia: ${appointment.reference_code}`,
        `Fecha solicitada: ${when}`,
        `Servicios:`,
        itemsListText(items),
        ``,
        `Puedes reservar otra fecha desde ${portalUrl} o llamarnos al (829) 316-3313 y con gusto buscamos otro horario para ti.`,
      ].join("\n"),
    });
    return true;
  } catch (e) {
    console.error("rejection email failed", e);
    return false;
  }
}

// A staff-created booking with an email: the patient confirms through
// the same tokenized link as a guest hold. No calendar invite — the
// booking is not confirmed until she clicks.
async function sendConfirmationRequestEmail({ appointment, items, confirmUrl, portalUrl, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const deadline = appointment.confirmation_expires_at
      ? formatExpiryEs(appointment.confirmation_expires_at)
      : null;
    await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Confirma tu cita — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "Registramos una cita para ti — confírmala.",
        title: "Confirma tu cita",
        body:
          emailParagraph("Hola,") +
          emailParagraph(
            `El ${CLINIC_NAME} registró una cita para ti. Por favor confírmala antes de que expire el plazo.` +
              (deadline
                ? ` Tienes hasta el <strong>${escapeHtml(deadline)}</strong> para confirmarla.`
                : ""),
          ) +
          emailParagraph("Si no la confirmas, el espacio se libera automáticamente.") +
          emailButton("Confirmar mi cita", confirmUrl) +
          emailDetails(appointmentDetailsRows({ appointment, items, when, totalLabel })) +
          emailParagraph(
            `Puedes ver y administrar tus citas en ${emailLink(portalUrl, "Mi Cuenta")}.`,
          ),
      }),
      text: [
        `Hola,`,
        ``,
        `${CLINIC_NAME} registró una cita para ti. Por favor confírmala en este enlace antes de que expire el plazo:` +
          (deadline ? ` Tienes hasta el ${deadline}.` : ""),
        `${confirmUrl}`,
        `Si no la confirmas, el espacio se libera automáticamente.`,
        ``,
        `Referencia: ${appointment.reference_code}`,
        `Fecha: ${when}`,
        `Servicios:`,
        itemsListText(items),
        ...promoTextLines(appointment),
        `${totalLabel}: ${formatPrice(appointment.total_price)}`,
        `A pagar en el centro: ${formatPrice(appointment.total_price)} (efectivo)`,
        ``,
        `Puedes ver y administrar tus citas en: ${portalUrl}`,
      ].join("\n"),
    });
    return true;
  } catch (e) {
    console.error("confirmation-request email failed", e);
    return false;
  }
}

// The Dra moved a cita to a new date/time: the patient gets the new
// date and a confirmation link for it. The cita goes back to
// 'pendiente', so the link is how the patient confirms the new slot
// herself; the Dra can also confirm it from the Panel. No calendar
// invite — the booking is not confirmed until someone confirms it.
// Unlike a por_confirmar hold, a pendiente cita is never auto-purged
// by the sweep, so the email does not claim the slot is released.
async function sendRescheduleConfirmationEmail({ appointment, items, confirmUrl, portalUrl, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const deadline = appointment.confirmation_expires_at
      ? formatExpiryEs(appointment.confirmation_expires_at)
      : null;
    await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Tu cita cambió de fecha — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "Te movimos la cita — confírmala.",
        title: "Tu cita cambió de fecha",
        body:
          emailParagraph("Hola,") +
          emailParagraph(
            `Tu cita en el ${CLINIC_NAME} cambió de fecha. La nueva fecha es el <strong>${escapeHtml(when)}</strong>. Por favor confírmala.` +
              (deadline
                ? ` Tienes hasta el <strong>${escapeHtml(deadline)}</strong> para confirmarla desde este correo.`
                : ""),
          ) +
          emailButton("Confirmar nueva fecha", confirmUrl) +
          emailDetails(appointmentDetailsRows({ appointment, items, when, totalLabel })) +
          emailParagraph(
            `Puedes ver y administrar tus citas en ${emailLink(portalUrl, "Mi Cuenta")}.`,
          ),
      }),
      text: [
        `Hola,`,
        ``,
        `Tu cita en ${CLINIC_NAME} cambió de fecha. La nueva fecha es el ${when}. Por favor confírmala en este enlace:` +
          (deadline ? ` Tienes hasta el ${deadline} para confirmarla desde este correo.` : ""),
        `${confirmUrl}`,
        ``,
        `Referencia: ${appointment.reference_code}`,
        `Fecha: ${when}`,
        `Servicios:`,
        itemsListText(items),
        ...promoTextLines(appointment),
        `${totalLabel}: ${formatPrice(appointment.total_price)}`,
        `A pagar en el centro: ${formatPrice(appointment.total_price)} (efectivo)`,
        ``,
        `Puedes ver y administrar tus citas en: ${portalUrl}`,
      ].join("\n"),
    });
    return true;
  } catch (e) {
    console.error("reschedule-confirmation email failed", e);
    return false;
  }
}

// The patient confirmed her attendance from the 24h confirmation
// email (booking-attendance). The cita was already confirmada by the
// Dra — this tells her the patient is really coming, so she knows
// the slot is firm. Fires once: booking-attendance keys on
// patient_confirmed_at, so a repeat click never re-emails. Never
// throws.
async function sendOwnerPatientConfirmedAlert({ appointment, items, panelUrl, patientName, patientEmail, patientPhone }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const replyTo = patientEmail || OWNER_EMAIL;
    const intro =
      "El paciente confirmó que asistirá a su cita de mañana desde el correo de recordatorio. La cita sigue confirmada.";
    const patientRows = [
      ["Paciente", escapeHtml(patientName || "(ver en el Panel)")],
      ...(patientEmail ? [["Correo", escapeHtml(patientEmail)]] : []),
      ...(patientPhone ? [["Teléfono", escapeHtml(patientPhone)]] : []),
    ];
    const ownerText = [
      intro,
      ``,
      `Referencia: ${appointment.reference_code}`,
      `Fecha: ${when}`,
      `Servicios:`,
      itemsListText(items),
      ...promoTextLines(appointment),
      `${totalLabel}: ${formatPrice(appointment.total_price)} (a pagar en el centro, efectivo o transferencia)`,
      ``,
      `Paciente: ${patientName || "(ver en el Panel)"}`,
      patientEmail ? `Correo: ${patientEmail}` : "",
      patientPhone ? `Teléfono: ${patientPhone}` : "",
      ``,
      `Ver en el Panel: ${panelUrl}`,
    ]
      .filter(Boolean)
      .join("\n");
    await resend.emails.send({
      from: FROM,
      to: OWNER_EMAIL,
      reply_to: replyTo,
      subject: `El paciente confirmó su cita — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "El paciente confirmó que asistirá a su cita de mañana.",
        title: "Paciente confirmó su cita",
        staff: true,
        body:
          emailParagraph(intro) +
          emailDetails([...appointmentDetailsRows({ appointment, items, when, totalLabel, payNote: "efectivo o transferencia" }), ...patientRows]) +
          emailButton("Ver en el Panel", panelUrl),
      }),
      text: ownerText,
    });
    return true;
  } catch (e) {
    console.error("owner patient-confirmed email failed", e);
    return false;
  }
}

// 24-hour confirmation email (Dec 2026 redesign, replaces the plain
// 24h reminder): the patient confirms or cancels with one tap.
// Layout is the approved design — headline + intro, then the two
// big buttons FIRST (nothing else on the page looks like a button),
// the details, a quiet Cómo llegar text block, and muted secondary
// links. Confirm/cancel links carry the appointment's manage_token
// (stable, never cleared) and are handled by booking-attendance.
// The .ics is attached like in the approval email; the calendar line
// says so instead of linking to a file that doesn't exist.
async function sendReminderEmail({ appointment, items, portalUrl, confirmUrl, cancelUrl, directionsUrl, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const summary = `Cita — ${CLINIC_NAME}`;
    const ics = buildIcs({ appointment, summary });
    const gcal = googleCalendarUrl({ appointment, summary });
    const firstName = patientFirstName(appointment);
    const greetingHtml = firstName ? `Hola ${escapeHtml(firstName)},` : "Hola,";
    const greetingText = firstName ? `Hola ${firstName},` : "Hola,";
    const bigConfirmButton = emailBigButton("✓&nbsp; Confirmar cita", confirmUrl, "confirm", "14px 0 0");
    const bigCancelButton = emailBigButton("✕&nbsp; Cancelar cita", cancelUrl, "cancel", "14px 0 0");
    const directionsBlock =
      `<p style="font-family:${SANS};font-size:12px;font-weight:bold;letter-spacing:2px;color:${MUTED};margin:0 0 6px;">CÓMO LLEGAR</p>` +
      `<p style="font-family:${SANS};font-size:15px;line-height:1.6;color:${BODY};margin:0 0 4px;">Calle Beller No. 129, Plaza Metropolis, 2do Nivel — Puerto Plata</p>` +
      `<p style="font-family:${SANS};font-size:15px;line-height:1.6;color:${BODY};margin:0;">${emailLink(directionsUrl, "Cómo llegar en Google Maps o Apple Maps →")}</p>` +
      `<p style="font-family:${SANS};font-size:14px;line-height:1.6;color:${MUTED};margin:10px 0 0;">¿Te perdiste en el camino? <a href="tel:+18293163313" style="color:${LINK};">Llámanos: (829) 316-3313</a></p>`;
    const secondaryLinks =
      `<p style="font-family:${SANS};font-size:14px;line-height:1.8;color:${MUTED};margin:28px 0 0;">Agregar al calendario: ${emailLink(gcal, "Google Calendar")} · Apple / Outlook (archivo .ics adjunto)<br>` +
      `<a href="https://wa.me/18293163313?text=${encodeURIComponent(`Hola, tengo una cita mañana (${appointment.reference_code}) y quiero consultar algo.`)}" style="color:${MUTED};">¿Tienes una pregunta? Escríbenos por WhatsApp</a><br>` +
      `<a href="${portalUrl}" style="color:${MUTED};">¿Necesitas otra fecha? Vuelve a agendar</a></p>`;
    // The Resend SDK does NOT throw on a 401/validation error — it
    // returns { data: null, error }. Without this check the caller
    // (booking-reminders) would stamp reminder_sent_at on a send
    // that never went out, and the patient would never get the
    // confirmation email. Same pattern as sendPatientVerificationEmail.
    const { data, error } = await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Recordatorio de tu cita — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "Te recordamos tu cita y lo que debes pagar en el centro.",
        title: "Te recordamos tu cita",
        compact: true,
        body:
          emailParagraph(greetingHtml) +
          emailParagraph(`Tu cita es <strong>mañana, ${when}</strong>. Confírmanos que vienes:`) +
          bigConfirmButton +
          bigCancelButton +
          `<p style="font-family:${SANS};font-size:14px;line-height:1.6;color:${MUTED};margin:16px 0 0;">Si no puedes venir, cancela con tiempo para que otro paciente pueda tomar tu lugar. Si no confirmas, tu cita sigue reservada.</p>` +
          emailDetails(
            appointmentDetailsRows({
              appointment,
              items,
              when,
              totalLabel,
              payNote: "efectivo o transferencia",
            }),
          ) +
          directionsBlock +
          secondaryLinks,
      }),
      text: [
        greetingText,
        ``,
        `Tu cita es mañana, ${when}. Confírmanos que vienes:`,
        ``,
        `Confirmar cita: ${confirmUrl}`,
        `Cancelar cita: ${cancelUrl}`,
        ``,
        `Si no puedes venir, cancela con tiempo para que otro paciente pueda tomar tu lugar. Si no confirmas, tu cita sigue reservada.`,
        ``,
        `Referencia: ${appointment.reference_code}`,
        `Fecha: ${when}`,
        `Servicios:`,
        itemsListText(items),
        ...promoTextLines(appointment),
        `${totalLabel}: ${formatPrice(appointment.total_price)}`,
        `A pagar en el centro: ${formatPrice(appointment.total_price)} (efectivo o transferencia)`,
        ``,
        `CÓMO LLEGAR`,
        `Calle Beller No. 129, Plaza Metropolis, 2do Nivel — Puerto Plata`,
        `Cómo llegar en Google Maps o Apple Maps: ${directionsUrl}`,
        `¿Te perdiste en el camino? Llámanos: (829) 316-3313`,
        ``,
        `Agregar al calendario: ${gcal} (también adjuntamos un archivo .ics)`,
        `¿Tienes una pregunta? Escríbenos por WhatsApp: https://wa.me/18293163313`,
        `¿Necesitas otra fecha? Vuelve a agendar: ${portalUrl}`,
      ].join("\n"),
      attachments: [
        {
          filename: `cita-${appointment.reference_code}.ics`,
          content: Buffer.from(ics).toString("base64"),
        },
      ],
    });
    if (error || !data) {
      console.error("reminder email failed", error || "no data returned");
      return false;
    }
    return true;
  } catch (e) {
    console.error("reminder email failed", e);
    return false;
  }
}

// Same-day reminder: the cita is 1–3 hours away. Same content as the
// 24-hour reminder (date/time, cash total, portal link), but worded
// for today — and the change note reflects that the 24h self-service
// window has already closed, so changes go through the centro.
async function sendSameDayReminderEmail({ appointment, items, portalUrl, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const firstName = patientFirstName(appointment);
    const greetingHtml = firstName ? `Hola ${escapeHtml(firstName)},` : "Hola,";
    const greetingText = firstName ? `Hola ${firstName},` : "Hola,";
    await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Tu cita es hoy — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "Te recordamos tu cita de hoy y lo que debes pagar en el centro.",
        title: "Tu cita es hoy",
        body:
          emailParagraph(greetingHtml) +
          emailParagraph(`Te recordamos que tu cita en el ${CLINIC_NAME} es hoy:`) +
          emailDetails(appointmentDetailsRows({ appointment, items, when, totalLabel, payNote: "efectivo o transferencia" })) +
          emailButton("Ver mi cita", portalUrl) +
          emailParagraph(
            "Si necesitas cambiar o cancelar, llámanos o responde a este correo.",
          ),
      }),
      text: [
        greetingText,
        ``,
        `Te recordamos que tu cita en ${CLINIC_NAME} es hoy:`,
        ``,
        `Referencia: ${appointment.reference_code}`,
        `Fecha: ${when}`,
        `Servicios:`,
        itemsListText(items),
        ...promoTextLines(appointment),
        `${totalLabel}: ${formatPrice(appointment.total_price)}`,
        `A pagar en el centro: ${formatPrice(appointment.total_price)} (efectivo o transferencia)`,
        ``,
        `Si necesitas cambiar o cancelar, llámanos o responde a este correo.`,
      ].join("\n"),
    });
    return true;
  } catch (e) {
    console.error("same-day reminder email failed", e);
    return false;
  }
}

// Clinic notification: the patient cancelled from her email link or
// her account. Never throws — returns a boolean.
async function sendCancellationNotice({ appointment, when, panelUrl }) {
  try {
    const resend = resendClient();
    const line = `El paciente canceló su cita ${appointment.reference_code} (${when}) desde el enlace de su correo o su cuenta. El espacio quedó libre.`;
    await resend.emails.send({
      from: FROM,
      to: OWNER_EMAIL,
      reply_to: OWNER_EMAIL,
      subject: `Cita cancelada — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "El paciente canceló su cita — el espacio quedó libre.",
        title: "Cita cancelada",
        staff: true,
        body:
          emailParagraph(
            `El paciente canceló su cita <strong>${escapeHtml(appointment.reference_code)}</strong> (${when}) desde el enlace de su correo o su cuenta. El espacio quedó libre.`,
          ) + emailButton("Ver en el Panel", panelUrl),
      }),
      text: `${line}\n\nVer en el Panel: ${panelUrl}`,
    });
    return true;
  } catch (e) {
    console.error("cancellation notice failed", e);
    return false;
  }
}

// Clinic notification: the patient edited the treatments of an
// existing cita from Mi Cuenta (added, removed, or changed
// quantities). The change always needs the Dra's confirmation — the
// cita is back to pendiente (or stays pending) and the Dra decides
// in Por confirmar. Never throws.
async function sendOwnerServicesChangeAlert({
  appointment,
  changes,
  patientName,
  patientEmail,
  patientPhone,
  when,
  wasConfirmed,
  panelUrl,
}) {
  try {
    const resend = resendClient();
    const totalLabel = appointment.total_is_estimate ? "Total estimado" : "Total";
    const replyTo = patientEmail || OWNER_EMAIL;
    // One line per change, in the order the Dra reads them: what was
    // added, what was removed, what changed quantity.
    const changeLines = [
      ...changes.added.map((a) => {
        let price = formatPrice(a.unitPrice * a.quantity);
        if (a.priceFrom) price = `Desde ${price}`;
        if (a.priceNote === "c/ampolla") price += " c/ampolla";
        else if (a.priceNote) price += ` (${a.priceNote})`;
        return `+ ${a.name}${a.quantity > 1 ? ` × ${a.quantity}` : ""} — ${price}`;
      }),
      ...changes.removed.map(
        (r) => `− ${r.name}${r.quantity > 1 ? ` × ${r.quantity}` : ""}`,
      ),
      ...changes.quantityChanged.map(
        (q) => `${q.name}: × ${q.oldQuantity} → × ${q.newQuantity}`,
      ),
    ];
    const intro = wasConfirmed
      ? "El paciente cambió los tratamientos de una cita confirmada. La cita vuelve a pendiente y requiere confirmación en el Panel."
      : "El paciente cambió los tratamientos de su cita. La cita sigue pendiente de confirmación en el Panel.";
    const rows = [
      ["Referencia", escapeHtml(appointment.reference_code)],
      ["Fecha", escapeHtml(when)],
      ["Cambios", changeLines.map(escapeHtml).join("<br>")],
      ["Duración", `${appointment.duration_minutes} min`],
      [totalLabel, `${formatPrice(appointment.total_price)} (a pagar en el centro, efectivo)`],
      ["Paciente", escapeHtml(patientName || "(ver en el Panel)")],
      ...(patientEmail ? [["Correo", escapeHtml(patientEmail)]] : []),
      ...(patientPhone ? [["Teléfono", escapeHtml(patientPhone)]] : []),
    ];
    const text = [
      intro,
      ``,
      `Referencia: ${appointment.reference_code}`,
      `Fecha: ${when}`,
      `Cambios:`,
      ...changeLines,
      `Duración: ${appointment.duration_minutes} min`,
      `${totalLabel}: ${formatPrice(appointment.total_price)} (a pagar en el centro, efectivo)`,
      ``,
      `Paciente: ${patientName || "(ver en el Panel)"}`,
      patientEmail ? `Correo: ${patientEmail}` : "",
      patientPhone ? `Teléfono: ${patientPhone}` : "",
      ``,
      `Ver en el Panel: ${panelUrl}`,
    ]
      .filter(Boolean)
      .join("\n");
    await resend.emails.send({
      from: FROM,
      to: OWNER_EMAIL,
      reply_to: replyTo,
      subject: `Paciente cambió los tratamientos — ${appointment.reference_code}`,
      html: emailShell({
        preheader: intro,
        title: "Paciente cambió los tratamientos",
        staff: true,
        body:
          emailParagraph(intro) +
          emailDetails(rows) +
          emailButton("Ver en el Panel", panelUrl),
      }),
      text,
    });
    return true;
  } catch (e) {
    console.error("owner services-change email failed", e);
    return false;
  }
}

// Clinic notification: the patient rescheduled. A rescheduled
// confirmed cita drops back to pending and needs confirmation again.
async function sendRescheduleNotice({ appointment, when, wasConfirmed, panelUrl }) {
  try {
    const resend = resendClient();
    const line = wasConfirmed
      ? `La cita ${appointment.reference_code} se reprogramó para el ${when}. Como estaba confirmada, vuelve a pendiente y requiere confirmación en el Panel.`
      : `La cita ${appointment.reference_code} se reprogramó para el ${when}.`;
    await resend.emails.send({
      from: FROM,
      to: OWNER_EMAIL,
      reply_to: OWNER_EMAIL,
      subject: `Cita reprogramada — ${appointment.reference_code}`,
      html: emailShell({
        preheader: wasConfirmed
          ? "La cita se reprogramó y vuelve a pendiente."
          : "La cita se reprogramó.",
        title: "Cita reprogramada",
        staff: true,
        body:
          emailParagraph(
            wasConfirmed
              ? `La cita <strong>${escapeHtml(appointment.reference_code)}</strong> se reprogramó para el ${when}. Como estaba confirmada, vuelve a pendiente y requiere confirmación en el Panel.`
              : `La cita <strong>${escapeHtml(appointment.reference_code)}</strong> se reprogramó para el ${when}.`,
          ) + emailButton("Ver en el Panel", panelUrl),
      }),
      text: `${line}\n\nVer en el Panel: ${panelUrl}`,
    });
    return true;
  } catch (e) {
    console.error("reschedule notice failed", e);
    return false;
  }
}

// After the Dra marks a cita paid, she can ask the patient for a
// Google review: this email carries the review-form button. No
// price or total — the visit is already paid; only the date and the
// services, so the patient recognizes the visit.
async function sendReviewRequestEmail({ appointment, items, to }) {
  try {
    const resend = resendClient();
    const when = `${formatDateEs(appointment.date)} a las ${formatTime12h(appointment.start_time.slice(0, 5))}`;
    await resend.emails.send({
      from: FROM,
      to,
      reply_to: OWNER_EMAIL,
      subject: `Cuéntanos cómo te fue en tu cita — ${appointment.reference_code}`,
      html: emailShell({
        preheader: "Tu opinión nos ayuda a mejorar — déjanos una reseña en Google, solo toma un minuto.",
        title: "¿Cómo te fue en tu cita?",
        body:
          emailParagraph("Hola,") +
          emailParagraph(
            `Gracias por visitarnos en el ${CLINIC_NAME}. Nos encantaría saber cómo te fue:`,
          ) +
          emailDetails([
            ["Referencia", escapeHtml(appointment.reference_code)],
            ["Fecha", when],
            ["Servicios", itemsListCell(items)],
          ]) +
          emailParagraph(
            "¿Nos ayudas con una reseña en Google? Solo toma un minuto y nos ayuda mucho a que otras personas nos encuentren.",
          ) +
          emailButton("Dejar una reseña en Google", GOOGLE_REVIEW_URL) +
          emailParagraph("Gracias por confiar en nosotros."),
      }),
      text: [
        `Hola,`,
        ``,
        `Gracias por visitarnos en ${CLINIC_NAME}. Nos encantaría saber cómo te fue:`,
        ``,
        `Referencia: ${appointment.reference_code}`,
        `Fecha: ${when}`,
        `Servicios:`,
        itemsListText(items),
        ``,
        `¿Nos ayudas con una reseña en Google? Solo toma un minuto y nos ayuda mucho a que otras personas nos encuentren:`,
        `${GOOGLE_REVIEW_URL}`,
        ``,
        `Gracias por confiar en nosotros.`,
      ].join("\n"),
    });
    return true;
  } catch (e) {
    console.error("review-request email failed", e);
    return false;
  }
}

module.exports = {
  OWNER_EMAIL,
  FROM_EMAIL,
  FROM,
  CLINIC_NAME,
  CLINIC_PHONE,
  MAP_LINK,
  APPLE_MAPS_URL,
  ICON_URL,
  formatPrice,
  escapeHtml,
  emailShell,
  emailParagraph,
  emailLink,
  emailButton,
  emailDetails,
  sendOwnerBookingAlert,
  sendOwnerManualConfirmAlert,
  sendOwnerPatientConfirmedAlert,
  sendOwnerExpiredHoldsDigest,
  sendOwnerServicesChangeAlert,
  sendPatientVerificationEmail,
  sendPatientVerificationReceivedEmail,
  sendPatientHoldExpiredEmail,
  sendApprovalEmail,
  sendRejectionEmail,
  sendConfirmationRequestEmail,
  sendRescheduleConfirmationEmail,
  sendReminderEmail,
  sendSameDayReminderEmail,
  sendCancellationNotice,
  sendRescheduleNotice,
  sendReviewRequestEmail,
};
