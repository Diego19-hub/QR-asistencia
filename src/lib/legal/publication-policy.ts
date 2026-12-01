export type LegalDocumentPublicationState = {
  approved: boolean;
  version: string | null;
  effectiveDate: string | null;
  approvalReference: string | null;
  sections: ReadonlyArray<{ heading: string; paragraphs: ReadonlyArray<string> }>;
};

function isValidDate(value: string | null): value is string {
  if (value === null || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function isLegalDocumentPublishable(
  publicationFlag: string | undefined,
  document: LegalDocumentPublicationState,
): boolean {
  return publicationFlag === "true"
    && document.approved
    && typeof document.approvalReference === "string"
    && document.approvalReference.trim().length > 0
    && typeof document.version === "string"
    && document.version.trim().length > 0
    && isValidDate(document.effectiveDate)
    && document.sections.length > 0
    && document.sections.every((section) => section.heading.trim().length > 0
      && section.paragraphs.length > 0
      && section.paragraphs.every((paragraph) => paragraph.trim().length > 0));
}
