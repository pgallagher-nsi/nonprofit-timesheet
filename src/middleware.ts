import { withAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";

/**
 * Route protection:
 *  - everything in the matcher requires a signed-in, provisioned user
 *  - /admin/* additionally requires the admin role
 */
export default withAuth(
  function middleware(req) {
    const isAdminRoute = req.nextUrl.pathname.startsWith("/admin");
    if (isAdminRoute && req.nextauth.token?.role !== "admin") {
      return NextResponse.redirect(new URL("/timesheets", req.url));
    }
    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: ({ token }) => !!token,
    },
    pages: { signIn: "/auth/signin" },
  }
);

export const config = {
  matcher: ["/", "/timesheets/:path*", "/leave/:path*", "/approvals/:path*", "/admin/:path*", "/payroll/:path*"],
};
