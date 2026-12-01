import { notFound } from "next/navigation";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";
import { getPublishedLegalDocument } from "@/lib/legal/public-documents";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default function PrivacyPage() {
  const document = getPublishedLegalDocument("privacidad");
  if (!document) notFound();
  return <LegalDocumentPage document={document} />;
}
