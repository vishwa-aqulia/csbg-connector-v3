import type { AppSettings } from "../lib/settings";
import { CommusoftClient } from "../lib/commusoftClient";
import * as fs from 'fs';
import * as path from 'path';

const geocodeCache = new Map<string, { lat: number; lng: number } | null>();

async function bulkGeocodePostcodes(postcodes: string[]): Promise<Map<string, { lat: number; lng: number }>> {
  const result = new Map<string, { lat: number; lng: number }>();
  const uncached: string[] = [];

  for (const pc of postcodes) {
    const normalized = pc.replace(/\s+/g, '').toUpperCase();
    if (geocodeCache.has(normalized)) {
      const cached = geocodeCache.get(normalized);
      if (cached) result.set(normalized, cached);
    } else {
      uncached.push(normalized);
    }
  }

  const unique = Array.from(new Set(uncached));
  const BATCH_SIZE = 100;

  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const batch = unique.slice(i, i + BATCH_SIZE);
    try {
      const response = await fetch('https://api.postcodes.io/postcodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postcodes: batch }),
      });
      if (!response.ok) {
        for (const pc of batch) geocodeCache.set(pc, null);
        continue;
      }
      const data = await response.json();
      if (data.status === 200 && Array.isArray(data.result)) {
        for (const item of data.result) {
          const normalized = String(item.query).replace(/\s+/g, '').toUpperCase();
          if (item.result) {
            const coords = { lat: item.result.latitude, lng: item.result.longitude };
            geocodeCache.set(normalized, coords);
            result.set(normalized, coords);
          } else {
            geocodeCache.set(normalized, null);
          }
        }
      }
    } catch {
      for (const pc of batch) geocodeCache.set(pc, null);
    }
  }

  return result;
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        fields.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
  }
  fields.push(current);
  return fields;
}

export interface DiaryEventRow {
  diary_id: number;
  from_datetime: string;
  to_datetime: string;
  scheduled_minutes: number | null;
  engineer_id: number;
  engineer_name: string;
  engineer_surname: string;
  description: string;
  engineer_notes: string | null;
  event_type: number;
  table_pk_id: number | null;
  quoted_amount: string | null;
  parts_required: boolean;
  customer_first_name: string | null;
  customer_surname: string | null;
  customer_address_line1: string | null;
  customer_postcode: string | null;
  customer_latitude: number | null;
  customer_longitude: number | null;
  engineer_skills: string;
  job_skills: string;
  job_description_id: number | null;
  locked: number;  // lock_event code: 0=unlocked, 1=locked to date/time, 2=locked to engineer, 3=locked to date/time/engineer
  extracted_at: string;
}

export interface DiaryExtractPreview {
  rows: DiaryEventRow[];
  stats: {
    totalEvents: number;
    eventsFetched: number;
    eventsIncluded: number;
    engineersFound: number;
    dateRange: { from: string; to: string };
    warnings?: string[];
    missingFromApi?: string[];
    missingFields?: { field: string; endpointsTried: { endpoint: string; status: number | string }[]; reason: string }[];
    eventsByType?: { normal: number; job: number; opportunity: number };
    eventsByEngineerId?: Record<number, number>;
    lockedEvents?: number;
    unlockedEvents?: number;
    jobsEnriched?: number;
    partsChecked?: number;
    missingCustomerData?: number;
    missingQuotedAmount?: number;
    missingPartsRequired?: number;
    missingJobSkills?: number;
    missingEngineerSkills?: number;
  };
}

// ============================================================================
// CACHING LAYER - Avoid hammering the API
// ============================================================================

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const apiCache = new Map<string, CacheEntry<any>>();

function getCached<T>(key: string): T | null {
  const entry = apiCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    apiCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCache<T>(key: string, data: T, ttlMs: number = 5 * 60 * 1000): void {
  apiCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function getFieldCI(obj: any, name: string): any {
  if (!obj || typeof obj !== "object") return undefined;
  if (name in obj) return obj[name];
  const lower = name.toLowerCase();
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase() === lower) return obj[k];
  }
  return undefined;
}

function getNestedField(obj: any, path: string): any {
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (!current || typeof current !== 'object') return undefined;
    current = getFieldCI(current, part);
  }
  return current;
}

function getAny(obj: any, candidates: string[]): any {
  for (const c of candidates) {
    const v = c.includes('.') ? getNestedField(obj, c) : getFieldCI(obj, c);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

function asNumber(v: any): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// ============================================================================
// OPTIONAL: JOB SKILLS OVERRIDES (to avoid guessing)
// ============================================================================

type JobSkillsOverrides = {
  byJobId: Map<number, string>;
  byJobDescriptionId: Map<number, string>;
};

function normalizeSkillsCsvOverride(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    const tokens = value.map((v) => String(v).trim()).filter(Boolean);
    return Array.from(new Set(tokens)).join(", ");
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return ""; // explicit override to empty (no requirement)
    const tokens = trimmed
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    return Array.from(new Set(tokens)).join(", ");
  }
  return null;
}

function loadJobSkillsOverridesFromEnv(warnings: string[]): JobSkillsOverrides {
  const empty: JobSkillsOverrides = { byJobId: new Map(), byJobDescriptionId: new Map() };
  const raw = process.env.JOB_SKILLS_OVERRIDES_JSON;
  if (!raw) return empty;

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      warnings.push("JOB_SKILLS_OVERRIDES_JSON is set but is not a JSON object.");
      return empty;
    }

    const jobIdObj = (parsed as any).jobId ?? (parsed as any).job_id ?? null;
    const jobDescObj =
      (parsed as any).jobDescriptionId ?? (parsed as any).job_description_id ?? (parsed as any).jobDescriptions ?? null;

    const byJobId = new Map<number, string>();
    const byJobDescriptionId = new Map<number, string>();

    if (jobIdObj && typeof jobIdObj === "object") {
      for (const [k, v] of Object.entries(jobIdObj as Record<string, unknown>)) {
        const id = Number(k);
        if (!Number.isFinite(id) || id <= 0) continue;
        const norm = normalizeSkillsCsvOverride(v);
        if (norm === null) continue;
        byJobId.set(Math.trunc(id), norm);
      }
    }

    if (jobDescObj && typeof jobDescObj === "object") {
      for (const [k, v] of Object.entries(jobDescObj as Record<string, unknown>)) {
        const id = Number(k);
        if (!Number.isFinite(id) || id <= 0) continue;
        const norm = normalizeSkillsCsvOverride(v);
        if (norm === null) continue;
        byJobDescriptionId.set(Math.trunc(id), norm);
      }
    }

    if (byJobId.size || byJobDescriptionId.size) {
      warnings.push(
        `JOB_SKILLS_OVERRIDES_LOADED: jobId=${byJobId.size}, jobDescriptionId=${byJobDescriptionId.size}`,
      );
    }

    return { byJobId, byJobDescriptionId };
  } catch (e: any) {
    warnings.push(`JOB_SKILLS_OVERRIDES_JSON parse failed: ${e?.message || String(e)}`);
    return empty;
  }
}

function applyJobSkillsOverride(
  overrides: JobSkillsOverrides,
  jobId: number | null,
  jobDescriptionId: number | null,
): { value: string; source: string } | null {
  if (jobId !== null && overrides.byJobId.has(jobId)) {
    return { value: overrides.byJobId.get(jobId) ?? "", source: `jobId:${jobId}` };
  }
  if (jobDescriptionId !== null && overrides.byJobDescriptionId.has(jobDescriptionId)) {
    return { value: overrides.byJobDescriptionId.get(jobDescriptionId) ?? "", source: `jobDescriptionId:${jobDescriptionId}` };
  }
  return null;
}

// ============================================================================
// CSV-BASED SKILL LOOKUP (Job Description → Skill mapping from Commusoft CSV exports)
// ============================================================================

interface CsvSkillMapping {
  jobDescriptionNameToSkillNames: Map<string, string[]>;
  jobDescriptionIdToSkillIds: Map<number, number[]>;
  skillIdToName: Map<number, string>;
  jobDescriptionIdToName: Map<number, string>;
}

let csvSkillMappingCache: CsvSkillMapping | null = null;

function loadCsvSkillMapping(): CsvSkillMapping | null {
  if (csvSkillMappingCache) return csvSkillMappingCache;
  
  try {
    const dataDir = path.join(process.cwd(), '.data');
    const mappingFile = path.join(dataDir, 'MappingSkills.csv');
    const jobDescFile = path.join(dataDir, 'Settings_Jobdescriptions.csv');
    const skillsFile = path.join(dataDir, 'Settings_Skills.csv');
    
    if (!fs.existsSync(mappingFile) || !fs.existsSync(jobDescFile) || !fs.existsSync(skillsFile)) {
      console.log('[DiaryExtract] CSV skill mapping files not found');
      return null;
    }
    
    // Parse Skills CSV: ID -> Description
    const skillIdToName = new Map<number, string>();
    const skillsContent = fs.readFileSync(skillsFile, 'utf8');
    for (const line of skillsContent.split('\n').slice(1)) {
      if (!line.trim()) continue;
      // CSV format: UUID,CreatedOnDateTime,CreatedByType,CreatedByID,ID,LastModifiedDateTime,Description,Order,Deleted,...
      const parts = line.split(',');
      if (parts.length >= 7) {
        const id = parseInt(parts[4]);
        const desc = parts[6]?.replace(/^"|"$/g, '').trim();
        if (!isNaN(id) && desc) {
          skillIdToName.set(id, desc);
        }
      }
    }
    
    // Parse Job Descriptions CSV: ID -> Description
    const jobDescriptionIdToName = new Map<number, string>();
    const jobDescContent = fs.readFileSync(jobDescFile, 'utf8');
    for (const line of jobDescContent.split('\n').slice(1)) {
      if (!line.trim()) continue;
      // CSV format: UUID,CreatedOnDateTime,CreatedByType,CreatedByID,ID,Description,...
      // CreatedOnDateTime and Description may be quoted
      const fields = parseCsvLine(line);
      if (fields.length >= 6) {
        const id = parseInt(fields[4]);
        const desc = fields[5]?.trim();
        if (!isNaN(id) && desc) {
          jobDescriptionIdToName.set(id, desc);
        }
      }
    }
    
    // Parse Mapping CSV: TablePKID (job desc ID) -> SkillID where TableType=75
    const jobDescriptionIdToSkillIds = new Map<number, number[]>();
    const mappingContent = fs.readFileSync(mappingFile, 'utf8');
    for (const line of mappingContent.split('\n').slice(1)) {
      if (!line.trim()) continue;
      // CSV format: UUID,CreatedOnDateTime,CreatedByType,CreatedByID,ID,LastModifiedDateTime,TableType,TablePKID,SkillID
      const parts = line.split(',');
      if (parts.length >= 9) {
        const tableType = parseInt(parts[6]);
        const tablePKId = parseInt(parts[7]);
        const skillId = parseInt(parts[8]);
        if (tableType === 75 && !isNaN(tablePKId) && !isNaN(skillId)) {
          const existing = jobDescriptionIdToSkillIds.get(tablePKId) || [];
          existing.push(skillId);
          jobDescriptionIdToSkillIds.set(tablePKId, existing);
        }
      }
    }
    
    // Build name-based lookup: job description name -> skill names
    const jobDescriptionNameToSkillNames = new Map<string, string[]>();
    for (const [jobDescId, skillIds] of Array.from(jobDescriptionIdToSkillIds.entries())) {
      const jobDescName = jobDescriptionIdToName.get(jobDescId);
      if (jobDescName) {
        const skillNames = skillIds
          .map((id: number) => skillIdToName.get(id))
          .filter((name: string | undefined): name is string => !!name);
        if (skillNames.length > 0) {
          // Normalize job description name for lookup (lowercase, trim)
          jobDescriptionNameToSkillNames.set(jobDescName.toLowerCase().trim(), skillNames);
        }
      }
    }
    
    console.log(`[DiaryExtract] Loaded CSV skill mapping: ${jobDescriptionNameToSkillNames.size} job descriptions with skill assignments`);
    
    csvSkillMappingCache = {
      jobDescriptionNameToSkillNames,
      jobDescriptionIdToSkillIds,
      skillIdToName,
      jobDescriptionIdToName,
    };
    return csvSkillMappingCache;
  } catch (err) {
    console.log(`[DiaryExtract] Failed to load CSV skill mapping: ${err}`);
    return null;
  }
}

// ============================================================================
// SIMPLE CSV OVERRIDE: job description text -> job_skills CSV string
// File: .data/JobSkillsLookup.csv with headers: job_description, job_skills
// This is the most direct way to satisfy "Job description lookup in CSV" without inference.
// ============================================================================

let jobSkillsLookupCache: Map<string, string> | null = null;

function normalizeJobDescKey(s: string): string {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function loadJobSkillsLookupCsv(): Map<string, string> {
  if (jobSkillsLookupCache) return jobSkillsLookupCache;

  const out = new Map<string, string>();

  const parseCsvLine = (line: string): string[] => {
    const result: string[] = [];
    let current = "";
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        // Handle escaped quote
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
        continue;
      }
      if (ch === "," && !inQuotes) {
        result.push(current.trim());
        current = "";
        continue;
      }
      current += ch;
    }

    result.push(current.trim());
    return result;
  };

  try {
    const dataDir = path.join(process.cwd(), ".data");
    const file = path.join(dataDir, "JobSkillsLookup.csv");
    if (!fs.existsSync(file)) {
      jobSkillsLookupCache = out;
      return out;
    }

    const content = fs.readFileSync(file, "utf8");
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length <= 1) {
      jobSkillsLookupCache = out;
      return out;
    }

    const header = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
    const idxDesc = header.indexOf("job_description");
    const idxSkills = header.indexOf("job_skills");
    if (idxDesc < 0 || idxSkills < 0) {
      jobSkillsLookupCache = out;
      return out;
    }

    for (const line of lines.slice(1)) {
      // Quote-aware CSV parsing: job_skills itself may contain commas and must be quoted in the CSV.
      const parts = parseCsvLine(line);
      const desc = (parts[idxDesc] || "").trim();
      const skills = (parts[idxSkills] || "").trim();
      if (!desc) continue;
      out.set(normalizeJobDescKey(desc), skills);
    }
  } catch (e) {
    // swallow - lookup is optional
  }

  jobSkillsLookupCache = out;
  return out;
}

/**
 * Look up skill from job description name using CSV mappings
 * Returns a comma-separated list of skills (exact casing) if found, null otherwise.
 */
function lookupSkillFromCsv(jobDescriptionName: string | null | undefined): string | null {
  if (!jobDescriptionName) return null;
  
  const mapping = loadCsvSkillMapping();
  if (!mapping) return null;
  
  // Normalize the name for lookup
  const normalized = jobDescriptionName.toLowerCase().trim()
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ');
  
  // Try exact match first
  const skills = mapping.jobDescriptionNameToSkillNames.get(normalized);
  if (skills && skills.length > 0) {
    const uniq = Array.from(new Set(skills.map(s => String(s).trim()).filter(Boolean)));
    return uniq.length > 0 ? uniq.join(", ") : null;
  }

  return null;
}

/**
 * Look up skill from job_description_id using CSV mappings (MappingSkills.csv).
 * This is the primary CSV-based lookup that works without per-job API calls.
 */
function lookupSkillFromCsvById(jobDescriptionId: number | null | undefined): string | null {
  if (!jobDescriptionId) return null;
  
  const mapping = loadCsvSkillMapping();
  if (!mapping) return null;
  
  const skillIds = mapping.jobDescriptionIdToSkillIds.get(jobDescriptionId);
  if (!skillIds || skillIds.length === 0) return null;
  
  const skillNames = skillIds
    .map((id: number) => mapping.skillIdToName.get(id))
    .filter((name: string | undefined): name is string => !!name);
  
  if (skillNames.length === 0) return null;
  
  const uniq = Array.from(new Set(skillNames.map(s => s.trim()).filter(Boolean)));
  return uniq.length > 0 ? uniq.join(", ") : null;
}

// ============================================================================
// API FETCH FUNCTIONS (with caching)
// ============================================================================

async function fetchWithLogging(
  commusoft: CommusoftClient, 
  endpoint: string, 
  name: string, 
  params?: Record<string, any>,
  warnings: string[] = []
): Promise<{ data: any[]; warning?: string }> {
  const cacheKey = `${endpoint}:${JSON.stringify(params || {})}`;
  const cached = getCached<any[]>(cacheKey);
  if (cached) {
    console.log(`[DiaryExtract] Using cached ${name} (${cached.length} records)`);
    return { data: cached };
  }

  try {
    const data = await commusoft.listAll(endpoint, params);
    setCache(cacheKey, data, 5 * 60 * 1000); // 5 min cache
    console.log(`[DiaryExtract] Fetched ${name}: ${data.length} records`);
    return { data };
  } catch (err: any) {
    const msg = err?.message || String(err);
    const fullUrl = `${endpoint}${params ? '?' + new URLSearchParams(params as any).toString() : ''}`;
    
    if (msg.includes('404') || msg.includes('Not Found')) {
      console.log(`[DiaryExtract] 404 for ${name}: ${fullUrl}`);
      warnings.push(`ENDPOINT_404: ${fullUrl}`);
      return { data: [], warning: `404: ${endpoint}` };
    }
    console.error(`[DiaryExtract] Error fetching ${name}: ${msg}`);
    warnings.push(`API_ERROR: ${name} - ${msg}`);
    return { data: [], warning: msg };
  }
}

async function fetchSingle(
  commusoft: CommusoftClient,
  endpoint: string,
  name: string,
  warnings: string[] = []
): Promise<any | null> {
  const cacheKey = `single:${endpoint}`;
  const cached = getCached<any>(cacheKey);
  if (cached) return cached;

  try {
    const data = await commusoft.getJson(endpoint);
    setCache(cacheKey, data, 5 * 60 * 1000);
    return data;
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (msg.includes('404')) {
      console.log(`[DiaryExtract] 404 for ${name}: ${endpoint}`);
      warnings.push(`ENDPOINT_404: ${endpoint}`);
    } else {
      warnings.push(`API_ERROR: ${name} - ${msg}`);
    }
    return null;
  }
}

// ============================================================================
// SKILLS - Build skillId→name lookup and engineer→skills from Commusoft API
// Uses: GET /api/v1/skills and GET /api/v1/skills/{id}/users
// ============================================================================

interface SkillMaps {
  engineerSkillsMap: Map<number, string[]>;
  skillIdToName: Map<number, string>;
}

async function buildSkillMaps(
  commusoft: CommusoftClient,
  warnings: string[],
  missingFromApi: string[]
): Promise<SkillMaps> {
  const engineerSkillsMap = new Map<number, string[]>();
  const skillIdToName = new Map<number, string>();
  
  // Step 1: Fetch all skills from /skills endpoint
  try {
    console.log(`[DiaryExtract] Fetching skills from API...`);
    const skills = await commusoft.listAll('skills');
    
    if (skills.length > 0) {
      for (const skill of skills) {
        const id = asNumber(getAny(skill, ['id', 'ID', 'skillId', 'SkillId']));
        const name = String(getAny(skill, ['description', 'Description', 'name', 'Name', 'skillName', 'SkillName']) || '').trim();
        const deleted = getAny(skill, ['deleted', 'Deleted']) === 1 || getAny(skill, ['deleted', 'Deleted']) === '1';
        
        if (id && id > 0 && name && !deleted) {
          skillIdToName.set(id, name);
        }
      }
      console.log(`[DiaryExtract] Loaded ${skillIdToName.size} skills from API`);
    } else {
      console.log(`[DiaryExtract] No skills returned from API`);
      warnings.push('SKILLS_API_EMPTY: No skills returned from /skills endpoint');
      missingFromApi.push('skills');
    }
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.log(`[DiaryExtract] Skills endpoint failed: ${msg.slice(0, 100)}`);
    warnings.push(`SKILLS_API_ERROR: ${msg.slice(0, 100)}`);
    missingFromApi.push('skills');
  }
  
  // Step 2: For each skill, fetch users who have that skill via /skills/{id}/users
  // This builds the engineer_id → [skill names] map
  if (skillIdToName.size > 0) {
    console.log(`[DiaryExtract] Building engineer skills map from /skills/{id}/users...`);
    let skillsWithUsers = 0;
    
    for (const [skillId, skillName] of Array.from(skillIdToName.entries())) {
      try {
        const users = await commusoft.listAll(`skills/${skillId}/users`);
        
        for (const user of users) {
          const userId = asNumber(getAny(user, ['id', 'ID', 'userId', 'UserId']));
          if (userId && userId > 0) {
            if (!engineerSkillsMap.has(userId)) {
              engineerSkillsMap.set(userId, []);
            }
            const userSkills = engineerSkillsMap.get(userId)!;
            if (!userSkills.includes(skillName)) {
              userSkills.push(skillName);
            }
          }
        }
        
        if (users.length > 0) skillsWithUsers++;
      } catch (err: any) {
        // Some skills may not have users - that's okay, just skip
        const msg = err?.message || String(err);
        if (!msg.includes('404')) {
          console.log(`[DiaryExtract] skills/${skillId}/users failed: ${msg.slice(0, 50)}`);
        }
      }
    }
    
    console.log(`[DiaryExtract] Built engineer skills map: ${engineerSkillsMap.size} engineers have skills (from ${skillsWithUsers} skills)`);
  }
  
  return { engineerSkillsMap, skillIdToName };
}

// ============================================================================
// JOB ENRICHMENT - Fetch job details and parts from API
// ============================================================================

interface JobEnrichmentData {
  customerId: number | null;
  quotedAmount: string | null;
  customerFirstName: string | null;
  customerSurname: string | null;
  addressLine1: string | null;
  postcode: string | null;
  skillId: number | null;
  jobDescriptionId: number | null;
  jobDescriptionText: string | null;  // Text like "Boiler Installation - Oil" for skill inference
  partsRequired: boolean;
}

async function fetchJobDetails(
  commusoft: CommusoftClient,
  jobId: number,
  warnings: string[]
): Promise<JobEnrichmentData | null> {
  const cacheKey = `job:${jobId}`;
  const cached = getCached<JobEnrichmentData>(cacheKey);
  if (cached) return cached;

  try {
    // GET /api/v1/jobs with id_search_field and id_search_value
    const result = await commusoft.list('jobs', {
      id_search_field: 'jobId',
      id_search_value: jobId
    });
    
    if (result.length === 0) {
      console.log(`[DiaryExtract] No job found for jobId ${jobId}`);
      return null;
    }
    
    const job = result[0];
    
    const data: JobEnrichmentData = {
      // IMPORTANT: customerId is required for customer-scoped endpoints like
      // /customers/{customerId}/jobs/{jobId}/jobparts. Do NOT substitute propertyId here.
      customerId: asNumber(getAny(job, ['customerId', 'customerid', 'customer_id', 'CustomerId', 'Job Customer Id'])),
      quotedAmount: String(getAny(job, ['quotedamount', 'quotedAmount', 'QuotedAmount', 'quoted_amount']) ?? '') || null,
      customerFirstName: String(getAny(job, ['customerfirstname', 'customerFirstName', 'CustomerFirstName', 'customer_first_name', 'Customer Name', 'Job Address Name']) ?? '').trim() || null,
      customerSurname: String(getAny(job, ['customersurname', 'customerSurname', 'CustomerSurname', 'customer_surname']) ?? '').trim() || null,
      addressLine1: String(getAny(job, ['addressline1', 'addressLine1', 'AddressLine1', 'address_line_1', 'Job Address Line 1', 'Customer Address Line 1']) ?? '').trim() || null,
      postcode: String(getAny(job, ['postcode', 'Postcode', 'PostCode', 'post_code', 'Job Address Postcode']) ?? '').trim() || null,
      skillId: asNumber(getAny(job, ['selectedskill', 'selectedSkill', 'SelectedSkill', 'skill_id', 'skillId'])),
      jobDescriptionId: asNumber(getAny(job, [
        'settingsjobdescriptionid', 'settingsJobDescriptionId', 'SettingsJobDescriptionId',
        'jobdescriptionid', 'jobDescriptionId', 'JobDescriptionId',
        'job_description_id',
      ])),
      // Job Description text for skill inference (e.g., "Boiler Installation - Oil")
      jobDescriptionText: String(getAny(job, [
        'Job Description', 'JobDescription', 'jobDescription', 'job_description',
        'description', 'Description', 'jobDesc', 'job_desc'
      ]) ?? '').trim() || null,
      partsRequired: false
    };
    
    setCache(cacheKey, data, 5 * 60 * 1000);
    return data;
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.warn(`[DiaryExtract] Error fetching job ${jobId}: ${msg}`);
    warnings.push(`JOB_FETCH_ERROR: ${jobId} - ${msg}`);
    return null;
  }
}

async function checkJobParts(
  commusoft: CommusoftClient,
  customerId: number,
  jobId: number,
  warnings: string[]
): Promise<boolean> {
  const cacheKey = `jobparts:${jobId}`;
  const cached = getCached<boolean>(cacheKey);
  if (cached !== null) return cached;

  try {
    // We only need a boolean. Pull the first record (if any) to minimise payload.
    // Commusoft API has had multiple variants of parts endpoints; try a small candidate set.
    // No lies: we return true only when an endpoint responds successfully with a non-empty record list.
    const candidates = [
      `customers/${customerId}/jobs/${jobId}/jobparts`,
      `customers/${customerId}/jobs/${jobId}/jobParts`,
      `customers/${customerId}/jobs/${jobId}/parts`,
      `jobs/${jobId}/jobparts`,
      `jobs/${jobId}/parts`,
    ];

    let hasParts = false;
    let resolved: string | null = null;
    for (const endpoint of candidates) {
      try {
        const result = await commusoft.list(endpoint, { page: 1, per_page: 1, limit: 1 });
        hasParts = result.length > 0;
        resolved = endpoint;
        break;
      } catch (e: any) {
        const msg = e?.message || String(e);
        // try next endpoint on 404/405; surface other failures as warnings
        if (!msg.includes("404") && !msg.includes("405")) {
          warnings.push(`PARTS_ENDPOINT_ERROR: ${endpoint} - ${msg.slice(0, 120)}`);
        }
      }
    }

    if (!resolved) {
      warnings.push(`PARTS_ENDPOINT_UNRESOLVED: jobId=${jobId} customerId=${customerId}`);
    }
    setCache(cacheKey, hasParts, 5 * 60 * 1000);
    return hasParts;
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (!msg.includes('404')) {
      console.warn(`[DiaryExtract] Error checking parts for job ${jobId}: ${msg}`);
      warnings.push(`PARTS_CHECK_ERROR: ${jobId} - ${msg}`);
    }
    return false;
  }
}

// ============================================================================
// JOB DESCRIPTION DEFAULT SKILLS
// ============================================================================

// Commusoft appears to support a *single* selected skill per job (selectedSkill).
// If job-level selectedSkill is not returned by the /jobs search endpoint, we can
// fall back to the job description's default values.

const jobDescriptionDefaultSkillCache = new Map<number, number | null>();

// ============================================================================
// JOB DESCRIPTION DEFINITIONS CACHE - Bulk fetch from /jobdescriptions (daily refresh)
// ============================================================================

interface JobDescriptionDef {
  id: number;
  description: string;
  defaultSkillId: number | null;
}

let jobDescriptionsCacheData: Map<number, JobDescriptionDef> = new Map();
let jobDescriptionsCacheExpiry: number = 0;
const JOB_DESC_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

async function ensureJobDescriptionsCache(
  commusoft: CommusoftClient,
  warnings: string[]
): Promise<Map<number, JobDescriptionDef>> {
  const now = Date.now();
  if (jobDescriptionsCacheData.size > 0 && now < jobDescriptionsCacheExpiry) {
    return jobDescriptionsCacheData;
  }

  console.log('[DiaryExtract] Fetching job descriptions from API for daily cache...');
  try {
    const jobDescriptions = await commusoft.listAll('jobdescriptions');
    console.log(`[DiaryExtract] Loaded ${jobDescriptions.length} job descriptions from API`);

    const newCache = new Map<number, JobDescriptionDef>();
    for (const jd of jobDescriptions) {
      const id = asNumber(getAny(jd, ['id', 'ID', 'jobDescriptionId']));
      const description = String(getAny(jd, ['description', 'Description', 'name', 'Name']) || '').trim();
      const defaultSkillId = asNumber(getAny(jd, ['selectedSkill', 'selectedskill', 'defaultSkillId']));

      if (id) {
        newCache.set(id, {
          id,
          description: description || `Job Description ${id}`,
          defaultSkillId: defaultSkillId || null,
        });
      }
    }

    jobDescriptionsCacheData = newCache;
    jobDescriptionsCacheExpiry = now + JOB_DESC_CACHE_TTL_MS;
    console.log(`[DiaryExtract] Job descriptions cache updated: ${newCache.size} entries, expires in 24h`);
    return newCache;
  } catch (e: any) {
    const msg = e?.message || String(e);
    console.warn(`[DiaryExtract] Failed to fetch job descriptions: ${msg}`);
    warnings.push(`JOBDESCRIPTIONS_CACHE_ERROR: ${msg.slice(0, 100)}`);
    return jobDescriptionsCacheData; // Return stale cache if available
  }
}

function deepFindKeyCI(obj: any, targetKeyLower: string, maxDepth = 6): any {
  if (obj === null || obj === undefined) return undefined;
  if (maxDepth < 0) return undefined;

  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = deepFindKeyCI(item, targetKeyLower, maxDepth - 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  if (typeof obj !== 'object') return undefined;

  for (const [k, v] of Object.entries(obj)) {
    if (k.toLowerCase() === targetKeyLower) return v;
    const found = deepFindKeyCI(v, targetKeyLower, maxDepth - 1);
    if (found !== undefined) return found;
  }

  return undefined;
}

async function getDefaultSkillIdForJobDescription(
  commusoft: CommusoftClient,
  jobDescriptionId: number,
  warnings: string[]
): Promise<number | null> {
  if (!jobDescriptionId) return null;
  if (jobDescriptionDefaultSkillCache.has(jobDescriptionId)) {
    return jobDescriptionDefaultSkillCache.get(jobDescriptionId) ?? null;
  }

  try {
    const payload = await commusoft.getJson(`jobdescriptions/${jobDescriptionId}/defaultjobvalues`);
    // Defensive parsing: response shape isn't documented in the generated spec.
    const selectedSkillRaw =
      getAny(payload, [
        'selectedSkill',
        'selectedskill',
        'defaultjobvalues.selectedSkill',
        'defaultjobvalues.selectedskill',
        'defaultJobValues.selectedSkill',
        'defaultJobValues.selectedskill',
        'job.selectedSkill',
        'job.selectedskill',
      ]) ??
      deepFindKeyCI(payload, 'selectedskill');

    const selectedSkillId = asNumber(selectedSkillRaw);
    jobDescriptionDefaultSkillCache.set(jobDescriptionId, selectedSkillId || null);
    return selectedSkillId || null;
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.warn(`[DiaryExtract] Error fetching default job values for jobdescription ${jobDescriptionId}: ${msg}`);
    warnings.push(`JOBDESC_DEFAULT_VALUES_ERROR: ${jobDescriptionId} - ${msg}`);
    jobDescriptionDefaultSkillCache.set(jobDescriptionId, null);
    return null;
  }
}

// ============================================================================
// JOB ENRICHMENT FROM OUTSTANDING JOBS - Pre-populate from alloutstandingjobsandestimate
// ============================================================================

interface OutstandingJobData {
  jobId: number;
  customerId: number | null;
  customerName: string | null;
  addressLine1: string | null;
  postcode: string | null;
  quotedAmount: string | null;
  // These are optional because the alloutstandingjobsandestimate payload structure isn't
  // formally documented in the generated OpenAPI schema. We attempt best-effort extraction.
  jobDescriptionId: number | null;
  skillId: number | null;
}

async function buildJobEnrichmentFromOutstanding(
  commusoft: CommusoftClient,
  warnings: string[],
  missingFromApi: string[]
): Promise<{ enrichmentMap: Map<number, OutstandingJobData>; quotedAmountMap: Map<number, string> }> {
  const enrichmentMap = new Map<number, OutstandingJobData>();
  const quotedAmountMap = new Map<number, string>();
  
  const result = await fetchWithLogging(
    commusoft,
    'alloutstandingjobsandestimate',
    'Outstanding Jobs & Estimates',
    {},
    warnings
  );
  
  if (result.data.length === 0) {
    console.log('[DiaryExtract] MISSING_FROM_API: quoted_amount (alloutstandingjobsandestimate returned empty)');
    missingFromApi.push('quoted_amount');
    return { enrichmentMap, quotedAmountMap };
  }
  
  for (const item of result.data) {
    const jobId = asNumber(getAny(item, ['id', 'ID', 'Id', 'jobId', 'job_id']));
    if (!jobId) continue;
    
    const amount = getAny(item, ['quoted_amount', 'quotedAmount', 'QuotedAmount', 'total', 'Total', 'quote_total', 'amount']);
    if (amount !== undefined && amount !== null) {
      quotedAmountMap.set(jobId, String(amount));
    }
    
    // Extract customer data from outstanding jobs to avoid additional API calls
    // Do NOT treat propertyId as customerId. Customer-scoped endpoints require a real customerId.
    const customerId = asNumber(getAny(item, ['customerId', 'customerid', 'customer_id']));
    const customerName = String(getAny(item, ['customerName', 'customername', 'Customer Name', 'contactName']) ?? '').trim() || null;
    const addressLine1 = String(getAny(item, [
      'propertyAddressLine1', 'addressLine1', 'addressline1', 'address_line_1',
      'Job Address Line 1', 'Customer Address Line 1'
    ]) ?? '').trim() || null;
    const postcode = String(getAny(item, [
      'postcode', 'Postcode', 'post_code', 'propertyPostcode',
      'Job Address Postcode'
    ]) ?? '').trim() || null;

    // Best-effort: some Commusoft reports include these, and if they do, we can avoid
    // per-job lookups entirely.
    const jobDescriptionId = asNumber(
      getAny(item, [
        'settingsjobdescriptionid', 'settingsJobDescriptionId',
        'jobDescriptionId', 'jobdescriptionid', 'job_description_id',
        'Job Description ID', 'JobDescriptionId'
      ]) ??
      deepFindKeyCI(item, 'settingsjobdescriptionid') ??
      deepFindKeyCI(item, 'jobdescriptionid') ??
      deepFindKeyCI(item, 'jobDescriptionId')
    );

    const skillId = asNumber(
      getAny(item, ['selectedSkill', 'selectedskill', 'skillId', 'skill_id', 'SkillId']) ??
      deepFindKeyCI(item, 'selectedskill') ??
      deepFindKeyCI(item, 'selectedSkill') ??
      deepFindKeyCI(item, 'skillId')
    );
    
    enrichmentMap.set(jobId, {
      jobId,
      customerId,
      customerName,
      addressLine1,
      postcode,
      quotedAmount: amount !== undefined && amount !== null ? String(amount) : null,
      jobDescriptionId,
      skillId,
    });
  }
  
  console.log(`[DiaryExtract] Built job enrichment map for ${enrichmentMap.size} outstanding jobs`);
  return { enrichmentMap, quotedAmountMap };
}

// ============================================================================
// USER POSTCODE - From /users/{id}/personaldetails
// ============================================================================

async function getUserPostcode(
  commusoft: CommusoftClient,
  userId: number,
  warnings: string[]
): Promise<string | null> {
  const result = await fetchSingle(
    commusoft,
    `users/${userId}/personaldetails`,
    `User ${userId} Personal Details`,
    warnings
  );
  
  if (!result) return null;
  
  const postcode = getAny(result, ['postcode', 'Postcode', 'post_code', 'zipcode', 'zip_code']);
  return postcode ? String(postcode).trim() : null;
}

// ============================================================================
// MISSING FIELDS TRACKING - Structured diagnostics
// ============================================================================

interface MissingFieldEntry {
  field: string;
  endpointsTried: { endpoint: string; status: number | string }[];
  reason: string;
}

// ============================================================================
// ENDPOINT DISCOVERY - Probe API endpoints and log availability
// ============================================================================

interface EndpointProbeResult {
  endpoint: string;
  available: boolean;
  status: number | string;
  reason?: string;
}

async function probeEndpoints(
  commusoft: CommusoftClient,
  warnings: string[]
): Promise<Map<string, EndpointProbeResult>> {
  const results = new Map<string, EndpointProbeResult>();
  
  console.log('[DiaryExtract] ENDPOINT DISCOVERY: Probing a few top-level endpoints...');
  
  const endpointsToProbe = [
    { name: 'mappingskills', endpoint: 'mappingskills', description: 'job skill mappings (tableType=31)' },
    { name: 'settings_skills', endpoint: 'skills', description: 'skill definitions' },
    // NOTE: There is no top-level /jobparts endpoint. Job parts are accessed via the customer-scoped
    // endpoint: /customers/{customerId}/jobs/{jobId}/jobparts
    { name: 'contacts', endpoint: 'contacts', description: 'customer contact data' },
    { name: 'properties', endpoint: 'properties', description: 'property/address data' },
  ];
  
  for (const probe of endpointsToProbe) {
    try {
      const data = await commusoft.list(probe.endpoint, { per_page: 1 });
      results.set(probe.name, {
        endpoint: probe.endpoint,
        available: true,
        status: 200,
      });
      console.log(`[DiaryExtract] ENDPOINT_AVAILABLE: ${probe.endpoint} - ${probe.description}`);
    } catch (err: any) {
      const msg = err?.message || String(err);
      const is404 = msg.includes('404') || msg.includes('Not Found');
      
      results.set(probe.name, {
        endpoint: probe.endpoint,
        available: false,
        status: is404 ? 404 : 'error',
        reason: msg.slice(0, 100),
      });
      
      if (is404) {
        console.log(`[DiaryExtract] MISSING ENDPOINT: ${probe.endpoint} - 404 Not Found (${probe.description})`);
        warnings.push(`ENDPOINT_404: ${probe.endpoint}`);
      } else {
        console.log(`[DiaryExtract] ENDPOINT_ERROR: ${probe.endpoint} - ${msg.slice(0, 50)}`);
      }
    }
  }
  
  return results;
}

// ============================================================================
// MAIN PIPELINE FUNCTION
// ============================================================================

export async function buildDiaryExtractPreview(
  settings: AppSettings,
  commusoft: CommusoftClient,
  fromDate?: string,
  toDate?: string,
  previewLimit?: number,
  options?: { skipPartsCheck?: boolean; skipJobEnrichmentApi?: boolean; strictScheduledMinutes?: boolean }
): Promise<DiaryExtractPreview> {
  const skipPartsCheck = options?.skipPartsCheck ?? true; // Skip by default for faster preview
  const skipJobEnrichmentApi = options?.skipJobEnrichmentApi ?? false;
  const strictScheduledMinutes = options?.strictScheduledMinutes ?? false;
  const warnings: string[] = [];
  const missingFromApi: string[] = [];
  const missingFields: MissingFieldEntry[] = [];
  const jobSkillsOverrides = loadJobSkillsOverridesFromEnv(warnings);

  // Date range: TODAY onwards with LOOKAHEAD_DAYS env var (default 90 for performance)
  // 90 days = ~13 weekly chunks, keeps API calls manageable
  const lookaheadDays = parseInt(process.env.LOOKAHEAD_DAYS || '90', 10);
  
  // Compute TODAY at 00:00 UK time
  const now = new Date();
  const todayStart = new Date(now.toLocaleDateString('en-CA', { timeZone: 'Europe/London' }));
  
  // Use provided dates or compute from TODAY + LOOKAHEAD_DAYS
  const defaultFromDate = fromDate || todayStart.toISOString().split('T')[0];
  const futureDate = new Date(todayStart.getTime() + lookaheadDays * 24 * 60 * 60 * 1000);
  const defaultToDate = toDate || futureDate.toISOString().split('T')[0];

  console.log(`[DiaryExtract] API-ONLY MODE - All data from Commusoft API v1`);
  console.log(`[DiaryExtract] Date range: ${defaultFromDate} to ${defaultToDate}`);

  // -------------------------------------------------------------------------
  // STEP 0: ENDPOINT DISCOVERY - Probe available endpoints
  // -------------------------------------------------------------------------
  const endpointProbeResults = await probeEndpoints(commusoft, warnings);
  
  // Check if mappingskills is available (it's not - this is a known limitation)
  const mappingSkillsProbe = endpointProbeResults.get('mappingskills');
  if (!mappingSkillsProbe?.available) {
    console.log(
      '[DiaryExtract] NOTE: No mappingskills endpoint. job_skills will be best-effort from API fields (selectedSkill/skillId), job description defaults, optional CSV exports (MappingSkills.csv), or JOB_SKILLS_OVERRIDES_JSON.',
    );
    missingFields.push({
      field: 'job_skills',
      endpointsTried: [
        { endpoint: 'mappingskills', status: mappingSkillsProbe?.status || 404 },
        { endpoint: 'skills/{id}/jobs', status: 404 }
      ],
      reason:
        'Commusoft API does not expose full job→skill mappings (MappingSkills table / tableType=31). This Connector can populate job_skills from explicit API fields (selectedSkill/skillId) and job description defaults; for multi-skill accuracy, provide CSV exports (MappingSkills.csv) and/or set JOB_SKILLS_OVERRIDES_JSON. Otherwise job_skills may be empty and the Scheduler will treat the job as having no skill requirement.',
    });
  }

  // -------------------------------------------------------------------------
  // STEP 0B: Pre-load job descriptions cache (daily refresh for bulk efficiency)
  // -------------------------------------------------------------------------
  const jobDescriptionsCache = await ensureJobDescriptionsCache(commusoft, warnings);
  console.log(`[DiaryExtract] Job descriptions cache ready: ${jobDescriptionsCache.size} entries`);
  const jobSkillsLookup = loadJobSkillsLookupCsv();
  if (jobSkillsLookup.size > 0) {
    warnings.push(`JOB_SKILLS_LOOKUP_CSV_LOADED: ${jobSkillsLookup.size}`);
  }

  // -------------------------------------------------------------------------
  // STEP 1: Fetch users for name/surname lookup
  // -------------------------------------------------------------------------
  const usersResult = await fetchWithLogging(commusoft, 'users', 'Users', {}, warnings);
  const users = usersResult.data;

  const userMap = new Map<number, { name: string; surname: string; postcode?: string }>();
  const allEngineerIds: number[] = [];
  
  for (const u of users) {
    const id = asNumber(getAny(u, ["ID", "Id", "id", "UserID", "UserId"]));
    const appearOnDiary = getAny(u, ["appearondiary", "AppearOnDiary", "appear_on_diary"]);
    
    if (id !== null) {
      userMap.set(id, {
        name: String(getAny(u, ["Name", "name", "FirstName", "First_Name", "first_name"]) ?? "").trim(),
        surname: String(getAny(u, ["Surname", "surname", "LastName", "Last_Name", "last_name"]) ?? "").trim(),
      });
      
      if (appearOnDiary === true || appearOnDiary === 1 || appearOnDiary === "true" || appearOnDiary === "1") {
        allEngineerIds.push(id);
      }
    }
  }
  
  console.log(`[DiaryExtract] Found ${allEngineerIds.length} engineers from Users API`);

  // -------------------------------------------------------------------------
  // STEP 2: Build skill maps (engineer_skills and skillId→name for job_skills)
  // -------------------------------------------------------------------------
  const { engineerSkillsMap, skillIdToName } = await buildSkillMaps(commusoft, warnings, missingFromApi);

  // -------------------------------------------------------------------------
  // STEP 3: Build job enrichment from outstanding jobs (customer data + quoted amounts)
  // This avoids making separate API calls for each job event
  // -------------------------------------------------------------------------
  const { enrichmentMap: outstandingJobsMap, quotedAmountMap } = await buildJobEnrichmentFromOutstanding(commusoft, warnings, missingFromApi);

  // -------------------------------------------------------------------------
  // STEP 4: Fetch diary events using resilient tabletype strategy
  // Strategy: Use tabletype=0 for ALL event types with basicinfo=0 for full details
  // Fetch in weekly chunks to avoid ~500 record API limit
  // -------------------------------------------------------------------------
  const diaryEndpoint = 'diaryevents';
  const diaryEvents: any[] = [];
  const seenIds = new Set<number>();
  
  // Track endpoint attempts for diagnostics
  const endpointAttempts: { endpoint: string; status: number | string; count: number }[] = [];
  
  // Fetch in weekly chunks to handle API limits (~500 records per request)
  const startDate = new Date(defaultFromDate);
  const endDate = new Date(defaultToDate);
  const DAYS_PER_CHUNK = 7;
  
  let currentStart = new Date(startDate);
  let chunkCount = 0;
  let tabletypeUsed: 'all' | 'multiple' = 'all';
  
  while (currentStart < endDate) {
    const currentEnd = new Date(currentStart);
    currentEnd.setDate(currentEnd.getDate() + DAYS_PER_CHUNK);
    if (currentEnd > endDate) currentEnd.setTime(endDate.getTime());
    
    const fromStr = currentStart.toISOString().split('T')[0];
    const toStr = currentEnd.toISOString().split('T')[0];
    
    try {
      // Use tabletype=0 for ALL events (normal + job + opportunity), basicinfo=0 for full details
      const result = await fetchWithLogging(
        commusoft,
        diaryEndpoint,
        'Diary Events',
        {
          fromdate: fromStr,
          todate: toStr,
          tabletype: 0,
          basicinfo: 0,
        },
        warnings
      );
      
      endpointAttempts.push({ 
        endpoint: `${diaryEndpoint}?fromdate=${fromStr}&todate=${toStr}&tabletype=0`, 
        status: 200, 
        count: result.data.length 
      });
      
      for (const event of result.data) {
        const id = asNumber(getAny(event, ['id', 'ID', 'Id', 'diary_id', 'diaryId']));
        if (id && !seenIds.has(id)) {
          seenIds.add(id);
          diaryEvents.push(event);
        }
      }
      
      chunkCount++;
      console.log(`[DiaryExtract] Chunk ${chunkCount} (${fromStr} to ${toStr}): ${result.data.length} events`);
    } catch (err: any) {
      endpointAttempts.push({ 
        endpoint: `${diaryEndpoint}?fromdate=${fromStr}&todate=${toStr}&tabletype=0`, 
        status: err?.message || 'error',
        count: 0 
      });
      
      if (chunkCount === 0) throw err;
      console.warn(`[DiaryExtract] Chunk ${fromStr} to ${toStr} failed: ${err.message}`);
    }
    
    currentStart = new Date(currentEnd);
  }
  
  console.log(`[DiaryExtract] Fetched ${diaryEvents.length} total events across ${chunkCount} chunks (tabletype=${tabletypeUsed})`);
  
  // Add diagnostic info about fetch strategy
  if (diaryEvents.length === 0) {
    missingFields.push({
      field: 'diary_events',
      endpointsTried: endpointAttempts.map(a => ({ endpoint: a.endpoint, status: a.status })),
      reason: 'No diary events returned from API',
    });
  }

  // -------------------------------------------------------------------------
  // STEP 5: Map diary events to rows with job enrichment
  // -------------------------------------------------------------------------
  const extractedAt = new Date().toISOString();
  const engineerIds = new Set<number>();
  
  // Diagnostic stats tracking
  const eventsByType = { normal: 0, job: 0, opportunity: 0 };
  let jobsEnriched = 0;
  let partsChecked = 0;
  let jobsWithParts = 0;
  let missingCustomerData = 0;
  
  // Job enrichment tracking - no limit since we only sync future events (manageable volume)
  let jobEnrichmentCount = 0;
  const jobEnrichmentCache = new Map<number, JobEnrichmentData | null>();

  const rows: DiaryEventRow[] = [];
  
  for (const d of diaryEvents) {
    // Required: diary_id
    const diary_id = asNumber(getAny(d, ["id", "ID", "Id", "diary_id", "diaryId"]));
    if (!diary_id) {
      console.log('[DiaryExtract] BAD_EVENT_NO_ID - skipping event:', JSON.stringify(d).slice(0, 200));
      continue;
    }

    // Time fields
    const from_datetime = String(getAny(d, ["event_start", "start", "Start", "fromdatetime", "FromDateTime"]) ?? "");
    const to_datetime = String(getAny(d, ["event_end", "end", "End", "todatetime", "ToDateTime"]) ?? "");
    
    // scheduled_minutes: always calculated from to_datetime - from_datetime
    let scheduled_minutes: number | null = null;
    if (from_datetime && to_datetime) {
      const fromMs = new Date(from_datetime).getTime();
      const toMs = new Date(to_datetime).getTime();
      if (!isNaN(fromMs) && !isNaN(toMs) && toMs > fromMs) {
        scheduled_minutes = Math.round((toMs - fromMs) / 60000);
      }
    }
    if (scheduled_minutes === null) {
      const msg = `MISSING_SCHEDULED_MINUTES: diary_id=${diary_id} from="${from_datetime}" to="${to_datetime}"`;
      warnings.push(msg);
    }
    
    // Engineer
    const engineer_id = asNumber(getAny(d, ["resourceId", "ResourceId", "engineer_id", "userId", "UserId"])) ?? 0;
    if (engineer_id > 0) engineerIds.add(engineer_id);
    
    const user = userMap.get(engineer_id);
    const engineer_name = user?.name || "";
    const engineer_surname = user?.surname || "";
    
    // Description and notes
    const description = String(getAny(d, ["description", "Description", "title", "Title", "Subject"]) ?? "").trim();
    const rawNotes = getAny(d, ["engineer_notes", "engineerNotes", "EngineerNotes", "Notes"]);
    const engineer_notes = rawNotes && String(rawNotes).trim() ? String(rawNotes).trim() : null;
    
    // Event type: Map from API string/numeric format to our integer format
    // API returns: "normal"/"n" = 0, "job"/"j" = 1, "estimate"/"e" = 2, "opportunity"/"o" = 3
    // Or sometimes numeric tabletype field
    const typeValue = getAny(d, ["type", "Type", "typeChar", "tabletype", "tableType", "TableType"]);
    let event_type = 0;
    let isJobEvent = false;
    
    if (typeof typeValue === 'string') {
      const typeLower = typeValue.toLowerCase();
      if (typeLower === 'normal' || typeLower === 'n') {
        event_type = 0;
        isJobEvent = false;
        eventsByType.normal++;
      } else if (typeLower === 'job' || typeLower === 'j') {
        event_type = 1;
        isJobEvent = true;
        eventsByType.job++;
      } else if (typeLower === 'estimate' || typeLower === 'e') {
        event_type = 2;
        isJobEvent = true;
        eventsByType.job++;
      } else if (typeLower === 'opportunity' || typeLower === 'o') {
        event_type = 3;
        isJobEvent = true;
        eventsByType.opportunity++;
      } else {
        // Try parsing as number
        const numericType = parseInt(typeLower, 10);
        event_type = Number.isFinite(numericType) ? numericType : 0;
        isJobEvent = numericType === 1 || numericType === 2 || numericType === 3;
        if (numericType === 3) eventsByType.opportunity++;
        else if (numericType === 1 || numericType === 2) eventsByType.job++;
        else eventsByType.normal++;
      }
    } else if (typeof typeValue === 'number') {
      event_type = typeValue;
      isJobEvent = typeValue === 1 || typeValue === 2 || typeValue === 3;
      if (typeValue === 3) eventsByType.opportunity++;
      else if (typeValue === 1 || typeValue === 2) eventsByType.job++;
      else eventsByType.normal++;
    } else {
      eventsByType.normal++;
    }
    
    // -----------------------------------------------------------------------
    // Extract nested data from otherDetails and redirectDetails
    // -----------------------------------------------------------------------
    const otherDetails = d.otherDetails && typeof d.otherDetails === 'object' && !Array.isArray(d.otherDetails) 
      ? d.otherDetails 
      : {};
    const redirectDetails = d.redirectDetails && typeof d.redirectDetails === 'object' && !Array.isArray(d.redirectDetails)
      ? d.redirectDetails
      : {};
    
    // table_pk_id - Extract from redirectDetails.jobId for job-linked events
    const table_pk_id = asNumber(redirectDetails.jobId) 
      ?? asNumber(getAny(d, ["table_pk_id", "tablePkId", "TablePKID", "jobId", "job_id"]));

    // If the event is linked to a job/estimate row, treat it as a job event even if the `type` field is inconsistent.
    if (table_pk_id !== null) {
      isJobEvent = true;
    }
    
    // -----------------------------------------------------------------------
    // LOCKED LOGIC:
    // Send the actual lock_event code: 0=unlocked, 1=locked to date/time, 2=locked to engineer, 3=locked to date/time/engineer
    // Non-job events (holiday/meeting/private) → default to code 3 (fully locked)
    // -----------------------------------------------------------------------
    const apiLockValue = getAny(d, ['lock_event', 'lockEvent', 'LockEvent', 'locked', 'isLocked']);
    // Convert to number, default to 0 for jobs, 3 for non-jobs
    let locked: number;
    if (apiLockValue !== null && apiLockValue !== undefined) {
      if (typeof apiLockValue === 'number') {
        locked = apiLockValue;
      } else if (typeof apiLockValue === 'boolean') {
        locked = apiLockValue ? 3 : 0;
      } else {
        const s = String(apiLockValue).trim().toLowerCase();
        if (s === 'true' || s === 'yes' || s === 'locked') locked = 3;
        else if (s === 'false' || s === 'no' || s === 'unlocked') locked = 0;
        else locked = parseInt(s, 10) || 0;
      }
    } else {
      // Default: non-job events are fully locked (3), job events are unlocked (0)
      locked = isJobEvent ? 0 : 3;
    }

    // Clamp to the non-negotiable 0–3 lock codes (raw value must be interpreted directly; no swapping).
    // If the API returns an unexpected value, fall back to a safe default and record a warning for auditability.
    locked = Math.trunc(locked);
    if (!Number.isFinite(locked) || locked < 0 || locked > 3) {
      warnings.push(`INVALID_LOCK_CODE: diary_id=${diary_id} lock_event=${String(apiLockValue)} → default`);
      locked = isJobEvent ? 0 : 3;
    }
    
    // -----------------------------------------------------------------------
    // JOB ENRICHMENT - Only for job/estimate/opportunity events
    // Step 1: Extract from otherDetails (preferred source)
    // Step 2: Fallback to job API if data missing and within limit
    // -----------------------------------------------------------------------
    let customer_first_name: string | null = null;
    let customer_surname: string | null = null;
    let customer_address_line1: string | null = null;
    let customer_postcode: string | null = null;
    let quoted_amount: string | null = null;
    let parts_required = false;
    let job_skills = "";
    let skillIdFromJob: number | null = null;
    let job_description_id: number | null = null;
    
    if (isJobEvent) {
      // ----------- STEP 0: Extract job_description_id early for CSV lookup -----------
      job_description_id = asNumber(
        otherDetails.jobDescriptionId || otherDetails.jobdescriptionid || otherDetails.job_description_id
        || redirectDetails.jobDescriptionId
        || getAny(d, ["jobDescriptionId", "jobdescriptionid", "job_description_id", "JobDescriptionId"])
      );
      
      // ----------- STEP 1: Extract from otherDetails (preferred) -----------
      
      // Customer name from otherDetails.customerName or otherDetails.contactName
      const custName = otherDetails.customerName || otherDetails.contactName 
        || getAny(d, ["customer_name", "customerName", "CustomerName"]);
      if (custName) {
        const nameParts = String(custName).split(' ');
        customer_first_name = nameParts[0] || null;
        customer_surname = nameParts.slice(1).join(' ') || null;
      }
      
      // Address from otherDetails.addressline (combine address fields)
      const addr1 = otherDetails.addressline || otherDetails.addressline1;
      const addr2 = otherDetails.addressline2;
      const addr3 = otherDetails.addressline3;
      const town = otherDetails.town;
      const addressParts = [addr1, addr2, addr3, town].filter(x => x && String(x).trim());
      customer_address_line1 = addressParts.length > 0 ? addressParts.join(', ') : null;
      
      // Postcode from otherDetails.postcode
      customer_postcode = otherDetails.postcode 
        ? String(otherDetails.postcode).trim() 
        : (String(getAny(d, ["postcode", "Postcode", "property_postcode"]) ?? "").trim() || null);
      
      // Quoted amount from otherDetails.quotedAmount
      quoted_amount = otherDetails.quotedAmount 
        ? String(otherDetails.quotedAmount) 
        : (String(getAny(d, ["quoted_amount", "quotedAmount", "QuotedAmount"]) ?? "").trim() || null);
      if (!quoted_amount && table_pk_id !== null && quotedAmountMap.has(table_pk_id)) {
        quoted_amount = quotedAmountMap.get(table_pk_id) || null;
      }
      
      // Skill ID extraction - comprehensive search across all possible locations
      // Per Commusoft API docs, skill ID can be in: selectedSkill, skill_id, skillId, etc.
      // Priority order as per spec:
      const skillIdCandidates = [
        // Direct on event
        getAny(d, ['selectedSkill', 'selectedskill', 'SelectedSkill']),
        getAny(d, ['skillId', 'skill_id', 'SkillId', 'Skill_Id']),
        // In otherDetails
        otherDetails.selectedSkill || otherDetails.selectedskill || otherDetails.SelectedSkill,
        otherDetails.skillId || otherDetails.skill_id || otherDetails.SkillId,
        otherDetails.skillName, // May be name directly
        // In jobBookingData / dairyBookingData / bookingData (nested objects)
        getAny(d, ['jobBookingData', 'jobBooking', 'booking'])?.selectedSkill,
        getAny(d, ['dairyBookingData', 'diaryBookingData', 'diaryBooking'])?.selectedSkill,
        getAny(d, ['bookingData', 'booking'])?.selectedSkill,
        // In redirectDetails
        redirectDetails.selectedSkill || redirectDetails.skillId,
      ];
      
      // Find first non-null skill value
      let foundSkillValue: string | number | null = null;
      for (const val of skillIdCandidates) {
        if (val !== undefined && val !== null && val !== '' && val !== 0) {
          foundSkillValue = val;
          break;
        }
      }
      
      if (foundSkillValue !== null) {
        // If it's already a name (non-numeric string), use it directly
        if (typeof foundSkillValue === 'string' && isNaN(Number(foundSkillValue))) {
          job_skills = foundSkillValue;
        } else {
          // It's an ID, look it up in our skills map
          const skillIdNum = asNumber(foundSkillValue);
          if (skillIdNum && skillIdToName.has(skillIdNum)) {
            job_skills = skillIdToName.get(skillIdNum) || '';
          }
          skillIdFromJob = skillIdNum;
        }
      }
      // NOTE: If no skill is found, job_skills remains empty string
      // We do NOT use description as a fallback - this is intentional

      // ----------- STEP 1b: CSV-based skill lookup by job_description_id -----------
      // This is the primary CSV-driven approach using MappingSkills.csv, Settings_Skills.csv, Settings_Jobdescriptions.csv
      if (!job_skills && job_description_id) {
        const csvSkillById = lookupSkillFromCsvById(job_description_id);
        if (csvSkillById) {
          job_skills = csvSkillById;
          console.log(`[DiaryExtract] Job skill from CSV by job_description_id=${job_description_id}: "${csvSkillById}"`);
        }
      }

      // ----------- STEP 1c: Fallback skill resolution -----------
      const outstandingJobForSkill = table_pk_id ? outstandingJobsMap.get(table_pk_id) : null;
      if (!job_skills && outstandingJobForSkill?.skillId && skillIdToName.has(outstandingJobForSkill.skillId)) {
        job_skills = skillIdToName.get(outstandingJobForSkill.skillId) || '';
        skillIdFromJob = outstandingJobForSkill.skillId;
      }
      if (!job_skills && outstandingJobForSkill?.jobDescriptionId) {
        if (!job_description_id) job_description_id = outstandingJobForSkill.jobDescriptionId;
        const csvSkillById = lookupSkillFromCsvById(outstandingJobForSkill.jobDescriptionId);
        if (csvSkillById) {
          job_skills = csvSkillById;
        } else {
          const defaultSkillId = await getDefaultSkillIdForJobDescription(commusoft, outstandingJobForSkill.jobDescriptionId, warnings);
          if (defaultSkillId && skillIdToName.has(defaultSkillId)) {
            job_skills = skillIdToName.get(defaultSkillId) || '';
            skillIdFromJob = defaultSkillId;
          }
        }
      }
      
      // Parts required - check if there's parts data in otherDetails
      const partsData = otherDetails.parts || otherDetails.partsRequired || getAny(d, ["parts", "Parts", "parts_required", "hasParts"]);
      if (partsData !== undefined && partsData !== null) {
        if (Array.isArray(partsData)) {
          parts_required = partsData.length > 0;
        } else if (typeof partsData === 'boolean') {
          parts_required = partsData;
        } else if (typeof partsData === 'string') {
          parts_required = partsData.toLowerCase() === 'true' || partsData === '1';
        } else {
          parts_required = Boolean(partsData);
        }
      }
      
      // Extract customerId from otherDetails for parts lookup
      const customerIdFromDetails = asNumber(
        otherDetails.customerId || otherDetails.customerid || otherDetails.customer_id
        || redirectDetails.customerId || getAny(d, ["customerId", "customerid", "customer_id"])
      );
      
      // ----------- STEP 2: Use outstanding jobs data first, then API fallback -----------
      // alloutstandingjobsandestimate is far cheaper than per-job calls. We use it for
      // customer/quote data, and we also best-effort extract skillId/jobDescriptionId from it.
      const outstandingJob = table_pk_id !== null ? outstandingJobsMap.get(table_pk_id) : undefined;

      if (outstandingJob) {
        // Use data from outstanding jobs (no API call needed)
        if (!customer_first_name && outstandingJob.customerName) {
          const nameParts = String(outstandingJob.customerName).trim().split(/\s+/);
          customer_first_name = nameParts[0] || null;
          customer_surname = nameParts.slice(1).join(' ') || null;
        }
        if (!customer_address_line1 && outstandingJob.addressLine1) {
          customer_address_line1 = outstandingJob.addressLine1;
        }
        if (!customer_postcode && outstandingJob.postcode) {
          customer_postcode = outstandingJob.postcode;
        }
        if (!quoted_amount && outstandingJob.quotedAmount) {
          quoted_amount = outstandingJob.quotedAmount;
        }
        // Job description ID from outstanding jobs
        if (!job_description_id && outstandingJob.jobDescriptionId) {
          job_description_id = outstandingJob.jobDescriptionId;
        }
      }

      // Decide whether we still need a per-job lookup.
      const missingCustomerInfo = (!customer_first_name && !customer_surname)
        || (!customer_address_line1 && !customer_postcode);
      const missingQuotedAmount = !quoted_amount;
      const missingJobSkills = !job_skills;
      const partsCustomerIdSeed = (outstandingJob?.customerId ?? null) || customerIdFromDetails;
      const needsCustomerIdForParts = !skipPartsCheck && !parts_required && !partsCustomerIdSeed;

      const shouldFetchJobData = table_pk_id !== null
        && (missingCustomerInfo || missingQuotedAmount || missingJobSkills || needsCustomerIdForParts);

      if (shouldFetchJobData && table_pk_id !== null) {
        // Check cache first
        let jobData = jobEnrichmentCache.get(table_pk_id);

        if (jobData === undefined) {
          // Not in local cache, fetch from API
          jobData = await fetchJobDetails(commusoft, table_pk_id, warnings);
          jobEnrichmentCache.set(table_pk_id, jobData);
          jobEnrichmentCount++;
          if (jobData) jobsEnriched++;
        }

        if (jobData) {
          // Fill in missing customer data from job API
          if (!customer_first_name && jobData.customerFirstName) {
            customer_first_name = jobData.customerFirstName;
          }
          if (!customer_surname && jobData.customerSurname) {
            customer_surname = jobData.customerSurname;
          }
          if (!customer_address_line1 && jobData.addressLine1) {
            customer_address_line1 = jobData.addressLine1;
          }
          if (!customer_postcode && jobData.postcode) {
            customer_postcode = jobData.postcode;
          }
          if (!quoted_amount && jobData.quotedAmount) {
            quoted_amount = jobData.quotedAmount;
          }

          // Job skills from selectedSkill/skillId
          if (!job_skills && jobData.skillId && skillIdToName.has(jobData.skillId)) {
            skillIdFromJob = jobData.skillId;
            job_skills = skillIdToName.get(jobData.skillId) || '';
          }

          // CSV lookup by job description ID from API enrichment
          if (!job_skills && jobData.jobDescriptionId) {
            if (!job_description_id) job_description_id = jobData.jobDescriptionId;
            const csvSkillById = lookupSkillFromCsvById(jobData.jobDescriptionId);
            if (csvSkillById) {
              job_skills = csvSkillById;
            } else {
              const defaultSkillId = await getDefaultSkillIdForJobDescription(commusoft, jobData.jobDescriptionId, warnings);
              if (defaultSkillId && skillIdToName.has(defaultSkillId)) {
                skillIdFromJob = defaultSkillId;
                job_skills = skillIdToName.get(defaultSkillId) || '';
              }
            }
          }
          
          // STEP 5: CSV-based lookup using job description name → skill mapping
          // Uses exported Commusoft CSV files (MappingSkills.csv, Settings_Jobdescriptions.csv, Settings_Skills.csv)
          // This is the authoritative source for job skills - no text inference fallback
          if (!job_skills && jobData.jobDescriptionText) {
            // First: explicit lookup table by job description text
            const direct = jobSkillsLookup.get(normalizeJobDescKey(jobData.jobDescriptionText));
            if (direct !== undefined) {
              job_skills = String(direct || "").trim();
            }

            const csvSkill = lookupSkillFromCsv(jobData.jobDescriptionText);
            if (csvSkill) {
              job_skills = csvSkill;
              console.log(`[DiaryExtract] Job skill from CSV mapping: "${jobData.jobDescriptionText}" → "${csvSkill}"`);
            }
          }
          
          // Job description ID from job details API
          if (!job_description_id && jobData.jobDescriptionId) {
            job_description_id = jobData.jobDescriptionId;
          }
        }
      }
      
      // ----------- STEP 3: Parts lookup (skipped by default for performance) -----------
      // Parts check is slow (API call per job) - skip during preview unless explicitly enabled
      if (!skipPartsCheck) {
        // Check parts for ALL job events that have customerId and jobId
        // Use customerId from: outstanding jobs map > job enrichment cache > otherDetails
        const partsCustomerId = (table_pk_id && outstandingJobsMap.get(table_pk_id)?.customerId) 
          || jobEnrichmentCache.get(table_pk_id || 0)?.customerId 
          || customerIdFromDetails;
        
        // Debug logging for first few jobs
        if (partsChecked < 3) {
          console.log(`[DiaryExtract] Parts debug: table_pk_id=${table_pk_id}, partsCustomerId=${partsCustomerId}, fromOutstanding=${outstandingJobsMap.get(table_pk_id || 0)?.customerId}, fromCache=${jobEnrichmentCache.get(table_pk_id || 0)?.customerId}, fromDetails=${customerIdFromDetails}`);
        }
        
        if (partsCustomerId && table_pk_id) {
          const hasParts = await checkJobParts(commusoft, partsCustomerId, table_pk_id, warnings);
          if (hasParts) {
            parts_required = true;
            jobsWithParts++;
          }
          partsChecked++;
        }
      }
      
      // job_skills resolution order:
      // 1) diary event payload (some job types include skill IDs)
      // 2) alloutstandingjobsandestimate payload (best-effort)
      // 3) job details endpoint: selectedSkill/skillId (best-effort)
      // 4) job description default values: /jobdescriptions/{id}/defaultjobvalues
      // 5) TEXT INFERENCE: Match job description TEXT (from job API) against skill names
      // LIMITATION: there is no public endpoint for a multi-skill mapping per job (MappingSkills tableType=31).
      // If Commusoft supports multiple required skills per job, we can only capture a single skill until they expose it.
      // NOTE: Step 5 is now integrated into the job enrichment block above, using jobData.jobDescriptionText
      
      // Track missing customer data
      if (!customer_first_name && !customer_surname) {
        missingCustomerData++;
      }
    }

    // Optional hard overrides: avoids guessing when Commusoft API doesn't expose full mappings.
    if (isJobEvent) {
      const ov = applyJobSkillsOverride(jobSkillsOverrides, table_pk_id, job_description_id);
      if (ov) {
        job_skills = ov.value;
        warnings.push(`JOB_SKILLS_OVERRIDE_APPLIED: diary_id=${diary_id} ${ov.source}`);
      }
    }
    
    // Engineer skills from API-built map
    const engineer_skills = engineerSkillsMap.has(engineer_id) 
      ? engineerSkillsMap.get(engineer_id)!.sort().join(", ")
      : "";
    
    rows.push({
      diary_id,
      from_datetime,
      to_datetime,
      scheduled_minutes,
      engineer_id,
      engineer_name,
      engineer_surname,
      description,
      engineer_notes,
      event_type,
      table_pk_id,
      quoted_amount,
      parts_required,
      customer_first_name,
      customer_surname,
      customer_address_line1,
      customer_postcode,
      customer_latitude: null,
      customer_longitude: null,
      engineer_skills,
      job_skills,
      job_description_id,
      locked,
      extracted_at: extractedAt,
    });
  }

  const postcodesToGeocode = rows
    .map(r => r.customer_postcode)
    .filter((pc): pc is string => !!pc && pc.trim().length > 0);

  if (postcodesToGeocode.length > 0) {
    const uniquePostcodes = Array.from(new Set(postcodesToGeocode));
    console.log(`[DiaryExtract] Geocoding ${uniquePostcodes.length} unique customer postcodes...`);
    const geocoded = await bulkGeocodePostcodes(postcodesToGeocode);
    let geocodedCount = 0;
    for (const row of rows) {
      if (row.customer_postcode) {
        const normalized = row.customer_postcode.replace(/\s+/g, '').toUpperCase();
        const coords = geocoded.get(normalized);
        if (coords) {
          row.customer_latitude = coords.lat;
          row.customer_longitude = coords.lng;
          geocodedCount++;
        }
      }
    }
    console.log(`[DiaryExtract] Geocoded ${geocodedCount} of ${rows.length} events`);
  }

  const limited = typeof previewLimit === "number" ? rows.slice(0, previewLimit) : rows.slice(0, settings.previewLimit);

  // Summary statistics
  const jobCount = rows.filter(r => r.event_type === 1 || r.event_type === 2).length;
  const nonJobCount = rows.filter(r => r.event_type === 0).length;
  const lockedCount = rows.filter(r => r.locked !== 0).length;  // Any non-zero lock code means locked
  const unlockedCount = rows.filter(r => r.locked === 0).length;
  
  // Count missing fields for job events
  const jobRows = rows.filter(r => r.event_type === 1 || r.event_type === 2);
  const missingQuotedAmount = jobRows.filter(r => !r.quoted_amount).length;
  const missingPartsRequired = 0; // parts_required defaults to false, not considered "missing"
  const missingJobSkills = jobRows.filter(r => !r.job_skills).length;
  const missingEngineerSkills = rows.filter(r => !r.engineer_skills).length;
  
  // Counts by engineer
  const eventsByEngineerId: Record<number, number> = {};
  for (const row of rows) {
    eventsByEngineerId[row.engineer_id] = (eventsByEngineerId[row.engineer_id] || 0) + 1;
  }
  
  console.log(`[DiaryExtract] Summary: ${rows.length} total events (${jobCount} jobs, ${nonJobCount} non-jobs)`);
  console.log(`[DiaryExtract] Locked: ${lockedCount} locked, ${unlockedCount} unlocked`);
  console.log(`[DiaryExtract] Job enrichment: ${jobsEnriched} jobs enriched, ${missingCustomerData} missing customer data`);
  console.log(`[DiaryExtract] Parts checked: ${partsChecked} jobs, ${jobsWithParts} have parts`);
  console.log(`[DiaryExtract] Events by type: normal=${eventsByType.normal}, job=${eventsByType.job}, opportunity=${eventsByType.opportunity}`);
  console.log(`[DiaryExtract] Missing fields: quoted_amount=${missingQuotedAmount}, job_skills=${missingJobSkills}, engineer_skills=${missingEngineerSkills}`);

  return {
    rows: limited,
    stats: {
      totalEvents: rows.length,
      eventsFetched: diaryEvents.length,
      eventsIncluded: rows.length,
      engineersFound: engineerIds.size,
      dateRange: { from: defaultFromDate, to: defaultToDate },
      warnings: warnings.length > 0 ? warnings : undefined,
      missingFromApi: missingFromApi.length > 0 ? missingFromApi : undefined,
      missingFields: missingFields.length > 0 ? missingFields : undefined,
      eventsByType,
      eventsByEngineerId,
      lockedEvents: lockedCount,
      unlockedEvents: unlockedCount,
      jobsEnriched,
      partsChecked,
      missingCustomerData,
      missingQuotedAmount,
      missingPartsRequired,
      missingJobSkills,
      missingEngineerSkills,
    },
  };
}
