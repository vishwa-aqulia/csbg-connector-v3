# Keystone Dynamic Scheduler — Complete System Guide

## System Overview

Two apps work together to optimise field service scheduling:

- **CS_BG Connector** — Pulls data from Commusoft into BigQuery, and pushes scheduling decisions back into Commusoft
- **Keystone Suite** — Reads the BigQuery data, runs the scheduling brain, and writes decisions to a shared queue

The data flows like this:

```
Commusoft CRM
    ↓ (Engineers + Diary Extract pipelines)
Google BigQuery (users_shifts + engineer_schedule tables)
    ↓ (Scheduler reads these)
Keystone Suite Dynamic Scheduler
    ↓ (Scheduler writes decisions)
Google BigQuery (publish_queue table)
    ↓ (Publish Queue pipeline reads these)
CS_BG Connector
    ↓ (Creates/updates diary events)
Commusoft CRM
```

---

## What Was Built

### CS_BG Connector — Changes Made

1. **CSV Parsing Fix** — Fixed handling of quoted fields in CSV files so skills like "Oil Work, Oil Service" parse correctly instead of splitting on the comma.

2. **Diary Extract Pipeline** — Processes 370+ diary events, enriches them with job details, customer geocoded coordinates, engineer skills, job skills, and lock levels. Writes to the `engineer_schedule` table in BigQuery.

3. **Publish Queue Pipeline** — New pipeline that reads `PENDING` scheduling decisions from BigQuery and pushes them into Commusoft. Supports four operation types:
   - `update` — Moves or reassigns an existing diary event
   - `create_break` — Creates a break event (default 30 min)
   - `create_collect_parts` — Creates a parts collection event (default 15 min)
   - `create` — Creates a generic diary event
   
   Includes retry logic (up to 5 attempts with exponential backoff) and handles BigQuery streaming buffer delays gracefully.

4. **Publish Queue Table** — Auto-creates the `publish_queue` table in BigQuery with 15 columns (queue_id, run_id, schedule_date, job_id, change_type, from_engineer_id, to_engineer_id, from_start_time, to_start_time, payload_json, status, attempts, last_error, created_at, updated_at).

### Keystone Suite — Changes Made

1. **Availability Engine** — Parses engineer shift times by day of week, calculates free time slots with travel time buffers between jobs.

2. **Scoring Engine** — Ranks engineer-to-job matches using priority order: Safety (gas/oil skill match) > Travel distance > Time window fit > Workload balance > Gap minimisation.

3. **Orchestrator** — Reads engineers and diary events from BigQuery, runs the scoring logic, generates optimised scheduling decisions, and writes them to the publish queue.

4. **Lock Level Enforcement**:
   - Lock 0 (free): Can change both engineer and time
   - Lock 1 (time-locked): Can change engineer only, keeps original time
   - Lock 2 (engineer-locked): Can change time only, keeps original engineer
   - Lock 3 (fully locked): Never touched

5. **Admin UI** — Available at `/scheduler` with date picker, preview mode, run trigger, and queue monitor showing all decisions and their statuses.

---

## How to Use — Step by Step

### Step 1: Extract Fresh Data (CS_BG Connector)

Before running the scheduler, you need up-to-date data in BigQuery.

1. Open the CS_BG Connector app
2. Go to the **Pipelines** page
3. Run the **Engineers** pipeline — this pulls engineer profiles, shift schedules, skills, and geocoded postcodes into the `users_shifts` table
4. Run the **Diary Extract** pipeline — this pulls all future diary events, customer details, job skills, and lock levels into the `engineer_schedule` table
5. Wait for both to complete (check the logs for success)

### Step 2: Preview the Schedule (Keystone Suite)

1. Open the Keystone Suite app
2. Go to `/scheduler`
3. Pick a date that has diary events (a future working day)
4. Click **Preview** — this shows what the scheduler would do WITHOUT writing anything
5. Review the results:
   - Job reassignments (which engineer, why, travel distance saved)
   - Auto-scheduled breaks (for engineers working 6+ hours without one)
6. If the preview looks wrong, don't proceed — check the data first

### Step 3: Run the Scheduler (Keystone Suite)

1. On the same `/scheduler` page, click **Run Scheduler**
2. This writes all decisions as `PENDING` rows to the `publish_queue` table in BigQuery
3. The Queue Monitor section at the bottom will show all 18 rows with status `PENDING`

### Step 4: Process the Queue (CS_BG Connector)

1. **Wait approximately 30 minutes** — BigQuery needs time to move newly inserted rows out of its streaming buffer before they can be updated
2. Go back to the CS_BG Connector app
3. Go to the **Pipelines** page
4. Run the **Publish Queue** pipeline manually, OR just wait for the automatic 30-minute schedule
5. Check the results:
   - **ACKED** = Successfully pushed to Commusoft
   - **ERROR** = Failed (check the error message; it will retry automatically up to 5 times)
   - **Skipped (streaming buffer)** = Rows still in buffer, will be picked up on the next run

### Step 5: Verify in Commusoft

1. Log into Commusoft
2. Open the diary/schedule for the date you ran the scheduler on
3. You should see:
   - Jobs moved to different engineers or times (from reassignments)
   - New break events added for engineers who needed them

---

## Pipeline Schedule Reference

| Pipeline | Purpose | Default Schedule | App |
|----------|---------|-----------------|-----|
| Engineers | Commusoft → BigQuery (engineer data) | Daily at 3:00 AM | CS_BG Connector |
| Diary Extract | Commusoft → BigQuery (diary events) | Every hour | CS_BG Connector |
| Publish Queue | BigQuery → Commusoft (scheduler decisions) | Every 30 minutes | CS_BG Connector |
| Sales | Commusoft → BigQuery (sales data) | Daily at 3:00 AM | CS_BG Connector |

To enable/disable or change schedules: Go to the Pipelines page in the CS_BG Connector and toggle each pipeline on/off or edit the cron expression.

---

## BigQuery Tables Reference

All tables are in project `aquila-479614`, dataset `Commusoft_Scheduling`.

| Table | Purpose | Key Columns |
|-------|---------|-------------|
| `users_shifts` | Engineers with skills and shift times | engineer_id, skills, mon_start/end through sun_start/end, latitude, longitude |
| `engineer_schedule` | Diary events with full job details | diary_id, engineer_id, from/to_datetime, job_skills, locked, customer_postcode |
| `publish_queue` | Scheduling decisions waiting to be processed | queue_id, change_type, to_engineer_id, to_start_time, status |
| `sales_data` | Sales and job profit data | (sales pipeline output) |

---

## Important Notes

- **Always run Engineers + Diary Extract BEFORE running the scheduler** — the scheduler needs current data to make good decisions
- **The 30-minute delay after writing to publish_queue is normal** — this is a BigQuery limitation, not a bug
- **Preview mode is safe** — it never writes anything, use it to check before committing
- **Lock levels are respected automatically** — the scheduler will never touch fully locked events (lock 3)
- **Retry logic handles temporary failures** — if Commusoft is briefly unavailable, the pipeline retries with increasing wait times (0, 30, 60, 120, 240 minutes between attempts)
- **Each scheduler run gets a unique run_id** — you can track which decisions came from the same run in the queue monitor

---

## Troubleshooting

| Problem | Cause | Solution |
|---------|-------|----------|
| 0 decisions generated | All events may be locked, or schedule is already optimal | Check lock levels in the data; try a different date |
| Streaming buffer error | Rows were just written to BigQuery | Wait 30 minutes and run the pipeline again |
| Commusoft PUT/POST failed | API rate limit or authentication issue | Pipeline will retry automatically; check Commusoft credentials if persistent |
| Missing skills data | CSV file not loaded or parsing error | Re-run the Engineers pipeline; check CSV files in the .data folder |
| No engineers available | Shift times don't match the selected day | Verify shift data in BigQuery; engineers without shift times for that day are skipped |
