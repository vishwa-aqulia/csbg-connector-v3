import type { AppSettings } from "../lib/settings";
import { CommusoftClient } from "../lib/commusoftClient";
import { syncCsvFilesFromDrive } from "../lib/googleDriveClient";
import * as fs from "fs";
import * as path from "path";

// API-FIRST PIPELINE
// User data from API, shift schedules from CSV (API limitation)

export interface EngineerRow {
  engineer_id: number;
  first_name: string;
  surname: string;
  address_line1: string | null;
  postcode: string | null;
  latitude: number | null;  // Geocoded from postcode (optional)
  longitude: number | null; // Geocoded from postcode (optional)
  town: string | null;
  county: string | null;
  mobile: string | null;
  telephone: string | null;
  user_type: string | null;
  skills: string;
  skills_array: string[];

  shift_name: string | null;
  shift_id: number | null;
  sun_start: string | null; sun_end: string | null;
  mon_start: string | null; mon_end: string | null;
  tue_start: string | null; tue_end: string | null;
  wed_start: string | null; wed_end: string | null;
  thu_start: string | null; thu_end: string | null;
  fri_start: string | null; fri_end: string | null;
  sat_start: string | null; sat_end: string | null;

  extracted_at: string;
  debug?: any;
}

// ============================================================================
// OPTIONAL GEOCODING - Convert postcodes to lat/long via postcodes.io
// Enabled by default (set ENABLE_GEOCODING=false to disable).
// ============================================================================

const ENABLE_GEOCODING = (process.env.ENABLE_GEOCODING ?? 'true').toLowerCase() === 'true';
const geocodeCache = new Map<string, { lat: number; lng: number } | null>();

async function geocodePostcode(postcode: string): Promise<{ lat: number; lng: number } | null> {
  if (!postcode || !ENABLE_GEOCODING) return null;
  
  const normalized = postcode.replace(/\s+/g, '').toUpperCase();
  if (geocodeCache.has(normalized)) {
    return geocodeCache.get(normalized) || null;
  }

  try {
    const response = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(normalized)}`);
    if (!response.ok) {
      geocodeCache.set(normalized, null);
      return null;
    }
    const data = await response.json();
    if (data.status === 200 && data.result) {
      const result = { lat: data.result.latitude, lng: data.result.longitude };
      geocodeCache.set(normalized, result);
      return result;
    }
    geocodeCache.set(normalized, null);
    return null;
  } catch {
    geocodeCache.set(normalized, null);
    return null;
  }
}

// ============================================================================
// MANUAL SHIFT SCHEDULE MAPPING TABLE
// If API doesn't expose shift times, use this config-based mapping
// Can be extended to read from BigQuery or external config file
// ============================================================================

interface ShiftScheduleConfig {
  shiftId: number;
  shiftName: string;
  schedule: ShiftSchedule;
}

// Default manual mapping table - configure as needed
// Format: shiftId → schedule times (or use CSV as fallback)
const MANUAL_SHIFT_SCHEDULES: ShiftScheduleConfig[] = [
  // Example entries - uncomment and customize as needed:
  // { shiftId: 1, shiftName: "Normal Day Shift", schedule: { 
  //   mon_start: "08:00", mon_end: "17:00",
  //   tue_start: "08:00", tue_end: "17:00",
  //   wed_start: "08:00", wed_end: "17:00",
  //   thu_start: "08:00", thu_end: "17:00",
  //   fri_start: "08:00", fri_end: "17:00",
  //   sat_start: null, sat_end: null,
  //   sun_start: null, sun_end: null,
  // }},
];

function buildManualShiftScheduleMap(): Map<number, ShiftSchedule> {
  const map = new Map<number, ShiftSchedule>();
  for (const config of MANUAL_SHIFT_SCHEDULES) {
    map.set(config.shiftId, config.schedule);
  }
  return map;
}

export interface EngineersPreview {
  rows: EngineerRow[];
  stats: {
    usersFetched: number;
    engineersIncluded: number;
    skillsLinked: number;
    shiftsLinked: number;
    addressesFound: number;
    postcodesResolved: number;
    shiftSchedulesFound: number;
    warnings?: string[];
  };
}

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

function asBool(v: any): boolean {
  if (v === true) return true;
  if (v === false) return false;
  if (v === 1 || v === "1") return true;
  if (v === 0 || v === "0") return false;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (["true", "t", "yes", "y"].includes(s)) return true;
    if (["false", "f", "no", "n"].includes(s)) return false;
  }
  return Boolean(v);
}

function asNumber(v: any): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

interface ShiftSchedule {
  sun_start: string | null; sun_end: string | null;
  mon_start: string | null; mon_end: string | null;
  tue_start: string | null; tue_end: string | null;
  wed_start: string | null; wed_end: string | null;
  thu_start: string | null; thu_end: string | null;
  fri_start: string | null; fri_end: string | null;
  sat_start: string | null; sat_end: string | null;
}

function emptyWeek(): ShiftSchedule {
  return {
    sun_start: null, sun_end: null,
    mon_start: null, mon_end: null,
    tue_start: null, tue_end: null,
    wed_start: null, wed_end: null,
    thu_start: null, thu_end: null,
    fri_start: null, fri_end: null,
    sat_start: null, sat_end: null,
  };
}

// Parse CSV file into rows (handles quoted values with commas)
function parseCSV(content: string): Record<string, string>[] {
  const lines = content
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];
  
  function parseCSVLine(line: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    
    result.push(current.trim());
    return result;
  }
  
  const headers = parseCSVLine(lines[0]);
  if (headers.length > 0) {
    headers[0] = headers[0].replace(/^\uFEFF/, "");
  }
  const rows: Record<string, string>[] = [];
  
  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = values[j] || '';
    }
    rows.push(row);
  }
  
  return rows;
}

// Strip surrounding quotes from a value
function stripQuotes(val: string): string {
  let v = val.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  return v.trim();
}

type UsersCsvRow = {
  postcode?: string;
  latitude?: number;
  longitude?: number;
  shiftId?: number;
};

function getHeaderCI(row: Record<string, string>, header: string): string {
  const lower = header.toLowerCase();
  for (const [k, v] of Object.entries(row)) {
    if (k.toLowerCase() === lower) return v;
  }
  return "";
}

function getHeaderAny(row: Record<string, string>, headers: string[]): string {
  for (const h of headers) {
    const v = getHeaderCI(row, h);
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
  }
  return "";
}

function findCsvPath(candidates: string[]): string | null {
  for (const candidate of candidates) {
    const full = path.join(process.cwd(), candidate);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

function toNumberOrNull(v: string): number | null {
  const n = Number(String(v || "").trim());
  return Number.isFinite(n) ? n : null;
}

// Load user enrichment from CSV file (fallback when API doesn't return them)
function loadUsersFromCSV(): Map<number, UsersCsvRow> {
  const csvPath =
    findCsvPath([
      ".data/Users.csv",
      ".data/users.csv",
      ".data/USERS.csv",
      "data/Users.csv",
      "data/users.csv",
      "attached_assets/Users.csv",
      "attached_assets/users.csv",
      "Users.csv",
      "users.csv",
    ]);

  if (!csvPath) {
    console.log(`[Engineers] Users CSV file not found (tried .data/Users.csv etc)`);
    return new Map();
  }
  
  const content = fs.readFileSync(csvPath, 'utf-8');
  const rows = parseCSV(content);
  console.log(`[Engineers] Loaded ${rows.length} user rows from CSV for enrichment`);
  
  const out = new Map<number, UsersCsvRow>();
  
  for (const row of rows) {
    const userIdRaw = getHeaderAny(row, [
      "ID",
      "UserID",
      "User Id",
      "User_ID",
      "User",
      "EngineerID",
      "Engineer Id",
      "Engineer_ID",
    ]);
    const userId = parseInt(userIdRaw || '0', 10);
    if (!userId) continue;

    const postcode = stripQuotes(
      getHeaderAny(row, [
        "Postcode",
        "Post Code",
        "Post_Code",
        "postcode",
        "post_code",
        "ZIP",
        "Zip",
        "ZipCode",
        "PostalCode",
        "Postal Code",
        "Home Postcode",
        "Home Post Code",
        "Home_Postcode",
        "HomePostcode",
        "HomePostalCode",
        "Home Postal Code",
      ]) || "",
    );
    const lat = toNumberOrNull(
      stripQuotes(
        getHeaderAny(row, [
          "Latitude",
          "Lat",
          "latitude",
          "LAT",
          "Home Latitude",
          "HomeLatitude",
          "Home_Latitude",
          "Home Lat",
          "HomeLat",
        ]) || "",
      ),
    );
    const lng = toNumberOrNull(
      stripQuotes(
        getHeaderAny(row, [
          "Longitude",
          "Lng",
          "Long",
          "longitude",
          "LONG",
          "Longtitude",
          "Home Longitude",
          "HomeLongitude",
          "Home_Longitude",
          "Home Long",
          "HomeLng",
          "Home Longtitude",
        ]) || "",
      ),
    );

    const shiftId =
      toNumberOrNull(
        stripQuotes(
          getHeaderAny(row, [
            "SettingsEngineerShiftId",
            "SettingsEngineerShiftID",
            "Settings_Engineer_Shift_Id",
            "Settings_Engineer_Shift_ID",
            "Settings_Engineer_ShiftID",
            "EngineerShiftId",
            "EngineerShiftID",
            "Engineer Shift Id",
            "Engineer Shift ID",
            "ShiftID",
            "Shift ID",
            "Shift Id",
            "ShiftId",
            "Shift_Id",
            "Shift_ID",
            "Settings_EngineerShiftID",
            "Settings_EngineerShiftId",
          ]) || "",
        ),
      ) ?? null;

    out.set(userId, {
      postcode: postcode || undefined,
      latitude: lat ?? undefined,
      longitude: lng ?? undefined,
      shiftId: shiftId ?? undefined,
    });
  }
  
  console.log(`[Engineers] Built Users.csv enrichment map with ${out.size} entries`);
  return out;
}

// Load shift schedules from CSV file
// Filters: Shift_Type='Normal', Deleted=0, Audit_DeletedRecordID must be empty
function loadShiftSchedulesFromCSV(): Map<number, ShiftSchedule> {
  const csvPath =
    findCsvPath([
      ".data/Settings_ShiftSchedules.csv",
      ".data/Settings_Shift_Schedules.csv",
      ".data/SettingsShiftSchedules.csv",
      ".data/settings_shiftschedules.csv",
      "data/Settings_ShiftSchedules.csv",
      "data/Settings_Shift_Schedules.csv",
      "data/SettingsShiftSchedules.csv",
      "attached_assets/Settings_ShiftSchedules.csv",
      "attached_assets/Settings_Shift_Schedules.csv",
      "attached_assets/SettingsShiftSchedules.csv",
      "ShiftSchedules.csv",
      "shift_schedules.csv",
      "Settings_ShiftSchedules.csv",
      "Settings_Shift_Schedules.csv",
    ]);

  if (!csvPath) {
    console.log(`[Engineers] CSV file not found for shift schedules`);
    return new Map();
  }
  
  const content = fs.readFileSync(csvPath, 'utf-8');
  const rows = parseCSV(content);
  console.log(`[Engineers] Loaded ${rows.length} shift schedule rows from CSV`);
  
  // Group by Shift_Id, filtering by Normal type and non-deleted records
  const rawSchedulesByShift = new Map<number, { day: number; start: string | null; end: string | null }[]>();
  
  for (const row of rows) {
    // Only use 'Normal' for core working hours (not Overtime)
    const shiftType = stripQuotes(
      getHeaderAny(row, ["Shift_Type", "ShiftType", "Shift Type", "Type", "shift_type", "shiftType"]) || "",
    );
    if (shiftType.toLowerCase() !== 'normal') {
      continue;
    }
    
    // Skip deleted records
    const deleted = stripQuotes(
      getHeaderAny(row, ["Deleted", "IsDeleted", "deleted"]) || "0",
    );
    if (deleted === '1') {
      continue;
    }
    
    // Skip records where Audit_DeletedRecordID is populated (soft-deleted)
    const deletedRecordId = stripQuotes(
      getHeaderAny(row, ["Audit_DeletedRecordID", "AuditDeletedRecordID", "DeletedRecordId", "deletedRecordId"]) || "",
    );
    if (deletedRecordId.trim() !== '') {
      continue;
    }
    
    const shiftId = parseInt(stripQuotes(getHeaderAny(row, ["Shift_Id", "ShiftID", "ShiftId", "Shift_ID"]) || "0"), 10);
    const dayRaw = stripQuotes(
      getHeaderAny(row, ["Shift_day", "ShiftDay", "Shift Day", "DayOfWeek", "Day Of Week", "Day"]) || "0",
    );
    let dayOfWeek = parseInt(dayRaw || "0", 10);
    if (isNaN(dayOfWeek)) {
      const key = String(dayRaw || "").trim().toLowerCase().slice(0, 3);
      const map: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
      if (key in map) dayOfWeek = map[key];
    }
    const startTime = stripQuotes(
      getHeaderAny(row, ["Shift_StartTime", "Shift Start Time", "StartTime", "Start Time", "ShiftStartTime", "Start_Time"]) || "",
    ) || null;
    const endTime = stripQuotes(
      getHeaderAny(row, ["Shift_EndTime", "Shift End Time", "EndTime", "End Time", "ShiftEndTime", "End_Time"]) || "",
    ) || null;
    
    if (!shiftId || isNaN(dayOfWeek)) continue;
    const normalizedDay =
      dayOfWeek >= 1 && dayOfWeek <= 7 ? dayOfWeek % 7 : dayOfWeek;
    
    if (!rawSchedulesByShift.has(shiftId)) {
      rawSchedulesByShift.set(shiftId, []);
    }
    rawSchedulesByShift.get(shiftId)!.push({
      day: normalizedDay,
      start: startTime,
      end: endTime,
    });
  }
  
  // Convert to ShiftSchedule format
  const schedulesByShift = new Map<number, ShiftSchedule>();
  
  type DayEntry = { day: number; start: string | null; end: string | null };
  const entries = Array.from(rawSchedulesByShift.entries());
  
  for (const [shiftId, daySchedules] of entries) {
    // Day mapping: 0=Sunday, 1=Monday, 2=Tuesday, etc.
    const dayMapping: Record<string, number[]> = {
      sun: [0], mon: [1], tue: [2], wed: [3], thu: [4], fri: [5], sat: [6]
    };
    
    const schedule: ShiftSchedule = emptyWeek();
    
    for (const [dayKey, dayNums] of Object.entries(dayMapping)) {
      const dayEntries = daySchedules.filter((d: DayEntry) => dayNums.includes(d.day));
      if (dayEntries.length === 0) continue;
      
      const starts = dayEntries.map((d: DayEntry) => d.start).filter(Boolean) as string[];
      const ends = dayEntries.map((d: DayEntry) => d.end).filter(Boolean) as string[];
      
      if (starts.length > 0) {
        (schedule as any)[`${dayKey}_start`] = starts.sort()[0];
      }
      if (ends.length > 0) {
        (schedule as any)[`${dayKey}_end`] = ends.sort().reverse()[0];
      }
    }
    
    schedulesByShift.set(shiftId, schedule);
  }
  
  console.log(`[Engineers] Built shift schedule map with ${schedulesByShift.size} shifts from CSV`);
  
  return schedulesByShift;
}

// Load user skills from CSV files (MappingSkills + Settings_Skills)
// Per specification: TableType=1 means Users, join Users.ID → MappingSkills.TablePKID
function loadUserSkillsFromCSV(): Map<number, string[]> {
  const mappingPath =
    findCsvPath([
      ".data/MappingSkills.csv",
      ".data/mappingskills.csv",
      "data/MappingSkills.csv",
      "data/mappingskills.csv",
      "attached_assets/MappingSkills.csv",
      "attached_assets/mappingskills.csv",
      "MappingSkills.csv",
      "mappingskills.csv",
    ]);
  const skillsPath =
    findCsvPath([
      ".data/Settings_Skills.csv",
      ".data/SettingsSkills.csv",
      "data/Settings_Skills.csv",
      "data/SettingsSkills.csv",
      "attached_assets/Settings_Skills.csv",
      "attached_assets/SettingsSkills.csv",
      "Settings_Skills.csv",
      "SettingsSkills.csv",
    ]);
  
  if (!mappingPath) {
    console.log(`[Engineers] MappingSkills CSV not found (tried .data/, data/, attached_assets/)`);
    return new Map();
  }
  
  if (!skillsPath) {
    console.log(`[Engineers] Settings_Skills CSV not found (tried .data/, data/, attached_assets/)`);
    return new Map();
  }
  
  // Load skill definitions (ID → Description)
  const skillsContent = fs.readFileSync(skillsPath, 'utf-8');
  const skillRows = parseCSV(skillsContent);
  const skillNames = new Map<number, string>();
  
  for (const row of skillRows) {
    const skillId = parseInt(row['ID'] || '0', 10);
    const description = stripQuotes(row['Description'] || '');
    const deleted = row['Deleted'] || '0';
    
    // Skip deleted skills
    if (deleted === '1') continue;
    
    if (skillId && description) {
      skillNames.set(skillId, description);
    }
  }
  
  console.log(`[Engineers] Loaded ${skillNames.size} skill definitions from CSV`);
  
  // Load user-skill mappings (TableType=1 means Users)
  const mappingContent = fs.readFileSync(mappingPath, 'utf-8');
  const mappingRows = parseCSV(mappingContent);
  const userSkills = new Map<number, string[]>();
  
  for (const row of mappingRows) {
    const tableType = parseInt(row['TableType'] || '0', 10);
    
    // Only TableType=1 (Users)
    if (tableType !== 1) continue;
    
    const userId = parseInt(row['TablePKID'] || '0', 10);
    const skillId = parseInt(row['SkillID'] || '0', 10);
    
    if (!userId || !skillId) continue;
    
    const skillName = skillNames.get(skillId);
    if (!skillName) continue;
    
    if (!userSkills.has(userId)) {
      userSkills.set(userId, []);
    }
    
    const skills = userSkills.get(userId)!;
    if (!skills.includes(skillName)) {
      skills.push(skillName);
    }
  }
  
  console.log(`[Engineers] Built user skills map with ${userSkills.size} users having skills`);
  
  return userSkills;
}

function extractSkillsFromAPI(user: any): string[] {
  const skills: string[] = [];
  
  const skillsData = getAny(user, [
    'skills', 'Skills', 'engineer_skills', 'EngineerSkills',
    'user_skills', 'UserSkills', 'skillset', 'Skillset'
  ]);
  
  if (Array.isArray(skillsData)) {
    for (const skill of skillsData) {
      if (typeof skill === 'string' && skill.trim()) {
        skills.push(skill.trim());
      } else if (skill && typeof skill === 'object') {
        const name = getAny(skill, ['name', 'Name', 'description', 'Description', 'skill', 'Skill']);
        if (name && typeof name === 'string' && name.trim()) {
          skills.push(name.trim());
        }
      }
    }
  } else if (typeof skillsData === 'string' && skillsData.trim()) {
    skills.push(...skillsData.split(',').map(s => s.trim()).filter(Boolean));
  }
  
  return Array.from(new Set(skills));
}

export async function buildEngineersPreview(
  settings: AppSettings,
  commusoft: CommusoftClient,
  previewLimit?: number,
): Promise<EngineersPreview> {
  const endpoints = settings.commusoft.endpoints;
  const warnings: string[] = [];

  // ========== GOOGLE DRIVE CSV SYNC ==========
  const drive = settings.googleDrive;
  if (drive?.enabled && drive?.folderId) {
    console.log(`[Engineers] Google Drive sync enabled — fetching CSVs from folder: ${drive.folderId}`);
    try {
      const result = await syncCsvFilesFromDrive(drive.folderId);
      if (result.synced.length > 0) {
        console.log(`[Engineers] Drive sync: downloaded ${result.synced.join(", ")}`);
      }
      if (result.missing.length > 0) {
        const msg = `Drive sync: files not found in folder: ${result.missing.join(", ")} — using local copies if available`;
        console.warn(`[Engineers] ${msg}`);
        warnings.push(`DRIVE_MISSING: ${result.missing.join(", ")}`);
      }
      if (result.errors.length > 0) {
        const msg = `Drive sync errors: ${result.errors.join("; ")}`;
        console.error(`[Engineers] ${msg}`);
        warnings.push(`DRIVE_ERROR: ${msg.slice(0, 200)}`);
      }
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.error(`[Engineers] Drive sync failed: ${msg}`);
      warnings.push(`DRIVE_SYNC_FAILED: ${msg.slice(0, 200)}`);
    }
  } else {
    console.log(`[Engineers] Google Drive sync disabled — using local .data/ CSV files`);
  }

  console.log(`[Engineers] API-ONLY MODE - Fetching users from: ${endpoints.users}`);
  const users = await commusoft.listAll(endpoints.users);
  console.log(`[Engineers] Fetched ${users.length} users from API`);
  
  if (users.length > 0) {
    console.log(`[Engineers] Sample user keys:`, Object.keys(users[0]).slice(0, 30));
    console.log(`[Engineers] Full sample user:`, JSON.stringify(users[0], null, 2).slice(0, 2000));
  }

  // ========== API GAP: Shift Schedules ==========
  // Commusoft API does not expose shift schedule times (Mon-Sun start/end)
  // Solution: Manual mapping table (priority) + CSV fallback
  console.log(`[Engineers] API GAP: Shift schedule times not available via API`);
  warnings.push('API_GAP: Shift schedule times (Mon-Sun) - not exposed via API');
  
  // Load manual mapping (priority source)
  const manualSchedules = buildManualShiftScheduleMap();
  console.log(`[Engineers] Manual shift schedule mappings: ${manualSchedules.size} entries`);
  
  // Load CSV fallback
  const csvSchedules = loadShiftSchedulesFromCSV();
  console.log(`[Engineers] CSV shift schedule entries: ${csvSchedules.size} shifts`);
  
  // Merge: Manual mapping overrides CSV
  const schedulesByShift = new Map<number, ShiftSchedule>();
  for (const [shiftId, schedule] of csvSchedules) {
    schedulesByShift.set(shiftId, schedule);
  }
  for (const [shiftId, schedule] of manualSchedules) {
    schedulesByShift.set(shiftId, schedule); // Override CSV
  }
  console.log(`[Engineers] Combined shift schedule map: ${schedulesByShift.size} shifts`);
  
  // ========== API GAP: Engineer Lat/Long ==========
  // Commusoft API does not expose geocoded coordinates
  // Workaround: Geocode postcodes via external service (e.g., postcodes.io)
  console.log(`[Engineers] API GAP: Engineer lat/long not available via API - use postcode geocoding`);
  warnings.push('API_GAP: Engineer lat/long - not exposed via API, use postcode geocoding');
  
  // Postcodes: API-only (no CSV fallback unless explicitly enabled)
  const usersFromCSV = loadUsersFromCSV();
  
  // ========== SKILLS FROM API ==========
  // Build engineer→skills map from /skills and /skills/{id}/users endpoints
  console.log(`[Engineers] Fetching skills from API...`);
  const engineerSkillsMap = new Map<number, string[]>();
  const skillIdToName = new Map<number, string>();
  
  try {
    const skills = await commusoft.listAll('skills');
    console.log(`[Engineers] Loaded ${skills.length} skills from API`);
    
    for (const skill of skills) {
      const id = asNumber(getAny(skill, ['id', 'ID', 'skillId', 'SkillId']));
      const name = String(getAny(skill, ['description', 'Description', 'name', 'Name']) || '').trim();
      const deleted = getAny(skill, ['deleted', 'Deleted']) === 1 || getAny(skill, ['deleted', 'Deleted']) === '1';
      
      if (id && name && !deleted) {
        skillIdToName.set(id, name);
      }
    }
    
    // Fetch users for each skill
    for (const [skillId, skillName] of Array.from(skillIdToName.entries())) {
      try {
        const skillUsers = await commusoft.listAll(`skills/${skillId}/users`);
        for (const su of skillUsers) {
          const userId = asNumber(getAny(su, ['id', 'ID', 'userId', 'UserId']));
          if (userId) {
            if (!engineerSkillsMap.has(userId)) {
              engineerSkillsMap.set(userId, []);
            }
            const userSkills = engineerSkillsMap.get(userId)!;
            if (!userSkills.includes(skillName)) {
              userSkills.push(skillName);
            }
          }
        }
      } catch {
        // Some skills may not have users
      }
    }
    console.log(`[Engineers] Built skills map: ${engineerSkillsMap.size} engineers have skills (from ${skillIdToName.size} skills)`);
  } catch (e: any) {
    console.warn(`[Engineers] Skills API failed, falling back to CSV: ${e?.message}`);
    warnings.push(`SKILLS_API_ERROR: ${e?.message?.slice(0, 100)}`);
  }
  
  // CSV fallback for skills if API didn't return any
  const userSkillsFromCSV = engineerSkillsMap.size === 0 ? loadUserSkillsFromCSV() : new Map<number, string[]>();

  const engineers = users.filter((u) => {
    const appear = asBool(getAny(u, ["AppearOnDiary", "Appear_On_Diary", "appearOnDiary", "appearondiary"]));
    const suspended = asBool(getAny(u, ["Suspended", "suspended"]));
    const deleted = asBool(getAny(u, ["Deleted", "deleted"]));
    return appear && !suspended && !deleted;
  });

  console.log(`[Engineers] Filtered to ${engineers.length} engineers (appear on diary)`);

  const extractedAt = new Date().toISOString();
  let addressCount = 0;
  let postcodeCount = 0;
  let shiftCount = 0;
  let shiftScheduleCount = 0;
  let skillsCount = 0;

  const rows: EngineerRow[] = engineers.map((u) => {
    const engineer_id = asNumber(getAny(u, ["ID", "Id", "id", "UserID", "UserId"])) ?? -1;
    const first_name = String(getAny(u, ["Name", "FirstName", "First_Name", "name", "firstname"]) ?? "").trim();
    const surname = String(getAny(u, ["Surname", "LastName", "Last_Name", "surname", "lastname"]) ?? "").trim();

    const address_line1 = String(getAny(u, [
      "addressline1", "AddressLine1", "address_line1", "Address1",
      "Address.AddressLine1", "HomeAddress.AddressLine1",
      "address", "Address"
    ]) ?? "").trim() || null;
    
    const town = String(getAny(u, ["town", "Town", "City", "city"]) ?? "").trim() || null;
    const county = String(getAny(u, ["county", "County", "State", "state"]) ?? "").trim() || null;
    
    // Try API first, fallback to CSV if not available
    let postcode = String(getAny(u, [
      "postcode", "Postcode", "PostCode", "post_code",
      "Address.Postcode", "HomeAddress.Postcode",
      "zip", "Zip", "ZipCode"
    ]) ?? "").trim() || null;
    
    // Fallback to CSV postcode if API didn't return one
    if (!postcode && engineer_id > 0) {
      const csvPostcode = usersFromCSV.get(engineer_id)?.postcode;
      if (csvPostcode) postcode = csvPostcode;
    }

    const apiLat = asNumber(
      getAny(u, ["latitude", "Latitude", "lat", "Lat", "homeLat", "HomeLat", "Address.Latitude", "HomeAddress.Latitude"]),
    );
    const apiLng = asNumber(
      getAny(u, ["longitude", "Longitude", "lng", "Lng", "long", "Long", "homeLng", "HomeLng", "Address.Longitude", "HomeAddress.Longitude"]),
    );

    const csvLat = engineer_id > 0 ? usersFromCSV.get(engineer_id)?.latitude : undefined;
    const csvLng = engineer_id > 0 ? usersFromCSV.get(engineer_id)?.longitude : undefined;

    const mobile = String(getAny(u, ["mobile", "Mobile", "MobilePhone", "mobilephone"]) ?? "").trim() || null;
    const telephone = String(getAny(u, ["telephone", "Telephone", "Phone", "phone"]) ?? "").trim() || null;
    const user_type = String(getAny(u, ["usertype", "UserType", "user_type", "Type", "type"]) ?? "").trim() || null;

    if (address_line1) addressCount++;
    if (postcode) postcodeCount++;

    const shiftObj = getAny(u, ["settingsengineershiftid", "SettingsEngineerShiftId", "shift", "Shift", "engineerShift", "EngineerShift"]);
    let shift_id: number | null = null;
    let shift_name: string | null = null;
    let shiftSchedule: ShiftSchedule = emptyWeek();
    
    if (shiftObj && (typeof shiftObj === 'number' || typeof shiftObj === 'string')) {
      shift_id = asNumber(shiftObj);
      if (shift_id) {
        shiftCount++;
        const fetchedSchedule = schedulesByShift.get(shift_id);
        if (fetchedSchedule) {
          shiftSchedule = fetchedSchedule;
          shiftScheduleCount++;
        }
      }
    } else if (shiftObj && typeof shiftObj === 'object') {
      shift_id = asNumber(getAny(shiftObj, ["id", "ID", "Id"]));
      shift_name = String(getAny(shiftObj, [
        "engineer_shift_name", "EngineerShiftName", "ShiftName", 
        "name", "Name", "description", "Description"
      ]) ?? "").trim() || null;
      
      if (shift_id) {
        shiftCount++;
        // Look up shift schedule from Settings_ShiftSchedules API data
        const fetchedSchedule = schedulesByShift.get(shift_id);
        if (fetchedSchedule) {
          shiftSchedule = fetchedSchedule;
          shiftScheduleCount++;
        }
      }
    }
    // If API didn't include shift object, fall back to Users.csv shift id
    if (!shift_id && engineer_id > 0) {
      const csvShiftId = usersFromCSV.get(engineer_id)?.shiftId;
      if (csvShiftId) {
        shift_id = csvShiftId;
        shiftCount++;
        const fetchedSchedule = schedulesByShift.get(shift_id);
        if (fetchedSchedule) {
          shiftSchedule = fetchedSchedule;
          shiftScheduleCount++;
        }
      }
    }

    // Get skills from API first (preferred), then CSV as fallback
    const apiSkills = engineer_id > 0 ? (engineerSkillsMap.get(engineer_id) || []) : [];
    const csvSkills = engineer_id > 0 ? (userSkillsFromCSV.get(engineer_id) || []) : [];
    const extractedApiSkills = extractSkillsFromAPI(u);
    // Merge: API skills take priority, then CSV fallback
    const userSkills = Array.from(new Set([...apiSkills, ...csvSkills, ...extractedApiSkills]));
    if (userSkills.length > 0) skillsCount++;

    return {
      engineer_id,
      first_name,
      surname,
      address_line1,
      postcode,
      latitude: (csvLat ?? apiLat ?? null) as number | null,
      longitude: (csvLng ?? apiLng ?? null) as number | null,
      town,
      county,
      mobile,
      telephone,
      user_type,
      skills: userSkills.join(", "),
      skills_array: userSkills,
      shift_name,
      shift_id,
      ...shiftSchedule,
      extracted_at: extractedAt,
      debug: {
        rawUser: u,
        hasShift: !!shift_id,
        hasAddress: !!address_line1,
        hasPostcode: !!postcode,
        skillCount: userSkills.length,
        shiftScheduleFound: Object.values(shiftSchedule).some(v => v !== null),
      },
    };
  }).filter((r) => r.engineer_id !== -1);
  
  // Optional geocoding step (enabled by default; set ENABLE_GEOCODING=false to disable)
  if (ENABLE_GEOCODING) {
    console.log(`[Engineers] Geocoding enabled - converting postcodes to lat/long...`);
    let geocodedCount = 0;
    for (const row of rows) {
      // Respect CSV-provided coordinates when present
      if (row.postcode && (!Number.isFinite(row.latitude as any) || !Number.isFinite(row.longitude as any))) {
        const coords = await geocodePostcode(row.postcode);
        if (coords) {
          row.latitude = coords.lat;
          row.longitude = coords.lng;
          geocodedCount++;
        }
      }
    }
    console.log(`[Engineers] Geocoded ${geocodedCount} of ${rows.length} engineers`);
  } else {
    console.log(`[Engineers] Geocoding disabled - set ENABLE_GEOCODING=true to enable`);
  }
  
  // Include all active engineers in users_shifts.
  // If an engineer has no skills assigned in Commusoft, `skills` will be an empty string (scheduler treats empty job_skills as “any engineer”).
  const limited = typeof previewLimit === "number" ? rows.slice(0, previewLimit) : rows.slice(0, settings.previewLimit);

  console.log(`[Engineers] RESULTS - Built ${rows.length} engineers:`);
  console.log(`  - ${addressCount} with addresses`);
  console.log(`  - ${postcodeCount} with postcodes`);
  console.log(`  - ${shiftCount} with shift IDs`);
  console.log(`  - ${shiftScheduleCount} with shift schedule times`);
  console.log(`  - ${skillsCount} with skills`);

  return {
    rows: limited,
    stats: {
      usersFetched: users.length,
      engineersIncluded: rows.length,
      skillsLinked: skillsCount,
      shiftsLinked: shiftCount,
      addressesFound: addressCount,
      postcodesResolved: postcodeCount,
      shiftSchedulesFound: shiftScheduleCount,
      warnings: warnings.length > 0 ? warnings : undefined,
    },
  };
}
