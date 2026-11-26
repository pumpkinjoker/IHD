import { previousExpenseMonth } from "@/lib/dates/expense-period";
import { randomUUID } from "node:crypto";
import {
  INITIAL_EMPLOYEE_INTAKE_STATE, transitionEmployeeIntake,
  type EmployeeLookup, type IntakeEmployee, type EmployeeIntakeResult
} from "./employee-intake";
import { bangkokDate, type IntakeReply } from "./intake";
import { LineMediaRejected, LineReplyRejected } from "./client";
import { eventToIntakeAction, type LineEvent } from "./webhook";
import type { LineStore } from "./store";
import type { DurableLineReceiver } from "./webhook-handler";
import { parseRecordCommand, parseRecordPostback, recordReply } from "./records";
import { parseSummaryCommand, parseSummaryPostback, parseSummaryLink, parseSummaryLinkPostback } from "./summary";

export type ReceiverDependencies = {
  summary?: (employee: IntakeEmployee, month: string, offset: number, hasDraft: boolean) => Promise<IntakeReply>;
  summaryLink?: (employee: IntakeEmployee, month: string, hasDraft: boolean) => Promise<IntakeReply>;
  store: LineStore;
  employees: EmployeeLookup;
  line: {
    reply(token: string, reply: IntakeReply): Promise<void>;
    image(messageId: string): Promise<{ bytes: Uint8Array; mimeType: string }>;
  };
  archive: {
    saveEvidence(input: { messageId: string; workDate: string; employee: IntakeEmployee; bytes: Uint8Array; mimeType: string }): Promise<string>;
    placeEvidence(reference: string, employee: IntakeEmployee, date: string): Promise<void>;
  };
};

export function createLineReceiver(deps: ReceiverDependencies): DurableLineReceiver {
  async function deliver(event: LineEvent, reply: IntakeReply | null) {
    if (!reply || !event.replyToken) {
      await deps.store.replyStatus(event.webhookEventId, "rejected");
      return;
    }
    try {
      await deps.line.reply(event.replyToken, reply);
      await deps.store.replyStatus(event.webhookEventId, "sent");
    } catch (error) {
      if (error instanceof LineReplyRejected && error.status === 400) {
        // Reply tokens expire and can only be used once; never push a duplicate
        // confirmation as fallback. Preserve the saved data and terminal status.
        await deps.store.replyStatus(event.webhookEventId, "rejected");
        console.warn("LINE reply rejected; inspect server-only event delivery status");
      } else throw error;
    }
  }

  return {
    async receive(events) {
      for (const event of events) {
        if (event.source.type !== "user" || !event.source.userId) continue;
        let action = event.type === "follow" ? { type: "start" as const } : eventToIntakeAction(event);
        if (!action) continue;
        const lease = randomUUID();
        const claim = await deps.store.begin(event, lease);
        if (claim.kind === "busy") throw new Error("Conversation is processing another event");
        if (claim.kind === "ignored") continue;
        if (claim.kind === "duplicate") {
          if (claim.replyStatus === "pending") await deliver(event, claim.reply);
          continue;
        }
        let hasMediaLease = false;
        try {
          const current = claim.state?.conversation ?? INITIAL_EMPLOYEE_INTAKE_STATE;
          const now = new Date(event.timestamp);
          const month = bangkokDate(now).slice(0, 7);
          const menuRequest = Boolean(current.employee && action.type === "text" && action.text.trim() === "เมนู");
          let summaryRequest = deps.summary && action.type === "text" && current.employee && current.onboarding === "idle" ? parseSummaryCommand(action.text, month) : null;
          let linkRequest = deps.summaryLink && action.type === "text" && current.employee && current.onboarding === "idle" ? parseSummaryLink(action.text, month) : null;
          let staleButton = false;
          let recordRequest = action.type === "text" && current.employee &&
            ["idle", "review"].includes(current.intake.step) ? parseRecordCommand(action.text, bangkokDate(now).slice(0, 7)) : null;
          if (event.type === "postback" && event.postback) {
            const [data, context] = event.postback.data.split("|");
            recordRequest = parseRecordPostback(data);
            summaryRequest = deps.summary ? parseSummaryPostback(data) : null;
            linkRequest = deps.summaryLink ? parseSummaryLinkPostback(data) : null;
            // Permanent menu actions can start either kind of draft without context.
            staleButton = !["intake:start", "intake:accommodation", "intake:other"].includes(data) && (!context || context !== claim.state?.buttonContext);
            action = eventToIntakeAction({ ...event, postback: { data } })!;
          }
          if (action.type === "text" && ["เพิ่มข้อมูล", "เพิ่มข้อมูลหน้างาน"].includes(action.text.trim()) && current.onboarding === "idle" && current.intake.step === "idle") {
            action = { type: "start" };
          }
          if (action.type === "text" && action.text.trim() === "เบิกค่าที่พัก" && current.onboarding === "idle" && current.intake.step === "idle") action = { type: "startAccommodation" };
          if (action.type === "text" && /^เบิกอื่น\s*ๆ$/.test(action.text.trim()) && current.onboarding === "idle" && current.intake.step === "idle") action = { type: "startOther" };
          const validPhotoStep = action.type === "image" && current.employee &&
            (current.intake.step === "idle" || current.intake.step === "photo");
          let mediaError: string | null = null;
          if (validPhotoStep && action.type === "image") {
            const active = await deps.employees(current.employee!.employeeId);
            if (active?.active) {
              hasMediaLease = await deps.store.claimMedia(lease);
              if (!hasMediaLease) throw new Error("Media archive is busy");
              try {
                const media = await deps.line.image(action.imageId);
                const reference = await deps.archive.saveEvidence({
                  messageId: action.imageId, workDate: current.intake.draft?.workDate ?? bangkokDate(now),
                  employee: active, ...media
                });
                if (!/^(drive:[A-Za-z0-9_-]+|(?:local|supabase):[a-f0-9]{64})$/.test(reference)) throw new Error("Evidence was not archived");
                action = { type: "image", imageId: reference };
              } catch (error) {
                if (error instanceof LineMediaRejected) mediaError = error.message;
                else throw error;
              }
            }
          }
          let result: EmployeeIntakeResult = mediaError ? {
            state: current, reply: { text: mediaError, buttons: [{ label: "ยกเลิก", data: "intake:cancel" }] }
          } : staleButton ? {
            state: current,
            reply: { text: "ปุ่มนี้เป็นของขั้นตอนก่อนหน้า กรุณาทำขั้นตอนปัจจุบันต่อ หรือยกเลิกเพื่อเริ่มใหม่ครับ",
              buttons: [{ label: "ยกเลิก", data: "intake:cancel" }] }
          } : linkRequest && current.employee && deps.summaryLink ? {
            state: current,
            reply: await deps.summaryLink(current.employee, linkRequest.month, current.intake.step !== "idle")
          } : summaryRequest && current.employee && deps.summary ? {
            state: current,
            reply: await deps.summary(current.employee, summaryRequest.month, summaryRequest.offset, current.intake.step !== "idle")
          } : menuRequest ? {
            state: current, reply: { text: "เลือกเมนูได้เลยครับ รายการที่กำลังกรอกยังอยู่เหมือนเดิม", buttons: [current.intake.step !== "idle" ? { label: "กลับรายการที่ค้าง", data: "intake:resume" } : { label: "เพิ่มข้อมูล", data: "intake:start" }] }
          } : recordRequest && current.employee ? {
            state: current,
            reply: recordReply(await deps.store.listEntries(event.source.userId, current.employee.employeeId, recordRequest.month, recordRequest.offset),
              recordRequest.month, recordRequest.offset, current.intake.step === "review")
          } : await transitionEmployeeIntake(current, action, now, deps.employees);
          if (result.entry) {
            hasMediaLease = hasMediaLease || await deps.store.claimMedia(lease);
            if (!hasMediaLease) throw new Error("Media archive is busy");
            if (result.entry.kind !== "other" && await deps.store.hasEntryForDate(result.entry.employeeId, result.entry.workDate, result.entry.kind === "accommodation" ? "accommodation" : "work")) {
              result = { state: current, reply: { text: `วันที่ ${result.entry.workDate} มีรายการ${result.entry.kind === "accommodation" ? "ค่าที่พัก" : "หน้างาน"}แล้วครับ กรุณาแก้ไขยอดเดิมในเอกสาร หรือเปลี่ยนวันที่`, buttons: [{ label: "เปลี่ยนวันที่", data: "intake:edit:date" }, { label: "ยกเลิก", data: "intake:cancel" }] } };
            } else if (result.entry.imageId) await deps.archive.placeEvidence(result.entry.imageId, result.state.employee!, result.entry.workDate);
          }
          const buttons = [...result.reply.buttons];
          if (result.state.employee && result.state.onboarding === "idle" && result.state.intake.step === "idle") buttons.push({ label: "เบิกค่าที่พัก", data: "intake:accommodation" }, { label: "เบิกอื่น ๆ", data: "intake:other" });
          const summaryData = `summary:${linkRequest?.month || summaryRequest?.month || recordRequest?.month || month}:0`;
          if (deps.summary && result.state.employee && result.state.onboarding === "idle" && !buttons.some((button) => button.data === summaryData) && (menuRequest || summaryRequest || recordRequest || result.state.intake.step === "idle" || (result.state.intake.step === "photo" && !result.state.intake.draft?.imageId))) {
            buttons.push({ label: "ตารางสรุป", data: summaryData });
          }
          // Anchor navigation to the current Bangkok month, even while viewing last month.
          // Keep labels within 20 characters so navigation stays in LINE quick replies.
          const previousSummaryData = `summary:${previousExpenseMonth(now)}:0`;
          if (deps.summary && result.state.employee && result.state.onboarding === "idle" &&
            (menuRequest || summaryRequest || linkRequest || recordRequest || result.state.intake.step === "idle" ||
              (result.state.intake.step === "photo" && !result.state.intake.draft?.imageId)) &&
            !buttons.some(button => button.data === previousSummaryData)) {
            buttons.push({ label: "ตารางของเดือนที่แล้ว", data: previousSummaryData });
          }
          if (menuRequest && deps.summaryLink && result.state.employee && result.state.onboarding === "idle") {
            buttons.push({ label: "ลิงก์เอกสารเบิก", data: `summary-link:${month}` });
          }
          if (deps.summary && result.state.employee && result.state.onboarding === "idle" && (summaryRequest || linkRequest)) {
            const currentSummaryData = `summary:${month}:0`;
            if (!buttons.some(button => button.data === currentSummaryData)) buttons.push({ label: "ตารางสรุปเดือนนี้", data: currentSummaryData });
          }
          for (const button of buttons) if (button.data === previousSummaryData) button.label = "ตารางของเดือนที่แล้ว";
          const rank = (data: string) => data === "intake:start" ? 0 : data.startsWith("summary:") ? 1 : data.startsWith("summary-link:") ? 2 : 3;
          const navigation = buttons.filter((button) => rank(button.data) < 3).sort((a, b) => rank(a.data) - rank(b.data));
          let navigationIndex = 0;
          const ordered = buttons.map((button) => rank(button.data) < 3 ? navigation[navigationIndex++] : button);
          const reply: IntakeReply = {
            ...result.reply,
            buttons: ordered.map((button) => ({ ...button, data: `${button.data}|${event.webhookEventId}` }))
          };
          // Entry creation, clearing the draft and recording the reply are atomic.
          await deps.store.finish(event, lease, { conversation: result.state, buttonContext: event.webhookEventId }, result.entry, reply);
          await deliver(event, reply);
        } catch (error) {
          await deps.store.release(event.source.userId, lease);
          throw error;
        } finally {
          if (hasMediaLease) await deps.store.releaseMedia(lease);
        }
      }
    }
  };
}
