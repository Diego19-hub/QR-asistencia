"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Download, Printer } from "lucide-react";

export type CredentialCardIdentity = {
  employeeName: string;
  employeeNumber: string;
  companyName: string;
};

type Props = CredentialCardIdentity & {
  qrDataUrl: string;
  /** Revalidates that the employee's credential is still active before export. */
  getActiveQrDataUrl?: () => Promise<string>;
  className?: string;
};

const CARD_SCALE = 1.25;
const CARD_WIDTH = 1500;
const CARD_HEIGHT = 946;
const CARD_QR_SIZE = 512 / CARD_SCALE;
const CARD_QR_X = 740;
const CARD_QR_Y = 190;
const CARD_FILENAME = "credencial-qr";
const CARD_WIDTH_PT = 85.6 / 25.4 * 72;
const CARD_HEIGHT_PT = 54 / 25.4 * 72;

async function makeCredentialCard(qrDataUrl: string, identity: CredentialCardIdentity) {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const loaded = new window.Image();
    loaded.onload = () => resolve(loaded);
    loaded.onerror = () => reject(new Error("No se pudo leer el código QR."));
    loaded.src = qrDataUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No se pudo preparar la credencial.");
  context.scale(CARD_SCALE, CARD_SCALE);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, CARD_WIDTH / CARD_SCALE, CARD_HEIGHT / CARD_SCALE);
  context.fillStyle = "#14264a";
  context.fillRect(0, 0, CARD_WIDTH / CARD_SCALE, 160);
  context.fillStyle = "#93c5fd";
  context.font = "600 24px Arial, sans-serif";
  context.fillText("QR ASISTENCIA · CONTROL DE ASISTENCIA", 54, 56, 1092);
  context.fillStyle = "#ffffff";
  context.font = "700 38px Arial, sans-serif";
  context.fillText(identity.companyName, 54, 116, 1080);

  context.fillStyle = "#14264a";
  context.font = "700 42px Arial, sans-serif";
  context.fillText(identity.employeeName, 54, 256, 660);
  context.fillStyle = "#64748b";
  context.font = "600 21px Arial, sans-serif";
  context.fillText("IDENTIFICADOR DE EMPLEADO", 54, 316);
  context.fillStyle = "#1e293b";
  context.font = "700 32px Arial, sans-serif";
  context.fillText(identity.employeeNumber, 54, 364, 660);
  context.fillStyle = "#334155";
  context.font = "22px Arial, sans-serif";
  context.fillText("Credencial personal e intransferible", 54, 492, 660);
  context.fillText("Presenta este código al registrar asistencia.", 54, 528, 660);

  context.fillStyle = "#f1f5f9";
  context.fillRect(CARD_QR_X, CARD_QR_Y, CARD_QR_SIZE, CARD_QR_SIZE);
  // The active credential image is generated at 512×512. Preserve those source
  // pixels in the 1500px card rather than downsampling QR modules; exact pixel
  // mapping keeps exported PNGs and the PDF image reliably decodable.
  context.drawImage(image, CARD_QR_X, CARD_QR_Y, CARD_QR_SIZE, CARD_QR_SIZE);
  context.fillStyle = "#64748b";
  context.font = "600 19px Arial, sans-serif";
  context.textAlign = "center";
  context.fillText("CÓDIGO QR ACTIVO", CARD_QR_X + CARD_QR_SIZE / 2, 602);
  context.textAlign = "left";
  context.fillStyle = "#cbd5e1";
  context.fillRect(54, 690, 1092, 2);
  context.fillStyle = "#64748b";
  context.font = "17px Arial, sans-serif";
  context.fillText("QR asistencia", 54, 728);
  return canvas;
}

function makePdf(canvas: HTMLCanvasElement) {
  const jpegUrl = canvas.toDataURL("image/jpeg", 0.98);
  const binaryJpeg = atob(jpegUrl.split(",")[1]);
  const jpegBytes = Uint8Array.from(binaryJpeg, (character) => character.charCodeAt(0));
  const content = `q ${CARD_WIDTH_PT.toFixed(3)} 0 0 ${CARD_HEIGHT_PT.toFixed(3)} 0 0 cm /CARD Do Q\n`;
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const push = (value: string | Uint8Array) => {
    const bytes = typeof value === "string" ? encoder.encode(value) : value;
    chunks.push(bytes);
    total += bytes.length;
  };
  const offsets = [0];
  const object = (id: number, body: string) => {
    offsets[id] = total;
    push(`${id} 0 obj\n${body}\nendobj\n`);
  };
  push("%PDF-1.4\n%QR\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${CARD_WIDTH_PT.toFixed(3)} ${CARD_HEIGHT_PT.toFixed(3)}] /Resources << /XObject << /CARD 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4] = total;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
  push(jpegBytes);
  push("\nendstream\nendobj\n");
  const contentBytes = encoder.encode(content);
  offsets[5] = total;
  push(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
  push(contentBytes);
  push("endstream\nendobj\n");
  const xrefStart = total;
  push("xref\n0 6\n0000000000 65535 f \n");
  for (let id = 1; id <= 5; id++) push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`);
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return new Blob([output], { type: "application/pdf" });
}

function download(blob: Blob, extension: "png" | "pdf") {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${CARD_FILENAME}.${extension}`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function CredentialCardExport({ qrDataUrl, getActiveQrDataUrl, employeeName, employeeNumber, companyName, className = "" }: Props) {
  const [cardState, setCardState] = useState<{ source: string; identityKey: string; dataUrl: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const identityKey = `${employeeName}\u0000${employeeNumber}\u0000${companyName}`;
  const cardUrl = cardState?.source === qrDataUrl && cardState.identityKey === identityKey ? cardState.dataUrl : "";

  useEffect(() => {
    let active = true;
    void makeCredentialCard(qrDataUrl, { employeeName, employeeNumber, companyName }).then((canvas) => {
      if (active) setCardState({ source: qrDataUrl, identityKey, dataUrl: canvas.toDataURL("image/png") });
    }).catch(() => {
      if (active) setError("No se pudo preparar la credencial para exportar.");
    });
    return () => { active = false; };
  }, [qrDataUrl, identityKey, employeeName, employeeNumber, companyName]);

  async function prepareCurrentCard() {
    const activeQr = getActiveQrDataUrl ? await getActiveQrDataUrl() : qrDataUrl;
    return makeCredentialCard(activeQr, { employeeName, employeeNumber, companyName });
  }

  async function save(extension: "png" | "pdf") {
    if (busy || !cardUrl) return;
    setBusy(true);
    setError("");
    try {
      const canvas = await prepareCurrentCard();
      if (extension === "png") {
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("No se pudo preparar el PNG.")), "image/png"));
        download(blob, extension);
      } else download(makePdf(canvas), extension);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo exportar la credencial.");
    } finally {
      setBusy(false);
    }
  }

  async function print() {
    if (busy || !cardUrl) return;
    const popup = window.open("", "_blank", "width=760,height=900");
    if (!popup) {
      setError("El navegador bloqueó la ventana de impresión. Permite ventanas emergentes para imprimir.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const canvas = await prepareCurrentCard();
      const imageUrl = canvas.toDataURL("image/png");
      popup.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Credencial QR</title><style>@page{size:85.6mm 54mm;margin:0}html,body{width:85.6mm;height:54mm;margin:0;padding:0}.card{display:block;width:85.6mm;height:54mm}</style></head><body><img class="card" src="${imageUrl}" alt="Credencial QR"><script>window.addEventListener('load',()=>window.setTimeout(()=>window.print(),250))<\/script></body></html>`);
      popup.document.close();
    } catch (reason) {
      popup.close();
      setError(reason instanceof Error ? reason.message : "No se pudo preparar la impresión.");
    } finally {
      setBusy(false);
    }
  }

  return <div className={`space-y-3 ${className}`}>
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      {cardUrl ? <Image data-testid="employee-credential-card" src={cardUrl} alt={`Credencial QR de ${employeeName}`} width={CARD_WIDTH} height={CARD_HEIGHT} className="h-auto w-full" unoptimized /> : <div className="aspect-[85.6/54] animate-pulse bg-slate-100" aria-label="Preparando credencial" />}
    </div>
    <p className="text-xs leading-5 text-slate-600">Guarda una copia digital en PNG o PDF, o imprime la tarjeta.</p>
    {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      <button type="button" disabled={busy || !cardUrl} onClick={() => void save("png")} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"><Download size={15} />Descargar PNG</button>
      <button type="button" disabled={busy || !cardUrl} onClick={() => void save("pdf")} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"><Download size={15} />Descargar PDF</button>
      <button type="button" disabled={busy || !cardUrl} onClick={() => void print()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#14264a] px-3 text-xs font-semibold text-white hover:bg-blue-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"><Printer size={15} />Imprimir</button>
    </div>
  </div>;
}
