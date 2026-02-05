import type { CommusoftClient } from "./commusoftClient";

type RecordLike = Record<string, any>;

function getFieldCI(obj: any, name: string): any {
  if (!obj || typeof obj !== "object") return undefined;
  if (name in obj) return (obj as any)[name];
  const lower = name.toLowerCase();
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase() === lower) return (obj as any)[k];
  }
  return undefined;
}

function extractRecordsMaybe(body: any): any[] | null {
  if (!body) return null;
  if (Array.isArray(body)) return body;

  if (typeof body === "object") {
    const candidates = ["Data", "data", "Results", "results", "Items", "items", "Records", "records"];
    for (const key of candidates) {
      if (Array.isArray((body as any)[key])) return (body as any)[key];
    }

    // As a last resort, if the body is an object with a single array property, take it.
    const arrayKeys = Object.keys(body).filter((k) => Array.isArray((body as any)[k]));
    if (arrayKeys.length === 1) return (body as any)[arrayKeys[0]];
  }

  return null;
}

function looksLikeExpectedRecord(record: RecordLike, expectedKeys: string[]): boolean {
  if (!record || typeof record !== "object") return false;
  if (expectedKeys.length === 0) return true;
  return expectedKeys.some((k) => getFieldCI(record, k) !== undefined);
}

function uniqPreserve<T>(items: T[]): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const key = String(it);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

export function generateEndpointCandidates(configured: string, extras: string[] = []): string[] {
  const base = String(configured || "").trim().replace(/^\/+|\/+$/g, "");
  const out: string[] = [];

  const push = (v: string) => {
    const s = String(v || "").trim().replace(/^\/+|\/+$/g, "");
    if (!s) return;
    out.push(s);
  };

  push(base);
  push(base.toLowerCase());

  // Common transformations
  push(base.replace(/_/g, "-").toLowerCase());
  push(base.replace(/_/g, ""));
  push(base.replace(/_/g, "").toLowerCase());
  push(base.replace(/_/g, "/"));
  push(base.replace(/_/g, "/").toLowerCase());

  // Plural/singular
  if (base.endsWith("s")) push(base.slice(0, -1));
  else push(`${base}s`);
  if (base.toLowerCase().endsWith("s")) push(base.toLowerCase().slice(0, -1));

  // Settings_ prefix variations
  if (/^Settings_/i.test(base)) {
    const rest = base.replace(/^Settings_/i, "");
    push(rest);
    push(rest.toLowerCase());
    push(`settings/${rest}`);
    push(`settings/${rest.toLowerCase()}`);
    push(`settings-${rest.replace(/_/g, "-").toLowerCase()}`);
    push(`settings_${rest.toLowerCase()}`);
  }

  // Sometimes the API may want the path prefixed with api/ even if baseUrl doesn't include it.
  // Our CommusoftClient already tries baseUrl variants with/without /api, so including this here is safe.
  if (base && !/^api\//i.test(base)) {
    push(`api/${base}`);
    push(`api/${base.toLowerCase()}`);
  }

  // .json variants (some Symfony setups expose routes with an explicit format)
  for (const v of [...out]) {
    push(`${v}.json`);
  }

  for (const e of extras) push(e);

  return uniqPreserve(out);
}

function isAuthOrPermissionError(message: string): boolean {
  return /\b(401|403)\b/.test(message) && /Commusoft API/i.test(message);
}

function compactError(message: string, max = 260): string {
  const s = String(message || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  return s.slice(0, max);
}

/**
 * Probe a list endpoint and return the first candidate that returns list-like JSON.
 *
 * expectedKeys are only used to validate the *shape* when at least one record exists.
 */
export async function discoverListEndpoint(opts: {
  commusoft: CommusoftClient;
  label: string;
  configured: string;
  expectedKeys: string[];
  extraCandidates?: string[];
  maxCandidates?: number;
}): Promise<{ endpoint: string; records: any[] }>
{
  const { commusoft, label, configured, expectedKeys } = opts;
  const candidates = generateEndpointCandidates(configured, opts.extraCandidates || []);
  const limited = candidates.slice(0, opts.maxCandidates ?? 30);

  const errors: string[] = [];

  for (const ep of limited) {
    try {
      const body = await commusoft.getJson(ep);
      const records = extractRecordsMaybe(body);
      if (records === null) {
        errors.push(`${ep}: response was JSON but not list-like`);
        continue;
      }

      // If we have data, validate shape quickly.
      if (records.length > 0) {
        const first = records[0] as RecordLike;
        if (!looksLikeExpectedRecord(first, expectedKeys)) {
          errors.push(`${ep}: records returned but didn\'t match expected ${label} fields`);
          continue;
        }
      }

      return { endpoint: ep, records };
    } catch (e: any) {
      const msg = e?.message || String(e);
      if (isAuthOrPermissionError(msg)) {
        // No point probing more endpoints; credentials or permissions are wrong.
        throw new Error(msg);
      }
      errors.push(`${ep}: ${compactError(msg)}`);
      continue;
    }
  }

  const tried = limited.join(", ");
  const tail = errors.slice(-5).join(" | ");
  throw new Error(
    `Could not discover a working Commusoft endpoint for '${label}'. Tried: ${tried}. ` +
    (tail ? `Last errors: ${tail}` : "")
  );
}
