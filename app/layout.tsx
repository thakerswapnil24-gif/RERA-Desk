import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";
import { Disclaimer } from "@/components/ui";
import { RoleSwitcher } from "@/components/RoleSwitcher";
import { currentUser, demoUsers, ROLE_LABEL } from "@/lib/session";
import { canViewAudit } from "@/lib/access";
import { formatDate, todayIST } from "@/lib/dates";

export const metadata: Metadata = {
  title: "RERA Desk (demo)",
  description: "Back office for RERA compliance - collections, reconciliation, withdrawal checks, deadlines and professionals.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const user = await currentUser();
  const users = await demoUsers();
  return (
    <html lang="en-IN">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            RERA Desk <small className="muted">demo · fictitious data</small>
          </Link>
          <nav className="nav" aria-label="Main">
            <Link href="/">Dashboard</Link>
            <Link href="/deadlines">Deadlines</Link>
            <Link href="/professionals">Professionals</Link>
            <Link href="/rules">Rules</Link>
            {canViewAudit(user) ? <Link href="/audit">Activity log</Link> : null}
          </nav>
          <span className="muted">
            {ROLE_LABEL[user.role]} · {formatDate(todayIST())} (IST)
          </span>
          <RoleSwitcher users={users.map((u) => ({ id: u.id, name: u.name }))} currentId={user.id} />
        </header>
        <main>
          <Disclaimer />
          {children}
        </main>
        <footer>
          RERA Desk is an independent back-office tool, not affiliated with GujRERA or any government body. It does not log in
          to or submit anything on the GujRERA portal. All names, numbers and documents in this demo are fictitious.
        </footer>
      </body>
    </html>
  );
}
