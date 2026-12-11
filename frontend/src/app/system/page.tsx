"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  Radio,
  RotateCcw,
  Server,
  SlidersHorizontal,
  Video,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { apiFetch } from "@/lib/api";
import { t as tr } from "@/lib/i18n";
import type { BodycamConfig, DroneMode } from "@/lib/types";

interface SystemOverview {
  config: {
    operation_name: string;
    drone_mode: DroneMode;
    st_dwithin_m: number;
    pipeline_latency_ms: number;
    ai_confidence_min: number;
    lora_region: string;
    lora_hop_limit: number;
    bodycams: BodycamConfig[];
    drone: {
      coverage_radius_m?: number;
      model?: string;
    };
  };
  services: { name: string; status: string; latency_ms: number; detail: string }[];
  storage: {
    nvme_used_gb: number;
    nvme_total_gb: number;
  };
}

export default function SystemPage() {
  const { lang, refreshSnapshot } = useApp();
  const [tab, setTab] = useState<"workflow" | "channels" | "health">("workflow");
  const [overview, setOverview] = useState<SystemOverview | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [droneMode, setDroneMode] = useState<DroneMode>("MSDK_V5_AUTO");
  const [stDwithinM, setStDwithinM] = useState(25);
  const [droneCovM, setDroneCovM] = useState(240);
  const [confMin, setConfMin] = useState(0.65);

  const loadAll = useCallback(async () => {
    const ov = await apiFetch<SystemOverview>("/api/system/overview");
    setOverview(ov);
    setDroneMode(ov.config.drone_mode);
    setStDwithinM(ov.config.st_dwithin_m);
    setDroneCovM(ov.config.drone?.coverage_radius_m ?? 240);
    setConfMin(ov.config.ai_confidence_min);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const showMsg = (msg: string) => {
    setSavedMsg(msg);
    setTimeout(() => setSavedMsg(null), 3500);
  };

  const saveConfig = async (patch: Record<string, unknown>, msg: string) => {
    await apiFetch("/api/system/config", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    await Promise.all([loadAll(), refreshSnapshot()]);
    showMsg(msg);
  };

  const handleResetLogs = async () => {
    await apiFetch("/api/system/reset-logs", { method: "POST" });
    await Promise.all([loadAll(), refreshSnapshot()]);
    showMsg(
      lang === "en"
        ? "All capture logs and alerts cleared."
        : "Seluruh log rekaman kamera dan peringatan dibersihkan."
    );
  };

  const handleResetAllDemo = async () => {
    await apiFetch("/api/system/reset-demo", { method: "POST" });
    await Promise.all([loadAll(), refreshSnapshot()]);
    showMsg(
      lang === "en"
        ? "Map sectors and initial system state restored cleanly."
        : "Sektor peta dan status awal sistem berhasil direset bersih."
    );
  };

  return (
    <AppShell>
      <div className="p-4 md:p-5 space-y-4 max-w-[1600px] mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display font-bold text-2xl tracking-tight">
              {tr(lang, "sysTitle")}
            </h1>
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
              {tr(lang, "sysSubtitle")}
            </p>
          </div>

          <div
            className="flex flex-wrap items-center gap-1 p-1 rounded-xl border text-xs"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
            }}
          >
            {[
              { id: "workflow", label: lang === "en" ? "Matching Flow" : "Alur Pencocokan", icon: SlidersHorizontal },
              { id: "channels", label: lang === "en" ? "Active Cameras" : "Kanal Kamera", icon: Video },
              { id: "health", label: lang === "en" ? "Health & Reset" : "Layanan & Reset", icon: Server },
            ].map((tb) => {
              const Icon = tb.icon;
              const active = tab === tb.id;
              return (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => setTab(tb.id as typeof tab)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium cursor-pointer"
                  style={{
                    backgroundColor: active ? "var(--color-brand-primary)" : "transparent",
                    color: active ? "var(--color-text-on-brand)" : "var(--color-text-secondary)",
                  }}
                >
                  <Icon size={14} /> {tb.label}
                </button>
              );
            })}
          </div>
        </div>

        {savedMsg && (
          <div
            className="px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center gap-2"
            style={{
              backgroundColor: "var(--color-status-success-bg)",
              borderColor: "var(--color-status-success-text)",
              color: "var(--color-status-success-text)",
            }}
          >
            <CheckCircle2 size={15} /> {savedMsg}
          </div>
        )}

        {/* TAB 1: WORKFLOW & DRONE MATCHING CALIBRATION */}
        {tab === "workflow" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div
              className="lg:col-span-7 p-5 rounded-xl border space-y-4"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <h2 className="font-display font-bold text-base">
                {lang === "en"
                  ? "Cross-Match Calibration (Bodycam × Smart Tag × Drone A3)"
                  : "Kalibrasi Pencocokan (Bodycam × Smart Tag × Drone A3)"}
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-semibold mb-1">
                    {lang === "en" ? "Verification Mode" : "Mode Verifikasi"}
                  </label>
                  <select
                    value={droneMode}
                    onChange={(e) => setDroneMode(e.target.value as DroneMode)}
                    className="w-full px-3 py-2 rounded-lg border font-mono-tabular"
                    style={{
                      backgroundColor: "var(--color-bg-canvas)",
                      borderColor: "var(--color-border-default)",
                    }}
                  >
                    <option value="MSDK_V5_AUTO">MSDK_V5_AUTO (Otomatis)</option>
                    <option value="SEMI_AUTO">SEMI_AUTO (Konfirmasi Manual)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold mb-1">
                    {lang === "en" ? "Smart Tag Safe Radius (m)" : "Radius Aman Smart Tag (meter)"}
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    value={stDwithinM}
                    onChange={(e) => setStDwithinM(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border font-mono-tabular"
                    style={{
                      backgroundColor: "var(--color-bg-canvas)",
                      borderColor: "var(--color-border-default)",
                    }}
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">
                    {lang === "en" ? "Drone A3 Coverage Radius (m)" : "Jangkauan Radius Drone A3 (meter)"}
                  </label>
                  <input
                    type="number"
                    min={40}
                    max={1000}
                    step={10}
                    value={droneCovM}
                    onChange={(e) => setDroneCovM(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border font-mono-tabular"
                    style={{
                      backgroundColor: "var(--color-bg-canvas)",
                      borderColor: "var(--color-border-default)",
                    }}
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">
                    {lang === "en" ? "Minimum Detection Confidence" : "Ambang Akurasi Deteksi"}
                  </label>
                  <input
                    type="number"
                    min={0.4}
                    max={0.99}
                    step={0.05}
                    value={confMin}
                    onChange={(e) => setConfMin(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border font-mono-tabular"
                    style={{
                      backgroundColor: "var(--color-bg-canvas)",
                      borderColor: "var(--color-border-default)",
                    }}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  saveConfig(
                    {
                      drone_mode: droneMode,
                      st_dwithin_m: stDwithinM,
                      drone_coverage_radius_m: droneCovM,
                      ai_confidence_min: confMin,
                    },
                    lang === "en" ? "Calibration saved." : "Parameter pencocokan berhasil disimpan."
                  )
                }
                className="px-4 py-2.5 rounded-lg font-semibold text-xs cursor-pointer"
                style={{
                  backgroundColor: "var(--color-brand-primary)",
                  color: "var(--color-text-on-brand)",
                }}
              >
                {lang === "en" ? "Save Parameters" : "Simpan Parameter"}
              </button>
            </div>

            <div
              className="lg:col-span-5 p-5 rounded-xl border space-y-3 text-xs"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <div className="font-display font-bold text-sm flex items-center gap-2 text-[#38BDF8]">
                <Cpu size={16} />
                {lang === "en" ? "Active Pipeline Flow" : "Alur Data Berjalan"}
              </div>
              <ol className="space-y-2.5 list-decimal list-inside" style={{ color: "var(--color-text-secondary)" }}>
                <li>
                  <strong style={{ color: "var(--color-text-primary)" }}>Bodycam Lapangan:</strong>{" "}
                  {lang === "en"
                    ? "Captures people visible in each sector stream."
                    : "Mengirim deteksi manusia yang terlihat di kamera."}
                </li>
                <li>
                  <strong style={{ color: "var(--color-text-primary)" }}>Smart Tag (T1000-E):</strong>{" "}
                  {lang === "en"
                    ? "Sends real-time GPS coordinates of the carrying agent."
                    : "Mengirim koordinat lokasi real-time anggota."}
                </li>
                <li>
                  <strong style={{ color: "var(--color-text-primary)" }}>Drone A3 Cross-Match:</strong>{" "}
                  {lang === "en"
                    ? "Matches ground observation against aerial FOV & records every human."
                    : "Mencocokkan gambar ke kamera Drone A3 lalu merekam setiap manusia ke Log Rekaman."}
                </li>
              </ol>
            </div>
          </div>
        )}

        {/* TAB 2: ACTIVE CAMERAS */}
        {tab === "channels" && overview && (
          <div
            className="rounded-xl border overflow-hidden"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
            }}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr
                    className="border-b text-[11px] font-semibold uppercase tracking-wider"
                    style={{
                      backgroundColor: "var(--color-bg-surface-subtle)",
                      borderColor: "var(--color-border-subtle)",
                      color: "var(--color-text-secondary)",
                    }}
                  >
                    <th className="px-4 py-2.5">{lang === "en" ? "Channel" : "Kanal"}</th>
                    <th className="px-4 py-2.5">{lang === "en" ? "Sector Label" : "Label Sektor"}</th>
                    <th className="px-4 py-2.5">{lang === "en" ? "Protocol" : "Protokol"}</th>
                    <th className="px-4 py-2.5">{lang === "en" ? "Profile" : "Resolusi"}</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: "var(--color-border-subtle)" }}>
                  {overview.config.bodycams.map((cam, idx) => (
                    <tr key={cam.stream_id}>
                      <td className="px-4 py-3 font-mono-tabular font-bold uppercase">{cam.stream_id}</td>
                      <td className="px-4 py-3">
                        <input
                          type="text"
                          defaultValue={cam.label}
                          onBlur={(e) => {
                            if (e.target.value !== cam.label) {
                              const updated = overview.config.bodycams.map((b, i) =>
                                i === idx ? { ...b, label: e.target.value } : b
                              );
                              saveConfig({ bodycams: updated }, `Label ${cam.stream_id} diperbarui.`);
                            }
                          }}
                          className="w-full max-w-xs px-2.5 py-1 rounded border text-xs"
                          style={{
                            backgroundColor: "var(--color-bg-canvas)",
                            borderColor: "var(--color-border-default)",
                          }}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={cam.protocol}
                          onChange={(e) => {
                            const updated = overview.config.bodycams.map((b, i) =>
                              i === idx ? { ...b, protocol: e.target.value as BodycamConfig["protocol"] } : b
                            );
                            saveConfig({ bodycams: updated }, `Protokol ${cam.stream_id} diperbarui.`);
                          }}
                          className="px-2.5 py-1.5 rounded-lg border text-xs font-mono-tabular cursor-pointer"
                          style={{
                            backgroundColor: "var(--color-bg-canvas)",
                            borderColor: "var(--color-border-default)",
                          }}
                        >
                          <option value="RTMP_PUSH">RTMP_PUSH</option>
                          <option value="RTSP_WG">RTSP_WG</option>
                          <option value="GB28181_ZLM">GB28181_ZLM</option>
                          <option value="SRT_MEDIAMTX">SRT_MEDIAMTX</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 font-mono-tabular">
                        {cam.resolution} • {cam.latency_ms} ms
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                          style={{
                            backgroundColor: cam.online ? "var(--color-status-success-bg)" : "var(--color-status-danger-bg)",
                            color: cam.online ? "var(--color-status-success-text)" : "var(--color-status-danger-text)",
                          }}
                        >
                          {cam.online ? "ONLINE" : "OFFLINE"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: HEALTH & CLEAN RESET */}
        {tab === "health" && overview && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {overview.services.map((svc) => (
                <div
                  key={svc.name}
                  className="p-4 rounded-xl border space-y-1.5"
                  style={{
                    backgroundColor: "var(--color-bg-surface)",
                    borderColor: "var(--color-border-default)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold text-sm">{svc.name}</span>
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-mono-tabular font-semibold"
                      style={{
                        backgroundColor: "var(--color-status-success-bg)",
                        color: "var(--color-status-success-text)",
                      }}
                    >
                      {svc.status} ({svc.latency_ms}ms)
                    </span>
                  </div>
                  <div className="text-xs" style={{ color: "var(--color-text-secondary)" }}>
                    {svc.detail}
                  </div>
                </div>
              ))}
            </div>

            <div
              className="p-5 rounded-xl border flex flex-wrap items-center justify-between gap-4"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <div className="space-y-1 text-xs">
                <div className="font-display font-bold text-sm flex items-center gap-2">
                  <Radio size={15} className="text-[#38BDF8]" />
                  {lang === "en" ? "Operation Logs & Map Reset" : "Reset Log Rekaman & Sektor Peta"}
                </div>
                <p style={{ color: "var(--color-text-secondary)" }}>
                  {lang === "en"
                    ? "Clear captured human logs and alerts, or restore clean initial Sector 1–3 radius rings."
                    : "Bersihkan seluruh log rekaman manusia & peringatan, atau kembalikan 3 sektor radius awal yang bersih."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetLogs}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: "var(--color-bg-canvas)",
                    borderColor: "var(--color-border-default)",
                  }}
                >
                  <RotateCcw size={14} /> {lang === "en" ? "Clear Capture Logs" : "Reset Log Rekaman"}
                </button>
                <button
                  type="button"
                  onClick={handleResetAllDemo}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: "var(--color-status-danger-bg)",
                    borderColor: "var(--color-danger-solid)",
                    color: "var(--color-status-danger-text)",
                  }}
                >
                  <RotateCcw size={14} /> {lang === "en" ? "Reset All Data" : "Reset Peta & Data Awal"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
