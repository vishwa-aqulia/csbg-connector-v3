import { URL } from "url";

export type CommusoftAuth =
  | { mode: "query"; token: string; companyId?: number; username?: string }
  | { mode: "bearer"; token: string }
  | { mode: "headers"; applicationToken: string; userToken: string }
  | { mode: "appToken"; applicationToken: string; companyId: number; username: string; password: string };

// Cache for generated user tokens
let cachedUserToken: { token: string; expiresAt: number } | null = null;

export async function generateUserToken(
  baseUrl: string,
  applicationToken: string,
  companyId: number,
  username: string,
  password: string
): Promise<string> {
  // Check cache first (tokens typically last a while)
  if (cachedUserToken && cachedUserToken.expiresAt > Date.now()) {
    return cachedUserToken.token;
  }

  // Build getToken URL.
  // The connector expects Commusoft baseUrl to include `/api` (e.g. https://app.commusoft.co.uk/webservice_dev.php/api).
  // The getToken endpoint is under `/api/v1/getToken`.
  const base = stripTrailingSlashes(baseUrl);
  const url = (() => {
    // If user configured baseUrl as ".../api/v1", append "/getToken"
    if (/\/api\/v1\/?$/i.test(base)) return `${base.replace(/\/+$/, "")}/getToken`;
    // If baseUrl ends with ".../api", append "/v1/getToken"
    if (/\/api\/?$/i.test(base)) return `${base.replace(/\/+$/, "")}/v1/getToken`;
    // Fallback: if baseUrl ends with ".../v1", append "/getToken"
    if (/\/v1\/?$/i.test(base)) return `${base.replace(/\/+$/, "")}/getToken`;
    // Last resort: append "/v1/getToken"
    return `${base}/v1/getToken`;
  })();
  
  // API Blueprint specifies JSON body with these exact camelCase parameters
  const body = JSON.stringify({
    clientId: String(companyId),
    username: username,
    password: password,
    applicationId: applicationToken,
  });
  
  console.log(`[CommusoftClient] Generating user token via ${url}`);
  
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: body,
  });
  
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Failed to generate Commusoft user token: ${res.status} ${res.statusText}. ${text}`);
  }
  
  const data = await res.json();
  
  // The response should contain the token
  const userToken = data.token || data.Token || data.api_key || data.apiKey || data.access_token;
  
  if (!userToken) {
    throw new Error(`Commusoft getToken response did not contain a token. Response: ${JSON.stringify(data)}`);
  }
  
  // Cache for 23 hours (tokens typically last 24h)
  cachedUserToken = {
    token: userToken,
    expiresAt: Date.now() + (23 * 60 * 60 * 1000),
  };
  
  console.log(`[CommusoftClient] Successfully generated user token`);
  return userToken;
}

export interface CommusoftRequestOptions {
  signal?: AbortSignal;
  params?: Record<string, string | number | boolean | undefined | null>;
}

function stripTrailingSlashes(s: string) {
  return s.replace(/\/+$/, "");
}

function normalizeBaseUrl(input: string): string {
  let s = String(input || "").trim();
  if (!s) return s;

  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;

  try {
    const u = new URL(s);
    u.search = "";
    u.hash = "";
    s = u.toString();
  } catch {
  }

  return stripTrailingSlashes(s);
}

function redactUrl(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    for (const key of ["token", "api_key", "apikey", "key", "access_token", "username"]) {
      if (u.searchParams.has(key)) u.searchParams.set(key, "***");
    }
    if (u.searchParams.has("company_id")) u.searchParams.set("company_id", "***");
    return u.toString();
  } catch {
    return String(urlStr)
      .replace(/(token=)[^&\s]+/gi, "$1***")
      .replace(/(access_token=)[^&\s]+/gi, "$1***")
      .replace(/(api_key=)[^&\s]+/gi, "$1***")
      .replace(/(company_id=)[^&\s]+/gi, "$1***")
      .replace(/(username=)[^&\s]+/gi, "$1***");
  }
}

function extractRecords(body: any): any[] {
  if (!body) return [];
  if (Array.isArray(body)) return body;
  const candidates = [
    "Data", "data", "Results", "results", "Items", "items", "Records", "records",
    "Users", "users", "Customers", "customers", "Diary", "diary", "Entries", "entries",
    "Contacts", "contacts", "Suppliers", "suppliers", "Events", "events",
    "Skills", "skills", "Skill", "skill", "JobTypes", "jobtypes", "JobType", "jobtype",
    "JobDescriptions", "jobdescriptions", "Jobdescriptions", "jobDescriptions",
    "Descriptions", "descriptions",
    "CustomerTypes", "customertypes", "Customertypes", "customerTypes"
  ];
  for (const key of candidates) {
    if (Array.isArray((body as any)[key])) return (body as any)[key];
  }
  if (typeof body === "object") {
    const keys = Object.keys(body);
    for (const key of keys) {
      if (Array.isArray(body[key]) && body[key].length > 0) {
        return body[key];
      }
    }
  }
  return [];
}

type FetchFailureKind = "http" | "network" | "parse";

interface CommusoftFetchFailure {
  kind: FetchFailureKind;
  baseUrl: string;
  url: string;
  redactedUrl: string;
  status?: number;
  statusText?: string;
  contentType?: string;
  bodySnippet?: string;
  message: string;
}

function snippet(text: string, max = 700) {
  const t = (text || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.length > max ? t.slice(0, max) : t;
}

function isLikelyBaseUrlOrEndpointMismatch(f: CommusoftFetchFailure): boolean {
  if (f.kind === "http" && (f.status === 404 || f.status === 405)) return true;

  const s = (f.bodySnippet || "").toLowerCase();
  if (s.includes("no route found")) return true;
  if (s.includes("<!doctype") || s.includes("<html")) return true;

  return false;
}

// Simplified: just normalize the base URL, no fallback matrix
function buildBaseUrlCandidates(inputBaseUrl: string): string[] {
  const base = normalizeBaseUrl(inputBaseUrl);
  return base ? [base] : [];
}

export class CommusoftClient {
  private baseUrl: string;
  private auth: CommusoftAuth;
  private baseUrlCandidates: string[];
  private resolvedUserToken: string | null = null;

  constructor(baseUrl: string, auth: CommusoftAuth) {
    const normalized = normalizeBaseUrl(baseUrl);
    if (!normalized) {
      throw new Error("Commusoft Base URL is not set. Go to Settings → Commusoft API and enter your API base URL.");
    }
    if (!/^https?:\/\//i.test(normalized)) {
      throw new Error("Commusoft Base URL must start with http:// or https://");
    }
    // Commusoft API endpoints in this app are joined as `<baseUrl>/<endpoint>`.
    // Non-negotiable diary events endpoints are `/api/v1/diaryevents[...]`, so baseUrl must include `/api`.
    if (!normalized.toLowerCase().includes("/api")) {
      throw new Error(
        "Commusoft Base URL must include '/api' (e.g. https://app.commusoft.co.uk/webservice_dev.php/api).",
      );
    }
    this.baseUrl = normalized;
    this.auth = auth;
    this.baseUrlCandidates = buildBaseUrlCandidates(normalized);
  }

  async ensureUserToken(): Promise<string> {
    if (this.auth.mode !== "appToken") {
      throw new Error("ensureUserToken called but auth mode is not appToken");
    }
    
    if (this.resolvedUserToken) {
      return this.resolvedUserToken;
    }
    
    // Generate user token using application credentials
    const userToken = await generateUserToken(
      this.baseUrl,
      this.auth.applicationToken,
      this.auth.companyId,
      this.auth.username,
      this.auth.password
    );
    
    this.resolvedUserToken = userToken;
    return userToken;
  }

  getResolvedBaseUrl() {
    return this.baseUrl;
  }

  private buildUrl(baseUrl: string, pathOrEndpoint: string, params?: Record<string, any>, userToken?: string) {
    const cleanPath = String(pathOrEndpoint || "").replace(/^\/+/, "").trim();
    const url = new URL(`${stripTrailingSlashes(baseUrl)}/${cleanPath}`);

    const finalParams: Record<string, any> = { ...(params || {}) };

    if (this.auth.mode === "query") {
      finalParams["token"] = this.auth.token;
      if (this.auth.companyId !== undefined) finalParams["company_id"] = this.auth.companyId;
      if (this.auth.username) finalParams["username"] = this.auth.username;
    } else if (this.auth.mode === "appToken" && userToken) {
      // For appToken mode, we use the generated user token in query params
      finalParams["token"] = userToken;
    }

    for (const [k, v] of Object.entries(finalParams)) {
      if (v === undefined || v === null) continue;
      url.searchParams.set(k, String(v));
    }

    return url.toString();
  }

  private async fetchJsonOnce(
    baseUrl: string,
    pathOrEndpoint: string,
    options?: CommusoftRequestOptions,
    userToken?: string,
  ): Promise<{ ok: true; data: any; url: string; redactedUrl: string } | { ok: false; failure: CommusoftFetchFailure }> {
    const url = this.buildUrl(baseUrl, pathOrEndpoint, options?.params, userToken);
    const redacted = redactUrl(url);

    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (this.auth.mode === "bearer") {
      headers["Authorization"] = `Bearer ${this.auth.token}`;
    } else if (this.auth.mode === "headers") {
      headers["X-Application-Token"] = this.auth.applicationToken;
      headers["X-User-Token"] = this.auth.userToken;
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method: "GET",
        headers,
        signal: options?.signal,
      });
    } catch (e: any) {
      const msg = e?.message || String(e);
      return {
        ok: false,
        failure: {
          kind: "network",
          baseUrl,
          url,
          redactedUrl: redacted,
          message: `Network error fetching ${redacted}: ${msg}`,
        },
      };
    }

    const contentType = res.headers.get("content-type") || "";

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        failure: {
          kind: "http",
          baseUrl,
          url,
          redactedUrl: redacted,
          status: res.status,
          statusText: res.statusText,
          contentType,
          bodySnippet: snippet(text),
          message: `Commusoft API ${res.status} ${res.statusText} for ${redacted}`,
        },
      };
    }

    if (contentType.includes("application/json")) {
      try {
        const data = await res.json();
        return { ok: true, data, url, redactedUrl: redacted };
      } catch (e: any) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          failure: {
            kind: "parse",
            baseUrl,
            url,
            redactedUrl: redacted,
            contentType,
            bodySnippet: snippet(text),
            message: `Commusoft API returned invalid JSON for ${redacted} (content-type=${contentType})`,
          },
        };
      }
    }

    const fallback = await res.text().catch(() => "");
    try {
      const data = JSON.parse(fallback);
      return { ok: true, data, url, redactedUrl: redacted };
    } catch {
      return {
        ok: false,
        failure: {
          kind: "parse",
          baseUrl,
          url,
          redactedUrl: redacted,
          contentType,
          bodySnippet: snippet(fallback),
          message: `Commusoft API returned non-JSON response for ${redacted} (content-type=${contentType})`,
        },
      };
    }
  }

  async getJson(pathOrEndpoint: string, options?: CommusoftRequestOptions): Promise<any> {
    const cleanPath = String(pathOrEndpoint || "").trim();
    if (!cleanPath) {
      throw new Error("Commusoft endpoint/path is blank. Check Settings → Commusoft API → Endpoints.");
    }

    // For appToken mode, get the user token first
    let userToken: string | undefined;
    if (this.auth.mode === "appToken") {
      userToken = await this.ensureUserToken();
    }

    const candidates = [this.baseUrl, ...this.baseUrlCandidates.filter((c) => c !== this.baseUrl)];

    let lastFailure: CommusoftFetchFailure | null = null;

    for (let i = 0; i < candidates.length; i++) {
      const base = candidates[i];

      const result = await this.fetchJsonOnce(base, cleanPath, options, userToken);
      if (result.ok) {
        if (base !== this.baseUrl) {
          console.warn(`[CommusoftClient] Base URL fallback used: "${this.baseUrl}" -> "${base}"`);
          this.baseUrl = base;
          this.baseUrlCandidates = buildBaseUrlCandidates(base);
        }
        return result.data;
      }

      lastFailure = result.failure;

      if (i === 0 && !isLikelyBaseUrlOrEndpointMismatch(result.failure)) break;
    }

    if (!lastFailure) {
      throw new Error("Commusoft API request failed for unknown reasons.");
    }

    const tried = candidates.map(redactUrl).slice(0, 10).join(", ");
    const hint =
      lastFailure.kind === "http" && lastFailure.status === 404
        ? "Tip: 404 usually means the Commusoft Base URL or endpoint path is wrong. In Settings, ensure the Base URL is ONLY the API base (no ?token=... etc)."
        : "Tip: Check your Commusoft Base URL, auth mode, and token/company_id/username values.";

    const details = lastFailure.bodySnippet ? ` Response: ${lastFailure.bodySnippet}` : "";

    throw new Error(`${lastFailure.message}. Tried base URLs: ${tried}. ${hint}.${details}`);
  }

  async list(endpoint: string, params?: Record<string, any>): Promise<any[]> {
    const body = await this.getJson(endpoint, { params });
    return extractRecords(body);
  }

  /**
   * Get a single item from an endpoint (no pagination)
   */
  async get(endpoint: string, params?: Record<string, any>): Promise<any> {
    const body = await this.getJson(endpoint, { params });
    return body;
  }

  /**
   * Paginated list - fetches all pages from the API
   * Tries multiple pagination conventions: maxresults, per_page, limit
   */
  async listAll(endpoint: string, params?: Record<string, any>, pageSize: number = 500): Promise<any[]> {
    const allRecords: any[] = [];
    let page = 1;
    const maxPages = 50; // Safety limit
    const seenIds = new Set<string>();

    while (page <= maxPages) {
      // Try both Commusoft conventions: maxresults (documented) and per_page
      const pageParams = { 
        ...params, 
        page, 
        maxresults: pageSize,
        per_page: pageSize,
        limit: pageSize
      };
      const body = await this.getJson(endpoint, { params: pageParams });
      const records = extractRecords(body);
      
      console.log(`[CommusoftClient] listAll page ${page}: fetched ${records.length} records from ${endpoint}`);
      
      if (records.length === 0) break;
      
      // Guard against infinite loops - check for duplicate records
      let newRecords = 0;
      for (const r of records) {
        const id = String(r?.ID || r?.Id || r?.id || JSON.stringify(r));
        if (!seenIds.has(id)) {
          seenIds.add(id);
          allRecords.push(r);
          newRecords++;
        }
      }
      
      // If no new records were added, we're stuck in a loop
      if (newRecords === 0) break;
      
      // If we got fewer than pageSize, we've reached the last page
      if (records.length < pageSize) break;
      
      page++;
    }

    console.log(`[CommusoftClient] listAll total: ${allRecords.length} records from ${endpoint}`);
    return allRecords;
  }

  async postJson(pathOrEndpoint: string, body: Record<string, any>, useFormData = false): Promise<{ success: boolean; data?: any; error?: string }> {
    const cleanPath = String(pathOrEndpoint || "").trim();
    if (!cleanPath) {
      return { success: false, error: "Endpoint/path is blank" };
    }

    let userToken: string | undefined;
    if (this.auth.mode === "appToken") {
      userToken = await this.ensureUserToken();
    }

    const url = this.buildUrl(this.baseUrl, cleanPath, {}, userToken);
    const redacted = redactUrl(url);

    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    
    if (useFormData) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    } else {
      headers["Content-Type"] = "application/json";
    }
    
    if (this.auth.mode === "bearer") {
      headers["Authorization"] = `Bearer ${this.auth.token}`;
    } else if (this.auth.mode === "headers") {
      headers["X-Application-Token"] = this.auth.applicationToken;
      headers["X-User-Token"] = this.auth.userToken;
    }

    try {
      console.log(`[CommusoftClient] POST ${redacted}`, useFormData ? '(form-urlencoded)' : '(JSON)');
      
      let bodyContent: string;
      if (useFormData) {
        // Manual encoding to preserve bracket notation (data[uuid] etc.)
        // URLSearchParams would encode [ ] as %5B %5D which Commusoft rejects
        bodyContent = Object.entries(body)
          .filter(([, value]) => value !== undefined && value !== null)
          .map(([key, value]) => key + '=' + encodeURIComponent(String(value)))
          .join('&');
        console.log('[DEBUG] POST body:', bodyContent);
      } else {
        bodyContent = JSON.stringify(body);
      }
      
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: bodyContent,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return { success: false, error: `HTTP ${res.status}: ${text}` };
      }

      const contentType = res.headers.get("content-type") || "";
      const text = await res.text().catch(() => "");
      
      if (contentType.includes("application/json") && text.trim()) {
        try {
          const data = JSON.parse(text);
          return { success: true, data };
        } catch {
          return { success: true };
        }
      }

      return { success: true };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  }

  async putJson(pathOrEndpoint: string, body: Record<string, any>, useFormData = false): Promise<{ success: boolean; data?: any; error?: string }> {
    const cleanPath = String(pathOrEndpoint || "").trim();
    if (!cleanPath) {
      return { success: false, error: "Endpoint/path is blank" };
    }

    let userToken: string | undefined;
    if (this.auth.mode === "appToken") {
      userToken = await this.ensureUserToken();
    }

    const url = this.buildUrl(this.baseUrl, cleanPath, {}, userToken);
    const redacted = redactUrl(url);

    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    
    // Try form-urlencoded if specified (some APIs prefer this)
    if (useFormData) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    } else {
      headers["Content-Type"] = "application/json";
    }
    
    if (this.auth.mode === "bearer") {
      headers["Authorization"] = `Bearer ${this.auth.token}`;
    } else if (this.auth.mode === "headers") {
      headers["X-Application-Token"] = this.auth.applicationToken;
      headers["X-User-Token"] = this.auth.userToken;
    }

    try {
      console.log(`[CommusoftClient] PUT ${redacted}`, useFormData ? '(form-urlencoded)' : '(JSON)');
      
      let bodyContent: string;
      if (useFormData) {
        bodyContent = Object.entries(body)
          .filter(([, value]) => value !== undefined && value !== null)
          .map(([key, value]) => key + '=' + encodeURIComponent(String(value)))
          .join('&');
      } else {
        bodyContent = JSON.stringify(body);
      }
      
      const res = await fetch(url, {
        method: "PUT",
        headers,
        body: bodyContent,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return { success: false, error: `HTTP ${res.status}: ${text}` };
      }

      // Success! Try to parse JSON response if available
      const contentType = res.headers.get("content-type") || "";
      const text = await res.text().catch(() => "");
      
      if (contentType.includes("application/json") && text.trim()) {
        try {
          const data = JSON.parse(text);
          return { success: true, data };
        } catch {
          // JSON parse failed but request succeeded (204 No Content case)
          return { success: true };
        }
      }

      // For 204 No Content or empty response - success
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  }
}
