export type Role = "employee" | "admin";
export type TimesheetStatus = "draft" | "submitted" | "approved" | "rejected";
export type CodeType = "project" | "category";

export interface AppUser {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  /** Ticked in Settings > Users: may do the leave balance check (migration 007). */
  is_leave_checker?: boolean;
  /** Ticked in Settings > Users: may sign off pay periods for payroll (migration 008). */
  is_payroll_reviewer?: boolean;
  created_at: string;
}

export interface ProjectCode {
  id: string;
  name: string;
  short_code: string;
  funder: string;
  start_date: string;
  end_date: string | null;
  status: "active" | "archived";
  /** Hours on this code need their own note on the timesheet (migration 006). */
  requires_own_note: boolean;
}

/** A project code that requires its own timesheet note. */
export interface NoteCode {
  id: string;
  name: string;
  short_code: string;
}

export interface TimeCategory {
  id: string;
  name: string;
  status: "active" | "archived";
  is_system_default: boolean;
}

export interface FederalHoliday {
  id: string;
  date: string;
  name: string;
  year: number;
}

export interface PayPeriod {
  id: string;
  year: number;
  period_label: "A" | "B";
  start_date: string;
  end_date: string;
  business_days: number;
  required_hours: number;
}

export interface LineItem {
  id?: string;
  code_type: CodeType;
  project_code_id: string | null;
  time_category_id: string | null;
  hours: number;
  /**
   * Resolved code name, set on read only (see loadEntries). Lets the editor label a
   * code that has since been ARCHIVED — /api/options returns active codes only, so
   * without this an archived code's hours would render with no label.
   */
  code_name?: string;
  short_code?: string;
}

export interface DayEntry {
  entry_date: string;
  items: LineItem[];
}

export interface Timesheet {
  id: string;
  user_id: string;
  pay_period_id: string;
  status: TimesheetStatus;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  reviewer_comment: string | null;
  request_edit_at: string | null;
  /** Note for all work NOT on a flagged project code ("What else did you work on"). */
  employee_note: string | null;
  /** Notes for flagged project codes, keyed by project code id. */
  code_notes: Record<string, string>;
  created_at: string;
  updated_at: string;
}

/** A Level-of-Effort cap, resolved to hours for a specific pay period. */
export interface LoeCap {
  project_code_id: string;
  code_name: string;
  short_code: string;
  max_percent: number;
  cap_hours: number;
}

/** Raw LOE row as managed by the Admin (employee x project code -> percent). */
export interface ProjectLoe {
  id: string;
  user_id: string;
  project_code_id: string;
  max_percent: number;
  users?: { full_name: string; email: string };
  project_codes?: { name: string; short_code: string };
}

/** One weekday of fully approved leave on a timesheet (a hint; never autofilled). */
export interface LeaveDay {
  date: string;
  category_id: string;
  category: string;
  /** 0 on a federal holiday inside the leave. */
  hours: number;
  holiday: boolean;
}

/** Approved vs recorded hours for one leave category over the pay period. */
export interface LeaveMismatch {
  category_id: string;
  category: string;
  approvedHours: number;
  recordedHours: number;
}

export interface TimesheetDetail {
  timesheet: Timesheet & { users?: { full_name: string; email: string } };
  period: PayPeriod;
  entries: DayEntry[];
  holidays: { date: string; name: string }[];
  loe: LoeCap[];
  /** Every project code that requires its own note (active or archived). */
  noteCodes: NoteCode[];
  /** Fully approved leave inside the period, one entry per weekday (see leaveFlags). */
  approvedLeave: LeaveDay[];
  /** Leave categories where approved leave and the timesheet differ. */
  leaveMismatches: LeaveMismatch[];
  /** Viewer's approval rights; set by GET /api/timesheets/[id] only. */
  access?: TimesheetAccess;
  /** Each time an admin reopened this timesheet, with the approved version saved then (GET only). */
  reopenings?: TimesheetReopening[];
  /** The pay period's payroll sign-off time, if signed off (GET only). */
  payrollSignedOffAt?: string | null;
}

/** Copy of an approved timesheet, saved when an admin reopens it (migration 012). */
export interface TimesheetSnapshot {
  approved_at: string | null;
  approved_by: string | null;
  approved_by_name: string | null;
  employee_note: string | null;
  code_notes: Record<string, string>;
  entries: DayEntry[];
}

/** One "reopened" audit entry: who, when, why, and what had been approved. */
export interface TimesheetReopening {
  at: string;
  by_name: string;
  reason: string | null;
  snapshot: TimesheetSnapshot | null;
}

// ---------- Timesheet approval routing ----------

/** An employee's current supervisor (from employee_supervisors). */
export interface SupervisorInfo {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
}

/** What the viewing user may do with one timesheet (see lib/approvals.ts). */
export interface TimesheetAccess {
  supervisor: SupervisorInfo | null;
  isOwner: boolean;
  /** Viewer is the employee's current supervisor. */
  isAssignedApprover: boolean;
  canView: boolean;
  canReview: boolean;
  /** Viewer may review only because they are an admin (not the supervisor). */
  isBackup: boolean;
  /**
   * Viewer may reopen this employee's timesheet once APPROVED: an admin, never
   * on their own. The status check is separate.
   */
  canReopen: boolean;
}

// ---------- Leave module (Phase 1) ----------

export type LeaveStatus =
  | "pending"
  | "awaiting_balance_check"
  | "approved"
  | "rejected"
  | "withdrawn"
  | "cancelled";

/** An employee -> assigned-supervisor mapping (leave approvals). */
export interface EmployeeSupervisor {
  user_id: string;
  supervisor_id: string;
  updated_at: string;
  users?: { full_name: string; email: string };
  supervisor?: { full_name: string; email: string };
}

export interface LeaveRequest {
  id: string;
  user_id: string;
  time_category_id: string;
  start_date: string;
  end_date: string;
  hours_per_day: number;
  business_days: number;
  total_hours: number;
  note: string | null;
  status: LeaveStatus;
  supervisor_id: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  reviewer_comment: string | null;
  /** Leave balance check (second step), set when the checker decides. */
  balance_checked_by: string | null;
  balance_checked_at: string | null;
  balance_check_comment: string | null;
  /** Set when the employee withdraws APPROVED leave (migration 011). */
  withdrawn_at?: string | null;
  withdrawal_reason?: string | null;
  created_at: string;
  updated_at: string;
  // Joined for display
  users?: { full_name: string; email: string };
  time_categories?: { name: string };
}

// ---------- Payroll review sign-off (migration 008) ----------

/** Where a pay period stands for the payroll review. */
export type PayrollPeriodState = "signed_off" | "ready" | "waiting" | "not_ended";

export interface PayrollSignoff {
  pay_period_id: string;
  signed_by: string;
  signed_by_name: string;
  signed_at: string;
  comment: string | null;
  not_submitted: string[];
}

export interface PayrollQuery {
  id: string;
  timesheet_id: string;
  created_by_name: string;
  created_at: string;
  note: string;
}

/** One pay period in the payroll review list. */
export interface PayrollPeriodSummary {
  period: PayPeriod;
  state: PayrollPeriodState;
  awaitingApproval: number;
  signoff: PayrollSignoff | null;
}

/** One employee's line on a pay period's payroll review page. */
export interface PayrollRow {
  user_id: string;
  full_name: string;
  is_active: boolean;
  timesheet_id: string | null;
  /** null = no timesheet started for the period. */
  status: TimesheetStatus | null;
  total_hours: number;
  /** Hours on each capped project code against its cap. */
  loe: { short_code: string; hours: number; cap_hours: number }[];
  employee_note: string | null;
  /** Notes for flagged project codes, with the code's short code. */
  code_notes: { short_code: string; note: string }[];
  approved_by_name: string | null;
  approved_at: string | null;
  approved_after_signoff: boolean;
  is_viewer: boolean;
  queries: PayrollQuery[];
}

export interface PayrollPeriodDetail {
  period: PayPeriod;
  state: PayrollPeriodState;
  blockers: string[];
  signoff: PayrollSignoff | null;
  rows: PayrollRow[];
  canSignOff: boolean;
}
