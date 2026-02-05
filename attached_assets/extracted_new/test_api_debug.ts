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
    const result = await client.get(endpoint, { params: { limit: 3, ...params } });
    return { 
      endpoint, 
      status: 200, 
      hasData: Array.isArray(result) ? result.length > 0 : !!result,
      recordCount: Array.isArray(result) ? result.length : 1,
      sample: Array.isArray(result) ? result[0] : result
    };
  } catch (error: any) {
    return { endpoint, status: 'error', hasData: false, error: error.message };
  }
}

async function main() {
  console.log("Testing auth with credentials...");
  console.log("Token set:", !!process.env.COMMUSOFT_TOKEN);
  console.log("Password set:", !!process.env.COMMUSOFT_PASSWORD);
  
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

  // Test just one known good endpoint
  const result = await testEndpoint(client, "users");
  console.log("\nUsers endpoint result:", JSON.stringify(result, null, 2));
}

main().catch(console.error);
