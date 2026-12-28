import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Languages, Loader2, Volume2, VolumeX, Copy, Share2, FilePlus2, X, ArrowRightLeft } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useBackLayer } from "@/lib/backStack";
import { shareText } from "@/lib/nativeShare";
import {
  traduzirTexto,
  falarIngles,
  pararVozIngles,
  ERRO_SEM_INTERNET,
  VELOCIDADES_VOZ,
  lerVelocidadeVoz,
  salvarVelocidadeVoz,
  lerPausaEntreFrases,
  salvarPausaEntreFrases,
  type DirecaoTraducao,
  type VelocidadeVoz,
} from "@/lib/noteTranslate";

interface TranslateModalProps {
  open: boolean;
  onClose: () => void;
  /** texto da nota (título + conteúdo), usado como ponto de partida */
  textoDaNota: string;
  /** se false (nota só para leitura), esconde o botão "Colocar na nota" */
  podeInserir: boolean;
  /** coloca o texto no fim da nota */
  onInserir: (texto: string) => void;
}

const VERDE = "#2D9E7F";

/**
 * Janela "Traduzir" (v6.10, ajustada na v6.11: cabe sempre na tela e voz mais lenta): inglês -> português (ler o que o amigo escreveu) e
 * português -> inglês (escrever para o amigo). Mostra os dois textos, deixa ouvir o
 * inglês, copiar, enviar (menu de compartilhar do aparelho, onde se escolhe o WhatsApp)
 * e colocar a tradução na nota para ficar salva (lida depois mesmo sem internet).
 */
export function TranslateModal({ open, onClose, textoDaNota, podeInserir, onInserir }: TranslateModalProps) {
  const [dir, setDir] = useState<DirecaoTraducao>("en-pt");
  const [origem, setOrigem] = useState("");
  const [resultado, setResultado] = useState("");
  const [traduzindo, setTraduzindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [falando, setFalando] = useState(false);
  const rodadaRef = useRef(0);
  const [velocidade, setVelocidade] = useState<VelocidadeVoz["id"]>(() => lerVelocidadeVoz().id);
  const [pausa, setPausa] = useState<boolean>(() => lerPausaEntreFrases());
  // Altura útil da tela (já descontando o teclado) e se é tela grande (computador)
  const [alturaTela, setAlturaTela] = useState<number>(() => (typeof window !== "undefined" ? window.visualViewport?.height ?? window.innerHeight : 700));
  const [telaGrande, setTelaGrande] = useState<boolean>(() => typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches);

  useBackLayer(open, "nota-traduzir", onClose);

  useEffect(() => {
    if (!open) return;
    const medir = () => {
      setAlturaTela(window.visualViewport?.height ?? window.innerHeight);
      setTelaGrande(window.matchMedia("(min-width: 640px)").matches);
    };
    medir();
    window.addEventListener("resize", medir);
    window.visualViewport?.addEventListener("resize", medir);
    return () => {
      window.removeEventListener("resize", medir);
      window.visualViewport?.removeEventListener("resize", medir);
    };
  }, [open]);

  // Cada vez que abre: começa com o texto da nota e sem resultado antigo.
  useEffect(() => {
    if (open) {
      setOrigem(textoDaNota);
      setResultado("");
      setErro(null);
      setFalando(false);
    } else {
      pararVozIngles();
      rodadaRef.current++;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const emIngles = dir === "pt-en" ? resultado : origem; // lado que está em inglês
  const rotuloOrigem = dir === "en-pt" ? "Texto em inglês" : "Seu texto em português";
  const rotuloResultado = dir === "en-pt" ? "Tradução em português" : "Tradução em inglês";

  const trocarDirecao = (nova: DirecaoTraducao) => {
    if (nova === dir) return;
    pararVozIngles();
    setFalando(false);
    setDir(nova);
    setResultado("");
    setErro(null);
  };

  const traduzir = async () => {
    if (!origem.trim() || traduzindo) return;
    pararVozIngles();
    setFalando(false);
    setErro(null);
    setResultado("");
    setTraduzindo(true);
    const minha = ++rodadaRef.current;
    try {
      const t = await traduzirTexto(origem, dir);
      if (rodadaRef.current === minha) setResultado(t);
    } catch (e) {
      if (rodadaRef.current !== minha) return;
      const msg = e instanceof Error ? e.message : "";
      setErro(
        msg === ERRO_SEM_INTERNET
          ? "Sem internet agora. Para traduzir é preciso estar online. O que já foi colocado na nota continua salvo e abre sem internet."
          : "Não consegui traduzir agora. Confira a internet e toque em Traduzir de novo."
      );
    } finally {
      if (rodadaRef.current === minha) setTraduzindo(false);
    }
  };

  const ouvirIngles = async () => {
    if (falando) {
      pararVozIngles();
      setFalando(false);
      return;
    }
    if (!emIngles.trim()) return;
    setFalando(true);
    const msg = await falarIngles(emIngles, (erroVoz) => {
      setFalando(false);
      if (erroVoz) toast({ title: "Não foi possível ouvir", description: erroVoz, variant: "destructive" });
    });
    if (msg) {
      setFalando(false);
      toast({ title: "Não foi possível ouvir", description: msg, variant: "destructive" });
    }
  };

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(resultado);
      toast({ title: "✅ Tradução copiada" });
    } catch {
      toast({ title: "Não foi possível copiar", variant: "destructive" });
    }
  };

  const enviar = async () => {
    const r = await shareText("Tradução", resultado);
    if (r === "failed") {
      toast({ title: "Não foi possível compartilhar", variant: "destructive" });
    } else if (r === "copied") {
      toast({ title: "✅ Texto copiado", description: "Abra o WhatsApp e cole na conversa." });
    }
  };

  const colocarNaNota = () => {
    const cabecalho = dir === "en-pt" ? "Tradução (português):" : "English:";
    onInserir(`${cabecalho}\n${resultado}`);
    toast({ title: "✅ Tradução colocada na nota", description: "Ela fica salva e abre sem internet." });
    onClose();
  };

  const botao = (ativo: boolean): React.CSSProperties => ({
    flex: 1,
    padding: "10px 8px",
    borderRadius: 12,
    fontWeight: 700,
    fontSize: 14,
    border: `2px solid ${ativo ? VERDE : "#E0E0E0"}`,
    background: ativo ? "#E1F6EF" : "#FFF",
    color: ativo ? "#0B6B52" : "#555",
  });

  const acao: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    padding: "10px 12px",
    minHeight: 44,
    borderRadius: 12,
    fontWeight: 600,
    fontSize: 14,
    border: "1px solid #D0D5DD",
    background: "#FFF",
    color: "#1A1A2E",
  };

  const escolherVelocidade = (id: VelocidadeVoz["id"]) => {
    setVelocidade(id);
    salvarVelocidadeVoz(id);
    // se estava falando, para: toque em Ouvir de novo para escutar na nova velocidade
    pararVozIngles();
    setFalando(false);
  };

  const alternarPausa = () => {
    const nova = !pausa;
    setPausa(nova);
    salvarPausaEntreFrases(nova);
    pararVozIngles();
    setFalando(false);
  };

  const controlesVoz = (
    <div className="rounded-xl p-2 space-y-2" style={{ background: "#F5F7FA" }}>
      <p className="text-xs font-semibold" style={{ color: "#555" }}>Velocidade da voz em inglês</p>
      <div className="flex gap-2">
        {VELOCIDADES_VOZ.map((v) => (
          <button
            key={v.id}
            onClick={() => escolherVelocidade(v.id)}
            style={{
              flex: 1,
              minHeight: 40,
              borderRadius: 10,
              fontSize: 13,
              fontWeight: 700,
              border: `2px solid ${velocidade === v.id ? VERDE : "#E0E0E0"}`,
              background: velocidade === v.id ? "#E1F6EF" : "#FFF",
              color: velocidade === v.id ? "#0B6B52" : "#555",
            }}
          >
            {v.rotulo}
          </button>
        ))}
      </div>
      <button
        onClick={alternarPausa}
        className="flex items-center gap-2 text-sm"
        style={{ minHeight: 36, color: "#1A1A2E", fontWeight: 600 }}
        aria-pressed={pausa}
      >
        <span
          aria-hidden
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            border: `2px solid ${pausa ? VERDE : "#B0B7C3"}`,
            background: pausa ? VERDE : "#FFF",
            color: "#FFF",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 14,
            lineHeight: 1,
          }}
        >
          {pausa ? "✓" : ""}
        </span>
        Pausa entre as frases
      </button>
    </div>
  );

  const alturaMax = telaGrande ? Math.min(alturaTela - 48, 760) : alturaTela - 12;

  return createPortal(
    <div
      className="fixed inset-0 flex items-end sm:items-center justify-center"
      style={{ zIndex: 95, background: "rgba(0,0,0,0.5)", pointerEvents: "auto" }}
      onClick={onClose}
    >
      <div
        className="w-full flex flex-col"
        style={{
          background: "#FFF",
          boxShadow: "0 -8px 40px rgba(0,0,0,0.15)",
          maxWidth: 480,
          maxHeight: alturaMax,
          borderRadius: telaGrande ? 24 : "24px 24px 0 0",
          color: "#1A1A2E",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho fixo: o X sempre aparece */}
        <div className="flex items-center gap-2 px-4 pt-4 pb-2" style={{ flex: "0 0 auto" }}>
          <Languages size={22} style={{ color: VERDE }} />
          <h3 className="text-base font-bold flex-1">Traduzir</h3>
          <button
            onClick={onClose}
            aria-label="Fechar tradução"
            className="p-2 rounded-lg"
            style={{ minWidth: 44, minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center" }}
          >
            <X size={22} />
          </button>
        </div>

        {/* Miolo que rola; no celular sobra espaço no fim para os botões não ficarem sob a barra do Android */}
        <div
          className="px-4 space-y-3"
          style={{
            flex: "1 1 auto",
            minHeight: 0,
            overflowY: "auto",
            WebkitOverflowScrolling: "touch",
            paddingBottom: telaGrande ? 20 : "calc(env(safe-area-inset-bottom, 0px) + 72px)",
          }}
        >
          <div className="flex gap-2">
            <button style={botao(dir === "en-pt")} onClick={() => trocarDirecao("en-pt")}>
              Inglês → Português
            </button>
            <button style={botao(dir === "pt-en")} onClick={() => trocarDirecao("pt-en")}>
              Português → Inglês
            </button>
          </div>

          <div>
            <p className="text-sm font-semibold mb-1" style={{ color: "#555" }}>{rotuloOrigem}</p>
            <textarea
              value={origem}
              onChange={(e) => {
                setOrigem(e.target.value);
                setResultado("");
                setErro(null);
              }}
              rows={telaGrande ? 6 : 4}
              placeholder={dir === "en-pt" ? "Cole ou escreva o texto em inglês…" : "Escreva aqui em português…"}
              className="w-full rounded-xl p-3 outline-none"
              style={{ border: "1px solid #D0D5DD", fontSize: 16, background: "#FAFAFA", color: "#1A1A2E", resize: "vertical" }}
            />
            {dir === "en-pt" && (
              <button
                onClick={ouvirIngles}
                disabled={!emIngles.trim()}
                style={{ ...acao, marginTop: 6, opacity: emIngles.trim() ? 1 : 0.5 }}
              >
                {falando ? <VolumeX size={18} /> : <Volume2 size={18} />}
                {falando ? "Parar" : "Ouvir o inglês"}
              </button>
            )}
          </div>

          {dir === "en-pt" && controlesVoz}

          <button
            onClick={traduzir}
            disabled={traduzindo || !origem.trim()}
            className="w-full flex items-center justify-center gap-2 rounded-2xl font-bold"
            style={{
              minHeight: 50,
              fontSize: 16,
              background: VERDE,
              color: "#FFF",
              opacity: traduzindo || !origem.trim() ? 0.6 : 1,
            }}
          >
            {traduzindo ? <Loader2 size={20} className="animate-spin" /> : <ArrowRightLeft size={20} />}
            {traduzindo ? "Traduzindo…" : "Traduzir"}
          </button>

          {erro && (
            <p className="text-sm rounded-xl p-3" style={{ background: "#FFF3E0", color: "#8A4B00" }}>
              {erro}
            </p>
          )}

          {resultado && (
            <div className="space-y-2">
              <p className="text-sm font-semibold" style={{ color: "#555" }}>{rotuloResultado}</p>
              <div
                className="rounded-xl p-3"
                style={{ border: `1px solid ${VERDE}`, background: "#F3FBF8", fontSize: 16, whiteSpace: "pre-wrap", wordBreak: "break-word" }}
              >
                {resultado}
              </div>
              {dir === "pt-en" && controlesVoz}
              <div className="grid grid-cols-2 gap-2">
                {dir === "pt-en" && (
                  <button onClick={ouvirIngles} style={acao}>
                    {falando ? <VolumeX size={18} /> : <Volume2 size={18} />}
                    {falando ? "Parar" : "Ouvir o inglês"}
                  </button>
                )}
                <button onClick={copiar} style={acao}>
                  <Copy size={18} /> Copiar
                </button>
                <button onClick={enviar} style={{ ...acao, background: "#25D366", color: "#FFF", border: "1px solid #25D366" }}>
                  <Share2 size={18} /> {dir === "pt-en" ? "Enviar (WhatsApp)" : "Enviar"}
                </button>
                {podeInserir && (
                  <button onClick={colocarNaNota} style={acao}>
                    <FilePlus2 size={18} /> Colocar na nota
                  </button>
                )}
              </div>
              {dir === "pt-en" && (
                <p className="text-xs" style={{ color: "#777" }}>
                  Ao tocar em Enviar, escolha o WhatsApp e depois o contato.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
