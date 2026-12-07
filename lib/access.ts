/**
 * Role-based access (who sees and changes what).
 *  Promoter     - own firm's projects; full access
 *  Professional - only projects they are assigned to; can mark their own
 *                 certificate as received (upload). Never sees buyer details.
 *  Coordinator  - all managed-service client firms; can update statuses and
 *                 assignments but cannot mark anything "uploaded on portal"
 *  Admin        - everything
 */
import { prisma } from "./db";
import type { SessionUser } from "./session";

export async function visibleProjectIds(user: SessionUser): Promise<string[]> {
  const base = { deletedAt: null };
  let where: object;
  switch (user.role) {
    case "ADMIN":
      where = base;
      break;
    case "COORDINATOR":
      where = { ...base, firm: { managedService: true, deletedAt: null } };
      break;
    case "PROMOTER":
      where = { ...base, firmId: user.firmId ?? "-" };
      break;
    case "PROFESSIONAL": {
      const pid = user.professionalId ?? "-";
      where = {
        ...base,
        OR: [
          { quarters: { some: { assignments: { some: { professionalId: pid, deletedAt: null } } } } },
          { annualAudits: { some: { auditorId: pid } } },
        ],
      };
      break;
    }
  }
  const rows = await prisma.project.findMany({ where, select: { id: true }, orderBy: { name: "asc" } });
  return rows.map((r) => r.id);
}

export async function canSeeProject(user: SessionUser, projectId: string): Promise<boolean> {
  return (await visibleProjectIds(user)).includes(projectId);
}

export const canViewBuyerData = (u: SessionUser) => u.role === "PROMOTER" || u.role === "ADMIN";
export const canMarkSubmitted = (u: SessionUser) => u.role === "PROMOTER" || u.role === "ADMIN";
export const canAssign = (u: SessionUser) => u.role === "PROMOTER" || u.role === "COORDINATOR" || u.role === "ADMIN";
export const canViewAudit = (u: SessionUser) => u.role !== "PROFESSIONAL";
/** Upload, import and undo files (bank statements; ledgers later). Professionals only view. */
export const canImport = (u: SessionUser) => u.role === "PROMOTER" || u.role === "COORDINATOR" || u.role === "ADMIN";

export const FORM_STATUSES = ["NOT_STARTED", "DATA_SHARED", "RECEIVED", "UPLOADED_BY_PROMOTER"] as const;
export type FormStatusValue = (typeof FORM_STATUSES)[number];

/** Which statuses this user may set on a form. `issuerRoles` = roles the user holds for that form. */
export function allowedStatuses(u: SessionUser, holdsIssuerRole: boolean): FormStatusValue[] {
  switch (u.role) {
    case "PROMOTER":
    case "ADMIN":
      return [...FORM_STATUSES];
    case "COORDINATOR":
      return ["NOT_STARTED", "DATA_SHARED", "RECEIVED"];
    case "PROFESSIONAL":
      return holdsIssuerRole ? ["RECEIVED"] : [];
  }
}
