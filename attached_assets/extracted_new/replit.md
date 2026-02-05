# Keystone Commusoft Connector (Replit)

This app is the Commusoft ↔ BigQuery integration used by **Keystone Dynamic Scheduler**:

- **Commusoft → BigQuery (raw truth tables)**
  - `users_shifts`
  - `engineer_schedule`
- **BigQuery `publish_queue` → Commusoft (outbox publisher)**
  - Processes **only** rows where `status = "PENDING"`
  - Claims rows by transitioning `PENDING → IN_PROGRESS`
  - Updates existing diary events (PUT) and creates normal diary events (POST) for Scheduler-generated:
    - `Break`
    - `Collect Parts` (defaults to location label “Office/Store Room”)

## Quick start

1. Set Replit Secrets:
   - Commusoft auth (choose one):
     - `COMMUSOFT_TOKEN` **or**
     - `COMMUSOFT_API_TOKEN` + `COMMUSOFT_USER_TOKEN` **or**
     - `COMMUSOFT_API_TOKEN` + `COMMUSOFT_PASSWORD` (app-token flow)
   - BigQuery:
     - `BIGQUERY_SERVICE_ACCOUNT_JSON` **or** `BIGQUERY_SERVICE_ACCOUNT_KEY`
2. Click **Run** (`npm run dev`)
3. Open:
   - `/setup` (first‑run checklist)
   - `/settings` (Commusoft base URL/auth mode)
   - `/connections` (run/schedule pipelines)

Operational details: `OPERATIONS.md`.

## Fixed BigQuery config (non‑negotiable)

- Project: `aquila-479614`
- Dataset: `Commusoft_Scheduling` (exact casing)

## Scheduling constraint

The `publishQueue` pipeline schedule must run on **30‑minute boundaries** (minute field: `0`, `30`, `0,30`, or `*/30`).

