// TEMPORARY test endpoint (Dec 18, 2026): sends one email with five
// labeled button variants to the user's test address, so we can see
// which markup Gmail's iOS app renders full-width. The v2 button fix
// (width on table + cell) did NOT work — Gmail still shrank them.
// DELETE this file after the test.
const { Resend } = require("resend");

const SAGE = "#3e4c35";
const SANS = "Arial,Helvetica,sans-serif";

function shell(body) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f4f2;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center" style="padding:16px 12px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:600px;max-width:600px;background:#ffffff;"><tr><td style="padding:32px 24px 32px;">${body}</td></tr></table></td></tr></table></body></html>`;
}

function label(text) {
  return `<p style="margin:24px 0 8px;font-family:${SANS};font-size:13px;color:#6b7280;">${text}</p>`;
}

exports.handler = async () => {
  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const variants = [
      label("A — botón estándar (el de los otros correos)") +
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:28px 0;"><tr><td align="center" bgcolor="${SAGE}" style="border-radius:8px;background:${SAGE};"><a href="https://example.com/a" style="display:block;padding:15px 20px;font-family:${SANS};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px;">Confirmar cita</a></td></tr></table>`,
      label("B — botón con div (sin tabla)") +
        `<div style="background:${SAGE};border-radius:14px;"><a href="https://example.com/b" style="display:block;padding:20px 20px;font-family:${SANS};font-size:19px;font-weight:bold;color:#ffffff;text-decoration:none;text-align:center;">✓&nbsp; Confirmar cita</a></div>`,
      label("C — tabla simple, sin width en el estilo") +
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:14px 0 0;"><tr><td align="center" bgcolor="${SAGE}" style="border-radius:14px;background:${SAGE};"><a href="https://example.com/c" style="display:block;padding:20px 20px;font-family:${SANS};font-size:19px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:14px;">✓&nbsp; Confirmar cita</a></td></tr></table>`,
      label("D — tabla con align=center") +
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" align="center" style="width:100%;margin:14px 0 0;"><tr><td width="100%" align="center" bgcolor="${SAGE}" style="border-radius:14px;background:${SAGE};"><a href="https://example.com/d" style="display:block;padding:20px 20px;font-family:${SANS};font-size:19px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:14px;">✓&nbsp; Confirmar cita</a></td></tr></table>`,
      label("E — fondo en el enlace") +
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:14px 0 0;"><tr><td><a href="https://example.com/e" style="display:block;background:${SAGE};border-radius:14px;padding:20px 20px;font-family:${SANS};font-size:19px;font-weight:bold;color:#ffffff;text-decoration:none;text-align:center;">✓&nbsp; Confirmar cita</a></td></tr></table>`,
    ].join("");
    const html = shell(
      `<p style="margin:0 0 8px;font-family:${SANS};font-size:16px;">Prueba de botones — dime cuáles se ven de ancho completo:</p>` +
        variants,
    );
    const result = await resend.emails.send({
      from: "Centro Estético Dra. Cristabel Hernández <cristabel@mail.cristabelhernandez.com>",
      to: "mr.luiscastillo@gmail.com",
      reply_to: "cristabel@cristabelhernandez.com",
      subject: "Prueba de botones — correo de prueba",
      html,
    });
    if (result.error) {
      return { statusCode: 500, body: JSON.stringify({ error: String(result.error) }) };
    }
    return {
      statusCode: 200,
      body: JSON.stringify({ sent: true, id: result.data && result.data.id }),
    };
  } catch (e) {
    console.error("test-buttons error", e);
    return { statusCode: 500, body: JSON.stringify({ error: "test_buttons_failed" }) };
  }
};
