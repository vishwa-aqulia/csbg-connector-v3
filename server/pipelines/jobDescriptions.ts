/**
 * Job Descriptions Pipeline
 * ─────────────────────────────────────────────────────────────────────────────
 * Fetches all Commusoft job descriptions, enriches each one with OpenAI-
 * generated customer phrases, then writes the result to BigQuery.
 *
 * Destination: ai_intergration_data.job_descriptions
 *
 * Strategy:
 *  1. Fetch GET /api/v1/jobdescriptions (paginated, typically a small list).
 *  2. For each job description, call OpenAI to generate:
 *       - A list of keywords an engineer or office might use
 *       - A list of phrases a domestic customer might say on the phone
 *  3. Write all rows to BigQuery with WRITE_TRUNCATE (full refresh each time,
 *     since this list rarely changes and is small).
 *
 * The resulting table is loaded by the Suggested Appointments microservice at
 * startup. When a caller describes their problem, the service scores the
 * caller's words against the stored phrases to find the best matching
 * Commusoft job_description_id.
 *
 * Re-run this pipeline whenever:
 *  - New job descriptions are added in Commusoft System Settings
 *  - You want to refresh/improve the AI-generated phrases
 */

import OpenAI from "openai";
import type { AppSettings } from "../lib/settings";
import { CommusoftClient } from "../lib/commusoftClient";

// ─── Row shape ───────────────────────────────────────────────────────────────

export interface JobDescriptionRow {
  /** Primary key from Commusoft Settings_JobDescriptions */
  job_description_id: number;
  /** Exact text from Commusoft (e.g. "Boiler Service") */
  commusoft_name: string;
  /** Job duration in minutes from Commusoft */
  duration_mins: number | null;
  /** Default quoted price from Commusoft */
  price: number | null;
  /** Whether this job shows in the customer portal */
  appear_in_customer_login: boolean;
  /** Whether this job shows in web booking */
  appear_in_web_booking: boolean;
  /**
   * JSON array of short keywords/phrases an engineer or office would use.
   * Stored as a JSON string so BigQuery can hold the array in a single STRING
   * column without requiring REPEATED fields (simpler schema for the matcher).
   * Example: '["boiler service","annual service","gas service","service visit"]'
   */
  keywords_json: string;
  /**
   * JSON array of full phrases a domestic customer might say on the phone.
   * Example: '["my boiler needs a service","can I book a gas service","annual boiler check"]'
   */
  phrases_json: string;
  /** ISO timestamp of when this row was generated */
  enriched_at: string;
}

// ─── BigQuery schema ──────────────────────────────────────────────────────────

export const JOB_DESCRIPTIONS_BIGQUERY_SCHEMA = [
  { name: "job_description_id",       type: "INT64",   mode: "REQUIRED" },
  { name: "commusoft_name",           type: "STRING",  mode: "REQUIRED" },
  { name: "duration_mins",            type: "INT64",   mode: "NULLABLE" },
  { name: "price",                    type: "FLOAT64", mode: "NULLABLE" },
  { name: "appear_in_customer_login", type: "BOOL",    mode: "NULLABLE" },
  { name: "appear_in_web_booking",    type: "BOOL",    mode: "NULLABLE" },
  { name: "keywords_json",            type: "STRING",  mode: "NULLABLE" },
  { name: "phrases_json",             type: "STRING",  mode: "NULLABLE" },
  { name: "enriched_at",              type: "TIMESTAMP", mode: "NULLABLE" },
];

// ─── Commusoft API shape (partial) ────────────────────────────────────────────

interface CommusoftJobDescription {
  id: number;
  description: string;
  timetocomplete?: number | null;
  price?: number | null;
  appearincustomerlogin?: boolean | string | null;
  appearinwebbooking?: boolean | string | null;
}

// ─── OpenAI enrichment ────────────────────────────────────────────────────────

async function enrichWithOpenAI(jobName: string): Promise<{
  keywords: string[];
  phrases: string[];
}> {
  const openai = new OpenAI({
    apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
    baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
  });

  const prompt = `You are an expert in UK domestic plumbing, heating, gas, electrical, and renewable energy services.

A field service company uses the following job type in their scheduling system: "${jobName}"

Your task is to generate two lists:

1. KEYWORDS: Short terms (1–4 words each) that an office admin or engineer would use to refer to this job type internally.
2. PHRASES: Full sentences or questions that a real UK domestic customer might say over the phone when calling to book this type of work. These should sound natural and conversational, not technical.

Rules:
- Generate at least 8 keywords and at least 15 customer phrases.
- Phrases should cover a range of ways people describe the same problem (formal, informal, urgent, vague).
- Include common UK spellings and informal terms (e.g. "boiler's playing up", "combi boiler", "radiators not working").
- Do NOT include phrases that clearly belong to a different job type.
- Respond ONLY with valid JSON in this exact format, no other text:
{
  "keywords": ["keyword one", "keyword two"],
  "phrases": ["phrase one", "phrase two"]
}`;

  try {
    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      max_tokens: 1000,
      temperature: 0.4,
      response_format: { type: "json_object" },
    });

    const content = response.choices[0]?.message?.content || "{}";
    const parsed = JSON.parse(content);

    return {
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords : [],
      phrases: Array.isArray(parsed.phrases) ? parsed.phrases : [],
    };
  } catch (err: any) {
    console.warn(`[JobDescriptions] OpenAI enrichment failed for "${jobName}": ${err.message}`);
    // Return empty arrays — the row will still be written, just without phrases.
    // The matcher will fall back to keyword matching on commusoft_name alone.
    return { keywords: [], phrases: [] };
  }
}

// ─── Fetch from Commusoft ─────────────────────────────────────────────────────

function getFieldCI(obj: any, ...names: string[]): any {
  if (!obj || typeof obj !== "object") return undefined;
  for (const name of names) {
    if (obj[name] !== undefined) return obj[name];
  }
  const lower = names.map((n) => n.toLowerCase());
  for (const key of Object.keys(obj)) {
    if (lower.includes(key.toLowerCase())) return obj[key];
  }
  return undefined;
}

function normalizeJobDescription(raw: any): CommusoftJobDescription | null {
  const id = getFieldCI(raw, "id", "ID", "Id");
  const description = getFieldCI(raw, "description", "Description", "name", "Name");
  if (id == null || !description) return null;
  return {
    id: Number(id),
    description: String(description),
    timetocomplete: getFieldCI(raw, "timetocomplete", "TimeToComplete", "duration") ?? null,
    price: getFieldCI(raw, "price", "Price") ?? null,
    appearincustomerlogin: getFieldCI(raw, "appearincustomerlogin", "AppearInCustomerLogin"),
    appearinwebbooking: getFieldCI(raw, "appearinwebbooking", "AppearInWebBooking"),
  };
}

async function fetchJobDescriptions(
  commusoft: CommusoftClient
): Promise<CommusoftJobDescription[]> {
  const rawItems = await commusoft.listAll("/jobdescriptions", {});

  if (rawItems.length === 0) {
    console.warn("[JobDescriptions] listAll returned 0 items — trying raw getJson fallback");
    const rawBody = await commusoft.getJson("/jobdescriptions");
    if (rawBody && typeof rawBody === "object") {
      console.log(`[JobDescriptions] Raw response keys: ${Object.keys(rawBody).join(", ")}`);
      const arr = Array.isArray(rawBody)
        ? rawBody
        : Object.values(rawBody).find((v) => Array.isArray(v)) as any[] || [];
      if (arr.length > 0) {
        console.log(`[JobDescriptions] Fallback found ${arr.length} items, sample keys: ${Object.keys(arr[0]).join(", ")}`);
        const normalized = arr.map(normalizeJobDescription).filter(Boolean) as CommusoftJobDescription[];
        console.log(`[JobDescriptions] Fetched ${normalized.length} job descriptions from Commusoft (via fallback)`);
        return normalized;
      }
    }
  }

  const normalized = rawItems.map(normalizeJobDescription).filter(Boolean) as CommusoftJobDescription[];
  console.log(`[JobDescriptions] Fetched ${normalized.length} job descriptions from Commusoft`);
  return normalized;
}

// ─── Build preview (fetch + enrich) ──────────────────────────────────────────

export async function buildJobDescriptionsPreview(
  _settings: AppSettings,
  commusoft: CommusoftClient,
  limit = 5
): Promise<{
  rows: JobDescriptionRow[];
  stats: {
    totalJobDescriptions: number;
    enrichedCount: number;
    failedEnrichment: number;
    previewLimit: number;
  };
}> {
  const rawItems = await fetchJobDescriptions(commusoft);
  const previewItems = rawItems.slice(0, limit);

  const enrichedAt = new Date().toISOString();
  let enrichedCount = 0;
  let failedEnrichment = 0;

  const rows: JobDescriptionRow[] = [];

  for (const item of previewItems) {
    console.log(`[JobDescriptions] Enriching: "${item.description}" (ID ${item.id})`);

    const { keywords, phrases } = await enrichWithOpenAI(item.description);

    if (keywords.length > 0 || phrases.length > 0) {
      enrichedCount++;
    } else {
      failedEnrichment++;
    }

    rows.push({
      job_description_id:       item.id,
      commusoft_name:           item.description,
      duration_mins:            item.timetocomplete ?? null,
      price:                    item.price ?? null,
      appear_in_customer_login: Boolean(item.appearincustomerlogin),
      appear_in_web_booking:    Boolean(item.appearinwebbooking),
      keywords_json:            JSON.stringify(keywords),
      phrases_json:             JSON.stringify(phrases),
      enriched_at:              enrichedAt,
    });
  }

  return {
    rows,
    stats: {
      totalJobDescriptions: rawItems.length,
      enrichedCount,
      failedEnrichment,
      previewLimit: limit,
    },
  };
}

// ─── Full run (fetch + enrich all) ───────────────────────────────────────────

export async function buildAllJobDescriptions(
  _settings: AppSettings,
  commusoft: CommusoftClient
): Promise<{
  rows: JobDescriptionRow[];
  stats: {
    totalJobDescriptions: number;
    enrichedCount: number;
    failedEnrichment: number;
  };
}> {
  const rawItems = await fetchJobDescriptions(commusoft);
  const enrichedAt = new Date().toISOString();
  let enrichedCount = 0;
  let failedEnrichment = 0;

  const rows: JobDescriptionRow[] = [];

  for (const item of rawItems) {
    console.log(`[JobDescriptions] Enriching: "${item.description}" (ID ${item.id})`);

    const { keywords, phrases } = await enrichWithOpenAI(item.description);

    if (keywords.length > 0 || phrases.length > 0) {
      enrichedCount++;
    } else {
      failedEnrichment++;
      console.warn(`[JobDescriptions] No phrases generated for "${item.description}" — stored with empty arrays`);
    }

    rows.push({
      job_description_id:       item.id,
      commusoft_name:           item.description,
      duration_mins:            item.timetocomplete ?? null,
      price:                    item.price ?? null,
      appear_in_customer_login: Boolean(item.appearincustomerlogin),
      appear_in_web_booking:    Boolean(item.appearinwebbooking),
      keywords_json:            JSON.stringify(keywords),
      phrases_json:             JSON.stringify(phrases),
      enriched_at:              enrichedAt,
    });
  }

  console.log(
    `[JobDescriptions] Enrichment complete: ${enrichedCount} succeeded, ${failedEnrichment} failed`
  );

  return { rows, stats: { totalJobDescriptions: rawItems.length, enrichedCount, failedEnrichment } };
}
