"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Lock,
  Radio,
  ShieldCheck,
} from "lucide-react";
import { API_BASE, setAuthSession } from "@/lib/api";
import { useApp } from "@/components/AppProvider";

export default function LoginPage() {
  const router = useRouter();
  const { lang, toggleLang, refreshSnapshot } = useApp();
  const [callsign, setCallsign] = useState("CMD-ALPHA-01");
  const [password, setPassword] = useState("solu2026");
  const [operationName, setOperationName] = useState("OPS SWEEPING TEBET-01");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<{ status: string; services: Record<string, string> } | null>(null);
  const [healthErr, setHealthErr] = useState(false);

  useEffect(() => {
    fetch(`${API_BASE}/api/health`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => {
        setHealth(data);
        setHealthErr(false);
      })
      .catch(() => setHealthErr(true));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callsign,
          password,
          operation_name: operationName,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Callsign atau password operator tidak valid.");
      }
      const data = await res.json();
      setAuthSession(data.access_token, data.operator);
      await refreshSnapshot();
      router.replace("/");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal menghubungi server posko FastAPI."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4 md:p-8"
      style={{ backgroundColor: "var(--color-bg-canvas)" }}
    >
      <div
        className="w-full max-w-4xl grid md:grid-cols-12 rounded-2xl border overflow-hidden"
        style={{
          backgroundColor: "var(--color-bg-surface)",
          borderColor: "var(--color-border-default)",
          boxShadow: "var(--elevation-lg)",
        }}
      >
        {/* Left Operational Context Panel */}
        <div
          className="md:col-span-5 p-7 flex flex-col justify-between border-b md:border-b-0 md:border-r"
          style={{
            backgroundColor: "var(--color-bg-sidebar)",
            borderColor: "var(--color-border-subtle)",
          }}
        >
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <div
                className="w-10 h-10 rounded-lg flex items-center justify-center font-display font-bold text-base"
                style={{
                  backgroundColor: "var(--color-brand-primary)",
                  color: "var(--color-text-on-brand)",
                }}
              >
                SL
              </div>
              <div>
                <div className="font-display font-bold text-lg tracking-wide text-white">
                  SOLU
                </div>
                <div className="text-[11px] uppercase tracking-widest text-[#93A9B4]">
                  Reckon &amp; Sweeping Center
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <h1 className="font-display font-bold text-2xl leading-tight text-white">
                {lang === "en"
                  ? "Field Operations Command Gate"
                  : "Gerbang Komando Operasi Lapangan"}
              </h1>
              <p className="text-sm leading-relaxed text-[#93A9B4]">
                {lang === "en"
                  ? "Unified all-in-one operator console to monitor real-time IFF radius map, 3× RECODA bodycams, DJI Mini 3 drone, and SenseCAP T1000-E Smart Tags."
                  : "Satu sesi operator terpadu (*All-in-One*) untuk memantau peta IFF real-time, 3× bodycam RECODA, drone DJI Mini 3, dan Smart Tag SenseCAP T1000-E."}
              </p>
            </div>
          </div>

          {/* Pre-check Health Pills */}
          <div
            className="mt-8 p-4 rounded-xl border space-y-2.5"
            style={{
              backgroundColor: "rgba(13, 36, 46, 0.7)",
              borderColor: "#233B46",
            }}
          >
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="flex items-center gap-1.5 text-[#93A9B4]">
                <Activity size={14} strokeWidth={1.75} className="text-[#38BDF8]" />
                {lang === "en" ? "Command Infrastructure Check" : "Pre-Check Infrastruktur Posko"}
              </span>
              <span
                className="px-2 py-0.5 rounded-full text-[11px] font-mono-tabular"
                style={{
                  backgroundColor: healthErr
                    ? "var(--color-status-danger-bg)"
                    : "var(--color-status-success-bg)",
                  color: healthErr
                    ? "var(--color-status-danger-text)"
                    : "var(--color-status-success-text)",
                }}
              >
                {healthErr ? "BACKEND OFFLINE" : health ? "READY" : "CHECKING..."}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono-tabular text-[#93A9B4]">
              <div className="flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${health ? "bg-[#34D399]" : "bg-[#E56B5D]"}`} />
                FastAPI IFF
              </div>
              <div className="flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${health ? "bg-[#34D399]" : "bg-[#E56B5D]"}`} />
                go2rtc / Frigate
              </div>
              <div className="flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${health ? "bg-[#34D399]" : "bg-[#E56B5D]"}`} />
                EMQX + LoRa AS923-2
              </div>
              <div className="flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${health ? "bg-[#34D399]" : "bg-[#E56B5D]"}`} />
                Martin PMTiles
              </div>
            </div>
          </div>
        </div>

        {/* Right Login Form */}
        <div className="md:col-span-7 p-7 md:p-9 flex flex-col justify-center">
          <div className="mb-6 flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display font-bold text-2xl">
                {lang === "en" ? "Operator Authentication" : "Autentikasi Operator Posko"}
              </h2>
              <p className="text-xs mt-1 font-mono-tabular" style={{ color: "var(--color-text-secondary)" }}>
                {lang === "en"
                  ? "Single role COMMAND_OPERATOR • JWT session for FastAPI, go2rtc, and Frigate API."
                  : "Role tunggal COMMAND_OPERATOR • JWT session untuk FastAPI, go2rtc, dan Frigate API."}
              </p>
            </div>
            <button
              type="button"
              onClick={toggleLang}
              className="px-2.5 py-1 rounded-lg border text-[11px] font-mono-tabular font-semibold cursor-pointer shrink-0"
              style={{
                backgroundColor: "var(--color-bg-surface-elevated)",
                borderColor: "var(--color-border-default)",
                color: "var(--color-text-primary)",
              }}
            >
              {lang === "id" ? "ID | en" : "id | EN"}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: "var(--color-text-secondary)" }}>
                {lang === "en" ? "Operator Callsign" : "Callsign Operator"}
              </label>
              <div className="relative">
                <Radio
                  size={16}
                  strokeWidth={1.75}
                  className="absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: "var(--color-text-secondary)" }}
                />
                <input
                  type="text"
                  required
                  value={callsign}
                  onChange={(e) => setCallsign(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border text-sm font-mono-tabular"
                  style={{
                    backgroundColor: "var(--color-bg-surface-elevated)",
                    borderColor: "var(--color-border-default)",
                    color: "var(--color-text-primary)",
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: "var(--color-text-secondary)" }}>
                {lang === "en" ? "Command Access Key" : "Kunci Akses Posko"}
              </label>
              <div className="relative">
                <Lock
                  size={16}
                  strokeWidth={1.75}
                  className="absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: "var(--color-text-secondary)" }}
                />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border text-sm font-mono-tabular"
                  style={{
                    backgroundColor: "var(--color-bg-surface-elevated)",
                    borderColor: "var(--color-border-default)",
                    color: "var(--color-text-primary)",
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: "var(--color-text-secondary)" }}>
                {lang === "en" ? "Active Operation Session" : "Nama Sesi Operasi Aktif"}
              </label>
              <input
                type="text"
                value={operationName}
                onChange={(e) => setOperationName(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border text-sm font-mono-tabular"
                style={{
                  backgroundColor: "var(--color-bg-surface-elevated)",
                  borderColor: "var(--color-border-default)",
                  color: "var(--color-text-primary)",
                }}
              />
            </div>

            {error && (
              <div
                className="p-3 rounded-lg border flex items-center gap-2 text-xs font-medium"
                style={{
                  backgroundColor: "var(--color-status-danger-bg)",
                  borderColor: "var(--color-danger-solid)",
                  color: "var(--color-status-danger-text)",
                }}
              >
                <AlertCircle size={15} strokeWidth={1.75} className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="tactile-btn w-full py-2.5 px-4 rounded-lg font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: "var(--color-brand-primary)",
                color: "var(--color-text-on-brand)",
                boxShadow: "var(--glow-brand)",
              }}
            >
              <span>
                {submitting
                  ? lang === "en"
                    ? "Verifying Session..."
                    : "Memverifikasi Sesi..."
                  : lang === "en"
                  ? "Enter Command Center"
                  : "Masuk ke Posko Komando"}
              </span>
              <ArrowRight size={16} strokeWidth={2} />
            </button>

            <div
              className="text-[11px] font-mono-tabular pt-1"
              style={{ color: "var(--color-text-secondary)" }}
            >
              Demo Credentials: <strong>CMD-ALPHA-01</strong> / <strong>solu2026</strong>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
