"use client";
import { switchUser } from "@/app/actions";

export function RoleSwitcher({ users, currentId }: { users: { id: string; name: string }[]; currentId: string }) {
  return (
    <form action={switchUser} className="switcher inline">
      <label>
        Viewing as
        <select name="userId" defaultValue={currentId} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
      </label>
      <noscript>
        <button type="submit">Switch</button>
      </noscript>
    </form>
  );
}
