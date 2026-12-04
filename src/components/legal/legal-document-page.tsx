import type { PublicLegalDocument } from "@/lib/legal/public-documents";

type LegalDocumentPageProps =
  | { document: PublicLegalDocument; draftMarkdown?: never }
  | { document?: never; draftMarkdown: { title: string; content: string } };

export function LegalDocumentPage({ document, draftMarkdown }: LegalDocumentPageProps) {
  const title = document?.title ?? draftMarkdown?.title ?? "Documento legal";
  return <main className="readable-interface min-h-screen bg-slate-50 px-4 py-10 text-slate-900 sm:py-16">
    <article className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
      <p className="text-xs font-semibold uppercase tracking-[.16em] text-blue-700">QR asistencia</p>
      {draftMarkdown ? <p className="mt-3 inline-flex rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">Vista previa local · borrador · no publicar</p> : null}
      <h1 className="mt-2 text-3xl font-bold tracking-tight">{title}</h1>
      {document ? <p className="mt-3 text-sm text-slate-500">Versión {document.version} · Vigente desde {document.effectiveDate}</p> : null}
      {draftMarkdown ? <pre className="mt-8 overflow-x-auto whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-4 font-sans text-sm leading-7 text-slate-700 sm:p-6">{draftMarkdown.content}</pre> : null}
      {document ? <div className="mt-8 space-y-7">
        {document.sections.map((section, index) => <section key={`${index}-${section.heading}`}>
          <h2 className="text-lg font-semibold">{section.heading}</h2>
          <div className="mt-2 space-y-3 text-sm leading-7 text-slate-700">
            {section.paragraphs.map((paragraph, paragraphIndex) => <p key={`${index}-${paragraphIndex}`}>{paragraph}</p>)}
          </div>
        </section>)}
      </div> : null}
    </article>
  </main>;
}
