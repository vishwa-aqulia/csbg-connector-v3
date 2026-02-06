const tokenData = JSON.parse(process.env.COMMUSOFT_TOKEN || "{}");
const token = tokenData.token;
const baseUrl = "https://app.commusoft.co.uk/webservice_dev.php/api/v1";

async function main() {
  // Get a single job's full details
  console.log("=== Single Job Full Details ===\n");
  const jobUrl = `${baseUrl}/customers/372/jobs/1?token=${token}`;
  const res = await fetch(jobUrl, { headers: { 'Accept': 'application/json' } });
  if (res.ok) {
    const data = await res.json();
    console.log("Top-level keys:", Object.keys(data));
    
    if (data.Job) {
      console.log("\n--- Job object fields ---");
      Object.entries(data.Job).forEach(([k, v]) => {
        console.log(`  ${k}: ${String(v).substring(0, 80)}`);
      });
    }
    
    if (data.customerDetails) {
      console.log("\n--- customerDetails ---");
      Object.entries(data.customerDetails).forEach(([k, v]) => {
        console.log(`  ${k}: ${String(v).substring(0, 60)}`);
      });
    }
  }
  
  // Get more jobs to find ones with estimates/quotes
  console.log("\n=== Jobs with Quote amounts ===\n");
  const jobsUrl = `${baseUrl}/jobs?token=${token}&limit=50`;
  const jobsRes = await fetch(jobsUrl, { headers: { 'Accept': 'application/json' } });
  const jobs = await jobsRes.json();
  
  const withQuotes = (jobs as any[]).filter(j => 
    j["Quoted Amount"] && j["Quoted Amount"] !== "0" && j["Quoted Amount"] !== "0.00"
  );
  console.log(`Jobs with quotes: ${withQuotes.length}`);
  
  if (withQuotes[0]) {
    console.log("\nFirst quoted job detail:");
    const jobId = withQuotes[0].jobId;
    const custId = withQuotes[0].propertyId;
    
    const detailUrl = `${baseUrl}/customers/${custId}/jobs/${jobId}?token=${token}`;
    const detailRes = await fetch(detailUrl, { headers: { 'Accept': 'application/json' } });
    if (detailRes.ok) {
      const detail = await detailRes.json();
      if (detail.Job) {
        console.log("Job fields:");
        const keys = Object.keys(detail.Job);
        keys.forEach(k => {
          const v = detail.Job[k];
          console.log(`  ${k}: ${String(v).substring(0, 80)}`);
        });
      }
    }
  }
  
  // Try to find diaryevents connected to jobs
  console.log("\n=== Looking for job-related diary events ===\n");
  
  // Get first few jobs with diary events
  const jobsWithDiary = (jobs as any[]).filter(j => 
    parseInt(j["Number of Diary Events"] || "0") > 0
  ).slice(0, 5);
  
  console.log(`Jobs with diary events: ${jobsWithDiary.length}`);
  for (const job of jobsWithDiary) {
    console.log(`  Job ${job.jobId}: ${job["Number of Diary Events"]} events`);
    console.log(`    Last Event: ${job["Last Diary Event"]}`);
    console.log(`    Next Event: ${job["Next Diary Event"]}`);
    console.log(`    Last Engineer: ${job["Last Engineer Name On Site"]}`);
  }
  
  // Try some more endpoint patterns
  console.log("\n=== Testing more endpoint patterns ===\n");
  const patterns = [
    "jobreasons",
    "abortjobs", 
    "jobaborts",
    "canceljobs",
    "jobcancellations",
    "pricebooks",
    "parts",
    "stockitems",
    "servicerequests",
    "callbacks",
    "recalls",
    "complaints",
    "messages"
  ];
  
  for (const ep of patterns) {
    try {
      const url = `${baseUrl}/${ep}?token=${token}&limit=2`;
      const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
      if (res.ok) {
        const data = await res.json();
        const arr = Array.isArray(data) ? data : [];
        console.log(`✓ /${ep}: ${res.status} (${arr.length} items)`);
        if (arr[0]) {
          console.log(`  Fields: ${Object.keys(arr[0]).slice(0, 8).join(", ")}`);
        }
      } else if (res.status === 400) {
        console.log(`? /${ep}: needs params`);
      } else {
        console.log(`✗ /${ep}: ${res.status}`);
      }
    } catch {}
  }
}

main().catch(console.error);
