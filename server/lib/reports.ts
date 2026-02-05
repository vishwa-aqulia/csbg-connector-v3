import { db } from '../storage';
import { 
  commusoftUsers, 
  commusoftEngineerShifts, 
  commusoftShiftSchedules, 
  commusoftSkills, 
  commusoftMappingSkills,
  commusoftDiaries,
  commusoftJobs,
  commusoftJobParts,
  commusoftProperties,
  commusoftContacts
} from '@shared/schema';
import { eq, and, gte, sql } from 'drizzle-orm';
import { createBigQueryClient, ensureDataset } from './bigqueryClient';
import type { AppSettings } from './settings';
import { BIGQUERY_DATASET_ID, BIGQUERY_PROJECT_ID, assertBigQueryOverridesAllowed } from './bigqueryConfig';

const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export interface EngineerScheduleRow {
  diaryId: number;
  fromDateTime: string;
  toDateTime: string;
  scheduledMinutes: number;
  engineerId: number;
  engineerName: string;
  engineerSurname: string;
  description: string;
  engineerNotes: string | null;
  eventType: number;
  tablePkId: number | null;
  quotedAmount: string | null;
  partsRequired: boolean;
  customerFirstName: string | null;
  customerSurname: string | null;
  customerAddressLine1: string | null;
  customerPostcode: string | null;
  engineerSkills: string;
  jobSkills: string;
  locked: boolean;
}

export interface UsersShiftsRow {
  userId: number;
  name: string;
  surname: string;
  addressLine1: string | null;
  postcode: string | null;
  mobile: string | null;
  telephone: string | null;
  userType: string | null;
  shiftName: string | null;
  mondayStart: string | null;
  mondayEnd: string | null;
  tuesdayStart: string | null;
  tuesdayEnd: string | null;
  wednesdayStart: string | null;
  wednesdayEnd: string | null;
  thursdayStart: string | null;
  thursdayEnd: string | null;
  fridayStart: string | null;
  fridayEnd: string | null;
  saturdayStart: string | null;
  saturdayEnd: string | null;
  sundayStart: string | null;
  sundayEnd: string | null;
  skills: string;
}

export async function generateEngineerScheduleReport(): Promise<EngineerScheduleRow[]> {
  // For testing: filter from 05/01/2026 onwards
  const testDate = '2026-01-05 00:00:00';
  
  const diaries = await db.select().from(commusoftDiaries)
    .where(and(
      eq(commusoftDiaries.deleted, false),
      gte(commusoftDiaries.fromDateTime, testDate)
    ));

  const users = await db.select().from(commusoftUsers)
    .where(and(
      eq(commusoftUsers.appearOnDiary, true),
      eq(commusoftUsers.suspended, false),
      eq(commusoftUsers.deleted, false)
    ));

  const skills = await db.select().from(commusoftSkills)
    .where(eq(commusoftSkills.deleted, false));

  const mappingSkills = await db.select().from(commusoftMappingSkills);

  const jobs = await db.select().from(commusoftJobs)
    .where(eq(commusoftJobs.deleted, false));

  const jobParts = await db.select().from(commusoftJobParts)
    .where(eq(commusoftJobParts.deleted, false));

  const properties = await db.select().from(commusoftProperties)
    .where(eq(commusoftProperties.deleted, false));

  const contacts = await db.select().from(commusoftContacts)
    .where(eq(commusoftContacts.deleted, false));

  const userMap = new Map(users.map(u => [u.id, u]));
  const skillMap = new Map(skills.map(s => [s.id, s.description]));
  const jobMap = new Map(jobs.map(j => [j.id, j]));
  const propertyMap = new Map(properties.map(p => [p.id, p]));
  const contactMap = new Map(contacts.map(c => [c.id, c]));
  
  // Build set of job IDs that have parts
  const jobsWithParts = new Set<number>();
  for (const part of jobParts) {
    if (part.jobId) {
      jobsWithParts.add(part.jobId);
    }
  }

  // Build engineer skills map (TableType 1 and 75)
  const engineerSkillsMap = new Map<number, string[]>();
  // Build job skills map (TableType 31: TablePKID = Job ID)
  const jobSkillsMap = new Map<number, string[]>();
  
  for (const mapping of mappingSkills) {
    if (!mapping.userId) continue;
    const skillName = skillMap.get(mapping.skillId || 0);
    if (!skillName) continue;
    
    if (mapping.tableType === 31) {
      // Job-to-skill mapping: userId field contains the job ID
      const jobId = mapping.userId;
      if (!jobSkillsMap.has(jobId)) {
        jobSkillsMap.set(jobId, []);
      }
      if (!jobSkillsMap.get(jobId)!.includes(skillName)) {
        jobSkillsMap.get(jobId)!.push(skillName);
      }
    } else {
      // For TableType=1, userId is the User.Id for engineers with StockLocationId
      // For TableType=75, userId is direct user reference
      const engineerId = mapping.userId;
      
      if (!engineerSkillsMap.has(engineerId)) {
        engineerSkillsMap.set(engineerId, []);
      }
      if (!engineerSkillsMap.get(engineerId)!.includes(skillName)) {
        engineerSkillsMap.get(engineerId)!.push(skillName);
      }
    }
  }

  const result: EngineerScheduleRow[] = [];
  
  for (const diary of diaries) {
    const engineer = userMap.get(diary.engineerId || 0);
    if (!engineer) continue;

    const engineerSkills = engineerSkillsMap.get(engineer.id) || [];
    // Get job skills from TableType 31 using tablePkId (Job ID)
    const jobSkills = diary.tablePkId ? (jobSkillsMap.get(diary.tablePkId) || []) : [];
    // Get quoted amount from jobs table (default to "0" if non-numeric text)
    const job = diary.tablePkId ? jobMap.get(diary.tablePkId) : null;
    let quotedAmount: string | null = null;
    if (job?.quotedAmount) {
      const parsed = parseFloat(job.quotedAmount);
      quotedAmount = isNaN(parsed) ? "0" : job.quotedAmount;
    }
    
    // Calculate scheduled minutes (toDateTime - fromDateTime)
    let scheduledMinutes = 0;
    if (diary.fromDateTime && diary.toDateTime) {
      const fromDate = new Date(diary.fromDateTime);
      const toDate = new Date(diary.toDateTime);
      if (!isNaN(fromDate.getTime()) && !isNaN(toDate.getTime())) {
        scheduledMinutes = Math.round((toDate.getTime() - fromDate.getTime()) / (1000 * 60));
      }
    }
    
    // LockEvent: 0 = not locked, 2 = locked to date/time
    const rawData = diary.rawData as Record<string, any> | null;
    const lockEvent = rawData?.LockEvent;
    const isLocked = lockEvent === '2' || lockEvent === 2;
    
    // Check if this job has parts required
    const partsRequired = diary.tablePkId ? jobsWithParts.has(diary.tablePkId) : false;
    
    // Get customer info: Names from Contacts (via ContactID), Address from Properties (via PropertyID)
    const jobRaw = job?.rawData as Record<string, any> | null;
    const propertyId = jobRaw?.PropertyID ? parseInt(String(jobRaw.PropertyID), 10) : null;
    const contactId = jobRaw?.ContactID ? parseInt(String(jobRaw.ContactID), 10) : null;
    const property = propertyId ? propertyMap.get(propertyId) : null;
    const contact = contactId ? contactMap.get(contactId) : null;

    result.push({
      diaryId: diary.csvId || 0,
      fromDateTime: diary.fromDateTime || '',
      toDateTime: diary.toDateTime || '',
      scheduledMinutes,
      engineerId: diary.engineerId || 0,
      engineerName: engineer.name || '',
      engineerSurname: engineer.surname || '',
      description: diary.description || '',
      engineerNotes: diary.engineerNotes,
      eventType: diary.type || 0,
      tablePkId: diary.tablePkId,
      quotedAmount,
      partsRequired,
      customerFirstName: contact?.name || null,
      customerSurname: contact?.surname || null,
      customerAddressLine1: property?.addressLine1 || null,
      customerPostcode: property?.postcode || null,
      engineerSkills: engineerSkills.join(', '),
      jobSkills: jobSkills.join(', '),
      locked: isLocked,
    });
  }

  result.sort((a, b) => a.fromDateTime.localeCompare(b.fromDateTime));

  return result;
}

export async function generateUsersShiftsReport(): Promise<UsersShiftsRow[]> {
  const users = await db.select().from(commusoftUsers)
    .where(and(
      eq(commusoftUsers.appearOnDiary, true),
      eq(commusoftUsers.suspended, false),
      eq(commusoftUsers.deleted, false)
    ));

  const engineerShifts = await db.select().from(commusoftEngineerShifts)
    .where(eq(commusoftEngineerShifts.deleted, false));

  const shiftSchedules = await db.select().from(commusoftShiftSchedules)
    .where(and(
      eq(commusoftShiftSchedules.deleted, false),
      eq(commusoftShiftSchedules.shiftType, 'Normal')
    ));

  const skills = await db.select().from(commusoftSkills)
    .where(eq(commusoftSkills.deleted, false));

  const mappingSkills = await db.select().from(commusoftMappingSkills);

  const shiftMap = new Map(engineerShifts.map(s => [s.id, s]));
  const skillMap = new Map(skills.map(s => [s.id, s.description]));
  
  const schedulesByShift = new Map<number, typeof shiftSchedules>();
  for (const schedule of shiftSchedules) {
    if (!schedule.shiftId) continue;
    if (!schedulesByShift.has(schedule.shiftId)) {
      schedulesByShift.set(schedule.shiftId, []);
    }
    schedulesByShift.get(schedule.shiftId)!.push(schedule);
  }

  const userStockLocationMap = new Map<number, number>();
  for (const user of users) {
    const stockLocId = user.rawData && typeof user.rawData === 'object' 
      ? parseInt((user.rawData as any).StockLocationId || '0', 10) 
      : 0;
    if (stockLocId > 0) {
      userStockLocationMap.set(user.id, stockLocId);
    }
  }

  const directSkillsMap = new Map<number, string[]>();
  const stockLocSkillsMap = new Map<number, string[]>();
  
  for (const mapping of mappingSkills) {
    if (!mapping.userId) continue;
    const skillName = skillMap.get(mapping.skillId || 0);
    if (!skillName) continue;
    
    if (mapping.tableType === 75) {
      if (!directSkillsMap.has(mapping.userId)) {
        directSkillsMap.set(mapping.userId, []);
      }
      if (!directSkillsMap.get(mapping.userId)!.includes(skillName)) {
        directSkillsMap.get(mapping.userId)!.push(skillName);
      }
    } else if (mapping.tableType === 1) {
      if (!stockLocSkillsMap.has(mapping.userId)) {
        stockLocSkillsMap.set(mapping.userId, []);
      }
      if (!stockLocSkillsMap.get(mapping.userId)!.includes(skillName)) {
        stockLocSkillsMap.get(mapping.userId)!.push(skillName);
      }
    }
  }

  const result: UsersShiftsRow[] = [];

  for (const user of users) {
    const shiftId = user.engineerShiftId;
    const shift = shiftId ? shiftMap.get(shiftId) : null;
    const schedules = shiftId ? schedulesByShift.get(shiftId) || [] : [];
    
    const daySchedules: Record<number, { start: string | null; end: string | null }> = {};
    for (let d = 1; d <= 7; d++) {
      daySchedules[d] = { start: null, end: null };
    }
    
    for (const schedule of schedules) {
      if (schedule.day && schedule.day >= 1 && schedule.day <= 7) {
        daySchedules[schedule.day] = {
          start: schedule.startTime,
          end: schedule.endTime,
        };
      }
    }

    // Use User ID to look up skills from TableType=1 (the TablePKID corresponds to User.Id)
    // Only users with StockLocationId are engineers with skills
    const stockLocId = userStockLocationMap.get(user.id);
    const userSkills = stockLocId ? (stockLocSkillsMap.get(user.id) || []) : [];

    result.push({
      userId: user.id,
      name: user.name || '',
      surname: user.surname || '',
      addressLine1: user.addressLine1,
      postcode: user.postcode,
      mobile: user.mobile,
      telephone: user.telephone,
      userType: user.userType,
      shiftName: shift?.shiftName || null,
      mondayStart: daySchedules[1].start,
      mondayEnd: daySchedules[1].end,
      tuesdayStart: daySchedules[2].start,
      tuesdayEnd: daySchedules[2].end,
      wednesdayStart: daySchedules[3].start,
      wednesdayEnd: daySchedules[3].end,
      thursdayStart: daySchedules[4].start,
      thursdayEnd: daySchedules[4].end,
      fridayStart: daySchedules[5].start,
      fridayEnd: daySchedules[5].end,
      saturdayStart: daySchedules[6].start,
      saturdayEnd: daySchedules[6].end,
      sundayStart: daySchedules[7].start,
      sundayEnd: daySchedules[7].end,
      skills: userSkills.join(', '),
    });
  }

  return result;
}

export async function exportReportToBigQuery(
  reportName: string,
  settings: AppSettings
): Promise<{ rowsLoaded: number; tableName: string }> {
  if (!settings.bigquery?.enabled) {
    throw new Error('BigQuery not enabled');
  }
  assertBigQueryOverridesAllowed(
    { projectId: settings.bigquery.projectId, datasetId: settings.bigquery.datasetId },
    "Reports.exportReportToBigQuery",
  );

  const bq = createBigQueryClient({ projectId: BIGQUERY_PROJECT_ID });

  let data: any[];
  let tableName: string;

  if (reportName === 'engineer-schedule') {
    data = await generateEngineerScheduleReport();
    // Avoid clobbering the raw-truth engineer_schedule table.
    tableName = 'engineer_schedule_report';
  } else if (reportName === 'users-shifts') {
    data = await generateUsersShiftsReport();
    // Avoid clobbering the raw-truth users_shifts table.
    tableName = 'users_shifts_report';
  } else {
    throw new Error(`Unknown report: ${reportName}`);
  }

  if (data.length === 0) {
    return { rowsLoaded: 0, tableName };
  }

  const datasetId = BIGQUERY_DATASET_ID;
  const dataset = await ensureDataset(bq, datasetId);

  const table = dataset.table(tableName);
  console.log(`[BQ Export] Using project: ${BIGQUERY_PROJECT_ID}, dataset: ${datasetId}, table: ${tableName}`);

  const schema = reportName === 'engineer-schedule' 
    ? [
        { name: 'diaryId', type: 'INTEGER' },
        { name: 'fromDateTime', type: 'STRING' },
        { name: 'toDateTime', type: 'STRING' },
        { name: 'scheduledMinutes', type: 'INTEGER' },
        { name: 'engineerId', type: 'INTEGER' },
        { name: 'engineerName', type: 'STRING' },
        { name: 'engineerSurname', type: 'STRING' },
        { name: 'description', type: 'STRING' },
        { name: 'engineerNotes', type: 'STRING' },
        { name: 'eventType', type: 'INTEGER' },
        { name: 'tablePkId', type: 'INTEGER' },
        { name: 'quotedAmount', type: 'STRING' },
        { name: 'partsRequired', type: 'BOOLEAN' },
        { name: 'customerFirstName', type: 'STRING' },
        { name: 'customerSurname', type: 'STRING' },
        { name: 'customerAddressLine1', type: 'STRING' },
        { name: 'customerPostcode', type: 'STRING' },
        { name: 'engineerSkills', type: 'STRING' },
        { name: 'jobSkills', type: 'STRING' },
        { name: 'locked', type: 'BOOLEAN' },
      ]
    : [
        { name: 'userId', type: 'INTEGER' },
        { name: 'name', type: 'STRING' },
        { name: 'surname', type: 'STRING' },
        { name: 'addressLine1', type: 'STRING' },
        { name: 'postcode', type: 'STRING' },
        { name: 'mobile', type: 'STRING' },
        { name: 'telephone', type: 'STRING' },
        { name: 'userType', type: 'STRING' },
        { name: 'shiftName', type: 'STRING' },
        { name: 'mondayStart', type: 'STRING' },
        { name: 'mondayEnd', type: 'STRING' },
        { name: 'tuesdayStart', type: 'STRING' },
        { name: 'tuesdayEnd', type: 'STRING' },
        { name: 'wednesdayStart', type: 'STRING' },
        { name: 'wednesdayEnd', type: 'STRING' },
        { name: 'thursdayStart', type: 'STRING' },
        { name: 'thursdayEnd', type: 'STRING' },
        { name: 'fridayStart', type: 'STRING' },
        { name: 'fridayEnd', type: 'STRING' },
        { name: 'saturdayStart', type: 'STRING' },
        { name: 'saturdayEnd', type: 'STRING' },
        { name: 'sundayStart', type: 'STRING' },
        { name: 'sundayEnd', type: 'STRING' },
        { name: 'skills', type: 'STRING' },
      ];

  // Check if table exists - create if not
  const [tableExists] = await table.exists();
  
  if (!tableExists) {
    console.log(`[BQ Export] Creating table with schema...`);
    await table.create({ schema });
    console.log(`[BQ Export] Table created, waiting for propagation...`);
    await new Promise(resolve => setTimeout(resolve, 5000));
  }

  const columns = schema.map(s => s.name);
  const primaryKey = reportName === 'engineer-schedule' ? 'diaryId' : 'userId';
  const fullTableName = `\`${BIGQUERY_PROJECT_ID}.${datasetId}.${tableName}\``;

  // Format value for SQL
  const formatValue = (val: any): string => {
    if (val === null || val === undefined) return 'NULL';
    if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
    if (typeof val === 'number') return String(val);
    const escaped = String(val).replace(/'/g, "\\'");
    return `'${escaped}'`;
  };

  // Build source data as a CTE
  const sourceRows = data.map(row => {
    const values = columns.map(col => formatValue((row as any)[col]));
    return `SELECT ${values.map((v, i) => `${v} AS ${columns[i]}`).join(', ')}`;
  });

  console.log(`[BQ Export] Merging ${data.length} rows (add/update/delete)...`);

  // Use MERGE for upsert + delete
  const mergeQuery = `
    MERGE ${fullTableName} AS target
    USING (${sourceRows.join(' UNION ALL ')}) AS source
    ON target.${primaryKey} = source.${primaryKey}
    WHEN MATCHED THEN
      UPDATE SET ${columns.filter(c => c !== primaryKey).map(c => `${c} = source.${c}`).join(', ')}
    WHEN NOT MATCHED BY TARGET THEN
      INSERT (${columns.join(', ')}) VALUES (${columns.map(c => `source.${c}`).join(', ')})
    WHEN NOT MATCHED BY SOURCE THEN
      DELETE
  `;
  
  await bq.query(mergeQuery);
  console.log(`[BQ Export] Merge complete`);

  return { rowsLoaded: data.length, tableName };
}
