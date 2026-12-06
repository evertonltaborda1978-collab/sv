import { useEffect, useRef, useState } from "react";
import { format, startOfMonth } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CalendarDays, X } from "lucide-react";
import type { Appointment } from "@/hooks/useAppointments";

// Box que aparece ao entrar no app (uma vez por dia) com os eventos do mês
// corrente em ordem de data. Fecha só quando a pessoa toca em Fechar, no X,
// fora do box ou no botão voltar do Android.

interface MiniEvent {
  id: string;
  title: string;
  date: string; // yyyy-MM-dd
  time: string; // HH:mm
}

interface MonthEventsPopupProps {
  appointments: Appointment[];
  userId?: string;
  isOnline: boolean;
  /** true enquanto outro aviso/tela está na frente (alarme, administração etc.) */
  blocked?: boolean;
  onOpenAgenda: () => void;
}

// Só tenta mostrar nos primeiros segundos depois de abrir o app, para o box
// não aparecer no meio do uso (por exemplo, ao cadastrar um compromisso novo).
const JANELA_MS = 20000;

const chaveDia = (uid: string) => `month_events_popup_day_${uid}`;
const chaveCache = (uid: string) => `month_events_cache_${uid}`;
const hojeStr = () => format(new Date(), "yyyy-MM-dd");

function paraMini(a: Appointment): MiniEvent {
  return { id: a.id, title: a.title, date: format(a.date, "yyyy-MM-dd"), time: a.time };
}

function lerCache(uid: string): MiniEvent[] {
  try {
    const r = JSON.parse(localStorage.getItem(chaveCache(uid)) || "[]");
    return Array.isArray(r) ? r : [];
  } catch {
    return [];
  }
}

function doMes(lista: MiniEvent[]): MiniEvent[] {
  const mes = format(new Date(), "yyyy-MM");
  return lista
    .filter((e) => e.date.startsWith(mes))
    .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
}

function primeiraMaiuscula(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function MonthEventsPopup({ appointments, userId, isOnline, blocked = false, onOpenAgenda }: MonthEventsPopupProps) {
  const [open, setOpen] = useState(false);
  const [eventos, setEventos] = useState<MiniEvent[]>([]);
  const inicioRef = useRef(Date.now());
  const viuItensRef = useRef(false);

  // Guarda uma cópia pequena dos compromissos no aparelho, para o box
  // também funcionar sem internet.
  useEffect(() => {
    if (!userId) return;
    if (appointments.length > 0) viuItensRef.current = true;
    else if (!viuItensRef.current) return; // ainda carregando
    const inicioMes = format(startOfMonth(new Date()), "yyyy-MM-dd");
    const lista = appointments.map(paraMini).filter((e) => e.date >= inicioMes).slice(0, 300);
    try {
      localStorage.setItem(chaveCache(userId), JSON.stringify(lista));
    } catch {}
  }, [appointments, userId]);

  // Decide se mostra o box (uma vez por dia, só se houver evento no mês).
  useEffect(() => {
    if (!userId || open || blocked) return;
    if (Date.now() - inicioRef.current > JANELA_MS) return;
    try {
      if (localStorage.getItem(chaveDia(userId)) === hojeStr()) return;
    } catch {}

    const mostrar = (lista: MiniEvent[]) => {
      const doMesLista = doMes(lista);
      if (doMesLista.length === 0) return;
      setEventos(doMesLista);
      setOpen(true);
      try {
        localStorage.setItem(chaveDia(userId), hojeStr());
      } catch {}
    };

    let timer: number | undefined;
    if (appointments.length > 0) {
      mostrar(appointments.map(paraMini));
    } else if (!isOnline) {
      // Sem internet a agenda não carrega: usa a cópia guardada no aparelho.
      timer = window.setTimeout(() => mostrar(lerCache(userId)), 1200);
    }
    return () => {
      if (timer) window.clearTimeout(timer);
    };
  }, [appointments, isOnline, userId, blocked, open]);

  // Botão voltar do Android fecha só o box (mesmo mecanismo dos outros modais).
  useEffect(() => {
    if (!open) return;
    (window as any).__registerModal?.("month-events", () => setOpen(false));
    return () => {
      (window as any).__unregisterModal?.();
    };
  }, [open]);

  if (!open) return null;

  const hoje = hojeStr();
  const tituloMes = primeiraMaiuscula(format(new Date(), "MMMM 'de' yyyy", { locale: ptBR }));

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4"
      style={{
        background: "rgba(0,0,0,0.45)",
        paddingTop: "calc(16px + env(safe-area-inset-top))",
        paddingBottom: "calc(16px + env(safe-area-inset-bottom))",
      }}
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-sm flex flex-col rounded-2xl bg-background text-foreground border shadow-xl"
        style={{ maxHeight: "80vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-4 pt-4 pb-3 border-b">
          <CalendarDays size={20} className="shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold leading-tight">Eventos do mês</div>
            <div className="text-xs text-muted-foreground">
              {tituloMes} · {eventos.length} {eventos.length === 1 ? "evento" : "eventos"}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-2 rounded-full hover:bg-muted"
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        <div className="overflow-y-auto px-2 py-2">
          {eventos.map((e) => {
            const dia = new Date(e.date + "T00:00:00");
            const ehHoje = e.date === hoje;
            const passou = e.date < hoje;
            return (
              <div
                key={e.id}
                className={`flex items-start gap-3 rounded-xl px-3 py-2 ${ehHoje ? "bg-primary/10" : ""} ${passou ? "opacity-50" : ""}`}
              >
                <div className="w-16 shrink-0 text-sm font-medium leading-tight">
                  {primeiraMaiuscula(format(dia, "EEE", { locale: ptBR }).replace(".", ""))}
                  <div className="text-xs font-normal text-muted-foreground">{format(dia, "dd/MM")}</div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm break-words">{e.title}</div>
                  <div className="text-xs text-muted-foreground">
                    {e.time ? e.time : "Sem horário"}
                    {ehHoje ? " · HOJE" : ""}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex gap-2 px-4 py-3 border-t">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenAgenda();
            }}
            className="flex-1 rounded-xl border px-3 py-2 text-sm font-medium hover:bg-muted"
          >
            Abrir Agenda
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex-1 rounded-xl bg-primary text-primary-foreground px-3 py-2 text-sm font-medium"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
