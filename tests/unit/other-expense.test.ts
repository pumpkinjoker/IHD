import { expect, it } from "vitest";
import { reportWorkItem } from "@/lib/reports/monthly-report";
import { calculateExpenseRowTotal } from "@/lib/calculations/expense";
import { isStandaloneEvidence } from "@/lib/expense-request/evidence-pagination";
import { expenseRequestFormSchema } from "@/schemas/expense-request-form.schema";
import { INITIAL_EMPLOYEE_INTAKE_STATE, transitionEmployeeIntake } from "@/lib/line/employee-intake";

it("preserves other expenses and saved web edits without introducing daily allowance", () => {
  const data = { kind: "other" as const, workDate: "2026-11-01", subject: "ค่าอุปกรณ์", location: "", otherExpense: 1250.5 };
  const receipt = reportWorkItem({ id: "receipt", data });
  expect(receipt).toMatchObject({ perDiem: 0, otherExpense: 1250.5, otherExpenseOnly: true, startTime: "", endTime: "" });
  expect(calculateExpenseRowTotal(receipt)).toBe(1250.5);
  const edited = reportWorkItem({ id: "receipt", data: { ...data, expense: { otherExpense: 75.25 } } });
  expect(calculateExpenseRowTotal(edited)).toBe(75.25);
  expect(isStandaloneEvidence(edited)).toBe(true);
  expect(isStandaloneEvidence({ otherExpense: 100 })).toBe(true);
  expect(isStandaloneEvidence({ otherExpense: null })).toBe(false);
  const evidenceImage = { fileName: "receipt.png", mimeType: "image/png", dataUrl: "data:image/png;base64,AAAA" };
  const work = { ...receipt, id: "work", otherExpenseOnly: false, evidenceImage };
  const form = { teamKey: "team", requesterKey: "12345678", documentDate: data.workDate, workItems: [work, { ...receipt, evidenceImage }] };
  expect(expenseRequestFormSchema.safeParse(form).success).toBe(true);
  expect(expenseRequestFormSchema.safeParse({ ...form, workItems: [work, { ...work, id: "duplicate" }] }).success).toBe(false);
});

it("remembers other-expense selection through first-time employee registration", async () => {
  const employee = { employeeId: "12345678", name: "ทดสอบ", active: true };
  const now = new Date("2026-11-26T01:00:00Z");
  const start = await transitionEmployeeIntake(INITIAL_EMPLOYEE_INTAKE_STATE, { type: "startOther" }, now, () => employee);
  const selected = await transitionEmployeeIntake(start.state, { type: "text", text: employee.employeeId }, now, () => employee);
  const confirmed = await transitionEmployeeIntake(selected.state, { type: "confirmEmployee" }, now, () => employee);
  expect(confirmed.state.intake).toMatchObject({ step: "photo", draft: { kind: "other" } });
});
