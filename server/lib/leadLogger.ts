import fs from "fs/promises";
import path from "path";
import logger from "./logger";

const LOG_FILE = path.resolve(process.cwd(), "server/logs/lead-events.json");

export interface LeadEvent {
  timestamp: string;
  phone?: string;
  name?: string;
  email?: string;
  postcode?: string;
  lead_source?: string;
  customer_type?: string;
  hubspot_contact_id?: string;
  commusoft_id?: string | number | null;
  appointment_date?: string;
  status: "meeting_booked" | "no_booking" | "error" | string;
  notes?: string;
}

/**
 * Append a lead event to the JSON log file.
 * Non-blocking — errors are logged but never crash the API.
 */
export async function logLeadEvent(event: LeadEvent): Promise<void> {
  const entry: LeadEvent = {
    ...event,
    timestamp: event.timestamp || new Date().toISOString(),
  };

  try {
    // Read existing log or initialise empty array
    let existing: LeadEvent[] = [];
    try {
      const raw = await fs.readFile(LOG_FILE, "utf-8");
      existing = JSON.parse(raw);
      if (!Array.isArray(existing)) existing = [];
    } catch {
      // File doesn't exist yet — start fresh
      existing = [];
    }

    existing.push(entry);

    // Ensure the directory exists
    await fs.mkdir(path.dirname(LOG_FILE), { recursive: true });
    await fs.writeFile(LOG_FILE, JSON.stringify(existing, null, 2), "utf-8");

    logger.info({ event: "lead_logged", status: entry.status, phone: entry.phone }, "Lead event logged");
  } catch (err: any) {
    logger.error({ event: "lead_log_failed", err: err.message }, "Failed to write lead event log");
  }
}
