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
  // 1. Get alloutstandingjobsandestimate with more records
  console.log("=== AllOutstandingJobsAndEstimate (100 records) ===\n");
  const outstanding = await fetchEndpoint("alloutstandingjobsandestimate", { limit: 100 });
  if (outstanding) {
    const list = Array.isArray(outstanding) ? outstanding : outstanding?.data || [];
    console.log(`Total records: ${list.length}`);
    
    // Count by recordType
    const byType: Record<string, number> = {};
    list.forEach((r: any) => {
      byType[r.recordType] = (byType[r.recordType] || 0) + 1;
    });
    console.log("By recordType:", byType);
    
    // Find estimate records
    const estimates = list.filter((r: any) => r.recordType === 'estimate');
    console.log(`\nEstimate records: ${estimates.length}`);
    if (estimates[0]) {
      console.log("\nEstimate sample fields:");
      Object.keys(estimates[0]).forEach(k => {
        console.log(`  ${k}: ${String(estimates[0][k]).substring(0, 80)}`);
      });
    }
  }
  
  // 2. Get jobs with various stages/statuses
  console.log("\n=== Jobs with stages (looking for active sales) ===\n");
  const jobs = await fetchEndpoint("jobs", { limit: 50 });
  if (jobs) {
    const list = Array.isArray(jobs) ? jobs : jobs?.jobs || [];
    
    // Look for jobs with Job stage
    const withStage = list.filter((j: any) => j["Job stage"]);
    console.log(`Jobs with stage: ${withStage.length}`);
    if (withStage[0]) {
      console.log("\nJob with stage sample:");
      const keys = ["Job Number", "Job Description", "Job stage", "JobStageColor", "Is Job Complete"];
      keys.forEach(k => console.log(`  ${k}: ${withStage[0][k]}`));
    }
    
    // Look for estimate-related fields
    const withQuote = list.filter((j: any) => j["Quoted Amount"] && j["Quoted Amount"] !== "0");
    console.log(`\nJobs with quotes: ${withQuote.length}`);
    if (withQuote[0]) {
      console.log("Sample quoted job:", withQuote[0]["Job Number"], "Quote:", withQuote[0]["Quoted Amount"]);
    }
    
    // Show unique Job Descriptions (templates)
    const templates = new Set(list.map((j: any) => j["Job Description"]));
    console.log(`\nUnique Job Descriptions (templates): ${templates.size}`);
    console.log([...templates].slice(0, 10).join(", "));
  }
  
  // 3. Test nested customer endpoints
  console.log("\n=== Testing nested customer endpoints ===\n");
  const customers = await fetchEndpoint("customers", { limit: 3 });
  if (customers) {
    const list = Array.isArray(customers) ? customers : customers?.customers || [];
    if (list[0]) {
      const customerId = list[0].id;
      console.log(`Testing customer ${customerId}...`);
      
      // Try nested endpoints
      const nestedEndpoints = [
        `customers/${customerId}/jobs`,
        `customers/${customerId}/estimates`,
        `customers/${customerId}/proposals`,
        `customers/${customerId}/diaryevents`,
        `customers/${customerId}/properties`,
        `customers/${customerId}/contacts`
      ];
      
      for (const ep of nestedEndpoints) {
        try {
          const url = `${baseUrl}/${ep}?token=${token}&limit=3`;
          const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
          if (res.ok) {
            const data = await res.json();
            const count = Array.isArray(data) ? data.length : "object";
            console.log(`  ✓ /${ep}: ${count} records`);
            if (Array.isArray(data) && data[0]) {
              console.log(`    Fields: ${Object.keys(data[0]).slice(0, 8).join(", ")}`);
            }
          } else {
            console.log(`  ✗ /${ep}: ${res.status}`);
          }
        } catch {
          console.log(`  ✗ /${ep}: ERROR`);
        }
      }
    }
  }
  
  // 4. Test diaryevents with past dates
  console.log("\n=== DiaryEvents (past 6 months) ===\n");
  const now = new Date("2025-01-29"); // Use realistic date
  const past = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
  const fromDate = past.toISOString().split('T')[0];
  const toDate = now.toISOString().split('T')[0];
  
  const diary = await fetchEndpoint("diaryevents", { fromdate: fromDate, todate: toDate, limit: 10 });
  if (diary) {
    const events = Array.isArray(diary) ? diary : diary?.data || [];
    console.log(`Got ${events.length} diary events`);
    if (events[0]) {
      console.log("\nDiary Event sample:");
      Object.keys(events[0]).forEach(k => {
        console.log(`  ${k}: ${String(events[0][k]).substring(0, 70)}`);
      });
    }
  }
}

main().catch(console.error);
