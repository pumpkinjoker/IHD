import { expect, test } from "@playwright/test";
import path from "node:path";
import masterData from "../../src/data/master-data.json";
import { bangkokDate } from "../../src/lib/line/intake";

const currentMonth = bangkokDate(new Date()).slice(0, 7);
const workDate = `${currentMonth}-01`;

test("creates and previews an expense request draft", async ({ page }) => {
  const team = masterData.teams[1];
  const requester = team.members[0];
  const approver = masterData.approvers.authorizedBy;
  const consoleErrors: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    consoleErrors.push(error.message);
  });

  await page.goto("/");
  await page.getByRole("link", { name: /เอกสารเบิกเงิน/ }).click();

  await expect(page).toHaveURL(/\/documents\/expense-request\/new$/);
  await expect(page.getByLabel("เวลาเริ่มต้น")).toHaveValue("08:00");
  await expect(page.getByLabel("เวลาสิ้นสุด")).toHaveValue("17:00");
  await expect(page.getByLabel("จำนวนกิโลเมตร")).toHaveValue("");
  await expect(page.getByLabel("ค่าเบี้ยเลี้ยง")).toHaveValue("300");
  await expect(page.getByRole("button", { name: "เพิ่มรายการงาน" })).toBeVisible();
  expect(
    await page.locator("form").evaluate((form) => {
      const workItemCard = Array.from(form.querySelectorAll("section")).find(
        (section) => section.textContent?.includes("รายการที่ 1")
      );
      const addButton = Array.from(form.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("เพิ่มรายการงาน")
      );

      return Boolean(
        workItemCard &&
          addButton &&
          workItemCard.compareDocumentPosition(addButton) &
            Node.DOCUMENT_POSITION_FOLLOWING
      );
    })
  ).toBe(true);
  await expect(page.getByLabel("ผู้ขอเบิก")).toBeDisabled();
  await page.getByLabel("ทีม").click();
  await page.getByRole("option", { name: team.name }).click();
  await expect(page.getByLabel("ผู้ขอเบิก")).toBeEnabled();
  await page.getByLabel("ผู้ขอเบิก").click();
  await page
    .getByLabel("ค้นหาชื่อหรือรหัสพนักงาน")
    .fill(requester.firstName);
  await expect(
    page.getByRole("option", { name: new RegExp(requester.name) })
  ).toBeVisible();
  await page
    .getByRole("option", { name: new RegExp(requester.name) })
    .click();
  await expect(page.getByText(requester.employeeId)).toBeVisible();
  await expect(page.getByText(requester.email)).toBeVisible();
  await expect(page.getByText(requester.position)).toBeVisible();
  await expect(
    page.getByRole("definition").filter({ hasText: team.name })
  ).toBeVisible();

  await page.getByLabel("วันที่เอกสาร").fill(workDate);
  await page.getByLabel("วันที่ปฏิบัติงาน").fill(workDate);
  await page.getByLabel("หัวข้องาน").fill("ถ่ายวิดีโอ");
  await page.getByLabel("เวลาเริ่มต้น").fill("08:00");
  await page.getByLabel("เวลาสิ้นสุด").fill("17:00");
  await page.getByLabel("สถานที่").fill("Marketing");
  await page.getByLabel("ค่าเบี้ยเลี้ยง").fill("1500");

  const evidenceImagePath = path.resolve("public/brand/toa-logo.png");
  const evidenceFileChooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "อัปโหลดรูป" }).click();
  await (await evidenceFileChooserPromise).setFiles(evidenceImagePath);
  await expect(page.getByText(/ไฟล์: toa-logo\.png/)).toBeVisible();

  await page.getByRole("button", { name: "ลบรูป" }).click();
  await expect(page.getByText(/ไฟล์: toa-logo\.png/)).toHaveCount(0);

  const evidenceDropTransfer = await page.evaluateHandle(async () => {
    const response = await fetch("/brand/toa-logo.png");
    const blob = await response.blob();
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(
      new File([blob], "toa-logo.png", { type: "image/png" })
    );

    return dataTransfer;
  });

  await page
    .getByTestId("evidence-drop-zone")
    .dispatchEvent("drop", { dataTransfer: evidenceDropTransfer });
  await expect(page.getByText(/ไฟล์: toa-logo\.png/)).toBeVisible();

  await page.getByRole("button", { name: "ลบรูป" }).click();
  await page
    .getByLabel("พื้นที่แนบรูปหลักฐานรายการที่ 1")
    .evaluate(async (dropZone) => {
      const response = await fetch("/brand/toa-logo.png");
      const blob = await response.blob();
      const clipboardData = new DataTransfer();
      clipboardData.items.add(
        new File([blob], "pasted-logo.png", { type: "image/png" })
      );
      dropZone.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          clipboardData
        })
      );
    });
  await expect(page.getByText(/ไฟล์: pasted-logo\.png/)).toBeVisible();

  await page.getByRole("button", { name: "ยืนยันและดูตัวอย่าง" }).click();

  await expect(page).toHaveURL(/\/documents\/expense-request\/preview$/);
  await expect(page.locator(".expense-request-page")).toHaveCount(2);
  await expect(page.locator(".expense-table tbody tr")).toHaveCount(17);
  await expect(page.locator(".expense-empty-row")).toHaveCount(16);
  expect(
    await page
      .locator(".expense-page-shell")
      .first()
      .locator(".expense-request-page")
      .evaluate(
        (pageElement) => pageElement.scrollHeight <= pageElement.clientHeight + 1
      )
  ).toBe(true);
  await expect(page.getByText("Page 1 · Expense Request")).toBeVisible();
  await expect(page.getByText("Page 2 · Supporting Evidence")).toBeVisible();
  await expect(page.getByRole("button", { name: "ย้อนกลับ" })).toBeVisible();
  await expect(page.getByRole("button", { name: "ดาวน์โหลด PDF" })).toBeVisible();
  await expect(page.getByRole("button", { name: "พิมพ์เอกสาร" })).toBeVisible();
  await expect(page.getByRole("button", { name: "สร้างใหม่" })).toBeVisible();
  await expect(
    page.locator(".expense-page-shell").first().locator("img[alt='TOA logo']")
  ).toHaveCount(0);
  await expect(
    page.locator(".supporting-evidence-page img[alt='TOA logo']")
  ).toBeVisible();
  await expect(
    page.getByText("บันทึกเบี้ยเลี้ยง - การปฏิบัติงานนอกบริษัท")
  ).toBeVisible();
  await expect(
    page.getByText(`ผู้ปฏิบัติงาน: ${requester.name}`)
  ).toBeVisible();
  await expect(page.getByText(`ผู้อนุมัติ: ${approver.name}`)).toBeVisible();
  await expect(page.getByText(new Intl.DateTimeFormat("th-TH", {
    day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Bangkok"
  }).format(new Date(`${workDate}T00:00:00+07:00`)))).toBeVisible();
  await expect(page.locator(".expense-purpose-cell")).toHaveCSS(
    "text-align",
    "left"
  );
  await expect(page.locator(".expense-purpose-cell")).toHaveCSS(
    "font-weight",
    "400"
  );
  await expect(page.locator(".expense-money-cell").first()).toHaveCSS(
    "text-align",
    "center"
  );
  await expect(
    page.locator(".expense-signature-section").getByText(requester.name)
  ).toBeVisible();
  await expect(
    page.locator(".expense-signature-section").getByText(approver.name)
  ).toBeVisible();
  await expect(
    page.locator(".expense-signature-section").getByText(approver.position)
  ).toBeVisible();
  await expect(page.getByText("ฝ่ายบัญชีทั่วไป")).toBeVisible();
  await expect(page.getByText("1,500.00").first()).toBeVisible();
  await expect(page.getByText("หนึ่งพันห้าร้อยบาทถ้วน")).toBeVisible();
  await expect(
    page.locator("img[alt='หลักฐานประกอบรายการที่ 1']")
  ).toBeVisible();
  expect(
    await page.locator(".expense-request-page *").evaluateAll((nodes) =>
      nodes.filter((node) => {
        if (node.closest(".supporting-evidence-page")) {
          return false;
        }

        const weight = window.getComputedStyle(node).fontWeight;

        return Number.parseInt(weight, 10) >= 600;
      }).length
    )
  ).toBe(0);

  await page.getByRole("button", { name: "ย้อนกลับ" }).click();

  await expect(page).toHaveURL(/\/documents\/expense-request\/new$/);
  await expect(page.getByLabel("ทีม")).toHaveText(team.name);
  await expect(page.getByLabel("ผู้ขอเบิก")).toHaveText(requester.name);
  await expect(page.getByLabel("วันที่เอกสาร")).toHaveValue(workDate);
  await expect(page.getByLabel("หัวข้องาน")).toHaveValue("ถ่ายวิดีโอ");
  await expect(page.getByLabel("ค่าเบี้ยเลี้ยง")).toHaveValue("1500");
  await expect(page.getByText(/ไฟล์: pasted-logo\.png/)).toBeVisible();
  await page.getByRole("button", { name: "ลบรายการที่ 1", exact: true }).click();
  await expect(page.getByLabel("หัวข้องาน")).toHaveValue("");
  await expect(page.getByLabel("วันที่ปฏิบัติงาน")).toHaveValue("");
  await expect(page.getByText(/ไฟล์: pasted-logo\.png/)).toHaveCount(0);
  await expect(page.getByLabel("ผู้ขอเบิก")).toHaveText(requester.name);
  expect(consoleErrors).toEqual([]);
});

test("creates a preview with eleven expense items", async ({ page }) => {
  const team = masterData.teams[0];
  const requester = team.members[0];
  const pageErrors: string[] = [];

  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/documents/expense-request/new");
  await page.getByLabel("ทีม").click();
  await page.getByRole("option", { name: team.name }).click();
  await page.getByLabel("ผู้ขอเบิก").click();
  await page
    .getByRole("option", { name: new RegExp(requester.name) })
    .click();
  await page.getByLabel("วันที่เอกสาร").fill(`${currentMonth}-03`);
  const largeEvidenceBase64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 900;
    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("Canvas is unavailable");
    }

    const image = context.createImageData(canvas.width, canvas.height);
    let seed = 42;

    for (let index = 0; index < image.data.length; index += 4) {
      seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
      image.data[index] = seed & 255;
      image.data[index + 1] = (seed >>> 8) & 255;
      image.data[index + 2] = (seed >>> 16) & 255;
      image.data[index + 3] = 255;
    }

    context.putImageData(image, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const largeEvidence = {
    name: "large-evidence.png",
    mimeType: "image/png",
    buffer: Buffer.from(largeEvidenceBase64, "base64")
  };

  for (let index = 0; index < 11; index += 1) {
    if (index > 0) {
      await page.getByRole("button", { name: "เพิ่มรายการงาน" }).click();
    }

    await page
      .getByLabel("วันที่ปฏิบัติงาน")
      .nth(index)
      .fill(`${currentMonth}-${String(index + 1).padStart(2, "0")}`);
    await page.getByLabel("หัวข้องาน").nth(index).fill(`รายการที่ ${index + 1}`);
    await page
      .locator('input[type="file"]')
      .nth(index)
      .setInputFiles(largeEvidence);
  }

  await expect(page.getByText(/ไฟล์: large-evidence\.png/)).toHaveCount(11);
  await page.getByRole("button", { name: "ยืนยันและดูตัวอย่าง" }).click();

  await expect(page).toHaveURL(/\/documents\/expense-request\/preview$/);
  await expect(
    page.locator("img[alt^='หลักฐานประกอบรายการที่']")
  ).toHaveCount(11);
  expect(pageErrors).toEqual([]);
});
