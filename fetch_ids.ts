import { generateUserToken } from "./server/lib/commusoftClient";

const baseUrl = "https://app.commusoft.co.uk/webservice_dev.php/api/v1";
const appToken = process.env.COMMUSOFT_API_TOKEN || process.env.COMMUSOFT_TOKEN || "";
const username = process.env.COMMUSOFT_USER || process.env.COMMUSOFT_USERNAME || "";
const password = process.env.COMMUSOFT_PASSWORD || "";
const companyId = Number(process.env.COMMUSOFT_CLIENT_ID || process.env.COMMUSOFT_COMPANY_ID || "0");

async function get(token: string, endpoint: string) {
  const url = `${baseUrl}/${endpoint}?token=${token}&limit=50`;
  const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return text; }
}

async function main() {
  console.log("Generating user token...");
  console.log(`  appToken: ${appToken ? appToken.substring(0,8) + '...' : 'MISSING'}`);
  console.log(`  username: ${username || 'MISSING'}`);
  console.log(`  password: ${password ? '***set***' : 'MISSING'}`);
  console.log(`  companyId: ${companyId || 'MISSING'}`);

  const token = await generateUserToken(baseUrl, appToken, companyId, username, password);
  console.log(`Token generated: ${token.substring(0,12)}...\n`);

  console.log("=== CUSTOMER TYPES ===");
  const ct = await get(token, "customertypes");
  const ctData = ct?.data || ct?.Data || ct;
  if (Array.isArray(ctData)) {
    ctData.forEach((t: any) => console.log(`  ID: ${t.id} | ${t.description} | customerDesc: ${t.customerdescription}`));
  } else { console.log(JSON.stringify(ct).substring(0, 500)); }

  console.log("\n=== PIPELINES ===");
  const pl = await get(token, "pipelines");
  const plData = pl?.data || pl?.Data || pl;
  if (Array.isArray(plData)) {
    plData.forEach((p: any) => console.log(`  ID: ${p.id} | ${p.description || p.name || JSON.stringify(p)}`));
  } else { console.log(JSON.stringify(pl).substring(0, 500)); }

  console.log("\n=== OPPORTUNITY TEMPLATES ===");
  const tpl = await get(token, "templates");
  const tplData = tpl?.data || tpl?.Data || tpl;
  if (Array.isArray(tplData)) {
    tplData.forEach((t: any) => console.log(`  ID: ${t.id} | ${t.description || t.name || JSON.stringify(t)}`));
  } else { console.log(JSON.stringify(tpl).substring(0, 500)); }

  console.log("\n=== USERS (salesperson) ===");
  const u = await get(token, "users");
  const uData = u?.data || u?.Data || u?.users || u;
  if (Array.isArray(uData)) {
    uData.slice(0, 20).forEach((user: any) => console.log(`  ID: ${user.id} | ${user.name || ''} ${user.surname || ''} | role: ${user.role || user.salesrole || ''}`));
  } else { console.log(JSON.stringify(u).substring(0, 500)); }

  console.log("\n=== JOB DESCRIPTIONS ===");
  const jd = await get(token, "jobdescriptions");
  const jdData = jd?.data || jd?.Data || jd;
  if (Array.isArray(jdData)) {
    jdData.slice(0, 20).forEach((j: any) => console.log(`  ID: ${j.id} | ${j.description || JSON.stringify(j)}`));
  } else { console.log(JSON.stringify(jd).substring(0, 500)); }
}

main().catch(console.error);
