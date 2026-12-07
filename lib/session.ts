/**
 * Demo session: a cookie remembers which demo user you are (role switcher).
 * Phase 1 replaces this with real login (no GujRERA credentials are ever stored).
 */
import { cookies } from "next/headers";
import { prisma } from "./db";

export type Role = "PROMOTER" | "PROFESSIONAL" | "COORDINATOR" | "ADMIN";

export interface SessionUser {
  id: string;
  name: string;
  role: Role;
  firmId: string | null;
  professionalId: string | null;
}

export const SESSION_COOKIE = "rera_desk_demo_user";
export const DEFAULT_USER_ID = "user-promoter-a";

export async function currentUser(): Promise<SessionUser> {
  const id = (await cookies()).get(SESSION_COOKIE)?.value ?? DEFAULT_USER_ID;
  const user =
    (await prisma.user.findFirst({ where: { id, deletedAt: null } })) ??
    (await prisma.user.findFirst({ where: { id: DEFAULT_USER_ID, deletedAt: null } }));
  if (!user) throw new Error("No demo users found. Run `npm run setup` first.");
  return { id: user.id, name: user.name, role: user.role as Role, firmId: user.firmId, professionalId: user.professionalId };
}

export async function demoUsers() {
  return prisma.user.findMany({ where: { deletedAt: null }, orderBy: { id: "asc" } });
}

export const ROLE_LABEL: Record<Role, string> = {
  PROMOTER: "Promoter",
  PROFESSIONAL: "Professional",
  COORDINATOR: "Coordinator",
  ADMIN: "Admin",
};
