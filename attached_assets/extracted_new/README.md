# Keystone Commusoft Connector

Commusoft ↔ BigQuery integration used by **Keystone Dynamic Scheduler**.

## What this app does

- **Commusoft → BigQuery (raw truth)**  
  - `users_shifts` (engineers + shift pattern + skills CSV string)  
  - `engineer_schedule` (diary events + job metadata; `scheduled_minutes` is required and is the duration source of truth)
- **BigQuery `publish_queue` → Commusoft (outbox publisher)**  
  - Processes **only** rows where `status = "PENDING"`  
  - Claims rows by transitioning `PENDING → IN_PROGRESS` to prevent double-processing  
  - Applies:
    - `PUT /api/v1/diaryevents/{id}` (update existing diary event)
    - `POST /api/v1/diaryevents` (create **normal** diary event for Scheduler-generated `Break` / `Collect Parts`)

BigQuery destination is **fixed** (non-negotiable):
- Project: `aquila-479614`
- Dataset: `Commusoft_Scheduling` (exact casing)

## First run

After starting the app and signing in, open:
- `/setup`

It checks that:
- Commusoft auth secrets are present
- BigQuery service account JSON is present

Then go to:
- `/settings` to configure Commusoft base URL/auth mode
- `/connections` to run/schedule pipelines

Operational details live in:
- `OPERATIONS.md`

## Environment variables (minimum)

- Commusoft auth:
  - `COMMUSOFT_TOKEN` **or**
  - `COMMUSOFT_API_TOKEN` + `COMMUSOFT_USER_TOKEN` **or**
  - `COMMUSOFT_API_TOKEN` (or legacy `COMMUSOFT_TOKEN`) + `COMMUSOFT_PASSWORD` (app-token flow via `getToken`)
  - For app-token flow, also set `COMMUSOFT_USER` (or configure username in Settings) and optionally `COMMUSOFT_CLIENT_ID` (defaults to `14377`).
- BigQuery:
  - `BIGQUERY_SERVICE_ACCOUNT_JSON` (service account key JSON string) **or** `BIGQUERY_SERVICE_ACCOUNT_KEY`
  - Optional: `JOB_SKILLS_OVERRIDES_JSON` (see `OPERATIONS.md` for format)

## Commusoft API reference + auth flow

Docs (dev endpoint):
- `https://app.commusoft.co.uk/webservice_dev.php/api/doc/`
- `https://app.commusoft.co.uk/webservice_dev.php/api/doc?format=json`
- `https://app.commusoft.co.uk/webservice_dev.php/api/doc?format=openapi`
- `https://app.commusoft.co.uk/webservice_dev.php/api/doc?format=swagger`

Base URL (in Settings):
- `https://app.commusoft.co.uk/webservice_dev.php/api` (must include `/api`)

App-token mode (`authMode = "appToken"`) calls:
- `POST /api/v1/getToken` with JSON:
  - `clientId` (company id)
  - `username`
  - `password`
  - `applicationId` (your application token)

The returned **user token** is then appended to subsequent requests as a `token` query parameter.

404 troubleshooting:
- If you see `404` during token generation, it almost always means the Base URL is wrong (missing `/api`) or the app is calling the wrong path. The correct token URL is `${baseUrl}/v1/getToken`.

## Run locally

```bash
npm install
npm run dev
```
