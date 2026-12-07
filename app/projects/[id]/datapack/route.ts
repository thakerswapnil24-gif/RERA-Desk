/** Module 8 - download the data pack for one quarter: /projects/<id>/datapack?q=2026-27-Q3 */
import { canSeeProject } from "@/lib/access";
import { writeAccess } from "@/lib/audit";
import { dataPackBuffer, dataPackFileName } from "@/lib/datapack";
import { dataPackInput } from "@/lib/datapack-input";
import { todayIST } from "@/lib/dates";
import { analyseProject, loadProject } from "@/lib/project-data";
import { ROLE_LABEL, currentUser } from "@/lib/session";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await currentUser();
  if (!(await canSeeProject(user, id))) return new Response("Not found", { status: 404 });
  const b = await loadProject(id);
  if (!b) return new Response("Not found", { status: 404 });
  const a = analyseProject(b, todayIST());
  const key = new URL(request.url).searchParams.get("q") ?? a.activeQuarter?.key ?? "";
  const input = dataPackInput(b, a, key, `${user.name} (${ROLE_LABEL[user.role]})`, new Date());
  if (!input) return new Response("Unknown quarter, or the quarter has not started yet.", { status: 400 });
  const body = await dataPackBuffer(input);
  await writeAccess(user, "Project", id, "EXPORT_DATAPACK");
  return new Response(body, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${dataPackFileName(input)}"`,
      "Cache-Control": "no-store",
    },
  });
}
