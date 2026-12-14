import { Filesystem, Directory } from "@capacitor/filesystem";
import { supabase } from "@/integrations/supabase/client";
import {
  HEALTH_BUCKET, MAX_FILE_BYTES, abrirArquivo, deleteHealthFiles, getHealthFileBlob, shareFiles, storeHealthFile, syncPendingFile,
} from "@/lib/healthFiles";
import type { HealthFile } from "@/lib/healthFiles";

// Área "Documentos" (v6.02): PDFs recebidos de outros apps (Compartilhar) ou escolhidos no aparelho.
// - Cada PDF usa o mesmo esquema dos arquivos da aba Saúde (healthFiles.ts): cópia no aparelho
//   (abre sem internet) + cópia privada no Supabase (bucket health-files, pasta do usuário).
//   Sem internet o PDF fica "pendente" e sobe sozinho depois.
// - A LISTA dos documentos fica no aparelho (localStorage) e também num arquivo pequeno de
//   índice na nuvem (documentos-indice.json), para a lista voltar se o cache for limpo e para
//   aparecer em outro aparelho da mesma conta. Se o índice na nuvem não subir, a lista continua
//   funcionando só no aparelho.

export const MAX_DOC_BYTES = MAX_FILE_BYTES; // 5 MB por PDF (mesmo limite da aba Saúde)

export interface DocItem {
  id: string;
  name: string;
  size: number;
  addedAt: string; // ISO
  path: string; // caminho no bucket / cache
  /** true = ainda não subiu para a nuvem (estava sem internet) */
  pending?: boolean;
}

/** PDF que o Android entregou (MainActivity.java copiou para a pasta de cache do app). */
export interface IncomingPdf {
  name: string;
  path: string; // relativo à pasta de cache, ex.: shared_pdfs/123-0.pdf
  size: number;
  tooBig?: boolean;
  failed?: boolean;
}

interface DocIndex {
  items: DocItem[];
  deleted: string[];
}

const idxKey = (userId: string) => `documentos_indice_v1_${userId}`;
const cloudIdxPath = (userId: string) => `${userId}/documentos-indice.json`;

function readIndex(userId: string): DocIndex {
  try {
    const raw = localStorage.getItem(idxKey(userId));
    if (!raw) return { items: [], deleted: [] };
    const p = JSON.parse(raw);
    return {
      items: Array.isArray(p?.items) ? p.items : [],
      deleted: Array.isArray(p?.deleted) ? p.deleted : [],
    };
  } catch {
    return { items: [], deleted: [] };
  }
}

function writeIndex(userId: string, idx: DocIndex) {
  try {
    const limpo: DocIndex = { items: idx.items, deleted: idx.deleted.slice(-300) };
    localStorage.setItem(idxKey(userId), JSON.stringify(limpo));
  } catch {}
}

function sorted(items: DocItem[]): DocItem[] {
  return [...items].sort((a, b) => (a.addedAt < b.addedAt ? 1 : a.addedAt > b.addedAt ? -1 : 0));
}

const toHealthFile = (d: DocItem): HealthFile => ({
  id: d.id,
  path: d.path,
  name: d.name,
  type: "application/pdf",
  size: d.size,
  pending: d.pending,
});

export function nomePdf(name: string): string {
  let n = (name || "").trim();
  if (!n) n = "documento.pdf";
  if (!/\.pdf$/i.test(n)) n += ".pdf";
  return n;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

export function loadDocs(userId: string): DocItem[] {
  if (!userId) return [];
  return sorted(readIndex(userId).items);
}

// ── Índice na nuvem ───────────────────────────────────
async function pushIndex(userId: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  try {
    const body = new Blob([JSON.stringify(readIndex(userId))], { type: "application/json" });
    const { error } = await supabase.storage
      .from(HEALTH_BUCKET)
      .upload(cloudIdxPath(userId), body, { contentType: "application/json", upsert: true });
    return !error;
  } catch {
    return false;
  }
}

/** Junta a lista do aparelho com a da nuvem (nada se perde; apagados ficam apagados). */
export async function syncDocsIndex(userId: string): Promise<DocItem[]> {
  if (!userId) return [];
  if (typeof navigator !== "undefined" && navigator.onLine === false) return loadDocs(userId);
  try {
    const { data, error } = await supabase.storage.from(HEALTH_BUCKET).download(cloudIdxPath(userId));
    if (!error && data) {
      const remote = JSON.parse(await data.text()) as Partial<DocIndex>;
      const local = readIndex(userId);
      const deleted = new Set<string>([...local.deleted, ...(Array.isArray(remote.deleted) ? remote.deleted : [])]);
      const byId = new Map<string, DocItem>();
      for (const r of Array.isArray(remote.items) ? remote.items : []) {
        if (r && r.id && r.path) byId.set(r.id, { ...r, pending: undefined });
      }
      for (const l of local.items) byId.set(l.id, l);
      const items = [...byId.values()].filter((i) => !deleted.has(i.id));
      writeIndex(userId, { items, deleted: [...deleted] });
    }
  } catch {}
  await pushIndex(userId);
  return loadDocs(userId);
}

// ── Adicionar ─────────────────────────────────────────
export async function addPdf(userId: string, blob: Blob, name: string): Promise<DocItem> {
  if (blob.size > MAX_DOC_BYTES) throw new Error("PDF grande demais");
  const nome = nomePdf(name);
  const hf = await storeHealthFile(userId, blob, nome, "application/pdf");
  const item: DocItem = {
    id: hf.id,
    name: nome,
    size: blob.size,
    addedAt: new Date().toISOString(),
    path: hf.path,
    pending: hf.pending ? true : undefined,
  };
  const idx = readIndex(userId);
  idx.items = [item, ...idx.items.filter((i) => i.id !== item.id)];
  writeIndex(userId, idx);
  void pushIndex(userId);
  return item;
}

function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Lê o PDF que o Android deixou na pasta de cache do app, guarda e apaga a cópia temporária. */
export async function addPdfFromNative(userId: string, f: IncomingPdf): Promise<DocItem> {
  try {
    const r = await Filesystem.readFile({ path: f.path, directory: Directory.Cache });
    const data: unknown = r.data;
    const blob = typeof data === "string" ? base64ToBlob(data, "application/pdf") : (data as Blob);
    return await addPdf(userId, blob, f.name);
  } finally {
    try {
      await Filesystem.deleteFile({ path: f.path, directory: Directory.Cache });
    } catch {}
  }
}

// ── Enviar para a nuvem o que ficou pendente ──────────
export async function syncPendingDocs(userId: string): Promise<void> {
  if (!userId) return;
  const idx = readIndex(userId);
  let mudou = false;
  for (const it of idx.items) {
    if (!it.pending) continue;
    try {
      const ok = await syncPendingFile(toHealthFile(it));
      if (ok) {
        it.pending = undefined;
        mudou = true;
      }
    } catch {}
  }
  if (mudou) {
    writeIndex(userId, idx);
    void pushIndex(userId);
  }
}

// ── Renomear / apagar ─────────────────────────────────
export function renameDoc(userId: string, id: string, name: string): DocItem[] {
  const idx = readIndex(userId);
  const nome = nomePdf(name);
  idx.items = idx.items.map((i) => (i.id === id ? { ...i, name: nome } : i));
  writeIndex(userId, idx);
  void pushIndex(userId);
  return sorted(idx.items);
}

export async function removeDoc(userId: string, item: DocItem): Promise<DocItem[]> {
  try {
    await deleteHealthFiles([toHealthFile(item)]);
  } catch {}
  const idx = readIndex(userId);
  idx.items = idx.items.filter((i) => i.id !== item.id);
  if (!idx.deleted.includes(item.id)) idx.deleted.push(item.id);
  writeIndex(userId, idx);
  void pushIndex(userId);
  return sorted(idx.items);
}

// ── Abrir / enviar ────────────────────────────────────
export async function openDoc(item: DocItem) {
  const blob = await getHealthFileBlob(toHealthFile(item));
  return abrirArquivo(blob, item.name);
}

export async function shareDoc(item: DocItem) {
  const blob = await getHealthFileBlob(toHealthFile(item));
  return shareFiles([{ blob, name: item.name }], item.name);
}
