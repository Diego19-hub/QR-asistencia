import type { PublicLegalDocument } from "@/lib/legal/public-documents";

export function LegalDocumentPage({ document }: { document: PublicLegalDocument }) {
  return <main className="readable-interface min-h-screen bg-slate-50 px-4 py-10 text-slate-900 sm:py-16">
    <article className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
      <p className="text-xs font-semibold uppercase tracking-[.16em] text-blue-700">QR asistencia</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight">{document.title}</h1>
      <p className="mt-3 text-sm text-slate-500">Versión {document.version} · Vigente desde {document.effectiveDate}</p>
      <div className="mt-8 space-y-7">
        {document.sections.map((section, index) => <section key={`${index}-${section.heading}`}>
          <h2 className="text-lg font-semibold">{section.heading}</h2>
          <div className="mt-2 space-y-3 text-sm leading-7 text-slate-700">
            {section.paragraphs.map((paragraph, paragraphIndex) => <p key={`${index}-${paragraphIndex}`}>{paragraph}</p>)}
          </div>
        </section>)}
      </div>
    </article>
  </main>;
}
