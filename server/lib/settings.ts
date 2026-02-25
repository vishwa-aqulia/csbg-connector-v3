export type CommusoftAuthMode = "query" | "bearer" | "headers" | "appToken";

export interface CommusoftEndpoints {
  users: string;
  engineerShifts: string;
  shiftSchedules: string;
  mappingSkills: string;
  skills: string;
  properties?: string;
  diary?: string;
}

export interface CommusoftSettings {
  baseUrl: string;
  authMode: CommusoftAuthMode;

  // Endpoint path segments (app will join them to baseUrl)
  endpoints: CommusoftEndpoints;

  // Normal shift matching
  normalShiftNameRegex: string; // JS regex as string, default "(?i)normal"
}

export interface PipelineTableConfig {
  datasetId: string;
  tableId: string;
}

export interface BigQuerySettings {
  enabled: boolean;
  projectId: string; // fixed (non-negotiable)
  datasetId: string; // fixed (non-negotiable): Commusoft_Scheduling (exact casing)
  controlDatasetId: string; // deprecated: must match datasetId (kept for backwards compatibility)

  engineersTableId: string; // Engineers
  
  pipelines?: {
    engineers?: PipelineTableConfig;
    diaryExtract?: PipelineTableConfig;
    sales?: PipelineTableConfig;
    salesOpportunities?: PipelineTableConfig;
    publishQueue?: PipelineTableConfig;
    customerData?: PipelineTableConfig;
    jobDescriptions?: PipelineTableConfig;
    customerTypes?: PipelineTableConfig;
  };
}

export interface PipelineScheduleSettings {
  enabled: boolean;
  timezone: string; // e.g. Europe/London
  cron: string; // standard 5-part cron
}

export interface PipelinesSettings {
  engineers: PipelineScheduleSettings;
  diaryExtract: PipelineScheduleSettings;
  publishQueue: PipelineScheduleSettings;
  sales: PipelineScheduleSettings;
  salesOpportunities: PipelineScheduleSettings;
  customerData: PipelineScheduleSettings;
  jobDescriptions: PipelineScheduleSettings;
  customerTypes: PipelineScheduleSettings;
}

export interface GoogleDriveSettings {
  enabled: boolean;
  folderId: string;
}

export interface TwoWaySyncSettings {
  enabled: boolean;
  safetyLock: boolean;
  diaryEvents: {
    enabled: boolean;
    syncBackTimes: boolean;
    syncBackEngineer: boolean;
  };
}

export interface AppSettings {
  commusoft: CommusoftSettings;
  bigquery: BigQuerySettings;
  pipelines: PipelinesSettings;
  twoWaySync?: TwoWaySyncSettings;
  googleDrive?: GoogleDriveSettings;
  previewLimit: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  commusoft: {
    baseUrl: "https://app.commusoft.co.uk/webservice_dev.php/api/v1",
    authMode: "appToken",
    endpoints: {
      users: "users",
      engineerShifts: "Settings_EngineerShifts",
      shiftSchedules: "Settings_ShiftSchedules",
      mappingSkills: "MappingSkills",
      skills: "Settings_Skills",
      properties: "Properties",
      diary: "diaryevents",
    },
    normalShiftNameRegex: "normal",
  },
  bigquery: {
    enabled: false,
    projectId: "aquila-479614",
    datasetId: "Commusoft_Scheduling",
    controlDatasetId: "Commusoft_Scheduling",
    engineersTableId: "users_shifts",
  },
  pipelines: {
    engineers: {
      enabled: false,
      timezone: "Europe/London",
      cron: "0 3 * * *", // daily 03:00
    },
    diaryExtract: {
      enabled: false,
      timezone: "Europe/London",
      cron: "0 * * * *", // hourly
    },
    publishQueue: {
      enabled: false,
      timezone: "Europe/London",
      cron: "*/5 * * * *", // every 5 minutes
    },
    sales: {
      enabled: false,
      timezone: "Europe/London",
      cron: "0 3 * * *", // daily
    },
    salesOpportunities: {
      enabled: false,
      timezone: "Europe/London",
      cron: "15 3 * * *", // daily at 03:15
    },
    customerData: {
      enabled: false,
      timezone: "Europe/London",
      cron: "30 3 * * *", // daily at 03:30
    },
    jobDescriptions: {
      enabled: false,
      timezone: "Europe/London",
      cron: "0 4 * * 1", // weekly on Monday at 04:00
    },
    customerTypes: {
      enabled: false,
      timezone: "Europe/London",
      cron: "30 4 * * 1", // weekly Monday 04:30
    },
  },
  twoWaySync: {
    enabled: false,
    safetyLock: true,
    diaryEvents: {
      enabled: false,
      syncBackTimes: false,
      syncBackEngineer: false,
    },
  },
  googleDrive: {
    enabled: false,
    folderId: "",
  },
  previewLimit: 50,
};
