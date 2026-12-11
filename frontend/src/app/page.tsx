"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Battery,
  CheckCircle2,
  Cpu,
  Film,
  MapPin,
  Navigation,
  Radio,
  ShieldAlert,
  Signal,
  Users,
  Video,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { TacticalMap } from "@/components/TacticalMap";
import { TacticalVideoFeed } from "@/components/TacticalVideoFeed";
import { LiveAiDronePlayer } from "@/components/LiveAiDronePlayer";
import { apiFetch, mediaUrl } from "@/lib/api";
import { t, type Lang } from "@/lib/i18n";
import type { IffDetection, Personnel } from "@/lib/types";

interface ToastState {
  msg: string;
}

function getSignalLabel(snrDb: number, lang: Lang) {
  if (snrDb >= 8.5) return lang === "en" ? "Strong Signal" : "Sinyal Sangat Baik";
  if (snrDb >= 6.5) return lang === "en" ? "Good Signal" : "Sinyal Baik";
  return lang === "en" ? "Weak Signal" : "Sinyal Lemah";
}

export default function CommandCenterPage() {
  const { snapshot, loadingSnapshot, snapshotError, refreshSnapshot, lang } = useApp();

  const [focusCoord, setFocusCoord] = useState<{ lat: number; lon: number; seq: number } | null>(
    null
  );
  const [selectedDet, setSelectedDet] = useState<IffDetection | null>(null);
  const [teamDrawerOpen, setTeamDrawerOpen] = useState(false);
  const [drawerSelectedAgent, setDrawerSelectedAgent] = useState<Personnel | null>(null);
  const [expandedCam, setExpandedCam] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [previewEventId, setPreviewEventId] = useState<string | null>(null);
  const [matchingBusy, setMatchingBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setExpandedCam(null);
        setPreviewEventId(null);
        setSelectedDet(null);
        setTeamDrawerOpen(false);
        setDrawerSelectedAgent(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showToast = (msg: string) => {
    setToast({ msg });
    setTimeout(() => setToast(null), 3500);
  };

  const agents = snapshot?.agents ?? [];
  const bodycams = snapshot?.bodycams ?? [];
  const drone = snapshot?.drone;
  const alerts = snapshot?.alerts ?? [];
  const detections = snapshot?.detections ?? [];

  const closeTeamDrawer = () => {
    setTeamDrawerOpen(false);
    setDrawerSelectedAgent(null);
  };

  // Clicking an agent focuses Map + shows 1 single video; clicking selected agent again unselects -> returns to 2x2 grid
  const handleFocusAgentAndCamera = (ag: Personnel, openExpanded = false) => {
    if (!openExpanded && drawerSelectedAgent?.id === ag.id) {
      setDrawerSelectedAgent(null);
      showToast(
        lang === "en"
          ? "Returned to 4-camera grid."
          : "Kembali ke tampilan 4 kamera."
      );
      return;
    }
    setFocusCoord({ lat: ag.lat, lon: ag.lon, seq: Date.now() });
    setDrawerSelectedAgent(ag);
    if (openExpanded && ag.bodycam_stream_id) {
      setExpandedCam(ag.bodycam_stream_id);
    }
    showToast(
      lang === "en"
        ? `Focused map & camera on ${ag.full_name} (${ag.code})`
        : `Peta & kamera diarahkan ke ${ag.full_name} (${ag.code})`
    );
  };

  const handleCaptureSnapshot = async (cameraId: string, snapshotDataUrl?: string) => {
    try {
      const res = await apiFetch<{ event_id: string }>("/api/evidence/snapshot", {
        method: "POST",
        body: JSON.stringify({
          camera_id: cameraId,
          note: `Snapshot dari ${cameraId.toUpperCase()}`,
          snapshot_data_url: snapshotDataUrl,
        }),
      });
      await refreshSnapshot();
      showToast(
        lang === "en"
          ? `Snapshot ${res.event_id} saved to Recording Logs.`
          : `Foto ${res.event_id} tersimpan ke Log Rekaman.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Gagal menyimpan foto.");
    }
  };

  const handleCrossMatchCapture = async () => {
    setMatchingBusy(true);
    try {
      const camChoices = ["agent-01", "agent-02", "agent-03"] as const;
      const bodycamId = camChoices[Math.floor(Date.now() / 1000) % camChoices.length];
      const res = await apiFetch<{ event_id: string }>("/api/cross-match", {
        method: "POST",
        body: JSON.stringify({
          bodycam_id: bodycamId,
          person_label: "Pejalan Kaki Terdeteksi",
          confidence: 0.91,
        }),
      });
      await refreshSnapshot();
      showToast(
        lang === "en"
          ? `Cross-match recorded (${res.event_id}) via ${bodycamId.toUpperCase()} + Smart Tag + Drone A3.`
          : `Pencocokan terekam (${res.event_id}) dari ${bodycamId.toUpperCase()} + Smart Tag + Drone A3.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Gagal mencocokkan.");
    } finally {
      setMatchingBusy(false);
    }
  };

  const handleConfirmSemiAuto = async (
    det: IffDetection,
    iffClass: "ANGGOTA" | "NON_ANGGOTA" | "FALSE_POSITIVE"
  ) => {
    try {
      await apiFetch(`/api/iff/detections/${det.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ iff_class: iffClass }),
      });
      setSelectedDet(null);
      await refreshSnapshot();
      showToast(lang === "en" ? "Detection status updated." : "Status deteksi diperbarui.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Gagal memperbarui status.");
    }
  };

  const handleToggleDroneMode = async () => {
    if (!snapshot) return;
    const nextMode =
      snapshot.drone_mode === "MSDK_V5_AUTO" ? "SEMI_AUTO" : "MSDK_V5_AUTO";
    try {
      await apiFetch("/api/system/config", {
        method: "PATCH",
        body: JSON.stringify({ drone_mode: nextMode }),
      });
      await refreshSnapshot();
      showToast(
        nextMode === "SEMI_AUTO"
          ? lang === "en"
            ? "Drone switched to Manual Verify mode."
            : "Mode pencocokan diubah ke Verifikasi Manual."
          : lang === "en"
          ? "Drone switched to Auto Cross-Match."
          : "Mode pencocokan diubah ke Otomatis."
      );
    } catch {
      showToast("Gagal mengubah mode drone.");
    }
  };

  return (
    <AppShell>
      <div className="flex w-full min-h-[calc(100vh-56px)] relative overflow-x-hidden">
        {/* Main Left Dashboard Content (pushes/shrinks smoothly when right Field Team drawer opens) */}
        <div className="flex-1 min-w-0 p-3 md:p-4 flex flex-col gap-3.5 transition-all duration-200">
          {snapshotError && (
            <div
              className="px-3 py-2 rounded-lg border text-xs flex items-center justify-between"
              style={{
                backgroundColor: "var(--color-status-danger-bg)",
                borderColor: "var(--color-danger-solid)",
                color: "var(--color-status-danger-text)",
              }}
            >
              <span>{snapshotError}</span>
              <button
                type="button"
                onClick={refreshSnapshot}
                className="underline font-semibold cursor-pointer"
              >
                {lang === "en" ? "Reload" : "Muat Ulang"}
              </button>
            </div>
          )}

          {/* Top Row: LIVE MAP (5 cols) + ALL 4 CAMERAS 2x2 GRID (7 cols) + Right Field Team Drawer Toggle */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
            {/* Left: LIVE MAP */}
            <section
              className="lg:col-span-5 flex flex-col rounded-xl border p-3 min-h-[380px] lg:min-h-[470px]"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <div className="flex items-center justify-between mb-2.5 gap-2">
                <h2 className="font-display font-semibold text-sm tracking-tight flex items-center gap-2 min-w-0 truncate">
                  <MapPin size={16} strokeWidth={1.75} className="text-[#38BDF8] shrink-0" />
                  <span className="truncate">{t(lang, "liveMapTitle")}</span>
                </h2>
                <div className="flex items-center gap-2.5 text-xs font-mono-tabular whitespace-nowrap shrink-0">
                  <span style={{ color: "var(--color-text-secondary)" }}>
                    {t(lang, "safeRadius")}: {snapshot?.st_dwithin_m ?? 25} m
                  </span>
                  <Link
                    href="/aerial-recon"
                    className="font-sans text-[11px] font-semibold hover:underline"
                    style={{ color: "var(--color-text-brand)" }}
                  >
                    {lang === "en" ? "Manage Radii →" : "Atur Sektor →"}
                  </Link>
                </div>
              </div>

              <div className="flex-1 min-h-0 relative">
                {loadingSnapshot && !snapshot ? (
                  <div
                    className="w-full h-full rounded-lg animate-pulse"
                    style={{ backgroundColor: "var(--color-bg-surface-subtle)" }}
                  />
                ) : (
                  <TacticalMap
                    drone={drone}
                    agents={agents}
                    breadcrumbs={snapshot?.breadcrumbs}
                    targets={[]}
                    detections={detections}
                    zones={snapshot?.zones}
                    stDwithinM={snapshot?.st_dwithin_m ?? 25}
                    focusCoord={focusCoord}
                    compact
                    onSelectAgent={(ag) => {
                      handleFocusAgentAndCamera(ag);
                      setTeamDrawerOpen(true);
                    }}
                    onOpenAgentStream={(streamId) => setExpandedCam(streamId)}
                    onSelectDetection={(det) => {
                      setSelectedDet(det);
                      setFocusCoord({ lat: det.lat, lon: det.lon, seq: Date.now() });
                    }}
                  />
                )}

                {selectedDet && (
                  <div
                    className="absolute bottom-10 inset-x-2.5 z-20 p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs"
                    style={{
                      backgroundColor: "rgba(13, 36, 46, 0.96)",
                      borderColor: "#FBBF24",
                      boxShadow: "var(--elevation-md)",
                    }}
                  >
                    <div>
                      <div className="font-semibold text-[#FBBF24] font-mono-tabular">
                        {selectedDet.frigate_event_id} • {selectedDet.iff_class} (
                        {Math.round(selectedDet.confidence * 100)}%)
                      </div>
                      <div className="text-[11px] text-[#93A9B4]">
                        {lang === "en" ? "Nearest agent:" : "Jarak ke anggota:"}{" "}
                        {selectedDet.distance_to_nearest_agent_m} m
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleConfirmSemiAuto(selectedDet, "ANGGOTA")}
                        className="px-2.5 py-1 rounded bg-[#064E3B] text-[#34D399] font-semibold cursor-pointer"
                      >
                        ✓ {lang === "en" ? "Member" : "Anggota"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleConfirmSemiAuto(selectedDet, "NON_ANGGOTA")}
                        className="px-2.5 py-1 rounded bg-[#4A1510] text-[#F28B7E] font-semibold cursor-pointer"
                      >
                        ! {lang === "en" ? "Non-Member" : "Non-Anggota"}
                      </button>
                      <button
                        type="button"
                        aria-label="Close"
                        onClick={() => setSelectedDet(null)}
                        className="p-1 text-[#93A9B4] hover:text-white cursor-pointer"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Right: 4 CLEAN CAMERA POVs OF THE SAME CORRIDOR + Push-Drawer Toggle Button */}
            <section
              className="lg:col-span-7 flex flex-col rounded-xl border p-3"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <div className="flex items-center justify-between mb-2.5 gap-2">
                <h2 className="font-display font-semibold text-sm tracking-tight flex items-center gap-1.5 whitespace-nowrap min-w-0 truncate">
                  <Video size={16} strokeWidth={1.75} className="text-[#B8F21D] shrink-0" />
                  <span className="truncate">
                    {drawerSelectedAgent
                      ? `${drawerSelectedAgent.code} • ${drawerSelectedAgent.full_name}`
                      : t(lang, "feedsTitle")}
                  </span>
                </h2>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (teamDrawerOpen) {
                        closeTeamDrawer();
                      } else {
                        setTeamDrawerOpen(true);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
                    style={{
                      backgroundColor: teamDrawerOpen ? "rgba(52, 211, 153, 0.14)" : "var(--color-bg-canvas)",
                      borderColor: teamDrawerOpen ? "#34D399" : "var(--color-border-default)",
                      color: "#34D399",
                    }}
                  >
                    <Users size={13} strokeWidth={2} />
                    <span>
                      {t(lang, "fieldTeam")} ({agents.length})
                    </span>
                  </button>
                </div>
              </div>

              {drawerSelectedAgent ? (
                <div className="flex-1 min-h-0 flex flex-col justify-center">
                  {(() => {
                    const camId = drawerSelectedAgent.bodycam_stream_id || "agent-01";
                    const cam = bodycams.find((b) => b.stream_id === camId);
                    return (
                      <TacticalVideoFeed
                        key={camId}
                        cameraId={camId}
                        title={camId.toUpperCase()}
                        subtitle="RECODA 4G"
                        agentName={drawerSelectedAgent.full_name}
                        resolution={cam?.resolution ?? "720p"}
                        bitrateKbps={cam?.bitrate_kbps ?? 1850}
                        latencyMs={cam?.latency_ms ?? 420}
                        online={cam?.online ?? true}
                        lat={drawerSelectedAgent.lat}
                        lon={drawerSelectedAgent.lon}
                        onCaptureSnapshot={handleCaptureSnapshot}
                        onClipSaved={(eventId) => {
                          refreshSnapshot();
                          showToast(`Klip ${eventId} tersimpan ke Log Rekaman.`);
                        }}
                        onExpand={() => setExpandedCam(camId)}
                      />
                    );
                  })()}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {drone && (
                    <LiveAiDronePlayer
                      compact
                      onDetectionLogged={() => refreshSnapshot()}
                      onExpand={() => setExpandedCam("drone-a3")}
                    />
                  )}

                  {(bodycams.length
                    ? bodycams
                    : [
                        { stream_id: "agent-01", label: "AGENT-01", online: true, resolution: "720p", bitrate_kbps: 1850, latency_ms: 420 },
                        { stream_id: "agent-02", label: "AGENT-02", online: true, resolution: "720p", bitrate_kbps: 1720, latency_ms: 485 },
                        { stream_id: "agent-03", label: "AGENT-03", online: true, resolution: "720p", bitrate_kbps: 1640, latency_ms: 510 },
                      ]
                  )
                    .slice(0, 3)
                    .map((cam, idx) => {
                      const ag =
                        agents.find((a) => a.bodycam_stream_id === cam.stream_id) ?? agents[idx];
                      return (
                        <div key={cam.stream_id} className="rounded-xl">
                          <TacticalVideoFeed
                            cameraId={cam.stream_id}
                            title={cam.stream_id.toUpperCase()}
                            subtitle="RECODA 4G"
                            agentName={ag?.full_name || ag?.code}
                            resolution={cam.resolution}
                            bitrateKbps={cam.bitrate_kbps}
                            latencyMs={cam.latency_ms}
                            online={cam.online}
                            lat={ag?.lat}
                            lon={ag?.lon}
                            compact
                            onCaptureSnapshot={handleCaptureSnapshot}
                            onClipSaved={(eventId) => {
                              refreshSnapshot();
                              showToast(`Klip ${eventId} tersimpan ke Log Rekaman.`);
                            }}
                            onExpand={() => setExpandedCam(cam.stream_id)}
                          />
                        </div>
                      );
                    })}
                </div>
              )}
            </section>
          </div>

          {/* Clean Bottom Row: 3 balanced 4-col cards */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
            {/* Card 1: STATUS TIM (4 cols) */}
            <section
              className="lg:col-span-4 rounded-xl border p-3.5 flex flex-col"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--color-text-secondary)" }}>
                  {t(lang, "teamStatus")}
                </h3>
                <button
                  type="button"
                  onClick={() => (teamDrawerOpen ? closeTeamDrawer() : setTeamDrawerOpen(true))}
                  className="text-[11px] font-semibold text-[#34D399] hover:underline cursor-pointer"
                >
                  {teamDrawerOpen
                    ? lang === "en"
                      ? "Hide Drawer"
                      : "Tutup Drawer"
                    : lang === "en"
                    ? "Open Drawer →"
                    : "Buka Drawer →"}
                </button>
              </div>

              <div className="space-y-2 flex-1">
                {agents.map((ag) => (
                  <div
                    key={ag.id}
                    onClick={() => handleFocusAgentAndCamera(ag)}
                    className="px-3 py-2 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-pointer hover:border-[#38BDF8]/60 transition-colors"
                    style={{
                      backgroundColor: "var(--color-bg-canvas)",
                      borderColor:
                        drawerSelectedAgent?.id === ag.id ? "#34D399" : "var(--color-border-subtle)",
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">
                        {ag.full_name}{" "}
                        <span className="text-[11px] font-mono-tabular" style={{ color: "var(--color-text-secondary)" }}>
                          ({ag.code})
                        </span>
                      </div>
                      <div className="text-[11px] mt-0.5 flex items-center gap-1.5" style={{ color: "var(--color-status-success-text)" }}>
                        <span className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
                        <span>{ag.movement_state === "MOVING" ? t(lang, "moving") : t(lang, "standbyActive")}</span>
                        <span className="text-[#93A9B4]">• {ag.smart_tag_id || "-"}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => handleFocusAgentAndCamera(ag)}
                        title={t(lang, "focusMapBtn")}
                        className="p-1.5 rounded-md border hover:border-[#38BDF8] cursor-pointer"
                        style={{
                          backgroundColor: "var(--color-bg-surface-elevated)",
                          borderColor: "var(--color-border-default)",
                        }}
                      >
                        <Navigation size={13} />
                      </button>
                      {ag.bodycam_stream_id && (
                        <button
                          type="button"
                          onClick={() => handleFocusAgentAndCamera(ag, true)}
                          title={t(lang, "watchBodycamBtn")}
                          className="p-1.5 rounded-md border hover:border-[#B8F21D] cursor-pointer"
                          style={{
                            backgroundColor: "var(--color-bg-surface-elevated)",
                            borderColor: "var(--color-border-default)",
                          }}
                        >
                          <Video size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Card 2: DRONE A3 & BODYCAM-TAG-DRONE MATCHING (4 cols) */}
            <section
              className="lg:col-span-4 rounded-xl border p-3.5 flex flex-col justify-between gap-3"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider truncate" style={{ color: "var(--color-text-secondary)" }}>
                  {t(lang, "droneTelemetry")}
                </h3>
                <button
                  type="button"
                  onClick={handleToggleDroneMode}
                  className="px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer shrink-0 border"
                  style={{
                    backgroundColor:
                      snapshot?.drone_mode === "SEMI_AUTO"
                        ? "var(--color-status-warning-bg)"
                        : "var(--color-status-info-bg)",
                    borderColor: "transparent",
                    color:
                      snapshot?.drone_mode === "SEMI_AUTO"
                        ? "var(--color-status-warning-text)"
                        : "var(--color-status-info-text)",
                  }}
                >
                  {snapshot?.drone_mode === "SEMI_AUTO" ? t(lang, "manualVerify") : t(lang, "autoDetect")}
                </button>
              </div>

              {drone && (
                <div className="grid grid-cols-2 gap-2 text-xs font-mono-tabular">
                  <div className="px-3 py-2 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                    <div className="text-[10px]" style={{ color: "var(--color-text-secondary)" }}>{t(lang, "altitude")}</div>
                    <div className="font-bold text-sm mt-0.5">{drone.altitude_m} m</div>
                  </div>
                  <div className="px-3 py-2 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                    <div className="text-[10px] flex items-center gap-1" style={{ color: "var(--color-text-secondary)" }}>
                      <Battery size={11} /> {t(lang, "battery")}
                    </div>
                    <div className="font-bold text-sm mt-0.5 text-[#34D399]">{drone.battery_pct}%</div>
                  </div>
                  <div className="px-3 py-2 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                    <div className="text-[10px] flex items-center gap-1" style={{ color: "var(--color-text-secondary)" }}>
                      <Signal size={11} /> {t(lang, "signal")}
                    </div>
                    <div className="font-bold text-xs mt-0.5 text-[#38BDF8] truncate">{drone.signal || "4G / Wi-Fi"}</div>
                  </div>
                  <div className="px-3 py-2 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                    <div className="text-[10px]" style={{ color: "var(--color-text-secondary)" }}>{t(lang, "coverage")}</div>
                    <div className="font-bold text-sm mt-0.5">{drone.coverage_radius_m} m</div>
                  </div>
                </div>
              )}

              <div
                className="px-3 py-2.5 rounded-lg border flex items-center justify-between gap-2 text-xs"
                style={{
                  backgroundColor: "var(--color-bg-canvas)",
                  borderColor: "var(--color-border-subtle)",
                }}
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold flex items-center gap-1.5 text-[#38BDF8]">
                    <Cpu size={13} />
                    <span>Bodycam + Smart Tag → Drone A3</span>
                  </div>
                  <div className="text-[10px] truncate mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
                    {t(lang, "matchFlowHint")}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={matchingBusy}
                  onClick={handleCrossMatchCapture}
                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--color-brand-primary)",
                    color: "var(--color-text-on-brand)",
                  }}
                >
                  {matchingBusy ? "..." : t(lang, "matchFlowBtn")}
                </button>
              </div>
            </section>

            {/* Card 3: LOG REKAMAN & PERINGATAN (4 cols) */}
            <section
              className="lg:col-span-4 rounded-xl border p-3.5 flex flex-col"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--color-text-secondary)" }}>
                  {t(lang, "fieldAlerts")}
                </h3>
                <Link
                  href="/evidence"
                  className="text-xs font-semibold hover:underline"
                  style={{ color: "var(--color-text-brand)" }}
                >
                  {t(lang, "allLogs")}
                </Link>
              </div>

              <div className="space-y-2 max-h-[210px] overflow-y-auto pr-1">
                {alerts.slice(0, 8).map((alt) => {
                  const color =
                    alt.severity === "DANGER"
                      ? "var(--color-status-danger-text)"
                      : alt.severity === "WARNING"
                      ? "var(--color-status-warning-text)"
                      : alt.severity === "SUCCESS"
                      ? "var(--color-status-success-text)"
                      : "var(--color-status-info-text)";
                  return (
                    <button
                      key={alt.id}
                      type="button"
                      onClick={() => {
                        if (alt.lat && alt.lon) {
                          setFocusCoord({ lat: alt.lat, lon: alt.lon, seq: Date.now() });
                        }
                        if (alt.event_id) {
                          setPreviewEventId(alt.event_id);
                        }
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg border flex items-start gap-2.5 text-xs cursor-pointer hover:border-[#38BDF8]/60 transition-colors"
                      style={{
                        backgroundColor: "var(--color-bg-canvas)",
                        borderColor: "var(--color-border-subtle)",
                      }}
                    >
                      {alt.severity === "DANGER" ? (
                        <ShieldAlert size={14} style={{ color }} className="shrink-0 mt-0.5" />
                      ) : alt.severity === "WARNING" ? (
                        <AlertTriangle size={14} style={{ color }} className="shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 size={14} style={{ color }} className="shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate">{alt.title}</div>
                        <div className="text-[10px] font-mono-tabular mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
                          {alt.created_at.slice(11, 19)} WIB
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        </div>

        {/* Push-Style Right Docked Field Team Drawer (Shifts Map & Camera Grid left instead of overlapping/covering them!) */}
        {teamDrawerOpen && (
          <aside
            className="fixed inset-y-0 right-0 z-40 lg:static lg:z-auto w-[300px] xl:w-[320px] shrink-0 border-l p-3.5 overflow-y-auto flex flex-col gap-3 shadow-2xl lg:shadow-none"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
            }}
          >
            <div className="flex items-center justify-between border-b pb-2.5" style={{ borderColor: "var(--color-border-subtle)" }}>
              <div>
                <h3 className="font-display font-bold text-sm flex items-center gap-1.5">
                  <Users size={15} className="text-[#34D399]" />
                  {t(lang, "fieldTeam")} ({agents.length})
                </h3>
                <p className="text-[11px] mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
                  {lang === "en"
                    ? "Click to focus map & highlight camera."
                    : "Klik untuk arahkan peta & sorot kamera."}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup Drawer"
                onClick={closeTeamDrawer}
                className="p-1.5 rounded-lg border cursor-pointer"
                style={{ borderColor: "var(--color-border-default)" }}
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2">
              {agents.map((ag) => {
                const selected = drawerSelectedAgent?.id === ag.id;
                return (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => handleFocusAgentAndCamera(ag)}
                    className="w-full text-left p-2.5 rounded-xl border flex items-center gap-2.5 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: selected ? "rgba(52, 211, 153, 0.09)" : "var(--color-bg-canvas)",
                      borderColor: selected ? "#34D399" : "var(--color-border-subtle)",
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={mediaUrl(`/api/personnel/${ag.id}/avatar.jpg`)}
                      alt={ag.full_name}
                      className="w-10 h-10 rounded-lg object-cover shrink-0 border"
                      style={{ borderColor: "var(--color-border-default)" }}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-display font-bold text-xs truncate">{ag.full_name}</span>
                        <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded-full bg-[#064E3B] text-[#34D399] shrink-0">
                          {ag.code}
                        </span>
                      </div>
                      <div className="text-[10px] mt-0.5 truncate" style={{ color: "var(--color-text-secondary)" }}>
                        Tag {ag.battery_pct}% • {ag.distance_m} m
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {drawerSelectedAgent && (
              <div
                className="rounded-xl border p-3 space-y-2.5 text-xs"
                style={{
                  backgroundColor: "var(--color-bg-canvas)",
                  borderColor: "var(--color-border-default)",
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-display font-bold text-sm text-[#34D399]">
                      {drawerSelectedAgent.full_name}
                    </div>
                    <div className="text-[11px] font-mono-tabular" style={{ color: "var(--color-text-secondary)" }}>
                      {drawerSelectedAgent.alias_name} • {drawerSelectedAgent.smart_tag_id}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleFocusAgentAndCamera(drawerSelectedAgent)}
                    title={t(lang, "focusMapBtn")}
                    className="p-1.5 rounded-lg border cursor-pointer hover:border-[#38BDF8]"
                    style={{ borderColor: "var(--color-border-default)" }}
                  >
                    <Navigation size={13} className="text-[#38BDF8]" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono-tabular">
                  <div className="px-2 py-1.5 rounded border" style={{ borderColor: "var(--color-border-subtle)" }}>
                    <div className="text-[10px]" style={{ color: "var(--color-text-secondary)" }}>Smart Tag</div>
                    <div className="font-semibold text-[#34D399]">{drawerSelectedAgent.battery_pct}% ({drawerSelectedAgent.snr_db} dB)</div>
                  </div>
                  <div className="px-2 py-1.5 rounded border" style={{ borderColor: "var(--color-border-subtle)" }}>
                    <div className="text-[10px]" style={{ color: "var(--color-text-secondary)" }}>{lang === "en" ? "Distance" : "Jarak"}</div>
                    <div className="font-semibold">{drawerSelectedAgent.distance_m} m</div>
                  </div>
                  <div className="col-span-2 px-2 py-1.5 rounded border" style={{ borderColor: "var(--color-border-subtle)" }}>
                    <div className="text-[10px]" style={{ color: "var(--color-text-secondary)" }}>GPS</div>
                    <div className="font-semibold">{drawerSelectedAgent.lat.toFixed(6)}, {drawerSelectedAgent.lon.toFixed(6)}</div>
                  </div>
                </div>

                <div className="flex gap-2">
                  {drawerSelectedAgent.bodycam_stream_id && (
                    <button
                      type="button"
                      onClick={() => setExpandedCam(drawerSelectedAgent.bodycam_stream_id!)}
                      className="flex-1 py-2 rounded-lg font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                      style={{
                        backgroundColor: "var(--color-brand-primary)",
                        color: "var(--color-text-on-brand)",
                      }}
                    >
                      <Video size={13} /> {t(lang, "watchBodycamBtn")}
                    </button>
                  )}
                  <Link
                    href="/personnel"
                    className="px-2.5 py-2 rounded-lg border text-xs font-semibold flex items-center justify-center"
                    style={{ borderColor: "var(--color-border-default)" }}
                  >
                    {lang === "en" ? "Manage" : "Kelola"}
                  </Link>
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Expand Stream Modal */}
      {expandedCam && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setExpandedCam(null)}
        >
          <div
            className="w-full max-w-6xl rounded-2xl border p-4 space-y-3"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">
                {t(lang, "enlargedStream")} — {expandedCam.toUpperCase()}
              </h3>
              <button
                type="button"
                onClick={() => setExpandedCam(null)}
                className="p-1.5 rounded-lg border cursor-pointer"
                style={{ borderColor: "var(--color-border-default)" }}
              >
                <X size={16} />
              </button>
            </div>
            {expandedCam === "drone-a3" ? (
              <LiveAiDronePlayer onDetectionLogged={() => refreshSnapshot()} />
            ) : (() => {
              const expCam = bodycams.find((b) => b.stream_id === expandedCam);
              const expAg = agents.find((a) => a.bodycam_stream_id === expandedCam);
              return (
                <TacticalVideoFeed
                  cameraId={expandedCam}
                  title={expandedCam.toUpperCase()}
                  subtitle="RECODA 4G"
                  agentName={expAg?.full_name || expAg?.code}
                  resolution={expCam?.resolution}
                  bitrateKbps={expCam?.bitrate_kbps}
                  latencyMs={expCam?.latency_ms}
                  online={expCam?.online ?? true}
                  lat={expAg?.lat}
                  lon={expAg?.lon}
                  detections={[]}
                  onCaptureSnapshot={handleCaptureSnapshot}
                  onClipSaved={(eventId) => {
                    refreshSnapshot();
                    showToast(`Klip Bodycam ${eventId} tersimpan ke Log Rekaman.`);
                  }}
                />
              );
            })()}
          </div>
        </div>
      )}

      {/* Quick Evidence Snapshot/Clip Preview Modal */}
      {previewEventId && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewEventId(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border p-4 space-y-3"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-display font-bold text-sm">
                <Film size={16} className="text-[#B8F21D]" />
                {lang === "en" ? "Capture Preview" : "Pratinjau Rekaman"} — {previewEventId.toUpperCase()}
              </div>
              <button
                type="button"
                onClick={() => setPreviewEventId(null)}
                className="p-1.5 rounded-lg border cursor-pointer"
                style={{ borderColor: "var(--color-border-default)" }}
              >
                <X size={16} />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={mediaUrl(`/api/events/${previewEventId}/snapshot.jpg`)}
              alt={previewEventId}
              className="w-full rounded-lg border bg-black aspect-video object-cover"
              style={{ borderColor: "var(--color-border-default)" }}
            />
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono-tabular" style={{ color: "var(--color-text-secondary)" }}>
                ID: {previewEventId}
              </span>
              <Link
                href="/evidence"
                className="px-3 py-1.5 rounded-lg font-semibold"
                style={{
                  backgroundColor: "var(--color-brand-primary)",
                  color: "var(--color-text-on-brand)",
                }}
              >
                {lang === "en" ? "Open Recording Logs →" : "Buka Log Rekaman →"}
              </Link>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          className="fixed bottom-4 right-4 z-50 px-4 py-2.5 rounded-xl border flex items-center gap-2 text-xs font-medium shadow-lg"
          style={{
            backgroundColor: "var(--color-bg-surface-elevated)",
            borderColor: "var(--color-brand-primary)",
            color: "var(--color-text-primary)",
          }}
        >
          <Radio size={14} className="text-[#B8F21D] shrink-0" />
          <span>{toast.msg}</span>
        </div>
      )}
    </AppShell>
  );
}
