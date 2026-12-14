import {
  MAX_FILE_BYTES, abrirArquivo, getHealthFileBlob, shareFiles, storeHealthFile, syncPendingFile,
} from "@/lib/healthFiles";
import type { HealthFile } from "@/lib/healthFiles";
import type { DocItem } from "@/lib/documentsStore";

// PDF anexado dentro de uma nota (v6.03).
// O texto da nota guarda só uma "ficha" pequena do PDF (nome, tamanho e caminho); o arquivo em si
// fica FORA do texto, no mesmo esquema da tela Documentos e da aba Saúde (healthFiles.ts):
// cópia no aparelho (abre sem internet) + cópia privada na nuvem (Supabase).
// Sem internet, o PDF fica "pendente" e sobe sozinho quando o sinal voltar.

export const MAX_NOTE_PDF_BYTES = MAX_FILE_BYTES; // 5 MB por PDF (igual à tela Documentos)

export interface NotePdfFields {
  pdfId: string;
  pdfPath: string;
  pdfName: string;
  pdfSize: number;
  /** true = ainda não subiu para a nuvem */
  pdfPending?: boolean;
}

function nomeComPdf(name: string): string {
  let n = (name || "").trim();
  if (!n) n = "documento.pdf";
  if (!/\.pdf$/i.test(n)) n += ".pdf";
  return n;
}

const toHealthFile = (f: { pdfId: string; pdfPath: string; pdfName: string; pdfSize: number; pdfPending?: boolean }): HealthFile => ({
  id: f.pdfId,
  path: f.pdfPath,
  name: f.pdfName,
  type: "application/pdf",
  size: f.pdfSize,
  pending: f.pdfPending,
});

/** Guarda uma CÓPIA do PDF para esta nota e devolve a ficha que vai dentro da nota. */
export async function guardarPdfNaNota(userId: string, blob: Blob, name: string): Promise<NotePdfFields> {
  if (blob.size > MAX_NOTE_PDF_BYTES) throw new Error("PDF grande demais");
  const nome = nomeComPdf(name);
  const hf = await storeHealthFile(userId, blob, nome, "application/pdf");
  return {
    pdfId: hf.id,
    pdfPath: hf.path,
    pdfName: nome,
    pdfSize: blob.size,
    pdfPending: hf.pending ? true : undefined,
  };
}

/** Copia um PDF que já está na tela Documentos para dentro da nota (o original continua lá). */
export async function copiarDocumentoParaNota(userId: string, doc: DocItem): Promise<NotePdfFields> {
  const blob = await getHealthFileBlob({
    id: doc.id, path: doc.path, name: doc.name, type: "application/pdf", size: doc.size, pending: doc.pending,
  });
  return guardarPdfNaNota(userId, blob, doc.name);
}

export async function abrirPdfDaNota(f: NotePdfFields) {
  const blob = await getHealthFileBlob(toHealthFile(f));
  return abrirArquivo(blob, f.pdfName);
}

export async function enviarPdfDaNota(f: NotePdfFields) {
  const blob = await getHealthFileBlob(toHealthFile(f));
  return shareFiles([{ blob, name: f.pdfName }], f.pdfName);
}

/** Tenta subir para a nuvem um PDF que ficou pendente. Devolve true se subiu. */
export async function sincronizarPdfPendente(f: NotePdfFields): Promise<boolean> {
  try {
    return await syncPendingFile(toHealthFile(f));
  } catch {
    return false;
  }
}
