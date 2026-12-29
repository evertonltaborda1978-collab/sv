import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ClipboardPaste, Camera, X } from "lucide-react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { readClipboardText } from "@/lib/uiTools";
import { useBackLayer } from "@/lib/backStack";

/**
 * Avisos ao abrir o app (v6.12) — funcionam em QUALQUER aba:
 *  1) "Você tirou um print. Salvar numa nota?"  (só no Android instalado; precisa da permissão de Fotos)
 *  2) "Você copiou um texto. Criar uma nota?"
 *
 * Quando você volta para o app, ele olha (1) o print mais recente dos últimos 10 minutos e
 * (2) o texto copiado. Se achar algo novo, pergunta. Se você aceitar, a nota nova abre pelo MESMO
 * caminho do "Compartilhar" (sessionStorage "shared_note_data" + evento "shared-note-ready"),
 * então a nota vem preenchida e só vira nota guardada quando você toca no ✓.
 *
 * Regras: cada print e cada texto é oferecido uma vez só; o que você copia dentro do app não
 * gera aviso; com uma nota aberta (janela de edição) não pergunta; os dois avisos podem ser
 * ligados/desligados na lista de notas. O Android só libera a leitura quando o app já está
 * em foco, por isso o app tenta algumas vezes nos primeiros segundos.
 */

// ─────────────── ajustes guardados no aparelho ───────────────
const CHAVE_TEXTO_LIGADO = "clip_offer_ligado";
const CHAVE_TEXTO_VISTO = "clip_offer_ultimo";
const CHAVE_PRINT_LIGADO = "print_offer_ligado";
const CHAVE_PRINT_VISTO = "print_offer_ultimo_id";
const CHAVE_PRINT_PERGUNTADO = "print_offer_perm_pedida";
const MIN_LETRAS = 4;
const MAX_LETRAS = 30000;
const JANELA_PRINT_SEGUNDOS = 600; // só prints dos últimos 10 minutos

function lerFlag(chave: string, padrao: boolean): boolean {
  try {
    const v = localStorage.getItem(chave);
    if (v === null) return padrao;
    return v !== "0";
  } catch {
    return padrao;
  }
}

function gravar(chave: string, valor: string): void {
  try {
    localStorage.setItem(chave, valor);
  } catch {
    /* sem storage */
  }
}

function ler(chave: string): string | null {
  try {
    return localStorage.getItem(chave);
  } catch {
    return null;
  }
}

export const clipOfferLigado = (): boolean => lerFlag(CHAVE_TEXTO_LIGADO, true);
export const definirClipOfferLigado = (v: boolean): void => gravar(CHAVE_TEXTO_LIGADO, v ? "1" : "0");
export const printOfferLigado = (): boolean => lerFlag(CHAVE_PRINT_LIGADO, true);
export const definirPrintOfferLigado = (v: boolean): void => gravar(CHAVE_PRINT_LIGADO, v ? "1" : "0");

// ─────────────── print (plugin nativo ScreenshotPlugin.java) ───────────────
type ScreenshotType = {
  estado(): Promise<{ permitido: boolean }>;
  pedirPermissao(): Promise<{ permitido: boolean }>;
  ultimoPrint(o: { segundos: number; ignorarId: string }): Promise<{
    achou: boolean;
    id?: string;
    imagem?: string;
    semPermissao?: boolean;
  }>;
};

const Screenshot = registerPlugin<ScreenshotType>("Screenshot");

const ehNativo = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

/** O aviso de print só existe no app instalado no Android. */
export const printSuportado = (): boolean => ehNativo();

async function printPermitido(): Promise<boolean> {
  try {
    const r = await Screenshot.estado();
    return !!r?.permitido;
  } catch {
    return false; // app instalado ainda sem o plugin, ou erro: segue sem avisar
  }
}

/** Abre a janela do Android pedindo acesso às fotos. Devolve true se foi liberado. */
export async function pedirPermissaoPrint(): Promise<boolean> {
  if (!ehNativo()) return false;
  gravar(CHAVE_PRINT_PERGUNTADO, "1");
  try {
    const r = await Screenshot.pedirPermissao();
    return !!r?.permitido;
  } catch {
    return false;
  }
}

// ─────────────── texto copiado ───────────────
function assinatura(t: string): string {
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
  return `${t.length}:${h}`;
}

function marcarTextoVisto(texto: string): void {
  gravar(CHAVE_TEXTO_VISTO, assinatura(texto.trim()));
}

function textoJaVisto(texto: string): boolean {
  return ler(CHAVE_TEXTO_VISTO) === assinatura(texto.trim());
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

/** Tem uma janela de edição (nota aberta, etc.) na frente? Então não interrompe. */
function haJanelaAberta(): boolean {
  try {
    return !!document.querySelector('[role="dialog"][data-state="open"]');
  } catch {
    return false;
  }
}

// ─────────────── componente ───────────────
type Oferta = { tipo: "texto"; texto: string } | { tipo: "print"; imagem: string };

interface AvisosAoAbrirProps {
  /** leva para a aba Notas (onde a nota nova abre), se ainda não estiver nela */
  onAbrirNotas: () => void;
}

export function AvisosAoAbrir({ onAbrirNotas }: AvisosAoAbrirProps) {
  const [oferta, setOferta] = useState<Oferta | null>(null);
  const ofertaRef = useRef<Oferta | null>(null);
  const cicloRef = useRef(0);
  const ultimoCicloRef = useRef(0);
  const temporizadoresRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  ofertaRef.current = oferta;

  const fechar = () => setOferta(null);
  useBackLayer(!!oferta, "aviso-texto-ou-print", fechar);

  // O que é copiado dentro do próprio app não deve virar aviso.
  useEffect(() => {
    const aoCopiar = () => {
      try {
        const sel = window.getSelection()?.toString() || "";
        if (sel.trim()) marcarTextoVisto(sel);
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
          marcarTextoVisto(t);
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
  }, []);

  useEffect(() => {
    const limparTemporizadores = () => {
      temporizadoresRef.current.forEach((t) => clearTimeout(t));
      temporizadoresRef.current = [];
    };

    // Devolve true quando já resolveu (ofereceu algo ou não há mais o que tentar neste ciclo).
    const checarPrint = async (): Promise<boolean> => {
      if (!printSuportado() || !printOfferLigado()) return false;
      if (!(await printPermitido())) {
        // Pede a permissão uma única vez, na primeira abertura depois de ligar o aviso.
        if (ler(CHAVE_PRINT_PERGUNTADO) === "1") return false;
        const ok = await pedirPermissaoPrint();
        if (!ok) {
          definirPrintOfferLigado(false);
          return false;
        }
      }
      if (haJanelaAberta()) return false;
      try {
        const r = await Screenshot.ultimoPrint({
          segundos: JANELA_PRINT_SEGUNDOS,
          ignorarId: ler(CHAVE_PRINT_VISTO) || "",
        });
        if (!r?.achou || !r.imagem) return false;
        if (r.id) gravar(CHAVE_PRINT_VISTO, String(r.id));
        setOferta({ tipo: "print", imagem: r.imagem });
        return true;
      } catch {
        return false;
      }
    };

    const checarTexto = async (): Promise<boolean> => {
      if (!clipOfferLigado()) return true;
      const texto = (await lerTextoCopiado()).trim();
      if (!texto) return false; // o Android ainda não liberou a leitura: tenta de novo
      if (texto.length < MIN_LETRAS || texto.length > MAX_LETRAS) return true;
      if (textoJaVisto(texto)) return true;
      marcarTextoVisto(texto); // cada texto é oferecido uma vez só
      if (haJanelaAberta()) return true; // com nota aberta: só marca como visto, não pergunta
      setOferta({ tipo: "texto", texto });
      return true;
    };

    const verificar = async (meuCiclo: number) => {
      if (meuCiclo !== cicloRef.current || ofertaRef.current) return;
      try {
        if (await checarPrint()) {
          limparTemporizadores();
          return;
        }
        if (meuCiclo !== cicloRef.current || ofertaRef.current) return;
        if (await checarTexto()) limparTemporizadores();
      } catch {
        /* nada: tenta de novo na próxima */
      }
    };

    // Tenta 3 vezes nos primeiros segundos: logo ao voltar para o app o Android ainda não libera a leitura.
    const iniciarCiclo = () => {
      const agora = Date.now();
      if (agora - ultimoCicloRef.current < 2500) return;
      ultimoCicloRef.current = agora;
      limparTemporizadores();
      const meu = ++cicloRef.current;
      [1200, 3200, 6500].forEach((ms) => {
        temporizadoresRef.current.push(
          setTimeout(() => {
            void verificar(meu);
          }, ms)
        );
      });
    };

    const aoVisivel = () => {
      if (document.visibilityState === "visible") iniciarCiclo();
    };
    const aoFocar = () => iniciarCiclo();
    document.addEventListener("visibilitychange", aoVisivel);
    window.addEventListener("focus", aoFocar);

    let removerApp: (() => void) | null = null;
    if (ehNativo()) {
      CapApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) iniciarCiclo();
      })
        .then((h) => {
          removerApp = () => {
            void h.remove();
          };
        })
        .catch(() => {});
    }

    iniciarCiclo(); // ao abrir o app

    return () => {
      document.removeEventListener("visibilitychange", aoVisivel);
      window.removeEventListener("focus", aoFocar);
      limparTemporizadores();
      removerApp?.();
    };
  }, []);

  const criarNota = () => {
    const o = oferta;
    fechar();
    if (!o) return;
    const dados =
      o.tipo === "texto"
        ? { title: "", content: o.texto, image: null, images: [] as string[] }
        : { title: "Print", content: "", image: o.imagem, images: [o.imagem] };
    try {
      sessionStorage.setItem("shared_note_data", JSON.stringify(dados));
    } catch {
      return;
    }
    // Mesmo caminho do "Compartilhar": se a aba Notas já está aberta ela pega pelo evento;
    // se não estava, ela pega ao abrir (lê o sessionStorage quando monta).
    window.dispatchEvent(new Event("shared-note-ready"));
    onAbrirNotas();
  };

  const desligarAviso = () => {
    const o = oferta;
    fechar();
    if (!o) return;
    if (o.tipo === "texto") definirClipOfferLigado(false);
    else definirPrintOfferLigado(false);
  };

  if (!oferta || typeof document === "undefined") return null;

  const ehPrint = oferta.tipo === "print";
  const previa =
    oferta.tipo === "texto" ? (oferta.texto.length > 220 ? oferta.texto.slice(0, 220).trimEnd() + "…" : oferta.texto) : "";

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
          maxHeight: "92%",
          overflowY: "auto",
          background: "#FFF",
          color: "#1A1A2E",
          borderRadius: "24px 24px 0 0",
          padding: "16px 16px calc(env(safe-area-inset-bottom, 0px) + 56px)",
          boxShadow: "0 -8px 40px rgba(0,0,0,0.18)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 mb-2">
          {ehPrint ? (
            <Camera size={22} style={{ color: "#2D9E7F" }} />
          ) : (
            <ClipboardPaste size={22} style={{ color: "#2D9E7F" }} />
          )}
          <h3 className="text-base font-bold flex-1">{ehPrint ? "Você tirou um print" : "Você copiou um texto"}</h3>
          <button
            onClick={fechar}
            aria-label="Fechar"
            style={{ minWidth: 44, minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center" }}
          >
            <X size={22} />
          </button>
        </div>

        {oferta.tipo === "print" ? (
          <div className="rounded-xl mb-3 flex justify-center" style={{ background: "#F5F7FA", padding: 8 }}>
            <img
              src={oferta.imagem}
              alt="Print de tela"
              style={{ maxHeight: 220, maxWidth: "100%", borderRadius: 8, objectFit: "contain" }}
            />
          </div>
        ) : (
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
        )}

        <p className="text-sm mb-3" style={{ color: "#555" }}>
          {ehPrint ? "Quer salvar este print numa nota nova?" : "Quer criar uma nota nova com este texto?"}
        </p>
        <div className="flex gap-2">
          <button
            onClick={criarNota}
            className="flex-1 rounded-2xl font-bold"
            style={{ minHeight: 50, background: "#2D9E7F", color: "#FFF", fontSize: 16 }}
          >
            {ehPrint ? "Salvar em nota" : "Criar nota"}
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
          onClick={desligarAviso}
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
