"use client";

import { ORG_NAME } from "@/lib/org";
import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

function SignInInner() {
  const params = useSearchParams();
  const error = params.get("error");

  return (
    <div className="mx-auto mt-24 max-w-md">
      <div className="card text-center">
        <h1 className="text-xl font-semibold text-brand-800">{ORG_NAME} Timesheets</h1>
        <p className="mt-2 text-sm text-slate-600">
          Sign in with your {ORG_NAME} Microsoft 365 account.
        </p>
        {error && (
          <div className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error === "AccessDenied"
              ? "Your account has not been provisioned. Contact your administrator."
              : "Sign-in failed. Please try again or contact your administrator."}
          </div>
        )}
        <button
          onClick={() => signIn("azure-ad", { callbackUrl: "/" })}
          className="btn-primary mt-6 w-full"
        >
          Sign in with Microsoft
        </button>
        <p className="mt-6 text-xs text-slate-400">
          Access is provisioned by an administrator. There is no self-registration.
        </p>
      </div>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense>
      <SignInInner />
    </Suspense>
  );
}
