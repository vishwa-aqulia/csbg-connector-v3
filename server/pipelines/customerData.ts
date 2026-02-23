/**
 * Customer Data Pipeline
 * ─────────────────────────────────────────────────────────────────────────
 * Syncs Commusoft customer records (names, addresses, postcodes, emails,
 * phone numbers) to BigQuery.
 *
 * Destination: ai_intergration_data.customer_data
 *
 * Strategy:
 *  1. Paginate GET /api/v1/customers to retrieve all customer records.
 *  2. For each customer, paginate GET /api/v1/customers/{id}/contacts to
 *     pull telephone numbers and email addresses.
 *  3. Normalise phone numbers to E.164 format (UK +44 default).
 *  4. Write to BigQuery with MERGE on customer_id – no duplicates, no
 *     full table drops. New customers are inserted, changed records are
 *     updated, deleted customers are removed.
 *
 * The resulting table powers fast phone-number lookups for the AI
 * receptionist agent via the BigQuery "Enrich Calls" Cloud Function.
 */

import type { AppSettings } from "../lib/settings";
import { CommusoftClient } from "../lib/commusoftClient";

// ─── Row shape ──────────────────────────────────────────────────────────────

export interface CustomerDataRow {
  customer_id: number;
  first_name: string | null;
  last_name: string | null;
  address_line1: string | null;
  address_line2: string | null;
  address_line3: string | null;
  town: string | null;
  county: string | null;
  postcode: string | null;
  /** Comma-separated list of normalised phone numbers (E.164 where possible) */
  phone_numbers: string | null;
  /** Primary phone number (first in list) – indexed for fast lookup */
  primary_phone: string | null;
  /** Primary email address */
  email: string | null;
  /** All email addresses, comma-separated */
  emails: string | null;
  account_number: string | null;
  extracted_at: string;
}

// ─── BigQuery schema ─────────────────────────────────────────────────────────

export const CUSTOMER_DATA_BIGQUERY_SCHEMA = [
  { name: "customer_id",    type: "INT64",     mode: "REQUIRED" },
  { name: "first_name",     type: "STRING",    mode: "NULLABLE" },
  { name: "last_name",      type: "STRING",    mode: "NULLABLE" },
  { name: "address_line1",  type: "STRING",    mode: "NULLABLE" },
  { name: "address_line2",  type: "STRING",    mode: "NULLABLE" },
  { name: "address_line3",  type: "STRING",    mode: "NULLABLE" },
  { name: "town",           type: "STRING",    mode: "NULLABLE" },
  { name: "county",         type: "STRING",    mode: "NULLABLE" },
  { name: "postcode",       type: "STRING",    mode: "NULLABLE" },
  { name: "phone_numbers",  type: "STRING",    mode: "NULLABLE" },
  { name: "primary_phone",  type: "STRING",    mode: "NULLABLE" },
  { name: "email",          type: "STRING",    mode: "NULLABLE" },
  { name: "emails",         type: "STRING",    mode: "NULLABLE" },
  { name: "account_number", type: "STRING",    mode: "NULLABLE" },
  { name: "extracted_at",   type: "TIMESTAMP", mode: "NULLABLE" },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Normalise a phone number to E.164 format for UK numbers.
 * Non-UK / unrecognised formats are returned cleaned of whitespace/dashes.
 */
function normalisePhone(raw: string, countryCode?: string): string {
  if (!raw) return "";
  let cleaned = raw.replace(/[\s\-().]/g, "");
  const cc = (countryCode || "44").replace(/^\+/, "");

  // Already in E.164
  if (cleaned.startsWith("+")) return cleaned;

  // UK leading-zero → +44
  if (cc === "44" && cleaned.startsWith("0")) {
    return `+44${cleaned.slice(1)}`;
  }

  // Has explicit country code without +
  if (cleaned.startsWith(cc)) {
    return `+${cleaned}`;
  }

  // Fallback: add + prefix only if looks like a full number
  if (cleaned.length >= 10) return `+${cc}${cleaned}`;
  return cleaned;
}

function safeStr(v: any): string | null {
  if (v === null || v === undefined || v === "") return null;
  return String(v).trim() || null;
}

function safeInt(v: any): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = parseInt(String(v), 10);
  return isNaN(n) ? null : n;
}

// ─── Commusoft API fetch helpers ──────────────────────────────────────────────

/**
 * Fetch a single page of customers from /api/v1/customers.
 * Returns the array of raw customer objects (or empty array on error).
 */
async function fetchCustomerPage(
  commusoft: CommusoftClient,
  page: number,
  pageSize = 200
): Promise<any[]> {
  try {
    const body = await (commusoft as any).getJson("/api/v1/customers", {
      params: { page, maxresults: pageSize, per_page: pageSize, limit: pageSize },
    });
    if (!body) return [];
    if (Array.isArray(body)) return body;
    // Some Commusoft responses wrap records
    for (const key of ["Customers", "customers", "Data", "data", "Results", "results"]) {
      if (Array.isArray((body as any)[key])) return (body as any)[key];
    }
    return [];
  } catch (err) {
    console.error(`[CustomerData] Error fetching customer page ${page}:`, err);
    return [];
  }
}

/**
 * Fetch contacts for a single customer to extract phones + emails.
 * Returns arrays of {phone, countryCode} and {email}.
 */
async function fetchCustomerContacts(
  commusoft: CommusoftClient,
  customerId: number
): Promise<{ phones: Array<{ number: string; countryCode: string }>; emails: string[] }> {
  try {
    const body = await (commusoft as any).getJson(`/api/v1/customers/${customerId}/contacts`, {
      params: { maxresults: 50 },
    });
    if (!body) return { phones: [], emails: [] };

    const contacts: any[] = Array.isArray(body)
      ? body
      : (body as any).Contacts || (body as any).contacts || (body as any).data || [];

    const phones: Array<{ number: string; countryCode: string }> = [];
    const emails: string[] = [];

    for (const contact of contacts) {
      // Telephone numbers (array)
      const telArray: any[] =
        contact.contactstelephone ||
        contact.ContactsTelephone ||
        contact.telephones ||
        contact.phones ||
        [];
      for (const tel of telArray) {
        const number = String(
          tel.telephonenumber || tel.TelephoneNumber || tel.number || ""
        ).trim();
        const cc = String(tel.countrycode || tel.CountryCode || "44").replace(/^\+/, "");
        if (number) phones.push({ number, countryCode: cc });
      }

      // Email (usually a string or in contactsemail)
      const emailObj =
        contact.contactsemail || contact.ContactsEmail || contact.email || contact.Email || null;
      if (emailObj) {
        const emailStr = typeof emailObj === "string"
          ? emailObj
          : String(emailObj.emailaddress || emailObj.EmailAddress || "").trim();
        if (emailStr && emailStr.includes("@")) emails.push(emailStr);
      }
    }

    return { phones, emails };
  } catch {
    return { phones: [], emails: [] };
  }
}

// ─── Build preview (and full) dataset ────────────────────────────────────────

export interface CustomerDataPreviewResult {
  rows: CustomerDataRow[];
  stats: {
    totalCustomers: number;
    withPhone: number;
    withEmail: number;
    withAddress: number;
  };
}

export async function buildCustomerDataPreview(
  _settings: AppSettings,
  commusoft: CommusoftClient,
  previewLimit = 50
): Promise<CustomerDataPreviewResult> {
  const extractedAt = new Date().toISOString();
  const rows: CustomerDataRow[] = [];

  console.log("[CustomerData] Starting customer fetch from Commusoft...");

  let page = 1;
  const pageSize = 200;
  let totalFetched = 0;

  // ── Step 1: Paginate customers ───────────────────────────────────────────
  outerLoop:
  while (true) {
    const rawCustomers = await fetchCustomerPage(commusoft, page, pageSize);
    if (rawCustomers.length === 0) break;

    console.log(`[CustomerData] Page ${page}: ${rawCustomers.length} customers`);

    // ── Step 2: Enrich each customer with contacts ─────────────────────────
    for (const c of rawCustomers) {
      const customerId = safeInt(c.id || c.ID || c.customerId) ?? 0;
      if (!customerId) continue;

      const contacts = await fetchCustomerContacts(commusoft, customerId);

      const normalisedPhones = contacts.phones.map((p) =>
        normalisePhone(p.number, p.countryCode)
      ).filter(Boolean);

      const row: CustomerDataRow = {
        customer_id: customerId,
        first_name: safeStr(c.firstname || c.firstName || c.FirstName),
        last_name:  safeStr(c.surname || c.Surname || c.lastName || c.LastName),
        address_line1: safeStr(c.addressline1 || c.addressLine1 || c.AddressLine1),
        address_line2: safeStr(c.addressline2 || c.addressLine2 || c.AddressLine2),
        address_line3: safeStr(c.addressline3 || c.addressLine3 || c.AddressLine3),
        town:    safeStr(c.town    || c.Town    || c.city  || c.City),
        county:  safeStr(c.county  || c.County),
        postcode: safeStr(c.postcode || c.Postcode || c.PostCode),
        phone_numbers: normalisedPhones.length > 0 ? normalisedPhones.join(",") : null,
        primary_phone: normalisedPhones[0] ?? null,
        email:  contacts.emails[0] ?? null,
        emails: contacts.emails.length > 0 ? contacts.emails.join(",") : null,
        account_number: safeStr(
          c.accountnumber || c.accountNumber || c.AccountNumber || c.account_number
        ),
        extracted_at: extractedAt,
      };

      rows.push(row);
      totalFetched++;

      if (rows.length >= previewLimit) break outerLoop;
    }

    if (rawCustomers.length < pageSize) break;
    page++;
  }

  console.log(`[CustomerData] Fetched ${rows.length} customers`);

  return {
    rows,
    stats: {
      totalCustomers: rows.length,
      withPhone:   rows.filter((r) => r.primary_phone).length,
      withEmail:   rows.filter((r) => r.email).length,
      withAddress: rows.filter((r) => r.address_line1).length,
    },
  };
}
