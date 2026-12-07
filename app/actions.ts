"use server";
/**
 * Every change in the app goes through these server actions.
 * Each one: checks the user's role and project access, refuses changes to a
 * locked quarter, writes the audit log, then returns to the page with a message.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { SESSION_COOKIE, currentUser } from "@/lib/session";
import { allowedStatuses, canAssign, canMarkSubmitted, canSeeProject, FormStatusValue, FORM_STATUSES } from "@/lib/access";
import { writeAudit } from "@/lib/audit";
import { addDays, isISODate, todayIST } from "@/lib/dates";
import { FORM_STATUS_LABEL } from "@/lib/project-data";
import { FormCode, formInfo, getRule } from "@/rules/gujarat";

function safePath(p: FormDataEntryValue | null): string {
  const s = typeof p === "string" ? p : "/";
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
}

function back(returnTo: string, msg: { error?: string; ok?: string }): never {
  const url = new URL(returnTo, "http://local");
  url.searchParams.delete("error");
  url.searchParams.delete("ok");
  if (msg.error) url.searchParams.set("error", msg.error);
  if (msg.ok) url.searchParams.set("ok", msg.ok);
  redirect(url.pathname + url.search);
}

export async function switchUser(formData: FormData) {
  const id = String(formData.get("userId") ?? "");
  const user = await prisma.user.findFirst({ where: { id, deletedAt: null } });
  if (user) (await cookies()).set(SESSION_COOKIE, user.id, { httpOnly: true, sameSite: "lax", path: "/" });
  redirect("/");
}

async function loadQuarterFor(quarterId: string, returnTo: string) {
  const user = await currentUser();
  const quarter = await prisma.quarter.findUnique({
    where: { id: quarterId },
    include: { assignments: { where: { deletedAt: null } } },
  });
  if (!quarter || !(await canSeeProject(user, quarter.projectId))) back(returnTo, { error: "Not allowed." });
  if (quarter.lockedAt) back(returnTo, { error: "This quarter is locked (marked submitted on portal). Changes are not allowed." });
  return { user, quarter };
}

export async function updateFormStatus(formData: FormData) {
  const returnTo = safePath(formData.get("returnTo"));
  const quarterId = String(formData.get("quarterId") ?? "");
  const form = String(formData.get("form") ?? "") as FormCode;
  const status = String(formData.get("status") ?? "") as FormStatusValue;
  const { user, quarter } = await loadQuarterFor(quarterId, returnTo);

  if (!getRule("tracker.forms", quarter.endDate).value.perQuarter.includes(form)) back(returnTo, { error: "Unknown form." });
  if (!FORM_STATUSES.includes(status)) back(returnTo, { error: "Unknown status." });
  const issuer = formInfo(form, quarter.endDate).issuedBy;
  const holdsIssuerRole =
    user.professionalId !== null && quarter.assignments.some((a) => a.professionalId === user.professionalId && a.role === issuer);
  if (!allowedStatuses(user, holdsIssuerRole).includes(status)) back(returnTo, { error: "Your role cannot set this status for this form." });

  const before = await prisma.formStatus.findUnique({ where: { quarterId_form: { quarterId, form } } });
  let certificateId = before?.certificateId ?? null;
  if (user.role === "PROFESSIONAL" && status === "RECEIVED") {
    // Phase 0 stands in for the upload of the signed certificate with a placeholder record.
    const cert = await prisma.certificate.create({
      data: {
        projectId: quarter.projectId,
        form,
        professionalId: user.professionalId,
        quarterId,
        issuedOn: todayIST(),
        fileName: `${form}_${todayIST()}_uploaded-by-professional_DEMO-PLACEHOLDER.pdf`,
        uploadedByUserId: user.id,
      },
    });
    certificateId = cert.id;
  }
  const after = await prisma.formStatus.upsert({
    where: { quarterId_form: { quarterId, form } },
    create: { quarterId, form, status, certificateId },
    update: { status, certificateId },
  });
  await writeAudit(user, "FORM_STATUS_CHANGED", "FormStatus", after.id, quarter.projectId, before ? { form, status: before.status } : null, { form, status, certificateId });
  revalidatePath("/", "layout");
  back(returnTo, { ok: `${form.replace("FORM_", "Form ")}: ${FORM_STATUS_LABEL[status]}.` });
}

export async function markSubmitted(formData: FormData) {
  const returnTo = safePath(formData.get("returnTo"));
  const quarterId = String(formData.get("quarterId") ?? "");
  const submittedOn = String(formData.get("submittedOn") ?? "");
  const { user, quarter } = await loadQuarterFor(quarterId, returnTo);
  if (!canMarkSubmitted(user)) back(returnTo, { error: "Only the promoter can mark a quarter as submitted on the portal." });
  const opensOn = addDays(quarter.endDate, getRule("qpr.window", addDays(quarter.endDate, 1)).value.opensDaysAfterQuarterEnd);
  if (!isISODate(submittedOn) || submittedOn < opensOn || submittedOn > todayIST()) {
    back(returnTo, { error: `Submission date must be between ${opensOn} (window opens) and today.` });
  }
  const after = await prisma.quarter.update({
    where: { id: quarterId },
    data: { status: "SUBMITTED_ON_PORTAL", submittedOn, lockedAt: new Date(), lockedByUserId: user.id },
  });
  await prisma.formStatus.upsert({
    where: { quarterId_form: { quarterId, form: "FORM_8" } },
    create: { quarterId, form: "FORM_8", status: "UPLOADED_BY_PROMOTER" },
    update: { status: "UPLOADED_BY_PROMOTER" },
  });
  await writeAudit(user, "QUARTER_SUBMITTED_AND_LOCKED", "Quarter", quarterId, quarter.projectId, { status: quarter.status }, { status: after.status, submittedOn });
  revalidatePath("/", "layout");
  back(returnTo, { ok: "Quarter marked as submitted on the portal and locked." });
}

export async function assignProfessional(formData: FormData) {
  const returnTo = safePath(formData.get("returnTo"));
  const quarterId = String(formData.get("quarterId") ?? "");
  const role = String(formData.get("role") ?? "");
  const professionalId = String(formData.get("professionalId") ?? "");
  const { user, quarter } = await loadQuarterFor(quarterId, returnTo);
  if (!canAssign(user)) back(returnTo, { error: "Your role cannot change assignments." });
  const pro = await prisma.professional.findFirst({ where: { id: professionalId, deletedAt: null } });
  if (!pro || pro.type !== role) back(returnTo, { error: "Pick a professional of the right type." });
  const existing = quarter.assignments.find((a) => a.role === role);
  const dueDate = addDays(quarter.endDate, getRule("qpr.window", addDays(quarter.endDate, 1)).value.dueDaysAfterQuarterEnd - 2);
  const after = await prisma.assignment.upsert({
    where: { quarterId_role: { quarterId, role } },
    create: { quarterId, role, professionalId, dueDate, feePaise: BigInt(0) },
    update: { professionalId },
  });
  await writeAudit(user, "PROFESSIONAL_ASSIGNED", "Assignment", after.id, quarter.projectId, existing ? { role, professionalId: existing.professionalId } : null, { role, professionalId });
  revalidatePath("/", "layout");
  back(returnTo, { ok: `${pro.name} assigned as ${role.toLowerCase()}.` });
}

export async function updateAuditStatus(formData: FormData) {
  const returnTo = safePath(formData.get("returnTo"));
  const auditId = String(formData.get("auditId") ?? "");
  const status = String(formData.get("status") ?? "") as FormStatusValue;
  const user = await currentUser();
  const audit = await prisma.annualAudit.findUnique({ where: { id: auditId } });
  if (!audit || !(await canSeeProject(user, audit.projectId))) back(returnTo, { error: "Not allowed." });
  if (!FORM_STATUSES.includes(status)) back(returnTo, { error: "Unknown status." });
  const isAuditor = user.professionalId !== null && audit.auditorId === user.professionalId;
  if (!allowedStatuses(user, isAuditor).includes(status)) back(returnTo, { error: "Your role cannot set this status for Form 5." });
  const filedOn = status === "UPLOADED_BY_PROMOTER" ? audit.filedOn ?? todayIST() : null;
  await prisma.annualAudit.update({ where: { id: auditId }, data: { status, filedOn } });
  await writeAudit(user, "FORM5_STATUS_CHANGED", "AnnualAudit", auditId, audit.projectId, { status: audit.status, filedOn: audit.filedOn }, { status, filedOn });
  revalidatePath("/", "layout");
  back(returnTo, { ok: `Form 5: ${FORM_STATUS_LABEL[status]}.` });
}
