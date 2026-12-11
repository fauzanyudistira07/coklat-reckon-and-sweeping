"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  Copy,
  Link2,
  Maximize2,
  Minimize2,
  PanelTop,
  Radio,
  Smartphone,
  Unplug,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import QRCode from "qrcode";
import { API_BASE, apiFetch, getStoredToken, mediaUrl, resolveApiBase } from "@/lib/api";
import type { IffDetection } from "@/lib/types";

interface TacticalVideoFeedProps {
  cameraId: string;
  title: string;
  subtitle?: string;
  agentName?: string;
  resolution?: string;
  bitrateKbps?: number;
  latencyMs?: number;
  online?: boolean;
  lat?: number;
  lon?: number;
  detections?: IffDetection[];
  interactiveBbox?: boolean;
  onSelectDetection?: (det: IffDetection) => void;
  onCaptureSnapshot?: (cameraId: string, snapshotDataUrl?: string) => void;
  onClipSaved?: (eventId: string) => void;
  onExpand?: () => void;
  compact?: boolean;
}

function drawCornerBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  lineWidth = 1.75
) {
  const c = Math.min(10, w * 0.25, h * 0.25);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x, y + c);
  ctx.lineTo(x, y);
  ctx.lineTo(x + c, y);
  ctx.moveTo(x + w - c, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + c);
  ctx.moveTo(x + w, y + h - c);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - c, y + h);
  ctx.moveTo(x + c, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.stroke();
}

function resolveBodycamSample(cameraId: string): string {
  if (cameraId === "agent-01") return "/api/streams/sample/bodycam-agent-01.mp4?v=sync2";
  if (cameraId === "agent-02") return "/api/streams/sample/bodycam-agent-02.mp4?v=sync2";
  if (cameraId === "agent-03") return "/api/streams/sample/bodycam-agent-03.mp4?v=sync2";
  if (cameraId === "drone-a3") return "/api/streams/sample/drone-corridor-patrol.mp4?v=sync2";
  return "/api/streams/sample/bodycam-agent-01.mp4?v=sync2";
}

interface BridgeStatusResp {
  slot: string;
  active: boolean;
  mode: "webrtc" | "mjpeg_push" | "lan_url" | null;
  last_seen_sec: number | null;
  lan_url: string | null;
}

export function TacticalVideoFeed({
  cameraId,
  title,
  subtitle = "RECODA 4G",
  agentName,
  resolution = "720p",
  bitrateKbps = 1850,
  latencyMs = 420,
  online = true,
  lat = -6.208742,
  lon = 106.845615,
  detections = [],
  interactiveBbox = false,
  onSelectDetection,
  onCaptureSnapshot,
  onClipSaved,
  onExpand,
  compact = false,
}: TacticalVideoFeedProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hpVideoRef = useRef<HTMLVideoElement | null>(null);
  const hpImgRef = useRef<HTMLImageElement | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recMetaRef = useRef<{ startMs: number; snapBlob: Blob | null } | null>(null);

  const [muted, setMuted] = useState(true);
  const [streamMode, setStreamMode] = useState<"live" | "hp" | "sim" | "mjpeg" | "whep">("live");
  const [liveSrc, setLiveSrc] = useState<string>("");
  const [hpMjpegSrc, setHpMjpegSrc] = useState<string>("");
  const [hpLanSrc, setHpLanSrc] = useState<string>("");
  const [hpMode, setHpMode] = useState<"webrtc" | "mjpeg_push" | "lan_url" | null>(null);
  const [hpWebrtcReady, setHpWebrtcReady] = useState(false);
  const [hpPortrait, setHpPortrait] = useState(false);

  const [whepStatus, setWhepStatus] = useState<"idle" | "connecting" | "live" | "unavailable">("idle");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recElapsed, setRecElapsed] = useState(0);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [recSeconds, setRecSeconds] = useState(
    () => 3092 + (cameraId.charCodeAt(cameraId.length - 1) || 0) * 11
  );

  // Connect-HP Modal State
  const [showHpModal, setShowHpModal] = useState(false);
  const [hpTab, setHpTab] = useState<"browser" | "app">("browser");
  const [bridgeKey, setBridgeKey] = useState("");
  const [lanIp, setLanIp] = useState("192.168.10.131");
  const [httpsPort, setHttpsPort] = useState(3443);
  const [originOverride, setOriginOverride] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [lanAppUrl, setLanAppUrl] = useState("http://192.168.10.45:8080/video");
  const [hpActionMsg, setHpActionMsg] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // Resolve sample MP4 URL strictly client-side
  useEffect(() => {
    if (!online || streamMode !== "live") {
      setLiveSrc("");
      return;
    }
    setLiveSrc(mediaUrl(resolveBodycamSample(cameraId)));
  }, [cameraId, online, streamMode]);

  // Poll Phone-to-Bodycam bridge status so dashboard automatically switches to HP LIVE when HP connects
  useEffect(() => {
    if (!online || cameraId.startsWith("drone")) return;
    let cancelled = false;
    const pollStatus = async () => {
      try {
        const st = await apiFetch<BridgeStatusResp>(`/api/cam-bridge/${cameraId}/status`);
        if (cancelled) return;
        if (st.active && st.mode) {
          setHpMode(st.mode);
          if (st.mode === "lan_url") {
            setHpLanSrc(mediaUrl(`/api/cam-bridge/${cameraId}/lan-relay`));
            setHpMjpegSrc("");
          } else {
            setHpMjpegSrc(mediaUrl(`/api/cam-bridge/${cameraId}/live.mjpeg`));
            setHpLanSrc("");
          }
          setStreamMode((prev) => (prev === "hp" ? prev : "hp"));
        } else {
          setHpMode(null);
          setHpWebrtcReady(false);
          setStreamMode((prev) => (prev === "hp" ? "live" : prev));
        }
      } catch {
        // ignore transient poll error
      }
    };
    void pollStatus();
    const timer = setInterval(() => void pollStatus(), 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [cameraId, online]);

  // WebRTC Viewer negotiation when Phone streams via /phone-cam
  const isHpBrowserActive = online && streamMode === "hp" && hpMode !== "lan_url";
  useEffect(() => {
    if (!isHpBrowserActive) {
      setHpWebrtcReady(false);
      return;
    }
    let cancelled = false;
    let pc: RTCPeerConnection | null = null;
    let sinceSeq = 0;

    const ensurePc = () => {
      if (pc) return pc;
      const nextPc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });
      nextPc.ontrack = (ev) => {
        if (hpVideoRef.current && ev.streams[0]) {
          hpVideoRef.current.srcObject = ev.streams[0];
          hpVideoRef.current.play().catch(() => {});
        }
      };
      nextPc.onconnectionstatechange = () => {
        if (
          nextPc.connectionState === "failed" ||
          nextPc.connectionState === "disconnected" ||
          nextPc.connectionState === "closed"
        ) {
          setHpWebrtcReady(false);
        }
      };
      nextPc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        apiFetch(`/api/cam-bridge/${cameraId}/signal`, {
          method: "POST",
          body: JSON.stringify({
            role: "viewer",
            type: "candidate",
            payload: ev.candidate.toJSON(),
          }),
        }).catch(() => {});
      };
      pc = nextPc;
      return nextPc;
    };

    const pollSignals = async () => {
      if (cancelled) return;
      try {
        const resp = await apiFetch<{
          items: { seq: number; type: string; payload: unknown }[];
          last_seq: number;
        }>(`/api/cam-bridge/${cameraId}/signal?role=viewer&since=${sinceSeq}`);
        sinceSeq = resp.last_seq;
        for (const item of resp.items) {
          if (item.type === "reset") {
            if (pc) {
              pc.close();
              pc = null;
            }
            setHpWebrtcReady(false);
          } else if (item.type === "offer" && typeof item.payload === "string") {
            if (pc) {
              pc.close();
              pc = null;
            }
            const peer = ensurePc();
            await peer.setRemoteDescription({ type: "offer", sdp: item.payload });
            const answer = await peer.createAnswer();
            await peer.setLocalDescription(answer);
            await apiFetch(`/api/cam-bridge/${cameraId}/signal`, {
              method: "POST",
              body: JSON.stringify({
                role: "viewer",
                type: "answer",
                payload: answer.sdp,
              }),
            });
          } else if (item.type === "candidate" && item.payload && pc) {
            await pc
              .addIceCandidate(new RTCIceCandidate(item.payload as RTCIceCandidateInit))
              .catch(() => {});
          }
        }
      } catch {
        // ignore
      }
    };

    void pollSignals();
    const timer = setInterval(() => void pollSignals(), 500);
    return () => {
      cancelled = true;
      clearInterval(timer);
      if (pc) pc.close();
      setHpWebrtcReady(false);
    };
  }, [cameraId, isHpBrowserActive]);

  // Open Connect-HP Modal & generate bridge session + QR code
  const openHpModal = async () => {
    setShowHpModal(true);
    setHpActionMsg(null);
    try {
      const [sess, net] = await Promise.all([
        apiFetch<{ bridge_key: string }>(`/api/cam-bridge/${cameraId}/session`, {
          method: "POST",
        }),
        apiFetch<{ lan_ip: string; frontend_port: number; https_port?: number }>("/api/system/network-info"),
      ]);
      setBridgeKey(sess.bridge_key);
      if (net.lan_ip) setLanIp(net.lan_ip);
      const hpPort = net.https_port || 3443;
      setHttpsPort(hpPort);
      if (!originOverride) {
        const curProto = window.location.protocol;
        const curHost = window.location.hostname;
        if (curProto === "https:") {
          setOriginOverride(window.location.origin);
        } else if (curHost === "localhost" || curHost === "127.0.0.1") {
          setOriginOverride("https://pastrol.tiraa.my.id");
        } else {
          setOriginOverride(`https://${curHost}:${hpPort}`);
        }
      }
    } catch {
      // fallback silently
    }
  };

  const phoneCamUrl = React.useMemo(() => {
    const base = (originOverride || `http://${lanIp}:3010`).replace(/\/+$/, "");
    const kPart = bridgeKey ? `&k=${encodeURIComponent(bridgeKey)}` : "";
    return `${base}/phone-cam?slot=${encodeURIComponent(cameraId)}${kPart}`;
  }, [originOverride, lanIp, bridgeKey, cameraId]);

  useEffect(() => {
    if (!showHpModal || !phoneCamUrl) return;
    QRCode.toDataURL(phoneCamUrl, {
      width: 220,
      margin: 2,
      color: { dark: "#071A22", light: "#F7FAFB" },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [showHpModal, phoneCamUrl]);

  const handleConnectLanApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setHpActionMsg(null);
    try {
      await apiFetch(`/api/cam-bridge/${cameraId}/lan-url`, {
        method: "POST",
        body: JSON.stringify({ url: lanAppUrl }),
      });
      setHpMode("lan_url");
      setHpLanSrc(mediaUrl(`/api/cam-bridge/${cameraId}/lan-relay`));
      setStreamMode("hp");
      setHpActionMsg("Stream kamera HP Wi-Fi berhasil dihubungkan.");
    } catch (err) {
      setHpActionMsg(err instanceof Error ? err.message : "Gagal menyambungkan URL kamera HP.");
    }
  };

  const handleDisconnectHp = async () => {
    await apiFetch(`/api/cam-bridge/${cameraId}`, { method: "DELETE" }).catch(() => {});
    setHpMode(null);
    setHpWebrtcReady(false);
    setHpMjpegSrc("");
    setHpLanSrc("");
    setStreamMode("live");
    setHpActionMsg("Kamera HP diputuskan. Kembali ke stream RECODA.");
  };

  // Fullscreen ESC & native listener
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen((prev) => (prev ? false : prev));
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsFullscreen(false);
        setShowHpModal(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const toggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    if (isFullscreen) {
      setIsFullscreen(false);
      if (document.fullscreenElement === el) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }
      return;
    }
    setIsFullscreen(true);
    if (typeof el.requestFullscreen === "function" && document.fullscreenEnabled) {
      try {
        await el.requestFullscreen();
      } catch {
        // CSS viewport fullscreen remains active seamlessly
      }
    }
  };

  // Real go2rtc WHEP WebRTC negotiation adapter
  useEffect(() => {
    if (streamMode !== "whep" || !online) return;
    let pc: RTCPeerConnection | null = null;
    let cancelled = false;
    const startWhep = async () => {
      setWhepStatus("connecting");
      try {
        pc = new RTCPeerConnection({
          iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
        });
        pc.addTransceiver("video", { direction: "recvonly" });
        pc.addTransceiver("audio", { direction: "recvonly" });
        pc.ontrack = (ev) => {
          if (videoRef.current && ev.streams[0]) {
            videoRef.current.srcObject = ev.streams[0];
            setWhepStatus("live");
          }
        };
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const go2rtcBase = process.env.NEXT_PUBLIC_GO2RTC_URL || "http://localhost:1984";
        const res = await fetch(
          `${go2rtcBase}/api/webrtc?src=${encodeURIComponent(cameraId)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/sdp" },
            body: offer.sdp || "",
          }
        );
        if (!res.ok) throw new Error("WHEP endpoint unreachable");
        const answerSdp = await res.text();
        if (!cancelled && pc) {
          await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
        }
      } catch {
        if (!cancelled) setWhepStatus("unavailable");
      }
    };
    startWhep();
    return () => {
      cancelled = true;
      if (pc) pc.close();
      setWhepStatus("idle");
    };
  }, [streamMode, cameraId, online]);

  // Simulation fallback canvas when user switches to "SIM"
  useEffect(() => {
    if (!online || streamMode !== "sim") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let frame = 0;
    const camSeed = cameraId.charCodeAt(cameraId.length - 1) || 1;

    const draw = () => {
      frame += 1;
      const w = canvas.width;
      const h = canvas.height;
      const walkY = Math.sin(frame * 0.11 + camSeed) * 2.5;
      const walkX = Math.cos(frame * 0.07 + camSeed) * 3.5;
      const hy = h * 0.43 + walkY;
      const vx = w * 0.5 + walkX;

      const sky = ctx.createLinearGradient(0, 0, 0, hy);
      sky.addColorStop(0, "#061118");
      sky.addColorStop(1, "#102533");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, hy);

      const ground = ctx.createLinearGradient(0, hy, 0, h);
      ground.addColorStop(0, "#0b1a23");
      ground.addColorStop(1, "#071219");
      ctx.fillStyle = ground;
      ctx.fillRect(0, hy, w, h - hy);

      ctx.fillStyle = "#0e202b";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(vx - 72, hy - 14);
      ctx.lineTo(vx - 72, hy + 26);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(w, 0);
      ctx.lineTo(vx + 72, hy - 14);
      ctx.lineTo(vx + 72, hy + 26);
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();

      drawCornerBox(ctx, 10, 10, w - 20, h - 20, "rgba(56, 189, 248, 0.22)");
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [cameraId, online, streamMode]);

  // Capture clean live frame from active Bodycam (<video> or HP <img>)
  const captureLiveFrameDataUrl = useCallback((): string | undefined => {
    const video = streamMode === "hp" && hpWebrtcReady ? hpVideoRef.current : videoRef.current;
    const img = hpImgRef.current;
    const simCanvas = canvasRef.current;
    try {
      const off = document.createElement("canvas");
      const octx = off.getContext("2d");
      if (!octx) return undefined;
      if ((streamMode === "live" || (streamMode === "hp" && hpWebrtcReady)) && video && video.readyState >= 2 && video.videoWidth > 0) {
        const sc = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
        off.width = Math.round(video.videoWidth * sc);
        off.height = Math.round(video.videoHeight * sc);
        octx.drawImage(video, 0, 0, off.width, off.height);
        return off.toDataURL("image/jpeg", 0.85);
      }
      if (streamMode === "hp" && img && img.complete && img.naturalWidth > 0) {
        const sc = Math.min(1, 720 / Math.max(img.naturalWidth, img.naturalHeight));
        off.width = Math.round(img.naturalWidth * sc);
        off.height = Math.round(img.naturalHeight * sc);
        octx.drawImage(img, 0, 0, off.width, off.height);
        return off.toDataURL("image/jpeg", 0.85);
      }
      if (streamMode === "sim" && simCanvas) {
        off.width = 640;
        off.height = 360;
        octx.drawImage(simCanvas, 0, 0, off.width, off.height);
        return off.toDataURL("image/jpeg", 0.85);
      }
    } catch {
      // ignore cross-origin fallback
    }
    return undefined;
  }, [streamMode, hpWebrtcReady]);

  // Stop & upload Bodycam clip to Galeri Bukti
  const stopBodycamRecording = useCallback(() => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    setIsRecording(false);
  }, []);

  const toggleBodycamRecording = useCallback(() => {
    if (isRecording) {
      stopBodycamRecording();
      return;
    }
    const activeVideo = streamMode === "hp" && hpWebrtcReady ? hpVideoRef.current : videoRef.current;
    const activeImg = hpImgRef.current;
    const hasVideo = Boolean(activeVideo && activeVideo.readyState >= 2);
    const hasImg = Boolean(streamMode === "hp" && activeImg && activeImg.complete && activeImg.naturalWidth > 0);
    if (!hasVideo && !hasImg) return;

    try {
      let rc = recCanvasRef.current;
      if (!rc) {
        rc = document.createElement("canvas");
        rc.width = 854;
        rc.height = 480;
        recCanvasRef.current = rc;
      }
      if (typeof rc.captureStream !== "function" || typeof MediaRecorder === "undefined") {
        return;
      }

      let snapBlob: Blob | null = null;
      const snapUrl = captureLiveFrameDataUrl();
      if (snapUrl && snapUrl.includes(",")) {
        const bin = atob(snapUrl.split(",")[1]);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        snapBlob = new Blob([arr], { type: "image/jpeg" });
      }

      const stream = rc.captureStream(15);
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
        ? "video/webm;codecs=vp8"
        : "video/webm";
      const recorder = new MediaRecorder(stream, { mimeType });
      recChunksRef.current = [];
      recMetaRef.current = { startMs: Date.now(), snapBlob };

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const meta = recMetaRef.current;
        const chunks = recChunksRef.current;
        recChunksRef.current = [];
        recMetaRef.current = null;
        if (!meta || chunks.length === 0) return;

        const blob = new Blob(chunks, { type: "video/webm" });
        const dur = Math.max(1, Math.round((Date.now() - meta.startMs) / 1000));
        const token = getStoredToken();
        if (!token || blob.size < 4000) return;

        setStatusNote("Mengunggah klip...");
        try {
          const base = resolveApiBase() || API_BASE;
          const fd = new FormData();
          fd.append("video", blob, `${cameraId}-patrol.webm`);
          if (meta.snapBlob) {
            fd.append("snapshot", meta.snapBlob, `${cameraId}-patrol.jpg`);
          }
          fd.append("target_tag", `${cameraId.toUpperCase()}-BODYCAM`);
          fd.append("camera_id", cameraId);
          fd.append("duration_sec", String(dur));
          fd.append("confidence", "0.95");
          fd.append("lat", String(lat));
          fd.append("lon", String(lon));
          fd.append(
            "note",
            `Rekaman Live Bodycam ${cameraId.toUpperCase()} (${dur} detik) di titik ${lat.toFixed(5)}, ${lon.toFixed(5)}.`
          );

          const res = await fetch(`${base}/api/evidence/target-clip`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: fd,
          });
          if (res.ok) {
            const saved = (await res.json()) as { event_id?: string };
            if (saved.event_id) {
              setStatusNote(`Tersimpan: ${saved.event_id}`);
              onClipSaved?.(saved.event_id);
              setTimeout(() => setStatusNote(null), 3500);
            }
          } else {
            setStatusNote(null);
          }
        } catch {
          setStatusNote(null);
        }
      };

      recorder.start(500);
      recorderRef.current = recorder;
      setRecElapsed(0);
      setIsRecording(true);

      recTimerRef.current = setInterval(() => {
        const v = streamMode === "hp" && hpWebrtcReady ? hpVideoRef.current : videoRef.current;
        const im = hpImgRef.current;
        const c = recCanvasRef.current;
        if (!c) return;
        const rctx = c.getContext("2d");
        if (!rctx) return;

        rctx.fillStyle = "#050E14";
        rctx.fillRect(0, 0, c.width, c.height);
        if (v && v.readyState >= 2 && v.videoWidth > 0) {
          const s = Math.min(c.width / v.videoWidth, c.height / v.videoHeight);
          const dw = v.videoWidth * s;
          const dh = v.videoHeight * s;
          rctx.drawImage(v, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
        } else if (streamMode === "hp" && im && im.complete && im.naturalWidth > 0) {
          const s = Math.min(c.width / im.naturalWidth, c.height / im.naturalHeight);
          const dw = im.naturalWidth * s;
          const dh = im.naturalHeight * s;
          rctx.drawImage(im, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
        } else {
          return;
        }

        const elapsed = recMetaRef.current
          ? Math.max(0, Math.floor((Date.now() - recMetaRef.current.startMs) / 1000))
          : 0;
        rctx.fillStyle = "rgba(7, 26, 34, 0.85)";
        rctx.fillRect(10, 10, 320, 22);
        rctx.fillStyle = "#34D399";
        rctx.font = "bold 11px monospace";
        rctx.fillText(
          `${streamMode === "hp" ? "HP BODYCAM" : "RECODA 4G"} • ${cameraId.toUpperCase()} • REC ${elapsed}s`,
          16,
          25
        );
        setRecElapsed(elapsed);
        if (elapsed >= 25) stopBodycamRecording();
      }, 66);
    } catch {
      // ignore
    }
  }, [isRecording, stopBodycamRecording, streamMode, hpWebrtcReady, captureLiveFrameDataUrl, cameraId, lat, lon, onClipSaved]);

  useEffect(() => {
    return () => stopBodycamRecording();
  }, [stopBodycamRecording]);

  const mm = String(Math.floor(recSeconds / 60) % 60).padStart(2, "0");
  const ss = String(recSeconds % 60).padStart(2, "0");
  const hh = String(Math.floor(recSeconds / 3600)).padStart(2, "0");

  const nextMode = () => {
    setStreamMode((m) =>
      m === "live" ? "sim" : m === "sim" ? "mjpeg" : m === "mjpeg" ? "whep" : "live"
    );
  };

  return (
    <div
      ref={stageRef}
      className={
        isFullscreen
          ? "fixed inset-0 z-[100] w-screen h-screen bg-[#071A22] flex flex-col overflow-hidden"
          : "rounded-lg border overflow-hidden flex flex-col"
      }
      style={
        isFullscreen
          ? undefined
          : {
              backgroundColor: "var(--color-bg-surface-elevated)",
              borderColor: "var(--color-border-default)",
            }
      }
    >
      {/* Top Feed Header */}
      <div
        className="px-2.5 py-1.5 flex items-center justify-between gap-2 border-b text-[11px] shrink-0"
        style={{
          backgroundColor: "var(--color-bg-surface-subtle)",
          borderColor: "var(--color-border-subtle)",
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{
              backgroundColor: online
                ? streamMode === "hp"
                  ? "#B8F21D"
                  : "var(--color-status-success-text)"
                : "var(--color-danger-solid)",
            }}
          />
          <span className="font-display font-semibold truncate">{title}</span>
          {agentName && (
            <span className="hidden sm:inline truncate text-[#93A9B4] font-medium">
              • {agentName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 font-mono-tabular text-[10px]">
          {(!compact || isFullscreen) && !cameraId.startsWith("drone") && (
            <button
              type="button"
              onClick={openHpModal}
              title="Hubungkan slot Bodycam ini ke Kamera HP"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border cursor-pointer"
              style={{
                backgroundColor: streamMode === "hp" ? "#064E3B" : "var(--color-bg-canvas)",
                borderColor: streamMode === "hp" ? "#34D399" : "var(--color-border-default)",
                color: streamMode === "hp" ? "#34D399" : "#38BDF8",
              }}
            >
              <Smartphone size={10} />
              <span>{streamMode === "hp" ? "HP ON" : "Kamera HP"}</span>
            </button>
          )}
          <span
            className="px-1.5 py-0.5 rounded font-semibold"
            style={{
              backgroundColor:
                streamMode === "hp"
                  ? "rgba(52, 211, 153, 0.16)"
                  : "var(--color-bg-canvas)",
              color:
                streamMode === "hp"
                  ? "#34D399"
                  : "var(--color-text-secondary)",
            }}
          >
            {streamMode === "hp" ? "HP LIVE" : "LIVE"}
          </span>
        </div>
      </div>

      {/* Video Surface */}
      <div
        className={`relative w-full bg-[#071A22] overflow-hidden ${
          isFullscreen
            ? "flex-1 min-h-0"
            : streamMode === "hp" && hpPortrait
            ? compact
              ? "aspect-[4/3]"
              : "aspect-[4/3] max-h-[70vh]"
            : compact
            ? "aspect-[16/9]"
            : "aspect-video"
        }`}
      >
        {!online ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-[#F28B7E]">
            <Radio size={24} strokeWidth={1.75} className="animate-pulse" />
            <span>Reconnecting 4G XL / go2rtc...</span>
          </div>
        ) : streamMode === "hp" ? (
          <div
            className="relative w-full h-full flex items-center justify-center"
            style={{
              background: "radial-gradient(circle at center, #0e2430 0%, #050E14 100%)",
            }}
          >
            {(hpMjpegSrc || hpLanSrc) && !hpWebrtcReady && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                ref={hpImgRef}
                src={hpLanSrc || hpMjpegSrc}
                alt={`HP Stream ${cameraId}`}
                onLoad={() => {
                  const im = hpImgRef.current;
                  if (im && im.naturalWidth > 0 && im.naturalHeight > 0) {
                    setHpPortrait(im.naturalHeight > im.naturalWidth);
                  }
                }}
                className="w-full h-full object-contain"
              />
            )}
            <video
              ref={hpVideoRef}
              autoPlay
              playsInline
              muted={muted}
              onLoadedData={() => {
                const hv = hpVideoRef.current;
                if (hv && hv.videoWidth > 0) {
                  setHpPortrait(hv.videoHeight > hv.videoWidth);
                  setHpWebrtcReady(true);
                }
              }}
              onPlaying={() => {
                const hv = hpVideoRef.current;
                if (hv && hv.videoWidth > 0) {
                  setHpPortrait(hv.videoHeight > hv.videoWidth);
                  setHpWebrtcReady(true);
                }
              }}
              onResize={() => {
                const hv = hpVideoRef.current;
                if (hv && hv.videoWidth > 0) {
                  setHpPortrait(hv.videoHeight > hv.videoWidth);
                }
              }}
              className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-200 ${
                hpWebrtcReady ? "opacity-100" : "opacity-0 pointer-events-none"
              }`}
            />
          </div>
        ) : streamMode === "live" ? (
          liveSrc ? (
            <video
              ref={videoRef}
              src={liveSrc}
              autoPlay
              loop
              playsInline
              muted={muted}
              crossOrigin="anonymous"
              className="w-full h-full object-cover"
            />
          ) : null
        ) : streamMode === "whep" ? (
          <div className="relative w-full h-full">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted={muted}
              className="w-full h-full object-cover"
            />
            {whepStatus !== "live" && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-4 text-center text-[11px] bg-[#071A22]/90">
                <Radio size={18} className="text-[#38BDF8]" />
                <span className="font-mono-tabular text-[#F7FAFB]">
                  {whepStatus === "connecting"
                    ? `Menghubungi go2rtc WHEP (${cameraId})...`
                    : "go2rtc (:1984) belum aktif — kembali ke LIVE atau MJPEG."}
                </span>
              </div>
            )}
          </div>
        ) : streamMode === "mjpeg" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={mediaUrl(`/api/streams/${cameraId}.mjpeg`)}
            alt={title}
            className="w-full h-full object-cover"
          />
        ) : (
          <canvas
            ref={canvasRef}
            width={compact ? 420 : 720}
            height={compact ? 236 : 405}
            className="w-full h-full object-cover block"
          />
        )}

        {/* Top-Left Watermark only in Fullscreen/Detail view */}
        {online && (!compact || isFullscreen) && (
          <div className="absolute top-2 left-2.5 flex items-center gap-2 pointer-events-none">
            <span className="px-1.5 py-0.5 rounded bg-[#071A22]/80 border border-[#233B46] text-[10px] font-mono-tabular text-[#F7FAFB]">
              {streamMode === "hp"
                ? hpWebrtcReady
                  ? "HP LIVE • WEBRTC"
                  : hpMode === "lan_url"
                  ? "HP LIVE • APP WIFI"
                  : "HP LIVE • RELAY"
                : subtitle}
            </span>
            {isRecording && (
              <span className="px-1.5 py-0.5 rounded bg-[#7F1D1D]/95 border border-[#EF4444] text-[10px] font-mono-tabular font-bold text-[#FCA5A5] animate-pulse">
                ● MEREKAM {recElapsed}s
              </span>
            )}
            {statusNote && (
              <span className="px-1.5 py-0.5 rounded bg-[#064E3B]/95 border border-[#34D399] text-[10px] font-mono-tabular text-[#34D399]">
                {statusNote}
              </span>
            )}
          </div>
        )}

        {/* Clickable Detection Hitboxes ONLY when explicit interactiveBbox passed */}
        {interactiveBbox &&
          detections.slice(0, 4).map((det) => (
            <button
              key={det.id}
              type="button"
              onClick={() => onSelectDetection?.(det)}
              title={`Klik untuk konfirmasi IFF (${det.frigate_event_id})`}
              className="absolute border border-dashed border-[#B8F21D] bg-[#B8F21D]/10 hover:bg-[#B8F21D]/25 cursor-pointer transition-colors"
              style={{
                left: `${(det.bbox?.[0] ?? 0.4) * 100}%`,
                top: `${(det.bbox?.[1] ?? 0.4) * 100}%`,
                width: "12%",
                height: "18%",
              }}
            />
          ))}

        {/* Bottom Overlay Bar (clean & minimal in compact 2x2 grid; full tools when expanded/fullscreen) */}
        <div className="absolute inset-x-0 bottom-0 px-2.5 py-1.5 bg-gradient-to-t from-[#071A22]/90 via-[#071A22]/45 to-transparent flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 font-mono-tabular text-white min-w-0">
            <span className="inline-flex items-center gap-1 text-[#F28B7E] font-semibold shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#E56B5D] animate-pulse" />
              REC
            </span>
            <span className="shrink-0 text-[10px] text-[#E2E8F0]">{hh}:{mm}:{ss}</span>
            {(!compact || isFullscreen) && (
              <span className="hidden xl:inline text-[#93A9B4] whitespace-nowrap truncate">
                {lat.toFixed(4)}, {lon.toFixed(4)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {(!compact || isFullscreen) && (streamMode === "live" || streamMode === "hp") && (
              <button
                type="button"
                onClick={toggleBodycamRecording}
                title={isRecording ? "Hentikan & Simpan ke Log Rekaman" : "Rekam Klip Bodycam ke Log Rekaman"}
                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold cursor-pointer"
                style={{
                  backgroundColor: isRecording ? "#7F1D1D" : "rgba(7, 26, 34, 0.85)",
                  borderColor: isRecording ? "#EF4444" : "#233B46",
                  color: isRecording ? "#FCA5A5" : "#F7FAFB",
                }}
              >
                <Video size={13} strokeWidth={1.75} />
                {isRecording ? `Stop (${recElapsed}s)` : "Rekam"}
              </button>
            )}
            {(!compact || isFullscreen) && (
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                title={muted ? "Aktifkan Audio" : "Bisukan Audio"}
                className="p-1 rounded bg-[#071A22]/80 text-[#F7FAFB] hover:text-[#B8F21D] cursor-pointer"
              >
                {muted ? <VolumeX size={13} strokeWidth={1.75} /> : <Volume2 size={13} strokeWidth={1.75} />}
              </button>
            )}
            {(!compact || isFullscreen) && onCaptureSnapshot && (
              <button
                type="button"
                onClick={() => onCaptureSnapshot(cameraId, captureLiveFrameDataUrl())}
                title="Ambil Foto ke Log Rekaman"
                className="p-1 rounded bg-[#B8F21D] text-[#071A22] hover:opacity-90 cursor-pointer"
              >
                <Camera size={13} strokeWidth={2} />
              </button>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Keluar Layar Penuh" : "Layar Penuh"}
              title={isFullscreen ? "Keluar Layar Penuh (Esc)" : "Layar Penuh"}
              className="p-1 rounded bg-[#071A22]/75 text-[#F7FAFB] hover:text-[#B8F21D] cursor-pointer"
            >
              {isFullscreen ? <Minimize2 size={13} strokeWidth={1.75} /> : <Maximize2 size={13} strokeWidth={1.75} />}
            </button>
          </div>
        </div>
      </div>

      {/* Connect Phone (HP) Modal */}
      {showHpModal && (
        <div
          className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowHpModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border p-4 space-y-3 text-xs"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
              boxShadow: "var(--elevation-lg)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-display font-bold text-sm">
                <Smartphone size={16} className="text-[#B8F21D]" />
                Hubungkan Kamera HP ke {title}
              </div>
              <button
                type="button"
                aria-label="Tutup dialog HP"
                onClick={() => setShowHpModal(false)}
                className="p-1.5 rounded-lg border cursor-pointer"
                style={{ borderColor: "var(--color-border-default)" }}
              >
                <X size={15} />
              </button>
            </div>

            <div className="flex gap-1.5 border-b pb-2" style={{ borderColor: "var(--color-border-subtle)" }}>
              <button
                type="button"
                onClick={() => setHpTab("browser")}
                className="px-3 py-1.5 rounded-lg font-semibold cursor-pointer"
                style={{
                  backgroundColor: hpTab === "browser" ? "var(--color-brand-primary)" : "var(--color-bg-surface-elevated)",
                  color: hpTab === "browser" ? "var(--color-text-on-brand)" : "var(--color-text-secondary)",
                }}
              >
                1. Browser HP (QR / USB / Tunnel)
              </button>
              <button
                type="button"
                onClick={() => setHpTab("app")}
                className="px-3 py-1.5 rounded-lg font-semibold cursor-pointer"
                style={{
                  backgroundColor: hpTab === "app" ? "var(--color-brand-primary)" : "var(--color-bg-surface-elevated)",
                  color: hpTab === "app" ? "var(--color-text-on-brand)" : "var(--color-text-secondary)",
                }}
              >
                2. App Wi-Fi (IP Webcam / DroidCam)
              </button>
            </div>

            {hpTab === "browser" ? (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row gap-3 items-center">
                  {qrDataUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={qrDataUrl}
                      alt="QR Kamera HP"
                      className="w-36 h-36 rounded-xl border p-1 bg-[#F7FAFB] shrink-0"
                      style={{ borderColor: "var(--color-border-default)" }}
                    />
                  )}
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="font-semibold text-[#F7FAFB]">
                      Buka link di HP Anda, lalu tekan &ldquo;Mulai Siaran&rdquo;:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setOriginOverride("https://pastrol.tiraa.my.id")}
                        className="px-2 py-1 rounded border text-[10px] font-semibold cursor-pointer border-[#B8F21D] text-[#B8F21D] bg-[#B8F21D]/10"
                      >
                        DNS Publik (pastrol.tiraa.my.id)
                      </button>
                      <button
                        type="button"
                        onClick={() => setOriginOverride(`https://${lanIp}:${httpsPort}`)}
                        className="px-2 py-1 rounded border text-[10px] font-semibold cursor-pointer border-[#34D399] text-[#34D399] bg-[#064E3B]/40"
                      >
                        Wi-Fi HTTPS ({lanIp}:{httpsPort})
                      </button>
                      <button
                        type="button"
                        onClick={() => setOriginOverride(`http://${lanIp}:3010`)}
                        className="px-2 py-1 rounded border text-[10px] cursor-pointer hover:border-[#B8F21D]"
                        style={{ borderColor: "var(--color-border-default)" }}
                      >
                        Wi-Fi HTTP ({lanIp}:3010)
                      </button>
                      <button
                        type="button"
                        onClick={() => setOriginOverride("http://localhost:3010")}
                        className="px-2 py-1 rounded border text-[10px] cursor-pointer hover:border-[#B8F21D]"
                        style={{ borderColor: "var(--color-border-default)" }}
                      >
                        USB ADB (localhost:3010)
                      </button>
                    </div>
                    <input
                      type="text"
                      value={originOverride}
                      onChange={(e) => setOriginOverride(e.target.value)}
                      placeholder="https://...trycloudflare.com atau http://localhost:3010"
                      className="w-full px-2.5 py-1.5 rounded-lg border font-mono-tabular text-[11px]"
                      style={{
                        backgroundColor: "var(--color-bg-canvas)",
                        borderColor: "var(--color-border-default)",
                      }}
                    />
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        readOnly
                        value={phoneCamUrl}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border font-mono-tabular text-[10px] truncate"
                        style={{
                          backgroundColor: "var(--color-bg-surface-elevated)",
                          borderColor: "var(--color-border-subtle)",
                          color: "#38BDF8",
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(phoneCamUrl).catch(() => {});
                          setCopiedUrl(true);
                          setTimeout(() => setCopiedUrl(false), 2000);
                        }}
                        className="px-2.5 py-1.5 rounded-lg border font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                        style={{ borderColor: "var(--color-border-default)" }}
                      >
                        {copiedUrl ? <Check size={12} className="text-[#34D399]" /> : <Copy size={12} />}
                        Salin
                      </button>
                    </div>
                  </div>
                </div>

                <div
                  className="p-2.5 rounded-xl border text-[11px] space-y-1"
                  style={{
                    backgroundColor: "var(--color-bg-canvas)",
                    borderColor: "var(--color-border-subtle)",
                    color: "var(--color-text-secondary)",
                  }}
                >
                  <div>
                    <strong className="text-[#34D399]">Akses Satu Jaringan Wi-Fi ({lanIp}):</strong>
                  </div>
                  <div>
                    • <strong>Kamera HP via HTTPS (Wi-Fi):</strong> scan QR untuk buka <code className="text-[#B8F21D]">https://{lanIp}:{httpsPort}</code> — jika muncul peringatan sertifikat lokal, ketuk <em>Lanjutan → Lanjutkan</em> sekali lalu izin kamera langsung aktif.
                  </div>
                  <div>
                    • <strong>Jika HP tidak bisa terhubung:</strong> izinkan port di firewall laptop via <code className="text-[#38BDF8]">sudo ufw allow {httpsPort},3010,8010/tcp</code>.
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleConnectLanApp} className="space-y-3">
                <p style={{ color: "var(--color-text-secondary)" }}>
                  Pakai aplikasi seperti <strong>IP Webcam</strong> atau <strong>DroidCam</strong> di HP yang satu Wi-Fi (tanpa butuh HTTPS), lalu masukkan URL stream MJPEG HP di bawah:
                </p>
                <div className="flex gap-2">
                  <input
                    type="url"
                    required
                    value={lanAppUrl}
                    onChange={(e) => setLanAppUrl(e.target.value)}
                    placeholder="http://192.168.10.45:8080/video"
                    className="flex-1 px-3 py-2 rounded-lg border font-mono-tabular"
                    style={{
                      backgroundColor: "var(--color-bg-canvas)",
                      borderColor: "var(--color-border-default)",
                    }}
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-lg font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    style={{
                      backgroundColor: "var(--color-brand-primary)",
                      color: "var(--color-text-on-brand)",
                    }}
                  >
                    <Link2 size={14} /> Hubungkan
                  </button>
                </div>
                <div className="text-[11px]" style={{ color: "var(--color-text-secondary)" }}>
                  Contoh: <code>http://IP-HP:8080/video</code> (IP Webcam) atau <code>http://IP-HP:4747/video</code> (DroidCam).
                </div>
              </form>
            )}

            {hpActionMsg && (
              <div className="px-3 py-2 rounded-lg bg-[#064E3B]/60 border border-[#34D399]/60 text-[#34D399]">
                {hpActionMsg}
              </div>
            )}

            {streamMode === "hp" && (
              <div className="flex justify-end pt-1 border-t" style={{ borderColor: "var(--color-border-subtle)" }}>
                <button
                  type="button"
                  onClick={handleDisconnectHp}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E56B5D] text-[#F28B7E] font-semibold cursor-pointer"
                >
                  <Unplug size={13} /> Putuskan Kamera HP &amp; Kembali ke RECODA
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
