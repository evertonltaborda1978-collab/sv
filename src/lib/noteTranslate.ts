import { Capacitor } from "@capacitor/core";
import { TextToSpeech, QueueStrategy } from "@capacitor-community/text-to-speech";

/**
 * Tradução Inglês <-> Português para as notas (v6.10).
 *
 * - Precisa de internet só na hora de traduzir. Depois que o texto traduzido é
 *   colocado na nota, ele fica salvo e pode ser lido sem internet.
 * - Tenta primeiro o serviço do Google; se falhar, tenta o MyMemory (gratuito).
 * - Textos grandes são cortados em pedaços pequenos (por linha e por frase) e
 *   as quebras de linha da nota são mantidas.
 */

export type DirecaoTraducao = "en-pt" | "pt-en";

export const ERRO_SEM_INTERNET = "SEM_INTERNET";
export const ERRO_FALHOU = "TRADUCAO_FALHOU";

const TAMANHO_PEDACO = 450;
const TEMPO_LIMITE_MS = 15000;

function idiomas(dir: DirecaoTraducao): { de: string; para: string } {
  return dir === "en-pt" ? { de: "en", para: "pt" } : { de: "pt", para: "en" };
}

/** Troca códigos tipo &#39; e &amp; pelo caractere de verdade. */
function limparEntidades(s: string): string {
  if (!/&[#a-z0-9]+;/i.test(s)) return s;
  try {
    const el = document.createElement("textarea");
    el.innerHTML = s;
    return el.value;
  } catch {
    return s;
  }
}

/** Corta uma linha grande em pedaços de até TAMANHO_PEDACO letras, de preferência no fim de frase. */
function cortarLinha(linha: string): string[] {
  if (linha.length <= TAMANHO_PEDACO) return [linha];
  const frases = linha.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) ?? [linha];
  const pedacos: string[] = [];
  let atual = "";
  const empurrar = () => {
    if (atual.trim()) pedacos.push(atual);
    atual = "";
  };
  for (const frase of frases) {
    if (frase.length > TAMANHO_PEDACO) {
      empurrar();
      // frase gigante sem pontuação: corta nas palavras
      let resto = frase;
      while (resto.length > TAMANHO_PEDACO) {
        let corte = resto.lastIndexOf(" ", TAMANHO_PEDACO);
        if (corte < 50) corte = TAMANHO_PEDACO;
        pedacos.push(resto.slice(0, corte));
        resto = resto.slice(corte);
      }
      atual = resto;
      continue;
    }
    if ((atual + frase).length > TAMANHO_PEDACO) empurrar();
    atual += frase;
  }
  empurrar();
  return pedacos;
}

async function buscarJson(url: string): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TEMPO_LIMITE_MS);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

async function traduzirComGoogle(pedaco: string, de: string, para: string): Promise<string> {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t" +
    `&sl=${de}&tl=${para}&q=${encodeURIComponent(pedaco)}`;
  const dados = await buscarJson(url);
  const partes = Array.isArray(dados?.[0]) ? dados[0] : null;
  if (!partes) throw new Error("resposta inesperada");
  const texto = partes.map((p: any) => (Array.isArray(p) && typeof p[0] === "string" ? p[0] : "")).join("");
  if (!texto.trim()) throw new Error("resposta vazia");
  return texto;
}

async function traduzirComMyMemory(pedaco: string, de: string, para: string): Promise<string> {
  const url =
    "https://api.mymemory.translated.net/get" +
    `?q=${encodeURIComponent(pedaco)}&langpair=${de}|${para}`;
  const dados = await buscarJson(url);
  const status = Number(dados?.responseStatus);
  const texto = dados?.responseData?.translatedText;
  if (status !== 200 || typeof texto !== "string" || !texto.trim()) throw new Error("MyMemory falhou");
  if (/MYMEMORY WARNING/i.test(texto)) throw new Error("limite diario");
  return limparEntidades(texto);
}

async function traduzirPedaco(pedaco: string, de: string, para: string): Promise<string> {
  // Pedaço sem letras (só números, símbolos, emojis): não precisa traduzir.
  if (!/[A-Za-zÀ-ÿ]/.test(pedaco)) return pedaco;
  try {
    return await traduzirComGoogle(pedaco, de, para);
  } catch {
    return await traduzirComMyMemory(pedaco, de, para);
  }
}

/**
 * Traduz o texto inteiro, mantendo as linhas. Lança ERRO_SEM_INTERNET se o aparelho
 * está sem internet e ERRO_FALHOU se os dois serviços não responderam.
 */
export async function traduzirTexto(texto: string, dir: DirecaoTraducao): Promise<string> {
  const limpo = texto.replace(/\r\n/g, "\n");
  if (!limpo.trim()) return "";
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error(ERRO_SEM_INTERNET);
  const { de, para } = idiomas(dir);
  const linhas = limpo.split("\n");
  const saida: string[] = [];
  try {
    for (const linha of linhas) {
      if (!linha.trim()) {
        saida.push(linha);
        continue;
      }
      const espacoInicial = linha.match(/^\s*/)?.[0] ?? "";
      const traduzidos: string[] = [];
      for (const pedaco of cortarLinha(linha.trim())) {
        traduzidos.push((await traduzirPedaco(pedaco, de, para)).trim());
      }
      saida.push(espacoInicial + traduzidos.join(" "));
    }
  } catch {
    if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error(ERRO_SEM_INTERNET);
    throw new Error(ERRO_FALHOU);
  }
  return saida.join("\n");
}

// ── Voz em inglês (só para o treino de pronúncia; a leitura normal do app segue em português) ──

export interface VelocidadeVoz {
  id: "bem-devagar" | "devagar" | "normal";
  rotulo: string;
  rate: number;
}

/** Velocidades da voz em inglês. A padrão é "Devagar", pensada para quem está aprendendo. */
export const VELOCIDADES_VOZ: VelocidadeVoz[] = [
  { id: "bem-devagar", rotulo: "Bem devagar", rate: 0.45 },
  { id: "devagar", rotulo: "Devagar", rate: 0.6 },
  { id: "normal", rotulo: "Normal", rate: 0.85 },
];

const CHAVE_VELOCIDADE = "traduzir_velocidade_voz";
const CHAVE_PAUSA = "traduzir_pausa_frases";
const PAUSA_ENTRE_FRASES_MS = 1500;

export function lerVelocidadeVoz(): VelocidadeVoz {
  try {
    const id = localStorage.getItem(CHAVE_VELOCIDADE);
    return VELOCIDADES_VOZ.find((v) => v.id === id) ?? VELOCIDADES_VOZ[1];
  } catch {
    return VELOCIDADES_VOZ[1];
  }
}

export function salvarVelocidadeVoz(id: VelocidadeVoz["id"]): void {
  try {
    localStorage.setItem(CHAVE_VELOCIDADE, id);
  } catch {
    /* sem storage */
  }
}

/** Pausa entre as frases (ligada por padrão): dá tempo de repetir e de entender cada frase. */
export function lerPausaEntreFrases(): boolean {
  try {
    return localStorage.getItem(CHAVE_PAUSA) !== "0";
  } catch {
    return true;
  }
}

export function salvarPausaEntreFrases(ligada: boolean): void {
  try {
    localStorage.setItem(CHAVE_PAUSA, ligada ? "1" : "0");
  } catch {
    /* sem storage */
  }
}

const MSG_SEM_VOZ_EN =
  "Voz em inglês indisponível. No Android: Configurações > Sistema > Idioma > Saída de texto para fala > instale o inglês (en-US).";

let rodadaVoz = 0;

const esperar = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** Quebra o texto em frases; sem pausa, junta frases curtas em pedaços de até 300 letras. */
function pedacosParaFalar(texto: string, uma_por_vez: boolean): string[] {
  const frases = (texto.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]*\s*/g) ?? [texto]).map((f) => f.trim()).filter(Boolean);
  if (uma_por_vez) {
    // frase muito longa: corta nas vírgulas para a voz não engasgar
    const lista: string[] = [];
    for (const f of frases) {
      if (f.length <= 300) lista.push(f);
      else lista.push(...(f.match(/[^,;]+[,;]*\s*/g) ?? [f]).map((x) => x.trim()).filter(Boolean));
    }
    return lista;
  }
  const lista: string[] = [];
  let atual = "";
  for (const f of frases) {
    if ((atual + " " + f).length > 300 && atual) {
      lista.push(atual.trim());
      atual = "";
    }
    atual += " " + f;
  }
  if (atual.trim()) lista.push(atual.trim());
  return lista;
}

function falarUmPedaco(texto: string, rate: number): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    return TextToSpeech.speak({
      text: texto,
      lang: "en-US",
      rate,
      pitch: 1.0,
      volume: 1.0,
      category: "ambient",
      queueStrategy: QueueStrategy.Flush,
    });
  }
  return new Promise<void>((ok, falhou) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      falhou(new Error("sem voz"));
      return;
    }
    const u = new SpeechSynthesisUtterance(texto);
    u.lang = "en-US";
    u.rate = rate;
    u.onend = () => ok();
    u.onerror = () => falhou(new Error("voz"));
    window.speechSynthesis.speak(u);
  });
}

/**
 * Fala o texto em inglês (en-US), frase por frase, na velocidade escolhida e com pausa
 * entre as frases (se ligada). Devolve uma mensagem de erro em português, ou null se começou bem.
 * "aoTerminar" é chamado no fim (com a mensagem de erro, se a voz falhou no meio).
 */
export async function falarIngles(texto: string, aoTerminar?: (erro?: string) => void): Promise<string | null> {
  const minha = ++rodadaVoz;
  const pausa = lerPausaEntreFrases();
  const { rate } = lerVelocidadeVoz();
  const pedacos = pedacosParaFalar(texto, pausa);
  if (pedacos.length === 0) return null;
  if (!Capacitor.isNativePlatform() && !(typeof window !== "undefined" && "speechSynthesis" in window)) {
    return "Este aparelho não tem voz para ler em voz alta.";
  }
  if (!Capacitor.isNativePlatform()) window.speechSynthesis.cancel();

  void (async () => {
    try {
      for (let n = 0; n < pedacos.length; n++) {
        if (rodadaVoz !== minha) return; // parou de propósito (ou começou outra leitura)
        await falarUmPedaco(pedacos[n], rate);
        if (rodadaVoz !== minha) return;
        if (pausa && n < pedacos.length - 1) await esperar(PAUSA_ENTRE_FRASES_MS);
      }
      if (rodadaVoz === minha) aoTerminar?.();
    } catch {
      // parar de propósito também cai aqui: só avisa se ainda é a mesma leitura
      if (rodadaVoz === minha) aoTerminar?.(MSG_SEM_VOZ_EN);
    }
  })();
  return null;
}

export function pararVozIngles(): void {
  rodadaVoz++;
  try {
    if (Capacitor.isNativePlatform()) {
      TextToSpeech.stop().catch(() => {});
    } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    /* sem voz */
  }
}
