// Parse COMMUSOFT_TOKEN which is a JSON object
const tokenData = JSON.parse(process.env.COMMUSOFT_TOKEN || "{}");
const token = tokenData.token;
const companyId = tokenData.company_id;
const username = tokenData.username;

const baseUrl = "https://app.commusoft.co.uk/webservice_dev.php/api/v1";

console.log("Token loaded:", token ? token.substring(0, 15) + "..." : "NONE");
console.log("Company ID:", companyId);
console.log("Username:", username);

async function testWithToken(token: string) {
  const endpoints = [
    "users", 
    "customers", 
    "jobs", 
    "alloutstandingjobsandestimate", 
    "estimates", 
    "proposals",
    "pipelines",
    "opportunities",
    "diaryevents",
    "abortreasons",
    "jobtypes",
    "templates",
    "quotes",
    "quotations",
    "leads"
  ];
  
  console.log("\n=== Testing endpoints ===\n");
  
  for (const endpoint of endpoints) {
    const url = `${baseUrl}/${endpoint}?token=${token}&limit=3`;
    try {
      const res = await fetch(url, {
        headers: { 'Accept': 'application/json' }
      });
      const text = await res.text();
      let status = `${res.status}`;
      let info = "";
      
      if (res.ok) {
        try {
          const data = JSON.parse(text);
          const records = Array.isArray(data) ? data : 
            (data?.data || data?.Data || data?.users || data?.Users || 
             data?.customers || data?.Customers || data?.jobs || data?.Jobs || []);
          info = `${records.length} records`;
          if (records[0]) {
            info += ` - Fields: ${Object.keys(records[0]).slice(0, 10).join(", ")}`;
          }
        } catch {
          info = text.substring(0, 80);
        }
      } else {
        info = text.substring(0, 80);
      }
      console.log(`${res.ok ? "✓" : "✗"} /${endpoint}: ${status} - ${info}`);
    } catch (err: any) {
      console.log(`✗ /${endpoint}: ERROR - ${err.message}`);
    }
  }
}

async function main() {
  if (!token) {
    console.log("ERROR: No token found in COMMUSOFT_TOKEN");
    return;
  }
  await testWithToken(token);
}

main().catch(console.error);
