/**
 * PDF da nota (v5.99).
 *
 * Monta um PDF com TUDO da nota: título, textos, checklists, Tabela Manual (com total),
 * Soma Total e as fotos, na ordem em que aparecem na nota.
 *
 * Não usa biblioteca externa e não precisa de internet: cada página A4 é desenhada num
 * <canvas>, vira JPEG e as páginas são juntadas num arquivo PDF escrito aqui mesmo.
 * (Por isso o texto dentro do PDF é uma imagem: não dá para selecionar nem pesquisar.)
 *
 * v6.00: o trabalho é feito em pedaços, deixando a tela "respirar" entre eles (o Android
 * mostrava "o app não está respondendo" quando tudo rodava de uma vez). Fotos são decodificadas
 * com createImageBitmap, as páginas viram JPEG com toBlob e o arquivo final é montado como Blob
 * e convertido com FileReader — tudo assíncrono, sem segurar a tela.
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
  blob: Blob;
  largura: number;
  altura: number;
}

type Progresso = (mensagem: string) => void;

interface Estado {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  y: number;
  paginas: PaginaJpeg[];
  urlsTemporarias: string[];
  progresso?: Progresso;
}

// Devolve o controle para a tela por um instante (evita o "app não está respondendo").
const pausa = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// ───────────────────────── Escrita do arquivo PDF ─────────────────────────

function texto(s: string): Uint8Array {
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff;
  return a;
}

/** Junta páginas JPEG num PDF (A4, uma imagem por página) e devolve o arquivo como Blob. */
export function montarPdf(paginas: PaginaJpeg[]): Blob {
  const PW = 595.28;
  const PH = 841.89;
  const partes: BlobPart[] = [];
  const posicoes: number[] = [];
  let pos = 0;
  const gravar = (u: Uint8Array | Blob) => {
    partes.push(u as BlobPart);
    pos += u instanceof Blob ? u.size : u.length;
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
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.blob.size} >>\nstream\n`
      )
    );
    gravar(p.blob);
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

  return new Blob(partes, { type: "application/pdf" });
}

// Blob -> base64, de forma assíncrona (o navegador faz a conversão sem segurar a tela).
function blobParaBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => {
      const r = String(leitor.result);
      resolve(r.slice(r.indexOf(",") + 1));
    };
    leitor.onerror = () => reject(leitor.error);
    leitor.readAsDataURL(blob);
  });
}

function dataUrlParaBlob(dataUrl: string): Blob {
  const bin = atob(dataUrl.split(",")[1] || "");
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Blob([out], { type: "image/jpeg" });
}

// ───────────────────────── Desenho das páginas ─────────────────────────

function novaPagina(e: Estado) {
  e.ctx.fillStyle = "#FFFFFF";
  e.ctx.fillRect(0, 0, LARG, ALT);
  e.y = MARGEM;
}

async function fecharPagina(e: Estado) {
  let blob: Blob | null = null;
  try {
    blob = await new Promise<Blob | null>((resolve) => e.canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85));
  } catch {
    blob = null;
  }
  if (!blob) blob = dataUrlParaBlob(e.canvas.toDataURL("image/jpeg", 0.85));
  e.paginas.push({ blob, largura: LARG, altura: ALT });
  e.progresso?.(`Página ${e.paginas.length} pronta…`);
  await pausa();
}

/** Garante que cabem `h` pixels na página; se não couber, fecha a página e abre outra. */
async function garantir(e: Estado, h: number) {
  if (e.y + h > ALT - MARGEM) {
    await fecharPagina(e);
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

async function desenharTitulo(e: Estado, titulo: string) {
  const { ctx } = e;
  ctx.font = `bold 50px ${FONTE}`;
  ctx.textBaseline = "top";
  const linhas = quebrar(ctx, titulo, LARG_UTIL);
  for (const l of linhas) {
    await garantir(e, 64);
    ctx.fillStyle = COR_TITULO;
    ctx.fillText(l, MARGEM, e.y);
    e.y += 64;
  }
  e.y += 6;
  ctx.fillStyle = COR_VERDE;
  ctx.fillRect(MARGEM, e.y, LARG_UTIL, 4);
  e.y += 34;
}

async function desenharTexto(e: Estado, txt: string) {
  const { ctx } = e;
  ctx.font = `30px ${FONTE}`;
  ctx.textBaseline = "top";
  for (const l of quebrar(ctx, txt, LARG_UTIL)) {
    await garantir(e, 44);
    ctx.font = `30px ${FONTE}`;
    ctx.fillStyle = COR_TEXTO;
    if (l) ctx.fillText(l, MARGEM, e.y);
    e.y += l ? 44 : 24;
  }
  e.y += 18;
}

async function desenharChecklist(e: Estado, itens: { texto: string; marcado: boolean }[]) {
  const { ctx } = e;
  const recuo = 56;
  for (const it of itens) {
    ctx.font = `30px ${FONTE}`;
    const linhas = quebrar(ctx, it.texto, LARG_UTIL - recuo);
    const altura = Math.max(linhas.length, 1) * 42 + 10;
    await garantir(e, altura);
    desenharMarca(ctx, MARGEM + 17, e.y + 22, it.marcado, "#FFFFFF");
    ctx.font = `30px ${FONTE}`;
    ctx.textBaseline = "top";
    ctx.fillStyle = it.marcado ? COR_SUAVE : COR_TEXTO;
    linhas.forEach((l, i) => ctx.fillText(l, MARGEM + recuo, e.y + 2 + i * 42));
    e.y += altura;
  }
  e.y += 18;
}

async function desenharTabela(
  e: Estado,
  titulo: string,
  linhas: { nome: string; valor: string; marcado: boolean; bg?: string }[],
  total: string
) {
  const { ctx } = e;
  await garantir(e, 70 + 96);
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
    await garantir(e, altura + 10);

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
  await garantir(e, 70);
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

async function desenharSoma(e: Estado, rotulo: string, valor: string) {
  const { ctx } = e;
  await garantir(e, 80);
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

interface ImagemPronta {
  fonte: CanvasImageSource;
  largura: number;
  altura: number;
  fechar: () => void;
}

// Abre a foto sem segurar a tela: createImageBitmap decodifica fora da tela principal.
// Se o aparelho não tiver, cai no jeito antigo (new Image).
async function carregarImagem(e: Estado, url: string): Promise<ImagemPronta | null> {
  try {
    if (typeof createImageBitmap === "function") {
      const blob = await (await fetch(url)).blob();
      let bmp: ImageBitmap;
      try {
        bmp = await createImageBitmap(blob, { imageOrientation: "from-image" } as ImageBitmapOptions);
      } catch {
        bmp = await createImageBitmap(blob);
      }
      return { fonte: bmp, largura: bmp.width, altura: bmp.height, fechar: () => bmp.close?.() };
    }
  } catch {
    /* tenta o jeito antigo abaixo */
  }
  try {
    let src = url;
    if (!url.startsWith("data:") && !url.startsWith("blob:")) {
      const blob = await (await fetch(url)).blob();
      src = URL.createObjectURL(blob);
      e.urlsTemporarias.push(src);
    }
    const im = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("foto"));
      img.src = src;
    });
    return { fonte: im, largura: im.width, altura: im.height, fechar: () => undefined };
  } catch {
    return null;
  }
}

async function desenharFoto(e: Estado, url: string) {
  const { ctx } = e;
  const img = await carregarImagem(e, url);
  if (!img || !img.largura || !img.altura) {
    await garantir(e, 50);
    ctx.font = `italic 26px ${FONTE}`;
    ctx.textBaseline = "top";
    ctx.fillStyle = COR_SUAVE;
    ctx.fillText("(uma foto não pôde ser incluída)", MARGEM, e.y);
    e.y += 50;
    return;
  }
  const maxH = ALT - MARGEM * 2;
  const escala = Math.min(LARG_UTIL / img.largura, maxH / img.altura, 1);
  const w = Math.round(img.largura * escala);
  const h = Math.round(img.altura * escala);
  await garantir(e, h + 30);
  ctx.drawImage(img.fonte, MARGEM + Math.round((LARG_UTIL - w) / 2), e.y, w, h);
  img.fechar(); // libera a memória da foto
  e.y += h + 30;
}

/**
 * Monta o PDF da nota e devolve o arquivo em base64 (pronto para gravar no aparelho).
 * `aoProgredir` recebe mensagens curtas ("Foto 1 de 3…") para mostrar na tela.
 */
export async function buildNotePdfBase64(
  titulo: string,
  blocos: PdfBloco[],
  aoProgredir?: Progresso
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = LARG;
  canvas.height = ALT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas indisponivel");

  const e: Estado = { canvas, ctx, y: MARGEM, paginas: [], urlsTemporarias: [], progresso: aoProgredir };
  const totalFotos = blocos.filter((b) => b.tipo === "foto").length;
  let fotoAtual = 0;
  try {
    novaPagina(e);
    await desenharTitulo(e, titulo.trim() || "Nota");
    for (const b of blocos) {
      await pausa();
      if (b.tipo === "texto") await desenharTexto(e, b.texto);
      else if (b.tipo === "checklist") await desenharChecklist(e, b.itens);
      else if (b.tipo === "tabela") await desenharTabela(e, b.titulo, b.linhas, b.total);
      else if (b.tipo === "soma") await desenharSoma(e, b.rotulo, b.valor);
      else if (b.tipo === "foto") {
        fotoAtual++;
        aoProgredir?.(`Foto ${fotoAtual} de ${totalFotos}…`);
        await desenharFoto(e, b.url);
      }
    }
    await fecharPagina(e);
    aoProgredir?.("Juntando as páginas…");
    await pausa();
    return await blobParaBase64(montarPdf(e.paginas));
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
