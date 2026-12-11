"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { apiFetch, clearAuthSession, getStoredToken, resolveWsBase } from "@/lib/api";
import type {
  CommandSnapshot,
  DroneTelemetry,
  FieldAlert,
  IffDetection,
  OperationZone,
  OperatorUser,
  Personnel,
} from "@/lib/types";

import type { Lang } from "@/lib/i18n";

type ThemeMode = "dark" | "light";
type TextScale = "normal" | "large";
type UiMode = "ringkas" | "taktis";

interface AppContextValue {
  user: OperatorUser | null;
  authChecked: boolean;
  lang: Lang;
  setLang: (next: Lang) => void;
  toggleLang: () => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  textScale: TextScale;
  toggleTextScale: () => void;
  uiMode: UiMode;
  toggleUiMode: () => void;
  reducedMotion: boolean;
  toggleReducedMotion: () => void;
  alertSoundEnabled: boolean;
  toggleAlertSound: () => void;
  wsConnected: boolean;
  snapshot: CommandSnapshot | null;
  loadingSnapshot: boolean;
  snapshotError: string | null;
  refreshSnapshot: () => Promise<void>;
  logout: () => void;
  setZones: React.Dispatch<React.SetStateAction<OperationZone[]>>;
}

function playTacticalAlertChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(660, now + 0.09);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  } catch {
    // ignore audio autoplay block
  }
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<OperatorUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [lang, setLangState] = useState<Lang>("id");
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [textScale, setTextScale] = useState<TextScale>("normal");
  const [uiMode, setUiMode] = useState<UiMode>("ringkas");
  const [reducedMotion, setReducedMotion] = useState(false);
  const [alertSoundEnabled, setAlertSoundEnabled] = useState(true);
  const alertSoundRef = useRef(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [snapshot, setSnapshot] = useState<CommandSnapshot | null>(null);
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const savedTheme = (localStorage.getItem("solu_theme") as ThemeMode) || "dark";
    const savedScale = (localStorage.getItem("solu_text_scale") as TextScale) || "normal";
    const savedUiMode = (localStorage.getItem("solu_ui_mode") as UiMode) || "ringkas";
    const savedMotion = localStorage.getItem("solu_reduced_motion") === "true";
    const savedLang = (localStorage.getItem("solu_lang") as Lang) || "id";

    setTheme(savedTheme);
    setTextScale(savedScale);
    setUiMode(savedUiMode);
    setReducedMotion(savedMotion);
    setLangState(savedLang === "en" ? "en" : "id");

    document.documentElement.setAttribute("data-theme", savedTheme);
    document.documentElement.setAttribute("data-text-scale", savedScale);
    document.documentElement.setAttribute("data-reduced-motion", String(savedMotion));
  }, []);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    localStorage.setItem("solu_lang", next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next: Lang = prev === "id" ? "en" : "id";
      localStorage.setItem("solu_lang", next);
      return next;
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      localStorage.setItem("solu_theme", next);
      document.documentElement.setAttribute("data-theme", next);
      return next;
    });
  }, []);

  const toggleTextScale = useCallback(() => {
    setTextScale((prev) => {
      const next: TextScale = prev === "normal" ? "large" : "normal";
      localStorage.setItem("solu_text_scale", next);
      document.documentElement.setAttribute("data-text-scale", next);
      return next;
    });
  }, []);

  const toggleUiMode = useCallback(() => {
    setUiMode((prev) => {
      const next: UiMode = prev === "ringkas" ? "taktis" : "ringkas";
      localStorage.setItem("solu_ui_mode", next);
      return next;
    });
  }, []);

  const toggleReducedMotion = useCallback(() => {
    setReducedMotion((prev) => {
      const next = !prev;
      localStorage.setItem("solu_reduced_motion", String(next));
      document.documentElement.setAttribute("data-reduced-motion", String(next));
      return next;
    });
  }, []);

  const toggleAlertSound = useCallback(() => {
    setAlertSoundEnabled((prev) => {
      const next = !prev;
      alertSoundRef.current = next;
      return next;
    });
  }, []);

  const refreshSnapshot = useCallback(async () => {
    const token = getStoredToken();
    if (!token) return;
    setLoadingSnapshot(true);
    setSnapshotError(null);
    try {
      const data = await apiFetch<CommandSnapshot>("/api/command/snapshot");
      setSnapshot(data);
    } catch (err) {
      setSnapshotError(err instanceof Error ? err.message : "Gagal memuat data posko.");
    } finally {
      setLoadingSnapshot(false);
    }
  }, []);

  useEffect(() => {
    const check = async () => {
      if (pathname.startsWith("/phone-cam")) {
        setAuthChecked(true);
        return;
      }
      const token = getStoredToken();
      if (!token) {
        setAuthChecked(true);
        if (pathname !== "/login") {
          router.replace("/login");
        }
        return;
      }
      try {
        const me = await apiFetch<OperatorUser>("/api/auth/me");
        setUser(me);
        setAuthChecked(true);
        if (pathname === "/login") {
          router.replace("/");
        } else {
          refreshSnapshot();
        }
      } catch {
        clearAuthSession();
        setUser(null);
        setAuthChecked(true);
        if (pathname !== "/login") {
          router.replace("/login");
        }
      }
    };
    check();
  }, [pathname, router, refreshSnapshot]);

  // Real-time WebSocket subscription
  useEffect(() => {
    if (!user || pathname === "/login" || pathname.startsWith("/phone-cam")) return;
    const token = getStoredToken();
    if (!token) return;

    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      const ws = new WebSocket(`${resolveWsBase()}?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!cancelled) setWsConnected(true);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          setSnapshot((prev) => {
            if (!prev) return prev;
            if (msg.type === "drone.telemetry") {
              const drone = msg.payload as DroneTelemetry;
              return {
                ...prev,
                drone,
                drone_mode: drone.drone_mode || prev.drone_mode,
                pipeline_latency_ms: drone.pipeline_latency_ms ?? prev.pipeline_latency_ms,
              };
            }
            if (msg.type === "agent.position") {
              const agents = msg.payload as Personnel[];
              const nextCrumbs = { ...prev.breadcrumbs };
              for (const ag of agents) {
                const arr = nextCrumbs[ag.id] ? [...nextCrumbs[ag.id]] : [];
                const last = arr[arr.length - 1];
                if (!last || last[0] !== ag.lon || last[1] !== ag.lat) {
                  arr.push([ag.lon, ag.lat]);
                  if (arr.length > 24) arr.shift();
                  nextCrumbs[ag.id] = arr;
                }
              }
              return { ...prev, agents, breadcrumbs: nextCrumbs };
            }
            if (msg.type === "iff.detection") {
              const det = msg.payload as IffDetection;
              const existingIdx = prev.detections.findIndex((d) => d.id === det.id);
              const nextDetections =
                existingIdx >= 0
                  ? prev.detections.map((d) => (d.id === det.id ? det : d))
                  : [det, ...prev.detections].slice(0, 35);
              return { ...prev, detections: nextDetections };
            }
            if (msg.type === "alert.created") {
              const alt = msg.payload as FieldAlert;
              if (alt.severity === "DANGER" && alertSoundRef.current) {
                playTacticalAlertChime();
              }
              return { ...prev, alerts: [alt, ...prev.alerts].slice(0, 30) };
            }
            if (msg.type === "area.status_changed") {
              const zone = msg.payload as OperationZone;
              const exists = prev.zones.some((z) => z.id === zone.id);
              return {
                ...prev,
                zones: exists
                  ? prev.zones.map((z) => (z.id === zone.id ? zone : z))
                  : [...prev.zones, zone],
              };
            }
            if (msg.type === "area.deleted") {
              const { id } = msg.payload as { id: string };
              return {
                ...prev,
                zones: prev.zones.filter((z) => z.id !== id),
              };
            }
            if (msg.type === "evidence.deleted") {
              const { event_id } = msg.payload as { event_id: string };
              return {
                ...prev,
                detections: prev.detections.filter((d) => d.frigate_event_id !== event_id),
                alerts: prev.alerts.filter((a) => a.event_id !== event_id),
              };
            }
            if (msg.type === "logs.reset") {
              return {
                ...prev,
                detections: [],
                alerts: [
                  {
                    id: `alt-reset-${Date.now()}`,
                    severity: "INFO",
                    title: "Log kamera & peringatan direset bersih",
                    detail: "Siap menerima rekaman baru Bodycam × Smart Tag × Drone A3.",
                    lat: null,
                    lon: null,
                    event_id: null,
                    created_at: new Date().toISOString(),
                  },
                ],
              };
            }
            if (msg.type === "system.config_updated") {
              const cfg = msg.payload;
              return {
                ...prev,
                drone_mode: cfg.drone_mode ?? prev.drone_mode,
                st_dwithin_m: cfg.st_dwithin_m ?? prev.st_dwithin_m,
                pipeline_latency_ms: cfg.pipeline_latency_ms ?? prev.pipeline_latency_ms,
                bodycams: cfg.bodycams ?? prev.bodycams,
                drone: cfg.drone ?? prev.drone,
              };
            }
            return prev;
          });
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (!cancelled) {
          setWsConnected(false);
          reconnectTimer.current = setTimeout(connect, 2500);
        }
      };
    };

    connect();
    return () => {
      cancelled = true;
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, [user, pathname]);

  const logout = useCallback(() => {
    clearAuthSession();
    setUser(null);
    setSnapshot(null);
    router.replace("/login");
  }, [router]);

  const setZones: React.Dispatch<React.SetStateAction<OperationZone[]>> = useCallback(
    (updater) => {
      setSnapshot((prev) => {
        if (!prev) return prev;
        const nextZones =
          typeof updater === "function" ? updater(prev.zones) : updater;
        return { ...prev, zones: nextZones };
      });
    },
    []
  );

  return (
    <AppContext.Provider
      value={{
        user,
        authChecked,
        lang,
        setLang,
        toggleLang,
        theme,
        toggleTheme,
        textScale,
        toggleTextScale,
        uiMode,
        toggleUiMode,
        reducedMotion,
        toggleReducedMotion,
        alertSoundEnabled,
        toggleAlertSound,
        wsConnected,
        snapshot,
        loadingSnapshot,
        snapshotError,
        refreshSnapshot,
        logout,
        setZones,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
