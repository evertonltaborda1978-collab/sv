import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { useBackLayer } from "@/lib/backStack";
import {
  DocItem, IncomingPdf, MAX_DOC_BYTES,
  addPdf, addPdfFromNative, formatSize, loadDocs, openDoc, removeDoc, renameDoc, shareDoc, syncDocsIndex, syncPendingDocs,
} from "@/lib/documentsStore";

// Tela "Documentos" (v6.02): PDFs recebidos pelo Compartilhar de outros apps ou adicionados aqui.
// Fica por cima da tela de Notas (como a foto ampliada), então não mexe em nota aberta.

const INK = "#1A1A2E";
const GREEN = "#1D9E75";
const RED = "#E24B4A";
const BG = "#F7F5F2";
const MUTED = "#8A8A99";
const LIMITE_MB = Math.round(MAX_DOC_BYTES / (1024 * 1024));

interface Props {
  incoming: IncomingPdf[];
  onIncomingDone: (keys: string[]) => void;
  onClose: () => void;
}

const chave = (f: IncomingPdf) => f.path || `${f.name}|${f.size}`;

function dataCurta(iso: string): string {
  try {
    const d = new Date(iso);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch {
    return "";
  }
}

export function DocumentsView({ incoming, onIncomingDone, onClose }: Props) {
  const { user } = useAuth();
  const uid = user?.id ?? "";
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const feitos = useRef<Set<string>>(new Set());
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Abre com a lista do aparelho e depois confere a nuvem (sem internet, fica só a do aparelho)
  useEffect(() => {
    if (!uid) return;
    setDocs(loadDocs(uid));
    let vivo = true;
    const sincronizar = async () => {
      try {
        await syncPendingDocs(uid);
        const lista = await syncDocsIndex(uid);
        if (vivo) setDocs(lista);
      } catch {}
    };
    sincronizar();
    window.addEventListener("online", sincronizar);
    return () => {
      vivo = false;
      window.removeEventListener("online", sincronizar);
    };
  }, [uid]);

  // Botão voltar do Android (v6.09): usa a pilha do app, sem listener próprio.
  // Primeiro fecha a janela de excluir/renomear (se aberta), depois esta tela.
  useBackLayer(true, "documentos", () => onCloseRef.current());
  useBackLayer(!!confirmId, "documentos-confirmar-excluir", () => setConfirmId(null));
  useBackLayer(!!renameId, "documentos-renomear", () => setRenameId(null));

  // PDFs que chegaram de outro app (Compartilhar)
  useEffect(() => {
    if (!uid || incoming.length === 0) return;
    const novos = incoming.filter((f) => !feitos.current.has(chave(f)));
    if (novos.length === 0) return;
    novos.forEach((f) => feitos.current.add(chave(f)));
    (async () => {
      setBusy(true);
      let ok = 0;
      for (const f of novos) {
        if (f.tooBig) {
          toast({ title: "PDF grande demais", description: `"${f.name}" passa de ${LIMITE_MB} MB e não foi salvo.`, variant: "destructive" });
          continue;
        }
        if (f.failed || !f.path) {
          toast({ title: "Não consegui ler o PDF", description: f.name, variant: "destructive" });
          continue;
        }
        try {
          await addPdfFromNative(uid, f);
          ok++;
        } catch {
          toast({ title: "Não consegui salvar o PDF", description: f.name, variant: "destructive" });
        }
      }
      setDocs(loadDocs(uid));
      setBusy(false);
      if (ok > 0) toast({ title: ok === 1 ? "📄 PDF salvo em Documentos" : `📄 ${ok} PDFs salvos em Documentos` });
      onIncomingDone(novos.map(chave));
    })();
  }, [incoming, uid]);

  const addFiles = async (files: File[]) => {
    if (!uid || files.length === 0) return;
    const pdfs = files.filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (pdfs.length === 0) {
      toast({ title: "Só PDF", description: "Escolha um arquivo PDF.", variant: "destructive" });
      return;
    }
    setBusy(true);
    let ok = 0;
    for (const f of pdfs) {
      if (f.size > MAX_DOC_BYTES) {
        toast({ title: "PDF grande demais", description: `"${f.name}" passa de ${LIMITE_MB} MB.`, variant: "destructive" });
        continue;
      }
      try {
        await addPdf(uid, f, f.name);
        ok++;
      } catch {
        toast({ title: "Não consegui salvar o PDF", description: f.name, variant: "destructive" });
      }
    }
    setDocs(loadDocs(uid));
    setBusy(false);
    if (ok > 0) toast({ title: ok === 1 ? "📄 PDF salvo" : `📄 ${ok} PDFs salvos` });
  };

  const abrir = async (d: DocItem) => {
    setBusy(true);
    try {
      const r = await openDoc(d);
      if (r === "sem-leitor") {
        toast({ title: "Sem leitor de PDF", description: "Instale um aplicativo que abre PDF (por exemplo, o Google Drive) ou use o botão Enviar.", variant: "destructive" });
      } else if (r === "falhou") {
        toast({ title: "Não consegui abrir aqui", description: "Escolha o aplicativo na lista que vai aparecer." });
        await shareDoc(d);
      }
    } catch {
      toast({ title: "PDF indisponível", description: "Sem internet e sem cópia deste arquivo no aparelho.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const enviar = async (d: DocItem) => {
    setBusy(true);
    try {
      const r = await shareDoc(d);
      if (r === "failed") toast({ title: "Não consegui enviar", variant: "destructive" });
    } catch {
      toast({ title: "PDF indisponível", description: "Sem internet e sem cópia deste arquivo no aparelho.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const apagar = async (d: DocItem) => {
    setBusy(true);
    try {
      setDocs(await removeDoc(uid, d));
      toast({ title: "Documento excluído" });
    } finally {
      setConfirmId(null);
      setBusy(false);
    }
  };

  const salvarNome = (d: DocItem) => {
    if (!renameText.trim()) return;
    setDocs(renameDoc(uid, d.id, renameText));
    setRenameId(null);
  };

  const filtrados = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? docs.filter((d) => d.name.toLowerCase().includes(q)) : docs;
  }, [docs, query]);

  const btn: React.CSSProperties = {
    minHeight: 44, borderRadius: 12, border: "none", cursor: "pointer", fontSize: 15, fontWeight: 700, padding: "0 14px",
    background: "#EDEAF4", color: INK,
  };

  return (
    <div
      style={{ position: "fixed", inset: 0, zIndex: 9000, background: BG, display: "flex", flexDirection: "column" }}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(Array.from(e.dataTransfer.files || [])); }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", paddingTop: "max(10px, env(safe-area-inset-top, 0px))", background: "#fff", borderBottom: "1px solid #EBEBEB" }}>
        <button style={{ ...btn, minWidth: 44, padding: 0 }} onClick={onClose} aria-label="Voltar">
          <ArrowLeft size={20} />
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: INK }}>📄 Documentos</div>
          <div style={{ fontSize: 12, color: MUTED }}>{docs.length} {docs.length === 1 ? "arquivo" : "arquivos"} · PDF até {LIMITE_MB} MB</div>
        </div>
        <button style={{ ...btn, background: GREEN, color: "#fff" }} onClick={() => fileInput.current?.click()} disabled={busy}>
          + Adicionar PDF
        </button>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = "";
          addFiles(files);
        }}
      />

      <div style={{ flex: 1, overflow: "auto", WebkitOverflowScrolling: "touch", padding: 12, paddingBottom: "max(24px, env(safe-area-inset-bottom, 0px))", outline: dragOver ? `3px dashed ${GREEN}` : "none", outlineOffset: -6 }}>
        {docs.length > 3 && (
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar documento..."
            style={{ width: "100%", boxSizing: "border-box", marginBottom: 10, padding: "11px 14px", borderRadius: 14, border: "1.5px solid #EBEBEB", background: "#fff", fontSize: 15, outline: "none" }}
          />
        )}

        {busy && <div style={{ textAlign: "center", color: MUTED, fontSize: 13, padding: "6px 0 10px" }}>Aguarde…</div>}

        {filtrados.length === 0 && !busy && (
          <div style={{ textAlign: "center", padding: "50px 20px", color: MUTED }}>
            <div style={{ fontSize: 44, marginBottom: 8 }}>📄</div>
            <div style={{ fontSize: 15, fontWeight: 700 }}>{query ? "Nenhum documento encontrado" : "Nenhum documento ainda"}</div>
            {!query && (
              <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>
                Em outro aplicativo (WhatsApp, e-mail, Arquivos), toque em Compartilhar no PDF e escolha a Secretária Virtual. Ou toque em Adicionar PDF.
              </div>
            )}
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {filtrados.map((d) => (
            <div key={d.id} style={{ background: "#fff", borderRadius: 16, padding: 12, boxShadow: "0 2px 8px -2px rgba(0,0,0,0.06)", border: "1px solid #F0EDE8" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <div style={{ fontSize: 28, lineHeight: 1 }}>📄</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {renameId === d.id ? (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <input
                        value={renameText}
                        onChange={(e) => setRenameText(e.target.value)}
                        autoFocus
                        style={{ flex: 1, minWidth: 140, padding: "9px 10px", borderRadius: 10, border: "1.5px solid #B39DDB", fontSize: 15, outline: "none" }}
                      />
                      <button style={{ ...btn, background: GREEN, color: "#fff" }} onClick={() => salvarNome(d)}>Salvar</button>
                      <button style={btn} onClick={() => setRenameId(null)}>Cancelar</button>
                    </div>
                  ) : (
                    <div style={{ fontSize: 15, fontWeight: 700, color: INK, wordBreak: "break-word" }}>{d.name}</div>
                  )}
                  <div style={{ fontSize: 12, color: MUTED, marginTop: 3 }}>
                    {dataCurta(d.addedAt)} · {formatSize(d.size)}
                    {d.pending ? " · ⏳ ainda não foi para a nuvem" : ""}
                  </div>
                </div>
              </div>

              {confirmId === d.id ? (
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: RED, flex: 1 }}>Excluir este PDF?</span>
                  <button style={{ ...btn, background: RED, color: "#fff" }} onClick={() => apagar(d)} disabled={busy}>Sim, excluir</button>
                  <button style={btn} onClick={() => setConfirmId(null)}>Não</button>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <button style={{ ...btn, background: GREEN, color: "#fff", flex: 1 }} onClick={() => abrir(d)} disabled={busy}>Abrir</button>
                  <button style={{ ...btn, flex: 1 }} onClick={() => enviar(d)} disabled={busy}>📤 Enviar</button>
                  <button style={{ ...btn, minWidth: 44, padding: 0 }} onClick={() => { setRenameId(d.id); setRenameText(d.name.replace(/\.pdf$/i, "")); }} aria-label="Renomear" title="Renomear">✏️</button>
                  <button style={{ ...btn, minWidth: 44, padding: 0 }} onClick={() => setConfirmId(d.id)} aria-label="Excluir" title="Excluir">🗑️</button>
                </div>
              )}
            </div>
          ))}
        </div>

        <p style={{ fontSize: 12, color: MUTED, textAlign: "center", marginTop: 18, lineHeight: 1.5 }}>
          Os PDFs ficam guardados no aparelho (abrem sem internet) e uma cópia vai para a nuvem quando houver sinal.
        </p>
      </div>
    </div>
  );
}
