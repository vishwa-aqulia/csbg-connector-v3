const tokenData = JSON.parse(process.env.COMMUSOFT_TOKEN || "{}");
const token = tokenData.token;
const baseUrl = "https://app.commusoft.co.uk/webservice_dev.php/api/v1";

if (!token) { console.log("ERROR: No token"); process.exit(1); }

async function get(endpoint: string) {
  const url = `${baseUrl}/${endpoint}?token=${token}&limit=50`;
  const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return text; }
}

async function main() {
  console.log("\n=== CUSTOMER TYPES ===");
  const ct = await get("customertypes");
  const ctData = ct?.data || ct?.Data || ct;
  if (Array.isArray(ctData)) {
    ctData.forEach((t: any) => console.log(`  ID: ${t.id} | ${t.description} | customerDesc: ${t.customerdescription}`));
  } else { console.log(JSON.stringify(ct).substring(0, 500)); }

  console.log("\n=== PIPELINES ===");
  const pl = await get("pipelines");
  const plData = pl?.data || pl?.Data || pl;
  if (Array.isArray(plData)) {
    plData.forEach((p: any) => console.log(`  ID: ${p.id} | ${p.description || p.name || JSON.stringify(p)}`));
  } else { console.log(JSON.stringify(pl).substring(0, 500)); }

  console.log("\n=== TEMPLATES (opportunity) ===");
  const tpl = await get("templates");
  const tplData = tpl?.data || tpl?.Data || tpl;
  if (Array.isArray(tplData)) {
    tplData.forEach((t: any) => console.log(`  ID: ${t.id} | ${t.description || t.name || JSON.stringify(t)}`));
  } else { console.log(JSON.stringify(tpl).substring(0, 500)); }

  console.log("\n=== USERS (for salesperson) ===");
  const u = await get("users");
  const uData = u?.data || u?.Data || u?.users || u;
  if (Array.isArray(uData)) {
    uData.slice(0, 20).forEach((user: any) => console.log(`  ID: ${user.id} | ${user.name || ''} ${user.surname || ''} | role: ${user.role || user.salesrole || ''}`));
  } else { console.log(JSON.stringify(u).substring(0, 500)); }

  console.log("\n=== JOB DESCRIPTIONS ===");
  const jd = await get("jobdescriptions");
  const jdData = jd?.data || jd?.Data || jd;
  if (Array.isArray(jdData)) {
    jdData.slice(0, 20).forEach((j: any) => console.log(`  ID: ${j.id} | ${j.description || JSON.stringify(j)}`));
  } else { console.log(JSON.stringify(jd).substring(0, 500)); }
}

main().catch(console.error);
