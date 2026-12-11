from __future__ import annotations

import asyncio
import base64
import csv
import io
import ipaddress
import json
import math
import os
import secrets
import socket
import time
import urllib.parse
import urllib.request
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import jwt
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, Response, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

from .db import (
    DB_PATH,
    get_config_dict,
    get_conn,
    haversine_m,
    init_db,
    make_circle_polygon,
    now_wib_iso,
    seed_data,
    set_config_value,
)
from .media_gen import (
    MEDIA_DIR,
    ensure_avatar_jpg,
    ensure_clip_mp4,
    ensure_snapshot,
    mjpeg_generator,
    save_recorded_target_clip,
    save_uploaded_avatar,
)
from .simulator import hub

JWT_SECRET = os.getenv("SOLU_JWT_SECRET", "solu-dev-jwt-secret-key-2026-command-center-32b")
JWT_ALG = "HS256"
OPERATOR_USERS = {
    "CMD-ALPHA-01": "solu2026",
    "operator": "solu2026",
}


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    sim_task = asyncio.create_task(hub.run_loop())
    yield
    hub._running = False
    sim_task.cancel()


app = FastAPI(
    title="SOLU Reckon & Sweeping IFF API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def create_token(callsign: str) -> str:
    payload = {
        "sub": callsign,
        "role": "COMMAND_OPERATOR",
        "iat": int(time.time()),
        "exp": int(time.time()) + 60 * 60 * 24,
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALG)


def verify_token(authorization: str | None = Header(default=None), token: str | None = Query(default=None)) -> dict[str, Any]:
    raw = None
    if authorization and authorization.lower().startswith("bearer "):
        raw = authorization.split(" ", 1)[1].strip()
    elif token:
        raw = token
    if not raw:
        raise HTTPException(status_code=401, detail="Token otentikasi operator diperlukan.")
    try:
        return jwt.decode(raw, JWT_SECRET, algorithms=[JWT_ALG])
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=401, detail="Sesi operator kedaluwarsa atau tidak valid.") from exc


def paginate(items: list[dict[str, Any]], page: int, page_size: int) -> dict[str, Any]:
    total = len(items)
    total_pages = max(1, math.ceil(total / page_size))
    safe_page = max(1, min(page, total_pages))
    start = (safe_page - 1) * page_size
    return {
        "items": items[start : start + page_size],
        "total": total,
        "page": safe_page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


# ---------- Auth ----------
class LoginBody(BaseModel):
    callsign: str = Field(..., min_length=2)
    password: str = Field(..., min_length=2)
    operation_name: str | None = None


@app.post("/api/auth/login")
def auth_login(body: LoginBody):
    expected = OPERATOR_USERS.get(body.callsign.strip())
    if not expected or expected != body.password:
        raise HTTPException(status_code=401, detail="Callsign atau password operator tidak valid.")
    if body.operation_name:
        with get_conn() as conn:
            set_config_value(conn, "operation_name", body.operation_name.strip())
    tok = create_token(body.callsign.strip())
    return {
        "access_token": tok,
        "token_type": "bearer",
        "operator": {"callsign": body.callsign.strip(), "role": "COMMAND_OPERATOR"},
    }


@app.get("/api/auth/verify")
def auth_verify(user: dict[str, Any] = Depends(verify_token)):
    return {"ok": True, "operator": user}


@app.get("/api/auth/me")
def auth_me(user: dict[str, Any] = Depends(verify_token)):
    return {"callsign": user["sub"], "role": user["role"]}


# ---------- Health & Command Center Snapshot ----------
@app.get("/api/health")
def health():
    with get_conn() as conn:
        cfg = get_config_dict(conn)
    return {
        "status": "OK",
        "operation_name": cfg.get("operation_name", "OPS SWEEPING TEBET-01"),
        "services": {
            "fastapi_iff": "HEALTHY",
            "emqx_mqtt": "HEALTHY (SIMULATED)",
            "frigate_nvr": "HEALTHY (SIMULATED)",
            "go2rtc_webrtc": "HEALTHY (SIMULATED)",
            "postgis_db": "HEALTHY (SQLITE DEV)",
            "redis_buffer": f"ACTIVE ({len(hub.drone_ring_buffer)} frames)",
            "martin_pmtiles": "READY",
            "traccar": "SYNCED",
        },
        "ts": now_wib_iso(),
    }


@app.get("/api/command/snapshot")
def command_snapshot(_: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        cfg = get_config_dict(conn)
        zones = [
            {**dict(r), "polygon": json.loads(r["polygon_json"])}
            for r in conn.execute("SELECT * FROM operation_zones ORDER BY id ASC").fetchall()
        ]
        personnel = [dict(r) for r in conn.execute("SELECT * FROM personnel ORDER BY code ASC").fetchall()]
        active_agents = [p for p in personnel if p["binding_status"] == "TERIKAT"]
        targets = [dict(r) for r in conn.execute("SELECT * FROM target_profiles ORDER BY updated_at DESC").fetchall()]
        detections = [
            {**dict(r), "bbox": json.loads(r["bbox_json"])}
            for r in conn.execute("SELECT * FROM iff_detections ORDER BY created_at DESC LIMIT 30").fetchall()
        ]
        alerts = [dict(r) for r in conn.execute("SELECT * FROM field_alerts ORDER BY created_at DESC LIMIT 25").fetchall()]
        breadcrumbs: dict[str, list[list[float]]] = {}
        for ag in active_agents:
            pts = conn.execute(
                "SELECT lon, lat FROM traccar_history WHERE personnel_id=? ORDER BY id DESC LIMIT 18",
                (ag["id"],),
            ).fetchall()
            breadcrumbs[ag["id"]] = [[p["lon"], p["lat"]] for p in reversed(pts)]

    return {
        "operation_name": cfg.get("operation_name"),
        "drone_mode": cfg.get("drone_mode"),
        "st_dwithin_m": cfg.get("st_dwithin_m"),
        "pipeline_latency_ms": cfg.get("pipeline_latency_ms"),
        "drone": cfg.get("drone"),
        "bodycams": cfg.get("bodycams"),
        "zones": zones,
        "agents": active_agents,
        "breadcrumbs": breadcrumbs,
        "targets": targets,
        "detections": detections,
        "alerts": alerts,
        "ts": now_wib_iso(),
    }


# ---------- IFF Detections & SEMI_AUTO ----------
@app.get("/api/iff/detections")
def list_iff_detections(
    page: int = Query(1, ge=1),
    page_size: int = Query(15, ge=1, le=100),
    iff_class: str = Query("ALL"),
    min_confidence: float = Query(0.0, ge=0.0, le=1.0),
    camera_id: str = Query("ALL"),
    _: dict[str, Any] = Depends(verify_token),
):
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM iff_detections ORDER BY created_at DESC").fetchall()
    items = []
    for r in rows:
        d = dict(r)
        d["bbox"] = json.loads(d.pop("bbox_json"))
        if iff_class != "ALL" and d["iff_class"] != iff_class:
            continue
        if camera_id != "ALL" and d["camera_id"] != camera_id:
            continue
        if d["confidence"] < min_confidence:
            continue
        items.append(d)
    return paginate(items, page, page_size)


class ConfirmIffBody(BaseModel):
    iff_class: str = Field(..., pattern="^(ANGGOTA|NON_ANGGOTA|FALSE_POSITIVE)$")
    lat: float | None = None
    lon: float | None = None
    note: str | None = None


@app.post("/api/iff/detections/{det_id}/confirm")
async def confirm_iff_detection(det_id: str, body: ConfirmIffBody, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM iff_detections WHERE id=?", (det_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Deteksi IFF tidak ditemukan.")
        new_lat = body.lat if body.lat is not None else row["lat"]
        new_lon = body.lon if body.lon is not None else row["lon"]
        new_iff = "ANGGOTA" if body.iff_class == "ANGGOTA" else ("NON_ANGGOTA" if body.iff_class == "NON_ANGGOTA" else row["iff_class"])
        new_status = "FALSE_POSITIVE" if body.iff_class == "FALSE_POSITIVE" else "SELESAI"

        conn.execute(
            "UPDATE iff_detections SET iff_class=?, lat=?, lon=?, status_action=?, confirmed_by_mode='SEMI_AUTO_OPERATOR' WHERE id=?",
            (new_iff, new_lat, new_lon, new_status, det_id),
        )
        conn.execute(
            "UPDATE evidence_clips SET iff_class=?, lat=?, lon=?, status_action=?, operator_note=? WHERE event_id=?",
            (new_iff, new_lat, new_lon, new_status, body.note or f"Dikonfirmasi operator sebagai {body.iff_class}.", row["frigate_event_id"]),
        )
        updated = dict(conn.execute("SELECT * FROM iff_detections WHERE id=?", (det_id,)).fetchone())
        updated["bbox"] = json.loads(updated.pop("bbox_json"))

    await hub.broadcast("iff.detection", updated)
    return updated


# ---------- Evidence & Frigate Events ----------
@app.get("/api/evidence")
def list_evidence(
    page: int = Query(1, ge=1),
    page_size: int = Query(12, ge=1, le=100),
    camera_id: str = Query("ALL"),
    iff_class: str = Query("ALL"),
    status_action: str = Query("ALL"),
    date_from: str = Query(""),
    date_to: str = Query(""),
    search: str = Query(""),
    sort_by: str = Query("created_at"),
    sort_dir: str = Query("desc"),
    _: dict[str, Any] = Depends(verify_token),
):
    q = search.strip().lower()
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM evidence_clips").fetchall()
    items = []
    for r in rows:
        d = dict(r)
        if camera_id != "ALL" and d["camera_id"] != camera_id:
            continue
        if iff_class != "ALL" and d["iff_class"] != iff_class:
            continue
        if status_action != "ALL" and d["status_action"] != status_action:
            continue
        if date_from and d["created_at"][:16] < date_from[:16]:
            continue
        if date_to and d["created_at"][:16] > date_to[:16]:
            continue
        if q and q not in (
            d["event_id"].lower()
            + " "
            + d["camera_id"].lower()
            + " "
            + (d["nearby_agent_code"] or "").lower()
            + " "
            + d["operator_note"].lower()
        ):
            continue
        items.append(d)

    reverse = sort_dir.lower() != "asc"
    if sort_by == "confidence":
        items.sort(key=lambda x: x["confidence"], reverse=reverse)
    else:
        items.sort(key=lambda x: x["created_at"], reverse=reverse)
    return paginate(items, page, page_size)


class UpdateEvidenceBody(BaseModel):
    status_action: str = Field(..., pattern="^(BARU|SEDANG_DITINDAK|SELESAI|FALSE_POSITIVE)$")
    operator_note: str = ""


@app.patch("/api/evidence/{event_id}")
def update_evidence(event_id: str, body: UpdateEvidenceBody, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM evidence_clips WHERE event_id=?", (event_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Bukti kejadian tidak ditemukan.")
        conn.execute(
            "UPDATE evidence_clips SET status_action=?, operator_note=? WHERE event_id=?",
            (body.status_action, body.operator_note, event_id),
        )
        conn.execute(
            "UPDATE iff_detections SET status_action=? WHERE frigate_event_id=?",
            (body.status_action, event_id),
        )
        updated = dict(conn.execute("SELECT * FROM evidence_clips WHERE event_id=?", (event_id,)).fetchone())
    return updated


@app.delete("/api/evidence/{event_id}")
async def delete_evidence(event_id: str, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM evidence_clips WHERE event_id=?", (event_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Bukti kejadian tidak ditemukan.")
        conn.execute("DELETE FROM evidence_clips WHERE event_id=?", (event_id,))
        conn.execute("DELETE FROM iff_detections WHERE frigate_event_id=?", (event_id,))
        conn.execute("DELETE FROM field_alerts WHERE event_id=?", (event_id,))
    for ext in (".jpg", ".mp4", ".webm"):
        p = MEDIA_DIR / f"{event_id}{ext}"
        if p.exists():
            p.unlink(missing_ok=True)
    await hub.broadcast("evidence.deleted", {"event_id": event_id})
    return {"deleted": event_id}


class CrossMatchBody(BaseModel):
    bodycam_id: str = Field(..., pattern="^(agent-01|agent-02|agent-03)$")
    person_label: str = "Manusia Terdeteksi"
    confidence: float = Field(default=0.89, ge=0.4, le=1.0)
    note: str = ""
    snapshot_data_url: str | None = None


@app.post("/api/cross-match")
async def cross_match_capture(body: CrossMatchBody, _: dict[str, Any] = Depends(verify_token)):
    """Pipeline: Bodycam deteksi manusia -> Smart Tag kirim koordinat -> Cocokkan dgn Drone A3 -> Rekam."""
    now_iso = now_wib_iso()
    eid = f"evt-cm-{int(time.time() * 10) % 10000000}"
    did = f"det-{eid}"
    cid = f"clip-{eid}"

    with get_conn() as conn:
        cfg = get_config_dict(conn)
        drone = cfg["drone"]
        st_dwithin_m = float(cfg.get("st_dwithin_m", 25))
        drone_mode = cfg.get("drone_mode", "MSDK_V5_AUTO")

        agent = conn.execute(
            "SELECT * FROM personnel WHERE bodycam_stream_id=? OR code=?",
            (body.bodycam_id, body.bodycam_id.upper()),
        ).fetchone()
        tag_id = (agent["smart_tag_id"] if agent and agent["smart_tag_id"] else "!t1000e-01")
        ref_lat = float(agent["lat"]) if agent else float(drone["lat"])
        ref_lon = float(agent["lon"]) if agent else float(drone["lon"])
        agent_code = agent["code"] if agent else body.bodycam_id.upper()

        # Check distance between Smart Tag location and Drone A3 projected target
        d_drone = haversine_m(ref_lat, ref_lon, float(drone["lat"]), float(drone["lon"]))
        is_member = "anggota" in body.person_label.lower() or "elang" in body.person_label.lower()
        if drone_mode == "SEMI_AUTO":
            iff_class = "AMBIGU"
            matched_id = None
        elif is_member and agent:
            iff_class = "ANGGOTA"
            matched_id = agent["id"]
        else:
            iff_class = "NON_ANGGOTA"
            matched_id = None

        op_note = body.note.strip() or f"Bodycam {body.bodycam_id.upper()} + Smart Tag {tag_id} -> Cocok Drone A3 ({body.person_label}, jarak {d_drone:.0f}m)."
        bbox = [0.38, 0.34, 0.09, 0.18]

        conn.execute(
            "INSERT INTO iff_detections VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (did, eid, body.bodycam_id, iff_class, round(body.confidence, 2), json.dumps(bbox), matched_id, round(d_drone, 1), ref_lat, ref_lon, "BARU", drone_mode, now_iso),
        )
        conn.execute(
            "INSERT INTO evidence_clips (id, event_id, camera_id, iff_class, confidence, duration_sec, lat, lon, nearby_agent_code, status_action, operator_note, created_at, pipeline_source, smart_tag_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (cid, eid, body.bodycam_id, iff_class, round(body.confidence, 2), 10, ref_lat, ref_lon, agent_code, "BARU", op_note, now_iso, "BODYCAM_SMART_TAG_DRONE", tag_id),
        )
        if body.snapshot_data_url and "," in body.snapshot_data_url:
            try:
                raw_b64 = body.snapshot_data_url.split(",", 1)[1]
                (MEDIA_DIR / f"{eid}.jpg").write_bytes(base64.b64decode(raw_b64))
            except Exception:
                ensure_snapshot(eid, body.bodycam_id, iff_class, body.confidence, ref_lat, ref_lon)
        else:
            ensure_snapshot(eid, body.bodycam_id, iff_class, body.confidence, ref_lat, ref_lon)

        aid = f"alt-{eid}"
        sev = "SUCCESS" if iff_class == "ANGGOTA" else ("WARNING" if iff_class == "AMBIGU" else "DANGER")
        title = f"Terekam: {body.person_label} ({body.bodycam_id.upper()} × Drone A3)"
        detail = f"Lokasi Smart Tag {tag_id} ({ref_lat:.5f}, {ref_lon:.5f}) • radius aman {st_dwithin_m:.0f}m."
        conn.execute(
            "INSERT INTO field_alerts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (aid, sev, title, detail, ref_lat, ref_lon, eid, now_iso),
        )
        ev_row = dict(conn.execute("SELECT * FROM evidence_clips WHERE event_id=?", (eid,)).fetchone())

    await hub.broadcast("evidence.created", ev_row)
    await hub.broadcast("alert.created", {
        "id": aid,
        "severity": sev,
        "title": title,
        "detail": detail,
        "lat": ref_lat,
        "lon": ref_lon,
        "event_id": eid,
        "created_at": now_iso,
    })
    return ev_row


class CaptureSnapshotBody(BaseModel):
    camera_id: str
    note: str = "Snapshot manual oleh operator komando"
    snapshot_data_url: str | None = None


@app.post("/api/evidence/snapshot")
async def capture_manual_snapshot(body: CaptureSnapshotBody, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        cfg = get_config_dict(conn)
        drone = cfg["drone"]
        lat, lon = drone["lat"], drone["lon"]
        agent_code = "DRONE-A3"
        if body.camera_id != "drone-a3":
            ag = conn.execute("SELECT * FROM personnel WHERE bodycam_stream_id=?", (body.camera_id,)).fetchone()
            if ag:
                lat, lon = ag["lat"], ag["lon"]
                agent_code = ag["code"]
        eid = f"evt-snap-{int(time.time() * 10) % 1000000}"
        cid = f"clip-{eid}"
        ts = now_wib_iso()
        iff_c = "ANGGOTA" if body.camera_id != "drone-a3" else "NON_ANGGOTA"
        conn.execute(
            "INSERT INTO evidence_clips (id, event_id, camera_id, iff_class, confidence, duration_sec, lat, lon, nearby_agent_code, status_action, operator_note, created_at, pipeline_source, smart_tag_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (cid, eid, body.camera_id, iff_c, 0.95, 8, lat, lon, agent_code, "BARU", body.note, ts, "MANUAL_CAPTURE", ""),
        )
        if body.snapshot_data_url and "," in body.snapshot_data_url:
            try:
                raw_b64 = body.snapshot_data_url.split(",", 1)[1]
                (MEDIA_DIR / f"{eid}.jpg").write_bytes(base64.b64decode(raw_b64))
            except Exception:
                ensure_snapshot(eid, body.camera_id, iff_c, 0.95, lat, lon)
        elif (
            body.camera_id in CAM_BRIDGE
            and CAM_BRIDGE[body.camera_id].get("last_frame")
            and (time.time() - CAM_BRIDGE[body.camera_id].get("last_active_ts", 0.0)) < 12.0
        ):
            (MEDIA_DIR / f"{eid}.jpg").write_bytes(CAM_BRIDGE[body.camera_id]["last_frame"])
        else:
            ensure_snapshot(eid, body.camera_id, iff_c, 0.95, lat, lon)
        row = dict(conn.execute("SELECT * FROM evidence_clips WHERE event_id=?", (eid,)).fetchone())
    await hub.broadcast("alert.created", {
        "id": f"alt-snap-{int(time.time()) % 10000}",
        "severity": "INFO",
        "title": f"Snapshot manual disimpan ({body.camera_id.upper()})",
        "detail": body.note,
        "lat": lat,
        "lon": lon,
        "event_id": eid,
        "created_at": ts,
    })
    return row


@app.post("/api/evidence/target-clip")
async def upload_recorded_target_clip(
    video: UploadFile = File(...),
    snapshot: UploadFile | None = File(None),
    target_tag: str = Form("TARGET"),
    camera_id: str = Form("drone-a3"),
    duration_sec: int = Form(1),
    confidence: float = Form(0.92),
    lat: float | None = Form(None),
    lon: float | None = Form(None),
    note: str = Form(""),
    _: dict[str, Any] = Depends(verify_token),
):
    raw_video = await video.read()
    if len(raw_video) < 512:
        raise HTTPException(status_code=400, detail="File rekaman video kosong atau rusak.")
    raw_snap = await snapshot.read() if snapshot is not None else None

    eid = f"evt-rec-{int(time.time() * 100) % 10000000}"
    cid = f"clip-{eid}"
    did = f"det-{eid}"
    ts = now_wib_iso()
    dur = max(1, min(120, int(duration_sec)))
    conf = max(0.5, min(0.99, float(confidence)))

    await asyncio.to_thread(save_recorded_target_clip, eid, raw_video, raw_snap)

    with get_conn() as conn:
        cfg = get_config_dict(conn)
        drone = cfg["drone"]
        if lat is None or lon is None:
            yaw_deg = float(drone.get("gimbal_yaw_deg", 55.0))
            ahead_m = 95.0
            rad = math.radians(90.0 - yaw_deg)
            det_lat = round(float(drone["lat"]) + (math.sin(rad) * ahead_m) / 111320.0, 6)
            det_lon = round(
                float(drone["lon"])
                + (math.cos(rad) * ahead_m) / (111320.0 * math.cos(math.radians(float(drone["lat"])))),
                6,
            )
        else:
            det_lat = round(float(lat), 6)
            det_lon = round(float(lon), 6)

        active_agents = conn.execute(
            "SELECT * FROM personnel WHERE binding_status = 'TERIKAT'"
        ).fetchall()
        nearest_agent = None
        nearest_dist = 9999.0
        for ag in active_agents:
            d = haversine_m(det_lat, det_lon, ag["lat"], ag["lon"])
            if d < nearest_dist:
                nearest_dist = d
                nearest_agent = ag

        if not (MEDIA_DIR / f"{eid}.jpg").exists():
            ensure_snapshot(eid, camera_id, "NON_ANGGOTA", conf, det_lat, det_lon)

        op_note = note.strip() or f"Auto-Rekam Target {target_tag} ({dur}d) saat melintas di kamera {camera_id.upper()}."
        nearby_code = nearest_agent["code"] if nearest_agent else "DRONE-A3"

        conn.execute(
            "INSERT INTO iff_detections VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (did, eid, camera_id, "NON_ANGGOTA", round(conf, 2), json.dumps([0.36, 0.34, 0.12, 0.24]), None, round(nearest_dist, 1), det_lat, det_lon, "BARU", "AUTO_TARGET_REC", ts),
        )
        conn.execute(
            "INSERT INTO evidence_clips (id, event_id, camera_id, iff_class, confidence, duration_sec, lat, lon, nearby_agent_code, status_action, operator_note, created_at, pipeline_source, smart_tag_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (cid, eid, camera_id, "NON_ANGGOTA", round(conf, 2), dur, det_lat, det_lon, nearby_code, "BARU", op_note, ts, "BODYCAM_SMART_TAG_DRONE", ""),
        )
        aid = f"alt-rec-{int(time.time() * 100) % 1000000}"
        alt_title = f"Rekaman Target Tersimpan: {target_tag} ({dur}d)"
        alt_detail = f"Video pelacakan AI {camera_id.upper()} tersimpan ke Galeri Bukti ({eid})."
        conn.execute(
            "INSERT INTO field_alerts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (aid, "DANGER", alt_title, alt_detail, det_lat, det_lon, eid, ts),
        )
        row = dict(conn.execute("SELECT * FROM evidence_clips WHERE event_id=?", (eid,)).fetchone())

    await hub.broadcast("iff.detection", {
        "id": did,
        "frigate_event_id": eid,
        "camera_id": camera_id,
        "iff_class": "NON_ANGGOTA",
        "confidence": round(conf, 2),
        "bbox": [0.36, 0.34, 0.12, 0.24],
        "matched_personnel_id": None,
        "distance_to_nearest_agent_m": round(nearest_dist, 1),
        "lat": det_lat,
        "lon": det_lon,
        "status_action": "BARU",
        "confirmed_by_mode": "AUTO_TARGET_REC",
        "created_at": ts,
    })
    await hub.broadcast("alert.created", {
        "id": aid,
        "severity": "DANGER",
        "title": alt_title,
        "detail": alt_detail,
        "lat": det_lat,
        "lon": det_lon,
        "event_id": eid,
        "created_at": ts,
    })
    return row


@app.get("/api/evidence/export")
def export_evidence_csv(_: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM evidence_clips ORDER BY created_at DESC").fetchall()
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["event_id", "camera_id", "iff_class", "confidence", "duration_sec", "lat", "lon", "nearby_agent_code", "status_action", "operator_note", "created_at"])
    for r in rows:
        writer.writerow([r["event_id"], r["camera_id"], r["iff_class"], r["confidence"], r["duration_sec"], r["lat"], r["lon"], r["nearby_agent_code"], r["status_action"], r["operator_note"], r["created_at"]])
    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=solu_evidence_log.csv"},
    )


@app.get("/api/events/{event_id}/snapshot.jpg")
def get_event_snapshot(event_id: str, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM evidence_clips WHERE event_id=?", (event_id,)).fetchone()
    if row:
        p = ensure_snapshot(row["event_id"], row["camera_id"], row["iff_class"], row["confidence"], row["lat"], row["lon"])
    else:
        p = ensure_snapshot(event_id, "drone-a3", "NON_ANGGOTA", 0.88, -6.208742, 106.845615)
    return FileResponse(p, media_type="image/jpeg")


@app.get("/api/events/{event_id}/clip.mp4")
def get_event_clip(event_id: str, _: dict[str, Any] = Depends(verify_token)):
    mp4_direct = MEDIA_DIR / f"{event_id}.mp4"
    if mp4_direct.exists() and mp4_direct.stat().st_size > 1024:
        return FileResponse(mp4_direct, media_type="video/mp4")
    webm_direct = MEDIA_DIR / f"{event_id}.webm"
    if webm_direct.exists() and webm_direct.stat().st_size > 1024:
        return FileResponse(webm_direct, media_type="video/webm")
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM evidence_clips WHERE event_id=?", (event_id,)).fetchone()
    if row:
        p = ensure_clip_mp4(row["event_id"], row["camera_id"], row["iff_class"], row["confidence"], row["lat"], row["lon"])
    else:
        p = ensure_clip_mp4(event_id, "drone-a3", "NON_ANGGOTA", 0.88, -6.208742, 106.845615)
    return FileResponse(
        p,
        media_type="video/mp4",
        headers={"Cache-Control": "no-store, must-revalidate"},
    )


# ---------- Live MJPEG, Sample Surveillance & Public HLS Proxy ----------
@app.get("/api/streams/{camera_id}.mjpeg")
async def stream_mjpeg(camera_id: str, _: dict[str, Any] = Depends(verify_token)):
    return StreamingResponse(
        mjpeg_generator(camera_id),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@app.get("/api/streams/sample/{sample_name}")
def get_sample_video(sample_name: str, _: dict[str, Any] = Depends(verify_token)):
    allowed = {
        "drone-corridor-patrol.mp4",
        "drone-crowd-patrol.mp4",
        "people-detection.mp4",
        "street-pedestrian.mp4",
        "bodycam-agent-01.mp4",
        "bodycam-agent-02.mp4",
        "bodycam-agent-03.mp4",
    }
    if sample_name not in allowed:
        raise HTTPException(status_code=404, detail="Sample video tidak ditemukan.")
    p = MEDIA_DIR / "samples" / sample_name
    if not p.exists():
        raise HTTPException(status_code=404, detail="File sample belum tersedia.")
    return FileResponse(
        p,
        media_type="video/mp4",
        headers={"Cache-Control": "no-store, must-revalidate"},
    )


def _validate_public_url(raw_url: str) -> str:
    parsed = urllib.parse.urlparse(raw_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="URL stream harus http:// atau https:// yang valid.")
    try:
        ip_str = socket.gethostbyname(parsed.hostname)
        ip_obj = ipaddress.ip_address(ip_str)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
            raise HTTPException(status_code=400, detail="Akses ke alamat jaringan privat tidak diizinkan.")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Host tidak dapat di-resolve: {exc}") from exc
    return raw_url


@app.get("/api/streams/proxy-hls")
def proxy_public_hls(
    url: str = Query(..., min_length=8),
    token: str = Query(...),
):
    verify_token(authorization=None, token=token)
    safe_url = _validate_public_url(url)
    req = urllib.request.Request(safe_url, headers={"User-Agent": "SOLU-CommandCenter/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            content_type = resp.headers.get("Content-Type", "application/octet-stream")
            body = resp.read()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Gagal mengambil stream publik: {exc}") from exc

    is_m3u8 = safe_url.split("?")[0].lower().endswith(".m3u8") or "mpegurl" in content_type.lower()
    if is_m3u8:
        text = body.decode("utf-8", errors="replace")
        rewritten_lines: list[str] = []
        for line in text.splitlines():
            s = line.strip()
            if s and not s.startswith("#"):
                abs_url = urllib.parse.urljoin(safe_url, s)
                proxied = f"/api/streams/proxy-hls?url={urllib.parse.quote(abs_url, safe='')}&token={urllib.parse.quote(token, safe='')}"
                rewritten_lines.append(proxied)
            else:
                rewritten_lines.append(line)
        return Response(
            content="\n".join(rewritten_lines),
            media_type="application/vnd.apple.mpegurl",
            headers={"Access-Control-Allow-Origin": "*"},
        )

    return Response(
        content=body,
        media_type=content_type,
        headers={"Access-Control-Allow-Origin": "*"},
    )


class BrowserDetectBody(BaseModel):
    camera_id: str = "drone-a3"
    confidence: float = Field(..., ge=0.1, le=1.0)
    bbox: list[float] = Field(default_factory=lambda: [0.4, 0.4, 0.1, 0.2])
    source_label: str = "Drone Crowd Patrol / Browser COCO-SSD"
    matched_personnel_id: str | None = None
    snapshot_data_url: str | None = None


@app.post("/api/iff/browser-detect")
async def ingest_browser_detection(body: BrowserDetectBody, _: dict[str, Any] = Depends(verify_token)):
    now_iso = now_wib_iso()
    eid = f"evt-ai-{int(time.time() * 10) % 1000000}"
    did = f"det-{eid}"
    cid = f"clip-{eid}"

    with get_conn() as conn:
        cfg = get_config_dict(conn)
        drone = cfg["drone"]
        st_dwithin_m = float(cfg.get("st_dwithin_m", 25))
        drone_mode = cfg.get("drone_mode", "MSDK_V5_AUTO")

        # Project geometrically into Drone A3's 46° camera FOV cone along gimbal_yaw_deg
        cx = body.bbox[0] + (body.bbox[2] / 2.0 if len(body.bbox) >= 4 else 0.0)
        cy = body.bbox[1] + (body.bbox[3] / 2.0 if len(body.bbox) >= 4 else 0.0)
        ray_deg = float(drone.get("gimbal_yaw_deg", 55.0)) + (cx - 0.5) * 46.0
        ahead_m = 35.0 + max(0.0, min(1.0, 1.0 - cy)) * 145.0
        rad = math.radians(90.0 - ray_deg)
        det_lat = round(float(drone["lat"]) + (math.sin(rad) * ahead_m) / 111320.0, 6)
        det_lon = round(float(drone["lon"]) + (math.cos(rad) * ahead_m) / (111320.0 * math.cos(math.radians(float(drone["lat"])))), 6)

        active_agents = conn.execute(
            "SELECT * FROM personnel WHERE binding_status = 'TERIKAT'"
        ).fetchall()
        explicit_agent = None
        if body.matched_personnel_id:
            for ag in active_agents:
                if ag["id"] == body.matched_personnel_id:
                    explicit_agent = ag
                    det_lat = round(float(ag["lat"]), 6)
                    det_lon = round(float(ag["lon"]), 6)
                    break

        nearest_agent = explicit_agent
        nearest_dist = 4.8 if explicit_agent is not None else 9999.0
        if explicit_agent is None:
            for ag in active_agents:
                d = haversine_m(det_lat, det_lon, ag["lat"], ag["lon"])
                if d < nearest_dist:
                    nearest_dist = d
                    nearest_agent = ag

        if explicit_agent is not None:
            iff_class = "ANGGOTA"
            matched_id = explicit_agent["id"]
        elif drone_mode == "SEMI_AUTO":
            iff_class = "AMBIGU"
            matched_id = None
        elif nearest_dist <= st_dwithin_m and nearest_agent is not None:
            iff_class = "ANGGOTA"
            matched_id = nearest_agent["id"]
        else:
            iff_class = "NON_ANGGOTA"
            matched_id = None

        # Save real captured frame if sent from browser canvas
        if body.snapshot_data_url and "," in body.snapshot_data_url:
            try:
                raw_b64 = body.snapshot_data_url.split(",", 1)[1]
                (MEDIA_DIR / f"{eid}.jpg").write_bytes(base64.b64decode(raw_b64))
            except Exception:
                ensure_snapshot(eid, body.camera_id, iff_class, body.confidence, det_lat, det_lon)
        else:
            ensure_snapshot(eid, body.camera_id, iff_class, body.confidence, det_lat, det_lon)

        conn.execute(
            "INSERT INTO iff_detections VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (did, eid, body.camera_id, iff_class, round(body.confidence, 2), json.dumps(body.bbox), matched_id, round(nearest_dist, 1), det_lat, det_lon, "BARU", "BROWSER_COCO_SSD", now_iso),
        )
        conn.execute(
            "INSERT INTO evidence_clips (id, event_id, camera_id, iff_class, confidence, duration_sec, lat, lon, nearby_agent_code, status_action, operator_note, created_at, pipeline_source, smart_tag_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (cid, eid, body.camera_id, iff_class, round(body.confidence, 2), 8, det_lat, det_lon, nearest_agent["code"] if nearest_agent else "DRONE-A3", "BARU", f"Deteksi real-time {body.source_label} ({int(body.confidence*100)}%).", now_iso, "BODYCAM_SMART_TAG_DRONE", nearest_agent["smart_tag_id"] if nearest_agent else ""),
        )

        new_det = {
            "id": did,
            "frigate_event_id": eid,
            "camera_id": body.camera_id,
            "iff_class": iff_class,
            "confidence": round(body.confidence, 2),
            "bbox": body.bbox,
            "matched_personnel_id": matched_id,
            "distance_to_nearest_agent_m": round(nearest_dist, 1),
            "lat": det_lat,
            "lon": det_lon,
            "status_action": "BARU",
            "confirmed_by_mode": "BROWSER_COCO_SSD",
            "created_at": now_iso,
        }

        new_alert = None
        if iff_class in ("NON_ANGGOTA", "AMBIGU"):
            aid = f"alt-ai-{int(time.time() * 10) % 100000}"
            sev = "DANGER" if iff_class == "NON_ANGGOTA" else "WARNING"
            title = f"Deteksi COCO-SSD ({int(body.confidence * 100)}%): {iff_class}"
            detail = f"Dari {body.source_label} pada {det_lat:.5f}, {det_lon:.5f} (jarak {nearest_dist:.1f} m)."
            conn.execute(
                "INSERT INTO field_alerts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (aid, sev, title, detail, det_lat, det_lon, eid, now_iso),
            )
            new_alert = {
                "id": aid,
                "severity": sev,
                "title": title,
                "detail": detail,
                "lat": det_lat,
                "lon": det_lon,
                "event_id": eid,
                "created_at": now_iso,
            }

    await hub.broadcast("iff.detection", new_det)
    if new_alert:
        await hub.broadcast("alert.created", new_alert)
    return new_det


# ---------- Personnel & Secure Binding (Slide 6) ----------
@app.get("/api/personnel")
def list_personnel(
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    team_unit: str = Query("ALL"),
    binding_status: str = Query("ALL"),
    search: str = Query(""),
    _: dict[str, Any] = Depends(verify_token),
):
    q = search.strip().lower()
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM personnel ORDER BY code ASC").fetchall()
    items = []
    for r in rows:
        d = dict(r)
        if team_unit != "ALL" and d["team_unit"] != team_unit:
            continue
        if binding_status != "ALL" and d["binding_status"] != binding_status:
            continue
        if q and q not in (
            d["code"].lower()
            + " "
            + d["nrp"].lower()
            + " "
            + d["full_name"].lower()
            + " "
            + d["alias_name"].lower()
            + " "
            + (d["smart_tag_id"] or "").lower()
        ):
            continue
        items.append(d)
    return paginate(items, page, page_size)


class CreatePersonnelBody(BaseModel):
    code: str
    nrp: str
    full_name: str
    alias_name: str
    blood_type: str
    team_unit: str
    role_name: str


@app.post("/api/personnel")
def create_personnel(body: CreatePersonnelBody, _: dict[str, Any] = Depends(verify_token)):
    pid = f"pers-{int(time.time()) % 100000}"
    initials = "".join([w[0].upper() for w in body.full_name.split()[:2]]) or "AG"
    now = now_wib_iso()
    with get_conn() as conn:
        try:
            conn.execute(
                "INSERT INTO personnel VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'BELUM_TERIKAT', 0, 0, 100, 0.0, -6.2094, 106.8446, 0.0, 0.0, 500, 'POSKO', ?)",
                (pid, body.code.upper(), body.nrp.upper(), body.full_name, body.alias_name.upper(), body.blood_type, body.team_unit.upper(), body.role_name.upper(), initials, now),
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Gagal membuat profil personel (Kode/NRP duplikat): {exc}") from exc
        row = dict(conn.execute("SELECT * FROM personnel WHERE id=?", (pid,)).fetchone())
    return row


class UpdatePersonnelBody(BaseModel):
    full_name: str | None = None
    alias_name: str | None = None
    nrp: str | None = None
    blood_type: str | None = None
    team_unit: str | None = None
    role_name: str | None = None


@app.patch("/api/personnel/{person_id}")
def update_personnel(person_id: str, body: UpdatePersonnelBody, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM personnel WHERE id=?", (person_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Personel tidak ditemukan.")
        full_name = (body.full_name or row["full_name"]).strip()
        initials = "".join([w[0].upper() for w in full_name.split()[:2]]) or row["avatar_initials"]
        conn.execute(
            "UPDATE personnel SET full_name=?, alias_name=?, nrp=?, blood_type=?, team_unit=?, role_name=?, avatar_initials=?, updated_at=? WHERE id=?",
            (
                full_name,
                (body.alias_name or row["alias_name"]).upper(),
                (body.nrp or row["nrp"]).upper(),
                body.blood_type or row["blood_type"],
                (body.team_unit or row["team_unit"]).upper(),
                (body.role_name or row["role_name"]).upper(),
                initials,
                now_wib_iso(),
                person_id,
            ),
        )
        updated = dict(conn.execute("SELECT * FROM personnel WHERE id=?", (person_id,)).fetchone())
    return updated


@app.delete("/api/personnel/{person_id}")
def delete_personnel(person_id: str, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM personnel WHERE id=?", (person_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Personel tidak ditemukan.")
        conn.execute("UPDATE lora_nodes SET bound_personnel_id=NULL WHERE bound_personnel_id=?", (person_id,))
        conn.execute("DELETE FROM traccar_history WHERE personnel_id=?", (person_id,))
        conn.execute("DELETE FROM personnel WHERE id=?", (person_id,))
    return {"deleted": person_id}


class BindDeviceBody(BaseModel):
    smart_tag_id: str
    bodycam_stream_id: str | None = None


@app.post("/api/personnel/{person_id}/bind")
def bind_personnel(person_id: str, body: BindDeviceBody, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        person = conn.execute("SELECT * FROM personnel WHERE id=?", (person_id,)).fetchone()
        if not person:
            raise HTTPException(status_code=404, detail="Personel tidak ditemukan.")
        tag_taken = conn.execute(
            "SELECT code FROM personnel WHERE smart_tag_id=? AND id!=?",
            (body.smart_tag_id, person_id),
        ).fetchone()
        if tag_taken:
            raise HTTPException(status_code=409, detail=f"Smart Tag {body.smart_tag_id} sudah terikat ke {tag_taken['code']}.")
        if body.bodycam_stream_id:
            cam_taken = conn.execute(
                "SELECT code FROM personnel WHERE bodycam_stream_id=? AND id!=?",
                (body.bodycam_stream_id, person_id),
            ).fetchone()
            if cam_taken:
                raise HTTPException(status_code=409, detail=f"Bodycam {body.bodycam_stream_id} sudah dipakai oleh {cam_taken['code']}.")

        # Clear old node link if any
        conn.execute("UPDATE lora_nodes SET bound_personnel_id=NULL WHERE bound_personnel_id=?", (person_id,))
        conn.execute("UPDATE lora_nodes SET bound_personnel_id=? WHERE node_id=?", (person_id, body.smart_tag_id))
        conn.execute(
            "UPDATE personnel SET smart_tag_id=?, bodycam_stream_id=?, binding_status='TERIKAT', smart_tag_active=1, bodycam_active=?, movement_state='ACTIVE', updated_at=? WHERE id=?",
            (body.smart_tag_id, body.bodycam_stream_id, 1 if body.bodycam_stream_id else 0, now_wib_iso(), person_id),
        )
        updated = dict(conn.execute("SELECT * FROM personnel WHERE id=?", (person_id,)).fetchone())
    return updated


@app.post("/api/personnel/{person_id}/unbind")
def unbind_personnel(person_id: str, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        person = conn.execute("SELECT * FROM personnel WHERE id=?", (person_id,)).fetchone()
        if not person:
            raise HTTPException(status_code=404, detail="Personel tidak ditemukan.")
        conn.execute("UPDATE lora_nodes SET bound_personnel_id=NULL WHERE bound_personnel_id=?", (person_id,))
        conn.execute(
            "UPDATE personnel SET smart_tag_id=NULL, bodycam_stream_id=NULL, binding_status='BELUM_TERIKAT', smart_tag_active=0, bodycam_active=0, movement_state='POSKO', updated_at=? WHERE id=?",
            (now_wib_iso(), person_id),
        )
        updated = dict(conn.execute("SELECT * FROM personnel WHERE id=?", (person_id,)).fetchone())
    return updated


@app.get("/api/personnel/{person_id}/avatar.jpg")
def get_personnel_avatar(person_id: str, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT avatar_initials, team_unit FROM personnel WHERE id=?", (person_id,)).fetchone()
    initials = row["avatar_initials"] if row else "AG"
    team = row["team_unit"] if row else "ALPHA"
    p = ensure_avatar_jpg(person_id, initials, team)
    return FileResponse(p, media_type="image/jpeg")


@app.post("/api/personnel/{person_id}/avatar")
async def upload_personnel_avatar(
    person_id: str,
    file: UploadFile = File(...),
    _: dict[str, Any] = Depends(verify_token),
):
    raw = await file.read()
    if len(raw) == 0:
        raise HTTPException(status_code=400, detail="File foto kosong.")
    save_uploaded_avatar(person_id, raw)
    return {"ok": True, "personnel_id": person_id}


@app.get("/api/personnel/{person_id}/history")
def personnel_traccar_history(person_id: str, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT lat, lon, speed_mps, recorded_at FROM traccar_history WHERE personnel_id=? ORDER BY id DESC LIMIT 40",
            (person_id,),
        ).fetchall()
    return {"personnel_id": person_id, "points": [dict(r) for r in reversed(rows)]}


# ---------- Targets Watchlist, Zones & Extraction ----------
@app.get("/api/targets")
def list_targets(
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    status: str = Query("ALL"),
    search: str = Query(""),
    _: dict[str, Any] = Depends(verify_token),
):
    q = search.strip().lower()
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM target_profiles ORDER BY updated_at DESC").fetchall()
    items = []
    for r in rows:
        d = dict(r)
        if status != "ALL" and d["status"] != status:
            continue
        if q and q not in (
            d["codename"].lower()
            + " "
            + d["full_name"].lower()
            + " "
            + d["distinctive_marks"].lower()
            + " "
            + d["last_location_text"].lower()
        ):
            continue
        items.append(d)
    return paginate(items, page, page_size)


class TargetBody(BaseModel):
    codename: str
    full_name: str
    status: str = "TERPANTAU"
    height_cm: str = "170 cm ± 3"
    weight_kg: str = "68 kg ± 4"
    hair_color: str = "Hitam"
    distinctive_marks: str = ""
    last_location_text: str = "Koridor Jl. Manggarai Utara, Jakarta Selatan"
    travel_history_7d: str = "-"
    last_post_summary: str = "-"
    intel_topic: str = "keamanan"
    intel_group: str = "bravo_unit"
    lat: float = -6.20928
    lon: float = 106.84958
    snapshot_event_id: str | None = "evt-001"


@app.post("/api/targets")
def create_target(body: TargetBody, _: dict[str, Any] = Depends(verify_token)):
    tid = f"tgt-{int(time.time()) % 100000}"
    now = now_wib_iso()
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO target_profiles VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (tid, body.codename.upper(), body.full_name, body.status, body.height_cm, body.weight_kg, body.hair_color, body.distinctive_marks, body.last_location_text, body.travel_history_7d, body.last_post_summary, body.intel_topic, body.intel_group, body.lat, body.lon, body.snapshot_event_id, now),
        )
        row = dict(conn.execute("SELECT * FROM target_profiles WHERE id=?", (tid,)).fetchone())
    return row


class TargetPatchBody(BaseModel):
    status: str | None = None
    distinctive_marks: str | None = None
    last_location_text: str | None = None
    intel_topic: str | None = None


@app.patch("/api/targets/{target_id}")
def patch_target(target_id: str, body: TargetPatchBody, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM target_profiles WHERE id=?", (target_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Target tidak ditemukan.")
        conn.execute(
            "UPDATE target_profiles SET status=?, distinctive_marks=?, last_location_text=?, intel_topic=?, updated_at=? WHERE id=?",
            (
                body.status or row["status"],
                body.distinctive_marks if body.distinctive_marks is not None else row["distinctive_marks"],
                body.last_location_text if body.last_location_text is not None else row["last_location_text"],
                body.intel_topic if body.intel_topic is not None else row["intel_topic"],
                now_wib_iso(),
                target_id,
            ),
        )
        updated = dict(conn.execute("SELECT * FROM target_profiles WHERE id=?", (target_id,)).fetchone())
    return updated


@app.delete("/api/targets/{target_id}")
def delete_target(target_id: str, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        conn.execute("DELETE FROM target_profiles WHERE id=?", (target_id,))
    return {"deleted": target_id}


@app.get("/api/zones")
def list_zones(page: int = Query(1, ge=1), page_size: int = Query(10, ge=1, le=50), _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM operation_zones ORDER BY id ASC").fetchall()
    items = [{**dict(r), "polygon": json.loads(r["polygon_json"])} for r in rows]
    return paginate(items, page, page_size)


class CreateZoneBody(BaseModel):
    name: str
    sector_code: str
    status: str = Field(default="BELUM_STERIL", pattern="^(BELUM_STERIL|DALAM_SWEEPING|STERIL)$")
    polygon: list[list[float]] | None = None
    center_lat: float | None = None
    center_lon: float | None = None
    radius_m: int = Field(default=150, ge=15, le=3000)
    notes: str = "Zona radius baru ditambahkan operator."


@app.post("/api/zones")
async def create_zone(body: CreateZoneBody, _: dict[str, Any] = Depends(verify_token)):
    if body.center_lat is not None and body.center_lon is not None:
        poly = make_circle_polygon(body.center_lon, body.center_lat, body.radius_m)
    elif body.polygon and len(body.polygon) >= 3:
        poly = list(body.polygon)
        if poly[0] != poly[-1]:
            poly.append(poly[0])
    else:
        raise HTTPException(status_code=400, detail="Masukkan titik pusat & radius atau minimal 3 titik poligon.")
    zid = f"zone-{int(time.time() * 10) % 1000000}"
    now = now_wib_iso()
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO operation_zones VALUES (?, ?, ?, ?, ?, ?, ?)",
            (zid, body.name, body.sector_code.upper(), body.status, json.dumps(poly), body.notes, now),
        )
        created = dict(conn.execute("SELECT * FROM operation_zones WHERE id=?", (zid,)).fetchone())
        created["polygon"] = poly
    await hub.broadcast("area.status_changed", created)
    return created


@app.delete("/api/zones/{zone_id}")
async def delete_zone(zone_id: str, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        conn.execute("DELETE FROM operation_zones WHERE id=?", (zone_id,))
    await hub.broadcast("area.deleted", {"id": zone_id})
    return {"deleted": zone_id}


class UpdateZoneBody(BaseModel):
    name: str | None = None
    sector_code: str | None = None
    status: str | None = Field(default=None, pattern="^(BELUM_STERIL|DALAM_SWEEPING|STERIL)$")
    center_lat: float | None = None
    center_lon: float | None = None
    radius_m: int | None = Field(default=None, ge=15, le=3000)
    notes: str | None = None


@app.patch("/api/zones/{zone_id}")
async def update_zone(zone_id: str, body: UpdateZoneBody, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM operation_zones WHERE id=?", (zone_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Sektor tidak ditemukan.")
        cur_poly = json.loads(row["polygon_json"])
        if body.center_lat is not None and body.center_lon is not None and body.radius_m is not None:
            poly = make_circle_polygon(body.center_lon, body.center_lat, body.radius_m)
        elif body.radius_m is not None and cur_poly:
            ring = cur_poly[:-1] if len(cur_poly) > 1 and cur_poly[0] == cur_poly[-1] else cur_poly
            c_lon = sum(p[0] for p in ring) / len(ring)
            c_lat = sum(p[1] for p in ring) / len(ring)
            poly = make_circle_polygon(c_lon, c_lat, body.radius_m)
        else:
            poly = cur_poly

        conn.execute(
            "UPDATE operation_zones SET name=?, sector_code=?, status=?, polygon_json=?, notes=?, updated_at=? WHERE id=?",
            (
                body.name if body.name is not None else row["name"],
                body.sector_code.upper() if body.sector_code is not None else row["sector_code"],
                body.status if body.status is not None else row["status"],
                json.dumps(poly),
                body.notes if body.notes is not None else row["notes"],
                now_wib_iso(),
                zone_id,
            ),
        )
        updated = dict(conn.execute("SELECT * FROM operation_zones WHERE id=?", (zone_id,)).fetchone())
        updated["polygon"] = poly
    await hub.broadcast("area.status_changed", updated)
    return updated


class ZoneStatusBody(BaseModel):
    status: str = Field(..., pattern="^(BELUM_STERIL|DALAM_SWEEPING|STERIL)$")
    notes: str | None = None


@app.patch("/api/zones/{zone_id}/status")
async def update_zone_status(zone_id: str, body: ZoneStatusBody, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM operation_zones WHERE id=?", (zone_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Zona operasi tidak ditemukan.")
        conn.execute(
            "UPDATE operation_zones SET status=?, notes=?, updated_at=? WHERE id=?",
            (body.status, body.notes if body.notes is not None else row["notes"], now_wib_iso(), zone_id),
        )
        updated = dict(conn.execute("SELECT * FROM operation_zones WHERE id=?", (zone_id,)).fetchone())
        updated["polygon"] = json.loads(updated["polygon_json"])
    await hub.broadcast("area.status_changed", updated)
    return updated


class ExtractionPlanBody(BaseModel):
    personnel_id: str
    rally_lat: float
    rally_lon: float
    pace_mps: float = 2.2


@app.post("/api/extraction/plan")
def plan_extraction(body: ExtractionPlanBody, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        person = conn.execute("SELECT * FROM personnel WHERE id=?", (body.personnel_id,)).fetchone()
        if not person:
            raise HTTPException(status_code=404, detail="Personel tidak ditemukan.")
        red_targets = conn.execute(
            "SELECT id, codename, lat, lon, status FROM target_profiles WHERE status IN ('TERPANTAU', 'WATCHLIST')"
        ).fetchall()

    start_lat, start_lon = person["lat"], person["lon"]
    route_coords: list[list[float]] = []
    dist_m = haversine_m(start_lat, start_lon, body.rally_lat, body.rally_lon)
    try:
        import urllib.request
        osrm_url = (
            f"https://router.project-osrm.org/route/v1/foot/"
            f"{start_lon},{start_lat};{body.rally_lon},{body.rally_lat}?overview=full&geometries=geojson"
        )
        with urllib.request.urlopen(osrm_url, timeout=2.0) as resp:
            osrm_data = json.load(resp)
            if osrm_data.get("routes"):
                route_coords = osrm_data["routes"][0]["geometry"]["coordinates"]
                dist_m = float(osrm_data["routes"][0].get("distance", dist_m))
    except Exception:
        pass

    if not route_coords:
        mid_lat = (start_lat + body.rally_lat) / 2 + 0.00025
        mid_lon = (start_lon + body.rally_lon) / 2 - 0.00020
        route_coords = [[start_lon, start_lat], [mid_lon, mid_lat], [body.rally_lon, body.rally_lat]]

    eta_sec = int(dist_m / max(0.8, body.pace_mps))

    hazards = []
    for t in red_targets:
        min_d = min(
            haversine_m(pt[1], pt[0], t["lat"], t["lon"])
            for pt in route_coords[:: max(1, len(route_coords) // 8)]
        )
        if min_d < 350:
            hazards.append({"id": t["id"], "codename": t["codename"], "distance_to_corridor_m": round(min_d, 1), "lat": t["lat"], "lon": t["lon"]})

    return {
        "personnel_code": person["code"],
        "personnel_name": person["full_name"],
        "route_coords": route_coords,
        "distance_m": round(dist_m, 1),
        "eta_seconds": eta_sec,
        "hazards": hazards,
        "corridor_clear": len(hazards) == 0,
    }


# ---------- System, Devices & LoRa AS923-2 ----------
@app.get("/api/system/overview")
def system_overview(_: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        cfg = get_config_dict(conn)
        ev_count = conn.execute("SELECT COUNT(*) FROM evidence_clips").fetchone()[0]
        agent_count = conn.execute("SELECT COUNT(*) FROM personnel WHERE binding_status='TERIKAT'").fetchone()[0]
    return {
        "config": cfg,
        "services": [
            {"name": "Command API & Cross-Match", "status": "HEALTHY", "latency_ms": 11, "detail": f"Alur Bodycam → Smart Tag → Drone A3 aktif ({ev_count} log)"},
            {"name": "Media Relay (3× Bodycam + Drone)", "status": "HEALTHY", "latency_ms": 18, "detail": f"{len(cfg.get('bodycams', []))} kanal Bodycam + 1 kanal Drone A3 tersinkron"},
            {"name": "Smart Tag Mesh (AS923-2)", "status": "HEALTHY", "latency_ms": 9, "detail": f"{agent_count} unit aktif • Radius aman {cfg.get('st_dwithin_m', 25)} m"},
        ],
        "storage": {
            "nvme_used_gb": round(2.4 + ev_count * 0.01, 2),
            "nvme_total_gb": 512.0,
            "gpu_temp_c": 54,
            "gpu_vram_pct": 32,
            "retention_days": 5,
        },
    }


class SystemConfigPatch(BaseModel):
    drone_mode: str | None = None
    st_dwithin_m: int | None = None
    drone_coverage_radius_m: int | None = None
    pipeline_latency_ms: int | None = None
    ai_confidence_min: float | None = None
    lora_hop_limit: int | None = None
    smart_position_enabled: bool | None = None
    dem_correction_enabled: bool | None = None
    bodycams: list[dict[str, Any]] | None = None


@app.patch("/api/system/config")
async def patch_system_config(body: SystemConfigPatch, _: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        data = body.model_dump(exclude_none=True)
        rad = data.pop("drone_coverage_radius_m", None)
        for k, v in data.items():
            set_config_value(conn, k, v)
        if rad is not None:
            cur_cfg = get_config_dict(conn)
            drone = dict(cur_cfg.get("drone", {}))
            drone["coverage_radius_m"] = max(40, min(2000, int(rad)))
            set_config_value(conn, "drone", drone)
        cfg = get_config_dict(conn)
    await hub.broadcast("system.config_updated", cfg)
    return cfg


@app.get("/api/system/lora-nodes")
def list_lora_nodes(
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    _: dict[str, Any] = Depends(verify_token),
):
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT l.*, p.code AS bound_agent_code, p.full_name AS bound_agent_name
            FROM lora_nodes l
            LEFT JOIN personnel p ON l.bound_personnel_id = p.id
            ORDER BY l.node_id ASC
            """
        ).fetchall()
    return paginate([dict(r) for r in rows], page, page_size)


@app.post("/api/system/reset-logs")
async def reset_operation_logs(_: dict[str, Any] = Depends(verify_token)):
    with get_conn() as conn:
        conn.execute("DELETE FROM evidence_clips")
        conn.execute("DELETE FROM iff_detections")
        conn.execute("DELETE FROM field_alerts")
        now = now_wib_iso()
        conn.execute(
            "INSERT INTO field_alerts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                f"alt-reset-{int(time.time()) % 100000}",
                "INFO",
                "Log kamera & peringatan direset bersih",
                "Siap menerima rekaman baru dari pencocokan Bodycam + Smart Tag + Drone A3.",
                -6.208340,
                106.847980,
                None,
                now,
            ),
        )
    for p in MEDIA_DIR.glob("evt-*"):
        p.unlink(missing_ok=True)
    await hub.broadcast("logs.reset", {"ts": now_wib_iso()})
    return {"cleared": True, "ts": now_wib_iso()}


@app.post("/api/system/reset-demo")
def reset_demo_db(_: dict[str, Any] = Depends(verify_token)):
    if DB_PATH.exists():
        DB_PATH.unlink()
    init_db()
    hub.drone_ring_buffer.clear()
    return {"reset": True, "ts": now_wib_iso()}


# ---------- WebSocket ----------
@app.websocket("/ws/command")
async def ws_command(websocket: WebSocket, token: str | None = Query(default=None)):
    if not token:
        await websocket.close(code=4401)
        return
    try:
        jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
    except jwt.PyJWTError:
        await websocket.close(code=4401)
        return

    await hub.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(websocket)
    except Exception:
        hub.disconnect(websocket)


# ---------- Phone-to-Bodycam Live Bridge (WebRTC Signal + Frame Relay + LAN App MJPEG) ----------
CAM_BRIDGE: dict[str, dict[str, Any]] = {}
BRIDGE_KEYS_FILE = MEDIA_DIR / ".bridge_keys.json"


def _load_bridge_keys() -> dict[str, dict[str, Any]]:
    if BRIDGE_KEYS_FILE.exists():
        try:
            return json.loads(BRIDGE_KEYS_FILE.read_text())
        except Exception:
            pass
    return {}


def _save_bridge_keys() -> None:
    payload = {
        slot: {"key": br["key"], "key_exp": br["key_exp"]}
        for slot, br in CAM_BRIDGE.items()
        if br.get("key")
    }
    try:
        BRIDGE_KEYS_FILE.write_text(json.dumps(payload))
    except Exception:
        pass


def _get_bridge(slot: str) -> dict[str, Any]:
    if slot not in CAM_BRIDGE:
        saved = _load_bridge_keys().get(slot, {})
        CAM_BRIDGE[slot] = {
            "key": saved.get("key"),
            "key_exp": float(saved.get("key_exp", 0.0)),
            "mode": None,
            "signals": [],
            "last_frame": None,
            "last_frame_ts": 0.0,
            "last_active_ts": 0.0,
            "lan_url": None,
        }
    return CAM_BRIDGE[slot]


def _verify_bridge_access(
    slot: str,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    k: str | None = Query(default=None),
) -> None:
    if k:
        br = _get_bridge(slot)
        if br["key"] and secrets.compare_digest(k, br["key"]) and time.time() < br["key_exp"]:
            return
    verify_token(authorization=authorization, token=token)


@app.get("/api/system/network-info")
def get_network_info(_: dict[str, Any] = Depends(verify_token)):
    lan_ip = "127.0.0.1"
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        lan_ip = sock.getsockname()[0]
        sock.close()
    except Exception:
        try:
            lan_ip = socket.gethostbyname(socket.gethostname())
        except Exception:
            pass
    return {
        "lan_ip": lan_ip,
        "frontend_port": 3010,
        "backend_port": 8010,
        "https_port": 3443,
        "public_domain": "https://pastrol.tiraa.my.id",
    }


@app.post("/api/cam-bridge/{slot}/session")
def create_bridge_session(slot: str, _: dict[str, Any] = Depends(verify_token)):
    br = _get_bridge(slot)
    if not br["key"] or time.time() > br["key_exp"] - 600:
        br["key"] = secrets.token_urlsafe(12)
    br["key_exp"] = time.time() + 12 * 3600
    _save_bridge_keys()
    return {"slot": slot, "bridge_key": br["key"], "expires_in_sec": 12 * 3600}


@app.get("/api/cam-bridge/{slot}/status")
def get_bridge_status(
    slot: str,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    k: str | None = Query(default=None),
):
    _verify_bridge_access(slot, authorization=authorization, token=token, k=k)
    br = _get_bridge(slot)
    now = time.time()
    age = round(now - br["last_active_ts"], 2) if br["last_active_ts"] > 0 else None
    is_live = False
    if br["mode"] == "lan_url" and br["lan_url"]:
        is_live = True
    elif age is not None and age < 12.0:
        is_live = True
    return {
        "slot": slot,
        "active": is_live,
        "mode": br["mode"] if is_live else None,
        "last_seen_sec": age,
        "lan_url": br["lan_url"],
    }


class BridgeSignalBody(BaseModel):
    role: str = Field(..., pattern="^(phone|viewer)$")
    type: str
    payload: Any = None
    k: str | None = None


@app.post("/api/cam-bridge/{slot}/signal")
def post_bridge_signal(
    slot: str,
    body: BridgeSignalBody,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    k: str | None = Query(default=None),
):
    _verify_bridge_access(slot, authorization=authorization, token=token, k=k or body.k)
    br = _get_bridge(slot)
    if body.type == "reset":
        br["signals"] = []
    seq = len(br["signals"]) + 1
    br["signals"].append({
        "seq": seq,
        "from": body.role,
        "type": body.type,
        "payload": body.payload,
        "ts": time.time(),
    })
    if len(br["signals"]) > 120:
        br["signals"] = br["signals"][-120:]
    if body.role == "phone":
        br["mode"] = br["mode"] or "webrtc"
        br["last_active_ts"] = time.time()
    return {"seq": seq}


@app.get("/api/cam-bridge/{slot}/signal")
def get_bridge_signals(
    slot: str,
    role: str = Query(..., pattern="^(phone|viewer)$"),
    since: int = Query(0, ge=0),
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    k: str | None = Query(default=None),
):
    _verify_bridge_access(slot, authorization=authorization, token=token, k=k)
    br = _get_bridge(slot)
    target_from = "phone" if role == "viewer" else "viewer"
    items = [s for s in br["signals"] if s["seq"] > since and s["from"] == target_from]
    last_seq = br["signals"][-1]["seq"] if br["signals"] else since
    return {"items": items, "last_seq": last_seq}


@app.post("/api/cam-bridge/{slot}/frame")
async def push_bridge_frame(
    slot: str,
    frame: UploadFile = File(...),
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    k: str | None = Query(default=None),
):
    _verify_bridge_access(slot, authorization=authorization, token=token, k=k)
    raw = await frame.read()
    if len(raw) < 128 or len(raw) > 2_000_000:
        raise HTTPException(status_code=400, detail="Frame JPEG tidak valid.")
    br = _get_bridge(slot)
    br["last_frame"] = raw
    br["last_frame_ts"] = time.time()
    br["last_active_ts"] = time.time()
    br["mode"] = "mjpeg_push"
    return {"ok": True, "bytes": len(raw)}


async def _phone_mjpeg_stream(slot: str):
    br = _get_bridge(slot)
    last_sent_ts = 0.0
    while True:
        frame = br.get("last_frame")
        fts = br.get("last_frame_ts", 0.0)
        if frame and fts != last_sent_ts:
            last_sent_ts = fts
            hdr = (
                b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                + str(len(frame)).encode()
                + b"\r\n\r\n"
            )
            yield hdr + frame + b"\r\n"
            await asyncio.sleep(0.03)
        elif frame:
            hdr = (
                b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                + str(len(frame)).encode()
                + b"\r\n\r\n"
            )
            yield hdr + frame + b"\r\n"
            await asyncio.sleep(0.25)
        else:
            await asyncio.sleep(0.08)


@app.get("/api/cam-bridge/{slot}/live.mjpeg")
async def stream_bridge_mjpeg(
    slot: str,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    k: str | None = Query(default=None),
):
    _verify_bridge_access(slot, authorization=authorization, token=token, k=k)
    return StreamingResponse(
        _phone_mjpeg_stream(slot),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/cam-bridge/{slot}/latest.jpg")
def get_bridge_latest_jpg(
    slot: str,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    k: str | None = Query(default=None),
):
    _verify_bridge_access(slot, authorization=authorization, token=token, k=k)
    br = _get_bridge(slot)
    frame = br.get("last_frame")
    if not frame:
        raise HTTPException(status_code=404, detail="Belum ada frame dari kamera HP.")
    return Response(
        content=frame,
        media_type="image/jpeg",
        headers={
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        },
    )


class LanUrlBody(BaseModel):
    url: str = Field(..., min_length=10)


@app.post("/api/cam-bridge/{slot}/lan-url")
def set_bridge_lan_url(slot: str, body: LanUrlBody, _: dict[str, Any] = Depends(verify_token)):
    parsed = urllib.parse.urlparse(body.url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Masukkan URL HTTP kamera HP yang valid (mis. http://192.168.10.45:8080/video).")
    br = _get_bridge(slot)
    br["lan_url"] = body.url.strip()
    br["mode"] = "lan_url"
    br["last_active_ts"] = time.time()
    return {"slot": slot, "lan_url": br["lan_url"], "mode": "lan_url"}


@app.get("/api/cam-bridge/{slot}/lan-relay")
async def relay_lan_mjpeg(
    slot: str,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
):
    verify_token(authorization=authorization, token=token)
    br = _get_bridge(slot)
    lan_url = br.get("lan_url")
    if not lan_url:
        raise HTTPException(status_code=404, detail="URL kamera HP belum disetel.")

    try:
        req = urllib.request.Request(lan_url, headers={"User-Agent": "SOLU-BodycamBridge/1.0"})
        resp = await asyncio.to_thread(urllib.request.urlopen, req, 8)
        ctype = resp.headers.get("Content-Type", "multipart/x-mixed-replace; boundary=frame")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Gagal terhubung ke kamera HP ({lan_url}): {exc}") from exc

    async def iter_chunks():
        try:
            while True:
                chunk = await asyncio.to_thread(resp.read, 16384)
                if not chunk:
                    break
                br["last_active_ts"] = time.time()
                yield chunk
        finally:
            try:
                resp.close()
            except Exception:
                pass

    return StreamingResponse(
        iter_chunks(),
        media_type=ctype,
        headers={
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "X-Accel-Buffering": "no",
        },
    )


@app.delete("/api/cam-bridge/{slot}")
def disconnect_bridge(slot: str, _: dict[str, Any] = Depends(verify_token)):
    br = _get_bridge(slot)
    br["mode"] = None
    br["signals"] = []
    br["last_frame"] = None
    br["last_frame_ts"] = 0.0
    br["last_active_ts"] = 0.0
    br["lan_url"] = None
    return {"slot": slot, "disconnected": True}

