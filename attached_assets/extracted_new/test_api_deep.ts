// Parse COMMUSOFT_TOKEN which is a JSON object
const tokenData = JSON.parse(process.env.COMMUSOFT_TOKEN || "{}");
const token = tokenData.token;
const baseUrl = "https://app.commusoft.co.uk/webservice_dev.php/api/v1";

async function fetchEndpoint(endpoint: string, params: Record<string, any> = {}) {
  const url = new URL(`${baseUrl}/${endpoint}`);
  url.searchParams.set("token", token);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), { headers: { 'Accept': 'application/json' } });
  if (!res.ok) return null;
  return await res.json();
}

async function main() {
  // Test more endpoints
  console.log("=== Testing additional endpoints ===\n");
  
  const moreEndpoints = [
    // Try different naming patterns
    "lostleads", "lostleadreasons", "cancelreasons", "rejectionreasons",
    "estimatestatuses", "proposalstatuses", "jobstatuses",
    "pipelinestages", "stages", "salesstages",
    "worktypes", "servicetypes", "categories",
    "diaryeventtypes", "eventtypes", "appointmenttypes",
    "settings", "configurations",
    // Customer nested endpoints pattern
    "properties", "workaddresses",
    // Try estimate/job sub-resources
    "customerestimates", "jobestimates",
    "titles", "contacts", "locations",
    "suppliers", "skills", "shifts"
  ];
  
  for (const endpoint of moreEndpoints) {
    try {
      const url = `${baseUrl}/${endpoint}?token=${token}&limit=2`;
      const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
      if (res.ok) {
        const data = await res.json();
        const count = Array.isArray(data) ? data.length : "object";
        console.log(`✓ /${endpoint}: ${res.status} (${count})`);
      } else if (res.status === 400) {
        const text = await res.text();
        console.log(`? /${endpoint}: ${res.status} - needs params: ${text.substring(0, 60)}`);
      } else {
        console.log(`✗ /${endpoint}: ${res.status}`);
      }
    } catch (err: any) {
      console.log(`✗ /${endpoint}: ERROR`);
    }
  }
  
  // Now look at detailed job structure
  console.log("\n=== Detailed Job Fields (10 jobs) ===\n");
  const jobs = await fetchEndpoint("jobs", { limit: 10 });
  if (jobs) {
    const jobList = Array.isArray(jobs) ? jobs : jobs?.jobs || jobs?.Jobs || [jobs];
    if (jobList[0]) {
      console.log("All Job Fields:");
      const allKeys = Object.keys(jobList[0]);
      allKeys.forEach(k => {
        const val = jobList[0][k];
        const type = val === null ? "null" : typeof val === "object" ? "object" : typeof val;
        console.log(`  ${k}: ${type} = ${String(val).substring(0, 60)}`);
      });
    }
  }
  
  // Look at alloutstandingjobsandestimate in detail
  console.log("\n=== AllOutstandingJobsAndEstimate Fields ===\n");
  const outstanding = await fetchEndpoint("alloutstandingjobsandestimate", { limit: 5 });
  if (outstanding) {
    const list = Array.isArray(outstanding) ? outstanding : outstanding?.data || [outstanding];
    if (list[0]) {
      console.log("All Fields:");
      Object.keys(list[0]).forEach(k => {
        const val = list[0][k];
        console.log(`  ${k}: ${String(val).substring(0, 80)}`);
      });
    }
    // Check recordType field
    console.log("\nRecord Types:", list.map((r: any) => r.recordType));
  }
  
  // Test diaryevents with proper date range
  console.log("\n=== DiaryEvents (future events) ===\n");
  const now = new Date();
  const future = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const fromDate = now.toISOString().split('T')[0];
  const toDate = future.toISOString().split('T')[0];
  
  const diaryUrl = `${baseUrl}/diaryevents?token=${token}&fromdate=${fromDate}&todate=${toDate}&limit=5`;
  console.log("Fetching:", diaryUrl.replace(token, "***"));
  const diaryRes = await fetch(diaryUrl, { headers: { 'Accept': 'application/json' } });
  if (diaryRes.ok) {
    const diary = await diaryRes.json();
    const events = Array.isArray(diary) ? diary : diary?.data || [];
    console.log(`Got ${events.length} diary events`);
    if (events[0]) {
      console.log("Diary Event Fields:");
      Object.keys(events[0]).forEach(k => {
        const val = events[0][k];
        console.log(`  ${k}: ${String(val).substring(0, 60)}`);
      });
    }
  } else {
    console.log("DiaryEvents error:", await diaryRes.text());
  }
}

main().catch(console.error);
