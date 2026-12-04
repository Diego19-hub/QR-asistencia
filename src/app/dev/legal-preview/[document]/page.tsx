import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { LegalDocumentPage } from "@/components/legal/legal-document-page";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const metadata = { robots: { index: false, follow: false } };

const drafts = {
  integral: { title: "Aviso de privacidad integral — borrador", file: "AVISO-PRIVACIDAD-INTEGRAL-BORRADOR.md" },
  simplificado: { title: "Aviso de privacidad simplificado — borrador", file: "AVISO-PRIVACIDAD-SIMPLIFICADO-BORRADOR.md" },
  terminos: { title: "Términos del servicio — borrador", file: "TERMINOS-SERVICIO-BORRADOR.md" },
  tratamiento: { title: "Acuerdo de tratamiento de datos — borrador", file: "ACUERDO-TRATAMIENTO-DATOS-BORRADOR.md" },
  arco: { title: "Procedimiento ARCO — borrador", file: "PROCEDIMIENTO-ARCO-BORRADOR.md" },
  conservacion: { title: "Política de conservación — borrador", file: "POLITICA-RETENCION-DATOS-BORRADOR.md" },
  incidentes: { title: "Procedimiento de incidentes — borrador", file: "PROCEDIMIENTO-INCIDENTES-BORRADOR.md" },
} as const;

function isLoopback(value: string | null) {
  if (!value) return false;
  if (value === "::1") return true;
  try {
    const hostname = new URL(`http://${value}`).hostname.toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

export default async function LocalLegalDraftPreview({ params }: { params: Promise<{ document: string }> }) {
  if (process.env.NODE_ENV !== "development" || process.env.QR_LOCAL_LEGAL_PREVIEW !== "true" || !isLoopback(process.env.HOSTNAME ?? null)) notFound();

  const requestHeaders = await headers();
  const host = requestHeaders.get("host");
  const forwardedHost = requestHeaders.get("x-forwarded-host");
  const forwardedFor = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  if (!isLoopback(host) || (forwardedHost && forwardedHost !== host) || (forwardedFor && !isLoopback(forwardedFor))) notFound();

  const { document } = await params;
  if (!Object.hasOwn(drafts, document)) notFound();
  const draft = drafts[document as keyof typeof drafts];
  let content: string;
  try {
    content = await readFile(join(process.cwd(), "docs", "legal", draft.file), "utf8");
  } catch {
    notFound();
  }

  return <LegalDocumentPage draftMarkdown={{ title: draft.title, content }} />;
}
