"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Film,
  Globe,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Search,
  Server,
  ShieldCheck,
  Users,
  Video,
  WifiOff,
  X,
} from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { t } from "@/lib/i18n";

export function AppShell({
  children,
  compactSidebarDefault = false,
}: {
  children: React.ReactNode;
  compactSidebarDefault?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, lang, setLang, wsConnected, snapshot, logout } = useApp();
  const [expanded, setExpanded] = useState(!compactSidebarDefault);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [clock, setClock] = useState("--:--:--");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const navItems = [
    { href: "/", label: t(lang, "navCommand"), desc: t(lang, "navCommandDesc"), icon: LayoutDashboard },
    { href: "/aerial-recon", label: t(lang, "navDroneMaps"), desc: t(lang, "navDroneMapsDesc"), icon: Crosshair },
    { href: "/evidence", label: t(lang, "navEvidence"), desc: t(lang, "navEvidenceDesc"), icon: Film },
    { href: "/personnel", label: t(lang, "navPersonnel"), desc: t(lang, "navPersonnelDesc"), icon: Users },
    { href: "/system", label: t(lang, "navSystem"), desc: t(lang, "navSystemDesc"), icon: Server },
  ];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      const dateStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
      const timeStr = now.toLocaleTimeString("en-GB", {
        timeZone: "Asia/Jakarta",
        hour12: false,
      });
      setClock(`${dateStr} ${timeStr} WIB`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const onlineCams = snapshot?.bodycams?.filter((b) => b.online).length ?? 3;
  const totalCams = snapshot?.bodycams?.length ?? 3;

  const renderNavList = (showLabels: boolean, onNavigate?: () => void) => (
    <div className="space-y-1">
      {showLabels && (
        <div
          className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider"
          style={{ color: "rgba(147, 169, 180, 0.72)" }}
        >
          {t(lang, "navMenuHeading")}
        </div>
      )}
      {navItems.map((item) => {
        const Icon = item.icon;
        const active =
          item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            title={item.label}
            aria-current={active ? "page" : undefined}
            className={`group relative flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${
              active
                ? "font-semibold"
                : "font-medium hover:bg-white/[0.06]"
            }`}
            style={{
              backgroundColor: active ? "rgba(184, 242, 29, 0.14)" : "transparent",
              color: active ? "#B8F21D" : "#B6C6CE",
              border: active ? "1px solid rgba(184, 242, 29, 0.35)" : "1px solid transparent",
            }}
          >
            {active && (
              <span
                className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full"
                style={{ backgroundColor: "#B8F21D" }}
              />
            )}
            <Icon size={18} strokeWidth={1.85} className="shrink-0" />
            {showLabels && (
              <span className="truncate whitespace-nowrap">{item.label}</span>
            )}
          </Link>
        );
      })}
    </div>
  );

  return (
    <div
      className="min-h-screen flex overflow-x-hidden"
      style={{
        backgroundColor: "var(--color-bg-canvas)",
        color: "var(--color-text-primary)",
      }}
    >
      {/* Desktop Sidebar (standard readable menu list) */}
      <aside
        className="hidden md:flex shrink-0 flex-col justify-between border-r transition-all duration-200 z-30"
        style={{
          width: expanded ? "232px" : "68px",
          backgroundColor: "var(--color-bg-sidebar)",
          borderColor: "var(--color-border-subtle)",
        }}
      >
        <div>
          <div
            className="h-14 flex items-center justify-between px-3 border-b"
            style={{ borderColor: "rgba(255,255,255,0.08)" }}
          >
            <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 font-display font-bold text-sm"
                style={{
                  backgroundColor: "var(--color-brand-primary)",
                  color: "var(--color-text-on-brand)",
                }}
              >
                SL
              </div>
              {expanded && (
                <div className="leading-tight min-w-0">
                  <div className="font-display font-bold text-sm tracking-wider text-white truncate">
                    SOLU
                  </div>
                  <div className="text-[10px] tracking-widest uppercase text-[#93A9B4] truncate">
                    {t(lang, "brandSub")}
                  </div>
                </div>
              )}
            </Link>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? "Perkecil Sidebar" : "Perbesar Sidebar"}
              title={expanded ? "Perkecil Menu" : "Tampilkan Teks Menu"}
              className="p-1.5 rounded-md text-[#93A9B4] hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
            >
              {expanded ? (
                <ChevronLeft size={16} strokeWidth={1.75} />
              ) : (
                <ChevronRight size={16} strokeWidth={1.75} />
              )}
            </button>
          </div>

          <nav className="p-2.5 mt-1" aria-label="Navigasi Utama">
            {renderNavList(expanded)}
          </nav>
        </div>

        {/* Operator Footer */}
        <div
          className="p-2.5 border-t space-y-2"
          style={{ borderColor: "rgba(255,255,255,0.08)" }}
        >
          <div
            className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg"
            style={{ backgroundColor: "rgba(255,255,255,0.04)" }}
          >
            <div className="w-7 h-7 rounded-md bg-[#132B36] flex items-center justify-center shrink-0 text-[#B8F21D]">
              <ShieldCheck size={16} strokeWidth={1.75} />
            </div>
            {expanded && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white truncate">
                  {user?.callsign || "CMD-ALPHA-01"}
                </div>
                <div className="text-[10px] text-[#93A9B4] truncate">
                  {t(lang, "operatorRole")}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={logout}
            title={t(lang, "signOut")}
            className="w-full flex items-center justify-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#F28B7E] hover:bg-white/[0.06] cursor-pointer transition-colors"
          >
            <LogOut size={16} strokeWidth={1.75} />
            {expanded && <span>{t(lang, "signOut")}</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden bg-black/70 backdrop-blur-sm flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-64 h-full flex flex-col justify-between p-3 border-r"
            style={{
              backgroundColor: "var(--color-bg-sidebar)",
              borderColor: "var(--color-border-default)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: "rgba(255,255,255,0.08)" }}>
                <div className="font-display font-bold text-base text-white">SOLU</div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1.5 rounded-lg text-[#93A9B4] hover:text-white cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
              <nav aria-label="Menu Mobile">
                {renderNavList(true, () => setMobileMenuOpen(false))}
              </nav>
            </div>
            <button
              type="button"
              onClick={logout}
              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-xs font-medium text-[#F28B7E] bg-white/5 cursor-pointer"
            >
              <LogOut size={16} />
              <span>{t(lang, "signOut")}</span>
            </button>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header
          className="h-14 shrink-0 px-3 md:px-4 flex items-center justify-between gap-2.5 border-b relative z-20 min-w-0"
          style={{
            backgroundColor: "var(--color-bg-surface)",
            borderColor: "var(--color-border-subtle)",
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka Menu"
              className="md:hidden p-1.5 rounded-lg border cursor-pointer"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <Menu size={18} />
            </button>
            <h1 className="font-display font-bold text-sm md:text-base tracking-tight whitespace-nowrap">
              {t(lang, "brandTitle")}
            </h1>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title={t(lang, "searchHint")}
              className="hidden sm:inline-flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer whitespace-nowrap shrink-0 min-w-[140px] lg:min-w-[180px]"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-default)",
                color: "var(--color-text-secondary)",
              }}
            >
              <span className="inline-flex items-center gap-1.5">
                <Search size={13} strokeWidth={1.75} className="shrink-0" />
                <span>{t(lang, "searchPlaceholder")}</span>
              </span>
              <kbd
                className="px-1.5 py-0.5 rounded text-[10px] font-mono-tabular border shrink-0"
                style={{
                  backgroundColor: "var(--color-bg-surface-subtle)",
                  borderColor: "var(--color-border-subtle)",
                }}
              >
                Ctrl+K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <div
              className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-medium font-mono-tabular whitespace-nowrap shrink-0"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-subtle)",
                color: "var(--color-text-primary)",
              }}
            >
              <span className="w-2 h-2 rounded-full bg-[#38BDF8] shrink-0" />
              <Video size={13} strokeWidth={1.75} className="text-[#93A9B4] shrink-0" />
              <span>
                {onlineCams}/{totalCams} {t(lang, "camerasActive")}
              </span>
            </div>

            <div
              className="hidden md:block px-2.5 py-1.5 rounded-lg text-xs font-mono-tabular border whitespace-nowrap shrink-0"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-subtle)",
                color: "var(--color-text-primary)",
              }}
            >
              <span className="hidden xl:inline">{clock}</span>
              <span className="xl:hidden">{clock.slice(11) || clock}</span>
            </div>

            <div
              className="inline-flex items-center p-0.5 rounded-lg border text-[11px] font-semibold shrink-0"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-default)",
              }}
              role="group"
              aria-label="Language"
            >
              <Globe size={12} className="mx-1.5 text-[#93A9B4] shrink-0 hidden sm:inline" />
              <button
                type="button"
                onClick={() => setLang("id")}
                className="px-2 py-1 rounded-md cursor-pointer transition-colors"
                style={{
                  backgroundColor: lang === "id" ? "var(--color-brand-primary)" : "transparent",
                  color: lang === "id" ? "var(--color-text-on-brand)" : "var(--color-text-secondary)",
                }}
              >
                ID
              </button>
              <button
                type="button"
                onClick={() => setLang("en")}
                className="px-2 py-1 rounded-md cursor-pointer transition-colors"
                style={{
                  backgroundColor: lang === "en" ? "var(--color-brand-primary)" : "transparent",
                  color: lang === "en" ? "var(--color-text-on-brand)" : "var(--color-text-secondary)",
                }}
              >
                EN
              </button>
            </div>
          </div>
        </header>

        {/* Quick Global Search Modal (Ctrl+K) */}
        {searchOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start justify-center pt-20 p-4"
            onClick={() => setSearchOpen(false)}
          >
            <div
              className="w-full max-w-lg rounded-2xl border overflow-hidden"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
                boxShadow: "var(--elevation-lg)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="flex items-center gap-2.5 px-4 py-3 border-b"
                style={{ borderColor: "var(--color-border-subtle)" }}
              >
                <Search size={18} className="text-[#38BDF8]" />
                <input
                  autoFocus
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t(lang, "searchModalPlaceholder")}
                  className="flex-1 bg-transparent text-sm outline-none"
                />
                <button
                  type="button"
                  onClick={() => setSearchOpen(false)}
                  className="px-2 py-1 rounded border text-xs cursor-pointer"
                  style={{ borderColor: "var(--color-border-default)" }}
                >
                  Esc
                </button>
              </div>

              <div className="max-h-80 overflow-y-auto p-3 space-y-3">
                <div>
                  <div
                    className="text-xs font-semibold uppercase tracking-wider px-2 mb-1"
                    style={{ color: "var(--color-text-secondary)" }}
                  >
                    {lang === "en" ? "Navigation" : "Menu Utama"}
                  </div>
                  <div className="space-y-1">
                    {navItems
                      .filter((n) =>
                        (n.label + " " + n.desc)
                          .toLowerCase()
                          .includes(searchQuery.toLowerCase())
                      )
                      .map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.href}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              setSearchQuery("");
                              router.push(item.href);
                            }}
                            className="w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center gap-3 text-left hover:bg-white/5 cursor-pointer"
                          >
                            <Icon size={18} className="text-[#B8F21D] shrink-0" />
                            <div>
                              <div className="text-sm font-semibold">{item.label}</div>
                              <div
                                className="text-xs"
                                style={{ color: "var(--color-text-secondary)" }}
                              >
                                {item.desc}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                  </div>
                </div>

                {snapshot?.agents?.some((a) =>
                  (a.full_name + " " + a.code + " " + a.team_unit)
                    .toLowerCase()
                    .includes(searchQuery.toLowerCase())
                ) && (
                  <div>
                    <div
                      className="text-xs font-semibold uppercase tracking-wider px-2 mb-1"
                      style={{ color: "var(--color-text-secondary)" }}
                    >
                      {t(lang, "fieldTeam")}
                    </div>
                    <div className="space-y-1">
                      {snapshot.agents
                        .filter((a) =>
                          (a.full_name + " " + a.code + " " + a.team_unit)
                            .toLowerCase()
                            .includes(searchQuery.toLowerCase())
                        )
                        .map((ag) => (
                          <button
                            key={ag.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              setSearchQuery("");
                              router.push("/personnel");
                            }}
                            className="w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left hover:bg-white/5 cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5">
                              <Users size={16} className="text-[#34D399]" />
                              <span className="text-sm font-semibold">{ag.full_name}</span>
                              <span
                                className="text-xs"
                                style={{ color: "var(--color-text-secondary)" }}
                              >
                                ({ag.code} • {ag.team_unit})
                              </span>
                            </div>
                            <span className="text-xs text-[#34D399]">→</span>
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {snapshot?.zones?.some((z) =>
                  (z.name + " " + z.sector_code)
                    .toLowerCase()
                    .includes(searchQuery.toLowerCase())
                ) && (
                  <div>
                    <div
                      className="text-xs font-semibold uppercase tracking-wider px-2 mb-1"
                      style={{ color: "var(--color-text-secondary)" }}
                    >
                      {lang === "en" ? "Radius Sectors" : "Sektor Radius"}
                    </div>
                    <div className="space-y-1">
                      {snapshot.zones
                        .filter((z) =>
                          (z.name + " " + z.sector_code)
                            .toLowerCase()
                            .includes(searchQuery.toLowerCase())
                        )
                        .map((z) => (
                          <button
                            key={z.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              setSearchQuery("");
                              router.push("/aerial-recon");
                            }}
                            className="w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left hover:bg-white/5 cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <MapPin size={16} className="text-[#38BDF8] shrink-0" />
                              <div className="truncate">
                                <span className="text-sm font-semibold">{z.sector_code}</span>
                                <span
                                  className="text-xs ml-2"
                                  style={{ color: "var(--color-text-secondary)" }}
                                >
                                  {z.name}
                                </span>
                              </div>
                            </div>
                            <span className="text-xs text-[#38BDF8] shrink-0">→</span>
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* WebSocket Disconnected Banner */}
        {!wsConnected && user && (
          <div
            className="px-4 py-1.5 text-xs flex items-center justify-between border-b"
            style={{
              backgroundColor: "var(--color-status-warning-bg)",
              color: "var(--color-status-warning-text)",
              borderColor: "var(--color-border-default)",
            }}
          >
            <span className="flex items-center gap-2 font-medium">
              <WifiOff size={14} strokeWidth={1.75} />
              {t(lang, "wsReconnect")}
            </span>
            <span className="font-mono-tabular text-[11px]">RECONNECTING</span>
          </div>
        )}

        <main className="flex-1 min-h-0">{children}</main>
      </div>
    </div>
  );
}
