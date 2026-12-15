import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";

import { AdminShell } from "@/components/admin/admin-shell";
import type { CompanyOption } from "@/components/admin/admin-context";
import { isAdministrativeRole, type MembershipRole } from "@/lib/access/user-management";
import { createClient } from "@/lib/supabase/server";
import { arePublicLegalDocumentsAvailable } from "@/lib/legal/public-documents";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login");

  const { data: memberships, error: membershipError } = await supabase
    .from("company_memberships")
    .select("id,company_id,role")
    .eq("user_id", user.id)
    .eq("active", true);
  if (membershipError) redirect("/login?error=service");
  const ownerMemberships = (memberships ?? []).filter((membership) => isAdministrativeRole(membership.role as MembershipRole));
  if (!ownerMemberships.length) redirect("/login?error=no-company");

  const selectedId = (await cookies()).get("qr_active_membership_id")?.value;
  const selectedMembership = selectedId ? ownerMemberships.find((membership) => membership.id === selectedId) : null;
  const soleMembership = memberships?.length === 1 && ownerMemberships.length === 1 ? ownerMemberships[0] : null;
  const activeAdminMembership = selectedMembership ?? soleMembership;
  if (!activeAdminMembership) redirect("/seleccionar-empresa");

  const companyIds = [...new Set(ownerMemberships.map(({ company_id }) => company_id))];
  const { data: companyRows, error: companiesError } = await supabase
    .from("companies")
    .select("id, name")
    .in("id", companyIds);
  if (companiesError || !companyRows?.length) redirect("/login?error=service");

  const companyNames = new Map(companyRows.map(({ id, name }) => [id, name]));
  const companies: CompanyOption[] = ownerMemberships.flatMap((membership) => {
    const companyName = companyNames.get(membership.company_id);
    return companyName ? [{ membershipId: membership.id, companyId: membership.company_id, companyName, role: membership.role as CompanyOption["role"] }] : [];
  });
  if (!companies.length) redirect("/login?error=no-company");

  const initialCompany = companies.find((company) => company.companyId === activeAdminMembership.company_id);
  if (!initialCompany) redirect("/seleccionar-empresa");
  return <AdminShell userName={user.email ?? "Propietario"} companies={companies} initialCompany={initialCompany} legalDocumentsAvailable={arePublicLegalDocumentsAvailable()}>{children}</AdminShell>;
}
