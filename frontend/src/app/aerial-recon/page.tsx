"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  Crosshair,
  Edit3,
  Eye,
  Film,
  MapPin,
  Plus,
  Radar,
  Trash2,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { TacticalMap } from "@/components/TacticalMap";
import { LiveAiDronePlayer } from "@/components/LiveAiDronePlayer";
import { apiFetch } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { OperationZone, ZoneStatus } from "@/lib/types";

function buildDraftCircle(lon: number, lat: number, radiusM: number, steps = 40): [number, number][] {
  const pts: [number, number][] = [];
  const dLat = radiusM / 111320;
  const dLon = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    pts.push([lon + Math.cos(theta) * dLon, lat + Math.sin(theta) * dLat]);
  }
  return pts;
}

function getZoneCenterAndRadius(z: OperationZone): { lat: number; lon: number; radiusM: number } {
  const pts = z.polygon && z.polygon.length > 1 ? z.polygon.slice(0, -1) : z.polygon || [];
  if (!pts.length) return { lat: -6.20834, lon: 106.84798, radiusM: 100 };
  const cLon = pts.reduce((acc, p) => acc + p[0], 0) / pts.length;
  const cLat = pts.reduce((acc, p) => acc + p[1], 0) / pts.length;
  const first = pts[0];
  const rM = Math.round(
    Math.hypot((first[1] - cLat) * 111320, (first[0] - cLon) * (111320 * Math.cos((cLat * Math.PI) / 180)))
  );
  return { lat: Number(cLat.toFixed(5)), lon: Number(cLon.toFixed(5)), radiusM: Math.max(20, rM || 100) };
}

export default function DroneAndMapsPage() {
  const { lang, snapshot, refreshSnapshot, setZones } = useApp();

  const [inspectedZone, setInspectedZone] = useState<OperationZone | null>(null);
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [radiusCenter, setRadiusCenter] = useState<{ lat: number; lon: number }>({
    lat: -6.20834,
    lon: 106.84798,
  });
  const [newRadiusM, setNewRadiusM] = useState(95);
  const [newZoneName, setNewZoneName] = useState("Sektor Tambahan");
  const [newSectorCode, setNewSectorCode] = useState("SEC-04");
  const [newZoneStatus, setNewZoneStatus] = useState<ZoneStatus>("DALAM_SWEEPING");
  const [newZoneNotes, setNewZoneNotes] = useState("");
  const [savingRadius, setSavingRadius] = useState(false);

  const [droneCovM, setDroneCovM] = useState<number>(snapshot?.drone?.coverage_radius_m ?? 240);
  const [safeDwithinM, setSafeDwithinM] = useState<number>(snapshot?.st_dwithin_m ?? 25);
  const [focusCoord, setFocusCoord] = useState<{ lat: number; lon: number; seq: number } | null>(null);
  const [matchingBusy, setMatchingBusy] = useState(false);

  useEffect(() => {
    if (snapshot?.drone?.coverage_radius_m) setDroneCovM(snapshot.drone.coverage_radius_m);
    if (snapshot?.st_dwithin_m) setSafeDwithinM(snapshot.st_dwithin_m);
  }, [snapshot?.drone?.coverage_radius_m, snapshot?.st_dwithin_m]);

  const draftCircle = useMemo(
    () => buildDraftCircle(radiusCenter.lon, radiusCenter.lat, newRadiusM),
    [radiusCenter.lon, radiusCenter.lat, newRadiusM]
  );

  const showNotice = (text: string) => {
    setMsg(text);
    setTimeout(() => setMsg(null), 3500);
  };

  const resetForm = () => {
    setEditingZoneId(null);
    setNewZoneName("Sektor Tambahan");
    setNewSectorCode(`SEC-0${(snapshot?.zones.length ?? 3) + 1}`);
    setNewRadiusM(95);
    setNewZoneStatus("DALAM_SWEEPING");
    setNewZoneNotes("");
  };

  const startEditZone = (z: OperationZone) => {
    const geom = getZoneCenterAndRadius(z);
    setEditingZoneId(z.id);
    setNewZoneName(z.name);
    setNewSectorCode(z.sector_code);
    setNewZoneStatus(z.status);
    setNewRadiusM(geom.radiusM);
    setRadiusCenter({ lat: geom.lat, lon: geom.lon });
    setNewZoneNotes(z.notes || "");
    setFocusCoord({ lat: geom.lat, lon: geom.lon, seq: Date.now() });
  };

  const handleSubmitZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRadius) return;
    setSavingRadius(true);
    try {
      if (editingZoneId) {
        const updated = await apiFetch<OperationZone>(`/api/zones/${editingZoneId}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: newZoneName.trim(),
            sector_code: newSectorCode.trim() || "SEC-X",
            status: newZoneStatus,
            center_lat: radiusCenter.lat,
            center_lon: radiusCenter.lon,
            radius_m: newRadiusM,
            notes: newZoneNotes.trim() || `Radius sektor ${newRadiusM} m.`,
          }),
        });
        setZones((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        showNotice(
          lang === "en"
            ? `Sector ${updated.sector_code} updated.`
            : `Sektor ${updated.sector_code} berhasil diperbarui.`
        );
        resetForm();
      } else {
        const created = await apiFetch<OperationZone>("/api/zones", {
          method: "POST",
          body: JSON.stringify({
            name: newZoneName.trim(),
            sector_code: newSectorCode.trim() || "SEC-X",
            status: newZoneStatus,
            center_lat: radiusCenter.lat,
            center_lon: radiusCenter.lon,
            radius_m: newRadiusM,
            notes:
              newZoneNotes.trim() ||
              `Radius peta ${newRadiusM} m di ${radiusCenter.lat.toFixed(5)}, ${radiusCenter.lon.toFixed(5)}.`,
          }),
        });
        setZones((prev) => (prev.some((z) => z.id === created.id) ? prev : [...prev, created]));
        showNotice(
          lang === "en"
            ? `Sector ${created.sector_code} (${newRadiusM} m) added.`
            : `Sektor ${created.sector_code} (${newRadiusM} m) ditambahkan.`
        );
        resetForm();
      }
      await refreshSnapshot();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Gagal menyimpan sektor.");
    } finally {
      setSavingRadius(false);
    }
  };

  const handleDeleteZone = async (zoneId: string) => {
    await apiFetch(`/api/zones/${zoneId}`, { method: "DELETE" });
    setZones((prev) => prev.filter((z) => z.id !== zoneId));
    if (inspectedZone?.id === zoneId) setInspectedZone(null);
    if (editingZoneId === zoneId) resetForm();
    await refreshSnapshot();
    showNotice(lang === "en" ? "Sector removed." : "Sektor dihapus dari peta.");
  };

  const handleUpdateZoneStatus = async (z: OperationZone, nextStatus: ZoneStatus) => {
    const updated = await apiFetch<OperationZone>(`/api/zones/${z.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: nextStatus }),
    });
    setZones((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (inspectedZone?.id === updated.id) setInspectedZone(updated);
  };

  const handleSaveMapRadii = async () => {
    await apiFetch("/api/system/config", {
      method: "PATCH",
      body: JSON.stringify({
        drone_coverage_radius_m: droneCovM,
        st_dwithin_m: safeDwithinM,
      }),
    });
    await refreshSnapshot();
    showNotice(lang === "en" ? "Coverage & Safe Radius updated." : "Kalibrasi radius peta disimpan.");
  };

  const handleCrossMatchNow = async () => {
    setMatchingBusy(true);
    try {
      const created = await apiFetch<{ event_id: string }>("/api/cross-match", {
        method: "POST",
        body: JSON.stringify({
          bodycam_id: "agent-01",
          person_label: "Pejalan Kaki Sektor",
          confidence: 0.92,
        }),
      });
      await refreshSnapshot();
      showNotice(
        lang === "en"
          ? `Recorded (${created.event_id}) in Recording Logs.`
          : `Rekaman (${created.event_id}) tersimpan ke Log Rekaman.`
      );
    } finally {
      setMatchingBusy(false);
    }
  };

  const zones = snapshot?.zones ?? [];
  const agents = snapshot?.agents ?? [];

  return (
    <AppShell>
      <div className="p-4 md:p-5 space-y-4 max-w-[1680px] mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display font-bold text-2xl tracking-tight">
              {t(lang, "dmTitle")}
            </h1>
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
              {t(lang, "dmSubtitle")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/evidence"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <Film size={14} className="text-[#38BDF8]" />
              {lang === "en" ? "Open Recording Logs →" : "Lihat Log Rekaman →"}
            </Link>
            <button
              type="button"
              disabled={matchingBusy}
              onClick={handleCrossMatchNow}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: "var(--color-brand-primary)",
                color: "var(--color-text-on-brand)",
              }}
            >
              {matchingBusy ? "..." : t(lang, "matchFlowBtn")}
            </button>
          </div>
        </div>

        {msg && (
          <div
            className="px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between"
            style={{
              backgroundColor: "var(--color-status-info-bg)",
              borderColor: "var(--color-border-focus)",
              color: "var(--color-status-info-text)",
            }}
          >
            <span>{msg}</span>
            <button type="button" onClick={() => setMsg(null)} className="cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Sector Radius CRUD + Calibration + Sector List */}
          <div className="lg:col-span-5 space-y-4">
            <form
              onSubmit={handleSubmitZone}
              className="rounded-xl border p-4 space-y-3"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: editingZoneId ? "#38BDF8" : "var(--color-border-default)",
              }}
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display font-bold text-sm flex items-center gap-2">
                  {editingZoneId ? (
                    <Edit3 size={15} className="text-[#38BDF8]" />
                  ) : (
                    <Plus size={15} className="text-[#B8F21D]" />
                  )}
                  {editingZoneId ? t(lang, "dmSaveEdit") : t(lang, "dmRadiusPanel")}
                </h2>
                {editingZoneId && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="text-xs underline cursor-pointer"
                    style={{ color: "var(--color-text-secondary)" }}
                  >
                    {t(lang, "dmCancelEdit")}
                  </button>
                )}
              </div>

              <p className="text-[11px]" style={{ color: "var(--color-text-secondary)" }}>
                {t(lang, "dmRadiusHint")}
              </p>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: "var(--color-text-secondary)" }}>
                    {t(lang, "dmZoneName")}
                  </label>
                  <input
                    type="text"
                    required
                    value={newZoneName}
                    onChange={(e) => setNewZoneName(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border text-xs"
                    style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: "var(--color-text-secondary)" }}>
                    {t(lang, "dmSectorCode")}
                  </label>
                  <input
                    type="text"
                    required
                    value={newSectorCode}
                    onChange={(e) => setNewSectorCode(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border text-xs font-mono-tabular uppercase"
                    style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: "var(--color-text-secondary)" }}>
                    {t(lang, "dmRadiusLabel")}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={25}
                      max={400}
                      step={5}
                      value={newRadiusM}
                      onChange={(e) => setNewRadiusM(Number(e.target.value))}
                      className="flex-1 accent-[#B8F21D] cursor-pointer"
                    />
                    <input
                      type="number"
                      min={20}
                      max={2000}
                      value={newRadiusM}
                      onChange={(e) => setNewRadiusM(Math.max(20, Number(e.target.value)))}
                      className="w-16 px-2 py-1.5 rounded-lg border text-xs font-mono-tabular text-center"
                      style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: "var(--color-text-secondary)" }}>
                    {t(lang, "dmStatusLabel")}
                  </label>
                  <select
                    value={newZoneStatus}
                    onChange={(e) => setNewZoneStatus(e.target.value as ZoneStatus)}
                    className="w-full px-2.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer"
                    style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
                  >
                    <option value="DALAM_SWEEPING">DALAM_SWEEPING</option>
                    <option value="BELUM_STERIL">BELUM_STERIL</option>
                    <option value="STERIL">STERIL</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: "var(--color-text-secondary)" }}>
                    Latitude
                  </label>
                  <input
                    type="number"
                    step="0.00001"
                    value={radiusCenter.lat}
                    onChange={(e) => setRadiusCenter((p) => ({ ...p, lat: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono-tabular"
                    style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: "var(--color-text-secondary)" }}>
                    Longitude
                  </label>
                  <input
                    type="number"
                    step="0.00001"
                    value={radiusCenter.lon}
                    onChange={(e) => setRadiusCenter((p) => ({ ...p, lon: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono-tabular"
                    style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingRadius}
                className="w-full py-2.5 rounded-lg font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: editingZoneId ? "#38BDF8" : "var(--color-brand-primary)",
                  color: "var(--color-text-on-brand)",
                }}
              >
                {editingZoneId ? <Check size={15} /> : <Plus size={15} />}
                {editingZoneId ? t(lang, "dmSaveEdit") : t(lang, "dmAddRadius")}
              </button>
            </form>

            {/* Coverage & Safe Radius Calibration */}
            <div
              className="rounded-xl border p-4 space-y-3"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display font-bold text-sm flex items-center gap-2">
                  <Radar size={15} className="text-[#38BDF8]" />
                  {t(lang, "dmDroneRadiusTitle")}
                </h2>
                <button
                  type="button"
                  onClick={handleSaveMapRadii}
                  className="px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: "var(--color-brand-primary)",
                    color: "var(--color-text-on-brand)",
                  }}
                >
                  {t(lang, "dmSaveRadius")}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-2.5 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                  <div className="flex justify-between mb-1">
                    <span className="text-[11px]" style={{ color: "var(--color-text-secondary)" }}>Drone A3</span>
                    <strong className="font-mono-tabular text-[#38BDF8]">{droneCovM} m</strong>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={600}
                    step={10}
                    value={droneCovM}
                    onChange={(e) => setDroneCovM(Number(e.target.value))}
                    className="w-full accent-[#38BDF8] cursor-pointer"
                  />
                </div>
                <div className="p-2.5 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                  <div className="flex justify-between mb-1">
                    <span className="text-[11px]" style={{ color: "var(--color-text-secondary)" }}>Smart Tag</span>
                    <strong className="font-mono-tabular text-[#34D399]">{safeDwithinM} m</strong>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={safeDwithinM}
                    onChange={(e) => setSafeDwithinM(Number(e.target.value))}
                    className="w-full accent-[#34D399] cursor-pointer"
                  />
                </div>
              </div>
            </div>

            {/* Active Sector Radius List */}
            <div
              className="rounded-xl border p-4 space-y-2.5"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <h2 className="font-display font-bold text-sm flex items-center gap-2">
                <MapPin size={15} className="text-[#34D399]" />
                {t(lang, "dmActiveZones")} ({zones.length})
              </h2>
              <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                {zones.map((z) => {
                  const geom = getZoneCenterAndRadius(z);
                  return (
                    <div
                      key={z.id}
                      onClick={() => {
                        setInspectedZone(z);
                        setFocusCoord({ lat: geom.lat, lon: geom.lon, seq: Date.now() });
                      }}
                      className="p-2.5 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-pointer hover:border-[#38BDF8]/70 transition-colors"
                      style={{
                        backgroundColor: "var(--color-bg-canvas)",
                        borderColor: inspectedZone?.id === z.id ? "#38BDF8" : "var(--color-border-subtle)",
                      }}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">
                          <span className="font-mono-tabular text-[#38BDF8]">[{z.sector_code}]</span> {z.name}
                        </div>
                        <div className="text-[11px] font-mono-tabular mt-0.5 flex items-center gap-2" style={{ color: "var(--color-text-secondary)" }}>
                          <span>Radius {geom.radiusM} m</span>
                          <span>• {z.status}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setInspectedZone(z)}
                          title="Detail"
                          className="p-1.5 rounded border hover:border-[#38BDF8] cursor-pointer"
                          style={{ borderColor: "var(--color-border-default)" }}
                        >
                          <Eye size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditZone(z)}
                          title="Edit"
                          className="p-1.5 rounded border hover:border-[#B8F21D] cursor-pointer"
                          style={{ borderColor: "var(--color-border-default)" }}
                        >
                          <Edit3 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteZone(z.id)}
                          title="Delete"
                          className="p-1.5 rounded border border-[#E56B5D]/40 text-[#F28B7E] hover:bg-[#4A1510]/40 cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Interactive Map + Live Drone A3 Camera */}
          <div className="lg:col-span-7 space-y-4">
            <div
              className="rounded-xl border p-3 flex flex-col"
              style={{
                backgroundColor: "var(--color-bg-surface)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="font-display font-semibold text-sm flex items-center gap-2">
                  <Crosshair size={15} className="text-[#38BDF8]" />
                  {t(lang, "dmRadiusPanel")}
                </span>
                <span className="text-[11px] font-mono-tabular" style={{ color: "var(--color-text-secondary)" }}>
                  {radiusCenter.lat.toFixed(5)}, {radiusCenter.lon.toFixed(5)} • {newRadiusM} m
                </span>
              </div>
              <div className="h-[360px] md:h-[400px]">
                <TacticalMap
                  drone={snapshot?.drone}
                  agents={agents}
                  breadcrumbs={snapshot?.breadcrumbs}
                  targets={[]}
                  detections={snapshot?.detections}
                  zones={zones}
                  stDwithinM={safeDwithinM}
                  focusCoord={focusCoord}
                  draftPolygon={draftCircle}
                  onMapClick={(lngLat) => {
                    setRadiusCenter({
                      lat: Number(lngLat.lat.toFixed(5)),
                      lon: Number(lngLat.lon.toFixed(5)),
                    });
                  }}
                />
              </div>
            </div>

            <LiveAiDronePlayer onDetectionLogged={() => refreshSnapshot()} />
          </div>
        </div>
      </div>

      {/* Inspect Sector Detail Modal */}
      {inspectedZone && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setInspectedZone(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border p-5 space-y-4 text-xs"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const geom = getZoneCenterAndRadius(inspectedZone);
              const areaSqM = Math.round(Math.PI * geom.radiusM * geom.radiusM);
              return (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="px-2 py-0.5 rounded font-mono-tabular font-bold bg-[#132B36] text-[#38BDF8]">
                        {inspectedZone.sector_code}
                      </span>
                      <h3 className="font-display font-bold text-lg mt-1">{inspectedZone.name}</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInspectedZone(null)}
                      className="p-1.5 rounded-lg border cursor-pointer"
                      style={{ borderColor: "var(--color-border-default)" }}
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 font-mono-tabular">
                    <div className="p-3 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                      <div style={{ color: "var(--color-text-secondary)" }}>Radius</div>
                      <div className="font-bold text-sm mt-0.5">{geom.radiusM} m</div>
                    </div>
                    <div className="p-3 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                      <div style={{ color: "var(--color-text-secondary)" }}>{lang === "en" ? "Area" : "Luas"}</div>
                      <div className="font-bold text-sm mt-0.5">{(areaSqM / 10000).toFixed(2)} ha</div>
                    </div>
                    <div className="p-3 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                      <div style={{ color: "var(--color-text-secondary)" }}>Status</div>
                      <div className="font-bold text-xs mt-0.5 text-[#34D399]">{inspectedZone.status}</div>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg border space-y-1" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                    <div className="font-semibold text-[#38BDF8]">{lang === "en" ? "Sector Notes" : "Catatan Sektor"}</div>
                    <p style={{ color: "var(--color-text-secondary)" }}>{inspectedZone.notes || "-"}</p>
                    <div className="font-mono-tabular pt-1">
                      Center: {geom.lat}, {geom.lon}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {(["BELUM_STERIL", "DALAM_SWEEPING", "STERIL"] as ZoneStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleUpdateZoneStatus(inspectedZone, st)}
                        className="px-3 py-1.5 rounded-lg border font-semibold cursor-pointer"
                        style={{
                          backgroundColor: inspectedZone.status === st ? "var(--color-brand-primary)" : "var(--color-bg-canvas)",
                          color: inspectedZone.status === st ? "var(--color-text-on-brand)" : "var(--color-text-primary)",
                          borderColor: "var(--color-border-default)",
                        }}
                      >
                        {st}
                      </button>
                    ))}
                  </div>

                  <div className="flex justify-between pt-2 border-t" style={{ borderColor: "var(--color-border-subtle)" }}>
                    <button
                      type="button"
                      onClick={() => {
                        const target = inspectedZone;
                        setInspectedZone(null);
                        startEditZone(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border font-semibold cursor-pointer"
                      style={{ borderColor: "var(--color-border-default)" }}
                    >
                      <Edit3 size={14} /> Edit Sektor
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteZone(inspectedZone.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E56B5D] text-[#F28B7E] font-semibold cursor-pointer"
                    >
                      <Trash2 size={14} /> {lang === "en" ? "Delete Sector" : "Hapus Sektor"}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </AppShell>
  );
}
