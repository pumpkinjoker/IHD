import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { DocumentPackagePreview } from "@/components/documents/expense-request/document-package-preview";
import { createDefaultExpenseWorkItem } from "@/lib/expense-request/form-defaults";
import type { ExpenseRequestForm } from "@/types/expense-request";

beforeAll(() => vi.stubGlobal("React", React));
afterAll(() => vi.unstubAllGlobals());

it.each([1500, 3000, 3000.01, 3001, 10000])("prints both approvers on expense and evidence pages for a %s baht document", (total) => {
  const draft: ExpenseRequestForm = {
    teamKey: "in-house-production", requesterKey: "11240248", documentDate: "2026-12-04",
    workItems: [1500, total - 1500].map((amount, index) => ({
      ...createDefaultExpenseWorkItem(), id: `work-${index}`, workDate: "2026-12-04",
      subject: "ถ่ายวิดีโอ", location: "Marketing", perDiem: amount
    }))
  };
  const html = renderToStaticMarkup(React.createElement(DocumentPackagePreview, { draft }));
  for (const name of ["นพคุณ ปัญญาเสริมสุข", "บรรณพรต บาลใจ"]) {
    expect(html.match(new RegExp(name, "g"))).toHaveLength(2);
  }
  expect(html.match(/ผู้อนุมัติ/g)).toHaveLength(4);
});
