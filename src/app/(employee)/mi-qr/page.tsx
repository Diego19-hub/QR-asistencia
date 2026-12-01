import { EmployeePortal } from "@/components/employee/employee-portal";
import { arePublicLegalDocumentsAvailable } from "@/lib/legal/public-documents";

export default function EmployeeQrPage() {
  return <EmployeePortal legalDocumentsAvailable={arePublicLegalDocumentsAvailable()} />;
}
