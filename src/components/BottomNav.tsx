import { useState, useRef, useEffect } from "react";
import { StickyNote, Calendar, MapPin, Shield, CloudSun, Fuel, Pill, MoreHorizontal } from "lucide-react";
import type { AppPermissions } from "@/contexts/AuthContext";
import { useBackLayer } from "@/lib/backStack";

type Tab = "notes" | "calendar" | "weather" | "location" | "devices" | "fuel" | "medication";

interface BottomNavProps {
  active: Tab;
  onChange: (tab: Tab) => void;
  permissions: AppPermissions;
}

// "Mais" menu options (everything except Notas, which has its own button).
// Cada item tem a chave de permissão correspondente em AppPermissions.
const moreTabs: { id: Tab; icon: typeof StickyNote; label: string; permKey: keyof AppPermissions }[] = [
  { id: "calendar", icon: Calendar, label: "Agenda", permKey: "calendar" },
  { id: "fuel", icon: Fuel, label: "Combustível", permKey: "fuel" },
  { id: "medication", icon: Pill, label: "Saúde", permKey: "medication" },
  { id: "weather", icon: CloudSun, label: "Tempo", permKey: "weather" },
  { id: "location", icon: MapPin, label: "Local", permKey: "location" },
  { id: "devices", icon: Shield, label: "Segurança", permKey: "devices" },
];

export function BottomNav({ active, onChange, permissions }: BottomNavProps) {
  const [showMore, setShowMore] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const visibleMoreTabs = moreTabs.filter((t) => permissions[t.permKey] !== false);

  const isNotesActive = active === "notes";
  const isMoreActive = visibleMoreTabs.some((t) => t.id === active);

  // Close the "more" menu when clicking outside of it
  useEffect(() => {
    if (!showMore) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMore(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showMore]);

  // O voltar do Android fecha primeiro o menu "Mais" (v6.09)
  useBackLayer(showMore, "menu-mais-abas", () => setShowMore(false));

  const handleSelect = (id: Tab) => {
    onChange(id);
    setShowMore(false);
  };

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-50"
      style={{
        background: "rgba(255,255,255,0.98)",
        borderTop: "1px solid #F0F0F0",
        boxShadow: "0 -4px 16px rgba(0,0,0,0.04)",
        paddingBottom: "calc(env(safe-area-inset-bottom) + 4px)",
      }}
    >
      {/* "Mais" overflow menu */}
      {showMore && (
        <div
          ref={menuRef}
          className="absolute bottom-full right-2 mb-2 rounded-2xl overflow-hidden"
          style={{
            background: "#FFFFFF",
            border: "1px solid #F0F0F0",
            boxShadow: "0 8px 24px -4px rgba(0,0,0,0.12)",
            minWidth: 160,
          }}
        >
          {visibleMoreTabs.map(({ id, icon: Icon, label }) => {
            const isActive = active === id;
            return (
              <button
                key={id}
                onClick={() => handleSelect(id)}
                className="flex items-center gap-3 w-full transition-colors"
                style={{
                  padding: "12px 16px",
                  background: isActive ? "rgba(26,26,46,0.05)" : "transparent",
                }}
              >
                <Icon
                  size={18}
                  strokeWidth={isActive ? 2.5 : 2}
                  style={{ color: isActive ? "#1A1A2E" : "#6B6B7D" }}
                />
                <span
                  className="font-bold"
                  style={{
                    fontSize: 14,
                    color: isActive ? "#1A1A2E" : "#444",
                  }}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div
        className="flex items-center justify-center gap-10"
        style={{
          paddingLeft: 4,
          paddingRight: 4,
          paddingTop: 5,
          paddingBottom: 3,
        }}
      >
        {/* Notas button */}
        <button
          onClick={() => onChange("notes")}
          className="flex items-center gap-1.5 rounded-full transition-all duration-200 shrink-0"
          style={{
            padding: "6px 14px",
            background: isNotesActive ? "rgba(26,26,46,0.06)" : "transparent",
          }}
        >
          <StickyNote
            size={16}
            strokeWidth={isNotesActive ? 2.5 : 2}
            style={{ color: isNotesActive ? "#1A1A2E" : "#6B6B7D" }}
          />
          <span
            className="font-extrabold tracking-wide"
            style={{
              fontSize: 10,
              color: isNotesActive ? "#1A1A2E" : "#6B6B7D",
              whiteSpace: "nowrap",
            }}
          >
            Notas
          </span>
        </button>

        {/* "Mais" button — só aparece se sobrar pelo menos uma aba liberada */}
        {visibleMoreTabs.length > 0 && (
          <button
            onClick={() => setShowMore((v) => !v)}
            className="flex items-center gap-1.5 rounded-full transition-all duration-200 shrink-0"
            style={{
              padding: "6px 14px",
              background: (isMoreActive || showMore) ? "rgba(26,26,46,0.06)" : "transparent",
            }}
          >
            <MoreHorizontal
              size={16}
              strokeWidth={(isMoreActive || showMore) ? 2.5 : 2}
              style={{ color: (isMoreActive || showMore) ? "#1A1A2E" : "#6B6B7D" }}
            />
            <span
              className="font-extrabold tracking-wide"
              style={{
                fontSize: 10,
                color: (isMoreActive || showMore) ? "#1A1A2E" : "#6B6B7D",
                whiteSpace: "nowrap",
              }}
            >
              Mais
            </span>
          </button>
        )}
      </div>
    </nav>
  );
}
