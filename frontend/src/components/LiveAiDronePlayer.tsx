"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Hls from "hls.js";
import {
  Camera,
  Cpu,
  Download,
  Film,
  FolderOpen,
  Link2,
  LocateFixed,
  Maximize2,
  Minimize2,
  PanelTop,
  Radio,
  Sparkles,
  X,
} from "lucide-react";
import { API_BASE, apiFetch, getStoredToken, mediaUrl } from "@/lib/api";
import { getSharedCocoSsdModel } from "@/lib/cocoSsdSingleton";
import { useApp } from "@/components/AppProvider";
import type { DroneTelemetry, IffDetection, Personnel } from "@/lib/types";

type SourcePreset =
  | "sample-corridor"
  | "sample-street"
  | "sample-crowd"
  | "sample-overhead"
  | "custom-url"
  | "local-file";

interface DetectedObj {
  class: string;
  score: number;
  bbox: [number, number, number, number]; // [x, y, w, h] in video pixels
}

type TrackRole = "UNDERCOVER" | "TARGET_LOCK" | "CIVILIAN";

interface TrackedPerson {
  trackId: number;
  bbox: [number, number, number, number];
  vx: number;
  vy: number;
  score: number;
  missed: number;
  age: number;
  role: TrackRole;
  agent?: Personnel;
  targetTag?: string;
}

interface RecordedTargetClip {
  id: string;
  eventId?: string;
  targetTag: string;
  durationSec: number;
  url: string;
  thumbUrl?: string;
  createdAt: string;
}

interface LiveAiDronePlayerProps {
  compact?: boolean;
  onDetectionLogged?: (det: IffDetection) => void;
  onExpand?: () => void;
  defaultSource?: SourcePreset;
}

type Keyframe = [number, number, number, number, number]; // [t_sec, cx, cy, w, h] normalized

interface FixedCorridorDef {
  id: string;
  role: "UNDERCOVER" | "TARGET_LOCK";
  labelCompact: string;
  labelFull: string;
  tagName: string;
  agentCode?: string;
  smartTagId?: string;
  keyframes: Keyframe[];
}

// Verified pixel-locked paths directly mapped to specific individuals in drone-corridor-patrol.mp4
const FIXED_CORRIDOR_TRACKS: FixedCorridorDef[] = [
  {
    id: "ELANG-01",
    role: "UNDERCOVER",
    labelCompact: "✓ ELANG-01 [FIX]",
    labelFull: "✓ ANGGOTA MENYAMAR • ELANG-01 (!t1000e-01)",
    tagName: "ELANG-01",
    agentCode: "AGENT-01",
    smartTagId: "!t1000e-01",
    keyframes: [
      [7.5, 0.08, 0.80, 0.065, 0.24],
      [9.0, 0.165, 0.72, 0.060, 0.24],
      [12.0, 0.355, 0.52, 0.055, 0.21],
      [15.0, 0.495, 0.38, 0.046, 0.19],
      [18.0, 0.590, 0.27, 0.040, 0.16],
      [21.0, 0.665, 0.19, 0.038, 0.15],
      [24.0, 0.722, 0.12, 0.036, 0.13],
      [27.0, 0.768, 0.07, 0.034, 0.11],
    ],
  },
  {
    id: "ELANG-02",
    role: "UNDERCOVER",
    labelCompact: "✓ ELANG-02 [FIX]",
    labelFull: "✓ ANGGOTA MENYAMAR • ELANG-02 (!t1000e-02)",
    tagName: "ELANG-02",
    agentCode: "AGENT-02",
    smartTagId: "!t1000e-02",
    keyframes: [
      [0.0, 0.585, 0.60, 0.055, 0.19],
      [3.0, 0.672, 0.42, 0.050, 0.17],
      [6.0, 0.732, 0.30, 0.045, 0.15],
      [9.0, 0.785, 0.21, 0.042, 0.14],
      [12.0, 0.825, 0.14, 0.038, 0.12],
      [15.0, 0.852, 0.08, 0.035, 0.11],
    ],
  },
  {
    id: "RAJAWALI-03",
    role: "UNDERCOVER",
    labelCompact: "✓ RAJAWALI-03 [FIX]",
    labelFull: "✓ ANGGOTA MENYAMAR • RAJAWALI-03 (!t1000e-03)",
    tagName: "RAJAWALI-03",
    agentCode: "AGENT-03",
    smartTagId: "!t1000e-03",
    keyframes: [
      [21.5, 0.795, 0.21, 0.038, 0.14],
      [24.0, 0.745, 0.28, 0.040, 0.15],
      [27.0, 0.668, 0.41, 0.045, 0.18],
      [30.0, 0.620, 0.61, 0.052, 0.23],
      [33.0, 0.585, 0.88, 0.072, 0.22],
      [34.5, 0.570, 0.96, 0.075, 0.18],
    ],
  },
  {
    id: "BAYANGAN-01",
    role: "TARGET_LOCK",
    labelCompact: "◎ REC BAYANGAN-01",
    labelFull: "◎ IKUTI & REKAM • TARGET BAYANGAN-01",
    tagName: "BAYANGAN-01",
    keyframes: [
      [5.5, 0.025, 0.73, 0.045, 0.20],
      [6.0, 0.038, 0.71, 0.045, 0.20],
      [9.0, 0.302, 0.56, 0.045, 0.19],
      [12.0, 0.472, 0.42, 0.045, 0.17],
      [15.0, 0.595, 0.32, 0.038, 0.15],
      [18.0, 0.682, 0.23, 0.036, 0.14],
      [21.0, 0.752, 0.17, 0.035, 0.13],
    ],
  },
  {
    id: "KORIDOR-02",
    role: "TARGET_LOCK",
    labelCompact: "◎ REC KORIDOR-02",
    labelFull: "◎ IKUTI & REKAM • TARGET KORIDOR-02",
    tagName: "KORIDOR-02",
    keyframes: [
      [21.5, 0.375, 0.88, 0.062, 0.19],
      [24.0, 0.585, 0.64, 0.055, 0.22],
      [27.0, 0.738, 0.42, 0.048, 0.19],
      [30.0, 0.868, 0.29, 0.042, 0.16],
      [33.0, 0.928, 0.20, 0.038, 0.14],
      [34.5, 0.955, 0.17, 0.036, 0.13],
    ],
  },
];

function interpolateKeyframe(
  kfs: Keyframe[],
  t: number,
  vw: number,
  vh: number
): [number, number, number, number] | null {
  if (t < kfs[0][0] || t > kfs[kfs.length - 1][0]) return null;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (t >= a[0] && t <= b[0]) {
      const f = (t - a[0]) / Math.max(0.001, b[0] - a[0]);
      const cx = (a[1] + (b[1] - a[1]) * f) * vw;
      const cy = (a[2] + (b[2] - a[2]) * f) * vh;
      const w = (a[3] + (b[3] - a[3]) * f) * vw;
      const h = (a[4] + (b[4] - a[4]) * f) * vh;
      return [cx - w / 2, cy - h / 2, w, h];
    }
  }
  return null;
}

function computeIoU(
  a: [number, number, number, number],
  b: [number, number, number, number]
): number {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

function projectAgentToFovAnchor(
  agent: Personnel,
  drone: DroneTelemetry | null | undefined,
  fallbackIdx: number
): [number, number] {
  if (!drone) {
    return fallbackIdx === 0 ? [0.54, 0.56] : [0.38, 0.36];
  }
  const dLatM = (agent.lat - drone.lat) * 111320;
  const dLonM =
    (agent.lon - drone.lon) *
    (111320 * Math.cos((drone.lat * Math.PI) / 180));
  const distM = Math.hypot(dLatM, dLonM);
  const bearingDeg = ((Math.atan2(dLonM, dLatM) * 180) / Math.PI + 360) % 360;
  const fovCenterDeg = drone.gimbal_yaw_deg || drone.heading_deg || 55;
  const angleDiff = ((bearingDeg - fovCenterDeg + 540) % 360) - 180;
  const nx = Math.max(0.18, Math.min(0.82, 0.5 + angleDiff / 46));
  const ny = Math.max(0.2, Math.min(0.8, 1 - (distM - 35) / 145));
  return [nx, ny];
}

export function LiveAiDronePlayer({
  compact = false,
  onDetectionLogged,
  onExpand,
  defaultSource = "sample-corridor",
}: LiveAiDronePlayerProps) {
  const { snapshot } = useApp();
  const drone = snapshot?.drone;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const ptzStageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const modelRef = useRef<any>(null);
  const lastLogRef = useRef<number>(0);
  const latestPersonRef = useRef<DetectedObj | null>(null);
  const tracksRef = useRef<TrackedPerson[]>([]);
  const ambientPredsRef = useRef<{ persons: DetectedObj[]; others: DetectedObj[] }>({
    persons: [],
    others: [],
  });
  const manualTargetIdRef = useRef<number | null>(null);
  const nextTrackIdRef = useRef<number>(1);
  const lastVideoTimeRef = useRef<number>(0);
  const activeRecTargetTagRef = useRef<string | null>(null);
  const activeTargetDetRef = useRef<DetectedObj | null>(null);
  const uploadedTagsCooldownRef = useRef<Record<string, number>>({});

  // MediaRecorder state & composited canvas refs for Auto-Record Target
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recActiveMetaRef = useRef<{
    tag: string;
    startMs: number;
    thumb?: string;
    thumbBlob?: Blob | null;
    forceUpload?: boolean;
  } | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [followTarget, setFollowTarget] = useState(true);
  const [autoRecordTarget, setAutoRecordTarget] = useState(true);
  const [ptz, setPtz] = useState({ panX: 0, panY: 0, zoom: 1 });
  const ptzRef = useRef({ panX: 0, panY: 0, zoom: 1 });
  const [activeTargetTag, setActiveTargetTag] = useState<string | null>(null);
  const [isRecordingTarget, setIsRecordingTarget] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recordedClips, setRecordedClips] = useState<RecordedTargetClip[]>([]);
  const [showClipsModal, setShowClipsModal] = useState(false);
  const [selectedClip, setSelectedClip] = useState<RecordedTargetClip | null>(null);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        // Only exit if user pressed Esc out of native fullscreen
        setIsFullscreen((prev) => (prev ? false : prev));
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsFullscreen(false);
        setShowClipsModal(false);
        setSelectedClip(null);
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
    // Activate viewport fullscreen immediately (works in webviews & browsers alike)
    setIsFullscreen(true);
    if (typeof el.requestFullscreen === "function" && document.fullscreenEnabled) {
      try {
        await el.requestFullscreen();
      } catch {
        // keep CSS fixed-viewport fullscreen active seamlessly
      }
    }
  };

  const uploadTargetClipToEvidence = useCallback(
    async (
      clipId: string,
      blob: Blob,
      tag: string,
      durationSec: number,
      thumbBlob?: Blob | null
    ) => {
      const token = getStoredToken();
      if (!token || blob.size < 4000) return;
      try {
        const fd = new FormData();
        fd.append("video", blob, `${tag.replace(/[^a-zA-Z0-9_-]/g, "_")}.webm`);
        if (thumbBlob && thumbBlob.size > 128) {
          fd.append("snapshot", thumbBlob, `${tag.replace(/[^a-zA-Z0-9_-]/g, "_")}.jpg`);
        }
        fd.append("target_tag", tag);
        fd.append("camera_id", "drone-a3");
        fd.append("duration_sec", String(durationSec));
        fd.append("confidence", "0.94");
        fd.append(
          "note",
          `Auto-Rekam Target ${tag} (${durationSec} detik) saat melintas di kamera DRONE-A3.`
        );

        const res = await fetch(`${API_BASE}/api/evidence/target-clip`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        });
        if (!res.ok) return;
        const saved = (await res.json()) as { event_id?: string };
        if (saved.event_id) {
          setRecordedClips((prev) =>
            prev.map((c) => (c.id === clipId ? { ...c, eventId: saved.event_id } : c))
          );
          setLastLoggedMsg(`Tersimpan ke Galeri Bukti (${saved.event_id})`);
          setTimeout(() => setLastLoggedMsg(null), 3500);
        }
      } catch {
        // ignore network hiccup on background upload
      }
    },
    []
  );

  // Start composited MediaRecorder capturing Video + AI Bounding Boxes + PTZ follow
  const stopTargetRecording = useCallback(() => {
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
    setIsRecordingTarget(false);
  }, []);

  const startTargetRecording = useCallback(
    (targetTag: string, thumbUrl?: string, thumbBlob?: Blob | null) => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || recorderRef.current) return;
      try {
        let recCanvas = recCanvasRef.current;
        if (!recCanvas) {
          recCanvas = document.createElement("canvas");
          recCanvas.width = 854;
          recCanvas.height = 480;
          recCanvasRef.current = recCanvas;
        }
        if (typeof recCanvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
          return;
        }

        const stream = recCanvas.captureStream(15);
        const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
          ? "video/webm;codecs=vp8"
          : "video/webm";
        const recorder = new MediaRecorder(stream, { mimeType });
        recChunksRef.current = [];
        recActiveMetaRef.current = {
          tag: targetTag,
          startMs: Date.now(),
          thumb: thumbUrl,
          thumbBlob,
        };

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) recChunksRef.current.push(ev.data);
        };

        recorder.onstop = () => {
          const meta = recActiveMetaRef.current;
          if (recChunksRef.current.length > 0 && meta) {
            const blob = new Blob(recChunksRef.current, { type: "video/webm" });
            const url = URL.createObjectURL(blob);
            const dur = Math.max(1, Math.round((Date.now() - meta.startMs) / 1000));
            const clipId = `rec-${Date.now().toString().slice(-6)}`;
            const clip: RecordedTargetClip = {
              id: clipId,
              targetTag: meta.tag,
              durationSec: dur,
              url,
              thumbUrl: meta.thumb,
              createdAt: new Date().toLocaleTimeString("id-ID", { hour12: false }),
            };
            setRecordedClips((prev) => [clip, ...prev].slice(0, 12));

            const nowMs = Date.now();
            const lastUp = uploadedTagsCooldownRef.current[meta.tag] ?? 0;
            if (meta.forceUpload || nowMs - lastUp >= 22000) {
              uploadedTagsCooldownRef.current[meta.tag] = nowMs;
              void uploadTargetClipToEvidence(clipId, blob, meta.tag, dur, meta.thumbBlob);
            }
          }
          recChunksRef.current = [];
          recActiveMetaRef.current = null;
        };

      recorder.start(500);
      recorderRef.current = recorder;
      setRecSeconds(0);
      setIsRecordingTarget(true);

      recTimerRef.current = setInterval(() => {
        const v = videoRef.current;
        const ov = overlayRef.current;
        const rc = recCanvasRef.current;
        if (!v || !rc || v.readyState < 2) return;
        const rctx = rc.getContext("2d");
        if (!rctx) return;

        const { panX, panY, zoom } = ptzRef.current;
        rctx.save();
        rctx.fillStyle = "#071A22";
        rctx.fillRect(0, 0, rc.width, rc.height);
        rctx.translate(rc.width / 2 + (panX / 100) * rc.width, rc.height / 2 + (panY / 100) * rc.height);
        rctx.scale(zoom, zoom);
        rctx.translate(-rc.width / 2, -rc.height / 2);
        rctx.drawImage(v, 0, 0, rc.width, rc.height);
        if (ov && ov.width > 0) {
          rctx.drawImage(ov, 0, 0, rc.width, rc.height);
        }
        rctx.restore();

        // Burn clean recording timestamp HUD onto captured clip
        rctx.fillStyle = "rgba(7, 26, 34, 0.82)";
        rctx.fillRect(10, 10, 290, 22);
        rctx.fillStyle = "#F28B7E";
        rctx.font = "bold 11px monospace";
        const elapsed = recActiveMetaRef.current
          ? Math.max(0, Math.floor((Date.now() - recActiveMetaRef.current.startMs) / 1000))
          : 0;
        rctx.fillText(`REC AUTO-TRACK • ${targetTag} • ${elapsed}s`, 16, 25);
        setRecSeconds(elapsed);

        if (elapsed >= 28) {
          stopTargetRecording();
        }
      }, 66);
    } catch {
      // ignore if MediaRecorder not permitted in headless sandbox
    }
  }, [stopTargetRecording, uploadTargetClipToEvidence]);

  useEffect(() => {
    return () => {
      stopTargetRecording();
    };
  }, [stopTargetRecording]);

  // Agents actively inside the Drone's observed corridor (AGENT-01 & AGENT-02)
  const boundAgents = React.useMemo(
    () => (snapshot?.agents ?? []).filter((a) => a.binding_status === "TERIKAT").slice(0, 2),
    [snapshot?.agents]
  );

  const [sourcePreset, setSourcePreset] = useState<SourcePreset>(defaultSource);
  const [customUrl, setCustomUrl] = useState("");
  const [appliedUrl, setAppliedUrl] = useState("");
  const [localBlobUrl, setLocalBlobUrl] = useState<string | null>(null);

  const [aiEnabled, setAiEnabled] = useState(true);
  const [showUndercoverIff, setShowUndercoverIff] = useState(true);
  const [autoLogIff, setAutoLogIff] = useState(false);
  const [modelStatus, setModelStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [streamErr, setStreamErr] = useState<string | null>(null);
  const [counts, setCounts] = useState({ person: 0, undercover: 0, civilian: 0, other: 0 });
  const [lastLoggedMsg, setLastLoggedMsg] = useState<string | null>(null);

  // Resolve active stream URL
  const getActiveSrc = useCallback(() => {
    if (sourcePreset === "sample-corridor") {
      return mediaUrl("/api/streams/sample/drone-corridor-patrol.mp4?v=sync2");
    }
    if (sourcePreset === "sample-crowd") {
      return mediaUrl("/api/streams/sample/drone-crowd-patrol.mp4");
    }
    if (sourcePreset === "sample-overhead") {
      return mediaUrl("/api/streams/sample/people-detection.mp4");
    }
    if (sourcePreset === "sample-street") {
      return mediaUrl("/api/streams/sample/street-pedestrian.mp4");
    }
    if (sourcePreset === "local-file") {
      return localBlobUrl || "";
    }
    if (sourcePreset === "custom-url" && appliedUrl) {
      const clean = appliedUrl.trim();
      const token = getStoredToken() || "";
      if (clean.split("?")[0].toLowerCase().endsWith(".m3u8")) {
        return `${API_BASE}/api/streams/proxy-hls?url=${encodeURIComponent(
          clean
        )}&token=${encodeURIComponent(token)}`;
      }
      return clean;
    }
    return "";
  }, [sourcePreset, appliedUrl, localBlobUrl]);

  // Attach Video / HLS source
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setStreamErr(null);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const src = getActiveSrc();
    if (!src) {
      video.removeAttribute("src");
      video.load();
      return;
    }

    const isHls = src.includes("proxy-hls") || src.toLowerCase().includes(".m3u8");
    if (isHls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          setStreamErr("Stream HLS gagal dimuat / offline. Coba URL lain atau pakai Sample.");
        }
      });
      hlsRef.current = hls;
    } else {
      video.src = src;
      video.play().catch(() => {});
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [getActiveSrc]);

  // Lazy load TensorFlow.js + coco-ssd
  useEffect(() => {
    if (!aiEnabled) return;
    if (modelRef.current) {
      setModelStatus("ready");
      return;
    }
    let cancelled = false;
    const loadModel = async () => {
      setModelStatus("loading");
      try {
        const model = await getSharedCocoSsdModel();
        if (!cancelled) {
          modelRef.current = model;
          setModelStatus("ready");
        }
      } catch {
        if (!cancelled) setModelStatus("error");
      }
    };
    loadModel();
    return () => {
      cancelled = true;
    };
  }, [aiEnabled]);

  const sendDetectionToBackend = useCallback(
    async (det: DetectedObj, videoEl: HTMLVideoElement) => {
      const vw = videoEl.videoWidth || 640;
      const vh = videoEl.videoHeight || 360;
      const normBbox = [
        Math.max(0, Math.min(1, det.bbox[0] / vw)),
        Math.max(0, Math.min(1, det.bbox[1] / vh)),
        Math.max(0.02, Math.min(1, det.bbox[2] / vw)),
        Math.max(0.02, Math.min(1, det.bbox[3] / vh)),
      ];

      // Capture real JPEG frame from <video>
      let snapDataUrl: string | undefined;
      try {
        const off = document.createElement("canvas");
        off.width = 640;
        off.height = Math.round((640 * vh) / vw) || 360;
        const octx = off.getContext("2d");
        if (octx) {
          octx.drawImage(videoEl, 0, 0, off.width, off.height);
          snapDataUrl = off.toDataURL("image/jpeg", 0.82);
        }
      } catch {
        // cross-origin video fallback
      }

      const label =
        sourcePreset === "sample-corridor"
          ? "Drone POV Koridor Jalan (Arah 55° TL)"
          : sourcePreset === "sample-crowd"
          ? "Drone POV Keramaian Persimpangan"
          : sourcePreset === "sample-street"
          ? "Drone Patrol Area Parkir"
          : sourcePreset === "sample-overhead"
          ? "CCTV Koridor Sekunder"
          : sourcePreset === "local-file"
          ? "Local Drone MP4"
          : "Public CCTV URL";

      const logged = await apiFetch<IffDetection>("/api/iff/browser-detect", {
        method: "POST",
        body: JSON.stringify({
          camera_id: "drone-a3",
          confidence: Number(det.score.toFixed(2)),
          bbox: normBbox.map((n) => Number(n.toFixed(3))),
          source_label: label,
          snapshot_data_url: snapDataUrl,
        }),
      });
      setLastLoggedMsg(`Logged ${logged.frigate_event_id} (${logged.iff_class})`);
      setTimeout(() => setLastLoggedMsg(null), 3000);
      onDetectionLogged?.(logged);
    },
    [sourcePreset, onDetectionLogged]
  );

  // Background COCO-SSD scanner (~2.5 FPS) feeds ambient bystander & vehicle boxes
  useEffect(() => {
    if (!aiEnabled || modelStatus !== "ready") return;
    let active = true;

    const scan = async () => {
      if (!active) return;
      const video = videoRef.current;
      const model = modelRef.current;
      if (video && model && video.readyState >= 2 && video.videoWidth > 0) {
        try {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          const preds = (await model.detect(video, 22, 0.3)) as DetectedObj[];
          if (!active) return;
          const persons = preds.filter(
            (p) =>
              p.class === "person" &&
              p.score >= 0.32 &&
              p.bbox[2] * p.bbox[3] < vw * vh * 0.45
          );
          const others = preds.filter((p) => p.class !== "person" && p.score >= 0.45);
          ambientPredsRef.current = { persons, others };
          latestPersonRef.current = persons[0] ?? null;

          // Update fallback IoU tracker when user loads custom URL / other samples
          if (sourcePreset !== "sample-corridor") {
            const prevTracks = tracksRef.current;
            const usedDetIndices = new Set<number>();
            const nextTracks: TrackedPerson[] = [];

            for (const trk of prevTracks) {
              const predX = trk.bbox[0] + trk.vx;
              const predY = trk.bbox[1] + trk.vy;
              const predBox: [number, number, number, number] = [predX, predY, trk.bbox[2], trk.bbox[3]];
              const pcx = (predX + trk.bbox[2] / 2) / vw;
              const pcy = (predY + trk.bbox[3] / 2) / vh;
              let bestIdx = -1;
              let bestScore = Infinity;

              persons.forEach((p, idx) => {
                if (usedDetIndices.has(idx)) return;
                const dcx = (p.bbox[0] + p.bbox[2] / 2) / vw;
                const dcy = (p.bbox[1] + p.bbox[3] / 2) / vh;
                const dist = Math.hypot(dcx - pcx, dcy - pcy);
                const iou = computeIoU(predBox, p.bbox);
                if (dist <= 0.14 || iou >= 0.15) {
                  const cost = dist - iou * 0.35;
                  if (cost < bestScore) {
                    bestScore = cost;
                    bestIdx = idx;
                  }
                }
              });

              if (bestIdx >= 0) {
                usedDetIndices.add(bestIdx);
                const det = persons[bestIdx];
                nextTracks.push({
                  ...trk,
                  bbox: det.bbox,
                  vx: det.bbox[0] - trk.bbox[0],
                  vy: det.bbox[1] - trk.bbox[1],
                  score: det.score,
                  missed: 0,
                  age: trk.age + 1,
                });
              } else if (trk.missed < 5) {
                nextTracks.push({ ...trk, missed: trk.missed + 1, age: trk.age + 1 });
              }
            }

            persons.forEach((det, idx) => {
              if (usedDetIndices.has(idx)) return;
              nextTracks.push({
                trackId: nextTrackIdRef.current++,
                bbox: det.bbox,
                vx: 0,
                vy: 0,
                score: det.score,
                missed: 0,
                age: 1,
                role: "CIVILIAN",
              });
            });
            tracksRef.current = nextTracks;
          }
        } catch {
          // frame read skipped
        }
      }
      if (active) setTimeout(scan, 380);
    };

    const t0 = setTimeout(scan, 250);
    return () => {
      active = false;
      clearTimeout(t0);
    };
  }, [aiEnabled, modelStatus, sourcePreset]);

  // 60 FPS Render + Verified Fixed Identities + Buttery PTZ Auto-Follow + Auto-Record Lifecycle
  useEffect(() => {
    if (!aiEnabled) {
      stopTargetRecording();
      if (ptzStageRef.current) {
        ptzStageRef.current.style.transform = "translate(0%, 0%) scale(1)";
      }
      return;
    }

    let rafId = 0;
    let frameCounter = 0;

    const renderFrame = () => {
      const video = videoRef.current;
      const canvas = overlayRef.current;

      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const vw = canvas.width;
          const vh = canvas.height;
          const tNow = video.currentTime;

          // Detect clip loop wraparound cleanly
          if (tNow + 1.5 < lastVideoTimeRef.current) {
            tracksRef.current = [];
            manualTargetIdRef.current = null;
            if (recorderRef.current) {
              activeRecTargetTagRef.current = null;
              stopTargetRecording();
            }
          }
          lastVideoTimeRef.current = tNow;
          ctx.clearRect(0, 0, vw, vh);

          const { persons: ambPersons, others } = ambientPredsRef.current;

          let undercoverList: {
            id: string;
            bbox: [number, number, number, number];
            labelCompact: string;
            labelFull: string;
          }[] = [];
          let targetObj: {
            tag: string;
            bbox: [number, number, number, number];
            labelCompact: string;
            labelFull: string;
          } | null = null;
          let civilianBoxes: { tag: string; bbox: [number, number, number, number] }[] = [];

          if (sourcePreset === "sample-corridor") {
            const activeFixedBoxes: [number, number, number, number][] = [];

            for (const def of FIXED_CORRIDOR_TRACKS) {
              const box = interpolateKeyframe(def.keyframes, tNow, vw, vh);
              if (!box) continue;
              if (def.role === "UNDERCOVER") {
                if (showUndercoverIff) {
                  undercoverList.push({
                    id: def.id,
                    bbox: box,
                    labelCompact: def.labelCompact,
                    labelFull: def.labelFull,
                  });
                  activeFixedBoxes.push(box);
                }
              } else if (!targetObj) {
                targetObj = {
                  tag: def.tagName,
                  bbox: box,
                  labelCompact: def.labelCompact,
                  labelFull: def.labelFull,
                };
                activeFixedBoxes.push(box);
              }
            }

            // Ambient strangers detected by COCO-SSD (deduplicated against fixed tracked people)
            for (let idx = 0; idx < ambPersons.length; idx++) {
              const p = ambPersons[idx];
              const overlapsFixed = activeFixedBoxes.some((fb) => computeIoU(fb, p.bbox) >= 0.22);
              if (overlapsFixed) continue;
              civilianBoxes.push({
                tag:
                  compact && !isFullscreen
                    ? `ASING`
                    : `ORANG ASING (${Math.round(p.score * 100)}%)`,
                bbox: p.bbox,
              });
              if (idx === 0 && !targetObj) {
                latestPersonRef.current = p;
              }
            }
          } else {
            // Dynamic mode for custom URL / local video files
            const allTracks = tracksRef.current;
            for (let idx = 0; idx < allTracks.length; idx++) {
              const t = allTracks[idx];
              if (t.role === "UNDERCOVER" && showUndercoverIff && t.agent) {
                undercoverList.push({
                  id: t.agent.code,
                  bbox: t.bbox,
                  labelCompact: `✓ ${t.agent.alias_name}`,
                  labelFull: `✓ ANGGOTA MENYAMAR • ${t.agent.alias_name}`,
                });
              } else if (
                manualTargetIdRef.current === t.trackId ||
                (!targetObj && t.role === "TARGET_LOCK") ||
                (!targetObj && idx === 0 && !manualTargetIdRef.current)
              ) {
                t.role = "TARGET_LOCK";
                targetObj = {
                  tag: `TARGET #T-${t.trackId}`,
                  bbox: t.bbox,
                  labelCompact: `◎ REC #T-${t.trackId}`,
                  labelFull: `◎ IKUTI & REKAM • TARGET #T-${t.trackId}`,
                };
              } else {
                civilianBoxes.push({
                  tag:
                    compact && !isFullscreen
                      ? `ASING`
                      : `ORANG ASING (${Math.round(t.score * 100)}%)`,
                  bbox: t.bbox,
                });
              }
            }
          }

          // Smooth 60 FPS PTZ Gimbal Auto-Follow directly via DOM transform (zero React jitter)
          let desiredX = 0;
          let desiredY = 0;
          let desiredZoom = 1;
          if (followTarget && targetObj) {
            const [tx, ty, tw, th] = targetObj.bbox;
            const ncx = (tx + tw / 2) / vw;
            const ncy = (ty + th / 2) / vh;
            desiredZoom = 1.42;
            desiredX = Math.max(-14.5, Math.min(14.5, (0.5 - ncx) * 44));
            desiredY = Math.max(-14.5, Math.min(14.5, (0.5 - ncy) * 44));
          }
          const alpha = 0.085;
          const nextPtz = {
            panX: ptzRef.current.panX + (desiredX - ptzRef.current.panX) * alpha,
            panY: ptzRef.current.panY + (desiredY - ptzRef.current.panY) * alpha,
            zoom: ptzRef.current.zoom + (desiredZoom - ptzRef.current.zoom) * alpha,
          };
          ptzRef.current = nextPtz;
          if (ptzStageRef.current) {
            ptzStageRef.current.style.transform = `translate(${nextPtz.panX.toFixed(3)}%, ${nextPtz.panY.toFixed(3)}%) scale(${nextPtz.zoom.toFixed(4)})`;
          }

          // Draw ambient strangers (coral red)
          civilianBoxes.forEach(({ tag, bbox }) => {
            const [x, y, w, h] = bbox;
            const c = Math.min(10, w * 0.25, h * 0.25);
            ctx.strokeStyle = "#E56B5D";
            ctx.lineWidth = compact && !isFullscreen ? 2 : 1.75;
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

            const fs = compact && !isFullscreen ? 12 : 11;
            ctx.font = `700 ${fs}px monospace`;
            const tw = ctx.measureText(tag).width;
            ctx.fillStyle = "rgba(74, 21, 16, 0.85)";
            ctx.fillRect(x, Math.max(0, y - (fs + 5)), tw + 8, fs + 4);
            ctx.fillStyle = "#F28B7E";
            ctx.fillText(tag, x + 4, Math.max(fs, y - 4));
          });

          // Draw vehicles (cyan)
          others.forEach((p) => {
            const [x, y, w, h] = p.bbox;
            const c = Math.min(10, w * 0.22, h * 0.22);
            ctx.strokeStyle = "#38BDF8";
            ctx.lineWidth = 1.5;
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
          });

          // Draw Locked Target (Amber + Reticle)
          if (targetObj) {
            const [x, y, w, h] = targetObj.bbox;
            const cx = x + w / 2;
            const cy = y + h / 2;
            ctx.fillStyle = "rgba(251, 191, 36, 0.14)";
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = "#FBBF24";
            ctx.lineWidth = compact && !isFullscreen ? 3.2 : 2.8;
            ctx.strokeRect(x, y, w, h);
            ctx.beginPath();
            ctx.arc(cx, cy, Math.max(7, Math.min(14, w * 0.24)), 0, Math.PI * 2);
            ctx.stroke();

            const tag = compact && !isFullscreen ? targetObj.labelCompact : targetObj.labelFull;
            const fs = compact && !isFullscreen ? 13 : 12;
            ctx.font = `700 ${fs}px monospace`;
            const tw = ctx.measureText(tag).width;
            const py = Math.max(2, y - (fs + 9));
            ctx.fillStyle = "rgba(120, 53, 15, 0.96)";
            ctx.fillRect(x, py, tw + 10, fs + 7);
            ctx.strokeStyle = "#FBBF24";
            ctx.lineWidth = 1.4;
            ctx.strokeRect(x, py, tw + 10, fs + 7);
            ctx.fillStyle = "#FBBF24";
            ctx.fillText(tag, x + 5, py + fs + 1);
          }

          // Draw Fixed Undercover Members (Emerald Green)
          undercoverList.forEach((u) => {
            const [x, y, w, h] = u.bbox;
            const cx = x + w / 2;
            const cy = y + h / 2;
            ctx.fillStyle = "rgba(52, 211, 153, 0.16)";
            ctx.fillRect(x, y, w, h);
            const c = Math.min(14, w * 0.32, h * 0.32);
            ctx.strokeStyle = "#34D399";
            ctx.lineWidth = compact && !isFullscreen ? 3.2 : 2.8;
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

            ctx.strokeStyle = "#B8F21D";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(cx, cy, Math.max(5, Math.min(10, w * 0.18)), 0, Math.PI * 2);
            ctx.stroke();

            const tag = compact && !isFullscreen ? u.labelCompact : u.labelFull;
            const fs = compact && !isFullscreen ? 13 : 12;
            ctx.font = `700 ${fs}px monospace`;
            const tw = ctx.measureText(tag).width;
            const py = Math.max(2, y - (fs + 9));
            ctx.fillStyle = "rgba(6, 78, 59, 0.96)";
            ctx.fillRect(x, py, tw + 10, fs + 7);
            ctx.strokeStyle = "#34D399";
            ctx.lineWidth = 1.4;
            ctx.strokeRect(x, py, tw + 10, fs + 7);
            ctx.fillStyle = "#34D399";
            ctx.fillText(tag, x + 5, py + fs + 1);
          });

          // Manage Auto-Record cleanly on Target enter / switch / exit
          const currentTag = targetObj ? targetObj.tag : null;
          activeTargetDetRef.current = targetObj
            ? { class: "person", score: 0.94, bbox: targetObj.bbox }
            : null;
          if (autoRecordTarget && targetObj && currentTag) {
            if (activeRecTargetTagRef.current !== currentTag) {
              if (recorderRef.current) stopTargetRecording();
              activeRecTargetTagRef.current = currentTag;
              let thumb: string | undefined;
              let thumbBlob: Blob | null = null;
              try {
                const tc = document.createElement("canvas");
                tc.width = 640;
                tc.height = 360;
                const tctx = tc.getContext("2d");
                if (tctx) {
                  tctx.drawImage(video, 0, 0, tc.width, tc.height);
                  tctx.drawImage(canvas, 0, 0, tc.width, tc.height);
                  thumb = tc.toDataURL("image/jpeg", 0.85);
                  const b64 = thumb.split(",")[1];
                  if (b64) {
                    const bin = atob(b64);
                    const arr = new Uint8Array(bin.length);
                    for (let bi = 0; bi < bin.length; bi++) arr[bi] = bin.charCodeAt(bi);
                    thumbBlob = new Blob([arr], { type: "image/jpeg" });
                  }
                }
              } catch {
                // ignore
              }
              startTargetRecording(currentTag, thumb, thumbBlob);
              if (autoLogIff && Date.now() - lastLogRef.current > 18000) {
                lastLogRef.current = Date.now();
                sendDetectionToBackend(
                  { class: "person", score: 0.92, bbox: targetObj.bbox },
                  video
                ).catch(() => {});
              }
            }
          } else if (recorderRef.current) {
            activeRecTargetTagRef.current = null;
            stopTargetRecording();
          }

          // Update React HUD counters smoothly (~4 times/sec)
          frameCounter++;
          if (frameCounter % 15 === 0) {
            const totalStrangers = civilianBoxes.length + (targetObj ? 1 : 0);
            setCounts({
              person: undercoverList.length + totalStrangers,
              undercover: undercoverList.length,
              civilian: totalStrangers,
              other: others.length,
            });
            setActiveTargetTag(currentTag);
            setPtz({
              panX: Number(nextPtz.panX.toFixed(1)),
              panY: Number(nextPtz.panY.toFixed(1)),
              zoom: Number(nextPtz.zoom.toFixed(2)),
            });
          }
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [
    aiEnabled,
    sourcePreset,
    autoLogIff,
    autoRecordTarget,
    followTarget,
    showUndercoverIff,
    compact,
    isFullscreen,
    sendDetectionToBackend,
    startTargetRecording,
    stopTargetRecording,
  ]);

  // Allow operator to click directly on a pedestrian in video to lock/follow that target
  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const inner = e.currentTarget;
    const rect = inner.getBoundingClientRect();
    const video = videoRef.current;
    if (!video || !video.videoWidth || rect.width === 0 || rect.height === 0) return;

    const clickX = ((e.clientX - rect.left) / rect.width) * video.videoWidth;
    const clickY = ((e.clientY - rect.top) / rect.height) * video.videoHeight;

    let clicked: TrackedPerson | null = null;
    let bestDist = Infinity;
    for (const t of tracksRef.current) {
      if (t.role === "UNDERCOVER") continue;
      const cx = t.bbox[0] + t.bbox[2] / 2;
      const cy = t.bbox[1] + t.bbox[3] / 2;
      const inside =
        clickX >= t.bbox[0] - 12 &&
        clickX <= t.bbox[0] + t.bbox[2] + 12 &&
        clickY >= t.bbox[1] - 12 &&
        clickY <= t.bbox[1] + t.bbox[3] + 12;
      const d = Math.hypot(clickX - cx, clickY - cy);
      if (inside && d < bestDist) {
        bestDist = d;
        clicked = t;
      }
    }
    if (clicked) {
      tracksRef.current.forEach((t) => {
        if (t.role === "TARGET_LOCK") t.role = "CIVILIAN";
      });
      clicked.role = "TARGET_LOCK";
      clicked.targetTag = `TARGET #T-${clicked.trackId}`;
      setActiveTargetTag(clicked.targetTag);
      activeRecTargetTagRef.current = null;
      stopTargetRecording();
    }
  };

  const handleManualCapture = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return;
    if (recorderRef.current && recActiveMetaRef.current) {
      recActiveMetaRef.current.forceUpload = true;
      activeRecTargetTagRef.current = null;
      stopTargetRecording();
      setLastLoggedMsg("Menyimpan rekaman target ke Galeri Bukti...");
      setTimeout(() => setLastLoggedMsg(null), 3500);
      return;
    }
    const det = activeTargetDetRef.current ??
      latestPersonRef.current ?? {
        class: "person",
        score: 0.89,
        bbox: [video.videoWidth * 0.4, video.videoHeight * 0.35, 80, 140],
      };
    await sendDetectionToBackend(det, video);
  };

  return (
    <div
      className="rounded-xl border overflow-hidden flex flex-col"
      style={{
        backgroundColor: "var(--color-bg-surface-elevated)",
        borderColor: "var(--color-border-default)",
      }}
    >
      {/* Top Control Header */}
      <div
        className={`border-b flex items-center justify-between gap-2 text-xs ${
          compact ? "px-2.5 py-1.5" : "px-3 py-2 flex-wrap"
        }`}
        style={{
          backgroundColor: "var(--color-bg-surface-subtle)",
          borderColor: "var(--color-border-subtle)",
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-[#34D399] shrink-0" />
          <span className="font-display font-bold whitespace-nowrap text-[11px]">
            {compact ? "DRONE A3 • DJI MINI 3" : "DRONE A3 • KAMERA UDARA"}
          </span>
          {!compact && (
            <span
              className="px-1.5 py-0.5 rounded-full text-[10px] font-mono-tabular font-semibold whitespace-nowrap"
              style={{
                backgroundColor:
                  modelStatus === "ready"
                    ? "var(--color-status-success-bg)"
                    : "var(--color-bg-canvas)",
                color:
                  modelStatus === "ready"
                    ? "var(--color-status-success-text)"
                    : "var(--color-text-secondary)",
              }}
            >
              {!aiEnabled
                ? "AI Mati"
                : modelStatus === "ready"
                ? `✓ ${counts.undercover} Anggota • ! ${counts.civilian} Terdeteksi`
                : "Menyiapkan Deteksi..."}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!compact && (
            <select
              value={sourcePreset}
              onChange={(e) => setSourcePreset(e.target.value as SourcePreset)}
              className="px-2 py-1 rounded border text-[11px] cursor-pointer"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                borderColor: "var(--color-border-default)",
              }}
            >
              <option value="sample-corridor">Drone POV: Koridor Utama (Tersinkron)</option>
              <option value="custom-url">URL CCTV Publik (.m3u8 / .mp4)</option>
              <option value="local-file">File Video Drone Lokal</option>
            </select>
          )}

          {compact ? (
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-semibold"
              style={{
                backgroundColor: "var(--color-bg-canvas)",
                color: "#38BDF8",
              }}
            >
              LIVE
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setAiEnabled((v) => !v)}
              className="inline-flex items-center gap-1 rounded border font-semibold cursor-pointer px-2 py-1 text-[11px]"
              style={{
                backgroundColor: aiEnabled ? "var(--color-brand-primary)" : "var(--color-bg-canvas)",
                borderColor: "var(--color-border-default)",
                color: aiEnabled ? "var(--color-text-on-brand)" : "var(--color-text-secondary)",
              }}
            >
              <Sparkles size={11} /> {aiEnabled ? "Deteksi ON" : "Deteksi OFF"}
            </button>
          )}
        </div>
      </div>

      {/* Custom Public URL or Local File Bar */}
      {sourcePreset === "custom-url" && (
        <div
          className="px-3 py-2 border-b flex items-center gap-2 text-xs"
          style={{
            backgroundColor: "var(--color-bg-canvas)",
            borderColor: "var(--color-border-subtle)",
          }}
        >
          <Link2 size={14} className="text-[#38BDF8] shrink-0" />
          <input
            type="url"
            placeholder="Tempel URL publik .m3u8 (HLS ATCS) atau .mp4..."
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            className="flex-1 px-2.5 py-1 rounded border text-xs font-mono-tabular"
            style={{
              backgroundColor: "var(--color-bg-surface-elevated)",
              borderColor: "var(--color-border-default)",
            }}
          />
          <button
            type="button"
            onClick={() => setAppliedUrl(customUrl)}
            className="tactile-btn px-3 py-1 rounded font-semibold cursor-pointer"
            style={{
              backgroundColor: "var(--color-brand-primary)",
              color: "var(--color-text-on-brand)",
            }}
          >
            Muat Stream
          </button>
        </div>
      )}

      {sourcePreset === "local-file" && (
        <div
          className="px-3 py-2 border-b flex items-center gap-2 text-xs"
          style={{
            backgroundColor: "var(--color-bg-canvas)",
            borderColor: "var(--color-border-subtle)",
          }}
        >
          <FolderOpen size={14} className="text-[#B8F21D] shrink-0" />
          <input
            type="file"
            accept="video/mp4,video/webm"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                if (localBlobUrl) URL.revokeObjectURL(localBlobUrl);
                setLocalBlobUrl(URL.createObjectURL(f));
              }
            }}
            className="text-xs file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:text-xs file:font-semibold"
          />
        </div>
      )}

      {/* Live Video + AI Overlay Canvas (Fixed Full-Viewport + Native Fullscreen Stage) */}
      <div
        ref={stageRef}
        className={`bg-[#071A22] overflow-hidden ${
          isFullscreen
            ? "fixed inset-0 z-[100] w-screen h-screen flex items-center justify-center"
            : `relative w-full ${compact ? "aspect-[16/9]" : "aspect-video"}`
        }`}
      >
        <div
          onClick={handleStageClick}
          title="Klik orang asing mana saja di kamera untuk mengunci & mengikuti gerak mereka"
          className={`${
            isFullscreen
              ? "relative w-full max-w-[calc(100vh*16/9)] max-h-screen aspect-video overflow-hidden cursor-crosshair"
              : "relative w-full h-full overflow-hidden cursor-crosshair"
          }`}
        >
          {/* PTZ Gimbal Pan & Zoom Track Wrapper (60 FPS smooth transform directly via ref!) */}
          <div
            ref={ptzStageRef}
            className="relative w-full h-full will-change-transform"
            style={{
              transform: "translate(0%, 0%) scale(1)",
              transformOrigin: "center center",
            }}
          >
            <video
              ref={videoRef}
              crossOrigin="anonymous"
              autoPlay
              loop
              muted
              playsInline
              onError={() => setStreamErr("Video tidak dapat diputar. Pastikan URL publik aktif atau pilih Sample.")}
              className="w-full h-full object-cover block"
            />
            <canvas
              ref={overlayRef}
              className="absolute inset-0 w-full h-full object-cover pointer-events-none"
            />
          </div>
        </div>

        {/* Fullscreen Top Tactical HUD Bar */}
        {isFullscreen && (
          <div className="absolute top-0 inset-x-0 px-5 py-3 bg-gradient-to-b from-[#071A22]/90 via-[#071A22]/55 to-transparent flex items-center justify-between gap-3 text-sm z-10 pointer-events-auto">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#064E3B]/90 border border-[#34D399] text-[#34D399] font-display font-bold text-xs">
                <span className="w-2 h-2 rounded-full bg-[#34D399] animate-pulse" />
                DRONE A3 • LAYAR PENUH AI DETECTOR
              </span>
              <span className="px-3 py-1 rounded-full bg-[#071A22]/85 border border-[#233B46] text-[#F7FAFB] font-mono-tabular text-xs">
                ✓ {counts.undercover} Menyamar • ! {counts.civilian} Orang Asing
              </span>
              {activeTargetTag && (
                <span className="px-3 py-1 rounded-full bg-[#78350F]/90 border border-[#FBBF24] text-[#FBBF24] font-mono-tabular text-xs font-semibold">
                  ◎ Mengikuti {activeTargetTag} {followTarget ? "(PTZ 1.4×)" : ""}
                </span>
              )}
              {isRecordingTarget && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#4A1510]/95 border border-[#E56B5D] text-[#F28B7E] font-mono-tabular text-xs font-bold">
                  <span className="w-2 h-2 rounded-full bg-[#E56B5D] animate-pulse" />
                  AUTO-REC {recSeconds}d
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {recordedClips.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClip(recordedClips[0]);
                    setShowClipsModal(true);
                  }}
                  className="tactile-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#071A22]/90 border border-[#B8F21D] text-[#B8F21D] text-xs font-semibold cursor-pointer"
                >
                  <Film size={14} /> Rekaman ({recordedClips.length})
                </button>
              )}
              <button
                type="button"
                onClick={toggleFullscreen}
                className="tactile-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#071A22]/90 border border-[#38BDF8] text-[#38BDF8] text-xs font-semibold cursor-pointer"
              >
                <Minimize2 size={14} /> Keluar Layar Penuh (Esc)
              </button>
            </div>
          </div>
        )}

        {streamErr && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center bg-[#071A22]/90 text-xs text-[#F28B7E]">
            <Radio size={20} />
            <span>{streamErr}</span>
          </div>
        )}

        {/* Bottom HUD (clean & minimal in compact 2x2 grid; full tools in Fullscreen/Dedicated page) */}
        <div
          className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#071A22]/90 via-[#071A22]/45 to-transparent flex items-center justify-between gap-2 text-[11px] ${
            isFullscreen ? "px-5 py-3 text-xs" : compact ? "px-2.5 py-1.5" : "px-3 py-2 flex-wrap"
          }`}
        >
          <div className="flex items-center gap-2 font-mono-tabular text-white min-w-0">
            <span className="inline-flex items-center gap-1 text-[#F28B7E] font-semibold whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-[#E56B5D] animate-pulse" />
              {compact && !isFullscreen
                ? `LIVE • ${Math.round(drone?.gimbal_yaw_deg ?? 55)}°`
                : isRecordingTarget
                ? `AUTO-REC ${recSeconds}s • ${activeTargetTag || "TARGET"}`
                : `LIVE • Arah ${Math.round(drone?.gimbal_yaw_deg ?? 55)}°`}
            </span>
            {(!compact || isFullscreen) && (
              <span className="text-[#93A9B4] whitespace-nowrap">
                <Cpu size={12} className="inline mr-1 text-[#38BDF8]" />
                Anggota: <strong className="text-[#34D399]">{counts.undercover}</strong> • Terdeteksi:{" "}
                <strong className="text-[#F28B7E]">{counts.civilian}</strong>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {(!compact || isFullscreen) && (
              <button
                type="button"
                onClick={() => setFollowTarget((v) => !v)}
                className="inline-flex items-center gap-1 rounded border font-semibold text-[10px] cursor-pointer px-2 py-1"
                style={{
                  backgroundColor: followTarget ? "rgba(120, 53, 15, 0.9)" : "rgba(7, 26, 34, 0.85)",
                  borderColor: followTarget ? "#FBBF24" : "#233B46",
                  color: followTarget ? "#FBBF24" : "#93A9B4",
                }}
              >
                <LocateFixed size={11} />
                {followTarget ? "Ikuti: ON" : "Kamera Lebar"}
              </button>
            )}

            {(!compact || isFullscreen) && (
              <button
                type="button"
                onClick={handleManualCapture}
                className="inline-flex items-center gap-1 rounded bg-[#B8F21D] text-[#071A22] font-semibold text-[10px] cursor-pointer px-2.5 py-1"
              >
                <Camera size={11} /> Simpan Bukti
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Keluar Layar Penuh" : "Layar Penuh"}
              title={isFullscreen ? "Keluar Layar Penuh (Esc)" : "Layar Penuh"}
              className={`inline-flex items-center gap-1 rounded bg-[#071A22]/75 text-white hover:text-[#B8F21D] cursor-pointer ${
                compact && !isFullscreen ? "p-1" : "px-2 py-1 text-[10px] font-semibold border border-[#233B46]"
              }`}
            >
              {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              {(!compact || isFullscreen) && (
                <span>{isFullscreen ? "Keluar" : "Layar Penuh"}</span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Recorded Target Clips Playback & Download Modal */}
      {showClipsModal && (
        <div
          className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowClipsModal(false)}
        >
          <div
            className="w-full max-w-3xl rounded-2xl border p-4 space-y-3"
            style={{
              backgroundColor: "var(--color-bg-surface)",
              borderColor: "var(--color-border-default)",
              boxShadow: "var(--elevation-lg)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-display font-bold text-sm">
                <Film size={16} className="text-[#B8F21D]" />
                Rekaman Otomatis Target (Live Tracking + AI Detector)
              </div>
              <button
                type="button"
                aria-label="Tutup daftar rekaman"
                onClick={() => setShowClipsModal(false)}
                className="p-1.5 rounded-lg border cursor-pointer"
                style={{ borderColor: "var(--color-border-default)" }}
              >
                <X size={16} />
              </button>
            </div>

            {selectedClip && (
              <div className="space-y-2">
                <video
                  key={selectedClip.id}
                  src={selectedClip.url}
                  controls
                  autoPlay
                  loop
                  className="w-full rounded-lg border bg-black aspect-video"
                  style={{ borderColor: "var(--color-border-default)" }}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono-tabular" style={{ color: "var(--color-text-secondary)" }}>
                    {selectedClip.targetTag} • Durasi {selectedClip.durationSec} detik • Pukul {selectedClip.createdAt} WIB
                    {selectedClip.eventId ? ` • Tersimpan di Galeri (${selectedClip.eventId})` : ""}
                  </span>
                  <div className="flex items-center gap-2">
                    <Link
                      href="/evidence"
                      onClick={() => setShowClipsModal(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold hover:border-[#B8F21D]"
                      style={{ borderColor: "var(--color-border-default)" }}
                    >
                      Buka Galeri Bukti →
                    </Link>
                    <a
                      href={selectedClip.url}
                      download={`${selectedClip.targetTag.replace(/[^a-zA-Z0-9_-]/g, "_")}.webm`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold"
                      style={{
                        backgroundColor: "var(--color-brand-primary)",
                        color: "var(--color-text-on-brand)",
                      }}
                    >
                      <Download size={14} /> Unduh Video (.webm)
                    </a>
                  </div>
                </div>
              </div>
            )}

            <div className="max-h-36 overflow-y-auto divide-y border-t pt-2" style={{ borderColor: "var(--color-border-subtle)" }}>
              {recordedClips.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedClip(c)}
                  className="w-full py-2 px-2 rounded flex items-center justify-between text-xs text-left hover:bg-white/5 cursor-pointer"
                >
                  <span className="font-mono-tabular font-semibold">
                    {c.targetTag} ({c.durationSec} detik)
                    {c.eventId && (
                      <span className="ml-2 text-[#34D399] font-normal">
                        • Galeri: {c.eventId}
                      </span>
                    )}
                  </span>
                  <span style={{ color: "var(--color-text-secondary)" }}>{c.createdAt} WIB</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
