import nodemailer from "nodemailer";
import logger from "./logger";

const OFFICE_EMAIL = "enquiries@aquila-plumbing.com";

// Single reusable transporter — created once at module load
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

export interface BookingNotificationData {
  name: string;
  phone: string;
  email: string;
  postcode: string;
  appointmentDate: string;
  leadSource?: string;
  customerType?: string;
  commusoftId?: string | number | null;
}

export interface UrgentNotificationData {
  phone: string;
  name?: string;
  reason?: string;
}

/**
 * Send a survey booking notification to the office.
 * Subject: Survey Booked — {name} — {postcode} — {date}
 */
export async function sendOfficeNotification(
  data: BookingNotificationData,
): Promise<void> {
  const dateStr = data.appointmentDate
    ? new Date(data.appointmentDate).toLocaleString("en-GB", {
        dateStyle: "full",
        timeStyle: "short",
        timeZone: "Europe/London",
      })
    : "Unknown";

  const subject = `Survey Booked — ${data.name} — ${data.postcode} — ${dateStr}`;

  const html = `
    <h2>New Survey Booking</h2>
    <table style="border-collapse:collapse;font-family:sans-serif;font-size:14px;">
      <tr><td style="padding:6px 12px;font-weight:bold;">Customer Name</td><td style="padding:6px 12px;">${data.name}</td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Phone</td><td style="padding:6px 12px;">${data.phone || "—"}</td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Email</td><td style="padding:6px 12px;">${data.email || "—"}</td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Postcode</td><td style="padding:6px 12px;">${data.postcode || "—"}</td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Appointment Date</td><td style="padding:6px 12px;">${dateStr}</td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Lead Source</td><td style="padding:6px 12px;">${data.leadSource || "—"}</td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Customer Type</td><td style="padding:6px 12px;">${data.customerType || "—"}</td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Commusoft ID</td><td style="padding:6px 12px;">${data.commusoftId || "—"}</td></tr>
    </table>
  `;

  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: OFFICE_EMAIL,
      subject,
      html,
    });
    logger.info({ event: "email_sent", type: "booking", to: OFFICE_EMAIL }, "Office notification sent");
  } catch (err: any) {
    logger.error({ event: "email_failed", type: "booking", err: err.message }, "Failed to send office notification");
  }
}

/**
 * Send an urgent follow-up notification when no booking was made.
 * Subject: URGENT — No Booking — {phone}
 */
export async function sendUrgentNotification(
  data: UrgentNotificationData,
): Promise<void> {
  const subject = `URGENT — No Booking — ${data.phone}`;

  const html = `
    <h2 style="color:#cc0000;">⚠️ Urgent: No Appointment Booked</h2>
    <p>A customer called but did not complete a booking. Office staff should follow up manually.</p>
    <table style="border-collapse:collapse;font-family:sans-serif;font-size:14px;">
      <tr><td style="padding:6px 12px;font-weight:bold;">Phone</td><td style="padding:6px 12px;">${data.phone}</td></tr>
      ${data.name ? `<tr><td style="padding:6px 12px;font-weight:bold;">Name</td><td style="padding:6px 12px;">${data.name}</td></tr>` : ""}
      ${data.reason ? `<tr><td style="padding:6px 12px;font-weight:bold;">Reason</td><td style="padding:6px 12px;">${data.reason}</td></tr>` : ""}
    </table>
  `;

  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: OFFICE_EMAIL,
      subject,
      html,
    });
    logger.info({ event: "email_sent", type: "urgent", to: OFFICE_EMAIL }, "Urgent notification sent");
  } catch (err: any) {
    logger.error({ event: "email_failed", type: "urgent", err: err.message }, "Failed to send urgent notification");
  }
}
