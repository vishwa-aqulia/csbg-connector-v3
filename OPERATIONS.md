# Keystone Commusoft Connector — Operations

This repo provides the **Commusoft → BigQuery ingestion** plus the **BigQuery publish_queue → Commusoft** outbox processor used by *Keystone Dynamic Scheduler*.

## First-run

On first launch, the UI will open a simple checklist at:

- `/setup`

Use it to confirm your secrets are present, configure Commusoft settings, then go to `/connections` to run and schedule pipelines.

## What it does

### One-way (Commusoft → BigQuery)
Pipelines that extract operational “truth” from Commusoft into BigQuery:

- **Users & Shifts** (`engineers` pipeline)  
  Writes to: `aquila-479614.Commusoft_Scheduling.users_shifts`

- **Engineer Schedule** (`diaryExtract` pipeline)  
  Writes to: `aquila-479614.Commusoft_Scheduling.engineer_schedule`

### Two-way (BigQuery → Commusoft)
Pipeline that applies Scheduler publish actions back into Commusoft:

- **Publish Queue** (`publishQueue` pipeline)  
  Reads: `aquila-479614.Commusoft_Scheduling.publish_queue`  
  Processes only: `status = "PENDING"`  
  Writes back status updates: `IN_PROGRESS` → `ACKED` or `PENDING`/`ERROR`

This pipeline supports:
- **Update existing diary events** (PUT)
- **Create normal diary events** (POST) — used for Scheduler-generated:
  - **Break**
  - **Collect Parts** (includes location in description; defaults to “Office/Store Room”)

> “Do Not Book” is **not** created by the Scheduler. It originates in Commusoft and is extracted via `diaryExtract`.

---

## Commusoft API endpoints used

> Base URL default: `https://app.commusoft.co.uk/webservice_dev.php/api`

### Diary events (required)
- **Update diary event**  
  `PUT /api/v1/diaryevents/{id}`

  Required payload keys:
  - `data[description]`
  - `data[event_start]`
  - `data[event_end]`
  - `data[allDay]` (use `"false"` unless you intentionally set `am/pm/fullday`)
  - `data[resourceId]` (engineer/user id)
  - `data[uuid]` (connector uses the numeric diary id for updates)

- **Create diary event (normal)**  
  `POST /api/v1/diaryevents`

  Required payload keys:
  - `data[eventType]` = `"normal"`
  - `data[description]`
  - `data[engineer_notes]` (may be empty string)
  - `data[event_start]`
  - `data[event_end]`
  - `data[allDay]` = `"false"`
  - `data[resourceId]`
  - `data[uuid]` (connector uses `publish_queue.queue_id` by default for idempotency)

Payloads are sent as **x-www-form-urlencoded** (Commusoft supports both JSON and form-encoded for these endpoints; this repo uses form-encoded as it’s the most consistently compatible).

---

## BigQuery configuration

Default target:
- Project: `aquila-479614`
- Dataset: `Commusoft_Scheduling`

Key tables:
- `users_shifts` — engineers + shifts + skills string
- `engineer_schedule` — diary rows (jobs + normal events) with:
  - `from_datetime`, `to_datetime`
  - `scheduled_minutes` (**source of truth duration; required** — the pipeline will fail if missing)
  - `job_skills` (comma-separated; empty means no requirement)
  - `locked` (0–3; passed through as-is)
- `publish_queue` — outbox rows written by the Scheduler and processed by this Connector

---

## publish_queue contract (minimum fields)

The Scheduler is expected to write rows with (at least):

- `queue_id` (STRING, UUID)
- `job_id` (STRING; numeric diary event id for updates, synthetic id for created normal events)
- `change_type` (STRING)
- `to_engineer_id` (STRING/INT)
- `to_start_time` (TIMESTAMP)
- `payload_json` (STRING; optional additional data)
- `status` (STRING: `PENDING_APPROVAL` | `PENDING` | `IN_PROGRESS` | `ACKED` | `ERROR`)
- `attempts` (INT)
- `last_error` (STRING)
- `created_at`, `updated_at` (TIMESTAMP)

Connector processing rule:
- Only rows with `status = "PENDING"` are processed.

---

## Scheduling (how pipelines run automatically)

This app has an internal scheduler loop that calls:
- `POST /api/scheduler/tick` once per minute (internal timer)

Each pipeline has a cron schedule stored in the control store. You can change schedules from the UI (Connections → Pipelines).

### Important: Publish Queue schedule is restricted
`publishQueue` schedule must run on **30-minute boundaries**.
Valid minute fields:
- `0`
- `30`
- `0,30`
- `*/30`

---

## Environment variables

### Commusoft auth
Supported modes:
- Query token mode: `COMMUSOFT_TOKEN` (legacy)  
- Header mode: `COMMUSOFT_API_TOKEN` + `COMMUSOFT_USER_TOKEN`
- App token mode (auto-generate user token): `COMMUSOFT_API_TOKEN` **or** legacy `COMMUSOFT_TOKEN` + `COMMUSOFT_PASSWORD`
  - Also provide `COMMUSOFT_USER` (or set username in Settings) and optionally `COMMUSOFT_CLIENT_ID` (defaults to `14377`).

### BigQuery auth
- `BIGQUERY_SERVICE_ACCOUNT_JSON` **or** `BIGQUERY_SERVICE_ACCOUNT_KEY` — full service-account JSON key as a single JSON string (Replit Secrets).

### Publish Queue processing (optional tuning)
- `PUBLISH_QUEUE_BATCH_SIZE` (default: `50`)
- `PUBLISH_QUEUE_MAX_ATTEMPTS` (default: `5`)
- `BREAK_DURATION_MINUTES` (default: `30`)
- `COLLECT_PARTS_DURATION_MINUTES` (default: `15`)
- `PARTS_LOCATION_LABEL` (default: `Office/Store Room`)

### Diary extract (optional)
- `JOB_SKILLS_OVERRIDES_JSON` — override `engineer_schedule.job_skills` when Commusoft mappings are incomplete.  
  Format: `{"jobId":{"123":"Gas Safe,Electrical"},"jobDescriptionId":{"45":["Plumbing","Electrical"]}}`

### Optional CSV enrichment (drop files in `.data/`)

These CSVs are optional but recommended to fill gaps where Commusoft API responses are incomplete.

**users_shifts enrichment**
- `.data/Users.csv`
  - `Postcode` → `users_shifts.postcode`
  - Optional `Latitude`/`Longitude` → `users_shifts.latitude` / `users_shifts.longitude`
  - Optional `SettingsEngineerShiftId` (or similar) → shift schedule lookup
- `.data/Settings_ShiftSchedules.csv`
  - Used to populate `mon_start`/`mon_end` … `sun_start`/`sun_end` for each engineer shift.

If lat/long are not provided in `Users.csv`, the connector geocodes from postcode via postcodes.io (enabled by default). Disable with:
- `ENABLE_GEOCODING=false`

**engineer_schedule.job_skills enrichment**
- `.data/JobSkillsLookup.csv` (simple mapping you control)
  - Headers: `job_description,job_skills`
  - Matches on job description text and sets `engineer_schedule.job_skills` to the provided CSV skills string.
  - If `job_skills` contains commas (multiple skills), quote it like `"Gas Safe, Plumbing"`.

---

## Local run

```bash
npm install
npm run dev
```

Then open the web UI (Vite dev server is configured in the repo; the backend runs via `tsx`).

---

## Operational notes

- The Connector **never** processes `PENDING_APPROVAL` publish_queue rows.  
  That approval step must be done elsewhere (Scheduler UI / admin operation).
- Updates are performed as **PUT** and are therefore idempotent by design.
- Creates are made idempotent using a stable UUID (defaults to `queue_id`).
- Time formatting: the Connector sends diary event times in `Europe/London` as `YYYY-MM-DD HH:mm:ss`.
