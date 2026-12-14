import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type CurrentUser = {
  id: string;
  email: string;
  fullName: string;
  role: "receptionist" | "admin";
  clinicId: string;
  clinicName: string;
};

/**
 * The signed-in user with their profile and clinic. Redirects to /login when
 * there is no valid session or no profile (a user without a clinic can't see anything).
 * Cached per request.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser> => {
  const supabase = await createClient();

  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  if (!claims?.sub) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, role, clinic_id, clinics(name)")
    .eq("id", claims.sub)
    .maybeSingle();

  if (!profile) redirect("/login?error=no_profile");

  const clinic = profile.clinics as unknown as { name: string } | null;

  return {
    id: claims.sub,
    email: typeof claims.email === "string" ? claims.email : "",
    fullName: profile.full_name,
    role: profile.role as CurrentUser["role"],
    clinicId: profile.clinic_id,
    clinicName: clinic?.name ?? "",
  };
});
