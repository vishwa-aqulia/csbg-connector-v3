# Commusoft API Gaps & Workarounds

## Status: API-First Implementation Complete

All pipelines now fetch data primarily via API. Remaining gaps have documented workarounds.

---

## Engineers Pipeline

### API Gap: Engineer Home Coordinates (lat/long)
**Status:** Workaround implemented  
**Issue:** Commusoft API does not expose engineer home latitude/longitude  
**Solution:** Optional geocoding via postcodes.io API
- Disabled by default for performance
- Enable via `ENABLE_GEOCODING=true` environment variable
- Converts UK postcodes to lat/long coordinates
- Results cached in memory to minimize API calls

### API Gap: Shift Schedule Times (Mon-Sun)
**Status:** Workaround implemented  
**Issue:** Shift schedule daily times not exposed as structured API data  
**Solution:** Dual-source approach:
1. **Manual Mapping Table** - Configure `MANUAL_SHIFT_SCHEDULES` array in `engineers.ts` for known shift patterns
2. **CSV Fallback** - Upload `Settings_ShiftSchedules.csv` to `.data/` directory for shift times
- Manual mapping takes priority over CSV
- If neither available, shift times remain null

---

## Diary Extract Pipeline

### API Coverage: Complete
All required fields now fetched via API endpoints:
- `/diary/events` - Diary events with job references
- `/jobs/search` - Job details with skills and descriptions
- `/jobs/{id}` - Individual job enrichment
- `/jobs/{id}/parts` - Job parts
- `/parts` - Part descriptions
- `/jobdescriptions` - Job description definitions (cached daily)
- `/jobdescriptions/{id}/defaultjobvalues` - Default skill per job description
- `/skills` - Skills list with user assignments

**Job Description Cache:** Bulk fetched from `/jobdescriptions` with 24-hour refresh

---

## Sales Pipeline

### API Coverage: Complete
All required fields now fetched via API endpoints:
- `/jobs/search` - Sales job data
- `/jobs/alloutstandingjobsandestimate` - Outstanding estimates
- `/sales/rejectreasons` - Rejection reason descriptions (ID → name lookup)

---

## Debug Endpoints

Available for troubleshooting API data:
- `GET /api/debug/endpoints` - Lists all endpoints used by each pipeline with API gaps
- `GET /api/debug/sample-job/:jobId` - Fetches job with skill resolution and parts enrichment
