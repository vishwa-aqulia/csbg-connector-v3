import { db } from "../storage";
import { 
  commusoftUsers, 
  commusoftEngineerShifts, 
  commusoftShiftSchedules,
  commusoftSkills,
  commusoftMappingSkills 
} from "@shared/schema";
import type { AppSettings } from "../lib/settings";

export interface EngineerRow {
  engineer_id: number;
  first_name: string;
  surname: string;
  address_line1: string | null;
  postcode: string | null;
  skills: string;
  skills_array: string[];

  sun_start: string | null; sun_end: string | null;
  mon_start: string | null; mon_end: string | null;
  tue_start: string | null; tue_end: string | null;
  wed_start: string | null; wed_end: string | null;
  thu_start: string | null; thu_end: string | null;
  fri_start: string | null; fri_end: string | null;
  sat_start: string | null; sat_end: string | null;

  extracted_at: string;
}

export interface EngineersPreview {
  rows: EngineerRow[];
  stats: {
    usersFetched: number;
    engineersIncluded: number;
    skillsLinked: number;
    normalShiftPatternsFound: number;
    normalShiftPatternChosen?: any;
  };
  source: "database";
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function parseTimeToHHMMSS(v: any): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "string") {
    const s = v.trim();
    const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (m) {
      const hh = pad2(Number(m[1]));
      const mm = pad2(Number(m[2]));
      const ss = pad2(Number(m[3] || "0"));
      return `${hh}:${mm}:${ss}`;
    }
    const dt = new Date(s);
    if (!isNaN(dt.getTime())) {
      const hh = pad2(dt.getHours());
      const mm = pad2(dt.getMinutes());
      const ss = pad2(dt.getSeconds());
      return `${hh}:${mm}:${ss}`;
    }
    return null;
  }
  if (typeof v === "number") {
    const totalSeconds = Math.round(v * 24 * 60 * 60);
    const hh = pad2(Math.floor(totalSeconds / 3600) % 24);
    const mm = pad2(Math.floor((totalSeconds % 3600) / 60));
    const ss = pad2(totalSeconds % 60);
    return `${hh}:${mm}:${ss}`;
  }
  return null;
}

function emptyWeek() {
  return {
    sun_start: null, sun_end: null,
    mon_start: null, mon_end: null,
    tue_start: null, tue_end: null,
    wed_start: null, wed_end: null,
    thu_start: null, thu_end: null,
    fri_start: null, fri_end: null,
    sat_start: null, sat_end: null,
  } as const;
}

function setDay(week: any, dayIdx: number, start: string | null, end: string | null) {
  const keys = [
    ["sun_start", "sun_end"],
    ["mon_start", "mon_end"],
    ["tue_start", "tue_end"],
    ["wed_start", "wed_end"],
    ["thu_start", "thu_end"],
    ["fri_start", "fri_end"],
    ["sat_start", "sat_end"],
  ] as const;

  const [kS, kE] = keys[dayIdx] || [];
  if (!kS || !kE) return;
  if (start) {
    const existing = week[kS] as string | null;
    if (!existing || start < existing) week[kS] = start;
  }
  if (end) {
    const existing = week[kE] as string | null;
    if (!existing || end > existing) week[kE] = end;
  }
}

function weekSignature(week: any): string {
  const keys = [
    "sun_start","sun_end","mon_start","mon_end","tue_start","tue_end","wed_start","wed_end",
    "thu_start","thu_end","fri_start","fri_end","sat_start","sat_end",
  ];
  return keys.map((k) => week[k] || "").join("|");
}

export async function buildEngineersPreviewFromDb(
  settings: AppSettings,
  previewLimit?: number,
): Promise<EngineersPreview> {
  const [users, shifts, schedules, skillsDefs, mappings] = await Promise.all([
    db.select().from(commusoftUsers),
    db.select().from(commusoftEngineerShifts),
    db.select().from(commusoftShiftSchedules),
    db.select().from(commusoftSkills),
    db.select().from(commusoftMappingSkills),
  ]);

  const engineers = users.filter(u => u.appearOnDiary && !u.suspended && !u.deleted);
  const engineerIds = new Set(engineers.map(e => e.id));

  const skillIdToName = new Map<number, string>();
  for (const s of skillsDefs) {
    if (s.id && s.description) skillIdToName.set(s.id, s.description);
  }

  const skillsByUser = new Map<number, string[]>();
  for (const ms of mappings) {
    if (!ms.userId || !ms.skillId) continue;
    if (!engineerIds.has(ms.userId)) continue;
    const skillName = skillIdToName.get(ms.skillId);
    if (!skillName) continue;
    const arr = skillsByUser.get(ms.userId) || [];
    arr.push(skillName);
    skillsByUser.set(ms.userId, arr);
  }

  const normalRegex = new RegExp(settings.commusoft.normalShiftNameRegex || "normal", "i");

  const shiftIdToName = new Map<number, string>();
  for (const sh of shifts) {
    if (sh.id && sh.shiftName) shiftIdToName.set(sh.id, sh.shiftName);
  }

  const shiftWeekById = new Map<number, any>();
  for (const ss of schedules) {
    if (ss.shiftId === null || ss.day === null) continue;
    const start = parseTimeToHHMMSS(ss.startTime);
    const end = parseTimeToHHMMSS(ss.endTime);
    
    let week = shiftWeekById.get(ss.shiftId);
    if (!week) {
      week = { ...emptyWeek() };
      shiftWeekById.set(ss.shiftId, week);
    }
    setDay(week, ss.day, start, end);
  }

  const normalPatternCounts = new Map<string, { count: number; week: any; exampleShiftId: number }>();
  for (const [shiftId, week] of shiftWeekById.entries()) {
    const name = shiftIdToName.get(shiftId) || "";
    if (!normalRegex.test(name)) continue;
    const sig = weekSignature(week);
    if (!sig.trim()) continue;

    const existing = normalPatternCounts.get(sig);
    if (existing) existing.count += 1;
    else normalPatternCounts.set(sig, { count: 1, week, exampleShiftId: shiftId });
  }

  let chosenWeek: any | null = null;
  let chosenMeta: any | undefined = undefined;

  const sorted = [...normalPatternCounts.entries()].sort((a, b) => b[1].count - a[1].count);
  if (sorted.length > 0) {
    chosenWeek = sorted[0][1].week;
    chosenMeta = {
      patternCount: sorted[0][1].count,
      exampleShiftId: sorted[0][1].exampleShiftId,
      exampleShiftName: shiftIdToName.get(sorted[0][1].exampleShiftId) || null,
    };
  }

  const extractedAt = new Date().toISOString();

  const rows: EngineerRow[] = engineers.map((u) => {
    const skillsArr = Array.from(new Set((skillsByUser.get(u.id) || []).map((s) => s.trim()).filter(Boolean)));
    const skills = skillsArr.join(", ");
    const week = chosenWeek ? { ...chosenWeek } : { ...emptyWeek() };

    return {
      engineer_id: u.id,
      first_name: u.name || "",
      surname: u.surname || "",
      address_line1: u.addressLine1,
      postcode: u.postcode,
      skills,
      skills_array: skillsArr,
      ...week,
      extracted_at: extractedAt,
    };
  });

  const limited = typeof previewLimit === "number" ? rows.slice(0, previewLimit) : rows.slice(0, settings.previewLimit);

  let skillsLinked = 0;
  for (const r of rows) if (r.skills_array.length > 0) skillsLinked++;

  return {
    rows: limited,
    stats: {
      usersFetched: users.length,
      engineersIncluded: rows.length,
      skillsLinked,
      normalShiftPatternsFound: normalPatternCounts.size,
      normalShiftPatternChosen: chosenMeta,
    },
    source: "database",
  };
}
