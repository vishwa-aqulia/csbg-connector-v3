import { dbService } from "./db";
import { COMMUSOFT_SCHEMA } from "./schemaConfig";

// Types for our internal processing
interface ProcessedEngineer {
  engineer_id: number;
  first_name: string;
  surname: string;
  address_line1: string | null;
  postcode: string | null;
  skills: string;
  sun_start: string | null; sun_end: string | null;
  mon_start: string | null; mon_end: string | null;
  tue_start: string | null; tue_end: string | null;
  wed_start: string | null; wed_end: string | null;
  thu_start: string | null; thu_end: string | null;
  fri_start: string | null; fri_end: string | null;
  sat_start: string | null; sat_end: string | null;
  extracted_at: string;
}

// Helper to normalize column names (lowercase, remove whitespace)
const norm = (str: string) => str.toLowerCase().replace(/[^a-z0-9]/g, "");

// Helper to find a value in a row by possible column names
const getVal = (row: any, ...possibleNames: string[]) => {
  if (!row) return null;
  const keys = Object.keys(row);
  for (const name of possibleNames) {
    // Exact match first
    if (row[name] !== undefined) return row[name];
    // Case-insensitive match
    const foundKey = keys.find(k => norm(k) === norm(name));
    if (foundKey && row[foundKey] !== undefined) return row[foundKey];
  }
  return null;
};

export async function generateEngineersReport(): Promise<{ rows: ProcessedEngineer[]; stats: any; diagnostics: any }> {
  // 1. Fetch all data from IndexedDB
  const tables = await dbService.getTables();
  const tableMap = new Map<string, any[]>();
  
  // Create a map for easy lookup by normalized name
  tables.forEach(t => {
    tableMap.set(norm(t.name), t.data);
    // Also map aliases
    Object.values(COMMUSOFT_SCHEMA.tables).forEach(def => {
      if (norm(def.name) === norm(t.name)) {
        def.aliases.forEach(alias => tableMap.set(norm(alias), t.data));
      }
    });
  });

  // Helper to get table data safely
  const getTable = (name: string) => tableMap.get(norm(name)) || [];

  const users = getTable("Users");
  const engineerShifts = getTable("EngineerShifts");
  const shifts = getTable("Shifts");
  const shiftSchedules = getTable("ShiftSchedules");
  const mappingSkills = getTable("MappingSkills");
  const skills = getTable("Skills");

  // Collect diagnostics for debugging
  const diagnostics = {
    users: { count: users.length, headers: users.length ? Object.keys(users[0]) : [], sample: users.slice(0, 1) },
    engineerShifts: { count: engineerShifts.length, headers: engineerShifts.length ? Object.keys(engineerShifts[0]) : [], sample: engineerShifts.slice(0, 1) },
    shifts: { count: shifts.length, headers: shifts.length ? Object.keys(shifts[0]) : [], sample: shifts.slice(0, 1) },
    shiftSchedules: { count: shiftSchedules.length, headers: shiftSchedules.length ? Object.keys(shiftSchedules[0]) : [], sample: shiftSchedules.slice(0, 1) },
    mappingSkills: { count: mappingSkills.length, headers: mappingSkills.length ? Object.keys(mappingSkills[0]) : [], sample: mappingSkills.slice(0, 1) },
    skills: { count: skills.length, headers: skills.length ? Object.keys(skills[0]) : [], sample: skills.slice(0, 1) }
  };

  const stats = {
    usersFetched: users.length,
    engineersIncluded: 0,
    skillsLinked: 0,
    normalShiftPatternsFound: 0
  };

  if (users.length === 0) {
    console.warn("No users found in DB");
    return { rows: [], stats, diagnostics };
  }

  // 2. Process Users
  const processed: ProcessedEngineer[] = [];

  for (const user of users) {
    const userId = getVal(user, "ID", "id", "user_id", "UserID");
    if (!userId) continue;

    // Filter: Active employees only (Suspended != 1, Deleted != 1)
    const isSuspended = getVal(user, "Suspended", "suspended", "IsSuspended");
    const isDeleted = getVal(user, "Deleted", "deleted", "IsDeleted");
    if (isSuspended == 1 || isDeleted == 1 || isSuspended === "true" || isDeleted === "true") {
      continue;
    }
    
    // Filter: Must appear on diary (optional, based on requirement "Active employees who appear on the diary")
    // If "AppearOnDiary" column exists, check it.
    const appearOnDiary = getVal(user, "AppearOnDiary", "appear_on_diary", "AppearOnDiary?");
    if (appearOnDiary !== null && (appearOnDiary == 0 || appearOnDiary === "false")) {
       continue;
    }

    stats.engineersIncluded++;

    // 3. Link Skills
    // MappingSkills: TablePKID == UserID (and TableType might distinguish, usually 1 for users?)
    const userSkillsLinks = mappingSkills.filter(ms => {
      const pkid = getVal(ms, "TablePKID", "table_pk_id", "user_id", "UserID", "id"); // Sometimes it's just user_id or id in mapping table
      return String(pkid) === String(userId);
    });

    const skillNames = userSkillsLinks.map(link => {
      const skillId = getVal(link, "SkillID", "skill_id", "SkillId");
      const skillRow = skills.find(s => String(getVal(s, "ID", "id")) === String(skillId));
      return skillRow ? getVal(skillRow, "Description", "description", "name", "Name") : null;
    }).filter(Boolean);

    if (skillNames.length > 0) stats.skillsLinked++;

    // 4. Link Shifts
    // Strategy: User -> EngineerShifts -> (Shifts) -> ShiftSchedules
    
    let shiftPattern: any[] = [];
    
    // Find link in EngineerShifts
    const engShiftLink = engineerShifts.find(es => {
        const u = getVal(es, "UserId", "user_id", "UserID", "EngineerId", "engineer_id");
        return String(u) === String(userId);
    });
    
    if (engShiftLink) {
      const shiftId = getVal(engShiftLink, "ShiftID", "shift_id", "ShiftId");
      const shiftName = getVal(engShiftLink, "Shift_Name", "shift_name", "ShiftName", "Name", "name"); // Sometimes redundant

      // Try resolving schedule
      // Strategy 1: Direct ID Match in ShiftSchedules
      let schedules = shiftSchedules.filter(ss => String(getVal(ss, "ShiftID", "shift_id", "ShiftId")) === String(shiftId));
      
      // Strategy 2: ID via Lookup (EngineerShifts.ShiftID -> Shifts.ID -> Shifts.Name -> ShiftSchedules.Shift_Name)
      if (schedules.length === 0 && shiftId) {
        const shiftDef = shifts.find(s => String(getVal(s, "ID", "id")) === String(shiftId));
        if (shiftDef) {
          const defName = getVal(shiftDef, "Name", "name", "Description", "description");
          if (defName) {
            schedules = shiftSchedules.filter(ss => getVal(ss, "Shift_Name", "shift_name", "ShiftName", "Name", "name") === defName);
          }
        }
      }

      // Strategy 3: Direct Name Match
      if (schedules.length === 0 && shiftName) {
         schedules = shiftSchedules.filter(ss => getVal(ss, "Shift_Name", "shift_name", "ShiftName", "Name", "name") === shiftName);
      }

      if (schedules.length > 0) {
        shiftPattern = schedules;
        stats.normalShiftPatternsFound++;
      }
    }

    // 5. Parse Days (Sun-Sat)
    // Shift_day: 0=Sun, 1=Mon... or "Sunday", "Monday"...
    // Overtime filtering: Ignore rows where Type/IsOvertime indicates overtime.
    
    const daysMap: Record<number, { start: string; end: string }> = {};
    
    shiftPattern.forEach(schedule => {
      // Overtime check
      if (isOvertime(schedule)) return;

      const dayRaw = getVal(schedule, "Shift_day", "day_no", "day", "Day", "DayOfWeek");
      const dayIdx = parseDay(dayRaw);
      
      if (dayIdx !== -1) {
        const start = formatTime(getVal(schedule, "Shift_StartTime", "time_start", "start_time", "StartTime", "Start"));
        const end = formatTime(getVal(schedule, "Shift_EndTime", "time_end", "end_time", "EndTime", "End"));
        if (start && end) {
          daysMap[dayIdx] = { start, end };
        }
      }
    });

    processed.push({
      engineer_id: Number(userId),
      first_name: getVal(user, "FirstName", "first_name", "firstname", "Forename", "forename", "Name", "name", "fname") || "",
      surname: getVal(user, "Surname", "last_name", "surname", "lastname", "LastName", "sname") || "",
      address_line1: getVal(user, "AddressLine1", "address_line_1", "addressline1", "Address1", "address1", "Street", "street", "addr1", "line1", "Address Line 1") || null,
      postcode: getVal(user, "Postcode", "postcode", "PostalCode", "zip", "pcode") || null,
      skills: skillNames.join(", "),
      sun_start: daysMap[0]?.start || null, sun_end: daysMap[0]?.end || null,
      mon_start: daysMap[1]?.start || null, mon_end: daysMap[1]?.end || null,
      tue_start: daysMap[2]?.start || null, tue_end: daysMap[2]?.end || null,
      wed_start: daysMap[3]?.start || null, wed_end: daysMap[3]?.end || null,
      thu_start: daysMap[4]?.start || null, thu_end: daysMap[4]?.end || null,
      fri_start: daysMap[5]?.start || null, fri_end: daysMap[5]?.end || null,
      sat_start: daysMap[6]?.start || null, sat_end: daysMap[6]?.end || null,
      extracted_at: new Date().toISOString()
    });
  }

  return { rows: processed, stats, diagnostics };
}

function isOvertime(row: any): boolean {
  // Check common indicators for overtime
  const type = getVal(row, "Type", "shift_type", "description");
  const isOt = getVal(row, "IsOvertime", "is_overtime");
  
  if (isOt == 1 || isOt === "true") return true;
  if (typeof type === "string" && type.toLowerCase().includes("overtime")) return true;
  
  return false;
}

function parseDay(day: any): number {
  if (typeof day === "number") return day;
  if (!day) return -1;
  const d = String(day).toLowerCase().trim();
  if (d === "sunday" || d === "sun") return 0;
  if (d === "monday" || d === "mon") return 1;
  if (d === "tuesday" || d === "tue") return 2;
  if (d === "wednesday" || d === "wed") return 3;
  if (d === "thursday" || d === "thu") return 4;
  if (d === "friday" || d === "fri") return 5;
  if (d === "saturday" || d === "sat") return 6;
  // Try parsing int
  const n = parseInt(d);
  if (!isNaN(n) && n >= 0 && n <= 6) return n;
  return -1;
}

function formatTime(val: any): string | null {
  if (!val) return null;
  // If it's a date string, extract time. If it's "08:00:00", simplify to "08:00"
  const s = String(val);
  if (s.includes("T")) {
    try {
      return new Date(s).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    } catch { return s; }
  }
  // Remove seconds if present "08:00:00" -> "08:00"
  if (s.match(/^\d{2}:\d{2}:\d{2}$/)) {
    return s.substring(0, 5);
  }
  return s;
}
