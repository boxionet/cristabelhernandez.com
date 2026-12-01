// The Dra's decision on a pending online booking or a staff-created
// hold. Admin session required — patients can never call this. The
// status change and the patient email happen together so the two can
// never disagree:
//   approve -> status 'confirmada' + approval email (with calendar invite)
//   reject  -> status 'cancelada'  + rejection email + internal note
// Re-deciding an already-decided cita answers the current state and
// never re-sends the email.
const { serviceClient, getAuthUser, isAdmin, json, siteOrigin } = require("./_booking/supabase");
const { sendApprovalEmail, sendRejectionEmail } = require("./_booking/email");

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });
  try {
    const body = JSON.parse(event.body || "{}");
    if (!body.appointmentId) return json(400, { error: "bad_request" });
    if (body.action !== "approve" && body.action !== "reject")
      return json(400, { error: "bad_action" });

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

    const target = body.action === "approve" ? "confirmada" : "cancelada";
    if (appointment.status === target) {
      return json(200, { status: target, already: true, emailSent: false });
    }
    // Approve covers both queues that await a decision: a 'pendiente'
    // web booking and a 'por_confirmar' staff-created hold. Reject is
    // pendiente-only — a hold is released from the Panel, not rejected.
    const allowed =
      body.action === "approve"
        ? ["pendiente", "por_confirmar"]
        : ["pendiente"];
    if (!allowed.includes(appointment.status)) {
      return json(409, { error: "invalid_status", status: appointment.status });
    }

    const patch = { status: target };
    if (body.action === "reject") {
      const prev = (appointment.internal_notes || "").trim();
      patch.internal_notes = prev
        ? `${prev}\nNo confirmada por el centro.`
        : "No confirmada por el centro.";
    }
    if (body.action === "approve" && appointment.status === "por_confirmar") {
      // A staff-created hold confirmed by the Dra: link the patient
      // row (find-or-create by email) and clear the guest fields, the
      // same linking confirmHold used to do from the Panel. A
      // pendiente web booking already carries its patient link (or
      // guest email), so nothing to link there.
      let patientId = appointment.patient_id;
      if (!patientId && appointment.guest_email) {
        const { data: existing } = await supabase
          .from("patients")
          .select("id")
          .ilike("email", appointment.guest_email.replace(/[%_\\]/g, "\\$&"))
          .maybeSingle();
        if (existing) {
          patientId = existing.id;
        } else {
          const { data: created, error: createError } = await supabase
            .from("patients")
            .insert({
              full_name: appointment.guest_name || appointment.guest_email,
              email: appointment.guest_email,
              phone: appointment.guest_phone,
            })
            .select("id")
            .single();
          if (createError) throw createError;
          patientId = created.id;
        }
      }
      patch.patient_id = patientId;
      patch.confirmation_token = null;
      patch.confirmation_expires_at = null;
      patch.guest_name = null;
      patch.guest_email = null;
      patch.guest_phone = null;
    }
    const { error: updateError } = await supabase
      .from("appointments")
      .update(patch)
      .eq("id", appointment.id);
    if (updateError) throw updateError;

    const { data: items } = await supabase
      .from("appointment_services")
      .select("service_name,unit_price,quantity,price_from,price_note")
      .eq("appointment_id", appointment.id);

    const to = appointment.patients?.email || appointment.guest_email || null;
    let emailSent = false;
    if (to) {
      const origin = siteOrigin(event);
      const args = {
        appointment: { ...appointment, status: target },
        items: items || [],
        portalUrl: `${origin}/mi-cuenta/`,
        to,
      };
      emailSent =
        body.action === "approve"
          ? await sendApprovalEmail(args)
          : await sendRejectionEmail(args);
    }

    return json(200, { status: target, already: false, emailSent });
  } catch (e) {
    console.error("booking-decide error", e);
    return json(500, { error: "decide_failed" });
  }
};
