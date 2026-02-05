
// This file contains the "Gold Standard" schema definitions and relationships
// derived from the official Commusoft backup analysis.
// It serves as the source of truth for the Connector, overriding heuristic guessing.

export const COMMUSOFT_SCHEMA = {
  // Key tables required for Report 1
  tables: {
    Diaries: {
      name: "Diaries",
      aliases: ["DiaryEvents", "diary_events", "Diary"],
      columns: [
        "ID", "Type", "TablePKID", "TypeOfEvent", "FromDateTime", "ToDateTime", 
        "EngineerId", "Description", "EngineerNotes", "LockEvent"
      ],
      // Polymorphic link: TablePKID -> Jobs.ID
    },
    Jobs: {
      name: "Jobs",
      aliases: ["Job", "jobs"],
      columns: [
        "ID", "Description", "EngineerNotes", "Status", "PropertyID", "ContactID", 
        "CustomerId", "JobNumber", "PoNumber", "IsServiceJob"
      ]
    },
    Properties: {
      name: "Properties", 
      aliases: ["Property", "WorkAddress", "SiteAddress"],
      columns: [
        "ID", "AddressLine1", "AddressLine2", "Town", "County", "Postcode"
      ]
    },
    Customers: {
      name: "Customers",
      aliases: ["Contacts", "Client", "Customer"],
      columns: [
        "ID", "FirstName", "Surname", "CompanyName", "Email", "MobilePhone"
      ]
    },
    Users: {
      name: "Users",
      aliases: ["Engineers", "Staff", "User"],
      columns: [
        "ID", "UserName", "FirstName", "LastName", "AppearOnDiary", "Suspended", "Deleted", "UserType"
      ]
    },
    Skills: {
      name: "Skills",
      aliases: ["Skill", "Competencies", "Settings_Skills", "SettingsSkills"],
      columns: ["ID", "Description"]
    },
    MappingSkills: {
      name: "MappingSkills",
      aliases: ["SkillMap", "UserSkills", "SkillMapping", "Settings_User_Skills", "SettingsUserSkills", "Mapping_User_Skills"],
      columns: ["TablePKID", "SkillID", "TableType"]
    },
    EngineerShifts: {
      name: "EngineerShifts",
      aliases: ["UserShifts", "Shifts", "EngineerShift", "Settings_User_Shifts", "SettingsUserShifts"],
      columns: ["UserId", "Shift_Name", "ShiftID"]
    },
    Shifts: {
      name: "Shifts",
      aliases: ["Shift", "ShiftName", "ShiftNames", "ShiftDefinitions", "ShiftTypes", "Settings_Shifts", "SettingsShifts"],
      columns: ["ID", "Name", "Description"]
    },
    ShiftSchedules: {
      name: "ShiftSchedules",
      aliases: ["ShiftPatterns", "ShiftSchedule", "ShiftTimes", "Settings_ShiftSchedules", "SettingsShiftSchedules", "Settings_Shift_Schedules"],
      columns: ["Shift_Name", "ShiftID", "Shift_day", "Shift_StartTime", "Shift_EndTime"]
    },
    JobDescriptions: {
      name: "JobDescriptions",
      aliases: ["JobDescription", "Settings_Jobdescriptions", "SettingsJobDescription"],
      columns: ["ID", "Description", "TimeToComplete", "JobType"]
    },
    JobParts: {
      name: "JobParts",
      aliases: ["Parts", "RequiredParts"],
      columns: ["JobID", "JobPartID", "Quantity"]
    },
    JobFulfilledParts: {
      name: "JobFulfilledParts",
      aliases: ["FulfilledParts", "InstalledParts"],
      columns: ["JobPartID", "InstalledQuantity"]
    },
    Contacts: {
      name: "Contacts",
      aliases: ["Contact", "CustomerContacts"],
      columns: ["ID", "Name", "Surname"]
    }
  },
  
  // Explicit JOIN paths for the "Connector" logic
  relationships: [
    {
      from: "Diaries",
      to: "Jobs",
      // Diaries.TablePKID -> Jobs.ID (This is the critical missing link)
      joinCondition: (diaryRow: any, jobRow: any) => {
        // Commusoft Polymorphic Join: TablePKID is the Job ID
        return String(diaryRow.TablePKID || diaryRow.table_pk_id || diaryRow.job_id || diaryRow.jobid) === String(jobRow.ID || jobRow.id);
      }
    },
    {
      from: "Jobs",
      to: "Properties",
      joinCondition: (jobRow: any, propRow: any) => {
        return String(jobRow.PropertyID || jobRow.property_id) === String(propRow.ID || propRow.id);
      }
    },
    {
      from: "Jobs",
      to: "Customers",
      joinCondition: (jobRow: any, custRow: any) => {
        // Try linking Job -> Customer directly
        return String(jobRow.CustomerId || jobRow.customer_id || jobRow.ContactID || jobRow.contact_id) === String(custRow.ID || custRow.id);
      }
    },
    {
        from: "Properties",
        to: "Customers",
        // Fallback: Property might link to Customer (Owner)
        joinCondition: (propRow: any, custRow: any) => {
            return String(propRow.CustomerID || propRow.customer_id) === String(custRow.ID || custRow.id);
        }
    }
  ]
};

export const REPORT_1_DEFINITIONS = {
  name: "Report 1 - Engineer Schedule",
  description: "Extracts open/ongoing jobs with future diary events.",
  requiredTables: ["Diaries", "Jobs", "Properties", "Customers"],
  columns: [
    { header: "Job Number", source: "Jobs.ID" }, // Or JobNumber if available
    { header: "Job Type", source: "Jobs.Description" }, // Often Description serves as type/summary
    { header: "Skills Required", source: "Jobs.Skills" }, // Might need distinct mapping
    { header: "Customer First Name", source: "Customers.FirstName" },
    { header: "Customer Surname", source: "Customers.Surname" },
    { header: "Address Line 1", source: "Properties.AddressLine1" },
    { header: "Postcode", source: "Properties.Postcode" },
    { header: "Parts Required", source: "Jobs.PartsRequired" }, // Derived or direct
    { header: "Appointment Locked", source: "Diaries.LockEvent" },
    { header: "Diary Date", source: "Diaries.FromDateTime" },
    { header: "Start Time", source: "Diaries.FromDateTime" },
    { header: "End Time", source: "Diaries.ToDateTime" },
    { header: "Duration (Mins)", source: "calculated" }
  ]
};

export const REPORT_2_DEFINITIONS = {
  name: "Report 2 - Users & Shifts",
  description: "Active Engineers/Users with their Skills, Shift Patterns, and Home Address.",
  requiredTables: ["Users", "Skills", "MappingSkills", "EngineerShifts", "ShiftSchedules", "Properties"],
  columns: [
    { header: "User ID", source: "Users.ID" },
    { header: "Title", source: "Users.Title" },
    { header: "First Name", source: "Users.FirstName" },
    { header: "Surname", source: "Users.Surname" },
    { header: "Shift Patterns", source: "Calculated from Shifts" },
    { header: "Skills", source: "Linked Skills" },
    { header: "Address Line 1", source: "Users.AddressLine1 OR Properties" },
    { header: "Postcode", source: "Users.Postcode OR Properties" }
  ]
};
