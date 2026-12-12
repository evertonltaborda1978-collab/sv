/**
 * PDF da nota (v5.99).
 *
 * Monta um PDF com TUDO da nota: título, textos, checklists, Tabela Manual (com total),
 * Soma Total e as fotos, na ordem em que aparecem na nota.
 *
 * Não usa biblioteca externa e não precisa de internet: cada página A4 é desenhada num
 * <canvas>, vira JPEG e as páginas são juntadas num arquivo PDF escrito aqui mesmo.
 * (Por isso o texto dentro do PDF é uma imagem: não dá para selecionar nem pesquisar.)
 */

export type PdfBloco =
  | { tipo: "texto"; texto: string }
  | { tipo: "checklist"; itens: { texto: string; marcado: boolean }[] }
  | {
      tipo: "tabela";
      titulo: string;
      linhas: { nome: string; valor: string; marcado: boolean; bg?: string }[];
      total: string;
    }
  | { tipo: "soma"; rotulo: string; valor: string }
  | { tipo: "foto"; url: string };

// Página A4 a 150 dpi
const LARG = 1240;
const ALT = 1754;
const MARGEM = 90;
const LARG_UTIL = LARG - MARGEM * 2;
const FONTE = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const COR_TEXTO = "#1F2937";
const COR_SUAVE = "#6B7280";
const COR_TITULO = "#1A1A2E";
const COR_VERDE = "#2D9E7F";

interface PaginaJpeg {
  bytes: Uint8Array;
  largura: number;
  altura: number;
}

interface Estado {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  y: number;
  paginas: PaginaJpeg[];
  urlsTemporarias: string[];
}

// ───────────────────────── Escrita do arquivo PDF ─────────────────────────

function texto(s: string): Uint8Array {
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff;
  return a;
}

/** Junta páginas JPEG num PDF (A4, uma imagem por página). Exportada para teste. */
export function montarPdf(paginas: PaginaJpeg[]): Uint8Array {
  const PW = 595.28;
  const PH = 841.89;
  const partes: Uint8Array[] = [];
  const posicoes: number[] = [];
  let pos = 0;
  const gravar = (u: Uint8Array) => {
    partes.push(u);
    pos += u.length;
  };
  const abrir = (id: number) => {
    posicoes[id] = pos;
    gravar(texto(`${id} 0 obj\n`));
  };
  const fechar = () => gravar(texto("\nendobj\n"));

  const totalObjetos = 2 + paginas.length * 3;
  gravar(texto("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n"));

  // 1 = catálogo, 2 = lista de páginas
  abrir(1);
  gravar(texto("<< /Type /Catalog /Pages 2 0 R >>"));
  fechar();

  const filhos = paginas.map((_, i) => `${5 + i * 3} 0 R`).join(" ");
  abrir(2);
  gravar(texto(`<< /Type /Pages /Kids [${filhos}] /Count ${paginas.length} >>`));
  fechar();

  paginas.forEach((p, i) => {
    const idImg = 3 + i * 3;
    const idConteudo = 4 + i * 3;
    const idPagina = 5 + i * 3;

    abrir(idImg);
    gravar(
      texto(
        `<< /Type /XObject /Subtype /Image /Width ${p.largura} /Height ${p.altura} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`
      )
    );
    gravar(p.bytes);
    gravar(texto("\nendstream"));
    fechar();

    const conteudo = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    abrir(idConteudo);
    gravar(texto(`<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`));
    fechar();

    abrir(idPagina);
    gravar(
      texto(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] ` +
          `/Resources << /XObject << /Im0 ${idImg} 0 R >> >> /Contents ${idConteudo} 0 R >>`
      )
    );
    fechar();
  });

  const inicioXref = pos;
  let xref = `xref\n0 ${totalObjetos + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= totalObjetos; id++) {
    xref += `${String(posicoes[id]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${totalObjetos + 1} /Root 1 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`;
  gravar(texto(xref));

  const saida = new Uint8Array(pos);
  let p = 0;
  for (const parte of partes) {
    saida.set(parte, p);
    p += parte.length;
  }
  return saida;
}

function bytesParaBase64(bytes: Uint8Array): string {
  let bin = "";
  const bloco = 0x8000;
  for (let i = 0; i < bytes.length; i += bloco) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + bloco)));
  }
  return btoa(bin);
}

function dataUrlParaBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrl.split(",")[1] || "";
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ───────────────────────── Desenho das páginas ─────────────────────────

function novaPagina(e: Estado) {
  e.ctx.fillStyle = "#FFFFFF";
  e.ctx.fillRect(0, 0, LARG, ALT);
  e.y = MARGEM;
}

function fecharPagina(e: Estado) {
  const url = e.canvas.toDataURL("image/jpeg", 0.85);
  e.paginas.push({ bytes: dataUrlParaBytes(url), largura: LARG, altura: ALT });
}

/** Garante que cabem `h` pixels na página; se não couber, fecha a página e abre outra. */
function garantir(e: Estado, h: number) {
  if (e.y + h > ALT - MARGEM) {
    fecharPagina(e);
    novaPagina(e);
  }
}

function retArredondado(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const raio = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + raio, y);
  ctx.arcTo(x + w, y, x + w, y + h, raio);
  ctx.arcTo(x + w, y + h, x, y + h, raio);
  ctx.arcTo(x, y + h, x, y, raio);
  ctx.arcTo(x, y, x + w, y, raio);
  ctx.closePath();
}

/** Quebra o texto em linhas que cabem na largura (respeita as quebras de linha digitadas). */
function quebrar(ctx: CanvasRenderingContext2D, txt: string, largura: number): string[] {
  const linhas: string[] = [];
  for (const par of txt.replace(/\r/g, "").split("\n")) {
    if (!par.trim()) {
      linhas.push("");
      continue;
    }
    let atual = "";
    for (const palavra of par.split(" ")) {
      const teste = atual ? `${atual} ${palavra}` : palavra;
      if (ctx.measureText(teste).width <= largura) {
        atual = teste;
        continue;
      }
      if (atual) linhas.push(atual);
      if (ctx.measureText(palavra).width <= largura) {
        atual = palavra;
        continue;
      }
      // palavra maior que a linha (ex.: um link): quebra letra por letra
      let pedaco = "";
      for (const ch of Array.from(palavra)) {
        if (ctx.measureText(pedaco + ch).width > largura && pedaco) {
          linhas.push(pedaco);
          pedaco = ch;
        } else {
          pedaco += ch;
        }
      }
      atual = pedaco;
    }
    linhas.push(atual);
  }
  return linhas;
}

function ehEscura(cor?: string): boolean {
  if (!cor) return false;
  const m = cor.trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}

function desenharMarca(ctx: CanvasRenderingContext2D, cx: number, cy: number, marcado: boolean, corFundo: string) {
  ctx.beginPath();
  ctx.arc(cx, cy, 17, 0, Math.PI * 2);
  if (marcado) {
    ctx.fillStyle = COR_VERDE;
    ctx.fill();
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy + 1);
    ctx.lineTo(cx - 2, cy + 7);
    ctx.lineTo(cx + 9, cy - 6);
    ctx.stroke();
  } else {
    ctx.fillStyle = corFundo;
    ctx.fill();
    ctx.strokeStyle = "#9CA3AF";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}

function desenharTitulo(e: Estado, titulo: string) {
  const { ctx } = e;
  ctx.font = `bold 50px ${FONTE}`;
  ctx.textBaseline = "top";
  const linhas = quebrar(ctx, titulo, LARG_UTIL);
  for (const l of linhas) {
    garantir(e, 64);
    ctx.fillStyle = COR_TITULO;
    ctx.fillText(l, MARGEM, e.y);
    e.y += 64;
  }
  e.y += 6;
  ctx.fillStyle = COR_VERDE;
  ctx.fillRect(MARGEM, e.y, LARG_UTIL, 4);
  e.y += 34;
}

function desenharTexto(e: Estado, txt: string) {
  const { ctx } = e;
  ctx.font = `30px ${FONTE}`;
  ctx.textBaseline = "top";
  for (const l of quebrar(ctx, txt, LARG_UTIL)) {
    garantir(e, 44);
    ctx.font = `30px ${FONTE}`;
    ctx.fillStyle = COR_TEXTO;
    if (l) ctx.fillText(l, MARGEM, e.y);
    e.y += l ? 44 : 24;
  }
  e.y += 18;
}

function desenharChecklist(e: Estado, itens: { texto: string; marcado: boolean }[]) {
  const { ctx } = e;
  const recuo = 56;
  for (const it of itens) {
    ctx.font = `30px ${FONTE}`;
    const linhas = quebrar(ctx, it.texto, LARG_UTIL - recuo);
    const altura = Math.max(linhas.length, 1) * 42 + 10;
    garantir(e, altura);
    desenharMarca(ctx, MARGEM + 17, e.y + 22, it.marcado, "#FFFFFF");
    ctx.font = `30px ${FONTE}`;
    ctx.textBaseline = "top";
    ctx.fillStyle = it.marcado ? COR_SUAVE : COR_TEXTO;
    linhas.forEach((l, i) => ctx.fillText(l, MARGEM + recuo, e.y + 2 + i * 42));
    e.y += altura;
  }
  e.y += 18;
}

function desenharTabela(
  e: Estado,
  titulo: string,
  linhas: { nome: string; valor: string; marcado: boolean; bg?: string }[],
  total: string
) {
  const { ctx } = e;
  garantir(e, 70 + 96);
  // título da tabela
  retArredondado(ctx, MARGEM, e.y, LARG_UTIL, 60, 14);
  ctx.fillStyle = "#E8F5E9";
  ctx.fill();
  ctx.font = `bold 32px ${FONTE}`;
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#1B5E20";
  ctx.fillText(titulo, MARGEM + 22, e.y + 31, LARG_UTIL - 44);
  e.y += 72;

  for (const l of linhas) {
    ctx.font = `bold 30px ${FONTE}`;
    const valor = l.valor || "";
    const larguraValor = valor ? ctx.measureText(valor).width : 0;
    ctx.font = `30px ${FONTE}`;
    const larguraNome = LARG_UTIL - 36 - 56 - larguraValor - 24 - 18;
    const nomes = quebrar(ctx, l.nome || "", Math.max(larguraNome, 200));
    const altura = Math.max(nomes.length, 1) * 42 + 28;
    garantir(e, altura + 10);

    let fundo = "#F3F4F6";
    if (l.bg) fundo = l.bg;
    retArredondado(ctx, MARGEM, e.y, LARG_UTIL, altura, 14);
    ctx.fillStyle = fundo;
    ctx.fill();
    ctx.strokeStyle = "#E5E7EB";
    ctx.lineWidth = 2;
    ctx.stroke();

    const corLetra = ehEscura(l.bg) ? "#FFFFFF" : COR_TEXTO;
    desenharMarca(ctx, MARGEM + 18 + 17, e.y + altura / 2, l.marcado, l.bg ? l.bg : "#FFFFFF");
    ctx.textBaseline = "top";
    ctx.font = `30px ${FONTE}`;
    ctx.fillStyle = corLetra;
    nomes.forEach((n, i) => ctx.fillText(n, MARGEM + 18 + 56, e.y + 14 + i * 42));
    if (valor) {
      ctx.font = `bold 30px ${FONTE}`;
      ctx.textAlign = "right";
      ctx.fillText(valor, MARGEM + LARG_UTIL - 18, e.y + 14);
      ctx.textAlign = "left";
    }
    e.y += altura + 10;
  }

  // linha do total
  garantir(e, 70);
  retArredondado(ctx, MARGEM, e.y, LARG_UTIL, 62, 14);
  ctx.fillStyle = "#E8F5E9";
  ctx.fill();
  ctx.strokeStyle = "#A5D6A7";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.textBaseline = "middle";
  ctx.font = `bold 32px ${FONTE}`;
  ctx.fillStyle = "#1B5E20";
  ctx.fillText("Total", MARGEM + 22, e.y + 32);
  ctx.textAlign = "right";
  ctx.fillText(total, MARGEM + LARG_UTIL - 22, e.y + 32);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  e.y += 62 + 34;
}

function desenharSoma(e: Estado, rotulo: string, valor: string) {
  const { ctx } = e;
  garantir(e, 80);
  retArredondado(ctx, MARGEM, e.y, LARG_UTIL, 70, 16);
  ctx.fillStyle = "#C8E6C9";
  ctx.fill();
  ctx.strokeStyle = COR_VERDE;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.textBaseline = "middle";
  ctx.font = `bold 34px ${FONTE}`;
  ctx.fillStyle = "#1B5E20";
  ctx.fillText(rotulo, MARGEM + 24, e.y + 36, LARG_UTIL - 300);
  ctx.textAlign = "right";
  ctx.fillText(valor, MARGEM + LARG_UTIL - 24, e.y + 36);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  e.y += 70 + 34;
}

async function carregarImagem(e: Estado, url: string): Promise<HTMLImageElement | null> {
  try {
    let src = url;
    if (!url.startsWith("data:") && !url.startsWith("blob:")) {
      const blob = await (await fetch(url)).blob();
      src = URL.createObjectURL(blob);
      e.urlsTemporarias.push(src);
    }
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("foto"));
      im.src = src;
    });
  } catch {
    return null;
  }
}

async function desenharFoto(e: Estado, url: string) {
  const { ctx } = e;
  const img = await carregarImagem(e, url);
  if (!img || !img.width || !img.height) {
    garantir(e, 50);
    ctx.font = `italic 26px ${FONTE}`;
    ctx.textBaseline = "top";
    ctx.fillStyle = COR_SUAVE;
    ctx.fillText("(uma foto não pôde ser incluída)", MARGEM, e.y);
    e.y += 50;
    return;
  }
  const maxH = ALT - MARGEM * 2;
  const escala = Math.min(LARG_UTIL / img.width, maxH / img.height, 1);
  const w = Math.round(img.width * escala);
  const h = Math.round(img.height * escala);
  garantir(e, h + 30);
  ctx.drawImage(img, MARGEM + Math.round((LARG_UTIL - w) / 2), e.y, w, h);
  e.y += h + 30;
}

/**
 * Monta o PDF da nota e devolve o arquivo em base64 (pronto para gravar no aparelho).
 */
export async function buildNotePdfBase64(titulo: string, blocos: PdfBloco[]): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = LARG;
  canvas.height = ALT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas indisponivel");

  const e: Estado = { canvas, ctx, y: MARGEM, paginas: [], urlsTemporarias: [] };
  try {
    novaPagina(e);
    desenharTitulo(e, titulo.trim() || "Nota");
    for (const b of blocos) {
      if (b.tipo === "texto") desenharTexto(e, b.texto);
      else if (b.tipo === "checklist") desenharChecklist(e, b.itens);
      else if (b.tipo === "tabela") desenharTabela(e, b.titulo, b.linhas, b.total);
      else if (b.tipo === "soma") desenharSoma(e, b.rotulo, b.valor);
      else if (b.tipo === "foto") await desenharFoto(e, b.url);
    }
    fecharPagina(e);
    return bytesParaBase64(montarPdf(e.paginas));
  } finally {
    for (const u of e.urlsTemporarias) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        /* ignora */
      }
    }
  }
}
