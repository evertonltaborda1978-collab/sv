import { useEffect, useRef } from "react";

// Pilha de telas abertas para o botao voltar do Android (v6.09).
// O Index.tsx guarda a pilha e responde por window.__registerModal. Esta funcao
// avisa o app que uma janela/menu/tela esta aberta; o voltar fecha sempre a ultima
// aberta, uma por vez, e so mostra "Toque voltar de novo para sair" quando nao
// sobra nada aberto.
//
// Uso: useBackLayer(aberto, "nome-unico", () => setAberto(false));
export function useBackLayer(open: boolean, id: string, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const w = window as any;
    const off = typeof w.__registerModal === "function"
      ? w.__registerModal(id, () => closeRef.current())
      : null;
    return () => {
      if (typeof off === "function") off();
    };
  }, [open, id]);
}
