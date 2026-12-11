from __future__ import annotations

import asyncio
import json
import math
import random
import time
from collections import deque
from pathlib import Path
from typing import Any

from fastapi import WebSocket

from .db import get_config_dict, get_conn, haversine_m, now_wib_iso, set_config_value

PATROL_ROUTES_PATH = Path(__file__).resolve().parent / "patrol_routes.json"
PATROL_ROUTES: dict[str, list[list[float]]] = (
    json.loads(PATROL_ROUTES_PATH.read_text()) if PATROL_ROUTES_PATH.exists() else {}
)


def _bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dlam = math.radians(lon2 - lon1)
    y = math.sin(dlam) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlam)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


class CommandHub:
    """In-memory WebSocket hub + Telemetry Ring-Buffer (Redis Sorted Set simulation)."""

    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()
        self.drone_ring_buffer: deque[dict[str, Any]] = deque(maxlen=60)
        self.tick: int = 0
        self.event_seq: int = 25
        self.alert_seq: int = 5
        self._running: bool = False

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast(self, event_type: str, payload: Any) -> None:
        if not self.clients:
            return
        msg = json.dumps({"type": event_type, "payload": payload, "ts": now_wib_iso()})
        dead: list[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_text(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    def get_latency_compensated_telemetry(self, latency_ms: int) -> dict[str, Any] | None:
        if not self.drone_ring_buffer:
            return None
        target_ms = int(time.time() * 1000) - latency_ms
        best = min(self.drone_ring_buffer, key=lambda item: abs(item["timestamp_utc_ms"] - target_ms))
        return best

    async def run_loop(self) -> None:
        self._running = True
        while self._running:
            try:
                await self.step()
            except Exception:
                pass
            await asyncio.sleep(1.0)

    async def step(self) -> None:
        self.tick += 1
        now_iso = now_wib_iso()
        now_ms = int(time.time() * 1000)

        with get_conn() as conn:
            cfg = get_config_dict(conn)
            drone = cfg["drone"]
            drone_mode = cfg.get("drone_mode", "MSDK_V5_AUTO")
            st_dwithin_m = float(cfg.get("st_dwithin_m", 25))
            latency_ms = int(cfg.get("pipeline_latency_ms", 850))

            # 1. Steady Drone DJI Mini 3 GPS-hold hover & gentle pan looking ENE (55°) down the Manggarai corridor
            angle = self.tick * 0.04
            drone_lat = -6.208920 + math.sin(angle) * 0.000035
            drone_lon = 106.847150 + math.cos(angle * 0.7) * 0.00004
            heading = 55.0 + math.sin(self.tick * 0.05) * 2.5
            gimbal_yaw = 55.0 + math.sin(self.tick * 0.07) * 3.5
            gimbal_pitch = round(-45.0 + math.sin(self.tick * 0.08) * 1.5, 1)
            battery_pct = max(24, 78 - (self.tick // 45) % 50)

            drone.update({
                "lat": round(drone_lat, 6),
                "lon": round(drone_lon, 6),
                "altitude_m": round(24.5 + math.sin(self.tick * 0.09) * 0.6, 1),
                "speed_ms": round(0.6 + abs(math.cos(self.tick * 0.12)) * 0.5, 1),
                "heading_deg": round(heading, 1),
                "gimbal_pitch_deg": gimbal_pitch,
                "gimbal_yaw_deg": round(gimbal_yaw, 1),
                "battery_pct": battery_pct,
                "timestamp_utc_ms": now_ms,
                "pipeline_latency_ms": latency_ms,
                "drone_mode": drone_mode,
            })
            set_config_value(conn, "drone", drone)
            self.drone_ring_buffer.append(dict(drone))

            # 2. Move active field agents along real Jakarta street patrol routes
            active_rows = conn.execute(
                "SELECT * FROM personnel WHERE binding_status = 'TERIKAT' ORDER BY code ASC"
            ).fetchall()
            agents_payload: list[dict[str, Any]] = []
            for idx, row in enumerate(active_rows):
                code = row["code"]
                route = PATROL_ROUTES.get(code)
                if route and len(route) >= 2:
                    # Smoothly walk ~1.5 m/s along street corridor segments every 1.0s
                    progress = (self.tick * (0.2 + idx * 0.02)) % len(route)
                    i0 = int(progress)
                    i1 = (i0 + 1) % len(route)
                    frac = progress - i0
                    p0, p1 = route[i0], route[i1]
                    n_lat = round(p0[0] + (p1[0] - p0[0]) * frac, 6)
                    n_lon = round(p0[1] + (p1[1] - p0[1]) * frac, 6)
                    heading_deg = round(_bearing_deg(p0[0], p0[1], p1[0], p1[1]), 1)
                    seg_dist = haversine_m(p0[0], p0[1], p1[0], p1[1])
                    speed_mps = round(min(2.6, max(1.1, seg_dist * 0.35)), 2)
                else:
                    t = self.tick * 0.08 + idx
                    n_lat = round(row["lat"] + math.sin(t) * 0.00004, 6)
                    n_lon = round(row["lon"] + math.cos(t) * 0.00004, 6)
                    heading_deg = round((t * 40) % 360, 1)
                    speed_mps = 1.35

                dist_m = int(haversine_m(n_lat, n_lon, drone_lat, drone_lon))
                snr = round(7.6 + math.sin(self.tick * 0.1 + idx) * 1.9, 1)
                bat = max(22, row["battery_pct"] - (1 if self.tick % 120 == 0 else 0))

                conn.execute(
                    "UPDATE personnel SET lat=?, lon=?, heading_deg=?, speed_mps=?, distance_m=?, snr_db=?, battery_pct=?, updated_at=? WHERE id=?",
                    (n_lat, n_lon, heading_deg, speed_mps, dist_m, snr, bat, now_iso, row["id"]),
                )
                if row["smart_tag_id"]:
                    conn.execute(
                        "UPDATE lora_nodes SET battery_pct=?, snr_db=?, last_packet_at=? WHERE node_id=?",
                        (bat, snr, now_iso, row["smart_tag_id"]),
                    )
                if self.tick % 4 == 0:
                    conn.execute(
                        "INSERT INTO traccar_history (personnel_id, lat, lon, speed_mps, recorded_at) VALUES (?, ?, ?, ?, ?)",
                        (row["id"], n_lat, n_lon, speed_mps, now_iso),
                    )
                item = dict(row)
                item.update({
                    "lat": n_lat,
                    "lon": n_lon,
                    "heading_deg": heading_deg,
                    "speed_mps": speed_mps,
                    "distance_m": dist_m,
                    "snr_db": snr,
                    "battery_pct": bat,
                    "updated_at": now_iso,
                })
                agents_payload.append(item)

            # 3. Every 12 seconds simulate the Bodycam -> Smart Tag Location -> Drone A3 Cross-Match pipeline
            # Every human seen by a bodycam is localized via Smart Tag, matched against Drone A3 FOV, and recorded.
            new_detection = None
            new_evidence = None
            new_alert = None
            if self.tick % 12 == 0 and agents_payload:
                comp_drone = self.get_latency_compensated_telemetry(latency_ms) or drone
                ref_agent = agents_payload[(self.tick // 12) % len(agents_payload)]
                tag_id = ref_agent.get("smart_tag_id") or "!t1000e-01"
                cam_id = ref_agent.get("bodycam_stream_id") or "agent-01"

                # Scenario alternates: Anggota (verified Smart Tag near observation) vs Non-Anggota (civilian near sector)
                is_member = ((self.tick // 12) % 3) == 1
                if is_member:
                    det_lat = round(ref_agent["lat"] + random.uniform(-0.00004, 0.00004), 6)
                    det_lon = round(ref_agent["lon"] + random.uniform(-0.00004, 0.00004), 6)
                else:
                    # Pedestrian 28m-55m ahead of the bodycam along corridor, matched visually inside Drone A3 FOV
                    ray_deg = float(ref_agent.get("heading_deg") or comp_drone.get("gimbal_yaw_deg", 55.0)) + random.uniform(-14.0, 14.0)
                    ahead_m = random.uniform(28.0, 52.0)
                    rad = math.radians(90.0 - ray_deg)
                    det_lat = round(float(ref_agent["lat"]) + (math.sin(rad) * ahead_m) / 111320.0, 6)
                    det_lon = round(float(ref_agent["lon"]) + (math.cos(rad) * ahead_m) / (111320.0 * math.cos(math.radians(float(ref_agent["lat"])))), 6)

                nearest_agent = ref_agent
                nearest_dist = 9999.0
                for ag in agents_payload:
                    d = haversine_m(det_lat, det_lon, ag["lat"], ag["lon"])
                    if d < nearest_dist:
                        nearest_dist = d
                        nearest_agent = ag

                if drone_mode == "SEMI_AUTO":
                    iff_class = "AMBIGU"
                    matched_id = None
                elif nearest_dist <= st_dwithin_m and nearest_agent is not None:
                    iff_class = "ANGGOTA"
                    matched_id = nearest_agent["id"]
                else:
                    iff_class = "NON_ANGGOTA"
                    matched_id = None

                eid = f"evt-cm-{int(time.time()) % 1000000}-{self.event_seq}"
                did = f"det-{eid}"
                cid = f"clip-{eid}"
                self.event_seq += 1
                conf = round(random.uniform(0.82, 0.96), 2)
                bbox = [round(random.uniform(0.28, 0.62), 2), round(random.uniform(0.28, 0.58), 2), 0.08, 0.16]
                note = (
                    f"Bodycam {cam_id.upper()} + Smart Tag {tag_id} -> Cocok dengan Drone A3 ({'Terverifikasi Anggota' if iff_class == 'ANGGOTA' else 'Manusia Non-Anggota terekam'})."
                )

                conn.execute(
                    "INSERT INTO iff_detections VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (did, eid, cam_id, iff_class, conf, json.dumps(bbox), matched_id, round(nearest_dist, 1), det_lat, det_lon, "BARU", drone_mode, now_iso),
                )
                conn.execute(
                    "INSERT INTO evidence_clips (id, event_id, camera_id, iff_class, confidence, duration_sec, lat, lon, nearby_agent_code, status_action, operator_note, created_at, pipeline_source, smart_tag_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (cid, eid, cam_id, iff_class, conf, 10, det_lat, det_lon, nearest_agent["code"] if nearest_agent else "AGENT-01", "BARU", note, now_iso, "BODYCAM_SMART_TAG_DRONE", tag_id),
                )

                # Keep simulated feed tidy (cap auto logs at 45 latest so DB never bloats)
                conn.execute(
                    "DELETE FROM evidence_clips WHERE event_id LIKE 'evt-cm-%' AND event_id NOT IN (SELECT event_id FROM evidence_clips ORDER BY created_at DESC LIMIT 45)"
                )

                new_detection = {
                    "id": did,
                    "frigate_event_id": eid,
                    "camera_id": cam_id,
                    "iff_class": iff_class,
                    "confidence": conf,
                    "bbox": bbox,
                    "matched_personnel_id": matched_id,
                    "distance_to_nearest_agent_m": round(nearest_dist, 1),
                    "lat": det_lat,
                    "lon": det_lon,
                    "status_action": "BARU",
                    "confirmed_by_mode": drone_mode,
                    "created_at": now_iso,
                }
                new_evidence = {
                    "id": cid,
                    "event_id": eid,
                    "camera_id": cam_id,
                    "iff_class": iff_class,
                    "confidence": conf,
                    "duration_sec": 10,
                    "lat": det_lat,
                    "lon": det_lon,
                    "nearby_agent_code": nearest_agent["code"] if nearest_agent else "AGENT-01",
                    "status_action": "BARU",
                    "operator_note": note,
                    "created_at": now_iso,
                    "pipeline_source": "BODYCAM_SMART_TAG_DRONE",
                    "smart_tag_id": tag_id,
                }

                aid = f"alt-{eid}"
                sev = "SUCCESS" if iff_class == "ANGGOTA" else ("WARNING" if iff_class == "AMBIGU" else "DANGER")
                title = (
                    f"Cocok: {nearest_agent['code']} via {tag_id} × Drone A3"
                    if iff_class == "ANGGOTA"
                    else f"Terekam Manusia ({cam_id.upper()} × Drone A3)"
                )
                detail = f"Lokasi Smart Tag {det_lat:.5f}, {det_lon:.5f} • jarak ke anggota {nearest_dist:.1f} m."
                conn.execute(
                    "INSERT INTO field_alerts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (aid, sev, title, detail, det_lat, det_lon, eid, now_iso),
                )
                conn.execute(
                    "DELETE FROM field_alerts WHERE id NOT IN (SELECT id FROM field_alerts ORDER BY created_at DESC LIMIT 30)"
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

        await self.broadcast("drone.telemetry", drone)
        await self.broadcast("agent.position", agents_payload)
        if new_detection:
            await self.broadcast("iff.detection", new_detection)
        if new_evidence:
            await self.broadcast("evidence.created", new_evidence)
        if new_alert:
            await self.broadcast("alert.created", new_alert)


hub = CommandHub()
