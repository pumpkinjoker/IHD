import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as config from "@/lib/line/config";
import { SupabaseLineStore } from "@/lib/line/store";
import { LocalEvidenceArchive } from "@/lib/line/local-archive";
import { SupabaseEvidenceArchive, EvidenceExpiredError } from "@/lib/line/supabase-archive";
import { createDefaultExpenseWorkItem } from "@/lib/expense-request/form-defaults";
import { GET, POST, DELETE } from "@/app/api/expense-records/route";
import * as reportScopes from "@/lib/reports/edit-scope";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=", "base64");
const entry = { workDate: "2026-10-26", subject: "จาก LINE", location: "สำนักงาน", imageId: `local:${"a".repeat(64)}`, employeeId: "12345678", employeeName: "คนทดสอบ" };
const row = { id: "event-1", data: entry };
const rollback = vi.fn(async () => undefined);
const commit = vi.fn(async () => undefined);
let failUpdate = false;
let rows: { id: string; data: typeof entry & { kind?: "accommodation" | "other"; otherExpense?: number; expense?: { accommodation?: number; perDiem: number; otherExpense?: number } } }[] = [row];
let updateBody: Record<string, unknown> | undefined;
const request = (body?: unknown) => new Request("http://127.0.0.1:3000/api/expense-records?employeeId=12345678&month=2026-10", body ? { method: "POST", headers: { origin: "http://127.0.0.1:3000" }, body: JSON.stringify(body) } : undefined);
const item = () => ({ ...createDefaultExpenseWorkItem(), id: row.id, workDate: entry.workDate, subject: "แก้ไขจากเว็บ", location: entry.location, evidenceImage: { fileName: "old.png", mimeType: "image/png", dataUrl: `data:image/png;base64,${png.toString("base64")}` } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-27T01:00:00Z"));
  vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("LINE_MEDIA_MODE", "local"); vi.stubEnv("VERCEL", "");
  rows = [row]; failUpdate = false; updateBody = undefined;
  const transport: typeof fetch = async (url, init) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("ihd_employee_directory")) return Response.json([{ employee_id: entry.employeeId, name: entry.employeeName, active: true }]);
    if (parsed.pathname.endsWith("line_claim_media")) return Response.json(true);
    if (parsed.pathname.endsWith("line_release_media")) return Response.json(null);
    if (init?.method === "PATCH") {
      expect(parsed.searchParams.get("id")).toBe("eq.event-1");
      expect(parsed.searchParams.get("employee_id")).toBe("eq.12345678");
      updateBody = JSON.parse(init.body as string);
      return Response.json(failUpdate ? [] : [{ id: row.id }]);
    }
    expect(parsed.searchParams.get("employee_id")).toBe("eq.12345678");
    expect(parsed.searchParams.get("and")).toBe("(work_date.gte.2026-10-01,work_date.lt.2026-11-01)");
    return Response.json(rows);
  };
  vi.spyOn(config, "configuredLineStore").mockReturnValue(new SupabaseLineStore("https://example.supabase.co", "server-only", transport));
  vi.spyOn(LocalEvidenceArchive.prototype, "readEvidence").mockResolvedValue({ bytes: png, mimeType: "image/png" });
  vi.spyOn(LocalEvidenceArchive.prototype, "editEvidence").mockResolvedValue({ rollback, commit });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("original expense form data API", () => {
  it("allows a previous-month report token to reopen and edit only that employee/month", async () => {
    vi.setSystemTime(new Date("2026-11-01T01:00:00Z"));
    vi.spyOn(reportScopes, "resolveReportEditScope").mockResolvedValue({ employeeId: entry.employeeId, month: "2026-10" });
    const token = "a".repeat(22);
    expect((await GET(request())).status).toBe(200);
    const opened = await GET(new Request("http://127.0.0.1:3000/api/expense-records", { headers: { "x-report-token": token } }));
    expect(opened.status).toBe(200);
    expect(await opened.json()).toMatchObject({ employeeId: entry.employeeId, month: "2026-10" });
    const saved = await POST(request({ employeeId: entry.employeeId, month: "2026-10", reportToken: token, item: { ...item(), accommodation: 1200 } }));
    expect(saved.status).toBe(200);
    expect(updateBody).toMatchObject({ data: { expense: { accommodation: 1200 } } });
    expect((await POST(request({ employeeId: "87654321", month: "2026-10", reportToken: token, item: item() }))).status).toBe(400);
    expect((await POST(request({ employeeId: entry.employeeId, month: "2026-11", reportToken: token, item: item() }))).status).toBe(400);
  });
  it("rejects expired or unknown report edit tokens before touching evidence", async () => {
    vi.spyOn(reportScopes, "resolveReportEditScope").mockResolvedValue(null);
    expect((await POST(request({ employeeId: entry.employeeId, month: "2026-10", reportToken: "a".repeat(22), item: item() }))).status).toBe(403);
    expect(LocalEvidenceArchive.prototype.editEvidence).not.toHaveBeenCalled();
  });
  it("keeps text and costs editable after monthly image expiry", async () => {
    const archive = new SupabaseEvidenceArchive("https://example.supabase.co", "server-only");
    vi.spyOn(config, "configuredEvidenceArchive").mockReturnValue(archive);
    vi.spyOn(archive, "readEvidence").mockRejectedValue(new EvidenceExpiredError());
    vi.spyOn(archive, "isExpired").mockResolvedValue(true);
    const edit = vi.spyOn(archive, "editEvidence");
    const response = await GET(request());
    expect((await response.json()).items[0]).toMatchObject({ subject: entry.subject, evidenceImage: null, evidenceExpired: true });
    const updated = await POST(request({ employeeId: entry.employeeId, month: "2026-10", item: { ...item(), evidenceImage: null, evidenceExpired: true, fare: 100 } }));
    expect(updated.status).toBe(200);
    expect(updateBody).toMatchObject({ data: { expense: { fare: 100, evidenceExpired: true } } });
    expect(edit).not.toHaveBeenCalled();
  });
  it("loads the selected employee and month with the original form defaults", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    const { items } = await response.json();
    expect(items[0]).toMatchObject({ id: row.id, subject: entry.subject, perDiem: 300, evidenceImage: { fileName: "20261026.png" } });
    expect(JSON.stringify(items)).not.toContain("server-only");
  });
  it("derives the Bangkok month on the server and rejects cross-month reads and writes", async () => {
    expect((await GET(new Request("http://127.0.0.1:3000/api/expense-records?employeeId=12345678&month=2026-08"))).status).toBe(400);
    const result = await GET(new Request("http://127.0.0.1:3000/api/expense-records?employeeId=12345678"));
    expect((await result.json()).month).toBe("2026-10");
    expect((await POST(request({ employeeId: entry.employeeId, month: "2026-08", item: { ...item(), workDate: "2026-08-26" } }))).status).toBe(400);
    expect(LocalEvidenceArchive.prototype.editEvidence).not.toHaveBeenCalled();
  });
  it("updates the same LINE entry and stores amounts without base64 in the database", async () => {
    const response = await POST(request({ employeeId: entry.employeeId, month: "2026-10", item: { ...item(), fare: 200 } }));
    expect(response.status).toBe(200);
    expect(updateBody).toMatchObject({ work_date: entry.workDate, data: { imageId: entry.imageId, subject: "แก้ไขจากเว็บ", expense: { fare: 200, evidenceImage: null } } });
    expect(commit).toHaveBeenCalledOnce();
    expect(rollback).not.toHaveBeenCalled();
  });
  it("rejects foreign IDs, another month and duplicate days before editing files", async () => {
    expect((await POST(request({ employeeId: entry.employeeId, month: "2026-10", item: { ...item(), id: "foreign" } }))).status).toBe(404);
    expect((await POST(request({ employeeId: entry.employeeId, month: "2026-10", item: { ...item(), workDate: "2026-09-30" } }))).status).toBe(400);
    rows = [row, { ...row, id: "event-2" }];
    expect((await POST(request({ employeeId: entry.employeeId, month: "2026-10", item: item() }))).status).toBe(409);
    expect(LocalEvidenceArchive.prototype.editEvidence).not.toHaveBeenCalled();
  });
  it("restores the previous photo if the database rejects an update", async () => {
    failUpdate = true;
    expect((await POST(request({ employeeId: entry.employeeId, month: "2026-10", item: item() }))).status).toBe(409);
    expect(rollback).toHaveBeenCalledOnce();
    expect(commit).not.toHaveBeenCalled();
  });
  it("rejects requests outside the local testing environment", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("ฐานข้อมูล");
    expect((await POST(request({}))).status).toBe(503);
  });
});

it("opens and edits accommodation-only records without touching evidence storage", async () => {
  rows = [{ ...row, data: { ...entry, kind: "accommodation", imageId: "", expense: { accommodation: 1200, perDiem: 0 } } }];
  const opened = await GET(request());
  expect(opened.status).toBe(200);
  const loaded = (await opened.json()).items[0];
  expect(loaded).toMatchObject({ accommodation: 1200, perDiem: 0, accommodationOnly: true, evidenceImage: null });
  expect(LocalEvidenceArchive.prototype.readEvidence).not.toHaveBeenCalled();
  const saved = await POST(request({ employeeId: entry.employeeId, month: "2026-10", item: { ...loaded, accommodation: 1500 } }));
  expect(saved.status).toBe(200);
  expect(updateBody).toMatchObject({ data: { expense: { accommodation: 1500, perDiem: 0 } } });
  expect(LocalEvidenceArchive.prototype.editEvidence).not.toHaveBeenCalled();
});


it("creates a web work entry with durable evidence, then returns the saved ID", async () => {
  const create = vi.spyOn(SupabaseLineStore.prototype, "createEmployeeEntry").mockResolvedValue(undefined);
  vi.spyOn(LocalEvidenceArchive.prototype, "saveEvidence").mockResolvedValue("local:" + "b".repeat(64));
  const response = await POST(request({ employeeId: entry.employeeId, month: "2026-10", operation: "create", item: { ...item(), id: "new-row", workDate: "2026-10-25", isNew: true } }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ id: "web:12345678:new-row" });
  expect(create).toHaveBeenCalledWith("web:12345678:new-row", entry.employeeId, expect.objectContaining({ imageId: "local:" + "b".repeat(64), expense: expect.objectContaining({ evidenceImage: null, isNew: false }) }));
});
it("does not create duplicate dates or accept new entries with fake expired evidence", async () => {
  const create = vi.spyOn(SupabaseLineStore.prototype, "createEmployeeEntry").mockResolvedValue(undefined);
  expect((await POST(request({ employeeId: entry.employeeId, month: "2026-10", operation: "create", item: { ...item(), id: "new-row" } }))).status).toBe(409);
  expect((await POST(request({ employeeId: entry.employeeId, month: "2026-10", operation: "create", item: { ...item(), id: "new-row", workDate: "2026-10-25", evidenceImage: null, evidenceExpired: true } }))).status).toBe(400);
  expect(create).not.toHaveBeenCalled();
});
it("deletes only an existing row belonging to the chosen employee and month", async () => {
  const remove = vi.spyOn(SupabaseLineStore.prototype, "deleteEmployeeEntry").mockResolvedValue(undefined);
  const body = { employeeId: entry.employeeId, month: "2026-10", id: row.id };
  expect((await DELETE(request(body))).status).toBe(200);
  expect(remove).toHaveBeenCalledWith(row.id, entry.employeeId, entry);
  expect((await DELETE(request({ ...body, id: "foreign" }))).status).toBe(404);
  expect((await DELETE(request({ ...body, month: "2026-08" }))).status).toBe(400);
  expect(remove).toHaveBeenCalledOnce();
});


it("loads and edits a LINE receipt on a date shared with a work entry", async () => {
  rows = [{ id: row.id, data: { ...entry, kind: "other", otherExpense: 1250.5, expense: { perDiem: 0, otherExpense: 1250.5 } } }, { id: "work-same-date", data: entry }];
  const loaded = await GET(request());
  const body = await loaded.json();
  expect(body.items[0]).toMatchObject({ otherExpenseOnly: true, otherExpense: 1250.5, perDiem: 0 });
  const saved = await POST(request({ employeeId: entry.employeeId, month: "2026-10", item: { ...body.items[0], otherExpense: 75.25 } }));
  expect(saved.status).toBe(200);
  expect(updateBody).toMatchObject({ data: { kind: "other", expense: { otherExpenseOnly: true, otherExpense: 75.25, perDiem: 0 } } });
});
