// Face ID / digital no NAVEGADOR (Safari do iPhone, Chrome, etc.), usando o WebAuthn do próprio aparelho.
//
// Como funciona: depois de entrar uma vez com e-mail e senha, o app cria uma "chave de acesso" no iPhone
// (que só é liberada com o Face ID). Nas vezes seguintes, o botão "Entrar com Face ID" pede o rosto e, se o
// iPhone reconhecer, o app reaproveita a sessão que já está guardada no aparelho (a mesma do "Sair" local).
// A senha NÃO é guardada em lugar nenhum. É um desbloqueio rápido da sessão guardada neste aparelho, não
// uma troca da senha: o primeiro acesso, um aparelho novo e uma sessão vencida continuam pedindo e-mail e senha.

const KEY = "sv_webfaceid_v1";

export type WebFaceInfo = { id: string; email: string };

function toB64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(str: string): Uint8Array {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** O aparelho/navegador sabe pedir Face ID ou digital para uma página? */
export async function isWebFaceIdAvailable(): Promise<boolean> {
  try {
    if (typeof window === "undefined" || !window.isSecureContext) return false;
    if (!(window as any).PublicKeyCredential || !navigator.credentials) return false;
    return !!(await (window as any).PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

export function getWebFaceId(): WebFaceInfo | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    return v?.id && v?.email ? { id: String(v.id), email: String(v.email) } : null;
  } catch {
    return null;
  }
}

export function saveWebFaceId(info: WebFaceInfo): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(info));
  } catch {
    /* sem storage */
  }
}

export function clearWebFaceId(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* sem storage */
  }
}

/** E-mail da sessão que está guardada neste aparelho (sem usar a internet). */
export function readSavedSessionEmail(): string | null {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const session = parsed?.currentSession || parsed;
        const mail = session?.user?.email;
        if (mail) return String(mail).toLowerCase();
      }
    }
  } catch {
    /* ignora */
  }
  return null;
}

/**
 * Cria a chave no aparelho (o iPhone pede o Face ID). Devolve o código da chave, ou null se foi cancelado.
 * IMPORTANTE: precisa ser chamada direto do toque da pessoa (o Safari não deixa depois de esperar a internet).
 */
export async function createWebFaceCredential(email: string): Promise<string | null> {
  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "Secretária Virtual", id: window.location.hostname },
        user: { id: userId, name: email, displayName: email },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "preferred" },
        timeout: 60000,
        attestation: "none",
      },
    })) as any;
    return cred?.rawId ? toB64Url(cred.rawId) : null;
  } catch {
    return null;
  }
}

/** Pede o Face ID. "ok" = reconheceu; "cancelled" = cancelou ou o rosto não foi reconhecido; "error" = não deu. */
export async function verifyWebFaceId(id: string): Promise<"ok" | "cancelled" | "error"> {
  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const res = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname,
        allowCredentials: [{ type: "public-key", id: fromB64Url(id), transports: ["internal"] }],
        userVerification: "required",
        timeout: 60000,
      },
    });
    return res ? "ok" : "error";
  } catch (e: any) {
    return e?.name === "NotAllowedError" || e?.name === "AbortError" ? "cancelled" : "error";
  }
}
