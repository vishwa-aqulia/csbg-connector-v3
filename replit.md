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
    - `Collect Parts` (defaults to location label "Office/Store Room")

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
   - `/setup` (first-run checklist)
   - `/settings` (Commusoft base URL/auth mode)
   - `/connections` (run/schedule pipelines)

Operational details: `OPERATIONS.md`.

## Fixed BigQuery config (non-negotiable)

- Project: `aquila-479614`
- Dataset: `Commusoft_Scheduling` (exact casing)

## Scheduling constraint

The `publishQueue` pipeline schedule must run on **30-minute boundaries** (minute field: `0`, `30`, `0,30`, or `*/30`).

## User Preferences
Preferred communication style: Simple, everyday language.

## System Architecture

### Overall Design
The application is a full-stack TypeScript project utilizing a React frontend and a Node.js/Express backend. Data persistence leverages PostgreSQL and Google BigQuery, with a focus on API-first data integration with Commusoft.

### Frontend
- **Framework**: React 18 with TypeScript.
- **Routing**: Wouter for lightweight navigation.
- **State Management**: TanStack React Query handles server state.
- **UI Components**: shadcn/ui built on Radix UI, styled with Tailwind CSS v4.
- **Build**: Vite with Replit integration.
- **Structure**: Page-based architecture (Reports, Connections, Logs, Settings) with component organization following shadcn/ui patterns.

### Backend
- **Runtime**: Node.js with Express.
- **Language**: TypeScript (compiled with tsx).
- **Database ORM**: Drizzle ORM with PostgreSQL.
- **API**: RESTful endpoints under `/api/*`.
- **Core Modules**:
    - `server/routes.ts`: Defines API endpoints.
    - `server/pipelines/`: Contains pipeline implementations (engineers, diary, sales).
    - `server/lib/`: Houses shared utilities like Commusoft and BigQuery clients, and settings/control stores.

### Data Storage
- **PostgreSQL**: Stores user authentication, cached Commusoft data (users, shifts, skills, diaries), and sync logs.
- **File-based Storage (`.data/`)**: Used for application configuration (`crm_link_settings.json`) and pipeline scheduling state (`pipeline_schedules.json`), serving as a fallback.
- **Google BigQuery**: Primary destination for extracted Commusoft data, pipeline schedules, and run logs.

### Data Pipelines
The application features pipelines for Engineers, Diary Extracts, and Sales Opportunities, operating in **API-FIRST** mode with documented workarounds for API gaps.

- **Engineers Pipeline**: Extracts active engineers' profiles, shifts, and skills.
    - **Mode**: API-FIRST with fallbacks
    - **Skills from API**: Uses `/skills` and `/skills/{id}/users` endpoints to fetch skill assignments.
    - **Shift Schedule Times**: Dual-source approach:
      1. Manual mapping table (`MANUAL_SHIFT_SCHEDULES` in engineers.ts) - priority source
      2. CSV fallback from `Settings_ShiftSchedules.csv` in `.data/` directory
    - **Shift ID/Name from API**: The `/users/{id}` endpoint returns `settingsengineershiftid` with shift ID and name.
    - **Engineer Coordinates**: Optional geocoding via postcodes.io (enabled by default; set `ENABLE_GEOCODING=false` to disable).
    - **API Gaps**: Shift schedule times and engineer lat/long not exposed via API - see `API_GAP_REPORT.md`.
    - **BigQuery Schema**: Includes `latitude` and `longitude` (FLOAT64) fields for engineer home locations.
- **Diary Extract Pipeline**: Fetches future diary events, enriches them with job details, and performs delta syncs to BigQuery.
    - **Mode**: API-FIRST (all data from Commusoft API v1)
    - Employs a MERGE-based delta sync for efficient BigQuery updates (inserting, updating, and deleting rows based on changes).
    - Configurable `LOOKAHEAD_DAYS` for event fetching and `skipPartsCheck` for performance.
    - **Job Descriptions Cache**: Bulk fetched from `/jobdescriptions` with 24-hour TTL for efficient lookups.
    - **Job Skills Resolution** (5-step chain):
      1. Diary event payload (if skill ID is included)
      2. Outstanding jobs endpoint (`/alloutstandingjobsandestimate`) 
      3. Job details endpoint (`selectedSkill` field - rarely populated)
      4. Job description defaults (`/jobdescriptions/{id}/defaultjobvalues`)
      5. **CSV Lookup**: Uses exported Commusoft CSV files to map job description names to skills
    - **CSV-Based Skill Lookup**: Since Commusoft API doesn't expose `selectedSkill` in job read responses, the system uses CSV exports from Commusoft to look up skills:
      - `Settings_Jobdescriptions.csv`: Maps job description ID → name
      - `Settings_Skills.csv`: Maps skill ID → name
      - `MappingSkills.csv`: Maps job description ID → skill ID (TableType=75)
      - Example: "Domestic - Boiler Service & GSC(CP12) - NG" → "Domestic Service - NG"
      - **Note**: Not all job descriptions have skills assigned. Jobs without CSV mappings will have empty `job_skills`.
    - **parts_required field**: Now uses actual API data from `/customers/{id}/jobs/{id}/jobparts` endpoint. Returns true/false based on whether parts are actually attached to the job. Previous workaround logic that guessed based on duration/description has been removed.
    - Handles Commusoft API limitations, such as the absence of skill fields in the `/jobs` endpoint.
    - **Job Parts Integration**: Fetches detailed parts data from `/customers/{customerId}/jobs/{jobId}/jobparts` API.
    - **Schema (35 fields)**:
      - Core: `diary_id`, `from_datetime`, `to_datetime`, `scheduled_minutes`, `description`, `engineer_notes`, `event_type`, `table_pk_id`, `quoted_amount`, `locked`, `extracted_at`
      - Engineer: `engineer_id`, `engineer_name`, `engineer_surname`, `engineer_skills`
      - Customer: `customer_first_name`, `customer_surname`, `customer_address_line1`, `customer_postcode`, `customer_town`, `customer_county`, `customer_latitude`, `customer_longitude` (coordinates fetched from `/customers/{id}` API - no geocoding required)
      - Job: `job_skills`, `parts_required`
      - **Parts**: `parts_count`, `parts_list` (JSON array), `parts_stock_locations`, `parts_on_order_count`, `parts_available_count`, `parts_earliest_delivery`, `parts_total_cost`
      - **Fulfillment**: `parts_from_supplier_count`, `parts_from_stock_count`, `parts_fulfillment_types` (FromStock/OrderFromSupplier)
    - **Known Limitation**: Job parts API doesn't include `supplier_id` - cannot directly link parts to supplier postcodes for scheduling
- **Sales Opportunities Pipeline**: Extracts sales/job data from Commusoft API and syncs to BigQuery using full refresh (drop + recreate).
    - **Mode**: API-FIRST with multiple endpoint fallbacks
    - **Data Sources**: Uses Commusoft sales-related endpoints:
      - `GET /pipelines` - list of sales pipelines
      - `GET /pipelines/{pipelineId}` - pipeline details with stages
      - `GET /sales/{stageId}/stageopportunities` - opportunities per stage
      - `GET /opportunitydetails/{opportunityId}` - detailed opportunity info
      - `GET /sales/{opportunityId}/proposalsummary` - proposal summary data
      - `GET /sales/{opportunityId}/proposaloptions` - proposal options with pricing
      - `GET /sales/{opportunityId}/additions` - addons and upsells
      - Fallbacks: `/opportunities`, `/salesopportunities`
    - **Schema (Full Refresh)**: Profit breakdown focused schema with FLOAT64 types
      - **Identity/Classification**: `site_contact`, `customer_contact`, `pipeline`, `stage`, `selected_option`
      - **Totals/Reasons**: `total_price`, `total_profit`, `reject_reason`, `cancelled_reason`
      - **Selected Option Profit Breakdown**: `selected_option_labour_profit`, `selected_option_labour_profit_margin`, `selected_option_material_profit`, `selected_option_material_profit_margin`, `selected_option_expense_profit`, `selected_option_expense_profit_margin`, `selected_option_total_profit`, `selected_option_profit_margin`
      - **Selected Add-Ons Profit Breakdown**: `selected_add_ons_labour_profit`, `selected_add_ons_labour_profit_margin`, `selected_add_ons_material_profit`, `selected_add_ons_material_profit_margin`, `selected_add_ons_expense_profit`, `selected_add_ons_expense_profit_margin`, `selected_add_ons_total_profit`, `selected_add_ons_profit_margin`
      - **Selected Upsells Profit Breakdown**: `selected_upsells_labour_profit`, `selected_upsells_labour_profit_margin`, `selected_upsells_material_profit`, `selected_upsells_material_profit_margin`, `selected_upsells_total_profit`, `selected_upsells_total_profit_margin`
      - **Totals Profit Breakdown**: `total_labour_profit`, `total_labour_profit_margin`, `total_material_profit`, `total_material_profit_margin`, `total_expense_profit`, `total_expense_profit_margin`, `total_cost`, `total_profit_margin`
      - **Opportunity Meta**: `opportunity_number`, `status`, `sales_person`, `opportunity_template_name`, `customer_account_number`, `opportunity_address_account_number`
      - **Audit/Contact**: `opportunity_created_on_datetime`, `created_by_user`, `full_name`, `email`, `landline`, `mobile`, `customer_address_line_1`, `town`, `customer_postcode`, `customer_account_number_2`, `latitude`, `longitude`, `accounting_integration_reference`, `advertising_source`
      - **System**: `extracted_at`
    - **BigQuery Settings**: Dataset: `commusoft_sales_data`, Table: `sales_data`, Strategy: Full refresh (drop + recreate table each run)
    - **Debug Endpoints**:
      - `GET /api/debug/sales/endpoints` - probe available sales endpoints
      - `GET /api/debug/sales/sample?opportunityId={id}` - get sample opportunity data
    - **Commusoft API v1 Limitations** (fields NOT available via API):
      - Some pipeline/opportunity endpoints may return 404 depending on Commusoft account configuration
      - Rejection reasons available via `/sales/rejectreasons`
    - Syncs to `commusoft_sales_data.sales_data` BigQuery table.

#### Two-Way Sync (Working)
**CONFIRMED WORKING**: The Commusoft v1 API supports updating diary events via PUT requests.

**API Configuration:**
- **Endpoint**: `PUT /diaryevents/{numeric_id}` - must use the numeric diary event ID (not UUID)
- **Content-Type**: `application/x-www-form-urlencoded`
- **Field Names**:
  - `data[description]` - Event title/description
  - `data[event_start]` - Start datetime (YYYY-MM-DD HH:MM:SS)
  - `data[event_end]` - End datetime (YYYY-MM-DD HH:MM:SS)
  - `data[resourceId]` - Engineer ID (numeric)
  - `data[uuid]` - Event ID (numeric, same as URL parameter)

**Business Rules Enforced by API:**
- Events in "left" status (engineer has left the job site) cannot have their start time changed
- Other business logic constraints may apply to locked events

**Test Endpoint**: `/api/test-put-event` - for testing direct PUT updates to Commusoft

The 2-way sync is functional for future/editable events. Conflict resolution logic (prioritizing Commusoft for deletions/locked events) is implemented.

### Automatic Scheduling
An internal scheduler runs every 60 seconds, triggering cron-based pipeline executions with timezone support (default: Europe/London). Schedules are configured via the UI and persist in the control store.

### Authentication
Session-based authentication using `express-session` with a PostgreSQL session store. User credentials are securely stored with hashed passwords.

## External Dependencies

- **Commusoft CRM API**:
    - **Official Documentation**: https://commusoft.docs.apiary.io/
    - Primary data source for all pipelines.
    - Uses a two-token authentication flow via `getToken`.
    - Base URL: `https://app.commusoft.co.uk/webservice_dev.php/api/v1`.
    - **Documented Endpoints**: getToken, customers, suppliers, contacts, diaryevents, users, titles, locations
    - **Undocumented but working**: jobs, alloutstandingjobsandestimate, shifts, skills, `/users/{id}` (returns skills array!)
    - **Key Discovery**: `/users/{id}` returns `{ user: [...], skills: [{description}...], gps: {...} }` - skills embedded in single user response
    - **Job Parts**: `/customers/{id}/jobs/{id}/jobparts` - exists but returns empty for jobs without parts
    - **Not available (404)**: proposals, estimates, templates, jobtemplates, parts
    - Handles pagination for `diaryevents` by chunking requests and accounts for exclusive `todate` parameters.
    - Includes rate limiting and retry logic.

- **Google BigQuery**:
    - Data warehouse for all extracted and processed Commusoft data.
    - Authenticates using a service account (`BIGQUERY_SERVICE_ACCOUNT_JSON`).
    - Utilizes specific datasets for raw data (`commusoft_raw`), curated scheduling data (`Commusoft_Scheduling`), and pipeline control data (`commusoft_control`).
    - Recommended location: `EU` (europe-west2).

- **PostgreSQL**:
    - Relational database for application metadata, session storage, and cached Commusoft data.
    - Accessed via `DATABASE_URL` environment variable.

- **Key npm Packages**:
    - `@google-cloud/bigquery`: For BigQuery interactions.
    - `drizzle-orm`, `pg`: For database ORM and PostgreSQL connectivity.
    - `cron-parser`: For cron schedule parsing.
    - Full Radix UI component suite for frontend UI.

- **Required Environment Variables**:
    - `DATABASE_URL`
    - `COMMUSOFT_TOKEN`
    - `BIGQUERY_SERVICE_ACCOUNT_JSON`