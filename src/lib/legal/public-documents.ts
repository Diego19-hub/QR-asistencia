import "server-only";

import { isLegalDocumentPublishable, type LegalDocumentPublicationState } from "./publication-policy";

export type PublicLegalDocument = {
  slug: "privacidad" | "terminos";
  title: string;
  version: string;
  effectiveDate: string;
  sections: ReadonlyArray<{ heading: string; paragraphs: ReadonlyArray<string> }>;
};

type LegalDocumentRecord = LegalDocumentPublicationState & {
  slug: PublicLegalDocument["slug"];
  title: string;
};

// Legal drafts in docs/legal are intentionally never imported or served here.
// Replace this empty record only after the corresponding text is approved.
const legalDocumentRecords: Record<PublicLegalDocument["slug"], LegalDocumentRecord> = {
  privacidad: {
    slug: "privacidad",
    title: "Aviso de privacidad",
    approved: false,
    approvalReference: null,
    version: null,
    effectiveDate: null,
    sections: [],
  },
  terminos: {
    slug: "terminos",
    title: "Términos del servicio",
    approved: false,
    approvalReference: null,
    version: null,
    effectiveDate: null,
    sections: [],
  },
};

function publicationEnabled() {
  return process.env.QR_LEGAL_DOCUMENTS_PUBLISHED === "true";
}

export function getPublishedLegalDocument(slug: PublicLegalDocument["slug"]): PublicLegalDocument | null {
  const record = legalDocumentRecords[slug];
  if (!publicationEnabled() || !isLegalDocumentPublishable(process.env.QR_LEGAL_DOCUMENTS_PUBLISHED, record)) return null;

  return {
    slug: record.slug,
    title: record.title,
    version: record.version!,
    effectiveDate: record.effectiveDate!,
    sections: record.sections,
  };
}

export function arePublicLegalDocumentsAvailable() {
  return getPublishedLegalDocument("privacidad") !== null
    && getPublishedLegalDocument("terminos") !== null;
}
