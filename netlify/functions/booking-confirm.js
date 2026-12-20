// "Verificar mi correo" — the tokenized link in the verification email.
// GET ?token=<uuid> -> confirm_booking RPC -> redirect to the site's
// confirmation page with the outcome in the query string (it renders
// the estado values below). JSON is returned when the caller asks for it.
//
// Approval model: a verified WEB booking lands in 'pendiente'
// (awaiting the Dra), so the page shows the pending-approval state;
// a verified STAFF-created booking lands in 'confirmada' and the
// page shows the confirmed state. (Before the approval model this
// function forwarded the RPC's raw 'confirmed'/'expired' values, which
// the page never matched — the link landing always fell through to
// "Enlace no válido". Fixed here by mapping to the page's values.)
//
// Verify-first: the clinic alert for a web hold fires HERE, once the
// email owner clicks — not at booking creation. The RPC clears the
// token on success, so a repeat click returns 'invalid' and the alert
// can only fire once. A staff-created hold confirmed by the click
// fires a different alert (the cita is already confirmada) — same
// once-only guarantee.
const { serviceClient, siteOrigin } = require("./_booking/supabase");
const {
  sendOwnerBookingAlert,
  sendOwnerManualConfirmAlert,
  sendPatientVerificationReceivedEmail,
} = require("./_booking/email");
const { checkRateLimit, rateLimited } = require("./_booking/rateLimit");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

exports.handler = async (event) => {
  const throttle = await checkRateLimit(event, "booking-confirm", 10);
  if (!throttle.allowed) return rateLimited(throttle.resetAfter);
  const origin = siteOrigin(event);
  const token = (event.queryStringParameters || {}).token || "";
  const wantsJson = (event.headers.accept || "").includes("application/json");

  function respond(result, referenceCode, status) {
    if (wantsJson) {
      return {
        statusCode: result === "invalid" ? 404 : 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          result,
          referenceCode: referenceCode || null,
          status: status || null,
        }),
      };
    }
    // Map the RPC outcome to the confirmation page's estado values.
    const estado =
      result === "confirmed"
        ? status === "confirmada"
          ? "confirmada"
          : "pendiente"
        : result === "expired"
          ? "expirada"
          : "invalid";
    const qs = new URLSearchParams({ estado });
    if (referenceCode) qs.set("ref", referenceCode);
    return {
      statusCode: 302,
      headers: { Location: `${origin}/reservar/confirmacion/?${qs.toString()}` },
      body: "",
    };
  }

  if (!UUID_RE.test(token)) return respond("invalid");

  try {
    const supabase = serviceClient();
    const { data, error } = await supabase.rpc("confirm_booking", { p_token: token });
    if (error) throw error;

    // Web hold verified: alert the clinic now that the cita is real and
    // awaiting her decision. A failed send must never break the
    // redirect; the cita is pendiente in the Panel either way.
    if (data && data.result === "confirmed" && data.status === "pendiente" && data.appointment) {
      try {
        const appt = data.appointment;
        const [patientRes, itemsRes] = await Promise.all([
          supabase.from("patients").select("full_name,email,phone").eq("id", appt.patient_id).maybeSingle(),
          supabase
            .from("appointment_services")
            .select("service_name,unit_price,quantity,price_from,price_note")
            .eq("appointment_id", appt.id),
        ]);
        // Owner alert and patient email are independent: one failing
        // must not skip the other, and neither may break the redirect.
        try {
          await sendOwnerBookingAlert({
            appointment: appt,
            items: itemsRes.data || [],
            panelUrl: `${origin}/panel/`,
            patientName: patientRes.data ? patientRes.data.full_name : null,
            patientEmail: patientRes.data ? patientRes.data.email : null,
            patientPhone: patientRes.data ? patientRes.data.phone : null,
            intro:
              "Nueva cita desde la web (el paciente verificó su correo — pendiente de confirmación en el Panel).",
          });
        } catch (e) {
          console.error("owner alert after verification failed", e);
        }
        // The patient clicked verify and now waits on the Dra with no
        // email in between — tell them the verification landed and
        // the clinic will confirm shortly.
        if (patientRes.data && patientRes.data.email) {
          try {
            await sendPatientVerificationReceivedEmail({
              appointment: { ...appt, patients: patientRes.data },
              items: itemsRes.data || [],
              portalUrl: `${origin}/mi-cuenta/`,
              to: patientRes.data.email,
            });
          } catch (e) {
            console.error("patient verification-received email failed", e);
          }
        }
      } catch (e) {
        console.error("post-verification emails failed", e);
      }
    }

    // Staff-created hold confirmed by the patient's click: the cita
    // resolved straight to 'confirmada'. The Dra created it, but she
    // doesn't watch the Panel constantly — tell her the patient
    // confirmed, so she knows it's firm. Fires once, like the web
    // alert: the RPC clears the token, so a repeat click is 'invalid'.
    // A failed send must never break the redirect.
    if (data && data.result === "confirmed" && data.status === "confirmada" && data.appointment) {
      try {
        const appt = data.appointment;
        const [patientRes, itemsRes] = await Promise.all([
          supabase.from("patients").select("full_name,email,phone").eq("id", appt.patient_id).maybeSingle(),
          supabase
            .from("appointment_services")
            .select("service_name,unit_price,quantity,price_from,price_note")
            .eq("appointment_id", appt.id),
        ]);
        await sendOwnerManualConfirmAlert({
          appointment: appt,
          items: itemsRes.data || [],
          panelUrl: `${origin}/panel/`,
          patientName: patientRes.data ? patientRes.data.full_name : null,
          patientEmail: patientRes.data ? patientRes.data.email : null,
          patientPhone: patientRes.data ? patientRes.data.phone : null,
        });
      } catch (e) {
        console.error("owner manual-confirm alert failed", e);
      }
    }

    const ref =
      data && data.appointment ? data.appointment.reference_code : null;
    return respond(data.result, ref, data.status || null);
  } catch (e) {
    console.error("booking-confirm error", e);
    return respond("invalid");
  }
};
