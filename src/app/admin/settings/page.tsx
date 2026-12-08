import Link from "next/link";

const sections = [
  {
    href: "/admin/settings/users",
    title: "Users",
    desc: "Provision employees and admins, deactivate accounts. No self-registration — only provisioned users can sign in.",
  },
  {
    href: "/admin/settings/project-codes",
    title: "Project codes",
    desc: "Add, edit, and archive funded project codes (e.g., Health Program, Region A). Archived codes keep all historical data.",
  },
  {
    href: "/admin/settings/time-categories",
    title: "Charge codes",
    desc: "Non-project charge codes: G&A, Vacation, Sick, Personal Days, Holiday, Other Leave, plus any custom charge codes.",
  },
  {
    href: "/admin/settings/loe",
    title: "Level of Effort",
    desc: "Set the maximum percentage of a pay period each employee may bill to a project code. Enforced as a hard cap at submission.",
  },
  {
    href: "/admin/settings/holidays",
    title: "Federal holidays",
    desc: "Maintain the US federal holiday calendar used to compute business days and required hours for each pay period.",
  },
  {
    href: "/admin/settings/supervisors",
    title: "Supervisors",
    desc: "Assign each employee an approving supervisor for leave requests. Employees without a supervisor cannot submit leave; admins can approve as backup.",
  },
];

export default function SettingsPage() {
  return (
    <div>
      <h1 className="text-xl font-semibold">Settings</h1>
      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        {sections.map((s) => (
          <Link key={s.href} href={s.href} className="card hover:border-brand-600">
            <h2 className="font-semibold text-brand-800">{s.title}</h2>
            <p className="mt-1 text-sm text-slate-600">{s.desc}</p>
          </Link>
        ))}
      </div>

      <div className="card mt-6 border-amber-200 bg-amber-50">
        <h2 className="font-semibold text-amber-900">Data retention policy</h2>
        <p className="mt-2 text-sm text-amber-900">
          All timesheet records, approvals, and audit logs are retained for a{" "}
          <strong>minimum of 7 years</strong> in accordance with IRS recordkeeping
          requirements for 501(c)(3) organizations and state nonprofit payroll
          recordkeeping rules. Approved timesheets are locked and cannot be edited or
          deleted by anyone. If an error is found, an admin can reopen one so the
          employee corrects and resubmits it for approval again; the approved version
          is kept in the audit log. This supports the documentation standards of
          2 CFR 200.430 for compensation charged to federal awards. Every status
          change is recorded with a timestamp and actor in the permanent audit log.
        </p>
      </div>
    </div>
  );
}
