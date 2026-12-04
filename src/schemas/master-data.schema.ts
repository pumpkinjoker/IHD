import { z } from "zod";

const rawTeamMemberSchema = z
  .object({
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    name: z.string().min(1),
    employeeId: z.string().min(1),
    email: z.string().email(),
    position: z.string().min(1)
  })
  .strict();

export const teamSchema = z
  .object({
    key: z.string().min(1),
    name: z.string().min(1),
    members: z.array(rawTeamMemberSchema).min(1)
  })
  .strict()
  .transform((team) => ({
    ...team,
    members: team.members.map((member) => ({
      ...member,
      department: team.name
    }))
  }));

export const approverSchema = z
  .object({
    employeeId: z.string().min(1).optional(),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    name: z.string(),
    position: z.string()
  })
  .strict();

export const masterDataSchema = z
  .object({
    teams: z.array(teamSchema).min(1),
    approvers: z
      .object({
        authorizedBy: approverSchema,
        reviewedBy: approverSchema,
        byTeam: z.record(z.string(), z.object({ employeeId: z.string().min(1), includeDepartmentInPosition: z.boolean().optional(), maxAmount: z.number().finite().nonnegative().optional() }).strict()).optional()
      })
      .strict()
  })
  .strict()
  .superRefine((data, ctx) => {
    const teamKeys = new Set<string>();
    const teamNames = new Set<string>();
    const employeeIds = new Set<string>();
    for (const team of data.teams) {
      if (teamKeys.has(team.key) || teamNames.has(team.name)) {
        ctx.addIssue({ code: "custom", message: "Duplicate team key or name" });
      }
      teamKeys.add(team.key);
      teamNames.add(team.name);
      for (const member of team.members) {
        if (employeeIds.has(member.employeeId)) {
          ctx.addIssue({ code: "custom", message: "Duplicate employee ID" });
        }
        employeeIds.add(member.employeeId);
      }
    }
    for (const [key, approver] of Object.entries(data.approvers.byTeam ?? {})) {
      const team = data.teams.find((team) => team.key === key);
      if (!team?.members.some((member) => member.employeeId === approver.employeeId)) {
        ctx.addIssue({ code: "custom", message: "Team approver must reference a member of that team" });
      }
    }
  });

export type Approver = z.infer<typeof approverSchema>;
export type MasterData = z.infer<typeof masterDataSchema>;
export type Team = MasterData["teams"][number];
export type TeamMember = Team["members"][number];
