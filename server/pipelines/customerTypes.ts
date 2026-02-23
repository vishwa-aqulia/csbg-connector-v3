/**
 * Customer Types Pipeline
 * ─────────────────────────────────────────────────────────────────────────────
 * Fetches all Commusoft customer types (Domestic, Commercial, Landlord, etc.)
 * and writes them to BigQuery.
 *
 * Destination: ai_intergration_data.customer_types
 *
 * Strategy:
 *  WRITE_TRUNCATE — this is a small reference table (typically < 10 rows).
 *  Rebuild it fully on every run.
 *
 * Why this exists:
 *  When the AI receptionist creates a new customer in Commusoft it must supply
 *  a customer type ID. Rather than hardcoding this or requiring manual config,
 *  the Suggested Appointments service queries this table at runtime to find
 *  the correct ID for the default type (e.g. "Domestic").
 *
 *  It also means if Aquila ever renames or restructures their customer types
 *  in Commusoft, a single pipeline re-run keeps everything in sync.
 */

import type { AppSettings } from "../lib/settings";
import { CommusoftClient } from "../lib/commusoftClient";

// ─── Row shape ────────────────────────────────────────────────────────────────

export interface CustomerTypeRow {
  /** Primary key — the ID Commusoft uses on POST /api/v1/customers/{customerTypeId} */
  customer_type_id: number;
  /** Human-readable name, e.g. "Domestic", "Commercial", "Landlord" */
  description: string;
  /** Customer-facing label used in portals */
  customer_description: string | null;
  /** Whether a company name is required for this type */
  company_name_required: boolean;
  /** Address type: "job_address", "customer_address", etc. */
  type_of_job_address: string | null;
  /** Display order in Commusoft UI */
  display_order: number | null;
  /** ISO timestamp */
  extracted_at: string;
}

// ─── BigQuery schema ──────────────────────────────────────────────────────────

export const CUSTOMER_TYPES_BIGQUERY_SCHEMA = [
  { name: "customer_type_id",       type: "INT64",     mode: "REQUIRED" },
  { name: "description",            type: "STRING",    mode: "REQUIRED" },
  { name: "customer_description",   type: "STRING",    mode: "NULLABLE" },
  { name: "company_name_required",  type: "BOOL",      mode: "NULLABLE" },
  { name: "type_of_job_address",    type: "STRING",    mode: "NULLABLE" },
  { name: "display_order",          type: "INT64",     mode: "NULLABLE" },
  { name: "extracted_at",           type: "TIMESTAMP", mode: "NULLABLE" },
];

// ─── Commusoft API shape (partial) ────────────────────────────────────────────

interface CommusoftCustomerType {
  id: number;
  description?: string;
  customerdescription?: string;
  companynamerequired?: boolean | string | null;
  typeofjobaddress?: string | null;
  order?: number | null;
}

// ─── Fetch from Commusoft ─────────────────────────────────────────────────────

async function fetchCustomerTypes(
  commusoft: CommusoftClient
): Promise<CommusoftCustomerType[]> {
  const items = await commusoft.listAll(
    "/customertypes",
    {}
  ) as CommusoftCustomerType[];
  console.log(`[CustomerTypes] Fetched ${items.length} customer types from Commusoft`);
  return items;
}

// ─── Preview ──────────────────────────────────────────────────────────────────

export async function buildCustomerTypesPreview(
  _settings: AppSettings,
  commusoft: CommusoftClient
): Promise<{
  rows: CustomerTypeRow[];
  stats: { totalCustomerTypes: number };
}> {
  const rawItems = await fetchCustomerTypes(commusoft);
  const extractedAt = new Date().toISOString();

  const rows: CustomerTypeRow[] = rawItems.map((item) => ({
    customer_type_id:      item.id,
    description:           item.description || "",
    customer_description:  item.customerdescription ?? null,
    company_name_required: Boolean(item.companynamerequired),
    type_of_job_address:   item.typeofjobaddress ?? null,
    display_order:         item.order ?? null,
    extracted_at:          extractedAt,
  }));

  return { rows, stats: { totalCustomerTypes: rows.length } };
}

// ─── Full build (same as preview — list is always small) ─────────────────────

export async function buildAllCustomerTypes(
  settings: AppSettings,
  commusoft: CommusoftClient
): Promise<{
  rows: CustomerTypeRow[];
  stats: { totalCustomerTypes: number };
}> {
  return buildCustomerTypesPreview(settings, commusoft);
}
