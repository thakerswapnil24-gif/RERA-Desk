/** Audit log: every change records who, what, before and after. */
import { prisma } from "./db";
import type { SessionUser } from "./session";

const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));

/** The audit row itself, for writing inside a transaction (tx.auditLog.create({ data: auditEntry(...) })). */
export function auditEntry(
  actor: SessionUser,
  action: string,
  entity: string,
  entityId: string,
  projectId: string | null,
  before?: unknown,
  after?: unknown,
) {
  return { actorUserId: actor.id, action, entity, entityId, projectId, before: json(before), after: json(after) };
}

export async function writeAudit(
  actor: SessionUser,
  action: string,
  entity: string,
  entityId: string,
  projectId: string | null,
  before?: unknown,
  after?: unknown,
) {
  await prisma.auditLog.create({ data: auditEntry(actor, action, entity, entityId, projectId, before, after) });
}

export async function writeAccess(actor: SessionUser, entity: string, entityId: string, purpose: string) {
  await prisma.accessLog.create({ data: { actorUserId: actor.id, entity, entityId, purpose } });
}
