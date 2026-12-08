import { MobileScanner } from "@/components/scanner/mobile-scanner";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { companySelectionPathForAccessDestination, loginPathForAccessDestination } from "@/lib/access/access-links";
import { arePublicLegalDocumentsAvailable } from "@/lib/legal/public-documents";
import { LegalDocumentLinks } from "@/components/legal/legal-document-links";
import { SupervisorAttendanceCorrections } from "@/components/attendance/supervisor-attendance-corrections";

export default async function ScannerPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) redirect(loginPathForAccessDestination("/scanner"));
  const { data: memberships, error: membershipError } = await supabase.from("company_memberships")
    .select("id,company_id,role").eq("user_id", data.user.id).eq("active", true);
  if (membershipError) redirect("/login?error=service");
  const selectedId = (await cookies()).get("qr_active_membership_id")?.value;
  const scannerMemberships = (memberships ?? []).filter((membership) => membership.role === "owner" || membership.role === "supervisor");
  const selected = selectedId ? scannerMemberships.find((membership) => membership.id === selectedId) : null;
  const sole = memberships?.length === 1 && scannerMemberships.length === 1 ? scannerMemberships[0] : null;
  if (!scannerMemberships.length) redirect("/login?error=no-company");
  if (!selected && !sole) {
    if ((memberships ?? []).length > 1) redirect(companySelectionPathForAccessDestination("/scanner"));
    redirect("/login?error=no-company");
  }
  return <div><MobileScanner />{(selected ?? sole)?.role === "supervisor" ? <SupervisorAttendanceCorrections /> : null}<footer className="border-t border-slate-200 bg-white px-4 py-3"><LegalDocumentLinks enabled={arePublicLegalDocumentsAvailable()} /></footer></div>;
}
