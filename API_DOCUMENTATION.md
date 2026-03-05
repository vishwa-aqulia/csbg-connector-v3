# Keystone Commusoft Connector - API Documentation

**Base URL:** `http://localhost:5000`

All endpoints return JSON. No authentication headers are required for local/development access.

---

## Table of Contents

1. [Health Check](#1-health-check)
2. [Settings](#2-settings)
3. [Pipelines](#3-pipelines)
4. [Pipeline Runs](#4-pipeline-runs)
5. [Scheduler](#5-scheduler)
6. [Two-Way Sync](#6-two-way-sync)
7. [Engineers](#7-engineers)
8. [Diary Events](#8-diary-events)
9. [Alerts](#9-alerts)
10. [Reports](#10-reports)
11. [Commusoft Connection Testing](#11-commusoft-connection-testing)
12. [Google Drive](#12-google-drive)
13. [Postcodes](#13-postcodes)
14. [Sync](#14-sync)
15. [Documentation](#15-documentation)
16. [Debug Endpoints](#16-debug-endpoints)
17. [Opportunities](#17-opportunities)

---

## 1. Health Check

### `GET /api/health`

Quick liveness probe.

**Response:**
```json
{ "ok": true }
```

---

## 2. Settings

### `GET /api/settings`

Returns the full application configuration and secret availability flags.

**Response:**
```json
{
  "settings": {
    "commusoft": {
      "baseUrl": "https://app.commusoft.co.uk/webservice_dev.php/api/v1",
      "authMode": "appToken",
      "endpoints": {
        "users": "users",
        "engineerShifts": "Settings_EngineerShifts",
        "shiftSchedules": "Settings_ShiftSchedules",
        "mappingSkills": "MappingSkills",
        "skills": "Settings_Skills",
        "properties": "Properties",
        "diary": "v1/diaryevents"
      },
      "companyId": 14377,
      "username": "Matthews"
    },
    "bigquery": {
      "enabled": true,
      "projectId": "aquila-479614",
      "datasetId": "Commusoft_Scheduling"
    },
    "pipelines": { ... },
    "twoWaySync": { ... },
    "googleDrive": { ... }
  },
  "secrets": {
    "hasCommusoftToken": true,
    "hasCommusoftPassword": true,
    "hasCommusoftAuth": true,
    "hasBigQueryServiceAccountJson": true,
    "hasDatabaseUrl": true,
    "hasGoogleDriveCredentials": false
  }
}
```

---

### `PUT /api/settings`

Update application settings. Send a partial object; fields are merged with existing settings.

**Request Body:**
```json
{
  "commusoft": {
    "baseUrl": "https://app.commusoft.co.uk/webservice_dev.php/api/v1"
  },
  "bigquery": {
    "enabled": true
  }
}
```

**Response:**
```json
{
  "settings": { ... }
}
```

---

## 3. Pipelines

### `GET /api/pipelines`

List all available pipelines with their current schedule and status.

**Response:**
```json
{
  "pipelines": [
    {
      "id": "engineers",
      "name": "Users & Shifts",
      "description": "Active engineers from Commusoft API with addresses, skills, and shift patterns.",
      "direction": "one_way",
      "status": "ready",
      "schedule": {
        "pipelineId": "engineers",
        "enabled": true,
        "cron": "0 1 * * 0",
        "timezone": "Europe/London",
        "updatedAt": "2026-03-02T06:06:06.493Z",
        "nextRunAt": "2026-03-08T01:00:00.000Z",
        "lastRunAt": "2026-03-02T06:06:04.705Z"
      }
    },
    {
      "id": "diaryExtract",
      "name": "Engineer Schedule",
      "direction": "one_way",
      "schedule": { ... }
    },
    {
      "id": "publishQueue",
      "name": "Publish Queue",
      "direction": "two_way",
      "schedule": { ... }
    },
    {
      "id": "salesOpportunities",
      "name": "Sales Opportunities",
      "direction": "one_way",
      "schedule": { ... }
    },
    {
      "id": "customerData",
      "name": "Customer Data (AI Integration)",
      "direction": "one_way",
      "schedule": { ... }
    },
    {
      "id": "jobDescriptions",
      "name": "Job Descriptions + AI Phrases (AI Integration)",
      "direction": "one_way",
      "schedule": { ... }
    },
    {
      "id": "customerTypes",
      "name": "Customer Types (AI Integration)",
      "direction": "one_way",
      "schedule": { ... }
    }
  ]
}
```

**Valid Pipeline IDs:**

| ID | Name | Direction |
|---|---|---|
| `engineers` | Users & Shifts | one_way |
| `diaryExtract` | Engineer Schedule | one_way |
| `publishQueue` | Publish Queue | two_way |
| `salesOpportunities` | Sales Opportunities | one_way |
| `customerData` | Customer Data (AI Integration) | one_way |
| `jobDescriptions` | Job Descriptions + AI Phrases | one_way |
| `customerTypes` | Customer Types (AI Integration) | one_way |

---

### `PUT /api/pipelines/:id/schedule`

Enable, disable, or change the cron schedule for a pipeline.

**URL Parameters:**
- `:id` - Pipeline ID (see table above)

**Request Body:**
```json
{
  "enabled": true,
  "cron": "*/5 * * * *",
  "timezone": "Europe/London"
}
```

All three fields are required.

**Validation Rules:**
- `publishQueue` cron must use 5-minute or 30-minute boundaries. Accepted minute fields: `*/5`, `0`, `30`, `*/30`, `0,30`.

**Response:**
```json
{
  "schedule": {
    "pipelineId": "publishQueue",
    "enabled": true,
    "cron": "*/5 * * * *",
    "timezone": "Europe/London",
    "updatedAt": "2026-03-02T07:36:43.668Z",
    "nextRunAt": "2026-03-02T07:40:00.000Z",
    "lastRunAt": "2026-02-09T13:25:35.847Z"
  }
}
```

**Example - Enable publishQueue:**
```
PUT /api/pipelines/publishQueue/schedule
Content-Type: application/json

{
  "enabled": true,
  "cron": "*/5 * * * *",
  "timezone": "Europe/London"
}
```

**Example - Disable a pipeline:**
```
PUT /api/pipelines/engineers/schedule
Content-Type: application/json

{
  "enabled": false,
  "cron": "0 3 * * *",
  "timezone": "Europe/London"
}
```

---

### `POST /api/pipelines/:id/run`

Manually trigger a pipeline run immediately.

**URL Parameters:**
- `:id` - Pipeline ID

**Request Body:** None required.

**Response (success):**
```json
{
  "runId": "463212c9-9454-4150-8a7a-bb8123131fdc",
  "rowsExtracted": 0,
  "rowsLoaded": 0,
  "message": "No publish_queue rows in PENDING (limit 50)."
}
```

**Response (already running):**
```json
HTTP 409
{
  "error": "Pipeline 'publishQueue' is already running"
}
```

**Response (error):**
```json
HTTP 500
{
  "error": "BigQuery not enabled – cannot process publish_queue.",
  "runId": "abc-123"
}
```

---

### `POST /api/pipelines/:id/preview`

Preview what a pipeline run would extract without writing to BigQuery.

**URL Parameters:**
- `:id` - Pipeline ID

**Request Body (optional):**
```json
{
  "fromDate": "2026-01-01",
  "toDate": "2026-03-01",
  "previewLimit": 10
}
```

**Response:** Varies by pipeline. Returns a preview of the data that would be extracted.

---

## 4. Pipeline Runs

### `GET /api/runs`

List recent pipeline run history.

**Query Parameters:**
- `limit` (optional, default: 50, max: 200)

**Response:**
```json
{
  "runs": [
    {
      "runId": "5e509cf3-a1a4-4b25-9e72-0034d3466f36",
      "pipelineId": "publishQueue",
      "startedAt": "2026-03-02T07:40:49.938Z",
      "finishedAt": "2026-03-02T07:42:20.067Z",
      "status": "success",
      "rowsExtracted": 8,
      "rowsLoaded": 8,
      "message": "publish_queue processed: fetched=8, claimed=8, acked=8, errored=0, skipped=0"
    },
    {
      "runId": "bc37b665-2221-487b-b5fe-a1679db47465",
      "pipelineId": "engineers",
      "startedAt": "2026-03-02T06:05:46.024Z",
      "finishedAt": "2026-03-02T06:06:04.705Z",
      "status": "success",
      "rowsExtracted": 12,
      "rowsLoaded": 12,
      "message": "Extracted 12 engineers with shifts"
    }
  ]
}
```

**Run Status Values:** `running`, `success`, `failed`, `skipped`

---

## 5. Scheduler

### `POST /api/scheduler/tick`

Trigger the internal scheduler to check all enabled pipeline schedules and run any that are due. This is called automatically every 60 seconds by the internal scheduler.

**Request Body:** None required.

**Response:**
```json
{
  "triggered": [
    {
      "pipelineId": "publishQueue",
      "runId": "5e509cf3-...",
      "status": "success"
    }
  ]
}
```

If nothing is due:
```json
{
  "triggered": []
}
```

---

## 6. Two-Way Sync

### `GET /api/two-way-sync/status`

Get the current two-way sync configuration and readiness status.

**Response:**
```json
{
  "canSync": false,
  "reason": "Two-way sync is disabled",
  "safetyLock": true,
  "settings": {
    "enabled": false,
    "safetyLock": true,
    "diaryEvents": {
      "enabled": false,
      "syncBackTimes": false,
      "syncBackEngineer": false
    }
  }
}
```

---

### `PUT /api/two-way-sync/settings`

Update two-way sync settings. All fields are optional; unspecified fields keep their current value.

**Request Body:**
```json
{
  "enabled": true,
  "safetyLock": false,
  "diaryEvents": {
    "enabled": true,
    "syncBackTimes": true,
    "syncBackEngineer": true
  }
}
```

**Response:**
```json
{
  "success": true,
  "twoWaySync": { ... },
  "status": {
    "canSync": true,
    "reason": null,
    "safetyLock": false
  }
}
```

---

### `POST /api/two-way-sync/preview`

Dry-run the two-way sync. Shows what changes would be pushed to Commusoft without actually applying them.

**Request Body:** None required.

**Response:** Varies. Returns a list of proposed changes with details.

---

### `POST /api/two-way-sync/run`

Execute the two-way sync. Pushes pending changes from BigQuery back to Commusoft.

**Request Body:** None required.

**Response (blocked by safety lock):**
```json
HTTP 403
{
  "error": "Safety lock is active. Disable it in settings first.",
  "safetyLockActive": true
}
```

**Response (success):** Returns details of applied changes.

---

## 7. Engineers

### `GET /api/engineers`

List all active engineers from Commusoft (those who appear on diary, are not suspended or deleted).

**Response:**
```json
[
  { "id": 101, "name": "John Smith" },
  { "id": 102, "name": "Jane Doe" },
  { "id": 103, "name": "Bob Williams" }
]
```

---

## 8. Diary Events

### `GET /api/diary-event-by-job/:jobId`

Look up a diary event by its Commusoft job ID.

**URL Parameters:**
- `:jobId` - Numeric Commusoft job ID

**Response:**
```json
{
  "found": true,
  "diary_id": 45678,
  "job_id": 12345,
  "event": {
    "description": "Boiler Service",
    "event_start": "2026-03-05 09:00:00",
    "event_end": "2026-03-05 10:30:00",
    "resourceId": 101,
    ...
  }
}
```

---

### `POST /api/diary-event-by-job/:diaryId/push`

Push an update to an existing Commusoft diary event. This calls `PUT /diaryevents/{id}` on the Commusoft API.

**URL Parameters:**
- `:diaryId` - Numeric Commusoft diary event ID

**Request Body:**
```json
{
  "engineer_id": 101,
  "start": "2026-03-05 09:00:00",
  "end": "2026-03-05 10:30:00",
  "description": "Boiler Service"
}
```

| Field | Required | Description |
|---|---|---|
| `engineer_id` | Yes | Target engineer's Commusoft user ID |
| `start` | Yes | New start time (`YYYY-MM-DD HH:mm:ss`) |
| `end` | Yes | New end time (`YYYY-MM-DD HH:mm:ss`) |
| `description` | No | Event description (defaults to "Service") |

**Response (success):**
```json
{
  "success": true,
  "diary_id": 45678,
  "updated": {
    "data[description]": "Boiler Service",
    "data[event_start]": "2026-03-05 09:00:00",
    "data[event_end]": "2026-03-05 10:30:00",
    "data[resourceId]": 101,
    "data[uuid]": "45678"
  },
  "response": { "success": true }
}
```

---

### `POST /api/test-put-event`

Low-level test endpoint for updating a Commusoft diary event via PUT. Useful for testing field combinations.

**Request Body:**
```json
{
  "id": 45678,
  "start": "2026-03-05 09:00:00",
  "end": "2026-03-05 10:30:00",
  "description": "Boiler Service",
  "resourceId": 101
}
```

| Field | Required | Description |
|---|---|---|
| `id` or `uuid` | Yes | Diary event numeric ID |
| `start` or `event_start` | No | New start time |
| `end` or `event_end` | No | New end time |
| `description` | No | Event description |
| `resourceId` | No | Engineer ID to reassign to |

**Response:**
```json
{
  "input": { "id": 45678, "start": "...", "end": "...", "description": "...", "resourceId": 101 },
  "payload": { "data[description]": "...", "data[event_start]": "...", ... },
  "response": { "success": true }
}
```

---

## 9. Alerts

### `GET /api/alerts`

List data alerts stored in PostgreSQL.

**Query Parameters:**
- `status` (optional, default: `"pending"`) - Filter by status. Use `"all"` for all alerts.
- `limit` (optional, default: 50, max: 100)

**Response:**
```json
{
  "alerts": [
    {
      "id": "uuid-here",
      "type": "missing_postcode",
      "message": "Engineer 101 has no postcode",
      "status": "pending",
      "createdAt": "2026-03-01T10:00:00.000Z"
    }
  ]
}
```

---

### `PUT /api/alerts/:id/resolve`

Mark an alert as resolved.

**URL Parameters:**
- `:id` - Alert UUID

**Response:**
```json
{ "success": true }
```

---

## 10. Reports

### `GET /api/reports/engineer-schedule`

Generate the engineer schedule report from BigQuery data.

**Response:** Report data (engineer assignments, schedules, shifts).

---

### `GET /api/reports/users-shifts`

Generate the users and shifts report.

**Response:** Report data (engineer profiles, shift patterns).

---

### `POST /api/reports/:reportName/export-to-bigquery`

Export a generated report back to BigQuery.

**URL Parameters:**
- `:reportName` - `"engineer-schedule"` or `"users-shifts"`

**Response:**
```json
{ "success": true, "message": "Exported to BigQuery" }
```

---

## 11. Commusoft Connection Testing

### `POST /api/test-commusoft`

Test the Commusoft API connection using current settings and credentials.

**Request Body:** None required.

**Response (success):**
```json
{
  "success": true,
  "message": "Connected to Commusoft API",
  "sampleData": [ ... ]
}
```

**Response (failure):**
```json
{
  "success": false,
  "error": "Failed to connect: 401 Unauthorized"
}
```

---

### `POST /api/probe-commusoft`

Probe a specific Commusoft API endpoint to check if it exists and returns data.

**Request Body:**
```json
{
  "endpoint": "users"
}
```

**Response:**
```json
{
  "success": true,
  "endpoint": "users",
  "recordCount": 25,
  "headers": ["ID", "Name", "Surname", "Email"],
  "sample": [ ... ]
}
```

---

### `GET /api/commusoft-api-gap-report`

Returns the API Gap Report document showing known Commusoft API limitations and workarounds.

**Response:** Markdown content of the gap report.

---

## 12. Google Drive

### `POST /api/google-drive/test`

Test the Google Drive connection by listing files in the configured folder.

**Request Body (optional):**
```json
{
  "folderId": "1ABCdef_google_drive_folder_id"
}
```

If no `folderId` is provided, uses the folder ID from saved settings.

**Response (success):**
```json
{
  "success": true,
  "filesFound": ["engineers.csv", "shifts.csv", "skills.csv", "shift_schedules.csv"],
  "folderId": "1ABCdef..."
}
```

---

## 13. Postcodes

### `GET /api/discover-postcodes`

Scan Commusoft API endpoints to discover which ones contain postcode fields.

**Response:**
```json
{
  "success": true,
  "totalChecked": 15,
  "endpointsWithPostcodes": [
    {
      "endpoint": "users",
      "postcodeFields": ["Postcode"]
    }
  ],
  "allResults": [ ... ]
}
```

---

### `POST /api/fill-missing-postcodes`

Geocode missing postcodes for engineers using the postcodes.io service.

**Request Body:** None required.

**Response:**
```json
{
  "results": [
    { "id": 101, "name": "John Smith", "address": "123 High St, London", "postcode": "SW1A 1AA" }
  ],
  "updated": 3,
  "total": 5
}
```

---

## 14. Sync

### `POST /api/sync/users`

Sync Commusoft users to the local PostgreSQL database.

**Request Body:** None required.

**Response:**
```json
{
  "success": true,
  "synced": 25,
  "message": "Synced 25 users from Commusoft API"
}
```

---

## 15. Documentation

### `GET /api/documentation`

Get the full documentation index for all pipelines.

**Response:** JSON object with documentation metadata and links for all pipelines.

---

### `GET /api/pipelines/:id/documentation`

Get detailed documentation for a specific pipeline including schema, configuration, and data flow.

**URL Parameters:**
- `:id` - Pipeline ID

**Response:** Detailed pipeline documentation object.

---

## 16. Debug Endpoints

These endpoints are for development and troubleshooting. They call the Commusoft API directly and return raw data.

### `GET /api/debug/raw-diary-event`

Fetch raw diary events from Commusoft.

**Query Parameters:**
- `fromdate` (default: `"2026-01-05"`)
- `todate` (default: `"2026-01-12"`)

---

### `GET /api/debug/raw-job`

Fetch raw job data from a Commusoft job ID.

**Query Parameters:**
- `jobId` (required)

---

### `GET /api/debug/job-skills`

Inspect skill resolution for a specific job.

**Query Parameters:**
- `jobId` (required)

---

### `GET /api/debug/job-descriptions`

Fetch raw job descriptions from Commusoft.

---

### `GET /api/debug/verify-pipeline`

Verify that all pipeline dependencies are configured and reachable.

---

### `GET /api/debug/smoke-test`

Run a comprehensive smoke test across all configured services (Commusoft API, BigQuery, PostgreSQL).

---

### `GET /api/debug/diary-diagnostics`

Detailed diagnostic of diary event data including type counts, field presence, and data quality.

---

### `GET /api/debug/skill-resolution/:diaryEventId`

Trace the full skill resolution logic for a specific diary event.

**URL Parameters:**
- `:diaryEventId` - Numeric diary event ID

---

### `GET /api/debug/diaryevents`

Fetch diary events with optional filtering.

**Query Parameters:**
- `fromdate` (optional)
- `todate` (optional)
- `limit` (optional, default: 50)

---

### `GET /api/debug/job-details`

Get detailed job information from Commusoft.

**Query Parameters:**
- `jobId` (required)

---

### `GET /api/debug/parts-endpoints`

Discover available parts-related endpoints in Commusoft.

---

### `GET /api/debug/test-parts`

Test parts data retrieval from Commusoft.

**Query Parameters:**
- `jobId` (required)

---

### `GET /api/debug/endpoints`

List all known Commusoft API endpoints with availability status.

---

### `GET /api/debug/sample-job/:jobId`

Get a full sample of all data available for a specific job across multiple endpoints.

**URL Parameters:**
- `:jobId` - Numeric job ID

---

### `GET /api/debug/sales/endpoints`

Discover available sales-related Commusoft API endpoints.

---

### `GET /api/debug/sales/sample`

Fetch sample sales data for inspection.

**Query Parameters:**
- `limit` (optional)

---

## Postman Collection Setup Guide

### Step 1: Create Environment

Create a Postman Environment called **"Keystone Local"** with these variables:

| Variable | Value |
|---|---|
| `base_url` | `http://localhost:5000` |

### Step 2: Import Requests

For each endpoint, set the URL as `{{base_url}}/api/...` and set the method and body as documented above.

### Step 3: Recommended Test Sequence

Follow this order to verify the full system:

```
1. GET  {{base_url}}/api/health
   → Confirm server is running

2. GET  {{base_url}}/api/settings
   → Verify Commusoft + BigQuery credentials are present

3. POST {{base_url}}/api/test-commusoft
   → Verify Commusoft API connection works

4. GET  {{base_url}}/api/pipelines
   → List all pipelines and their schedules

5. POST {{base_url}}/api/pipelines/engineers/run
   → Run the engineers pipeline manually

6. GET  {{base_url}}/api/runs?limit=5
   → Check recent pipeline run results

7. PUT  {{base_url}}/api/pipelines/publishQueue/schedule
   Body: { "enabled": true, "cron": "*/5 * * * *", "timezone": "Europe/London" }
   → Enable the publish queue

8. POST {{base_url}}/api/scheduler/tick
   → Force a scheduler tick to trigger due pipelines

9. GET  {{base_url}}/api/engineers
   → List active engineers from Commusoft

10. GET  {{base_url}}/api/two-way-sync/status
    → Check two-way sync readiness

11. POST {{base_url}}/api/two-way-sync/preview
    → Preview pending two-way sync changes

12. GET  {{base_url}}/api/debug/smoke-test
    → Full system smoke test
```

### Step 4: Common Headers

For all `PUT` and `POST` requests with a body, set:

```
Content-Type: application/json
```

### Step 5: Error Responses

All endpoints follow a consistent error format:

```json
HTTP 400/403/409/500
{
  "error": "Human-readable error message"
}
```

| Status Code | Meaning |
|---|---|
| `200` | Success |
| `400` | Bad request (missing/invalid parameters) |
| `403` | Forbidden (safety lock active, etc.) |
| `409` | Conflict (pipeline already running) |
| `500` | Internal server error |

---

## 17. Opportunities

### `POST /api/opportunities/create`

Creates a new customer and sales opportunity in Commusoft from external callers (e.g., AI receptionist).

**Known Issue:** Commusoft's `POST /customers/{typeId}` API consistently returns a `400 Validation Failed` error (`"UUID cannot be Blank"`) regardless of payload format. This appears to be a Commusoft API limitation or permission issue that requires Commusoft support intervention. The endpoint is fully implemented and will work once the upstream API issue is resolved.

**Request Body:**
```json
{
  "firstName": "John",
  "lastName": "Smith",
  "phone": "+447700900123",
  "email": "john@example.com",
  "postcode": "WA1 2AB",
  "addressLine1": "123 Main St",
  "town": "Warrington",
  "customerTypeId": 1
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `firstName` | string | Yes | Customer first name |
| `lastName` | string | No | Customer last name |
| `phone` | string | Yes | Phone number (E.164 format preferred) |
| `email` | string | No | Email address |
| `postcode` | string | Yes | UK postcode |
| `addressLine1` | string | No | Address line 1 (defaults to "Unknown") |
| `town` | string | No | Town/city (defaults to "Unknown") |
| `customerTypeId` | number | No | Commusoft customer type ID (defaults to 1) |

**Success Response (200):**
```json
{
  "success": true,
  "customerId": 12345,
  "opportunityId": 67890,
  "message": "Customer and opportunity created successfully"
}
```

**Error Response (400/500):**
```json
{
  "success": false,
  "error": "Description of the error",
  "commusoftResponse": { ... }
}
```
