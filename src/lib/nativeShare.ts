/**
 * Substituto para `navigator.share`.
 *
 * Descobrimos (com a ajuda de um diagnóstico) que `navigator.share` (a API
 * de compartilhar do navegador) simplesmente NÃO EXISTE dentro do app
 * Android instalado (Capacitor) — por isso o botão "Enviar" dos relatórios
 * não fazia nada. No navegador/PWA ela funciona normal.
 *
 * Este arquivo usa o plugin nativo oficial do Capacitor (`@capacitor/share`)
 * quando roda como app instalado — que é a forma CERTA e confiável de abrir
 * o menu de compartilhar (WhatsApp, Email, etc.) dentro de um app nativo.
 * Fora do app (navegador/PWA), continua usando `navigator.share` como
 * sempre. Se nenhum dos dois der certo, cai pra copiar o texto.
 */
import { Capacitor } from "@capacitor/core";
import { Share } from "@capacitor/share";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";

// Corre uma promessa contra um cronômetro próprio: se ela não resolver nem
// rejeitar a tempo, desiste sozinha — usado porque o compartilhar nativo às
// vezes fica esperando pra sempre uma resposta que nunca chega (nem sucesso,
// nem erro), travando o app nessa espera sem fim.
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); }
    );
  });
}

// Tempo que o app espera a pessoa escolher o app/contato no menu de compartilhar antes de desistir.
// Para o envio com fotos/PDF usamos 2 minutos (antes eram só 4 a 6 segundos, e quem demorava
// um pouco para escolher o contato fazia o app desistir e copiar o texto sozinho).
const ESPERA_MENU_LONGA = 120000;

export async function shareText(title: string, text: string, timeoutMs = 4000): Promise<"shared" | "copied" | "failed"> {
  if (Capacitor.isNativePlatform()) {
    try {
      await withTimeout(Share.share({ title, text, dialogTitle: title }), timeoutMs);
      return "shared";
    } catch (err: any) {
      // A pessoa cancelou o menu de propósito — não é erro, não faz nada.
      if (err?.message?.toLowerCase?.().includes("cancel")) return "shared";
      // Continua pro fallback de copiar, abaixo (inclusive se foi o
      // cronômetro que desistiu por falta de resposta).
    }
  } else if (navigator.share) {
    try {
      await withTimeout(navigator.share({ title, text }), timeoutMs);
      return "shared";
    } catch (err: any) {
      if (err?.name === "AbortError") return "shared";
      // Continua pro fallback de copiar, abaixo.
    }
  }

  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}

// Converte uma foto da nota (data:image/...;base64,... ou um link) em base64 puro.
async function urlToBase64(url: string): Promise<string> {
  if (url.startsWith("data:")) return url.split(",")[1] || "";
  const blob = await (await fetch(url)).blob();
  return await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Compartilha o TEXTO da nota junto com as FOTOS dela, de uma vez só, pelo menu
// de compartilhar do aparelho (de lá a pessoa escolhe WhatsApp, Gmail, etc.).
// Sem fotos, funciona igual ao compartilhar texto de sempre.
// Observação: cada app decide o que faz com o texto quando recebe várias fotos
// (o Gmail leva texto e fotos; o WhatsApp pode levar só as fotos).
export async function shareTextWithImages(title: string, text: string, imageUrls: string[]): Promise<"shared" | "copied" | "failed"> {
  if (!imageUrls || imageUrls.length === 0) return shareText(title, text);
  const stamp = Date.now();

  if (Capacitor.isNativePlatform()) {
    try {
      // O compartilhar nativo de arquivo precisa de arquivos de verdade no
      // aparelho: grava cada foto num arquivo temporário e manda os caminhos.
      const uris: string[] = [];
      for (let i = 0; i < imageUrls.length; i++) {
        const data = await urlToBase64(imageUrls[i]);
        if (!data) continue;
        const written = await Filesystem.writeFile({
          path: `foto-nota-${stamp}-${i + 1}.jpg`,
          data,
          directory: Directory.Cache,
        });
        uris.push(written.uri);
      }
      if (uris.length === 0) return shareText(title, text);
      await withTimeout(Share.share({ title, text, files: uris, dialogTitle: title }), ESPERA_MENU_LONGA);
      return "shared";
    } catch (err: any) {
      // A pessoa fechou o menu de propósito — não é erro.
      if (err?.message?.toLowerCase?.().includes("cancel")) return "shared";
      // Qualquer outro problema: cai pro copiar o texto, abaixo.
    }
  } else {
    try {
      const files: File[] = [];
      for (let i = 0; i < imageUrls.length; i++) {
        const blob = await (await fetch(imageUrls[i])).blob();
        const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
        files.push(new File([blob], `foto-nota-${i + 1}.${ext}`, { type: blob.type || "image/jpeg" }));
      }
      const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean; share?: (data: ShareData) => Promise<void> };
      if (nav.share && nav.canShare && nav.canShare({ files })) {
        await withTimeout(nav.share({ title, text, files }), ESPERA_MENU_LONGA);
        return "shared";
      }
      // Este navegador não manda fotos: manda ao menos o texto.
      return shareText(title, text);
    } catch (err: any) {
      if (err?.name === "AbortError") return "shared";
    }
  }

  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}

// Extensão do arquivo da foto, conforme o tipo que vem no "data:image/...".
function extensaoDaFoto(url: string): string {
  const m = url.match(/^data:image\/(\w+)/i);
  const t = (m?.[1] || "jpeg").toLowerCase();
  return t === "jpeg" ? "jpg" : t;
}

// Compartilha SÓ as fotos (sem texto), todas juntas, pelo menu de compartilhar do aparelho.
// Usado na 2ª etapa do "Texto e fotos (2 etapas)": o WhatsApp ignora o texto quando recebe
// várias fotos, então o texto vai antes, numa mensagem só dele.
export async function shareImagesOnly(
  title: string,
  imageUrls: string[],
  aoAbrirMenu?: () => void
): Promise<"shared" | "failed"> {
  if (!imageUrls || imageUrls.length === 0) return "failed";
  const stamp = Date.now();

  if (Capacitor.isNativePlatform()) {
    try {
      const uris: string[] = [];
      for (let i = 0; i < imageUrls.length; i++) {
        const data = await urlToBase64(imageUrls[i]);
        if (!data) continue;
        const written = await Filesystem.writeFile({
          path: `foto-nota-${stamp}-${i + 1}.${extensaoDaFoto(imageUrls[i])}`,
          data,
          directory: Directory.Cache,
        });
        uris.push(written.uri);
        await new Promise<void>((r) => setTimeout(r, 0)); // deixa a tela respirar entre as fotos
      }
      if (uris.length === 0) return "failed";
      aoAbrirMenu?.();
      await withTimeout(Share.share({ title, files: uris, dialogTitle: title }), ESPERA_MENU_LONGA);
      return "shared";
    } catch (err: any) {
      if (err?.message?.toLowerCase?.().includes("cancel")) return "shared";
      return "failed";
    }
  }

  try {
    const files: File[] = [];
    for (let i = 0; i < imageUrls.length; i++) {
      const blob = await (await fetch(imageUrls[i])).blob();
      const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
      files.push(new File([blob], `foto-nota-${i + 1}.${ext}`, { type: blob.type || "image/jpeg" }));
    }
    const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean; share?: (data: ShareData) => Promise<void> };
    if (nav.share && nav.canShare && nav.canShare({ files })) {
      aoAbrirMenu?.();
      await withTimeout(nav.share({ title, files }), ESPERA_MENU_LONGA);
      return "shared";
    }
    return "failed";
  } catch (err: any) {
    if (err?.name === "AbortError") return "shared";
    return "failed";
  }
}

// Compartilha o PDF da nota. O texto da nota vai junto e o WhatsApp costuma mostrá-lo como
// legenda do arquivo. Fica limitado a cerca de 1000 letras (limite da legenda do WhatsApp);
// o texto completo sempre está dentro do PDF.
// Se não der para abrir o menu de compartilhar (navegador sem suporte), baixa o PDF.
export async function shareNotePdf(
  title: string,
  text: string,
  pdfBase64: string,
  fileName: string,
  aoAbrirMenu?: () => void
): Promise<"shared" | "saved" | "failed"> {
  const legenda = text.length > 1000 ? `${text.slice(0, 990).trimEnd()}…` : text;

  if (Capacitor.isNativePlatform()) {
    try {
      const written = await Filesystem.writeFile({
        path: fileName,
        data: pdfBase64,
        directory: Directory.Cache,
      });
      aoAbrirMenu?.();
      await withTimeout(
        Share.share({ title, text: legenda, files: [written.uri], dialogTitle: title }),
        ESPERA_MENU_LONGA
      );
      return "shared";
    } catch (err: any) {
      if (err?.message?.toLowerCase?.().includes("cancel")) return "shared";
      return "failed";
    }
  }

  try {
    const bin = atob(pdfBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: "application/pdf" });
    const file = new File([blob], fileName, { type: "application/pdf" });
    const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean; share?: (data: ShareData) => Promise<void> };
    if (nav.share && nav.canShare && nav.canShare({ files: [file] })) {
      try {
        aoAbrirMenu?.();
        await withTimeout(nav.share({ title, text: legenda, files: [file] }), ESPERA_MENU_LONGA);
        return "shared";
      } catch (err: any) {
        if (err?.name === "AbortError") return "shared";
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return "saved";
  } catch {
    return "failed";
  }
}

// Compartilha (ou baixa) uma foto de uma nota. `dataUrl` é o formato
// "data:image/jpeg;base64,...." que o app já usa pras fotos das notas.
export async function shareOrSaveImage(dataUrl: string, filename = "foto-nota.jpg"): Promise<"shared" | "saved" | "failed"> {
  if (Capacitor.isNativePlatform()) {
    try {
      const base64Only = dataUrl.split(",")[1] || dataUrl;
      // Escreve a foto num arquivo temporário no próprio aparelho — o
      // compartilhar nativo de arquivo precisa de um caminho de arquivo de
      // verdade, não aceita a foto "solta" em memória.
      const written = await Filesystem.writeFile({
        path: filename,
        data: base64Only,
        directory: Directory.Cache,
      });
      await withTimeout(Share.share({ files: [written.uri], title: "Foto da nota" }), 4000);
      return "shared";
    } catch (err: any) {
      if (err?.message?.toLowerCase?.().includes("cancel")) return "shared";
      return "failed";
    }
  }

  // Navegador/PWA: usa o jeito de sempre (Web Share com arquivo, ou baixar).
  try {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
    const file = new File([blob], filename.replace(/\.\w+$/, `.${ext}`), { type: blob.type });
    const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean; share?: (data: ShareData) => Promise<void> };
    if (nav.share && nav.canShare && nav.canShare({ files: [file] })) {
      await withTimeout(nav.share({ files: [file] }), 4000);
      return "shared";
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return "saved";
  } catch {
    return "failed";
  }
}

// Salva (ou compartilha) um arquivo de texto — usado pelo backup das notas.
// No app Android instalado, baixar por link/blob não funciona: aqui o arquivo
// é gravado num lugar temporário do aparelho e abre o menu de compartilhar,
// de onde dá pra mandar pro Google Drive, WhatsApp, e-mail, etc.
// No navegador/PWA baixa o arquivo normalmente.
export async function shareOrSaveTextFile(filename: string, content: string, mime = "application/json"): Promise<"shared" | "saved" | "failed"> {
  if (Capacitor.isNativePlatform()) {
    try {
      const written = await Filesystem.writeFile({
        path: filename,
        data: content,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({ files: [written.uri], title: "Backup das notas", dialogTitle: "Salvar backup" });
      return "shared";
    } catch (err: any) {
      // A pessoa fechou o menu de compartilhar de propósito — não é erro.
      if (err?.message?.toLowerCase?.().includes("cancel")) return "shared";
      return "failed";
    }
  }
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return "saved";
  } catch {
    return "failed";
  }
}
