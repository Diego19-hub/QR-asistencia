import Link from "next/link";

export function LegalDocumentLinks({ enabled, inverse = false, className = "" }: { enabled: boolean; inverse?: boolean; className?: string }) {
  if (!enabled) return null;

  return <nav aria-label="Documentos legales" className={`flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs ${inverse ? "text-slate-300" : "text-slate-500"} ${className}`}>
    <Link href="/privacidad" className="underline underline-offset-2 hover:text-blue-700">Aviso de privacidad</Link>
    <Link href="/terminos" className="underline underline-offset-2 hover:text-blue-700">Términos del servicio</Link>
  </nav>;
}
