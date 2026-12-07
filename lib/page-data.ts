/** Loads what a page needs, with access control applied. */
import { notFound } from "next/navigation";
import { canSeeProject, visibleProjectIds } from "./access";
import { todayIST } from "./dates";
import { analyseProject, loadProject, loadProjects } from "./project-data";
import { currentUser } from "./session";

export async function portfolio() {
  const user = await currentUser();
  const today = todayIST();
  const bundles = await loadProjects(await visibleProjectIds(user));
  return { user, today, rows: bundles.map((b) => ({ b, a: analyseProject(b, today) })) };
}

export async function projectPage(id: string) {
  const user = await currentUser();
  if (!(await canSeeProject(user, id))) notFound();
  const b = await loadProject(id);
  if (!b) notFound();
  const today = todayIST();
  return { user, today, b, a: analyseProject(b, today) };
}

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function param(sp: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const v = sp[key];
  return Array.isArray(v) ? v[0] : v;
}
