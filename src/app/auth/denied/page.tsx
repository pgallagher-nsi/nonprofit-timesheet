import Link from "next/link";

export default function DeniedPage() {
  return (
    <div className="mx-auto mt-24 max-w-md">
      <div className="card text-center">
        <h1 className="text-xl font-semibold text-red-700">Access denied</h1>
        <p className="mt-3 text-sm text-slate-700">
          Your account has not been provisioned. Contact your administrator.
        </p>
        <p className="mt-2 text-xs text-slate-500">
          An administrator must add your name, email, and role in the
          admin panel before you can sign in.
        </p>
        <Link href="/auth/signin" className="btn-secondary mt-6">
          Back to sign in
        </Link>
      </div>
    </div>
  );
}
