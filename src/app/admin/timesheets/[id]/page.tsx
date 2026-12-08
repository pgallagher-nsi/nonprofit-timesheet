import { redirect } from "next/navigation";

// The review page moved to /approvals so supervisors who are not admins can
// open it. Kept as a redirect for old links and bookmarks.
export default function OldAdminReviewPage({ params }: { params: { id: string } }) {
  redirect(`/approvals/timesheets/${params.id}`);
}
