"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Edit3,
  Eye,
  Link2,
  Plus,
  Search,
  Trash2,
  Unlink,
  Users,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { PaginationBar } from "@/components/PaginationBar";
import { TacticalMap } from "@/components/TacticalMap";
import { TacticalVideoFeed } from "@/components/TacticalVideoFeed";
import { API_BASE, apiFetch, getStoredToken, mediaUrl } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { LoraNode, PaginatedResponse, Personnel } from "@/lib/types";

export default function PersonnelPage() {
  const { lang, refreshSnapshot } = useApp();
  const [data, setData] = useState<PaginatedResponse<Personnel> | null>(null);
  const [loraNodes, setLoraNodes] = useState<LoraNode[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [search, setSearch] = useState("");
  const [teamFilter, setTeamFilter] = useState("ALL");
  const [bindingFilter, setBindingFilter] = useState("ALL");

  const [inspected, setInspected] = useState<Personnel | null>(null);
  const [historyPoints, setHistoryPoints] = useState<{ lat: number; lon: number }[]>([]);

  const [bindTarget, setBindTarget] = useState<Personnel | null>(null);
  const [selTag, setSelTag] = useState("");
  const [selCam, setSelCam] = useState("");
  const [bindErr, setBindErr] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [editingPerson, setEditingPerson] = useState<Personnel | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [formPerson, setFormPerson] = useState({
    code: "AGENT-07",
    nrp: "NRP-96010107",
    full_name: "",
    alias_name: "",
    blood_type: "O+",
    team_unit: "ALPHA",
    role_name: "PATROLI SEKTOR",
  });
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const qs = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize),
      team_unit: teamFilter,
      binding_status: bindingFilter,
      search,
    });
    const [persRes, loraRes] = await Promise.all([
      apiFetch<PaginatedResponse<Personnel>>(`/api/personnel?${qs.toString()}`),
      apiFetch<PaginatedResponse<LoraNode>>("/api/system/lora-nodes?page=1&page_size=50"),
    ]);
    setData(persRes);
    setLoraNodes(loraRes.items);
  }, [page, pageSize, teamFilter, bindingFilter, search]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setBindTarget(null);
        setShowCreate(false);
        setEditingPerson(null);
        setInspected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showMsg = (txt: string) => {
    setNotice(txt);
    setTimeout(() => setNotice(null), 3500);
  };

  const openInspector = async (p: Personnel) => {
    setInspected(p);
    try {
      const res = await apiFetch<{ points: { lat: number; lon: number }[] }>(`/api/personnel/${p.id}/history`);
      setHistoryPoints(res.points);
    } catch {
      setHistoryPoints([]);
    }
  };

  const openCreate = () => {
    const nextNum = String((data?.total ?? 6) + 1).padStart(2, "0");
    setEditingPerson(null);
    setFormPerson({
      code: `AGENT-${nextNum}`,
      nrp: `NRP-960101${nextNum}`,
      full_name: "",
      alias_name: "",
      blood_type: "O+",
      team_unit: "ALPHA",
      role_name: "PATROLI SEKTOR",
    });
    setAvatarFile(null);
    setShowCreate(true);
  };

  const openEdit = (p: Personnel) => {
    setEditingPerson(p);
    setFormPerson({
      code: p.code,
      nrp: p.nrp,
      full_name: p.full_name,
      alias_name: p.alias_name,
      blood_type: p.blood_type,
      team_unit: p.team_unit,
      role_name: p.role_name,
    });
    setAvatarFile(null);
    setShowCreate(true);
  };

  const openBind = (p: Personnel) => {
    setBindTarget(p);
    setSelTag(p.smart_tag_id || "");
    setSelCam(p.bodycam_stream_id || "");
    setBindErr(null);
  };

  const handleBindSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bindTarget || !selTag) return;
    setBindErr(null);
    try {
      const updated = await apiFetch<Personnel>(`/api/personnel/${bindTarget.id}/bind`, {
        method: "POST",
        body: JSON.stringify({
          smart_tag_id: selTag,
          bodycam_stream_id: selCam || null,
        }),
      });
      setBindTarget(null);
      if (inspected?.id === updated.id) setInspected(updated);
      await Promise.all([loadAll(), refreshSnapshot()]);
      showMsg(lang === "en" ? "Device pairing saved." : "Perangkat berhasil dipasangkan.");
    } catch (err) {
      setBindErr(err instanceof Error ? err.message : "Gagal memasangkan perangkat.");
    }
  };

  const handleUnbind = async (p: Personnel) => {
    const updated = await apiFetch<Personnel>(`/api/personnel/${p.id}/unbind`, { method: "POST" });
    if (inspected?.id === updated.id) setInspected(updated);
    await Promise.all([loadAll(), refreshSnapshot()]);
    showMsg(lang === "en" ? "Devices unbound." : "Pairing perangkat dilepas.");
  };

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingPerson) {
      const updated = await apiFetch<Personnel>(`/api/personnel/${editingPerson.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          full_name: formPerson.full_name,
          alias_name: formPerson.alias_name,
          nrp: formPerson.nrp,
          blood_type: formPerson.blood_type,
          team_unit: formPerson.team_unit,
          role_name: formPerson.role_name,
        }),
      });
      if (avatarFile) {
        const fd = new FormData();
        fd.append("file", avatarFile);
        const tok = getStoredToken();
        await fetch(`${API_BASE}/api/personnel/${updated.id}/avatar`, {
          method: "POST",
          headers: tok ? { Authorization: `Bearer ${tok}` } : {},
          body: fd,
        });
      }
      if (inspected?.id === updated.id) setInspected(updated);
      showMsg(lang === "en" ? "Personnel updated." : "Profil personel diperbarui.");
    } else {
      const created = await apiFetch<Personnel>("/api/personnel", {
        method: "POST",
        body: JSON.stringify(formPerson),
      });
      if (avatarFile) {
        const fd = new FormData();
        fd.append("file", avatarFile);
        const tok = getStoredToken();
        await fetch(`${API_BASE}/api/personnel/${created.id}/avatar`, {
          method: "POST",
          headers: tok ? { Authorization: `Bearer ${tok}` } : {},
          body: fd,
        });
      }
      showMsg(lang === "en" ? "Personnel added." : "Personel baru ditambahkan.");
    }
    setAvatarFile(null);
    setShowCreate(false);
    setEditingPerson(null);
    await Promise.all([loadAll(), refreshSnapshot()]);
  };

  const handleDeletePerson = async (p: Personnel) => {
    await apiFetch(`/api/personnel/${p.id}`, { method: "DELETE" });
    if (inspected?.id === p.id) setInspected(null);
    await Promise.all([loadAll(), refreshSnapshot()]);
    showMsg(lang === "en" ? "Personnel removed." : "Data personel dihapus.");
  };

  const boundCount = data?.items.filter((p) => p.binding_status === "TERIKAT").length ?? 0;

  return (
    <AppShell>
      <div className="p-4 md:p-5 space-y-4 max-w-[1600px] mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display font-bold text-2xl tracking-tight">
              {t(lang, "persTitle")}
            </h1>
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
              {t(lang, "persSubtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg font-semibold text-xs cursor-pointer"
            style={{
              backgroundColor: "var(--color-brand-primary)",
              color: "var(--color-text-on-brand)",
            }}
          >
            <Plus size={15} strokeWidth={2} /> {lang === "en" ? "Add Personnel" : "Tambah Personel"}
          </button>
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

        {/* Clean Telemetry Summary Strip */}
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs"
        >
          <div className="p-3 rounded-xl border" style={{ backgroundColor: "var(--color-bg-surface)", borderColor: "var(--color-border-default)" }}>
            <div style={{ color: "var(--color-text-secondary)" }}>{lang === "en" ? "Total Personnel" : "Total Personel"}</div>
            <div className="font-display font-bold text-lg mt-0.5 font-mono-tabular">{data?.total ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border" style={{ backgroundColor: "var(--color-bg-surface)", borderColor: "var(--color-border-default)" }}>
            <div style={{ color: "var(--color-text-secondary)" }}>{lang === "en" ? "Active Paired" : "Terikat Aktif"}</div>
            <div className="font-display font-bold text-lg mt-0.5 font-mono-tabular text-[#34D399]">{boundCount}</div>
          </div>
          <div className="p-3 rounded-xl border" style={{ backgroundColor: "var(--color-bg-surface)", borderColor: "var(--color-border-default)" }}>
            <div style={{ color: "var(--color-text-secondary)" }}>Smart Tag (T1000-E)</div>
            <div className="font-display font-bold text-lg mt-0.5 font-mono-tabular text-[#38BDF8]">
              {loraNodes.filter((n) => n.node_id.startsWith("!t")).length} unit
            </div>
          </div>
          <div className="p-3 rounded-xl border" style={{ backgroundColor: "var(--color-bg-surface)", borderColor: "var(--color-border-default)" }}>
            <div style={{ color: "var(--color-text-secondary)" }}>{lang === "en" ? "Bodycam Slots" : "Kanal Bodycam"}</div>
            <div className="font-display font-bold text-lg mt-0.5 font-mono-tabular">3 kanal</div>
          </div>
        </div>

        {/* Filter Bar */}
        <div
          className="p-3 rounded-xl border flex flex-wrap items-center gap-2"
          style={{
            backgroundColor: "var(--color-bg-surface)",
            borderColor: "var(--color-border-default)",
          }}
        >
          <div className="relative flex-1 min-w-[220px] max-w-xs">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: "var(--color-text-secondary)" }}
            />
            <input
              type="text"
              placeholder={lang === "en" ? "Search Name, ID, Tag..." : "Cari Nama, Kode, Smart Tag..."}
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
            value={teamFilter}
            onChange={(e) => {
              setTeamFilter(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer"
            style={{
              backgroundColor: "var(--color-bg-canvas)",
              borderColor: "var(--color-border-default)",
            }}
          >
            <option value="ALL">{lang === "en" ? "All Units" : "Semua Tim"}</option>
            <option value="ALPHA">ALPHA</option>
            <option value="BRAVO">BRAVO</option>
          </select>

          <select
            value={bindingFilter}
            onChange={(e) => {
              setBindingFilter(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer"
            style={{
              backgroundColor: "var(--color-bg-canvas)",
              borderColor: "var(--color-border-default)",
            }}
          >
            <option value="ALL">{lang === "en" ? "All Statuses" : "Semua Status"}</option>
            <option value="TERIKAT">TERIKAT</option>
            <option value="STANDBY">STANDBY</option>
            <option value="BELUM_TERIKAT">BELUM_TERIKAT</option>
          </select>
        </div>

        {/* Personnel Table */}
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
                  <th className="px-3 py-2.5">{lang === "en" ? "Personnel" : "Personel"}</th>
                  <th className="px-3 py-2.5">{lang === "en" ? "Unit & Role" : "Tim & Tugas"}</th>
                  <th className="px-3 py-2.5">Smart Tag</th>
                  <th className="px-3 py-2.5">Bodycam</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">{lang === "en" ? "Actions" : "Aksi"}</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: "var(--color-border-subtle)" }}>
                {data?.items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center">
                      <Users size={28} className="mx-auto mb-2 opacity-40" />
                      <span style={{ color: "var(--color-text-secondary)" }}>
                        {lang === "en" ? "No personnel found." : "Tidak ada personel ditemukan."}
                      </span>
                    </td>
                  </tr>
                ) : (
                  data?.items.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => openInspector(p)}
                      className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={mediaUrl(`/api/personnel/${p.id}/avatar.jpg`)}
                            alt={p.full_name}
                            className="w-8 h-8 rounded-lg object-cover border shrink-0"
                            style={{ borderColor: "var(--color-border-default)" }}
                          />
                          <div>
                            <div className="font-display font-bold whitespace-nowrap">{p.full_name}</div>
                            <div className="font-mono-tabular text-[11px] whitespace-nowrap" style={{ color: "var(--color-text-brand)" }}>
                              {p.code} • {p.alias_name}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold whitespace-nowrap">{p.team_unit}</div>
                        <div className="text-[11px] whitespace-nowrap" style={{ color: "var(--color-text-secondary)" }}>
                          {p.role_name}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono-tabular whitespace-nowrap">
                        {p.smart_tag_id ? (
                          <div>
                            <span className="text-[#34D399] font-semibold">{p.smart_tag_id}</span>
                            <div className="text-[10px]" style={{ color: "var(--color-text-secondary)" }}>
                              {p.battery_pct}% • {p.snr_db} dB
                            </div>
                          </div>
                        ) : (
                          <span style={{ color: "var(--color-text-secondary)" }}>—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono-tabular whitespace-nowrap">{p.bodycam_stream_id || "—"}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                          style={{
                            backgroundColor:
                              p.binding_status === "TERIKAT"
                                ? "var(--color-status-success-bg)"
                                : p.binding_status === "STANDBY"
                                ? "var(--color-status-warning-bg)"
                                : "var(--color-bg-surface-subtle)",
                            color:
                              p.binding_status === "TERIKAT"
                                ? "var(--color-status-success-text)"
                                : p.binding_status === "STANDBY"
                                ? "var(--color-status-warning-text)"
                                : "var(--color-text-secondary)",
                          }}
                        >
                          {p.binding_status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right space-x-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => openInspector(p)}
                          title="Detail"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer"
                          style={{ borderColor: "var(--color-border-default)" }}
                        >
                          <Eye size={12} /> Detail
                        </button>
                        <button
                          type="button"
                          onClick={() => openBind(p)}
                          title="Pairing"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer"
                          style={{
                            borderColor: "var(--color-border-default)",
                            color: "var(--color-text-brand)",
                          }}
                        >
                          <Link2 size={12} /> Pairing
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          title="Edit"
                          className="inline-flex items-center p-1.5 rounded border cursor-pointer"
                          style={{ borderColor: "var(--color-border-default)" }}
                        >
                          <Edit3 size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePerson(p)}
                          title="Delete"
                          className="inline-flex items-center p-1.5 rounded border border-[#E56B5D]/40 text-[#F28B7E] cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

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
            />
          )}
        </div>
      </div>

      {/* Rich Personnel & Device Detail Inspect Drawer */}
      {inspected && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-end"
          onClick={() => setInspected(null)}
        >
          <aside
            className="w-full max-w-xl h-full border-l p-5 overflow-y-auto space-y-4 text-xs"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={mediaUrl(`/api/personnel/${inspected.id}/avatar.jpg`)}
                  alt={inspected.full_name}
                  className="w-14 h-14 rounded-xl object-cover border"
                  style={{ borderColor: "var(--color-border-default)" }}
                />
                <div>
                  <h3 className="font-display font-bold text-lg">{inspected.full_name}</h3>
                  <div className="font-mono-tabular" style={{ color: "var(--color-text-secondary)" }}>
                    {inspected.code} • {inspected.nrp} • {inspected.blood_type}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspected(null)}
                className="p-1.5 rounded-lg border cursor-pointer"
                style={{ borderColor: "var(--color-border-default)" }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 font-mono-tabular">
              <div className="p-2.5 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                <div style={{ color: "var(--color-text-secondary)" }}>Smart Tag</div>
                <div className="font-bold text-[#34D399] mt-0.5">{inspected.smart_tag_id || "-"}</div>
              </div>
              <div className="p-2.5 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                <div style={{ color: "var(--color-text-secondary)" }}>{lang === "en" ? "Battery" : "Baterai"}</div>
                <div className="font-bold mt-0.5">{inspected.battery_pct}% ({inspected.snr_db} dB)</div>
              </div>
              <div className="p-2.5 rounded-lg border" style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-subtle)" }}>
                <div style={{ color: "var(--color-text-secondary)" }}>GPS</div>
                <div className="font-bold mt-0.5 truncate">{inspected.lat.toFixed(4)}, {inspected.lon.toFixed(4)}</div>
              </div>
            </div>

            {/* Bodycam Feed & Connect HP Bridge inside Detail Card */}
            {inspected.bodycam_stream_id && (
              <div className="space-y-1.5">
                <div className="font-semibold text-[#38BDF8]">
                  {lang === "en" ? "Live Bodycam & Phone Bridge" : "Video Bodycam & Tautkan Kamera HP"}
                </div>
                <TacticalVideoFeed
                  cameraId={inspected.bodycam_stream_id}
                  title={inspected.bodycam_stream_id.toUpperCase()}
                  agentName={inspected.full_name}
                  lat={inspected.lat}
                  lon={inspected.lon}
                />
              </div>
            )}

            {/* Mini Position Map */}
            <div className="h-56 rounded-xl overflow-hidden border" style={{ borderColor: "var(--color-border-default)" }}>
              <TacticalMap
                agents={[inspected]}
                breadcrumbs={
                  historyPoints.length > 0
                    ? { [inspected.id]: historyPoints.map((pt) => [pt.lon, pt.lat]) }
                    : undefined
                }
                compact
                focusCoord={{ lat: inspected.lat, lon: inspected.lon, seq: 1 }}
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t" style={{ borderColor: "var(--color-border-subtle)" }}>
              <button
                type="button"
                onClick={() => openBind(inspected)}
                className="px-3 py-2 rounded-lg font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: "var(--color-brand-primary)", color: "var(--color-text-on-brand)" }}
              >
                <Link2 size={14} /> {lang === "en" ? "Edit Pairing" : "Atur Pairing"}
              </button>
              {inspected.binding_status === "TERIKAT" && (
                <button
                  type="button"
                  onClick={() => handleUnbind(inspected)}
                  className="px-3 py-2 rounded-lg border font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  style={{ borderColor: "var(--color-border-default)" }}
                >
                  <Unlink size={14} /> Unbind
                </button>
              )}
              <button
                type="button"
                onClick={() => openEdit(inspected)}
                className="px-3 py-2 rounded-lg border font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                style={{ borderColor: "var(--color-border-default)" }}
              >
                <Edit3 size={14} /> Edit
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Bind Modal */}
      {bindTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setBindTarget(null)}
        >
          <form
            onSubmit={handleBindSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4 text-xs"
            style={{ backgroundColor: "var(--color-bg-surface)", borderColor: "var(--color-border-default)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">
                Pairing Perangkat — {bindTarget.code}
              </h3>
              <button type="button" onClick={() => setBindTarget(null)} className="cursor-pointer">
                <X size={16} />
              </button>
            </div>

            <div>
              <label className="block font-semibold mb-1">Smart Tag (SenseCAP T1000-E)</label>
              <select
                required
                value={selTag}
                onChange={(e) => setSelTag(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border font-mono-tabular"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              >
                <option value="">-- Pilih Smart Tag --</option>
                {loraNodes
                  .filter((n) => n.node_id.startsWith("!t"))
                  .map((n) => (
                    <option key={n.node_id} value={n.node_id}>
                      {n.node_id} ({n.battery_pct}%) {n.bound_agent_code ? `[${n.bound_agent_code}]` : "[Tersedia]"}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold mb-1">Kanal Bodycam</label>
              <select
                value={selCam}
                onChange={(e) => setSelCam(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border font-mono-tabular"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              >
                <option value="">-- Tanpa Bodycam --</option>
                <option value="agent-01">agent-01 (Sektor 1)</option>
                <option value="agent-02">agent-02 (Sektor 2)</option>
                <option value="agent-03">agent-03 (Sektor 3)</option>
              </select>
            </div>

            {bindErr && (
              <div className="p-2.5 rounded-lg border border-[#E56B5D] text-[#F28B7E] bg-[#E56B5D]/10">
                {bindErr}
              </div>
            )}

            <button
              type="submit"
              className="w-full py-2.5 rounded-lg font-semibold cursor-pointer"
              style={{ backgroundColor: "var(--color-brand-primary)", color: "var(--color-text-on-brand)" }}
            >
              {lang === "en" ? "Save Pairing" : "Simpan Pairing"}
            </button>
          </form>
        </div>
      )}

      {/* Create / Edit Personnel Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowCreate(false)}
        >
          <form
            onSubmit={handleSavePerson}
            className="w-full max-w-md rounded-2xl border p-5 space-y-3 text-xs"
            style={{ backgroundColor: "var(--color-bg-surface)", borderColor: "var(--color-border-default)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">
                {editingPerson
                  ? lang === "en"
                    ? `Edit ${editingPerson.code}`
                    : `Edit Profil ${editingPerson.code}`
                  : lang === "en"
                  ? "Add Personnel"
                  : "Tambah Personel Baru"}
              </h3>
              <button type="button" onClick={() => setShowCreate(false)} className="cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                disabled={!!editingPerson}
                placeholder="Kode (AGENT-07)"
                value={formPerson.code}
                onChange={(e) => setFormPerson((p) => ({ ...p, code: e.target.value }))}
                className="px-3 py-2 rounded-lg border font-mono-tabular disabled:opacity-50"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              />
              <input
                type="text"
                required
                placeholder="NRP"
                value={formPerson.nrp}
                onChange={(e) => setFormPerson((p) => ({ ...p, nrp: e.target.value }))}
                className="px-3 py-2 rounded-lg border font-mono-tabular"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              />
            </div>
            <input
              type="text"
              required
              placeholder={lang === "en" ? "Full Name" : "Nama Lengkap"}
              value={formPerson.full_name}
              onChange={(e) => setFormPerson((p) => ({ ...p, full_name: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border"
              style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                placeholder={lang === "en" ? "Callsign" : "Nama Samaran"}
                value={formPerson.alias_name}
                onChange={(e) => setFormPerson((p) => ({ ...p, alias_name: e.target.value }))}
                className="px-3 py-2 rounded-lg border"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              />
              <input
                type="text"
                placeholder="Gol. Darah"
                value={formPerson.blood_type}
                onChange={(e) => setFormPerson((p) => ({ ...p, blood_type: e.target.value }))}
                className="px-3 py-2 rounded-lg border"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={formPerson.team_unit}
                onChange={(e) => setFormPerson((p) => ({ ...p, team_unit: e.target.value }))}
                className="px-3 py-2 rounded-lg border"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              >
                <option value="ALPHA">TIM ALPHA</option>
                <option value="BRAVO">TIM BRAVO</option>
              </select>
              <input
                type="text"
                placeholder="Peran / Sektor"
                value={formPerson.role_name}
                onChange={(e) => setFormPerson((p) => ({ ...p, role_name: e.target.value }))}
                className="px-3 py-2 rounded-lg border"
                style={{ backgroundColor: "var(--color-bg-canvas)", borderColor: "var(--color-border-default)" }}
              />
            </div>
            <div>
              <label className="block font-semibold mb-1" style={{ color: "var(--color-text-secondary)" }}>
                {lang === "en" ? "Photo Avatar (Optional)" : "Foto Profil (Opsional)"}
              </label>
              <input
                type="file"
                accept="image/jpeg,image/png"
                onChange={(e) => setAvatarFile(e.target.files?.[0] ?? null)}
                className="w-full text-[11px]"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg font-semibold cursor-pointer"
              style={{ backgroundColor: "var(--color-brand-primary)", color: "var(--color-text-on-brand)" }}
            >
              {lang === "en" ? "Save Personnel" : "Simpan Data Personel"}
            </button>
          </form>
        </div>
      )}
    </AppShell>
  );
}
