import { CommusoftClient } from "./server/lib/commusoftClient";

const settings = {
  commusoft: {
    baseUrl: "https://app.commusoft.co.uk/webservice_dev.php/api/v1",
    applicationToken: process.env.COMMUSOFT_TOKEN || "",
    companyId: 2629,
    username: "Daniel",
    password: process.env.COMMUSOFT_PASSWORD || "",
  }
};

async function testEndpoint(client: CommusoftClient, endpoint: string, params?: Record<string, any>) {
  try {
    const result = await client.getJson(endpoint, { params: { limit: 5, ...params } });
    const records = Array.isArray(result) ? result : (result?.data || result?.Data || [result]);
    return { 
      endpoint, 
      status: 200, 
      hasData: records.length > 0,
      recordCount: records.length,
      sample: records[0]
    };
  } catch (error: any) {
    const statusMatch = error.message?.match(/(\d{3})/);
    const status = statusMatch ? parseInt(statusMatch[1]) : 'error';
    return { endpoint, status, hasData: false, error: error.message?.substring(0, 150) };
  }
}

async function main() {
  const client = new CommusoftClient(
    settings.commusoft.baseUrl,
    {
      mode: "appToken",
      applicationToken: settings.commusoft.applicationToken,
      companyId: settings.commusoft.companyId,
      username: settings.commusoft.username,
      password: settings.commusoft.password,
    }
  );

  const endpoints = [
    // Core documented endpoints
    "customers",
    "jobs",
    "diaryevents", 
    "users",
    "contacts",
    "titles",
    "locations",
    // Sales/estimates/proposals
    "estimates",
    "proposals", 
    "pipelines",
    "opportunities",
    "quotes",
    "quotations",
    "leads",
    "salesopportunities",
    // Job types/templates
    "jobtypes",
    "jobtemplates",
    "templates",
    "worktypes",
    // Reasons
    "abortreasons",
    "cancelreasons", 
    "lostleadreasons",
    "rejectionreasons",
    // Alloutstanding
    "alloutstandingjobsandestimate",
    // Terms and conditions
    "additionalestimatetermsandconditions",
    "estimatetermsandconditions",
  ];

  console.log("Testing Commusoft API endpoints...\n");
  const results: any[] = [];
  
  for (const endpoint of endpoints) {
    const result = await testEndpoint(client, endpoint);
    results.push(result);
    const statusIcon = result.status === 200 ? "✓" : "✗";
    console.log(`${statusIcon} /${endpoint}: ${result.status}${result.hasData ? ` (${result.recordCount} records)` : ''}`);
    
    if (result.status === 200 && result.sample) {
      const keys = Object.keys(result.sample).slice(0, 12).join(", ");
      console.log(`   Fields: ${keys}`);
    }
  }
  
  console.log("\n=== SUMMARY ===");
  const working = results.filter(r => r.status === 200);
  const notFound = results.filter(r => r.status === 404);
  console.log(`Working endpoints: ${working.length}`);
  console.log(`Not found (404): ${notFound.length}`);
}

main().catch(console.error);
