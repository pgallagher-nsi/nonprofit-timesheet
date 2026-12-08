import type { NextAuthOptions } from "next-auth";
import AzureADProvider from "next-auth/providers/azure-ad";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

/**
 * Authentication is exclusively Microsoft Entra ID OAuth. There is no
 * password login and no self-registration: a user must already exist
 * (and be active) in the `users` table, provisioned by the Admin.
 */
export const authOptions: NextAuthOptions = {
  providers: [
    AzureADProvider({
      clientId: process.env.AZURE_AD_CLIENT_ID ?? "",
      clientSecret: process.env.AZURE_AD_CLIENT_SECRET ?? "",
      tenantId: process.env.AZURE_AD_TENANT_ID ?? "",
    }),
  ],
  session: { strategy: "jwt" },
  pages: {
    signIn: "/auth/signin",
    error: "/auth/signin",
  },
  callbacks: {
    async signIn({ user }) {
      const email = user.email?.toLowerCase();
      if (!email) return "/auth/denied";
      const { data } = await supabaseAdmin()
        .from("users")
        .select("id, is_active")
        .eq("email", email)
        .maybeSingle();
      if (!data || !data.is_active) {
        // Not provisioned (or deactivated) — deny with explanation page.
        return "/auth/denied";
      }
      return true;
    },
    async jwt({ token, user }) {
      // On initial sign-in, attach the app user id and role to the JWT.
      if (user?.email) {
        const { data } = await supabaseAdmin()
          .from("users")
          .select("id, role, full_name")
          .eq("email", user.email.toLowerCase())
          .maybeSingle();
        if (data) {
          token.userId = data.id;
          token.role = data.role as "employee" | "admin";
          token.name = data.full_name;
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.userId as string;
        session.user.role = (token.role as "employee" | "admin") ?? "employee";
      }
      return session;
    },
  },
};
