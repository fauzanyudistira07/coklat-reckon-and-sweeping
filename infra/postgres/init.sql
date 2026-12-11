CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS operation_zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sector_code TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('BELUM_STERIL', 'DALAM_SWEEPING', 'STERIL')),
  boundary GEOMETRY(Polygon, 4326) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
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
  smart_tag_id TEXT UNIQUE,
  bodycam_stream_id TEXT UNIQUE,
  binding_status TEXT NOT NULL DEFAULT 'TERIKAT',
  last_position GEOMETRY(Point, 4326),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS target_profiles (
  id TEXT PRIMARY KEY,
  codename TEXT NOT NULL,
  full_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('TERPANTAU', 'WATCHLIST', 'DITINDAKLANJUTI', 'DIAMANKAN')),
  height_cm TEXT,
  weight_kg TEXT,
  hair_color TEXT,
  distinctive_marks TEXT,
  last_location_text TEXT,
  travel_history_7d TEXT,
  last_post_summary TEXT,
  intel_topic TEXT,
  intel_group TEXT,
  last_position GEOMETRY(Point, 4326),
  snapshot_event_id TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS iff_detections (
  id TEXT PRIMARY KEY,
  frigate_event_id TEXT NOT NULL,
  camera_id TEXT NOT NULL,
  iff_class TEXT NOT NULL CHECK (iff_class IN ('ANGGOTA', 'NON_ANGGOTA', 'AMBIGU')),
  confidence REAL NOT NULL,
  matched_personnel_id TEXT REFERENCES personnel(id),
  distance_to_nearest_agent_m REAL,
  position GEOMETRY(Point, 4326) NOT NULL,
  status_action TEXT NOT NULL DEFAULT 'BARU',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_personnel_pos ON personnel USING GIST (last_position);
CREATE INDEX IF NOT EXISTS idx_iff_pos ON iff_detections USING GIST (position);
