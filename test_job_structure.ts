const tokenData = JSON.parse(process.env.COMMUSOFT_TOKEN || "{}");
const token = tokenData.token;
const baseUrl = "https://app.commusoft.co.uk/webservice_dev.php/api/v1";

async function main() {
  // Get single job and print full structure
  console.log("=== Full Job Structure ===\n");
  const jobUrl = `${baseUrl}/customers/372/jobs/1?token=${token}`;
  const res = await fetch(jobUrl, { headers: { 'Accept': 'application/json' } });
  if (res.ok) {
    const data = await res.json();
    console.log("Full response:\n", JSON.stringify(data, null, 2).substring(0, 4000));
  }
  
  // Also check a job with a quote
  console.log("\n=== Job with Quote ===\n");
  const jobsUrl = `${baseUrl}/jobs?token=${token}&limit=50`;
  const jobsRes = await fetch(jobsUrl, { headers: { 'Accept': 'application/json' } });
  const jobs = await jobsRes.json();
  
  const withQuote = (jobs as any[]).find(j => j["Quoted Amount"] && j["Quoted Amount"] !== "0");
  if (withQuote) {
    const jobId = withQuote.jobId;
    const custId = withQuote.propertyId;
    console.log(`Fetching job ${jobId} with quote ${withQuote["Quoted Amount"]}...`);
    
    const detailUrl = `${baseUrl}/customers/${custId}/jobs/${jobId}?token=${token}`;
    const detailRes = await fetch(detailUrl, { headers: { 'Accept': 'application/json' } });
    if (detailRes.ok) {
      const detail = await detailRes.json();
      console.log("Full response:\n", JSON.stringify(detail, null, 2).substring(0, 3000));
    }
  }
  
  // Check if invoices have estimate/proposal info
  console.log("\n=== Invoices Structure ===\n");
  const invUrl = `${baseUrl}/customers/372/jobs/1/invoices?token=${token}`;
  const invRes = await fetch(invUrl, { headers: { 'Accept': 'application/json' } });
  if (invRes.ok) {
    const data = await invRes.json();
    console.log("Invoices response:\n", JSON.stringify(data, null, 2).substring(0, 2000));
  }
}

main().catch(console.error);
