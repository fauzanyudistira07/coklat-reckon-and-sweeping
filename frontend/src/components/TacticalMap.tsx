"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import {
  Compass,
  LocateFixed,
  Radar,
  Route,
  Satellite,
  Video,
  X,
} from "lucide-react";
import { useApp } from "@/components/AppProvider";
import type {
  DroneTelemetry,
  IffDetection,
  OperationZone,
  Personnel,
  TargetProfile,
} from "@/lib/types";

type BasemapMode = "satellite" | "street" | "offline";

interface TacticalMapProps {
  drone?: DroneTelemetry | null;
  agents?: Personnel[];
  breadcrumbs?: Record<string, [number, number][]>;
  targets?: TargetProfile[];
  detections?: IffDetection[];
  zones?: OperationZone[];
  stDwithinM?: number;
  extractionRoute?: [number, number][] | null;
  rallyPoint?: [number, number] | null;
  draftPolygon?: [number, number][] | null;
  playbackMarker?: { lon: number; lat: number; label?: string } | null;
  focusCoord?: { lat: number; lon: number; seq: number } | null;
  onSelectTarget?: (target: TargetProfile) => void;
  onSelectDetection?: (det: IffDetection) => void;
  onSelectAgent?: (agent: Personnel) => void;
  onOpenAgentStream?: (streamId: string) => void;
  onMapClick?: (lngLat: { lon: number; lat: number }) => void;
  compact?: boolean;
}

function makeCirclePolygon(
  lon: number,
  lat: number,
  radiusMeters: number,
  steps = 48
): [number, number][] {
  const coords: [number, number][] = [];
  const dLat = radiusMeters / 111320;
  const dLon = radiusMeters / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    coords.push([lon + Math.cos(theta) * dLon, lat + Math.sin(theta) * dLat]);
  }
  return coords;
}

function makeFovCone(
  lon: number,
  lat: number,
  yawDeg: number,
  rangeM = 280,
  fovDeg = 46
): [number, number][] {
  const coords: [number, number][] = [[lon, lat]];
  const start = yawDeg - fovDeg / 2;
  const end = yawDeg + fovDeg / 2;
  for (let a = start; a <= end; a += 4) {
    const rad = ((90 - a) * Math.PI) / 180;
    const dLat = (Math.sin(rad) * rangeM) / 111320;
    const dLon =
      (Math.cos(rad) * rangeM) / (111320 * Math.cos((lat * Math.PI) / 180));
    coords.push([lon + dLon, lat + dLat]);
  }
  coords.push([lon, lat]);
  return coords;
}

function buildOfflineGridGeoJson(centerLon = 106.8488, centerLat = -6.209) {
  const features: GeoJSON.Feature[] = [];
  for (let i = -14; i <= 14; i++) {
    const dLat = i * 0.0011;
    const dLon = i * 0.0011;
    features.push({
      type: "Feature",
      properties: { kind: i % 3 === 0 ? "major" : "grid" },
      geometry: {
        type: "LineString",
        coordinates: [
          [centerLon - 0.022, centerLat + dLat],
          [centerLon + 0.022, centerLat + dLat],
        ],
      },
    });
    features.push({
      type: "Feature",
      properties: { kind: i % 3 === 0 ? "major" : "grid" },
      geometry: {
        type: "LineString",
        coordinates: [
          [centerLon + dLon, centerLat - 0.022],
          [centerLon + dLon, centerLat + 0.022],
        ],
      },
    });
  }
  return { type: "FeatureCollection" as const, features };
}

export function TacticalMap({
  drone,
  agents = [],
  breadcrumbs = {},
  targets = [],
  detections = [],
  zones = [],
  stDwithinM = 25,
  extractionRoute = null,
  rallyPoint = null,
  draftPolygon = null,
  playbackMarker = null,
  focusCoord = null,
  onSelectTarget,
  onSelectDetection,
  onSelectAgent,
  onOpenAgentStream,
  onMapClick,
  compact = false,
}: TacticalMapProps) {
  const { lang } = useApp();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const [mapReady, setMapReady] = useState(false);

  const [basemap, setBasemap] = useState<BasemapMode>("satellite");
  const [showRadar, setShowRadar] = useState(true);
  const [showDwithin, setShowDwithin] = useState(true);
  const [showBreadcrumbs, setShowBreadcrumbs] = useState(true);
  const [inspectedAgentId, setInspectedAgentId] = useState<string | null>(null);

  const offlineGrid = useMemo(() => buildOfflineGridGeoJson(), []);

  const inspectedAgent = useMemo(
    () => agents.find((a) => a.id === inspectedAgentId) || null,
    [agents, inspectedAgentId]
  );

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    maplibregl.setWorkerUrl("/maplibre-gl-worker.js");

    const style: maplibregl.StyleSpecification = {
      version: 8,
      sources: {
        "offline-grid": {
          type: "geojson",
          data: offlineGrid,
        },
        "esri-satellite": {
          type: "raster",
          tiles: [
            "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          ],
          tileSize: 256,
          maxzoom: 19,
          attribution: "Esri World Imagery • SOLU Tactical",
        },
        "osm-street": {
          type: "raster",
          tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
          tileSize: 256,
          maxzoom: 19,
          attribution: "© OpenStreetMap • Martin PMTiles Ready",
        },
      },
      layers: [
        {
          id: "bg",
          type: "background",
          paint: { "background-color": "#071A22" },
        },
        {
          id: "esri-satellite-layer",
          type: "raster",
          source: "esri-satellite",
          layout: { visibility: "visible" },
          paint: {
            "raster-opacity": 0.84,
            "raster-brightness-max": 0.72,
            "raster-saturation": -0.22,
            "raster-contrast": 0.16,
          },
        },
        {
          id: "osm-street-layer",
          type: "raster",
          source: "osm-street",
          layout: { visibility: "none" },
          paint: {
            "raster-opacity": 0.8,
            "raster-saturation": -0.88,
            "raster-brightness-max": 0.34,
            "raster-contrast": 0.28,
          },
        },
        {
          id: "offline-grid-lines",
          type: "line",
          source: "offline-grid",
          paint: {
            "line-color": [
              "case",
              ["==", ["get", "kind"], "major"],
              "rgba(56, 189, 248, 0.16)",
              "rgba(35, 59, 70, 0.28)",
            ],
            "line-width": 1,
          },
        },
      ],
    };

    const map = new maplibregl.Map({
      container: containerRef.current,
      style,
      center: [106.8479, -6.2084],
      zoom: compact ? 15.9 : 16.3,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "bottom-right");
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-left");

    map.on("load", () => {
      const emptyFc: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
      map.addSource("zones-src", { type: "geojson", data: emptyFc });
      map.addSource("radar-src", { type: "geojson", data: emptyFc });
      map.addSource("dwithin-src", { type: "geojson", data: emptyFc });
      map.addSource("breadcrumbs-src", { type: "geojson", data: emptyFc });
      map.addSource("extraction-src", { type: "geojson", data: emptyFc });
      map.addSource("draft-poly-src", { type: "geojson", data: emptyFc });

      map.addLayer({
        id: "zones-fill",
        type: "fill",
        source: "zones-src",
        paint: {
          "fill-color": [
            "match",
            ["get", "status"],
            "STERIL",
            "#10B981",
            "DALAM_SWEEPING",
            "#F59E0B",
            "#E56B5D",
          ],
          "fill-opacity": 0.14,
        },
      });

      map.addLayer({
        id: "zones-line",
        type: "line",
        source: "zones-src",
        paint: {
          "line-color": [
            "match",
            ["get", "status"],
            "STERIL",
            "#34D399",
            "DALAM_SWEEPING",
            "#FBBF24",
            "#F28B7E",
          ],
          "line-width": 1.8,
          "line-dasharray": [3, 2],
        },
      });

      map.addLayer({
        id: "radar-fill",
        type: "fill",
        source: "radar-src",
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": ["get", "opacity"],
        },
      });

      map.addLayer({
        id: "radar-line",
        type: "line",
        source: "radar-src",
        paint: {
          "line-color": "#38BDF8",
          "line-width": 1.4,
          "line-opacity": 0.72,
        },
      });

      map.addLayer({
        id: "dwithin-fill",
        type: "fill",
        source: "dwithin-src",
        paint: {
          "fill-color": "#34D399",
          "fill-opacity": 0.16,
        },
      });

      map.addLayer({
        id: "dwithin-line",
        type: "line",
        source: "dwithin-src",
        paint: {
          "line-color": "#34D399",
          "line-width": 1.4,
          "line-dasharray": [2, 2],
        },
      });

      map.addLayer({
        id: "breadcrumbs-line",
        type: "line",
        source: "breadcrumbs-src",
        paint: {
          "line-color": "#B8F21D",
          "line-width": 2.4,
          "line-opacity": 0.85,
          "line-dasharray": [2, 1.5],
        },
      });

      map.addLayer({
        id: "extraction-line",
        type: "line",
        source: "extraction-src",
        paint: {
          "line-color": "#B8F21D",
          "line-width": 3.5,
          "line-dasharray": [3, 1.5],
        },
      });

      map.addLayer({
        id: "draft-poly-fill",
        type: "fill",
        source: "draft-poly-src",
        paint: {
          "fill-color": "#B8F21D",
          "fill-opacity": 0.18,
        },
      });

      map.addLayer({
        id: "draft-poly-line",
        type: "line",
        source: "draft-poly-src",
        paint: {
          "line-color": "#B8F21D",
          "line-width": 2.2,
          "line-dasharray": [2, 1.5],
        },
      });

      setMapReady(true);
    });

    mapRef.current = map;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && containerRef.current) {
      ro = new ResizeObserver(() => {
        map.resize();
      });
      ro.observe(containerRef.current);
    }
    return () => {
      ro?.disconnect();
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [compact, offlineGrid]);

  // Basemap mode switching
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer("esri-satellite-layer")) {
      map.setLayoutProperty(
        "esri-satellite-layer",
        "visibility",
        basemap === "satellite" ? "visible" : "none"
      );
    }
    if (map.getLayer("osm-street-layer")) {
      map.setLayoutProperty(
        "osm-street-layer",
        "visibility",
        basemap === "street" ? "visible" : "none"
      );
    }
  }, [basemap, mapReady]);

  // Attach map click callback
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const handler = (e: maplibregl.MapMouseEvent) => {
      setInspectedAgentId(null);
      onMapClick?.({ lon: e.lngLat.lng, lat: e.lngLat.lat });
    };
    map.on("click", handler);
    return () => {
      map.off("click", handler);
    };
  }, [onMapClick]);

  // FlyTo focused coordinate
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusCoord) return;
    map.flyTo({
      center: [focusCoord.lon, focusCoord.lat],
      zoom: 16.4,
      duration: 650,
    });
  }, [focusCoord]);

  // Update GeoJSON sources & Markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const zoneFc: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: zones.map((z) => ({
        type: "Feature",
        properties: { id: z.id, status: z.status },
        geometry: { type: "Polygon", coordinates: [z.polygon] },
      })),
    };
    (map.getSource("zones-src") as maplibregl.GeoJSONSource | undefined)?.setData(zoneFc);

    const radarFeatures: GeoJSON.Feature[] = [];
    if (showRadar && drone) {
      radarFeatures.push({
        type: "Feature",
        properties: { color: "#38BDF8", opacity: 0.08 },
        geometry: {
          type: "Polygon",
          coordinates: [
            makeCirclePolygon(drone.lon, drone.lat, drone.coverage_radius_m || 500),
          ],
        },
      });
      radarFeatures.push({
        type: "Feature",
        properties: { color: "#38BDF8", opacity: 0.25 },
        geometry: {
          type: "Polygon",
          coordinates: [
            makeFovCone(
              drone.lon,
              drone.lat,
              drone.gimbal_yaw_deg || drone.heading_deg || 55,
              225,
              46
            ),
          ],
        },
      });
    }
    (map.getSource("radar-src") as maplibregl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: radarFeatures,
    });

    const dwithinFeatures: GeoJSON.Feature[] = showDwithin
      ? agents.map((ag) => ({
          type: "Feature",
          properties: { code: ag.code },
          geometry: {
            type: "Polygon",
            coordinates: [makeCirclePolygon(ag.lon, ag.lat, stDwithinM, 32)],
          },
        }))
      : [];
    (map.getSource("dwithin-src") as maplibregl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: dwithinFeatures,
    });

    const crumbFeatures: GeoJSON.Feature[] = showBreadcrumbs
      ? Object.entries(breadcrumbs)
          .filter(([, pts]) => pts.length >= 2)
          .map(([pid, pts]) => ({
            type: "Feature",
            properties: { pid },
            geometry: { type: "LineString", coordinates: pts },
          }))
      : [];
    (map.getSource("breadcrumbs-src") as maplibregl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: crumbFeatures,
    });

    const extFeatures: GeoJSON.Feature[] =
      extractionRoute && extractionRoute.length >= 2
        ? [
            {
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates: extractionRoute },
            },
          ]
        : [];
    (map.getSource("extraction-src") as maplibregl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: extFeatures,
    });

    // Draft Zone Polygon
    const draftFeatures: GeoJSON.Feature[] = [];
    if (draftPolygon && draftPolygon.length >= 2) {
      if (draftPolygon.length >= 3) {
        draftFeatures.push({
          type: "Feature",
          properties: {},
          geometry: {
            type: "Polygon",
            coordinates: [[...draftPolygon, draftPolygon[0]]],
          },
        });
      } else {
        draftFeatures.push({
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: draftPolygon },
        });
      }
    }
    (map.getSource("draft-poly-src") as maplibregl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: draftFeatures,
    });

    // Rebuild Markers
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    // Drone A3 Marker
    if (drone) {
      const el = document.createElement("div");
      el.className = "flex flex-col items-center pointer-events-auto cursor-pointer";
      el.innerHTML = `
        <div style="width:30px;height:30px;border-radius:9999px;background:rgba(12,74,110,0.95);border:2px solid #38BDF8;display:flex;align-items:center;justify-content:center;color:#F7FAFB;font-size:10px;font-weight:700;font-family:monospace;box-shadow:0 0 16px rgba(56,189,248,0.65)">A3</div>
        <span style="margin-top:2px;padding:1px 6px;border-radius:4px;background:rgba(7,26,34,0.92);color:#38BDF8;font-size:9px;font-family:monospace;font-weight:700;border:1px solid #233B46">DRONE A3 • ${drone.altitude_m}m • ${Math.round(drone.gimbal_yaw_deg)}°</span>
      `;
      const m = new maplibregl.Marker({ element: el })
        .setLngLat([drone.lon, drone.lat])
        .addTo(map);
      markersRef.current.push(m);
    }

    // Active Personnel Markers with Directional Heading Chevron + Live Telemetry Pill
    agents.forEach((ag) => {
      const heading = ag.heading_deg ?? 0;
      const isSelected = inspectedAgentId === ag.id;
      const el = document.createElement("button");
      el.type = "button";
      el.className = "flex flex-col items-center cursor-pointer";
      el.title = `${ag.code} • ${ag.full_name}`;
      el.innerHTML = `
        <div style="position:relative;width:30px;height:30px;display:flex;align-items:center;justify-content:center">
          <div style="position:absolute;inset:-4px;border-radius:9999px;border:1.5px solid rgba(52,211,153,0.45);background:rgba(52,211,153,0.12)"></div>
          <div style="position:absolute;inset:-2px;transform:rotate(${heading}deg);pointer-events:none">
            <div style="width:0;height:0;margin:-4px auto 0;border-left:4px solid transparent;border-right:4px solid transparent;border-bottom:6px solid #B8F21D"></div>
          </div>
          <div style="width:24px;height:24px;border-radius:9999px;background:#064E3B;border:2px solid ${isSelected ? "#B8F21D" : "#34D399"};display:flex;align-items:center;justify-content:center;color:#F7FAFB;font-size:10px;font-weight:700;font-family:monospace;box-shadow:0 0 12px rgba(52,211,153,0.6)">${ag.code.slice(-2)}</div>
        </div>
        <div style="margin-top:2px;padding:1px 6px;border-radius:4px;background:rgba(7,26,34,0.92);color:#34D399;font-size:9px;font-family:monospace;font-weight:600;border:1px solid ${isSelected ? "#B8F21D" : "rgba(52,211,153,0.45)"};white-space:nowrap">${ag.code} • ${ag.battery_pct}%</div>
      `;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        setInspectedAgentId(ag.id);
        onSelectAgent?.(ag);
      });
      const m = new maplibregl.Marker({ element: el })
        .setLngLat([ag.lon, ag.lat])
        .addTo(map);
      markersRef.current.push(m);
    });

    // Red Targets
    targets
      .filter((t) => t.status === "TERPANTAU" || t.status === "WATCHLIST")
      .forEach((tgt) => {
        const el = document.createElement("button");
        el.type = "button";
        el.className = "flex flex-col items-center cursor-pointer";
        el.title = `${tgt.codename} — ${tgt.full_name}`;
        el.innerHTML = `
          <div style="width:22px;height:22px;border-radius:9999px;background:#4A1510;border:2px solid #E56B5D;display:flex;align-items:center;justify-content:center;color:#F28B7E;font-size:10px;font-weight:700;box-shadow:0 0 14px rgba(229,107,93,0.65)">!</div>
          <span style="margin-top:2px;padding:1px 5px;border-radius:4px;background:#4A1510;color:#F28B7E;font-size:9px;font-family:monospace;font-weight:600;border:1px solid #E56B5D">${tgt.codename}</span>
        `;
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          setInspectedAgentId(null);
          onSelectTarget?.(tgt);
        });
        const m = new maplibregl.Marker({ element: el })
          .setLngLat([tgt.lon, tgt.lat])
          .addTo(map);
        markersRef.current.push(m);
      });

    // Recent SEMI_AUTO / Non-Anggota Detections
    detections
      .filter((d) => d.status_action === "BARU" && (d.iff_class === "AMBIGU" || d.iff_class === "NON_ANGGOTA"))
      .slice(0, 5)
      .forEach((det) => {
        const isAmbigu = det.iff_class === "AMBIGU";
        const el = document.createElement("button");
        el.type = "button";
        el.className = "flex flex-col items-center cursor-pointer";
        el.title = `${det.frigate_event_id} (${det.iff_class})`;
        el.innerHTML = `
          <div style="width:14px;height:14px;border-radius:9999px;background:${isAmbigu ? "#FBBF24" : "#E56B5D"};border:2px solid #071A22;box-shadow:0 0 10px ${isAmbigu ? "rgba(251,191,36,0.75)" : "rgba(229,107,93,0.75)"}"></div>
        `;
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          onSelectDetection?.(det);
        });
        const m = new maplibregl.Marker({ element: el })
          .setLngLat([det.lon, det.lat])
          .addTo(map);
        markersRef.current.push(m);
      });

    if (rallyPoint) {
      const el = document.createElement("div");
      el.innerHTML = `
        <div style="padding:3px 7px;border-radius:6px;background:#B8F21D;color:#071A22;font-size:10px;font-weight:700;font-family:monospace;box-shadow:0 4px 12px rgba(0,0,0,0.45)">RALLY POINT</div>
      `;
      const m = new maplibregl.Marker({ element: el }).setLngLat(rallyPoint).addTo(map);
      markersRef.current.push(m);
    }

    if (draftPolygon && draftPolygon.length > 0) {
      draftPolygon.forEach((pt, idx) => {
        const el = document.createElement("div");
        el.innerHTML = `<div style="width:14px;height:14px;border-radius:9999px;background:#B8F21D;border:2px solid #071A22;color:#071A22;font-size:8px;font-weight:700;display:flex;align-items:center;justify-content:center">${idx + 1}</div>`;
        markersRef.current.push(new maplibregl.Marker({ element: el }).setLngLat(pt).addTo(map));
      });
    }

    if (playbackMarker) {
      const el = document.createElement("div");
      el.innerHTML = `
        <div style="padding:2px 7px;border-radius:9999px;background:#B8F21D;color:#071A22;font-size:10px;font-weight:700;font-family:monospace;border:2px solid #071A22;box-shadow:0 0 14px rgba(184,242,29,0.85)">${playbackMarker.label || "REPLAY"}</div>
      `;
      markersRef.current.push(
        new maplibregl.Marker({ element: el })
          .setLngLat([playbackMarker.lon, playbackMarker.lat])
          .addTo(map)
      );
    }
  }, [
    mapReady,
    zones,
    drone,
    agents,
    breadcrumbs,
    targets,
    detections,
    stDwithinM,
    showRadar,
    showDwithin,
    showBreadcrumbs,
    extractionRoute,
    rallyPoint,
    draftPolygon,
    playbackMarker,
    inspectedAgentId,
    onSelectAgent,
    onSelectTarget,
    onSelectDetection,
  ]);

  const cycleBasemap = () => {
    setBasemap((b) =>
      b === "satellite" ? "street" : b === "street" ? "offline" : "satellite"
    );
  };

  return (
    <div
      className="relative w-full h-full rounded-lg border overflow-hidden"
      style={{
        backgroundColor: "#071A22",
        borderColor: "var(--color-border-default)",
        minHeight: compact ? "260px" : "380px",
      }}
    >
      <div ref={containerRef} className="w-full h-full" />

      {/* Top HUD Bar: Legend + Layer Toggles */}
      <div className="absolute top-2 inset-x-2 z-10 flex flex-wrap items-center justify-between gap-1.5 pointer-events-none">
        <div
          className="pointer-events-auto flex flex-wrap items-center gap-2 px-2 py-1 rounded-lg border text-[10px] font-medium backdrop-blur-sm"
          style={{
            backgroundColor: "rgba(7, 26, 34, 0.88)",
            borderColor: "#233B46",
            color: "#F7FAFB",
          }}
        >
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#34D399]" />
            ✓ {lang === "en" ? "Member" : "Anggota"}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#E56B5D]" />
            ! {lang === "en" ? "Non-Member" : "Non-Anggota"}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#FBBF24]" />
            ? {lang === "en" ? "Check" : "Perlu Cek"}
          </span>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={cycleBasemap}
            title={lang === "en" ? "Switch Map Layer: Satellite / Street / Offline" : "Ganti Jenis Peta: Foto Satelit / Peta Jalan / Mode Offline"}
            className="tactile-btn inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] font-semibold cursor-pointer"
            style={{
              backgroundColor: "rgba(7, 26, 34, 0.9)",
              borderColor: "#38BDF8",
              color: "#38BDF8",
            }}
          >
            <Satellite size={12} strokeWidth={1.75} />
            {basemap === "satellite"
              ? lang === "en"
                ? "Satellite"
                : "Satelit"
              : basemap === "street"
              ? lang === "en"
                ? "Street"
                : "Peta Jalan"
              : "Offline"}
          </button>

          {!compact && (
            <>
              <button
                type="button"
                onClick={() => setShowRadar((v) => !v)}
                title="Toggle Radar & FOV Drone"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] font-medium cursor-pointer"
                style={{
                  backgroundColor: showRadar ? "rgba(12, 74, 110, 0.92)" : "rgba(7, 26, 34, 0.88)",
                  borderColor: showRadar ? "#38BDF8" : "#233B46",
                  color: showRadar ? "#38BDF8" : "#93A9B4",
                }}
              >
                <Radar size={12} strokeWidth={1.75} />
                Radar
              </button>

              <button
                type="button"
                onClick={() => setShowDwithin((v) => !v)}
                title="Toggle Radius Smart Tag"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] font-medium cursor-pointer"
                style={{
                  backgroundColor: showDwithin ? "rgba(6, 78, 59, 0.9)" : "rgba(7, 26, 34, 0.88)",
                  borderColor: showDwithin ? "#34D399" : "#233B46",
                  color: showDwithin ? "#34D399" : "#93A9B4",
                }}
              >
                <LocateFixed size={12} strokeWidth={1.75} />
                {stDwithinM}m
              </button>

              <button
                type="button"
                onClick={() => setShowBreadcrumbs((v) => !v)}
                title={lang === "en" ? "Toggle Patrol Trails" : "Toggle Jejak Patroli"}
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] font-medium cursor-pointer"
                style={{
                  backgroundColor: showBreadcrumbs ? "rgba(19, 43, 54, 0.92)" : "rgba(7, 26, 34, 0.88)",
                  borderColor: showBreadcrumbs ? "#B8F21D" : "#233B46",
                  color: showBreadcrumbs ? "#B8F21D" : "#93A9B4",
                }}
              >
                <Route size={12} strokeWidth={1.75} />
                {lang === "en" ? "Trails" : "Jejak"}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() =>
              mapRef.current?.flyTo({
                center: [106.8479, -6.2084],
                zoom: compact ? 15.9 : 16.3,
                duration: 500,
              })
            }
            aria-label={lang === "en" ? "Center map to operation corridor" : "Pusatkan peta ke area operasi"}
            title={lang === "en" ? "Center Map" : "Pusatkan ke Area Operasi"}
            className="tactile-btn inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] font-medium cursor-pointer"
            style={{
              backgroundColor: "rgba(7, 26, 34, 0.88)",
              borderColor: "#233B46",
              color: "#F7FAFB",
            }}
          >
            <Compass size={12} strokeWidth={1.75} />
            <span className="hidden sm:inline">{lang === "en" ? "Center" : "Pusat"}</span>
          </button>
        </div>
      </div>

      {/* Selected Agent In-Map Tactical Popover Card */}
      {inspectedAgent && (
        <div
          className="absolute bottom-9 left-2.5 z-20 w-72 rounded-xl border p-3 text-xs space-y-2 backdrop-blur-md"
          style={{
            backgroundColor: "rgba(7, 26, 34, 0.94)",
            borderColor: "#34D399",
            boxShadow: "var(--elevation-lg)",
            color: "#F7FAFB",
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-display font-bold text-sm text-[#34D399]">
                {inspectedAgent.code} • {inspectedAgent.full_name}
              </div>
              <div className="text-[10px] text-[#93A9B4] font-mono-tabular">
                {inspectedAgent.nrp} • {inspectedAgent.team_unit} / {inspectedAgent.role_name}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setInspectedAgentId(null)}
              className="p-0.5 text-[#93A9B4] hover:text-white cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono-tabular">
            <div className="px-2 py-1 rounded bg-[#0D242E]">
              GPS: {inspectedAgent.lat.toFixed(5)}, {inspectedAgent.lon.toFixed(5)}
            </div>
            <div className="px-2 py-1 rounded bg-[#0D242E]">
              Gerak: {inspectedAgent.speed_mps ?? 1.4} m/s • {Math.round(inspectedAgent.heading_deg ?? 0)}°
            </div>
            <div className="px-2 py-1 rounded bg-[#0D242E]">
              Tag: {inspectedAgent.smart_tag_id} ({inspectedAgent.battery_pct}%)
            </div>
            <div className="px-2 py-1 rounded bg-[#0D242E]">
              SNR: {inspectedAgent.snr_db} dB • {inspectedAgent.distance_m}m
            </div>
          </div>

          {inspectedAgent.bodycam_stream_id && onOpenAgentStream && (
            <button
              type="button"
              onClick={() => onOpenAgentStream(inspectedAgent.bodycam_stream_id!)}
              className="tactile-btn w-full py-1.5 rounded-lg font-semibold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: "#B8F21D",
                color: "#071A22",
              }}
            >
              <Video size={13} /> Buka Live Bodycam ({inspectedAgent.bodycam_stream_id})
            </button>
          )}
        </div>
      )}
    </div>
  );
}
