const tokenData = JSON.parse(process.env.COMMUSOFT_TOKEN || "{}");
const token = tokenData.token;
const baseUrl = "https://app.commusoft.co.uk/webservice_dev.php/api/v1";

async function main() {
  // 1. Get customer details
  console.log("=== Customer Details ===\n");
  const custUrl = `${baseUrl}/customers?token=${token}&limit=3`;
  const custRes = await fetch(custUrl, { headers: { 'Accept': 'application/json' } });
  const custData = await custRes.json();
  if (custData && Array.isArray(custData) && custData[0]) {
    console.log("Customer sample:");
    Object.keys(custData[0]).forEach(k => {
      console.log(`  ${k}: ${String(custData[0][k]).substring(0, 60)}`);
    });
    
    // Test nested endpoints for this customer
    const customerId = custData[0].id;
    console.log(`\n=== Testing nested endpoints for customer ${customerId} ===\n`);
    
    const nestedEndpoints = [
      `customers/${customerId}/jobs`,
      `customers/${customerId}/estimates`, 
      `customers/${customerId}/proposals`,
      `customers/${customerId}/properties`,
      `customers/${customerId}/contacts`,
      `customers/${customerId}/invoices`,
      `customers/${customerId}/servicerequests`
    ];
    
    for (const ep of nestedEndpoints) {
      try {
        const url = `${baseUrl}/${ep}?token=${token}&limit=5`;
        const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
        const status = res.status;
        if (res.ok) {
          const data = await res.json();
          const arr = Array.isArray(data) ? data : Object.values(data).find(v => Array.isArray(v)) || [];
          console.log(`✓ /${ep}: ${status} (${(arr as any[]).length} items)`);
          if (Array.isArray(arr) && arr[0]) {
            console.log(`  Fields: ${Object.keys(arr[0]).slice(0, 8).join(", ")}`);
          }
        } else {
          console.log(`✗ /${ep}: ${status}`);
        }
      } catch (e: any) {
        console.log(`✗ /${ep}: ERROR - ${e.message}`);
      }
    }
  }
  
  // 2. Test diaryevents with recent past dates
  console.log("\n=== DiaryEvents (2024-2025) ===\n");
  const diaryUrl = `${baseUrl}/diaryevents?token=${token}&fromdate=2024-01-01&todate=2025-01-31&limit=10`;
  const diaryRes = await fetch(diaryUrl, { headers: { 'Accept': 'application/json' } });
  if (diaryRes.ok) {
    const diary = await diaryRes.json();
    const events = Array.isArray(diary) ? diary : diary?.data || [];
    console.log(`Got ${events.length} diary events`);
    if (events[0]) {
      console.log("\nDiary Event fields:");
      Object.keys(events[0]).forEach(k => {
        console.log(`  ${k}: ${String(events[0][k]).substring(0, 70)}`);
      });
    }
  } else {
    console.log(`Diary error: ${diaryRes.status}`);
  }
  
  // 3. Look for jobs with estimates - get more records
  console.log("\n=== All Outstanding Jobs/Estimates (200 records) ===\n");
  const outUrl = `${baseUrl}/alloutstandingjobsandestimate?token=${token}&limit=200`;
  const outRes = await fetch(outUrl, { headers: { 'Accept': 'application/json' } });
  if (outRes.ok) {
    const data = await outRes.json();
    const list = Array.isArray(data) ? data : [];
    console.log(`Total: ${list.length} records`);
    
    const byType: Record<string, number> = {};
    list.forEach((r: any) => {
      byType[r.recordType || "unknown"] = (byType[r.recordType || "unknown"] || 0) + 1;
    });
    console.log("By recordType:", byType);
    
    // Find any with estimate
    const estimates = list.filter((r: any) => r.recordType === 'estimate');
    if (estimates.length > 0) {
      console.log("\nFirst estimate:");
      Object.entries(estimates[0]).forEach(([k, v]) => {
        console.log(`  ${k}: ${String(v).substring(0, 60)}`);
      });
    }
  }
  
  // 4. Test job-specific endpoints
  console.log("\n=== Job-specific nested endpoints ===\n");
  const jobsUrl = `${baseUrl}/jobs?token=${token}&limit=3`;
  const jobsRes = await fetch(jobsUrl, { headers: { 'Accept': 'application/json' } });
  const jobsData = await jobsRes.json();
  if (Array.isArray(jobsData) && jobsData[0]) {
    const jobId = jobsData[0].jobId;
    const customerId = jobsData[0].propertyId || jobsData[0]["Customer.Account.Number"];
    console.log(`Testing job ${jobId} for customer ${customerId}...`);
    
    const jobEndpoints = [
      `customers/${customerId}/jobs/${jobId}`,
      `customers/${customerId}/jobs/${jobId}/estimates`,
      `customers/${customerId}/jobs/${jobId}/proposals`,
      `customers/${customerId}/jobs/${jobId}/diaryevents`,
      `customers/${customerId}/jobs/${jobId}/invoices`
    ];
    
    for (const ep of jobEndpoints) {
      try {
        const url = `${baseUrl}/${ep}?token=${token}&limit=3`;
        const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
        if (res.ok) {
          const text = await res.text();
          console.log(`✓ /${ep.substring(0, 40)}...: ${res.status}`);
          try {
            const data = JSON.parse(text);
            if (Array.isArray(data) && data[0]) {
              console.log(`  Fields: ${Object.keys(data[0]).slice(0, 8).join(", ")}`);
            } else if (typeof data === 'object') {
              console.log(`  Type: object with keys: ${Object.keys(data).slice(0, 8).join(", ")}`);
            }
          } catch {}
        } else {
          console.log(`✗ /${ep.substring(0, 40)}...: ${res.status}`);
        }
      } catch (e: any) {
        console.log(`✗ /${ep}: ERROR`);
      }
    }
  }
}

main().catch(console.error);
