import { describe, expect, it } from "vitest";
import {
  findApproverForRequester,
  findRequesterByKey,
  findTeamByRequesterKey,
  masterData
} from "@/lib/master-data";

describe("master data", () => {
  it("loads validated team and approver data", () => {
    expect(masterData.teams).toHaveLength(3);
    expect(masterData.teams.map((team) => team.members.length)).toEqual([6, 3, 5]);
    expect(masterData.approvers.authorizedBy.position).toBe(
      "Head of marketing"
    );
  });

  it("sorts team members by Thai first name order", () => {
    expect(masterData.teams[0].members.map((member) => member.firstName)).toEqual([
      "ชินวัตร",
      "ธนากร",
      "นริศา",
      "บรรณพรต",
      "พัชรีพร",
      "วีรวุฒิ"
    ]);
  });

  it("finds requester by stable employee id key", () => {
    expect(findRequesterByKey("11200462")).toBeNull();
    expect(findRequesterByKey("11260708")).toMatchObject({
      name: "นริศา สุมะมานนท์",
      email: "narisa_s@toagroup.com",
      position: "Professional 2",
      department: "In House Production"
    });
    expect(findTeamByRequesterKey("11260708")?.key).toBe(
      "in-house-production"
    );
    expect(findRequesterByKey("11240219")?.email).toBe(
      "phatchareepron_l@toagroup.com"
    );
    expect(findRequesterByKey("11240752")?.email).toBe(
      "bunaprot_b@toagroup.com"
    );
    expect(findRequesterByKey("11260369")?.email).toBe(
      "thanakorn_f@toagroup.com"
    );
    expect(findRequesterByKey("11240248")?.email).toBe(
      "chinawat_t@toagroup.com"
    );
    expect(findRequesterByKey("11250707")?.department).toBe(
      "Corporate Marketing"
    );
    expect(findRequesterByKey("11250708")?.email).toBe(
      "pakawat_j@toagroup.com"
    );
  });

  it("finds the team for an existing requester", () => {
    expect(findTeamByRequesterKey("11260369")?.key).toBe(
      "in-house-production"
    );
    expect(findTeamByRequesterKey("11240479")?.key).toBe(
      "corporate-marketing"
    );
  });

  it("defaults to Noppakhun when no document total is provided", () => {
    for (const member of masterData.teams[0].members) {
      expect(findApproverForRequester(member)).toMatchObject({
        name: "นพคุณ ปัญญาเสริมสุข",
        position: "Head of marketing"
      });
    }
    for (const member of masterData.teams[1].members) {
      expect(findApproverForRequester(member)).toEqual(masterData.approvers.authorizedBy);
    }
    expect(findApproverForRequester(null)).toEqual(masterData.approvers.authorizedBy);
  });

  it("resolves the approver from the department of an archived requester", () => {
    const requester = { ...masterData.teams[0].members[0], employeeId: "archived" };
    expect(findApproverForRequester(requester)).toEqual(masterData.approvers.authorizedBy);
  });

  it("updates Bunaprot to S3 and routes his own requests to Noppakhun", () => {
    const requester = findRequesterByKey("11240752");
    expect(requester).toMatchObject({ name: "บรรณพรต บาลใจ", position: "S3" });
    expect(findApproverForRequester(requester)).toMatchObject({
      name: "นพคุณ ปัญญาเสริมสุข",
      position: "Head of marketing"
    });
    // Employee identity still prevents self-approval with an older report snapshot.
    expect(findApproverForRequester({ ...requester!, position: "S2" }))
      .toEqual(masterData.approvers.authorizedBy);
  });

  it.each([0, 1500, 2999.99, 3000])("uses Bunaprot for In House totals of %s baht", (amount) => {
    for (const requester of masterData.teams[0].members.filter(member => member.employeeId !== "11240752")) {
      expect(findApproverForRequester(requester, amount)).toMatchObject({
        employeeId: "11240752", name: "บรรณพรต บาลใจ", position: "S3, In House Production"
      });
    }
  });

  it.each([3000.01, 3001, 10000, NaN, Infinity, -1])("uses Noppakhun for In House totals above the limit or invalid totals: %s", (amount) => {
    expect(findApproverForRequester(masterData.teams[0].members[0], amount))
      .toEqual(masterData.approvers.authorizedBy);
  });

  it("uses current In House rules for archived requesters and avoids self-approval below the limit", () => {
    const archived = { ...masterData.teams[0].members[0], employeeId: "archived" };
    expect(findApproverForRequester(archived, 3000).name).toBe("บรรณพรต บาลใจ");
    expect(findApproverForRequester(findRequesterByKey("11240752"), 3000))
      .toEqual(masterData.approvers.authorizedBy);
  });

  it.each([3000, 3001])("preserves other teams' approvers at %s baht", (amount) => {
    expect(findApproverForRequester(masterData.teams[1].members[0], amount))
      .toEqual(masterData.approvers.authorizedBy);
    expect(findApproverForRequester(masterData.teams[2].members[1], amount).name).toBe("กิติชัย ซุง");
  });

  it("uses Kitichai M2 as the approver for Event directory requesters", () => {
    const requester = {
      ...masterData.teams[0].members[0],
      employeeId: "event-directory-employee",
      department: "Event Activation / Mkt"
    };
    expect(findApproverForRequester(requester)).toMatchObject({
      employeeId: "11240642", name: "กิติชัย ซุง", position: "M2, Event Activation / Mkt"
    });
  });

  it("routes Kitichai's own requests to Noppakhun using his employee ID", () => {
    const requester = {
      ...masterData.teams[0].members[0],
      employeeId: "11240642", name: "กิติชัย ซุง",
      department: "Event Activation / Mkt", position: "M2"
    };
    expect(findApproverForRequester(requester)).toEqual(masterData.approvers.authorizedBy);
  });

  it("uses the current directory department when an employee moves teams", () => {
    const requester = { ...masterData.teams[0].members[0], department: "Event Activation / Mkt" };
    expect(findApproverForRequester(requester).name).toBe("กิติชัย ซุง");
    expect(findApproverForRequester({ ...requester, department: "Other Team" }))
      .toEqual(masterData.approvers.authorizedBy);
  });

});
