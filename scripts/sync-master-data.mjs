import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { masterDataSchema } from "../src/schemas/master-data.schema.ts";

export async function syncMasterData(data, env = process.env, request = fetch) {
  const master = masterDataSchema.parse(data);
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Master data sync requires the server's Supabase configuration");
  }
  const employees = master.teams.flatMap(team => team.members.map(member => ({
    employee_id: member.employeeId, name: member.name, email: member.email,
    team: team.name, position: member.position
  })));
  const origin = env.SUPABASE_URL.replace(/\/$/, "");
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json"
  };
  const result = await request(`${origin}/rest/v1/rpc/ihd_sync_master_data`, {
    method: "POST", headers, body: JSON.stringify({ p_employees: employees }),
    signal: AbortSignal.timeout(30_000), cache: "no-store"
  });
  if (!result.ok) throw new Error(`Master data sync failed (${result.status})`);
  const verification = await request(`${origin}/rest/v1/ihd_employee_directory?active=eq.true&select=employee_id,name,email,team,position&order=employee_id.asc`, {
    headers, signal: AbortSignal.timeout(30_000), cache: "no-store"
  });
  if (!verification.ok) throw new Error(`Master data verification failed (${verification.status})`);
  const actual = await verification.json();
  if (actual.length !== employees.length || employees.some(expected => {
    const row = actual.find(row => row.employee_id === expected.employee_id);
    return !row || Object.keys(expected).some(key => row[key] !== expected[key]);
  })) throw new Error("Employee database does not match master-data.json after sync");
  return { employees: employees.length, teams: master.teams.length };
}

export async function runMasterDataSync(args = [], env = process.env, request = fetch) {
  if (args.includes("--production-build") && env.VERCEL_ENV !== "production") {
    return { skipped: true };
  }
  const data = JSON.parse(await readFile(new URL("../src/data/master-data.json", import.meta.url), "utf8"));
  return syncMasterData(data, env, request);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runMasterDataSync(process.argv.slice(2)).then(result => {
    console.log(result.skipped ? "Master data sync skipped outside a production deployment." : `Master data synced and verified: ${result.employees} employees, ${result.teams} teams.`);
  }).catch(() => {
    console.error("Master data sync failed. Check the validated JSON, database migration and server configuration. Deployment stopped.");
    process.exitCode = 1;
  });
}
