import { calculateGrandTotal } from "@/lib/calculations/expense";
import { DocumentPage } from "./document-page";
import { isStandaloneEvidence } from "@/lib/expense-request/evidence-pagination";
import { paginateEvidenceItems } from "@/lib/expense-request/evidence-pagination";
import { findApproverForRequester, findRequesterByKey } from "@/lib/master-data";
import type { ExpenseRequestForm } from "@/types/expense-request";
import type { TeamMember } from "@/types/master-data";
import { ExpenseRequestDocument } from "./expense-request-document";
import { SupportingEvidencePage } from "./supporting-evidence-page";

type DocumentPackagePreviewProps = {
  draft: ExpenseRequestForm;
  requesterOverride?: TeamMember;
};

export function DocumentPackagePreview({ draft, requesterOverride }: DocumentPackagePreviewProps) {
  const requester = requesterOverride ?? findRequesterByKey(draft.requesterKey);
  const grandTotal = calculateGrandTotal(draft.workItems);
  const evidencePages = paginateEvidenceItems(draft.workItems.filter(item => !item.accommodationOnly && !isStandaloneEvidence(item)));
  const receipts = draft.workItems.filter(item => isStandaloneEvidence(item) && item.evidenceImage);
  const evidencePageItemStartIndexes = evidencePages.map((_, index) =>
    evidencePages
      .slice(0, index)
      .reduce((total, pageItems) => total + pageItems.length, 0)
  );

  return (
    <div className="expense-document-stack">
      <section className="expense-page-shell">
        <p className="expense-page-caption no-print">Page 1 · Expense Request</p>
        <ExpenseRequestDocument draft={draft} requesterOverride={requesterOverride} />
      </section>

      {evidencePages.map((items, index) => (
        <section
          className="expense-page-shell"
          key={`supporting-evidence-${index}`}
        >
          <p className="expense-page-caption no-print">
            Page {index + 2} · Supporting Evidence
          </p>
          <SupportingEvidencePage
            approver={findApproverForRequester(requester, grandTotal)}
            isFirstEvidencePage={index === 0}
            items={items}
            pageItemStartIndex={evidencePageItemStartIndexes[index]}
            requester={requester}
          />
        </section>
      ))}
      {receipts.map((item, index) => (
        <section className="expense-page-shell" key={`receipt-${item.id}`}>
          <p className="expense-page-caption no-print">Page {evidencePages.length + index + 2} · หลักฐานค่าใช้จ่ายอื่น ๆ</p>
          <DocumentPage className="standalone-evidence-page">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt={`สลิปค่าใช้จ่ายอื่น ๆ: ${item.subject}`} className="standalone-evidence-image" src={item.evidenceImage!.dataUrl} />
          </DocumentPage>
        </section>
      ))}
    </div>
  );
}
