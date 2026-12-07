/** Audit log: every change records who, what, before and after. */
import { prisma } from "./db";
import type { SessionUser } from "./session";

const json = (v: unknown) => (v === undefined ? null : JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));

export async function writeAudit(
  actor: SessionUser,
  action: string,
  entity: string,
  entityId: string,
  projectId: string | null,
  before?: unknown,
  after?: unknown,
) {
  await prisma.auditLog.create({
    data: { actorUserId: actor.id, action, entity, entityId, projectId, before: json(before), after: json(after) },
  });
}

export async function writeAccess(actor: SessionUser, entity: string, entityId: string, purpose: string) {
  await prisma.accessLog.create({ data: { actorUserId: actor.id, entity, entityId, purpose } });
}
