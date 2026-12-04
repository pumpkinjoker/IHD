import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import rawMasterData from "../../src/data/master-data.json";
import { masterDataSchema } from "@/schemas/master-data.schema";
import { runMasterDataSync, syncMasterData } from "../../scripts/sync-master-data.mjs";

const env = { NODE_ENV: "production" as const, SUPABASE_URL: "https://database.example", SUPABASE_SERVICE_ROLE_KEY: "test-only-key" };
const employees = rawMasterData.teams.flatMap(team => team.members.map(member => ({
  employee_id: member.employeeId, name: member.name, email: member.email, team: team.name, position: member.position
})));
let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await db.exec(readFileSync("supabase/migrations/202610260002_employee_directory.sql", "utf8"));
  const filename = readdirSync("supabase/migrations").find(name => name.endsWith("_sync_master_data_directory.sql"));
  if (!filename) throw new Error("Missing master data sync migration");
  await db.exec(readFileSync(`supabase/migrations/${filename}`, "utf8"));
}, 30_000);
afterAll(async () => { await db?.close(); });

it("syncs all teams atomically, updates promotions, retains inactive staff and historical records", async () => {
  const previous = { ...employees[0], employee_id: "former-employee" };
  await db.query("select public.ihd_sync_master_data($1::jsonb)", [JSON.stringify([previous])]);
  await db.exec("create table historical_expenses(employee_id text references public.ihd_employee_directory(employee_id), amount integer); insert into historical_expenses values ('former-employee',300);");
  await db.query("select public.ihd_sync_master_data($1::jsonb)", [JSON.stringify(employees)]);
  await db.query("select public.ihd_sync_master_data($1::jsonb)", [JSON.stringify(employees)]);
  expect((await db.query("select employee_id from public.ihd_employee_directory where active")).rows).toHaveLength(14);
  expect((await db.query("select active from public.ihd_employee_directory where employee_id='former-employee'")).rows[0]).toEqual({ active: false });
  expect((await db.query("select amount from historical_expenses")).rows).toEqual([{ amount: 300 }]);
  expect((await db.query("select position from public.ihd_employee_directory where employee_id='11240752'")).rows[0]).toEqual({ position: "S3" });
  const promoted = employees.map(row => row.employee_id === "11240642" ? { ...row, position: "M3" } : row);
  await db.query("select public.ihd_sync_master_data($1::jsonb)", [JSON.stringify(promoted)]);
  expect((await db.query("select position from public.ihd_employee_directory where employee_id='11240642'")).rows[0]).toEqual({ position: "M3" });
  for (const invalid of [[], [employees[0], employees[0]], [{ ...employees[0], name: "" }]]) {
    await expect(db.query("select public.ihd_sync_master_data($1::jsonb)", [JSON.stringify(invalid)])).rejects.toThrow();
  }
  expect((await db.query("select employee_id from public.ihd_employee_directory where active")).rows).toHaveLength(14);
  const permissions = await db.query("select has_function_privilege('anon','public.ihd_sync_master_data(jsonb)','execute') as anon, has_function_privilege('authenticated','public.ihd_sync_master_data(jsonb)','execute') as authenticated, has_function_privilege('service_role','public.ihd_sync_master_data(jsonb)','execute') as service");
  expect(permissions.rows[0]).toEqual({ anon: false, authenticated: false, service: true });
});

it("sends the validated directory then verifies the persisted data", async () => {
  const request = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).includes("/rpc/")) {
      expect(JSON.parse(String(init?.body))).toEqual({ p_employees: employees });
      return Response.json({ employees: 14 });
    }
    return Response.json(employees);
  });
  await expect(syncMasterData(rawMasterData, env, request)).resolves.toEqual({ employees: 14, teams: 3 });
  expect(request).toHaveBeenCalledTimes(2);
});

it("rejects invalid source data before touching the database and detects failed or mismatched syncs", async () => {
  const invalid = structuredClone(rawMasterData);
  invalid.teams[1].members[0].employeeId = invalid.teams[0].members[0].employeeId;
  const request = vi.fn<typeof fetch>();
  await expect(syncMasterData(invalid, env, request)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  await expect(syncMasterData(rawMasterData, env, async () => new Response(null, { status: 500 }))).rejects.toThrow("sync failed");
  await expect(syncMasterData(rawMasterData, env, async () => Response.json([]))).rejects.toThrow("does not match");
  const orphan = structuredClone(rawMasterData);
  orphan.approvers.byTeam["event-activation-marketing"].employeeId = "missing";
  expect(masterDataSchema.safeParse(orphan).success).toBe(false);
});

it("never syncs production data from preview or ordinary local builds", async () => {
  const request = vi.fn<typeof fetch>();
  for (const VERCEL_ENV of [undefined, "preview", "development"]) {
    await expect(runMasterDataSync(["--production-build"], { ...env, VERCEL_ENV }, request)).resolves.toEqual({ skipped: true });
  }
  expect(request).not.toHaveBeenCalled();
});
