"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Radio,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Video,
  VideoOff,
} from "lucide-react";
import { getStoredToken, resolveApiBase } from "@/lib/api";
import { useApp } from "@/components/AppProvider";

export default function PhoneCamPage() {
  const { lang, toggleLang } = useApp();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const frameTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const snapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webrtcLiveRef = useRef(false);

  const [slot, setSlot] = useState("agent-01");
  const [bridgeKey, setBridgeKey] = useState("");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [broadcasting, setBroadcasting] = useState(false);
  const [connMode, setConnMode] = useState<"idle" | "connecting" | "webrtc" | "relay">("idle");
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [framesSent, setFramesSent] = useState(0);
  const [frameDims, setFrameDims] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const s = params.get("slot");
    const k = params.get("k");
    if (s) setSlot(s);
    if (k) setBridgeKey(k);
  }, []);

  const authHeaders = useCallback((): Record<string, string> => {
    const tok = getStoredToken();
    return tok ? { Authorization: `Bearer ${tok}` } : {};
  }, []);

  const bridgeUrl = useCallback(
    (path: string, extraQs = "") => {
      const base = resolveApiBase();
      const kPart = bridgeKey ? `k=${encodeURIComponent(bridgeKey)}` : "";
      const qs = [kPart, extraQs].filter(Boolean).join("&");
      return `${base}${path}${qs ? `?${qs}` : ""}`;
    },
    [bridgeKey]
  );

  const stopBroadcast = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (frameTimerRef.current) {
      clearInterval(frameTimerRef.current);
      frameTimerRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    webrtcLiveRef.current = false;
    setBroadcasting(false);
    setConnMode("idle");
  }, []);

  useEffect(() => {
    return () => stopBroadcast();
  }, [stopBroadcast]);

  const startBroadcast = async () => {
    setErrMsg(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setErrMsg(
        "Browser HP memblokir akses kamera di HTTP non-localhost. Buka halaman ini lewat HTTPS (Cloudflare Tunnel) atau sambung kabel USB Android lalu jalankan adb reverse tcp:3010 tcp:3010 && adb reverse tcp:8010 tcp:8010 dan buka http://localhost:3010/phone-cam."
      );
      return;
    }

    stopBroadcast();
    setConnMode("connecting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: facing,
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setBroadcasting(true);

      // Reset WebRTC signaling buffer
      await fetch(bridgeUrl(`/api/cam-bridge/${slot}/signal`), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ role: "phone", type: "reset", k: bridgeKey || undefined }),
      }).catch(() => {});

      // Start WebRTC peer connection
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });
      pcRef.current = pc;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          webrtcLiveRef.current = true;
          setConnMode("webrtc");
        } else if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          webrtcLiveRef.current = false;
          setConnMode("relay");
        }
      };

      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        fetch(bridgeUrl(`/api/cam-bridge/${slot}/signal`), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({
            role: "phone",
            type: "candidate",
            payload: ev.candidate.toJSON(),
            k: bridgeKey || undefined,
          }),
        }).catch(() => {});
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await fetch(bridgeUrl(`/api/cam-bridge/${slot}/signal`), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          role: "phone",
          type: "offer",
          payload: offer.sdp,
          k: bridgeKey || undefined,
        }),
      });

      let sinceSeq = 0;
      pollTimerRef.current = setInterval(async () => {
        if (!pcRef.current) return;
        try {
          const r = await fetch(
            bridgeUrl(`/api/cam-bridge/${slot}/signal`, `role=phone&since=${sinceSeq}`),
            { headers: authHeaders() }
          );
          if (!r.ok) return;
          const data = (await r.json()) as {
            items: { seq: number; type: string; payload: unknown }[];
            last_seq: number;
          };
          sinceSeq = data.last_seq;
          for (const item of data.items) {
            if (item.type === "answer" && typeof item.payload === "string" && !pc.remoteDescription) {
              await pc.setRemoteDescription({ type: "answer", sdp: item.payload });
            } else if (item.type === "candidate" && item.payload) {
              await pc.addIceCandidate(new RTCIceCandidate(item.payload as RTCIceCandidateInit)).catch(() => {});
            }
          }
        } catch {
          // ignore transient poll error
        }
      }, 400);

      // Adaptive JPEG frame fallback (~8 FPS) while WebRTC isn't connected yet (works through any NAT/firewall)
      let busyPush = false;
      frameTimerRef.current = setInterval(async () => {
        if (webrtcLiveRef.current || busyPush) return;
        const v = videoRef.current;
        if (!v || v.readyState < 2 || v.videoWidth === 0) return;

        busyPush = true;
        try {
          let c = snapCanvasRef.current;
          if (!c) {
            c = document.createElement("canvas");
            snapCanvasRef.current = c;
          }
          const vw = v.videoWidth;
          const vh = v.videoHeight;
          const scale = Math.min(1, 720 / Math.max(vw, vh));
          const targetW = Math.max(2, Math.round((vw * scale) / 2) * 2);
          const targetH = Math.max(2, Math.round((vh * scale) / 2) * 2);
          if (c.width !== targetW || c.height !== targetH) {
            c.width = targetW;
            c.height = targetH;
          }
          setFrameDims(`${targetW}×${targetH}`);
          const ctx = c.getContext("2d");
          if (!ctx) return;
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const blob = await new Promise<Blob | null>((resolve) =>
            c!.toBlob((b) => resolve(b), "image/jpeg", 0.72)
          );
          if (!blob) return;
          const fd = new FormData();
          fd.append("frame", blob, "frame.jpg");
          const res = await fetch(bridgeUrl(`/api/cam-bridge/${slot}/frame`), {
            method: "POST",
            headers: authHeaders(),
            body: fd,
          });
          if (res.ok) {
            setFramesSent((n) => n + 1);
            if (!webrtcLiveRef.current) setConnMode("relay");
          }
        } catch {
          // ignore
        } finally {
          busyPush = false;
        }
      }, 125);
    } catch (err) {
      setErrMsg(
        err instanceof Error
          ? `Izin kamera ditolak / gagal: ${err.message}`
          : "Gagal mengakses kamera HP."
      );
      stopBroadcast();
    }
  };

  return (
    <div
      className="min-h-[100dvh] flex flex-col p-4 max-w-lg mx-auto gap-4"
      style={{ backgroundColor: "#071A22", color: "#F7FAFB" }}
    >
      <header className="flex items-center justify-between border-b border-[#193542] pb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#B8F21D] text-[#071A22] flex items-center justify-center">
            <Smartphone size={18} strokeWidth={2.2} />
          </div>
          <div>
            <h1 className="font-display font-bold text-base leading-tight">
              {lang === "en" ? "SOLU Phone Bodycam" : "SOLU Bodycam HP"}
            </h1>
            <p className="text-[11px] text-[#93A9B4]">
              {lang === "en"
                ? "Field Camera Bridge to Command Center"
                : "Bridge Kamera Lapangan ke Pusat Komando"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleLang}
            className="px-2 py-1 rounded-lg border border-[#233B46] bg-[#0B222C] text-[10px] font-mono-tabular font-semibold text-[#F7FAFB] cursor-pointer"
          >
            {lang === "id" ? "ID | en" : "id | EN"}
          </button>
          <span
            className="px-2.5 py-1 rounded-full text-[11px] font-mono-tabular font-semibold"
            style={{
              backgroundColor: broadcasting ? "rgba(52, 211, 153, 0.16)" : "rgba(147, 169, 180, 0.12)",
              color: broadcasting ? "#34D399" : "#93A9B4",
            }}
          >
            {connMode === "webrtc"
              ? "WEBRTC 30 FPS"
              : connMode === "relay"
              ? `RELAY ${frameDims || "LIVE"} (${framesSent})`
              : connMode === "connecting"
              ? lang === "en"
                ? "CONNECTING..."
                : "MENGHUBUNGKAN..."
              : lang === "en"
              ? "READY TO STREAM"
              : "SIAP SIARAN"}
          </span>
        </div>
      </header>

      {/* Slot & Camera Picker */}
      <div className="grid grid-cols-2 gap-2.5 text-xs">
        <div className="rounded-xl border border-[#193542] bg-[#0B222C] p-2.5">
          <label className="block text-[10px] uppercase tracking-wider text-[#93A9B4] mb-1">
            {lang === "en" ? "Target Bodycam Slot" : "Slot Bodycam Target"}
          </label>
          <select
            value={slot}
            disabled={broadcasting}
            onChange={(e) => setSlot(e.target.value)}
            className="w-full bg-[#071A22] border border-[#233B46] rounded-lg px-2.5 py-1.5 font-mono-tabular font-semibold"
          >
            <option value="agent-01">AGENT-01</option>
            <option value="agent-02">AGENT-02</option>
            <option value="agent-03">AGENT-03</option>
          </select>
        </div>

        <div className="rounded-xl border border-[#193542] bg-[#0B222C] p-2.5">
          <label className="block text-[10px] uppercase tracking-wider text-[#93A9B4] mb-1">
            {lang === "en" ? "Phone Camera Lens" : "Lensa Kamera HP"}
          </label>
          <button
            type="button"
            disabled={broadcasting}
            onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
            className="w-full bg-[#071A22] border border-[#233B46] rounded-lg px-2.5 py-1.5 font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} />
            {facing === "environment"
              ? lang === "en"
                ? "Rear Camera"
                : "Kamera Belakang"
              : lang === "en"
              ? "Front Camera"
              : "Kamera Depan"}
          </button>
        </div>
      </div>

      {/* Live Preview Viewport */}
      <div className="relative min-h-[260px] max-h-[55dvh] rounded-2xl overflow-hidden border border-[#233B46] bg-black flex items-center justify-center">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full max-h-[55dvh] object-contain"
        />
        {!broadcasting && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center px-6 text-xs text-[#93A9B4]">
            <Camera size={28} className="text-[#38BDF8]" />
            <span>
              {lang === "en"
                ? `Tap below to stream this phone camera directly into slot ${slot.toUpperCase()}.`
                : `Tekan tombol di bawah untuk memancarkan kamera HP ini langsung ke slot ${slot.toUpperCase()}.`}
            </span>
          </div>
        )}
        {broadcasting && (
          <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#7F1D1D]/90 border border-[#EF4444] text-[10px] font-mono-tabular font-bold text-[#FCA5A5] flex items-center gap-1.5">
            <Radio size={12} className="animate-pulse" />
            ON AIR → {slot.toUpperCase()}
          </div>
        )}
      </div>

      {errMsg && (
        <div className="rounded-xl border border-[#E56B5D] bg-[#E56B5D]/15 p-3 text-xs text-[#F28B7E] flex items-start gap-2">
          <ShieldAlert size={16} className="shrink-0 mt-0.5" />
          <span>{errMsg}</span>
        </div>
      )}

      {!bridgeKey && (
        <div className="rounded-xl border border-[#FBBF24]/50 bg-[#FBBF24]/10 p-3 text-xs text-[#FBBF24]">
          Buka tautan ini lewat QR Code / tombol <strong>HP</strong> di dashboard agar bridge key terisi otomatis (atau pastikan Anda sudah login).
        </div>
      )}

      {broadcasting ? (
        <button
          type="button"
          onClick={stopBroadcast}
          className="tactile-btn w-full py-3.5 rounded-xl bg-[#E56B5D] text-white font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          <VideoOff size={18} /> {lang === "en" ? "Stop Bodycam Stream" : "Hentikan Siaran Bodycam"}
        </button>
      ) : (
        <button
          type="button"
          onClick={startBroadcast}
          className="tactile-btn w-full py-3.5 rounded-xl bg-[#B8F21D] text-[#071A22] font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          <Video size={18} /> {lang === "en" ? `Start Stream to ${slot.toUpperCase()}` : `Mulai Siaran ke ${slot.toUpperCase()}`}
        </button>
      )}

      {broadcasting && (
        <div className="flex items-center justify-center gap-1.5 text-xs text-[#34D399]">
          <CheckCircle2 size={14} />
          <span>
            {lang === "en"
              ? "Phone camera is live at the SOLU Command Dashboard."
              : "Kamera HP aktif terkirim ke Dashboard Pusat SOLU."}
          </span>
        </div>
      )}
    </div>
  );
}
