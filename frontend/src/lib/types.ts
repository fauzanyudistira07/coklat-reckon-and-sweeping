export type IffClass = "ANGGOTA" | "NON_ANGGOTA" | "AMBIGU";
export type ZoneStatus = "BELUM_STERIL" | "DALAM_SWEEPING" | "STERIL";
export type ActionStatus = "BARU" | "SEDANG_DITINDAK" | "SELESAI" | "FALSE_POSITIVE";
export type TargetStatus = "TERPANTAU" | "WATCHLIST" | "DITINDAKLANJUTI" | "DIAMANKAN";
export type DroneMode = "MSDK_V5_AUTO" | "SEMI_AUTO";

export interface OperatorUser {
  callsign: string;
  role: "COMMAND_OPERATOR";
}

export interface DroneTelemetry {
  stream_id: string;
  model: string;
  lat: number;
  lon: number;
  altitude_m: number;
  speed_ms: number;
  heading_deg: number;
  gimbal_pitch_deg: number;
  gimbal_yaw_deg: number;
  battery_pct: number;
  signal: string;
  coverage_radius_m: number;
  timestamp_utc_ms?: number;
  pipeline_latency_ms?: number;
  drone_mode?: DroneMode;
}

export interface BodycamConfig {
  stream_id: string;
  label: string;
  protocol: "RTMP_PUSH" | "RTSP_WG" | "GB28181_ZLM" | "SRT_MEDIAMTX";
  ingest_url: string;
  resolution: string;
  bitrate_kbps: number;
  sim: string;
  online: boolean;
  latency_ms: number;
}

export interface Personnel {
  id: string;
  code: string;
  nrp: string;
  full_name: string;
  alias_name: string;
  blood_type: string;
  team_unit: string;
  role_name: string;
  avatar_initials: string;
  smart_tag_id: string | null;
  bodycam_stream_id: string | null;
  binding_status: "TERIKAT" | "STANDBY" | "BELUM_TERIKAT";
  bodycam_active: number;
  smart_tag_active: number;
  battery_pct: number;
  snr_db: number;
  lat: number;
  lon: number;
  heading_deg?: number;
  speed_mps?: number;
  distance_m: number;
  movement_state: string;
  updated_at: string;
}

export interface OperationZone {
  id: string;
  name: string;
  sector_code: string;
  status: ZoneStatus;
  polygon: [number, number][];
  notes: string;
  updated_at: string;
}

export interface TargetProfile {
  id: string;
  codename: string;
  full_name: string;
  status: TargetStatus;
  height_cm: string;
  weight_kg: string;
  hair_color: string;
  distinctive_marks: string;
  last_location_text: string;
  travel_history_7d: string;
  last_post_summary: string;
  intel_topic: string;
  intel_group: string;
  lat: number;
  lon: number;
  snapshot_event_id: string | null;
  updated_at: string;
}

export interface IffDetection {
  id: string;
  frigate_event_id: string;
  camera_id: string;
  iff_class: IffClass;
  confidence: number;
  bbox: [number, number, number, number];
  matched_personnel_id: string | null;
  distance_to_nearest_agent_m: number;
  lat: number;
  lon: number;
  status_action: ActionStatus;
  confirmed_by_mode: string;
  created_at: string;
}

export interface EvidenceClip {
  id: string;
  event_id: string;
  camera_id: string;
  iff_class: IffClass;
  confidence: number;
  duration_sec: number;
  lat: number;
  lon: number;
  nearby_agent_code: string | null;
  status_action: ActionStatus;
  operator_note: string;
  created_at: string;
  pipeline_source?: string;
  smart_tag_id?: string;
}

export interface FieldAlert {
  id: string;
  severity: "DANGER" | "WARNING" | "SUCCESS" | "INFO";
  title: string;
  detail: string;
  lat: number | null;
  lon: number | null;
  event_id: string | null;
  created_at: string;
}

export interface LoraNode {
  node_id: string;
  hardware_model: string;
  region: string;
  battery_pct: number;
  snr_db: number;
  rssi_dbm: number;
  bound_personnel_id: string | null;
  bound_agent_code?: string | null;
  bound_agent_name?: string | null;
  last_packet_at: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface CommandSnapshot {
  operation_name: string;
  drone_mode: DroneMode;
  st_dwithin_m: number;
  pipeline_latency_ms: number;
  drone: DroneTelemetry;
  bodycams: BodycamConfig[];
  zones: OperationZone[];
  agents: Personnel[];
  breadcrumbs: Record<string, [number, number][]>;
  targets: TargetProfile[];
  detections: IffDetection[];
  alerts: FieldAlert[];
  ts: string;
}

export interface ExtractionPlanResult {
  personnel_code: string;
  personnel_name: string;
  route_coords: [number, number][];
  distance_m: number;
  eta_seconds: number;
  hazards: {
    id: string;
    codename: string;
    distance_to_corridor_m: number;
    lat: number;
    lon: number;
  }[];
  corridor_clear: boolean;
}
