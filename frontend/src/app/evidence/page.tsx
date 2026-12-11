"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Cpu,
  Download,
  Eye,
  Film,
  Grid,
  List,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { PaginationBar } from "@/components/PaginationBar";
import { apiFetch, getStoredToken, API_BASE, mediaUrl } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { ActionStatus, EvidenceClip, PaginatedResponse } from "@/lib/types";

export default function EvidencePage() {
  const { lang, snapshot, refreshSnapshot } = useApp();
  const [data, setData] = useState<PaginatedResponse<EvidenceClip> | null>(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "table">("table");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [search, setSearch] = useState("");
  const [cameraFilter, setCameraFilter] = useState("ALL");
  const [iffFilter, setIffFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState("created_at");

  const [selected, setSelected] = useState<EvidenceClip | null>(null);
  const [editStatus, setEditStatus] = useState<ActionStatus>("BARU");
  const [editNote, setEditNote] = useState("");
  const [saving, setSaving] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [cmCam, setCmCam] = useState<"agent-01" | "agent-02" | "agent-03">("agent-01");
  const [cmLabel, setCmLabel] = useState("Pejalan Kaki Terdeteksi");
  const [cmNote, setCmNote] = useState("");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadEvidence = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
        camera_id: cameraFilter,
        iff_class: iffFilter,
        status_action: statusFilter,
        search,
        sort_by: sortBy,
        sort_dir: "desc",
      });
      const res = await apiFetch<PaginatedResponse<EvidenceClip>>(`/api/evidence?${qs.toString()}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, cameraFilter, iffFilter, statusFilter, search, sortBy]);

  useEffect(() => {
    loadEvidence();
  }, [loadEvidence]);

  const latestAlertId = snapshot?.alerts?.[0]?.id;
  useEffect(() => {
    if (latestAlertId) loadEvidence();
  }, [latestAlertId, loadEvidence]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelected(null);
        setShowCreate(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showMsg = (txt: string) => {
    setNotice(txt);
    setTimeout(() => setNotice(null), 3500);
  };

  const openInspector = (clip: EvidenceClip) => {
    setSelected(clip);
    setEditStatus(clip.status_action);
    setEditNote(clip.operator_note);
  };

  const handleCreateCrossMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const created = await apiFetch<EvidenceClip>("/api/cross-match", {
        method: "POST",
        body: JSON.stringify({
          bodycam_id: cmCam,
          person_label: cmLabel.trim() || "Pejalan Kaki Terdeteksi",
          confidence: 0.91,
          note: cmNote.trim(),
        }),
      });
      setShowCreate(false);
      setCmNote("");
      await Promise.all([loadEvidence(), refreshSnapshot()]);
      showMsg(
        lang === "en"
          ? `Recorded ${created.event_id} via Bodycam + Smart Tag + Drone A3.`
          : `Rekaman ${created.event_id} dicatat dari Bodycam + Smart Tag + Drone A3.`
      );
    } finally {
      setCreating(false);
    }
  };

  const handleSaveAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      const updated = await apiFetch<EvidenceClip>(`/api/evidence/${selected.event_id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status_action: editStatus,
          operator_note: editNote,
        }),
      });
      setSelected(updated);
      await loadEvidence();
      showMsg(lang === "en" ? "Record updated." : "Log rekaman diperbarui.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteClip = async (eventId: string) => {
    await apiFetch(`/api/evidence/${eventId}`, { method: "DELETE" });
    if (selected?.event_id === eventId) setSelected(null);
    await Promise.all([loadEvidence(), refreshSnapshot()]);
    showMsg(lang === "en" ? "Recording deleted." : "Log rekaman dihapus.");
  };

  const handleResetAllLogs = async () => {
    await apiFetch("/api/system/reset-logs", { method: "POST" });
    setSelected(null);
    await Promise.all([loadEvidence(), refreshSnapshot()]);
    showMsg(lang === "en" ? "All capture logs cleared cleanly." : "Semua log rekaman kamera berhasil direset bersih.");
  };

  const handleExportCsv = async () => {
    const tok = getStoredToken();
    const res = await fetch(`${API_BASE}/api/evidence/export`, {
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "solu_evidence_log.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AppShell>
      <div className="p-4 md:p-5 space-y-4 max-w-[1600px] mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display font-bold text-2xl tracking-tight">
              {t(lang, "evTitle")}
            </h1>
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
              {t(lang, "evSubtitle")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: "var(--color-brand-primary)",
                color: "var(--color-text-on-brand)",
              }}
            >
              <Plus size={14} /> {t(lang, "evCreateBtn")}
            </button>
            <button
              type="button"
              onClick={handleResetAllLogs}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer border-[#E56B5D]/50 text-[#F28B7E]"
              style={{ backgroundColor: "var(--color-bg-surface-elevated)" }}
            >
              <RotateCcw size={14} /> {t(lang, "evReset")}
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: "var(--color-bg-surface-elevated)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <Download size={14} strokeWidth={1.75} />
              {t(lang, "evExport")}
            </button>
          </div>
        </div>

        {notice && (
          <div
            className="px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between"
            style={{
              backgroundColor: "var(--color-status-info-bg)",
              borderColor: "var(--color-border-focus)",
              color: "var(--color-status-info-text)",
            }}
          >
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Filter Toolbar */}
        <div
          className="p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3"
          style={{
            backgroundColor: "var(--color-bg-surface)",
            borderColor: "var(--color-border-default)",
          }}
        >
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative min-w-[200px] flex-1 max-w-xs">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2"
                style={{ color: "var(--color-text-secondary)" }}
              />
              <input
                type="text"
                placeholder={lang === "en" ? "Search Event ID, Agent, notes..." : "Cari Event ID, Agen, catatan..."}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border text-xs"
                style={{
                  backgroundColor: "var(--color-bg-canvas)",
                  borderColor: "var(--color-border-default)",
                }}
              />
            </div>

            <select
              value={cameraFilter}
              onChange={(e) => {
                setCameraFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <option value="ALL">{lang === "en" ? "All Cameras" : "Semua Kamera"}</option>
              <option value="drone-a3">DRONE A3</option>
              <option value="agent-01">AGENT-01 Bodycam</option>
              <option value="agent-02">AGENT-02 Bodycam</option>
              <option value="agent-03">AGENT-03 Bodycam</option>
            </select>

            <select
              value={iffFilter}
              onChange={(e) => {
                setIffFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <option value="ALL">{lang === "en" ? "All Results" : "Semua Klasifikasi"}</option>
              <option value="ANGGOTA">ANGGOTA</option>
              <option value="NON_ANGGOTA">NON_ANGGOTA</option>
              <option value="AMBIGU">AMBIGU</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <option value="ALL">{lang === "en" ? "All Statuses" : "Semua Status"}</option>
              <option value="BARU">BARU</option>
              <option value="SEDANG_DITINDAK">SEDANG_DITINDAK</option>
              <option value="SELESAI">SELESAI</option>
              <option value="FALSE_POSITIVE">FALSE_POSITIVE</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <option value="created_at">{lang === "en" ? "Sort: Latest" : "Urut: Terbaru"}</option>
              <option value="confidence">{lang === "en" ? "Sort: Confidence" : "Urut: Akurasi"}</option>
            </select>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg border" style={{ borderColor: "var(--color-border-default)" }}>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className="p-1.5 rounded cursor-pointer"
              style={{
                backgroundColor: viewMode === "table" ? "var(--color-brand-primary)" : "transparent",
                color: viewMode === "table" ? "var(--color-text-on-brand)" : "var(--color-text-secondary)",
              }}
            >
              <List size={15} />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className="p-1.5 rounded cursor-pointer"
              style={{
                backgroundColor: viewMode === "grid" ? "var(--color-brand-primary)" : "transparent",
                color: viewMode === "grid" ? "var(--color-text-on-brand)" : "var(--color-text-secondary)",
              }}
            >
              <Grid size={15} />
            </button>
          </div>
        </div>

        {/* Content */}
        <div
          className="rounded-xl border overflow-hidden"
          style={{
            backgroundColor: "var(--color-bg-surface)",
            borderColor: "var(--color-border-default)",
          }}
        >
          {loading && !data ? (
            <div className="p-8 text-center text-xs" style={{ color: "var(--color-text-secondary)" }}>
              Memuat log rekaman...
            </div>
          ) : data?.items.length === 0 ? (
            <div className="p-10 text-center space-y-2.5">
              <Film size={32} className="mx-auto opacity-50" />
              <div className="text-sm font-semibold">
                {lang === "en" ? "Recording log is clean (0 entries)" : "Log rekaman bersih (belum ada data)"}
              </div>
              <p className="text-xs max-w-md mx-auto" style={{ color: "var(--color-text-secondary)" }}>
                {t(lang, "matchFlowHint")}
              </p>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor: "var(--color-brand-primary)",
                  color: "var(--color-text-on-brand)",
                }}
              >
                + {t(lang, "evCreateBtn")}
              </button>
            </div>
          ) : viewMode === "grid" ? (
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {data?.items.map((clip) => (
                <div
                  key={clip.id}
                  onClick={() => openInspector(clip)}
                  className="text-left rounded-xl border overflow-hidden cursor-pointer hover:border-[#B8F21D]/70 transition-colors"
                  style={{
                    backgroundColor: "var(--color-bg-canvas)",
                    borderColor: "var(--color-border-default)",
                  }}
                >
                  <div className="relative aspect-video bg-[#071A22]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={mediaUrl(`/api/events/${clip.event_id}/snapshot.jpg`)}
                      alt={clip.event_id}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular font-semibold truncate">{clip.event_id}</span>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0"
                        style={{
                          backgroundColor:
                            clip.iff_class === "ANGGOTA"
                              ? "var(--color-status-success-bg)"
                              : clip.iff_class === "NON_ANGGOTA"
                              ? "var(--color-status-danger-bg)"
                              : "var(--color-status-warning-bg)",
                          color:
                            clip.iff_class === "ANGGOTA"
                              ? "var(--color-status-success-text)"
                              : clip.iff_class === "NON_ANGGOTA"
                              ? "var(--color-status-danger-text)"
                              : "var(--color-status-warning-text)",
                        }}
                      >
                        {clip.iff_class}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono-tabular" style={{ color: "var(--color-text-secondary)" }}>
                      {clip.camera_id.toUpperCase()} • {Math.round(clip.confidence * 100)}%
                    </div>
                    <div className="text-[11px] truncate" style={{ color: "var(--color-text-secondary)" }}>
                      {clip.operator_note}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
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
                    <th className="px-2.5 py-2.5">Preview</th>
                    <th className="px-2.5 py-2.5">Event ID</th>
                    <th className="px-2.5 py-2.5">{lang === "en" ? "Time" : "Waktu (WIB)"}</th>
                    <th className="px-2.5 py-2.5">{lang === "en" ? "Camera & Tag" : "Kamera & Tag"}</th>
                    <th className="px-2.5 py-2.5">{lang === "en" ? "Match" : "Hasil"}</th>
                    <th className="px-2.5 py-2.5">{lang === "en" ? "Coordinate" : "Koordinat"}</th>
                    <th className="px-2.5 py-2.5">Status</th>
                    <th className="px-2.5 py-2.5 text-right">{lang === "en" ? "Actions" : "Aksi"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: "var(--color-border-subtle)" }}>
                  {data?.items.map((clip) => (
                    <tr
                      key={clip.id}
                      onClick={() => openInspector(clip)}
                      className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                    >
                      <td className="px-2.5 py-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={mediaUrl(`/api/events/${clip.event_id}/snapshot.jpg`)}
                          alt={clip.event_id}
                          className="w-16 h-9 object-cover rounded border"
                          style={{ borderColor: "var(--color-border-default)" }}
                        />
                      </td>
                      <td className="px-2.5 py-2 font-mono-tabular font-semibold whitespace-nowrap">{clip.event_id}</td>
                      <td className="px-2.5 py-2 font-mono-tabular whitespace-nowrap" style={{ color: "var(--color-text-secondary)" }}>
                        {clip.created_at.slice(11, 19)}
                      </td>
                      <td className="px-2.5 py-2 font-mono-tabular whitespace-nowrap">
                        <div>{clip.camera_id.toUpperCase()}</div>
                        {clip.smart_tag_id && (
                          <div className="text-[10px] text-[#38BDF8]">{clip.smart_tag_id}</div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <span
                          className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                          style={{
                            backgroundColor:
                              clip.iff_class === "ANGGOTA"
                                ? "var(--color-status-success-bg)"
                                : clip.iff_class === "NON_ANGGOTA"
                                ? "var(--color-status-danger-bg)"
                                : "var(--color-status-warning-bg)",
                            color:
                              clip.iff_class === "ANGGOTA"
                                ? "var(--color-status-success-text)"
                                : clip.iff_class === "NON_ANGGOTA"
                                ? "var(--color-status-danger-text)"
                                : "var(--color-status-warning-text)",
                          }}
                        >
                          {clip.iff_class} ({Math.round(clip.confidence * 100)}%)
                        </span>
                      </td>
                      <td className="px-2.5 py-2 font-mono-tabular whitespace-nowrap">
                        {clip.lat.toFixed(4)}, {clip.lon.toFixed(4)}
                      </td>
                      <td className="px-2.5 py-2 font-mono-tabular text-[11px] whitespace-nowrap">{clip.status_action}</td>
                      <td className="px-2.5 py-2 text-right space-x-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => openInspector(clip)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold cursor-pointer"
                          style={{
                            backgroundColor: "var(--color-brand-primary)",
                            color: "var(--color-text-on-brand)",
                          }}
                        >
                          <Eye size={12} /> Detail
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteClip(clip.event_id)}
                          title="Delete"
                          className="inline-flex items-center p-1.5 rounded-md border border-[#E56B5D]/40 text-[#F28B7E] cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data && (
            <PaginationBar
              page={data.page}
              pageSize={data.page_size}
              total={data.total}
              totalPages={data.total_pages}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
              pageSizeOptions={[12, 24, 50]}
            />
          )}
        </div>
      </div>

      {/* Create Cross-Match Capture Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowCreate(false)}
        >
          <form
            onSubmit={handleCreateCrossMatch}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4 text-xs"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base flex items-center gap-2">
                <Cpu size={16} className="text-[#38BDF8]" />
                {t(lang, "evCreateBtn")}
              </h3>
              <button type="button" onClick={() => setShowCreate(false)} className="cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <p style={{ color: "var(--color-text-secondary)" }}>
              {t(lang, "matchFlowHint")}
            </p>
            <div>
              <label className="block font-semibold mb-1">{lang === "en" ? "Source Bodycam" : "Bodycam Sumber"}</label>
              <select
                value={cmCam}
                onChange={(e) => setCmCam(e.target.value as "agent-01" | "agent-02" | "agent-03")}
                className="w-full px-3 py-2 rounded-lg border cursor-pointer"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              >
                <option value="agent-01">AGENT-01 (Sektor 1 • Smart Tag !t1000e-01)</option>
                <option value="agent-02">AGENT-02 (Sektor 2 • Smart Tag !t1000e-02)</option>
                <option value="agent-03">AGENT-03 (Sektor 3 • Smart Tag !t1000e-03)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">{lang === "en" ? "Detected Person Label" : "Label Orang Terdeteksi"}</label>
              <input
                type="text"
                required
                value={cmLabel}
                onChange={(e) => setCmLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{lang === "en" ? "Operator Note" : "Catatan Tambahan"}</label>
              <textarea
                rows={2}
                value={cmNote}
                onChange={(e) => setCmNote(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              />
            </div>
            <button
              type="submit"
              disabled={creating}
              className="w-full py-2.5 rounded-lg font-semibold cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: "var(--color-brand-primary)",
                color: "var(--color-text-on-brand)",
              }}
            >
              {creating ? "..." : t(lang, "matchFlowBtn")}
            </button>
          </form>
        </div>
      )}

      {/* Detail Inspect Drawer */}
      {selected && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-end"
          onClick={() => setSelected(null)}
        >
          <aside
            className="w-full max-w-xl h-full border-l p-5 overflow-y-auto flex flex-col gap-4"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-lg">
                  {lang === "en" ? "Inspect Recording" : "Inspeksi Detail"} — {selected.event_id.toUpperCase()}
                </h3>
                <p className="text-xs font-mono-tabular" style={{ color: "var(--color-text-secondary)" }}>
                  {selected.camera_id.toUpperCase()} • {selected.created_at}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-1.5 rounded-lg border cursor-pointer"
                style={{ borderColor: "var(--color-border-default)" }}
              >
                <X size={16} />
              </button>
            </div>

            <video
              controls
              autoPlay
              poster={mediaUrl(`/api/events/${selected.event_id}/snapshot.jpg`)}
              className="w-full rounded-xl border bg-black aspect-video"
              style={{ borderColor: "var(--color-border-default)" }}
              src={mediaUrl(`/api/events/${selected.event_id}/clip.mp4`)}
            />

            <div className="flex flex-wrap gap-2 text-xs">
              <a
                href={mediaUrl(`/api/events/${selected.event_id}/snapshot.jpg`)}
                download={`${selected.event_id}.jpg`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium"
                style={{ borderColor: "var(--color-border-default)" }}
              >
                <Download size={14} /> JPG
              </a>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold cursor-pointer"
                style={{
                  borderColor: "var(--color-brand-primary)",
                  color: "var(--color-text-brand)",
                }}
              >
                <Printer size={14} /> {lang === "en" ? "Print" : "Cetak"}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteClip(selected.event_id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E56B5D]/60 text-[#F28B7E] font-semibold cursor-pointer ml-auto"
              >
                <Trash2 size={14} /> {lang === "en" ? "Delete" : "Hapus"}
              </button>
            </div>

            <div
              className="p-3 rounded-xl border text-xs grid grid-cols-2 gap-2 font-mono-tabular"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-subtle)",
              }}
            >
              <div>{lang === "en" ? "Class" : "Klasifikasi"}: <strong>{selected.iff_class}</strong></div>
              <div>Confidence: <strong>{Math.round(selected.confidence * 100)}%</strong></div>
              <div>{lang === "en" ? "Coord" : "Koordinat"}: <strong>{selected.lat.toFixed(5)}, {selected.lon.toFixed(5)}</strong></div>
              <div>Bodycam / Tag: <strong>{selected.nearby_agent_code || "-"} {selected.smart_tag_id ? `(${selected.smart_tag_id})` : ""}</strong></div>
              <div className="col-span-2 text-[#38BDF8]">
                Flow: {selected.pipeline_source || "BODYCAM → SMART_TAG → DRONE_A3"}
              </div>
            </div>

            <form onSubmit={handleSaveAudit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">{lang === "en" ? "Follow-up Status" : "Status Tindak Lanjut"}</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as ActionStatus)}
                  className="w-full px-3 py-2 rounded-lg border text-xs"
                  style={{
                    backgroundColor: "var(--color-bg-canvas)",
                    borderColor: "var(--color-border-default)",
                  }}
                >
                  <option value="BARU">BARU</option>
                  <option value="SEDANG_DITINDAK">SEDANG_DITINDAK</option>
                  <option value="SELESAI">SELESAI</option>
                  <option value="FALSE_POSITIVE">FALSE_POSITIVE</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{lang === "en" ? "Operator Note" : "Catatan Operator"}</label>
                <textarea
                  rows={3}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border text-xs"
                  style={{
                    backgroundColor: "var(--color-bg-canvas)",
                    borderColor: "var(--color-border-default)",
                  }}
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-lg font-semibold text-xs cursor-pointer"
                style={{
                  backgroundColor: "var(--color-brand-primary)",
                  color: "var(--color-text-on-brand)",
                }}
              >
                {saving ? "..." : lang === "en" ? "Save Changes" : "Simpan Perubahan"}
              </button>
            </form>
          </aside>
        </div>
      )}
    </AppShell>
  );
}
