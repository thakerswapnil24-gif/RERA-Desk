/** Shared by the server actions: where to go back to, with a message for the user. */
import { redirect } from "next/navigation";

/** Only same-site paths, so a form cannot send the user to another website. */
export function safePath(p: FormDataEntryValue | null): string {
  const s = typeof p === "string" ? p : "/";
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
}

/** Redirects to `returnTo` with ?error= or ?ok= (shown by <Flash>). */
export function back(returnTo: string, msg: { error?: string; ok?: string }): never {
  const url = new URL(returnTo, "http://local");
  url.searchParams.delete("error");
  url.searchParams.delete("ok");
  if (msg.error) url.searchParams.set("error", msg.error);
  if (msg.ok) url.searchParams.set("ok", msg.ok);
  redirect(url.pathname + url.search);
}
