/**
 * Keystone Pipeline Documentation Generator
 * 
 * Generates API documentation for BigQuery schemas and Commusoft data mappings
 * in an industry-standard format compatible with data integration teams.
 */

import PDFDocument from 'pdfkit';

export interface FieldMapping {
  bigQueryField: string;
  bigQueryType: string;
  commusoftSource: string;
  commusoftTable: string;
  description: string;
  nullable: boolean;
  example?: string;
}

export interface PipelineDocumentation {
  metadata: {
    title: string;
    version: string;
    generatedAt: string;
    provider: string;
    contact: {
      name: string;
      email?: string;
    };
  };
  pipeline: {
    name: string;
    description: string;
    schedule?: string;
    lastUpdated?: string;
  };
  bigQueryDestination: {
    project: string;
    dataset: string;
    table: string;
    location: string;
  };
  schema: {
    fields: FieldMapping[];
    primaryKey: string;
    recordCount?: number;
  };
  dataLineage: {
    sourceTables: string[];
    transformations: string[];
    refreshStrategy: string;
  };
}

const KEYSTONE_METADATA = {
  provider: 'Keystone',
  version: '1.0.0',
  contact: {
    name: 'Keystone Data Integration',
  },
};

export function generateEngineerScheduleDocumentation(
  projectId: string,
  datasetId: string,
  recordCount?: number
): PipelineDocumentation {
  return {
    metadata: {
      title: 'Engineer Schedule Pipeline - Data Specification',
      version: KEYSTONE_METADATA.version,
      generatedAt: new Date().toISOString(),
      provider: KEYSTONE_METADATA.provider,
      contact: KEYSTONE_METADATA.contact,
    },
    pipeline: {
      name: 'engineer_schedule',
      description: 'Extracts diary events from Commusoft including job assignments, engineer allocations, customer information, parts requirements, and skill mappings. Provides a complete view of scheduled work for operational analytics.',
      schedule: 'On-demand or scheduled via cron',
    },
    bigQueryDestination: {
      project: projectId,
      dataset: datasetId,
      table: 'engineer_schedule',
      location: 'EU',
    },
    schema: {
      primaryKey: 'diary_id',
      recordCount,
      fields: [
        {
          bigQueryField: 'diary_id',
          bigQueryType: 'INT64',
          commusoftSource: 'id',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'Unique identifier for the diary event (diaryevents/{id})',
          nullable: false,
          example: '94533',
        },
        {
          bigQueryField: 'from_datetime',
          bigQueryType: 'TIMESTAMP',
          commusoftSource: 'event_start',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'Scheduled start date and time of the event',
          nullable: false,
          example: '2026-01-05 08:30:00',
        },
        {
          bigQueryField: 'to_datetime',
          bigQueryType: 'TIMESTAMP',
          commusoftSource: 'event_end',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'Scheduled end date and time of the event',
          nullable: false,
          example: '2026-01-05 16:00:00',
        },
        {
          bigQueryField: 'scheduled_minutes',
          bigQueryType: 'INT64',
          commusoftSource: 'minutes (or duration_minutes / scheduled_minutes)',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'Duration of the scheduled event in minutes (source of truth; not derived from timestamps)',
          nullable: false,
          example: '450',
        },
        {
          bigQueryField: 'engineer_id',
          bigQueryType: 'INT64',
          commusoftSource: 'resourceId',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'ID of the assigned engineer (user)',
          nullable: false,
          example: '65',
        },
        {
          bigQueryField: 'engineer_name',
          bigQueryType: 'STRING',
          commusoftSource: 'Name',
          commusoftTable: 'Users',
          description: 'First name of the assigned engineer',
          nullable: false,
          example: 'Chris',
        },
        {
          bigQueryField: 'engineer_surname',
          bigQueryType: 'STRING',
          commusoftSource: 'Surname',
          commusoftTable: 'Users',
          description: 'Surname of the assigned engineer',
          nullable: false,
          example: 'Scott',
        },
        {
          bigQueryField: 'description',
          bigQueryType: 'STRING',
          commusoftSource: 'description',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'Description of the diary event or job type',
          nullable: false,
          example: 'Domestic - Gas Work - NG',
        },
        {
          bigQueryField: 'engineer_notes',
          bigQueryType: 'STRING',
          commusoftSource: 'engineer_notes',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'Additional notes for the engineer',
          nullable: true,
          example: 'Access via side gate',
        },
        {
          bigQueryField: 'event_type',
          bigQueryType: 'INT64',
          commusoftSource: 'type / typeChar / tabletype',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'Type of diary event (0=normal, 1=job, 2=estimate, 3=opportunity; varies by API field)',
          nullable: false,
          example: '3',
        },
        {
          bigQueryField: 'table_pk_id',
          bigQueryType: 'INT64',
          commusoftSource: 'redirectDetails.jobId (or TablePKID)',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'Reference to the related record (Job ID for job-linked events)',
          nullable: true,
          example: '38715',
        },
        {
          bigQueryField: 'quoted_amount',
          bigQueryType: 'STRING',
          commusoftSource: 'quoted_amount (via Jobs)',
          commusoftTable: 'Jobs',
          description: 'Quoted amount for the job in GBP',
          nullable: true,
          example: '1500.00',
        },
        {
          bigQueryField: 'parts_required',
          bigQueryType: 'BOOLEAN',
          commusoftSource: 'Derived: EXISTS in JobParts for the job',
          commusoftTable: 'JobParts',
          description: 'Indicates if parts are required for the job',
          nullable: false,
          example: 'true',
        },
        {
          bigQueryField: 'customer_first_name',
          bigQueryType: 'STRING',
          commusoftSource: 'Name (via Jobs.ContactID → Contacts.ID)',
          commusoftTable: 'Contacts',
          description: 'Customer first name',
          nullable: true,
          example: 'Catherine',
        },
        {
          bigQueryField: 'customer_surname',
          bigQueryType: 'STRING',
          commusoftSource: 'Surname (via Jobs.ContactID → Contacts.ID)',
          commusoftTable: 'Contacts',
          description: 'Customer surname',
          nullable: true,
          example: 'Davis',
        },
        {
          bigQueryField: 'customer_address_line1',
          bigQueryType: 'STRING',
          commusoftSource: 'AddressLine1 (via Jobs.PropertyID → Properties.ID)',
          commusoftTable: 'Properties',
          description: 'Customer property address line 1',
          nullable: true,
          example: '90 Fairfield Road',
        },
        {
          bigQueryField: 'customer_postcode',
          bigQueryType: 'STRING',
          commusoftSource: 'Postcode (via Jobs.PropertyID → Properties.ID)',
          commusoftTable: 'Properties',
          description: 'Customer property postcode',
          nullable: true,
          example: 'WA4 2UX',
        },
        {
          bigQueryField: 'engineer_skills',
          bigQueryType: 'STRING',
          commusoftSource: 'Derived: skills for assigned engineer',
          commusoftTable: 'Users / Skills',
          description: 'Comma-separated list of engineer skills',
          nullable: false,
          example: 'Natural Gas Work, Domestic Plumbing',
        },
        {
          bigQueryField: 'job_skills',
          bigQueryType: 'STRING',
          commusoftSource: 'Derived: job.selectedSkill and/or job description default values (API limitation)',
          commusoftTable: 'Jobs / JobDescriptions',
          description: 'Comma-separated list of skills required for the job (may be partial due to API limitations)',
          nullable: false,
          example: 'Gas Safe, Boiler Installation',
        },
        {
          bigQueryField: 'job_description_id',
          bigQueryType: 'INT64',
          commusoftSource: 'jobDescriptionId (via Jobs)',
          commusoftTable: 'Jobs',
          description: 'Job description/type identifier (used for enrichment/skill defaults)',
          nullable: true,
          example: '31',
        },
        {
          bigQueryField: 'locked',
          bigQueryType: 'INT64',
          commusoftSource: 'lock_event',
          commusoftTable: 'DiaryEvents (API v1)',
          description: 'Lock code from Commusoft (0–3). Must be interpreted directly (no remapping).',
          nullable: false,
          example: '3',
        },
        {
          bigQueryField: 'extracted_at',
          bigQueryType: 'TIMESTAMP',
          commusoftSource: 'Connector runtime',
          commusoftTable: 'Connector',
          description: 'Timestamp when this record was extracted and written to BigQuery',
          nullable: false,
          example: '2026-02-04 10:15:00',
        },
      ],
    },
    dataLineage: {
      sourceTables: [
        'DiaryEvents (API v1)',
        'Users',
        'Jobs',
        'JobParts',
        'Properties',
        'Contacts',
        'Settings_Skills (partial, API-limited)',
      ],
      transformations: [
        'Filter: date range is fromDate/toDate (defaults to todayStart+LOOKAHEAD_DAYS, Europe/London)',
        'Join: DiaryEvents.resourceId → Users.ID',
        'Derive: scheduled_minutes from API minutes/duration field (not from timestamp diff)',
        'Derive: locked from API lock_event code (0–3)',
        'Derive: job_skills from job.selectedSkill and/or job description defaults (API limitation)',
        'Join: Jobs.ContactID → Contacts.ID (customer names)',
        'Join: Jobs.PropertyID → Properties.ID (customer address)',
        'Lookup: JobParts.JobId to determine partsRequired',
        'Stamp: extracted_at = current timestamp (UTC)',
      ],
      refreshStrategy: 'Rebuilt each run; loaded via staging table and MERGE on diary_id (upsert + delete)',
    },
  };
}

export function generateUsersShiftsDocumentation(
  projectId: string,
  datasetId: string,
  recordCount?: number
): PipelineDocumentation {
  return {
    metadata: {
      title: 'Users & Shifts Pipeline - Data Specification',
      version: KEYSTONE_METADATA.version,
      generatedAt: new Date().toISOString(),
      provider: KEYSTONE_METADATA.provider,
      contact: KEYSTONE_METADATA.contact,
    },
    pipeline: {
      name: 'users_shifts',
      description: 'Extracts active employee information including shift patterns (normal working hours), assigned skills, and contact details. Supports workforce planning and resource allocation.',
      schedule: 'On-demand or scheduled via cron',
    },
    bigQueryDestination: {
      project: projectId,
      dataset: datasetId,
      table: 'users_shifts',
      location: 'EU',
    },
    schema: {
      primaryKey: 'userId',
      recordCount,
      fields: [
        {
          bigQueryField: 'userId',
          bigQueryType: 'INTEGER',
          commusoftSource: 'ID',
          commusoftTable: 'Users',
          description: 'Unique identifier for the user',
          nullable: false,
          example: '65',
        },
        {
          bigQueryField: 'name',
          bigQueryType: 'STRING',
          commusoftSource: 'Name',
          commusoftTable: 'Users',
          description: 'First name of the employee',
          nullable: false,
          example: 'Chris',
        },
        {
          bigQueryField: 'surname',
          bigQueryType: 'STRING',
          commusoftSource: 'Surname',
          commusoftTable: 'Users',
          description: 'Surname of the employee',
          nullable: false,
          example: 'Scott',
        },
        {
          bigQueryField: 'addressLine1',
          bigQueryType: 'STRING',
          commusoftSource: 'AddressLine1',
          commusoftTable: 'Users',
          description: 'Employee home address line 1',
          nullable: true,
          example: '15 High Street',
        },
        {
          bigQueryField: 'postcode',
          bigQueryType: 'STRING',
          commusoftSource: 'Postcode',
          commusoftTable: 'Users',
          description: 'Employee home postcode',
          nullable: true,
          example: 'WA1 1AA',
        },
        {
          bigQueryField: 'mobile',
          bigQueryType: 'STRING',
          commusoftSource: 'Mobile',
          commusoftTable: 'Users',
          description: 'Employee mobile phone number',
          nullable: true,
          example: '07700 900123',
        },
        {
          bigQueryField: 'telephone',
          bigQueryType: 'STRING',
          commusoftSource: 'Telephone',
          commusoftTable: 'Users',
          description: 'Employee landline phone number',
          nullable: true,
          example: '01onal 234567',
        },
        {
          bigQueryField: 'userType',
          bigQueryType: 'STRING',
          commusoftSource: 'UserType',
          commusoftTable: 'Users',
          description: 'Type/role of the user',
          nullable: true,
          example: 'Engineer',
        },
        {
          bigQueryField: 'shiftName',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_Name (via Users.Settings_EngineerShiftID)',
          commusoftTable: 'Settings_EngineerShifts',
          description: 'Name of the assigned shift pattern',
          nullable: true,
          example: 'Standard Hours',
        },
        {
          bigQueryField: 'mondayStart',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_StartTime (Day=1, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Monday shift start time',
          nullable: true,
          example: '08:00',
        },
        {
          bigQueryField: 'mondayEnd',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_EndTime (Day=1, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Monday shift end time',
          nullable: true,
          example: '17:00',
        },
        {
          bigQueryField: 'tuesdayStart',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_StartTime (Day=2, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Tuesday shift start time',
          nullable: true,
          example: '08:00',
        },
        {
          bigQueryField: 'tuesdayEnd',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_EndTime (Day=2, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Tuesday shift end time',
          nullable: true,
          example: '17:00',
        },
        {
          bigQueryField: 'wednesdayStart',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_StartTime (Day=3, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Wednesday shift start time',
          nullable: true,
          example: '08:00',
        },
        {
          bigQueryField: 'wednesdayEnd',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_EndTime (Day=3, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Wednesday shift end time',
          nullable: true,
          example: '17:00',
        },
        {
          bigQueryField: 'thursdayStart',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_StartTime (Day=4, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Thursday shift start time',
          nullable: true,
          example: '08:00',
        },
        {
          bigQueryField: 'thursdayEnd',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_EndTime (Day=4, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Thursday shift end time',
          nullable: true,
          example: '17:00',
        },
        {
          bigQueryField: 'fridayStart',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_StartTime (Day=5, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Friday shift start time',
          nullable: true,
          example: '08:00',
        },
        {
          bigQueryField: 'fridayEnd',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_EndTime (Day=5, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Friday shift end time',
          nullable: true,
          example: '17:00',
        },
        {
          bigQueryField: 'saturdayStart',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_StartTime (Day=6, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Saturday shift start time',
          nullable: true,
        },
        {
          bigQueryField: 'saturdayEnd',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_EndTime (Day=6, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Saturday shift end time',
          nullable: true,
        },
        {
          bigQueryField: 'sundayStart',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_StartTime (Day=7, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Sunday shift start time',
          nullable: true,
        },
        {
          bigQueryField: 'sundayEnd',
          bigQueryType: 'STRING',
          commusoftSource: 'Shift_EndTime (Day=7, Type=Normal)',
          commusoftTable: 'Settings_ShiftSchedules',
          description: 'Sunday shift end time',
          nullable: true,
        },
        {
          bigQueryField: 'skills',
          bigQueryType: 'STRING',
          commusoftSource: 'Description (via MappingSkills WHERE TableType = 1)',
          commusoftTable: 'MappingSkills → Settings_Skills',
          description: 'Comma-separated list of employee skills',
          nullable: false,
          example: 'Natural Gas Work, Domestic Plumbing, Oil Service',
        },
      ],
    },
    dataLineage: {
      sourceTables: [
        'Users',
        'Settings_EngineerShifts',
        'Settings_ShiftSchedules',
        'MappingSkills',
        'Settings_Skills',
      ],
      transformations: [
        'Filter: Users.AppearOnDiary = true AND Suspended = false AND Deleted = false',
        'Join: Users.Settings_EngineerShiftID → Settings_EngineerShifts.ID',
        'Join: Settings_EngineerShifts.ID → Settings_ShiftSchedules.Shift_Id',
        'Filter: Settings_ShiftSchedules.Shift_Type = "Normal"',
        'Pivot: Shift schedules by day (1-7) to column format',
        'Join: Users.ID → MappingSkills.TablePKID (WHERE TableType = 1)',
        'Aggregation: Skills grouped by user for comma-separated list',
      ],
      refreshStrategy: 'MERGE (upsert with delete) using userId as primary key',
    },
  };
}

export function formatDocumentationAsMarkdown(doc: PipelineDocumentation): string {
  const lines: string[] = [];

  lines.push(`# ${doc.metadata.title}`);
  lines.push('');
  lines.push(`**Provider:** ${doc.metadata.provider}`);
  lines.push(`**Version:** ${doc.metadata.version}`);
  lines.push(`**Generated:** ${doc.metadata.generatedAt}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  lines.push('## Pipeline Overview');
  lines.push('');
  lines.push(`**Name:** \`${doc.pipeline.name}\``);
  lines.push('');
  lines.push(doc.pipeline.description);
  lines.push('');

  lines.push('## BigQuery Destination');
  lines.push('');
  lines.push('| Property | Value |');
  lines.push('|----------|-------|');
  lines.push(`| Project | \`${doc.bigQueryDestination.project}\` |`);
  lines.push(`| Dataset | \`${doc.bigQueryDestination.dataset}\` |`);
  lines.push(`| Table | \`${doc.bigQueryDestination.table}\` |`);
  lines.push(`| Location | ${doc.bigQueryDestination.location} |`);
  if (doc.schema.recordCount !== undefined) {
    lines.push(`| Record Count | ${doc.schema.recordCount.toLocaleString()} |`);
  }
  lines.push('');

  lines.push('## Schema Definition');
  lines.push('');
  lines.push(`**Primary Key:** \`${doc.schema.primaryKey}\``);
  lines.push('');
  lines.push('| BigQuery Field | Type | Commusoft Source | Source Table | Nullable | Description |');
  lines.push('|----------------|------|------------------|--------------|----------|-------------|');
  
  for (const field of doc.schema.fields) {
    const nullable = field.nullable ? 'Yes' : 'No';
    lines.push(`| \`${field.bigQueryField}\` | ${field.bigQueryType} | ${field.commusoftSource} | ${field.commusoftTable} | ${nullable} | ${field.description} |`);
  }
  lines.push('');

  lines.push('## Data Lineage');
  lines.push('');
  lines.push('### Source Tables');
  lines.push('');
  for (const table of doc.dataLineage.sourceTables) {
    lines.push(`- \`${table}\``);
  }
  lines.push('');

  lines.push('### Transformations');
  lines.push('');
  for (const transform of doc.dataLineage.transformations) {
    lines.push(`1. ${transform}`);
  }
  lines.push('');

  lines.push('### Refresh Strategy');
  lines.push('');
  lines.push(doc.dataLineage.refreshStrategy);
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push(`*Documentation generated by ${doc.metadata.provider}*`);

  return lines.join('\n');
}

export function formatDocumentationAsJSON(doc: PipelineDocumentation): string {
  return JSON.stringify(doc, null, 2);
}

export function formatDocumentationAsHTML(doc: PipelineDocumentation): string {
  const generatedDate = new Date(doc.metadata.generatedAt).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${doc.metadata.title} | Keystone</title>
  <style>
    :root {
      --keystone-teal: #00b4a0;
      --keystone-dark: #0a2540;
      --keystone-gray: #6b7280;
      --keystone-light: #f8fafc;
    }
    
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: #1f2937;
      background: #ffffff;
    }
    
    .header {
      background: linear-gradient(135deg, #00b4a0 0%, #0891b2 100%);
      color: white;
      padding: 40px 60px;
      display: flex;
      align-items: center;
      gap: 24px;
    }
    
    .header-logo {
      width: 80px;
      height: 80px;
      background: rgba(255,255,255,0.15);
      border-radius: 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 48px;
      font-weight: bold;
    }
    
    .header-content h1 {
      font-size: 28px;
      font-weight: 700;
      margin-bottom: 4px;
    }
    
    .header-meta {
      font-size: 14px;
      opacity: 0.9;
    }
    
    .container {
      max-width: 1100px;
      margin: 0 auto;
      padding: 40px 60px;
    }
    
    .section {
      margin-bottom: 40px;
    }
    
    .section-title {
      font-size: 20px;
      font-weight: 600;
      color: var(--keystone-dark);
      margin-bottom: 16px;
      padding-bottom: 8px;
      border-bottom: 2px solid var(--keystone-teal);
      display: inline-block;
    }
    
    .description {
      color: var(--keystone-gray);
      font-size: 16px;
      max-width: 800px;
    }
    
    .info-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 16px;
      margin-top: 16px;
    }
    
    .info-card {
      background: var(--keystone-light);
      border-radius: 8px;
      padding: 16px 20px;
      border-left: 3px solid var(--keystone-teal);
    }
    
    .info-card label {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--keystone-gray);
      display: block;
      margin-bottom: 4px;
    }
    
    .info-card .value {
      font-size: 15px;
      font-weight: 500;
      color: var(--keystone-dark);
      font-family: 'SF Mono', Monaco, 'Courier New', monospace;
    }
    
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
      margin-top: 16px;
    }
    
    thead {
      background: var(--keystone-dark);
      color: white;
    }
    
    th {
      text-align: left;
      padding: 12px 16px;
      font-weight: 600;
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    
    td {
      padding: 12px 16px;
      border-bottom: 1px solid #e5e7eb;
      vertical-align: top;
    }
    
    tr:nth-child(even) {
      background: #f9fafb;
    }
    
    tr:hover {
      background: #f0fdfa;
    }
    
    .field-name {
      font-family: 'SF Mono', Monaco, 'Courier New', monospace;
      font-weight: 500;
      color: var(--keystone-teal);
    }
    
    .type-badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 500;
      background: #dbeafe;
      color: #1e40af;
    }
    
    .nullable-yes {
      color: #9ca3af;
    }
    
    .nullable-no {
      color: #059669;
      font-weight: 500;
    }
    
    .source-table {
      font-size: 12px;
      color: var(--keystone-gray);
    }
    
    .tag-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 16px;
    }
    
    .tag {
      display: inline-block;
      padding: 6px 12px;
      background: var(--keystone-light);
      border-radius: 6px;
      font-size: 13px;
      color: var(--keystone-dark);
      font-family: 'SF Mono', Monaco, 'Courier New', monospace;
    }
    
    .transformation-list {
      list-style: none;
      margin-top: 16px;
    }
    
    .transformation-list li {
      padding: 12px 16px;
      background: var(--keystone-light);
      border-radius: 6px;
      margin-bottom: 8px;
      font-size: 14px;
      position: relative;
      padding-left: 40px;
    }
    
    .transformation-list li::before {
      content: counter(step);
      counter-increment: step;
      position: absolute;
      left: 12px;
      top: 50%;
      transform: translateY(-50%);
      width: 20px;
      height: 20px;
      background: var(--keystone-teal);
      color: white;
      border-radius: 50%;
      font-size: 11px;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    
    .transformation-list {
      counter-reset: step;
    }
    
    .footer {
      margin-top: 60px;
      padding: 24px 60px;
      background: var(--keystone-light);
      text-align: center;
      font-size: 13px;
      color: var(--keystone-gray);
    }
    
    .footer strong {
      color: var(--keystone-dark);
    }
    
    @media print {
      .header {
        padding: 30px 40px;
      }
      .container {
        padding: 20px 40px;
      }
      table {
        font-size: 11px;
      }
      th, td {
        padding: 8px 10px;
      }
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="header-logo">K</div>
    <div class="header-content">
      <h1>${doc.metadata.title}</h1>
      <div class="header-meta">
        Version ${doc.metadata.version} &bull; Generated ${generatedDate}
      </div>
    </div>
  </div>
  
  <div class="container">
    <section class="section">
      <h2 class="section-title">Overview</h2>
      <p class="description">${doc.pipeline.description}</p>
    </section>
    
    <section class="section">
      <h2 class="section-title">BigQuery Destination</h2>
      <div class="info-grid">
        <div class="info-card">
          <label>Project</label>
          <div class="value">${doc.bigQueryDestination.project}</div>
        </div>
        <div class="info-card">
          <label>Dataset</label>
          <div class="value">${doc.bigQueryDestination.dataset}</div>
        </div>
        <div class="info-card">
          <label>Table</label>
          <div class="value">${doc.bigQueryDestination.table}</div>
        </div>
        <div class="info-card">
          <label>Location</label>
          <div class="value">${doc.bigQueryDestination.location}</div>
        </div>
      </div>
    </section>
    
    <section class="section">
      <h2 class="section-title">Schema Definition</h2>
      <p style="margin-bottom: 8px; color: var(--keystone-gray);">Primary Key: <strong style="color: var(--keystone-teal);">${doc.schema.primaryKey}</strong></p>
      <table>
        <thead>
          <tr>
            <th>BigQuery Field</th>
            <th>Type</th>
            <th>Source Field</th>
            <th>Source Table</th>
            <th>Required</th>
            <th>Description</th>
          </tr>
        </thead>
        <tbody>
          ${doc.schema.fields.map(field => `
          <tr>
            <td><span class="field-name">${field.bigQueryField}</span></td>
            <td><span class="type-badge">${field.bigQueryType}</span></td>
            <td>${field.commusoftSource}</td>
            <td class="source-table">${field.commusoftTable}</td>
            <td class="${field.nullable ? 'nullable-yes' : 'nullable-no'}">${field.nullable ? 'Optional' : 'Required'}</td>
            <td>${field.description}</td>
          </tr>
          `).join('')}
        </tbody>
      </table>
    </section>
    
    <section class="section">
      <h2 class="section-title">Source Tables</h2>
      <div class="tag-list">
        ${doc.dataLineage.sourceTables.map(table => `<span class="tag">${table}</span>`).join('')}
      </div>
    </section>
    
    <section class="section">
      <h2 class="section-title">Data Transformations</h2>
      <ol class="transformation-list">
        ${doc.dataLineage.transformations.map(t => `<li>${t}</li>`).join('')}
      </ol>
    </section>
    
    <section class="section">
      <h2 class="section-title">Refresh Strategy</h2>
      <p class="description">${doc.dataLineage.refreshStrategy}</p>
    </section>
  </div>
  
  <div class="footer">
    <strong>Keystone Data Integration</strong> &bull; Documentation generated automatically
  </div>
</body>
</html>`;
}

export async function generateDocumentationPDF(doc: PipelineDocumentation): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const pdfDoc = new PDFDocument({ 
      size: 'A4', 
      margin: 50,
      info: {
        Title: doc.metadata.title,
        Author: 'Keystone Data Integration',
        Subject: `${doc.pipeline.name} Pipeline Documentation`,
      }
    });

    pdfDoc.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdfDoc.on('end', () => resolve(Buffer.concat(chunks)));
    pdfDoc.on('error', reject);

    const teal = '#00b4a0';
    const dark = '#0a2540';
    const gray = '#6b7280';
    const lightGray = '#f1f5f9';

    const generatedDate = new Date(doc.metadata.generatedAt).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    pdfDoc.rect(0, 0, 595, 120).fill(teal);
    
    pdfDoc.fontSize(36).fillColor('white').font('Helvetica-Bold').text('K', 50, 35, { continued: false });
    pdfDoc.fontSize(22).fillColor('white').font('Helvetica-Bold').text(doc.metadata.title, 100, 40);
    pdfDoc.fontSize(11).fillColor('white').font('Helvetica').text(`Version ${doc.metadata.version}  |  Generated ${generatedDate}`, 100, 70);

    let y = 150;

    pdfDoc.fontSize(16).fillColor(dark).font('Helvetica-Bold').text('Overview', 50, y);
    y += 25;
    pdfDoc.fontSize(10).fillColor(gray).font('Helvetica').text(doc.pipeline.description, 50, y, { width: 495, lineGap: 4 });
    y += 60;

    pdfDoc.fontSize(16).fillColor(dark).font('Helvetica-Bold').text('BigQuery Destination', 50, y);
    y += 25;

    const destInfo = [
      ['Project', doc.bigQueryDestination.project],
      ['Dataset', doc.bigQueryDestination.dataset],
      ['Table', doc.bigQueryDestination.table],
      ['Location', doc.bigQueryDestination.location],
    ];

    destInfo.forEach(([label, value], i) => {
      const x = 50 + (i % 2) * 250;
      const row = Math.floor(i / 2);
      pdfDoc.rect(x, y + row * 35, 230, 30).fill(lightGray);
      pdfDoc.fontSize(8).fillColor(gray).font('Helvetica').text(label.toUpperCase(), x + 10, y + row * 35 + 6);
      pdfDoc.fontSize(10).fillColor(dark).font('Helvetica-Bold').text(value, x + 10, y + row * 35 + 16);
    });
    y += 85;

    pdfDoc.fontSize(16).fillColor(dark).font('Helvetica-Bold').text('Schema Definition', 50, y);
    y += 8;
    pdfDoc.fontSize(9).fillColor(gray).font('Helvetica').text(`Primary Key: ${doc.schema.primaryKey}`, 50, y);
    y += 20;

    const colWidths = [85, 55, 150, 95, 110];
    const headers = ['BigQuery Field', 'Type', 'Source Field', 'Source Table', 'Description'];
    
    pdfDoc.rect(50, y, 495, 18).fill(dark);
    let hx = 50;
    headers.forEach((h, i) => {
      pdfDoc.fontSize(7).fillColor('white').font('Helvetica-Bold').text(h, hx + 4, y + 5, { width: colWidths[i] - 8 });
      hx += colWidths[i];
    });
    y += 18;

    const maxFieldsPerPage = 18;
    let fieldCount = 0;

    doc.schema.fields.forEach((field, idx) => {
      if (fieldCount >= maxFieldsPerPage && y > 650) {
        pdfDoc.addPage();
        y = 50;
        fieldCount = 0;
        
        pdfDoc.rect(50, y, 495, 18).fill(dark);
        let hx2 = 50;
        headers.forEach((h, i) => {
          pdfDoc.fontSize(7).fillColor('white').font('Helvetica-Bold').text(h, hx2 + 4, y + 5, { width: colWidths[i] - 8 });
          hx2 += colWidths[i];
        });
        y += 18;
      }

      const rowColor = idx % 2 === 0 ? '#ffffff' : lightGray;
      pdfDoc.rect(50, y, 495, 22).fill(rowColor);
      
      let cx = 50;
      pdfDoc.fontSize(7).fillColor(teal).font('Helvetica-Bold').text(field.bigQueryField, cx + 4, y + 7, { width: colWidths[0] - 8 });
      cx += colWidths[0];
      pdfDoc.fontSize(7).fillColor('#1e40af').font('Helvetica').text(field.bigQueryType, cx + 4, y + 7, { width: colWidths[1] - 8 });
      cx += colWidths[1];
      pdfDoc.fontSize(6).fillColor(dark).font('Helvetica').text(field.commusoftSource, cx + 4, y + 4, { width: colWidths[2] - 8, height: 18 });
      cx += colWidths[2];
      pdfDoc.fontSize(6).fillColor(gray).font('Helvetica').text(field.commusoftTable, cx + 4, y + 7, { width: colWidths[3] - 8 });
      cx += colWidths[3];
      pdfDoc.fontSize(6).fillColor(dark).font('Helvetica').text(field.description, cx + 4, y + 4, { width: colWidths[4] - 8, height: 18 });
      
      y += 22;
      fieldCount++;
    });

    y += 20;
    if (y > 650) {
      pdfDoc.addPage();
      y = 50;
    }

    pdfDoc.fontSize(16).fillColor(dark).font('Helvetica-Bold').text('Source Tables', 50, y);
    y += 25;
    let tx = 50;
    doc.dataLineage.sourceTables.forEach((table) => {
      const w = pdfDoc.widthOfString(table) + 16;
      if (tx + w > 545) {
        tx = 50;
        y += 25;
      }
      pdfDoc.rect(tx, y, w, 20).fill(lightGray);
      pdfDoc.fontSize(9).fillColor(dark).font('Helvetica').text(table, tx + 8, y + 6);
      tx += w + 8;
    });
    y += 40;

    if (y > 600) {
      pdfDoc.addPage();
      y = 50;
    }

    pdfDoc.fontSize(16).fillColor(dark).font('Helvetica-Bold').text('Data Transformations', 50, y);
    y += 25;
    doc.dataLineage.transformations.forEach((t, i) => {
      if (y > 750) {
        pdfDoc.addPage();
        y = 50;
      }
      pdfDoc.circle(60, y + 6, 8).fill(teal);
      pdfDoc.fontSize(8).fillColor('white').font('Helvetica-Bold').text(String(i + 1), 56, y + 3);
      pdfDoc.fontSize(9).fillColor(dark).font('Helvetica').text(t, 75, y + 2, { width: 470 });
      y += 22;
    });

    y += 20;
    pdfDoc.fontSize(16).fillColor(dark).font('Helvetica-Bold').text('Refresh Strategy', 50, y);
    y += 20;
    pdfDoc.fontSize(10).fillColor(gray).font('Helvetica').text(doc.dataLineage.refreshStrategy, 50, y, { width: 495 });

    pdfDoc.end();
  });
}
