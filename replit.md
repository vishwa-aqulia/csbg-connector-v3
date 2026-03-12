# Keystone Commusoft Connector

## Overview
This project serves as the integration layer between Commusoft and Google BigQuery, specifically designed to power the Keystone Dynamic Scheduler. Its primary purpose is to extract critical operational data from Commusoft (e.g., `users_shifts`, `engineer_schedule`) into BigQuery for advanced scheduling analytics and optimization. It also facilitates a two-way sync, publishing scheduled events from BigQuery's `publish_queue` back into Commusoft, handling the creation and updating of diary events like breaks and part collections. This integration is crucial for enhancing the efficiency and accuracy of field service operations through intelligent scheduling.

## User Preferences
Preferred communication style: Simple, everyday language.

## System Architecture

### Overall Design
The application is a full-stack TypeScript project featuring a React frontend and a Node.js/Express backend. It prioritizes an API-first approach for data integration with Commusoft, utilizing PostgreSQL for application metadata and Google BigQuery as the primary data warehouse.

### Frontend
- **Framework**: React 18 with TypeScript.
- **Routing**: Wouter.
- **State Management**: TanStack React Query.
- **UI Components**: shadcn/ui (based on Radix UI) with Tailwind CSS v4.
- **Build**: Vite.
- **Structure**: Page-based for navigation (Reports, Connections, Logs, Settings).

### Backend
- **Runtime**: Node.js with Express.
- **Language**: TypeScript.
- **Database ORM**: Drizzle ORM with PostgreSQL.
- **API**: RESTful endpoints.
- **Core Modules**: Routes, pipeline implementations (engineers, diary, sales), and shared utilities for Commusoft/BigQuery clients and settings.

### Data Storage
- **PostgreSQL**: Stores user authentication, cached Commusoft data (users, shifts, skills, diaries), and sync logs.
- **File-based Storage (`.data/`)**: Used for application configuration, pipeline scheduling states, and as the landing zone for CSV files (written here before each Engineers pipeline run when Google Drive sync is enabled).
- **Google BigQuery**: Primary destination for extracted Commusoft data, pipeline schedules, and run logs.

### Data Pipelines
The application includes several data pipelines operating in an API-first mode, with documented workarounds for API limitations.

- **Engineers Pipeline**: Extracts active engineers' profiles, shifts, and skills. It uses API data for skills and engineer details, with manual mappings or CSV fallbacks for shift schedules. Coordinates are optionally geocoded via postcodes.io. If Google Drive sync is enabled (`googleDrive.enabled=true`, secret `GOOGLE_DRIVE_CREDENTIALS_JSON` set), the 4 reference CSV files are downloaded from the configured Drive folder into `.data/` at the start of each run before local files are read.
- **Diary Extract Pipeline**: Fetches future diary events, enriches them with job details, and performs delta syncs to BigQuery. It leverages API data for job parts and employs a multi-step logic for resolving job skills due to API limitations, including CSV-based lookups. The schema includes comprehensive details on diary events, engineers, customers, jobs, and detailed part information.
- **Sales Opportunities Pipeline**: Extracts sales and job data from Commusoft API and syncs to BigQuery using a full refresh strategy. It aggregates data from various sales-related endpoints to provide a detailed profit breakdown schema.
- **Customer Data Pipeline**: Extracts all customer records (names, addresses, postcodes, phone numbers in E.164 format, emails) from Commusoft API and syncs to `ai_intergration_data.customer_data` in BigQuery using MERGE (upsert + delete). Powers the AI receptionist caller-ID lookup.
- **Job Descriptions Pipeline**: Fetches Commusoft job descriptions and enriches each with OpenAI-generated keywords and customer phrases. Writes to `ai_intergration_data.job_descriptions` using WRITE_TRUNCATE. Powers the AI receptionist job-type matching. Scheduled weekly (Monday 04:00) since each run calls OpenAI.
- **Customer Types Pipeline**: Fetches all Commusoft customer types (Domestic, Commercial, Landlord, etc.) and writes to `ai_intergration_data.customer_types` using WRITE_TRUNCATE. Used by the AI receptionist to automatically select the correct customer type ID when creating new customers. Scheduled weekly (Monday 04:30).
- **Two-Way Sync**: Supports updating Commusoft diary events via `PUT /diaryevents/{numeric_id}` for future/editable events, including conflict resolution logic to prioritize Commusoft's state.

### Email Notification System
- **Logger** (`server/lib/logger.ts`): Pino-based structured logger. Pretty logs in dev, JSON in production.
- **Mailer** (`server/lib/mailer.ts`): Nodemailer transporter using `EMAIL_USER` / `EMAIL_PASS` env vars. Sends to `enquiries@aquila-plumbing.com`. Two functions: `sendOfficeNotification` (survey booking details) and `sendUrgentNotification` (no-booking follow-up).
- **Mail Queue** (`server/lib/mailQueue.ts`): In-memory queue with 5-second poll interval. Retries up to 3 times on failure. Use `enqueueEmail({ type, data })` to add tasks.
- **Lead Logger** (`server/lib/leadLogger.ts`): Appends JSON lead events to `server/logs/lead-events.json` using `logLeadEvent(event)`. Fields: timestamp, phone, name, email, postcode, lead_source, customer_type, hubspot_contact_id, commusoft_id, appointment_date, status.
- **Slack Notifier** (`server/lib/slackNotifier.ts`): Sends a formatted Slack message via `SLACK_WEBHOOK_URL` env var using `sendSlackNotification(data)`. Fields: Customer, Phone, Postcode, Appointment Date, Lead Source. Silently skips if `SLACK_WEBHOOK_URL` is not set.
- **`POST /api/hubspot/meeting-booked`**: On success, enqueues a booking email, logs the lead event (`status: "meeting_booked"`), and sends a Slack notification.
- **`GET /api/test-mail`**: Enqueues a test booking email and returns `{ success: true }`.
- **`GET /api/test-slack`**: Sends a test Slack notification with mock data and returns `{ success: true }`.

### External API Endpoint
- **`POST /api/opportunities/create`**: Creates a new customer and sales opportunity in Commusoft from external callers (e.g., AI receptionist). Accepts `firstName`, `lastName`, `phone`, `email`, `postcode`, `addressLine1`, `town`, `customerTypeId`. **Status**: Operational. Dedupes customers via BigQuery before creation. Uses `customertype[...]` prefix for customer POST and flat fields for opportunity POST as required by Commusoft API.

### Automatic Scheduling
An internal scheduler runs every 60 seconds, executing cron-based pipeline jobs with timezone support (default: Europe/London). Schedules are managed via the UI and persist in the control store.

### Authentication
Session-based authentication using `express-session` and a PostgreSQL session store, with securely hashed passwords.

## External Dependencies

- **Commusoft CRM API**:
    - **Official Documentation**: https://commusoft.docs.apiary.io/
    - Primary source for all pipeline data, using a two-token authentication flow.
    - Base URL: `https://app.commusoft.co.uk/webservice_dev.php/api/v1`.
    - Leverages documented and some undocumented but functional endpoints for comprehensive data extraction (e.g., `/users/{id}` for skills).
    - Handles pagination, rate limiting, and retry logic.

- **Google BigQuery**:
    - Data warehouse for all extracted and processed Commusoft data.
    - Authenticates via a service account (`BIGQUERY_SERVICE_ACCOUNT_JSON`).
    - Uses dedicated datasets for raw, curated scheduling, and control data.
    - Recommended location: `EU`.

- **PostgreSQL**:
    - Relational database for application metadata, session storage, and cached Commusoft data.
    - Accessed via `DATABASE_URL`.

- **Key npm Packages**:
    - `@google-cloud/bigquery`
    - `drizzle-orm`, `pg`
    - `cron-parser`
    - Full Radix UI component suite