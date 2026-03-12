import axios from "axios";
import logger from "./logger";

export interface SlackNotificationData {
  name?: string;
  phone?: string;
  postcode?: string;
  date?: string | number;
  lead_source?: string;
}

/**
 * Send a lead notification to the configured Slack webhook.
 * Silently logs errors — never crashes the API.
 */
export async function sendSlackNotification(
  data: SlackNotificationData,
): Promise<void> {
  const webhookUrl = process.env.SLACK_WEBHOOK_URL;

  if (!webhookUrl) {
    logger.warn(
      { event: "slack_skipped" },
      "SLACK_WEBHOOK_URL not set — notification skipped",
    );
    return;
  }

  const dateStr = data.date
    ? new Date(typeof data.date === "number" ? data.date : data.date).toLocaleString("en-GB", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: "Europe/London",
      })
    : "Unknown";

  const text = [
    "📞 *New Survey Booking*",
    "",
    `*Customer:* ${data.name || "—"}`,
    `*Phone:* ${data.phone || "—"}`,
    `*Postcode:* ${data.postcode || "—"}`,
    `*Appointment:* ${dateStr}`,
    `*Lead Source:* ${data.lead_source || "—"}`,
  ].join("\n");

  try {
    await axios.post(webhookUrl, { text }, { timeout: 8000 });
    logger.info({ event: "slack_sent" }, "Slack notification sent");
  } catch (err: any) {
    logger.error(
      { event: "slack_failed", err: err.message },
      "Failed to send Slack notification",
    );
  }
}
