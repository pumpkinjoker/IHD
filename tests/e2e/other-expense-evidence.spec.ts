import { expect, test } from "@playwright/test";
import { createDefaultExpenseWorkItem } from "../../src/lib/expense-request/form-defaults";
import masterData from "../../src/data/master-data.json";
import { EXPENSE_REQUEST_DRAFT_STORAGE_KEY } from "../../src/lib/storage/expense-request-session-storage";

test("prints other-expense receipts after all work-photo forms with their original proportions", async ({ page }) => {
  await page.goto("/");
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 1000;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#f3f4f6";
    ctx.fillRect(0, 0, 400, 1000);
    ctx.fillStyle = "#111";
    ctx.font = "30px sans-serif";
    ctx.fillText("RECEIPT", 100, 70);
    ctx.fillText("THB 1,250.50", 70, 900);
    return { fileName: "receipt.png", mimeType: "image/png" as const, dataUrl: canvas.toDataURL() };
  });
  const base = { ...createDefaultExpenseWorkItem(), workDate: "2026-11-01", subject: "งานหน้างาน", evidenceImage: image };
  const items = [
    { ...base, id: "web-receipt", subject: "สลิปจากเว็บ", otherExpense: 1250.5 },
    ...Array.from({ length: 5 }, (_, index) => ({ ...base, id: `work-${index}` })),
    { ...base, id: "line-receipt", subject: "สลิปจาก LINE", perDiem: 0, otherExpense: 50, otherExpenseOnly: true }
  ];
  const team = masterData.teams[0];
  await page.evaluate(({ key, data }) => sessionStorage.setItem(key, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), data })), {
    key: EXPENSE_REQUEST_DRAFT_STORAGE_KEY,
    data: { teamKey: team.key, requesterKey: team.members[0].employeeId, documentDate: "2026-11-01", workItems: items }
  });
  await page.goto("/documents/expense-request/preview");
  await expect(page.locator(".supporting-evidence-page")).toHaveCount(2);
  await expect(page.locator(".supporting-evidence-block")).toHaveCount(5);
  await expect(page.locator(".standalone-evidence-page")).toHaveCount(2);
  const classes = await page.locator(".expense-request-page").evaluateAll(nodes => nodes.map(node => node.className));
  expect(classes.slice(-2).every(name => name.includes("standalone-evidence-page"))).toBe(true);
  await page.emulateMedia({ media: "print" });
  for (const receipt of await page.locator(".standalone-evidence-page").all()) {
    await expect(receipt.locator(".supporting-evidence-form")).toHaveCount(0);
    const bounds = await receipt.locator("img").evaluate((img: HTMLImageElement) => {
      const box = img.getBoundingClientRect();
      const parent = img.parentElement!.getBoundingClientRect();
      return { width: box.width, height: box.height, pageHeight: parent.height, overflow: img.parentElement!.scrollHeight > img.parentElement!.clientHeight + 1, fit: getComputedStyle(img).objectFit };
    });
    expect(bounds.width).toBeGreaterThan(700);
    expect(bounds.height).toBeLessThan(bounds.pageHeight);
    expect(bounds.overflow).toBe(false);
    expect(bounds.fit).toBe("contain");
  }
  await page.emulateMedia({ media: "screen" });
  await page.locator(".standalone-evidence-page").first().screenshot({ path: "output/other-expense-receipt-preview.png" });
});
