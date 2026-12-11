from __future__ import annotations

import math
import os
import sqlite3
import json
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Generator

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "solu.db"

WIB = timezone(timedelta(hours=7))


def now_wib_iso() -> str:
    return datetime.now(WIB).isoformat(timespec="seconds")


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance in meters (PostGIS ST_DWithin equivalent)."""
    r = 6371000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


@contextmanager
def get_conn() -> Generator[sqlite3.Connection, None, None]:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS operation_zones (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                sector_code TEXT NOT NULL,
                status TEXT NOT NULL,
                polygon_json TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS personnel (
                id TEXT PRIMARY KEY,
                code TEXT UNIQUE NOT NULL,
                nrp TEXT UNIQUE NOT NULL,
                full_name TEXT NOT NULL,
                alias_name TEXT NOT NULL,
                blood_type TEXT NOT NULL,
                team_unit TEXT NOT NULL,
                role_name TEXT NOT NULL,
                avatar_initials TEXT NOT NULL,
                smart_tag_id TEXT UNIQUE,
                bodycam_stream_id TEXT UNIQUE,
                binding_status TEXT NOT NULL,
                bodycam_active INTEGER NOT NULL DEFAULT 1,
                smart_tag_active INTEGER NOT NULL DEFAULT 1,
                battery_pct INTEGER NOT NULL DEFAULT 88,
                snr_db REAL NOT NULL DEFAULT 8.5,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                heading_deg REAL NOT NULL DEFAULT 0.0,
                speed_mps REAL NOT NULL DEFAULT 1.4,
                distance_m INTEGER NOT NULL DEFAULT 450,
                movement_state TEXT NOT NULL DEFAULT 'ACTIVE',
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS traccar_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                personnel_id TEXT NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                speed_mps REAL NOT NULL DEFAULT 1.2,
                recorded_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS lora_nodes (
                node_id TEXT PRIMARY KEY,
                hardware_model TEXT NOT NULL,
                region TEXT NOT NULL,
                battery_pct INTEGER NOT NULL,
                snr_db REAL NOT NULL,
                rssi_dbm INTEGER NOT NULL,
                bound_personnel_id TEXT,
                last_packet_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS target_profiles (
                id TEXT PRIMARY KEY,
                codename TEXT NOT NULL,
                full_name TEXT NOT NULL,
                status TEXT NOT NULL,
                height_cm TEXT NOT NULL,
                weight_kg TEXT NOT NULL,
                hair_color TEXT NOT NULL,
                distinctive_marks TEXT NOT NULL,
                last_location_text TEXT NOT NULL,
                travel_history_7d TEXT NOT NULL,
                last_post_summary TEXT NOT NULL,
                intel_topic TEXT NOT NULL,
                intel_group TEXT NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                snapshot_event_id TEXT,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS iff_detections (
                id TEXT PRIMARY KEY,
                frigate_event_id TEXT NOT NULL,
                camera_id TEXT NOT NULL,
                iff_class TEXT NOT NULL,
                confidence REAL NOT NULL,
                bbox_json TEXT NOT NULL,
                matched_personnel_id TEXT,
                distance_to_nearest_agent_m REAL NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                status_action TEXT NOT NULL,
                confirmed_by_mode TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS evidence_clips (
                id TEXT PRIMARY KEY,
                event_id TEXT UNIQUE NOT NULL,
                camera_id TEXT NOT NULL,
                iff_class TEXT NOT NULL,
                confidence REAL NOT NULL,
                duration_sec INTEGER NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                nearby_agent_code TEXT,
                status_action TEXT NOT NULL,
                operator_note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS field_alerts (
                id TEXT PRIMARY KEY,
                severity TEXT NOT NULL,
                title TEXT NOT NULL,
                detail TEXT NOT NULL,
                lat REAL,
                lon REAL,
                event_id TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS system_config (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );
            """
        )

        # Seamless column migration if db existed
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(personnel)").fetchall()}
        if "heading_deg" not in cols:
            conn.execute("ALTER TABLE personnel ADD COLUMN heading_deg REAL NOT NULL DEFAULT 0.0")
        if "speed_mps" not in cols:
            conn.execute("ALTER TABLE personnel ADD COLUMN speed_mps REAL NOT NULL DEFAULT 1.4")

        ev_cols = {r["name"] for r in conn.execute("PRAGMA table_info(evidence_clips)").fetchall()}
        if "pipeline_source" not in ev_cols:
            conn.execute("ALTER TABLE evidence_clips ADD COLUMN pipeline_source TEXT NOT NULL DEFAULT 'BODYCAM_SMART_TAG_DRONE'")
        if "smart_tag_id" not in ev_cols:
            conn.execute("ALTER TABLE evidence_clips ADD COLUMN smart_tag_id TEXT NOT NULL DEFAULT ''")

        count = conn.execute("SELECT COUNT(*) FROM personnel").fetchone()[0]
        if count == 0:
            seed_data(conn)


def make_circle_polygon(lon: float, lat: float, radius_m: float, steps: int = 48) -> list[list[float]]:
    coords: list[list[float]] = []
    d_lat = radius_m / 111320.0
    d_lon = radius_m / (111320.0 * math.cos(math.radians(lat)))
    for i in range(steps + 1):
        theta = (i / steps) * math.pi * 2.0
        coords.append([round(lon + math.cos(theta) * d_lon, 6), round(lat + math.sin(theta) * d_lat, 6)])
    return coords


def seed_data(conn: sqlite3.Connection) -> None:
    now = datetime.now(WIB)

    # 1. Clean Operation Sectors as Circular Radius Rings along the single unified corridor
    zones = [
        (
            "zone-sec-1",
            "Sektor 1 — Koridor Selatan (Etalase)",
            "SEC-01",
            "DALAM_SWEEPING",
            json.dumps(make_circle_polygon(106.847520, -6.208640, 85)),
            "Radius pemetaan Sektor 1 (85 m) dipantau Bodycam AGENT-01 & Drone A3.",
            now.isoformat(timespec="seconds"),
        ),
        (
            "zone-sec-2",
            "Sektor 2 — Koridor Tengah (Utama)",
            "SEC-02",
            "DALAM_SWEEPING",
            json.dumps(make_circle_polygon(106.847980, -6.208340, 95)),
            "Radius pemetaan Sektor 2 (95 m) dipantau Bodycam AGENT-02 & Drone A3.",
            now.isoformat(timespec="seconds"),
        ),
        (
            "zone-sec-3",
            "Sektor 3 — Koridor Timur (Bangku Plaza)",
            "SEC-03",
            "BELUM_STERIL",
            json.dumps(make_circle_polygon(106.848460, -6.208060, 85)),
            "Radius pemetaan Sektor 3 (85 m) dipantau Bodycam AGENT-03 & Drone A3.",
            now.isoformat(timespec="seconds"),
        ),
    ]
    conn.executemany(
        "INSERT INTO operation_zones VALUES (?, ?, ?, ?, ?, ?, ?)",
        zones,
    )

    # 2. Personnel (AGENT-01, AGENT-02, AGENT-03 operating in Sectors 1-3 inside the same corridor)
    routes_file = Path(__file__).resolve().parent / "patrol_routes.json"
    patrol_routes = json.loads(routes_file.read_text()) if routes_file.exists() else {}
    p1 = patrol_routes.get("AGENT-01", [[-6.208740, 106.847520]])[0]
    p2 = patrol_routes.get("AGENT-02", [[-6.208420, 106.847680]])[0]
    p3 = patrol_routes.get("AGENT-03", [[-6.208480, 106.847950]])[0]

    personnel_rows = [
        ("pers-01", "AGENT-01", "NRP-89041201", "Andi Pratama", "ELANG-01", "O+", "ALPHA", "SEKTOR 1 (SELATAN)", "AP", "!t1000e-01", "agent-01", "TERIKAT", 1, 1, 91, 9.4, p1[0], p1[1], 55.0, 1.35, 46, "ACTIVE", now.isoformat(timespec="seconds")),
        ("pers-02", "AGENT-02", "NRP-91071504", "Bagas Setiawan", "ELANG-02", "A+", "ALPHA", "SEKTOR 2 (TENGAH)", "BS", "!t1000e-02", "agent-02", "TERIKAT", 1, 1, 86, 8.6, p2[0], p2[1], 52.0, 1.28, 81, "ACTIVE", now.isoformat(timespec="seconds")),
        ("pers-03", "AGENT-03", "NRP-93110809", "Rizky Firmansyah", "RAJAWALI-03", "B+", "ALPHA", "SEKTOR 3 (TIMUR)", "RF", "!t1000e-03", "agent-03", "TERIKAT", 1, 1, 82, 7.9, p3[0], p3[1], 48.0, 1.42, 95, "MOVING", now.isoformat(timespec="seconds")),
        ("pers-04", "AGENT-04", "NRP-90032211", "Dimas Kusuma", "KESTREL-04", "AB+", "BRAVO", "KOORDINATOR SEKTOR", "DK", "!t1000e-04", None, "STANDBY", 0, 1, 95, 10.1, -6.208850, 106.847250, 0.0, 0.0, 42, "STANDBY", (now - timedelta(minutes=4)).isoformat(timespec="seconds")),
        ("pers-05", "AGENT-05", "NRP-94051802", "Fajar Nugroho", "FALCON-05", "O-", "ALPHA", "PILOT DRONE A3", "FN", None, None, "BELUM_TERIKAT", 0, 0, 100, 0.0, -6.208920, 106.847150, 0.0, 0.0, 12, "POSKO", (now - timedelta(minutes=9)).isoformat(timespec="seconds")),
        ("pers-06", "AGENT-06", "NRP-92091407", "Hendra Wijaya", "GARUDA-06", "A+", "BRAVO", "PERIMETER CADANGAN", "HW", None, None, "BELUM_TERIKAT", 0, 0, 100, 0.0, -6.208900, 106.847180, 0.0, 0.0, 18, "POSKO", (now - timedelta(minutes=12)).isoformat(timespec="seconds")),
    ]
    conn.executemany(
        "INSERT INTO personnel VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        personnel_rows,
    )

    # Seed Traccar history from real street points
    for pid, code in [("pers-01", "AGENT-01"), ("pers-02", "AGENT-02"), ("pers-03", "AGENT-03")]:
        pts = patrol_routes.get(code, [])
        sample = pts[-10:] if len(pts) >= 10 else pts
        for idx, pt in enumerate(sample):
            t = (now - timedelta(seconds=(len(sample) - idx) * 20)).isoformat(timespec="seconds")
            conn.execute(
                "INSERT INTO traccar_history (personnel_id, lat, lon, speed_mps, recorded_at) VALUES (?, ?, ?, ?, ?)",
                (pid, pt[0], pt[1], 1.42, t),
            )

    # 3. LoRa Meshtastic Nodes (AS923-2)
    lora_nodes = [
        ("!t1000e-01", "SenseCAP T1000-E (LR1110)", "AS923-2 (920-923 MHz)", 91, 9.4, -74, "pers-01", now.isoformat(timespec="seconds")),
        ("!t1000e-02", "SenseCAP T1000-E (LR1110)", "AS923-2 (920-923 MHz)", 86, 8.6, -79, "pers-02", now.isoformat(timespec="seconds")),
        ("!t1000e-03", "SenseCAP T1000-E (LR1110)", "AS923-2 (920-923 MHz)", 82, 7.9, -82, "pers-03", now.isoformat(timespec="seconds")),
        ("!t1000e-04", "SenseCAP T1000-E (LR1110)", "AS923-2 (920-923 MHz)", 95, 10.1, -68, "pers-04", (now - timedelta(minutes=2)).isoformat(timespec="seconds")),
        ("!t1000e-05", "SenseCAP T1000-E (LR1110)", "AS923-2 (920-923 MHz)", 99, 11.2, -61, None, (now - timedelta(minutes=1)).isoformat(timespec="seconds")),
        ("!base-heltec", "Heltec LoRa Base Station", "AS923-2 (920-923 MHz)", 100, 12.0, -45, None, now.isoformat(timespec="seconds")),
    ]
    conn.executemany("INSERT INTO lora_nodes VALUES (?, ?, ?, ?, ?, ?, ?, ?)", lora_nodes)

    # 4. Clear stale evidence/targets/CCTV logs on fresh initialization (ready for Bodycam -> Smart Tag -> Drone A3 live capture)
    conn.execute(
        "INSERT INTO field_alerts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "alt-init-01",
            "INFO",
            "Peta & log direset — siap pencocokan Bodycam + Smart Tag + Drone A3",
            "3 sektor radius awal disiapkan; setiap deteksi manusia dari Bodycam akan dicocokkan dengan lokasi Smart Tag & Drone A3.",
            -6.208340,
            106.847980,
            None,
            now.isoformat(timespec="seconds"),
        ),
    )

    # 5. System Config Defaults
    defaults = {
        "operation_name": "OPS KORIDOR TERPADU",
        "drone_mode": "MSDK_V5_AUTO",
        "st_dwithin_m": 25,
        "pipeline_latency_ms": 650,
        "ai_confidence_min": 0.65,
        "frigate_detect_res": "1280x720",
        "lora_region": "AS923-2 (920-923 MHz)",
        "lora_hop_limit": 1,
        "smart_position_enabled": True,
        "dem_correction_enabled": True,
        "bodycams": [
            {"stream_id": "agent-01", "label": "AGENT-01 • Sektor 1 (Selatan)", "protocol": "RTMP_PUSH", "ingest_url": "rtmp://posko.solu.local:1935/agent-01", "resolution": "720p", "bitrate_kbps": 1850, "sim": "XL 4G #1", "online": True, "latency_ms": 420},
            {"stream_id": "agent-02", "label": "AGENT-02 • Sektor 2 (Tengah)", "protocol": "RTMP_PUSH", "ingest_url": "rtmp://posko.solu.local:1935/agent-02", "resolution": "720p", "bitrate_kbps": 1720, "sim": "XL 4G #2", "online": True, "latency_ms": 485},
            {"stream_id": "agent-03", "label": "AGENT-03 • Sektor 3 (Timur)", "protocol": "RTMP_PUSH", "ingest_url": "rtmp://posko.solu.local:1935/agent-03", "resolution": "720p", "bitrate_kbps": 1640, "sim": "XL 4G #3", "online": True, "latency_ms": 510},
        ],
        "drone": {
            "stream_id": "drone-a3",
            "model": "DJI Mini 3 + RC-N1",
            "lat": -6.208920,
            "lon": 106.847150,
            "altitude_m": 24.5,
            "speed_ms": 0.6,
            "heading_deg": 55.0,
            "gimbal_pitch_deg": -45.0,
            "gimbal_yaw_deg": 55.0,
            "battery_pct": 82,
            "signal": "4G / Wi-Fi Posko",
            "coverage_radius_m": 240,
        },
    }
    for k, v in defaults.items():
        conn.execute("INSERT INTO system_config VALUES (?, ?)", (k, json.dumps(v)))


def get_config_dict(conn: sqlite3.Connection) -> dict[str, Any]:
    rows = conn.execute("SELECT key, value_json FROM system_config").fetchall()
    return {r["key"]: json.loads(r["value_json"]) for r in rows}


def set_config_value(conn: sqlite3.Connection, key: str, value: Any) -> None:
    conn.execute(
        "INSERT INTO system_config (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        (key, json.dumps(value)),
    )
