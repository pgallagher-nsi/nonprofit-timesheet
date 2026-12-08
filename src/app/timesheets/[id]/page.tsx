import TimesheetEditor from "@/components/TimesheetEditor";

export default function TimesheetPage({ params }: { params: { id: string } }) {
  return <TimesheetEditor timesheetId={params.id} />;
}
