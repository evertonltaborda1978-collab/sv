import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ClipboardPaste, X } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { readClipboardText } from "@/lib/uiTools";
import { useBackLayer } from "@/lib/backStack";

/**
 * Aviso "Você copiou um texto" (v6.11).
 *
 * Quando você volta para o app depois de copiar um texto em outro app (WhatsApp, Chrome...),
 * ele pergunta se quer criar uma nota nova com esse texto. Regras:
 * - só funciona com o app aberto (o Android não deixa ler o que foi copiado em segundo plano);
 * - cada texto é oferecido uma vez só (guarda uma "assinatura" do último texto visto);
 * - o que você copia DENTRO do app (copiar nota, copiar texto) não gera aviso;
 * - não pergunta enquanto uma nota está aberta;
 * - pode ser ligado e desligado (guardado no aparelho). Vem ligado.
 */

const CHAVE_LIGADO = "clip_offer_ligado";
const CHAVE_VISTO = "clip_offer_ultimo";
const MIN_LETRAS = 4;
const MAX_LETRAS = 30000;

export function clipOfferLigado(): boolean {
  try {
    return localStorage.getItem(CHAVE_LIGADO) !== "0";
  } catch {
    return true;
  }
}

export function definirClipOfferLigado(v: boolean): void {
  try {
    localStorage.setItem(CHAVE_LIGADO, v ? "1" : "0");
  } catch {
    /* sem storage */
  }
}

function assinatura(t: string): string {
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
  return `${t.length}:${h}`;
}

function marcarVisto(texto: string): void {
  try {
    localStorage.setItem(CHAVE_VISTO, assinatura(texto.trim()));
  } catch {
    /* sem storage */
  }
}

function jaVisto(texto: string): boolean {
  try {
    return localStorage.getItem(CHAVE_VISTO) === assinatura(texto.trim());
  } catch {
    return false;
  }
}

async function lerTextoCopiado(): Promise<string> {
  try {
    const t = await readClipboardText();
    if (typeof t === "string") return t;
  } catch {
    /* tenta o jeito do navegador */
  }
  try {
    if (navigator.clipboard?.readText) return (await navigator.clipboard.readText()) || "";
  } catch {
    /* sem permissão ou sem foco */
  }
  return "";
}

interface ClipboardNoteOfferProps {
  ligado: boolean;
  /** true enquanto há uma nota ou janela aberta: não pergunta nada */
  bloqueado: boolean;
  onCriar: (texto: string) => void;
  onDesligar: () => void;
}

export function ClipboardNoteOffer({ ligado, bloqueado, onCriar, onDesligar }: ClipboardNoteOfferProps) {
  const [oferta, setOferta] = useState<string | null>(null);
  const ligadoRef = useRef(ligado);
  const bloqueadoRef = useRef(bloqueado);
  const ultimaChecagemRef = useRef(0);
  const temporizadorRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  ligadoRef.current = ligado;
  bloqueadoRef.current = bloqueado;

  const fechar = () => setOferta(null);
  useBackLayer(!!oferta, "notas-texto-copiado", fechar);

  useEffect(() => {
    if (!ligado) setOferta(null);
  }, [ligado]);

  // O que é copiado dentro do próprio app não deve virar aviso.
  useEffect(() => {
    if (!ligado) return;
    const aoCopiar = () => {
      try {
        const sel = window.getSelection()?.toString() || "";
        if (sel.trim()) marcarVisto(sel);
      } catch {
        /* nada */
      }
    };
    document.addEventListener("copy", aoCopiar, true);
    document.addEventListener("cut", aoCopiar, true);

    const cb = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    const original = cb?.writeText ? cb.writeText.bind(cb) : null;
    if (cb && original) {
      try {
        cb.writeText = (t: string) => {
          marcarVisto(t);
          return original(t);
        };
      } catch {
        /* navegador não deixa trocar: sem problema */
      }
    }
    return () => {
      document.removeEventListener("copy", aoCopiar, true);
      document.removeEventListener("cut", aoCopiar, true);
      if (cb && original) {
        try {
          cb.writeText = original;
        } catch {
          /* nada */
        }
      }
    };
  }, [ligado]);

  useEffect(() => {
    if (!ligado) return;

    const checar = async () => {
      if (!ligadoRef.current) return;
      const agora = Date.now();
      if (agora - ultimaChecagemRef.current < 1500) return;
      ultimaChecagemRef.current = agora;
      const texto = (await lerTextoCopiado()).trim();
      if (texto.length < MIN_LETRAS || texto.length > MAX_LETRAS) return;
      if (jaVisto(texto)) return;
      marcarVisto(texto); // cada texto é oferecido uma vez só
      if (bloqueadoRef.current) return; // com nota aberta: só marca como visto, não pergunta
      setOferta(texto);
    };

    // Espera um pouco: logo ao voltar para o app o Android ainda não liberou a leitura.
    const agendar = (ms = 700) => {
      if (temporizadorRef.current) clearTimeout(temporizadorRef.current);
      temporizadorRef.current = setTimeout(() => {
        void checar();
      }, ms);
    };

    const aoVisivel = () => {
      if (document.visibilityState === "visible") agendar();
    };
    const aoFocar = () => agendar();
    document.addEventListener("visibilitychange", aoVisivel);
    window.addEventListener("focus", aoFocar);

    let removerApp: (() => void) | null = null;
    if (Capacitor.isNativePlatform()) {
      CapApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) agendar();
      })
        .then((h) => {
          removerApp = () => {
            void h.remove();
          };
        })
        .catch(() => {});
    }

    agendar(1500); // ao abrir o app

    return () => {
      document.removeEventListener("visibilitychange", aoVisivel);
      window.removeEventListener("focus", aoFocar);
      if (temporizadorRef.current) clearTimeout(temporizadorRef.current);
      removerApp?.();
    };
  }, [ligado]);

  if (!oferta || typeof document === "undefined") return null;

  const previa = oferta.length > 220 ? oferta.slice(0, 220).trimEnd() + "…" : oferta;

  return createPortal(
    <div
      className="fixed inset-0 flex items-end sm:items-center justify-center"
      style={{ zIndex: 90, background: "rgba(0,0,0,0.45)", pointerEvents: "auto" }}
      onClick={fechar}
    >
      <div
        className="w-full"
        style={{
          maxWidth: 440,
          background: "#FFF",
          color: "#1A1A2E",
          borderRadius: "24px 24px 0 0",
          padding: "16px 16px calc(env(safe-area-inset-bottom, 0px) + 56px)",
          boxShadow: "0 -8px 40px rgba(0,0,0,0.18)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 mb-2">
          <ClipboardPaste size={22} style={{ color: "#2D9E7F" }} />
          <h3 className="text-base font-bold flex-1">Você copiou um texto</h3>
          <button
            onClick={fechar}
            aria-label="Fechar"
            style={{ minWidth: 44, minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center" }}
          >
            <X size={22} />
          </button>
        </div>
        <p
          className="rounded-xl p-3 mb-3"
          style={{
            background: "#F5F7FA",
            fontSize: 15,
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            maxHeight: 130,
            overflow: "hidden",
          }}
        >
          {previa}
        </p>
        <p className="text-sm mb-3" style={{ color: "#555" }}>
          Quer criar uma nota nova com este texto?
        </p>
        <div className="flex gap-2">
          <button
            onClick={() => {
              const t = oferta;
              fechar();
              onCriar(t);
            }}
            className="flex-1 rounded-2xl font-bold"
            style={{ minHeight: 50, background: "#2D9E7F", color: "#FFF", fontSize: 16 }}
          >
            Criar nota
          </button>
          <button
            onClick={fechar}
            className="flex-1 rounded-2xl font-bold"
            style={{ minHeight: 50, background: "#FFF", color: "#1A1A2E", border: "1px solid #D0D5DD", fontSize: 16 }}
          >
            Agora não
          </button>
        </div>
        <button
          onClick={() => {
            fechar();
            onDesligar();
          }}
          className="w-full mt-2 text-sm"
          style={{ minHeight: 44, color: "#777", textDecoration: "underline" }}
        >
          Não avisar mais (dá para ligar de novo na lista de notas)
        </button>
      </div>
    </div>,
    document.body
  );
}
