"use client";

import { ORG_NAME } from "@/lib/org";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { Fragment, useEffect, useState } from "react";

export default function Nav() {
  const { data: session } = useSession();
  const pathname = usePathname();
  const [pending, setPending] = useState(0);
  const [isApprover, setIsApprover] = useState(false);
  const [canViewPayroll, setCanViewPayroll] = useState(false);
  const isAdmin = session?.user?.role === "admin";
  const signedIn = !!session;

  // Approvals link + badge: shown to supervisors and admins; the badge counts
  // only items where this user is the assigned approver (not admin backup).
  useEffect(() => {
    if (!signedIn) return;
    fetch("/api/approvals/summary")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setIsApprover(!!d.isApprover);
        setCanViewPayroll(!!d.canViewPayroll);
        setPending(d.pending ?? 0);
      })
      .catch(() => {});
  }, [signedIn, pathname]);

  if (!session) return null;

  const links = [
    { href: "/timesheets", label: "My Timesheets", show: true, group: "personal" },
    { href: "/leave", label: "Leave", show: true, group: "personal" },
    { href: "/approvals", label: "Approvals", show: isApprover || isAdmin, badge: pending, group: "approver" },
    { href: "/payroll", label: "Payroll review", show: canViewPayroll, group: "approver" },
    { href: "/admin", label: "All Timesheets", show: isAdmin, group: "admin" },
    { href: "/admin/analytics", label: "Analytics", show: isAdmin, group: "admin" },
    { href: "/admin/settings", label: "Settings", show: isAdmin, group: "admin" },
  ];
  const visibleLinks = links.filter((l) => l.show);

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-8">
          <Link href="/" className="flex items-center gap-2 text-lg font-semibold text-brand-800">
            <span>{ORG_NAME}</span>
            <span className="font-normal text-slate-500">Timesheets</span>
          </Link>
          <nav className="flex items-center gap-1">
            {visibleLinks.map((l, i) => (
              <Fragment key={l.href}>
                {/* Subtle divider between the personal, approver and admin groups. */}
                {i > 0 && visibleLinks[i - 1].group !== l.group && (
                  <span aria-hidden="true" className="mx-1.5 h-5 w-px bg-slate-200" />
                )}
                <Link
                  href={l.href}
                  className={`relative rounded-md px-3 py-1.5 text-sm font-medium ${
                    pathname === l.href || (l.href !== "/admin" && pathname.startsWith(l.href + "/")) ||
                    (l.href === "/admin" && /^\/admin(\/timesheets)?($|\/)/.test(pathname) && !pathname.startsWith("/admin/analytics") && !pathname.startsWith("/admin/settings"))
                      ? "bg-brand-50 text-brand-800"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {l.label}
                  {!!l.badge && (
                    <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-xs font-bold text-white">
                      {l.badge}
                    </span>
                  )}
                </Link>
              </Fragment>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-slate-600">
            {session.user.name}
            {isAdmin && <span className="badge ml-2 bg-brand-100 text-brand-800">Admin</span>}
          </span>
          <button onClick={() => signOut({ callbackUrl: "/auth/signin" })} className="btn-secondary">
            Sign out
          </button>
        </div>
      </div>
    </header>
  );
}
