'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import L, { type LatLngTuple, type PathOptions } from 'leaflet';
import {
  Circle,
  CircleMarker,
  GeoJSON,
  MapContainer,
  Marker,
  TileLayer,
  Tooltip,
  WMSTileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { Layers, LocateFixed, Minus, Plus } from 'lucide-react';
import { buildAshPlumeAnalysis, evaluateWatchlist, generateSafeZone } from '@/lib/spatialEngine';
import type {
  HazardCategory,
  HazardSeverity,
  KrbLevel,
  LngLat,
  RouteSafetyAnalysis,
  UnifiedHazard,
  WatchlistItem,
} from '@/types/hazard';

/* -------------------------------------------------------------------------- */
/* Konversi koordinat                                                         */
/* -------------------------------------------------------------------------- */

/**
 * GeoJSON [lng, lat] -> Leaflet [lat, lng].
 * Dipakai untuk SEMUA Marker, Circle, dan flyTo. Layer <GeoJSON /> tidak perlu
 * konversi karena L.geoJSON sudah membaca [lng, lat] secara native.
 */
export function toLatLng([lng, lat]: LngLat): LatLngTuple {
  return [lat, lng];
}

/* -------------------------------------------------------------------------- */
/* Basemap Options (Esri CDN)                                                 */
/* -------------------------------------------------------------------------- */

type BasemapId = 'street' | 'topo' | 'satellite';

const BASEMAPS: Record<
  BasemapId,
  { id: BasemapId; label: string; url: string; attribution: string; maxNativeZoom: number }
> = {
  street: {
    id: 'street',
    label: 'Jalan',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors (ODbL)',
    maxNativeZoom: 19,
  },
  topo: {
    id: 'topo',
    label: 'Topografi',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap, SRTM | OpenTopoMap (CC-BY-SA)',
    maxNativeZoom: 17,
  },
  satellite: {
    id: 'satellite',
    label: 'Citra',
    url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg',
    attribution: 'Sentinel-2 cloudless by EOX (CC-BY 4.0)',
    maxNativeZoom: 15,
  },
};

/* -------------------------------------------------------------------------- */
/* Konstanta                                                                  */
/* -------------------------------------------------------------------------- */

const INITIAL_ZOOM = 9;
const USER_FOCUS_ZOOM = 11;
const WATCH_FOCUS_ZOOM = 12;
const MIN_FOCUS_ZOOM = 5;
const MAX_HAZARD_FOCUS_ZOOM = 13;
const SAFE_RING_WIDTH_KM = 3;
const PVMBG_WMS_PARAMS = {
  layers: 'stakeholder_pvmbg:Jabar_Zonasi',
  format: 'image/png',
  transparent: true,
  version: '1.1.1',
};
const FLY_DURATION_SECONDS = 1.4;

const SEVERITY_HEX: Record<HazardSeverity, string> = {
  AMAN: '#10b981',
  WASPADA: '#eab308',
  SIAGA: '#f97316',
  AWAS: '#dc2626',
};

const KRB_STYLE: Record<KrbLevel, PathOptions> = {
  KRB_I: {
    color: '#d97706',
    weight: 1.5,
    opacity: 0.85,
    fillColor: '#fbbf24',
    fillOpacity: 0.14,
    dashArray: '4 4',
  },
  KRB_II: {
    color: '#ea580c',
    weight: 1.75,
    opacity: 0.9,
    fillColor: '#fb923c',
    fillOpacity: 0.2,
  },
  KRB_III: {
    color: '#b91c1c',
    weight: 2,
    opacity: 0.95,
    fillColor: '#ef4444',
    fillOpacity: 0.28,
  },
};

const ASH_VECTOR_STYLE: PathOptions = {
  color: '#9a3412',
  weight: 2,
  opacity: 0.9,
  fillColor: '#ea580c',
  fillOpacity: 0.22,
  dashArray: '6 4',
};

const ASH_AXIS_STYLE: PathOptions = {
  color: '#7c2d12',
  weight: 2.5,
  opacity: 0.9,
  dashArray: '6 6',
  interactive: false,
};

function getAshTipIcon(directionLabel: string, ashHeightAsl?: number): L.DivIcon {
  const heightTag = ashHeightAsl ? ` · ${ashHeightAsl.toLocaleString('id-ID')} mdpl` : '';
  return L.divIcon({
    className: 'sigap-divicon',
    html: `<div style="display:inline-flex;align-items:center;gap:4px;background:rgba(124,45,18,0.92);color:#fff;font-size:10px;font-weight:700;padding:3px 8px;border-radius:9999px;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.28);border:1px solid rgba(255,255,255,0.25);">Arah Abu: ${directionLabel}${heightTag}</div>`,
    iconSize: new L.Point(176, 24),
    iconAnchor: new L.Point(88, 12),
  });
}

const DANGER_ZONE_STYLE: PathOptions = {
  color: '#dc2626',
  weight: 2,
  opacity: 0.9,
  fillColor: '#ef4444',
  fillOpacity: 0.22,
  interactive: false,
};

const SAFE_RING_STYLE: PathOptions = {
  color: '#16a34a',
  weight: 1,
  opacity: 0.7,
  fillColor: '#4ade80',
  fillOpacity: 0.18,
  interactive: false,
};

const ESCAPE_LINE_STYLE: PathOptions = {
  color: '#16a34a',
  weight: 4,
  opacity: 0.95,
  dashArray: '10 8',
  lineCap: 'round',
  fill: false,
  interactive: false,
};

/* -------------------------------------------------------------------------- */
/* DivIcon                                                                    */
/* -------------------------------------------------------------------------- */

function svgIcon(inner: string): string {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

const CATEGORY_SVG: Record<HazardCategory, string> = {
  GEMPA: svgIcon(
    '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
  ),
  GUNUNG_API: svgIcon(
    '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  ),
  GERAKAN_TANAH: svgIcon('<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>'),
  TSUNAMI: svgIcon(
    '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>',
  ),
};

const HOME_SVG = svgIcon(
  '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
);

const iconCache = new Map<string, L.DivIcon>();

function cachedIcon(key: string, factory: () => L.DivIcon): L.DivIcon {
  const existing = iconCache.get(key);
  if (existing) return existing;
  const created = factory();
  iconCache.set(key, created);
  return created;
}

function getUserIcon(): L.DivIcon {
  return cachedIcon('user', () =>
    L.divIcon({
      className: 'sigap-divicon',
      html: '<div class="sigap-user-marker"><span class="sigap-user-pulse"></span><span class="sigap-user-pulse sigap-user-pulse--delay"></span><span class="sigap-user-dot"></span></div>',
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    }),
  );
}

function getHazardIcon(
  category: HazardCategory,
  severity: HazardSeverity,
  isSelected: boolean,
): L.DivIcon {
  return cachedIcon(`hazard:${category}:${severity}:${isSelected}`, () =>
    L.divIcon({
      className: 'sigap-divicon',
      html: `<div class="sigap-pin sigap-pin--round${isSelected ? ' sigap-pin--selected' : ''}" style="--pin-color:${SEVERITY_HEX[severity]}">${CATEGORY_SVG[category]}</div>`,
      iconSize: [40, 40],
      iconAnchor: [20, 20],
      tooltipAnchor: [0, -22],
    }),
  );
}

function getWatchIcon(severity: HazardSeverity): L.DivIcon {
  return cachedIcon(`watch:${severity}`, () =>
    L.divIcon({
      className: 'sigap-divicon',
      html: `<div class="sigap-pin sigap-pin--square" style="--pin-color:${SEVERITY_HEX[severity]}">${HOME_SVG}</div>`,
      iconSize: [40, 40],
      iconAnchor: [20, 20],
    }),
  );
}

function getEscapeDirectionIcon(bearingDeg: number): L.DivIcon {
  const rounded = Math.round(((bearingDeg % 360) + 360) % 360);
  return cachedIcon(`escape-arrow:${rounded}`, () =>
    L.divIcon({
      className: 'sigap-divicon',
      html: `<div style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;background:#15803d;color:#fff;border:2.5px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.28);transform:rotate(${rounded}deg);font-size:15px;font-weight:900;line-height:1;">↑</div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      tooltipAnchor: [0, -16],
    }),
  );
}

/* -------------------------------------------------------------------------- */
/* Kamera                                                                     */
/* -------------------------------------------------------------------------- */

interface ViewportInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Area peta yang tertutup UI: kartu kiri (desktop) atau bottom-sheet (mobile) dan TopBar. */
function getViewportInsets(): ViewportInsets {
  const isDesktop = window.matchMedia('(min-width: 768px)').matches;
  return isDesktop
    ? { top: 96, right: 72, bottom: 24, left: 424 }
    : { top: 120, right: 16, bottom: 160, left: 16 };
}

/** Terbang ke target sehingga target tampil di tengah area peta yang TIDAK tertutup UI. */
function flyToWithInsets(map: L.Map, target: L.LatLng, zoom: number): void {
  const insets = getViewportInsets();
  const dx = (insets.left - insets.right) / 2;
  const dy = (insets.top - insets.bottom) / 2;
  const shiftedCenter = map.unproject(map.project(target, zoom).subtract([dx, dy]), zoom);
  map.stop();
  const distanceMeters = map.getCenter().distanceTo(shiftedCenter);
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReducedMotion) {
    map.setView(shiftedCenter, zoom, { animate: false });
    return;
  }
  const adaptiveDuration =
    distanceMeters > 800_000
      ? 1.25
      : distanceMeters > 250_000
        ? 1.0
        : Math.min(FLY_DURATION_SECONDS, 0.85);
  map.flyTo(shiftedCenter, zoom, {
    duration: adaptiveDuration,
    easeLinearity: 0.35,
  });
}

function flyToHazard(map: L.Map, hazard: UnifiedHazard): void {
  const center = L.latLng(toLatLng(hazard.coordinates));
  const insets = getViewportInsets();
  const bounds = center.toBounds((hazard.radiusKm + SAFE_RING_WIDTH_KM) * 2 * 1000);
  const fitted = map.getBoundsZoom(
    bounds,
    false,
    L.point(insets.left + insets.right, insets.top + insets.bottom),
  );
  const zoom = Number.isFinite(fitted)
    ? Math.min(MAX_HAZARD_FOCUS_ZOOM, Math.max(MIN_FOCUS_ZOOM, fitted))
    : USER_FOCUS_ZOOM;
  flyToWithInsets(map, center, zoom);
}

export interface MapViewFocusRequest {
  coordinates: LngLat;
  /** Naikkan nilai ini pada setiap permintaan agar fokus ke titik yang sama bisa diulang. */
  nonce: number;
}

export type RoutePickTarget = 'ORIGIN' | 'DESTINATION';

interface CameraControllerProps {
  userCoords: LngLat | null;
  selectedHazardId: string | null;
  hazards: UnifiedHazard[];
  focusRequest: MapViewFocusRequest | null;
  safeZoneFocusNonce?: number;
  onSelectHazard: (id: string | null) => void;
  onMapCenterChange: (center: LngLat) => void;
  isPickingLocation?: boolean;
  onPickLocation?: (coords: LngLat) => void;
  onCancelPick?: () => void;
  routePickTarget?: RoutePickTarget | null;
  onPickRouteEndpoint?: (coords: LngLat) => void;
  isLocatingUser?: boolean;
  onRequestMyLocation?: () => void;
}

function CameraController({
  userCoords,
  selectedHazardId,
  hazards,
  focusRequest,
  safeZoneFocusNonce = 0,
  onSelectHazard,
  onMapCenterChange,
  isPickingLocation,
  onPickLocation,
  routePickTarget,
  onPickRouteEndpoint,
}: CameraControllerProps) {
  const map = useMap();
  const hazardsRef = useRef(hazards);
  const isPickingRef = useRef(isPickingLocation);
  const onPickRef = useRef(onPickLocation);
  const routePickTargetRef = useRef(routePickTarget);
  const onRoutePickRef = useRef(onPickRouteEndpoint);

  useEffect(() => {
    isPickingRef.current = isPickingLocation;
    onPickRef.current = onPickLocation;
    routePickTargetRef.current = routePickTarget;
    onRoutePickRef.current = onPickRouteEndpoint;
  });

  useEffect(() => {
    hazardsRef.current = hazards;
  });

  useMapEvents({
    moveend: () => {
      const center = map.getCenter().wrap();
      onMapCenterChange([center.lng, center.lat]);
    },
    click: (e) => {
      if (routePickTargetRef.current && onRoutePickRef.current) {
        onRoutePickRef.current([e.latlng.lng, e.latlng.lat]);
        return;
      }

      if (isPickingRef.current && onPickRef.current) {
        onPickRef.current([e.latlng.lng, e.latlng.lat]);
        return;
      }
      onSelectHazard(null);
    },
  });

  


  // Laporkan titik tengah awal.
  useEffect(() => {
    const center = map.getCenter().wrap();
    onMapCenterChange([center.lng, center.lat]);
  }, [map, onMapCenterChange]);

  const selectedHazardIdRef = useRef(selectedHazardId);
  const lastFlownHazardKeyRef = useRef<string | null>(null);
  useEffect(() => {
    selectedHazardIdRef.current = selectedHazardId;
  }, [selectedHazardId]);

  // Lokasi pengguna terdeteksi (jangan bajak kamera jika sedang menyorot bencana spesifik).
  useEffect(() => {
    if (!userCoords || selectedHazardIdRef.current) return;
    flyToWithInsets(
      map,
      L.latLng(toLatLng(userCoords)),
      Math.max(map.getZoom(), USER_FOCUS_ZOOM),
    );
  }, [map, userCoords]);

  // Bencana dipilih (klik marker, chip, atau dibuka dari tautan ?hazard=...).
  useEffect(() => {
    if (!selectedHazardId) {
      lastFlownHazardKeyRef.current = null;
      return;
    }
    const hazard = hazards.find((item) => item.id === selectedHazardId);
    if (!hazard) return;
    const key = `${hazard.id}:${hazard.coordinates[0]}:${hazard.coordinates[1]}`;
    if (lastFlownHazardKeyRef.current === key) return;
    lastFlownHazardKeyRef.current = key;
    flyToHazard(map, hazard);
  }, [map, selectedHazardId, hazards]);

  // Permintaan fokus eksternal (mis. klik lokasi pantauan).
  useEffect(() => {
    if (!focusRequest) return;
    flyToWithInsets(
      map,
      L.latLng(toLatLng(focusRequest.coordinates)),
      Math.max(map.getZoom(), WATCH_FOCUS_ZOOM),
    );
  }, [map, focusRequest]);

  // Fokus kamera ke titik bencana saat tombol Zona Aman diaktifkan.
  useEffect(() => {
    if (!safeZoneFocusNonce) return;
    const targetId = selectedHazardIdRef.current;
    if (!targetId) return;
    const hazard = hazardsRef.current.find((item) => item.id === targetId);
    if (!hazard) return;
    lastFlownHazardKeyRef.current = `${hazard.id}:${hazard.coordinates[0]}:${hazard.coordinates[1]}`;
    flyToHazard(map, hazard);
  }, [map, safeZoneFocusNonce]);

  // Framing sementara saat capture snapshot WhatsApp agar titik bencana + zona aman tepat di tengah
  useEffect(() => {
    let savedView: { center: L.LatLng; zoom: number } | null = null;

    const handlePrepare = (event: Event) => {
      const detail = (
        event as CustomEvent<{ coordinates: LngLat; radiusKm: number; requestId: string }>
      ).detail;
      if (!detail) return;

      savedView = { center: map.getCenter(), zoom: map.getZoom() };
      const center = L.latLng(toLatLng(detail.coordinates));
      const frameRadiusMeters = (Math.max(1, detail.radiusKm) + SAFE_RING_WIDTH_KM) * 1.45 * 1000;
      const bounds = center.toBounds(frameRadiusMeters * 2);

      let notified = false;
      const notifyReady = () => {
        if (notified) return;
        notified = true;
        window.setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('sigap:snapshot-ready', {
              detail: { requestId: detail.requestId },
            }),
          );
        }, 260);
      };

      map.once('moveend', notifyReady);
      map.flyToBounds(bounds, {
        padding: [48, 48],
        duration: 0.75,
        easeLinearity: 0.25,
      });
      window.setTimeout(notifyReady, 950);
    };

    const handleRestore = () => {
      if (!savedView) return;
      map.flyTo(savedView.center, savedView.zoom, {
        duration: 0.65,
        easeLinearity: 0.25,
      });
      savedView = null;
    };

    window.addEventListener('sigap:prepare-snapshot', handlePrepare);
    window.addEventListener('sigap:restore-snapshot', handleRestore);
    return () => {
      window.removeEventListener('sigap:prepare-snapshot', handlePrepare);
      window.removeEventListener('sigap:restore-snapshot', handleRestore);
    };
  }, [map]);

  return null;
}

/* -------------------------------------------------------------------------- */
/* MapView                                                                    */
/* -------------------------------------------------------------------------- */

export interface MapViewProps {
  safeZoneFocusNonce?: number;
  /** Titik tengah awal [lng, lat]. */
  initialCenter: LngLat;
  userCoords: LngLat | null;
  /** Koordinat konteks aktif (Lokasi Saya / Titik Pantau / Titik Peta) untuk perhitungan batas zona bahaya. */
  referenceCoords?: LngLat | null;
  /** Bencana yang radiusnya SUDAH diproses applyRadiusMultiplier. */
  hazards: UnifiedHazard[];
  /** Bencana aktif (terpilih, atau terdekat jika belum memilih), sama seperti di FloatingCard. */
  selectedHazard: UnifiedHazard | null;
  /** ID pilihan eksplisit pengguna; memicu animasi kamera. */
  selectedHazardId: string | null;
  isSafeZoneVisible: boolean;
  watchlist: WatchlistItem[];
  onSelectWatchlist?: (item: WatchlistItem) => void;
  focusRequest: MapViewFocusRequest | null;
  onSelectHazard: (id: string | null) => void;
  onMapCenterChange: (center: LngLat) => void;
  isPickingLocation?: boolean;
  pickedCoords?: LngLat | null;
  onPickLocation?: (coords: LngLat) => void;
  onCancelPick?: () => void;
  routePickTarget?: RoutePickTarget | null;
  onPickRouteEndpoint?: (coords: LngLat) => void;
  onCancelRoutePick?: () => void;
  routeAnalysis?: RouteSafetyAnalysis | null;
  routeOrigin?: RouteSafetyAnalysis['origin'] | null;
  routeDestination?: RouteSafetyAnalysis['destination'] | null;
  isLocatingUser?: boolean;
  onRequestMyLocation?: () => void;
}

interface CustomMapControlsProps {
  activeBasemap: BasemapId;
  onSelectBasemap: (id: BasemapId) => void;
  showPvmbgWms: boolean;
  onTogglePvmbgWms: () => void;
  onRequestMyLocation?: () => void;
  isLocatingUser?: boolean;
}

function CustomMapControls({
  activeBasemap,
  onSelectBasemap,
  showPvmbgWms,
  onTogglePvmbgWms,
  onRequestMyLocation,
  isLocatingUser = false,
}: CustomMapControlsProps) {
  const map = useMap();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [zoomState, setZoomState] = useState<{
    current: number;
    min: number;
    max: number;
  }>(() => ({
    current: map.getZoom(),
    min: map.getMinZoom(),
    max: map.getMaxZoom(),
  }));

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.disableScrollPropagation(el);
  }, []);

  useEffect(() => {
    const syncZoom = () => {
      setZoomState({
        current: map.getZoom(),
        min: map.getMinZoom(),
        max: map.getMaxZoom(),
      });
    };
    syncZoom();
    map.on('zoomend', syncZoom);
    return () => {
      map.off('zoomend', syncZoom);
    };
  }, [map]);

  const canZoomIn = zoomState.current < zoomState.max;
  const canZoomOut = zoomState.current > zoomState.min;

  return (
    <div
      ref={containerRef}
      className="pointer-events-none fixed right-4 bottom-4 z-[440] flex items-end gap-2 max-md:right-4.5 max-md:bottom-[calc(var(--sigap-card-offset,148px)+30px)] transition-[bottom] duration-200"
    >
      {/* Kolom kiri: Toggle Zona Longsor Jabar di atas Basemap Switcher */}
      <div className="pointer-events-auto flex flex-col items-end gap-2">
        <button
          type="button"
          onClick={onTogglePvmbgWms}
          aria-pressed={showPvmbgWms}
          title="Tampilkan atau sembunyikan layer zonasi geologi resmi PVMBG"
          className={`flex h-9 items-center gap-1.5 rounded-2xl border px-3 text-xs font-semibold shadow-lg backdrop-blur-md transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
            showPvmbgWms
              ? 'border-amber-500/80 bg-amber-500 text-slate-950'
              : 'border-slate-200/90 bg-white/95 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${showPvmbgWms ? 'bg-slate-950' : 'bg-amber-500'}`}
            aria-hidden="true"
          />
          <span>Zona Longsor Jabar</span>
        </button>

        <div
          role="group"
          aria-label="Pilih tampilan peta"
          className="flex h-11 items-center gap-0.5 rounded-2xl border border-slate-200/90 bg-white/95 p-1 shadow-lg backdrop-blur-md"
        >
        <Layers className="ml-1.5 mr-1 h-3.5 w-3.5 shrink-0 text-slate-500 max-md:hidden" aria-hidden="true" />
        {(Object.keys(BASEMAPS) as BasemapId[]).map((id) => {
          const item = BASEMAPS[id];
          const isActive = activeBasemap === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectBasemap(id)}
              aria-pressed={isActive}
              className={`h-full rounded-xl px-2.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 max-md:px-2 max-md:text-[11px] ${
                isActive
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          );
        })}
        </div>
      </div>

      {/* Kolom kanan: Tombol Lokasi Saya (GPS) tepat di atas Custom Zoom (+ / -) */}
      <div className="pointer-events-auto flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={() => onRequestMyLocation?.()}
          disabled={isLocatingUser}
          aria-label="Pusatkan peta ke lokasi saya"
          title="Lokasi saya"
          className="flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-200/90 bg-white/95 text-slate-700 shadow-lg backdrop-blur-md transition hover:bg-slate-50 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-wait disabled:opacity-70"
        >
          <LocateFixed
            className={isLocatingUser ? 'h-5 w-5 animate-pulse text-sky-600' : 'h-5 w-5 text-slate-700'}
            aria-hidden="true"
          />
        </button>

        <div
          role="group"
          aria-label="Kontrol perbesaran peta"
          className="flex w-11 flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white/95 shadow-lg backdrop-blur-md"
        >
          <button
            type="button"
            onClick={() => map.zoomIn()}
            disabled={!canZoomIn}
            aria-label="Perbesar peta"
            title="Perbesar"
            className="flex h-11 w-11 items-center justify-center text-slate-700 transition hover:bg-slate-50 active:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
          </button>
          <div className="h-px w-full bg-slate-200/80" aria-hidden="true" />
          <button
            type="button"
            onClick={() => map.zoomOut()}
            disabled={!canZoomOut}
            aria-label="Perkecil peta"
            title="Perkecil"
            className="flex h-11 w-11 items-center justify-center text-slate-700 transition hover:bg-slate-50 active:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Minus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

function PvmbgWmsFeatureCard({ active }: { active: boolean }) {
  const map = useMap();
  const [featureInfo, setFeatureInfo] = useState<{
    zone: string;
    detail: string;
    coords: string;
  } | null>(null);
  const [isQuerying, setIsQuerying] = useState(false);

  useEffect(() => {
    if (!active) {
      return;
    }

    const handleMapClick = async (event: { latlng: { lat: number; lng: number } }) => {
      const { lat, lng } = event.latlng;
      const bounds = map.getBounds();
      const size = map.getSize();
      const point = map.latLngToContainerPoint(event.latlng);
      const params = new URLSearchParams({
        service: 'WMS',
        version: '1.1.1',
        request: 'GetFeatureInfo',
        layers: 'stakeholder_pvmbg:Jabar_Zonasi',
        query_layers: 'stakeholder_pvmbg:Jabar_Zonasi',
        info_format: 'application/json',
        srs: 'EPSG:4326',
        width: String(Math.max(1, Math.round(size.x))),
        height: String(Math.max(1, Math.round(size.y))),
        bbox: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()].join(','),
        x: String(Math.round(point.x)),
        y: String(Math.round(point.y)),
        feature_count: '1',
      });

      setIsQuerying(true);
      try {
        const res = await fetch(`/api/magma/wms?${params.toString()}`);
        if (!res.ok) throw new Error('WMS query failed');
        const data = (await res.json()) as {
          features?: Array<{ properties?: Record<string, unknown> }>;
        };
        const props = data.features?.[0]?.properties;
        if (props) {
          const zone = String(
            props.KELAS ?? props.ZONA ?? props.KERENTANAN ?? props.kelas ?? 'Zona Gerakan Tanah PVMBG',
          );
          const detail = String(
            props.KETERANGAN ??
              props.DESKRIPSI ??
              props.keterangan ??
              'Lapisan kerentanan gerakan tanah resmi PVMBG Jawa Barat.',
          );
          setFeatureInfo({
            zone,
            detail,
            coords: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          });
        }
      } catch {
        // Pertahankan legenda jika klik berada di luar poligon Jabar
      } finally {
        setIsQuerying(false);
      }
    };

    map.on('click', handleMapClick);
    return () => {
      map.off('click', handleMapClick);
    };
  }, [active, map]);

  if (!active) return null;

  return (
    <div className="pointer-events-auto fixed bottom-6 left-3 z-[440] hidden max-w-xs rounded-2xl border border-amber-300/90 bg-white/95 p-3 text-xs shadow-lg backdrop-blur-md md:block">
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-slate-900">Legenda Zona Longsor Jabar</span>
        <span className="font-mono text-[10px] text-slate-500">WMS PVMBG</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
        <span className="rounded bg-red-100 px-1.5 py-0.5 text-red-800">Tinggi</span>
        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">Menengah</span>
        <span className="rounded bg-yellow-100 px-1.5 py-0.5 text-yellow-800">Rendah</span>
        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-800">Sangat Rendah</span>
      </div>
      <p className="mt-1.5 text-[11px] text-slate-500">
        {isQuerying
          ? 'Memeriksa atribut zona geologi pada titik klik…'
          : featureInfo
            ? `${featureInfo.zone} (${featureInfo.coords}): ${featureInfo.detail}`
            : 'Ketuk area di Jawa Barat pada peta untuk melihat detail kelas kerentanan tanah.'}
      </p>
    </div>
  );
}
export function MapView({
  safeZoneFocusNonce = 0,
  initialCenter,
  userCoords,
  referenceCoords = null,
  hazards,
  selectedHazard,
  selectedHazardId,
  isSafeZoneVisible,
  watchlist,
  onSelectWatchlist,
  focusRequest,
  onSelectHazard,
  onMapCenterChange,
  isPickingLocation = false,
  pickedCoords = null,
  onPickLocation,
  onCancelPick,
  routePickTarget = null,
  onPickRouteEndpoint,
  onCancelRoutePick,
  routeAnalysis = null,
  routeOrigin = null,
  routeDestination = null,
  isLocatingUser = false,
  onRequestMyLocation,
}: MapViewProps) {
  const [activeBasemap, setActiveBasemap] = useState<BasemapId>('street');
  const [showPvmbgWms, setShowPvmbgWms] = useState(false);
  const snapshotScopeKey = `${selectedHazardId ?? ''}:${isSafeZoneVisible}`;
  const snapshotScopeKeyRef = useRef(snapshotScopeKey);
  useEffect(() => {
    snapshotScopeKeyRef.current = snapshotScopeKey;
  });
  const [snapshotState, setSnapshotState] = useState<{
    scopeKey: string;
    coordinates: LngLat;
    radiusKm: number;
  } | null>(null);
  const snapshotTarget = useMemo(
    () =>
      snapshotState && snapshotState.scopeKey === snapshotScopeKey
        ? { coordinates: snapshotState.coordinates, radiusKm: snapshotState.radiusKm }
        : null,
    [snapshotState, snapshotScopeKey],
  );
  const currentBasemap = BASEMAPS[activeBasemap];

  useEffect(() => {
    const onPrepare = (event: Event) => {
      const detail = (event as CustomEvent<{ coordinates: LngLat; radiusKm: number }>).detail;
      if (detail) {
        setSnapshotState({
          scopeKey: snapshotScopeKeyRef.current,
          coordinates: detail.coordinates,
          radiusKm: detail.radiusKm,
        });
      }
    };
    const onRestore = () => setSnapshotState(null);
    window.addEventListener('sigap:prepare-snapshot', onPrepare);
    window.addEventListener('sigap:restore-snapshot', onRestore);
    return () => {
      window.removeEventListener('sigap:prepare-snapshot', onPrepare);
      window.removeEventListener('sigap:restore-snapshot', onRestore);
    };
  }, []);

  const effectiveReferenceCoords = referenceCoords ?? userCoords ?? selectedHazard?.coordinates ?? null;

  const safeZone = useMemo(() => {
    if (!selectedHazard || !effectiveReferenceCoords) return null;
    if (!isSafeZoneVisible && !snapshotTarget) return null;
    try {
      return generateSafeZone(
        effectiveReferenceCoords,
        selectedHazard.coordinates,
        selectedHazard.radiusKm,
        selectedHazard.ashPlume,
      );
    } catch {
      return null;
    }
  }, [isSafeZoneVisible, snapshotTarget, effectiveReferenceCoords, selectedHazard]);

  const zoneKey =
    safeZone && selectedHazard && effectiveReferenceCoords
      ? `${selectedHazard.id}:${selectedHazard.radiusKm.toFixed(3)}:${effectiveReferenceCoords[0].toFixed(5)},${effectiveReferenceCoords[1].toFixed(5)}:${safeZone.isUserInsideDangerZone ? 'in' : 'out'}:${safeZone.escapeBearingDeg.toFixed(1)}`
      : null;

  const ashPlumeAnalysis = useMemo(
    () => (selectedHazard ? buildAshPlumeAnalysis(selectedHazard, userCoords) : null),
    [selectedHazard, userCoords],
  );

  const watchlistEvaluations = useMemo(
    () => evaluateWatchlist(watchlist, hazards),
    [watchlist, hazards],
  );

  const safeZoneHazardId = safeZone && selectedHazard ? selectedHazard.id : null;
  const safeTargetCoords = safeZone
    ? (safeZone.escapeLine.geometry.coordinates[
        safeZone.escapeLine.geometry.coordinates.length - 1
      ] as LngLat)
    : null;

  return (
    <div className="relative h-full w-full">
      {routePickTarget ? (
        <div className="pointer-events-auto fixed left-1/2 top-20 z-[490] flex w-[calc(100%-1rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-blue-300/80 bg-blue-950/95 px-4 py-3 text-xs font-medium text-white shadow-2xl backdrop-blur-md max-md:top-[calc(var(--sigap-topbar-bottom,68px)+8px)]">
          <span className="leading-snug">
            {routePickTarget === 'ORIGIN'
              ? 'Klik peta untuk menentukan titik asal rute.'
              : 'Klik peta untuk menentukan tujuan rute.'}
          </span>
          <button
            type="button"
            onClick={() => onCancelRoutePick?.()}
            className="shrink-0 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/25"
          >
            Batal
          </button>
        </div>
      ) : isPickingLocation ? (
        <div className="sigap-pick-banner pointer-events-auto fixed top-20 max-md:top-[calc(var(--sigap-topbar-bottom,68px)+8px)] left-1/2 z-[480] flex w-[calc(100%-1rem)] max-w-md -translate-x-1/2 transition-opacity duration-150 items-center justify-between gap-3 rounded-2xl border border-slate-700/80 bg-slate-900/95 px-4 py-2.5 text-xs font-medium text-white shadow-2xl backdrop-blur-md">
          <span className="leading-snug">
            {pickedCoords
              ? 'Pin terpasang. Klik titik lain untuk pindah atau simpan di kartu.'
              : 'Klik titik mana saja di peta untuk menempatkan pin'}
          </span>
          <button
            type="button"
            onClick={() => onCancelPick?.()}
            className="shrink-0 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/25 active:scale-95"
          >
            Batal
          </button>
        </div>
      ) : null}
      <div
        data-map-capture-root="true"
        className="sigap-offline-backdrop relative h-full w-full bg-[#e8eef2]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(100,116,139,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(100,116,139,0.12) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      >
        <MapContainer
          center={toLatLng(initialCenter)}
          zoom={INITIAL_ZOOM}
          zoomControl={false}
          preferCanvas
          className="h-full w-full"
        >
          <TileLayer
            key={currentBasemap.id}
            url={currentBasemap.url}
            attribution={currentBasemap.attribution}
            maxNativeZoom={currentBasemap.maxNativeZoom}
            maxZoom={20}
            crossOrigin="anonymous"
          />
          {showPvmbgWms ? (
            <WMSTileLayer
              key="pvmbg-zonasi-wms"
              url="/api/magma/wms"
              params={PVMBG_WMS_PARAMS}
              opacity={0.62}
              zIndex={260}
              attribution="Zonasi Geologi &copy; MAGMA Indonesia, PVMBG"
            />
          ) : null}
          <CustomMapControls
            activeBasemap={activeBasemap}
            onSelectBasemap={setActiveBasemap}
            showPvmbgWms={showPvmbgWms}
            onTogglePvmbgWms={() => setShowPvmbgWms((prev) => !prev)}
            onRequestMyLocation={onRequestMyLocation}
            isLocatingUser={isLocatingUser}
          />
          <CameraController
          userCoords={userCoords}
          selectedHazardId={selectedHazardId}
          hazards={hazards}
          focusRequest={focusRequest}
          safeZoneFocusNonce={safeZoneFocusNonce}
          onSelectHazard={onSelectHazard}
          onMapCenterChange={onMapCenterChange}
                isPickingLocation={isPickingLocation}
        onPickLocation={onPickLocation}
        routePickTarget={routePickTarget}
        onPickRouteEndpoint={onPickRouteEndpoint}
      />

        <>
          {routeAnalysis ? (
            <GeoJSON
              key={`route-line-${routeAnalysis.origin.coordinates.join(',')}-${routeAnalysis.destination.coordinates.join(',')}`}
              data={routeAnalysis.geometry}
              style={{
                color: '#2563eb',
                weight: 5,
                opacity: 0.92,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          ) : null}

          {routeOrigin ? (
            <CircleMarker
              key={`route-origin-${routeOrigin.coordinates.join(',')}`}
              center={toLatLng(routeOrigin.coordinates)}
              radius={7}
              pathOptions={{
                color: '#ffffff',
                weight: 2,
                fillColor: '#16a34a',
                fillOpacity: 1,
              }}
            >
              <Tooltip direction="top">Asal: {routeOrigin.label}</Tooltip>
            </CircleMarker>
          ) : null}

          {routeDestination ? (
            <CircleMarker
              key={`route-destination-${routeDestination.coordinates.join(',')}`}
              center={toLatLng(routeDestination.coordinates)}
              radius={7}
              pathOptions={{
                color: '#ffffff',
                weight: 2,
                fillColor: '#dc2626',
                fillOpacity: 1,
              }}
            >
              <Tooltip direction="top">Tujuan: {routeDestination.label}</Tooltip>
            </CircleMarker>
          ) : null}
        </>

        {/* Proyeksi Vektor Arah Sebaran Abu VONA PVMBG */}
        {ashPlumeAnalysis && selectedHazard ? (
          <>
            {ashPlumeAnalysis.zones.map((zone) => (
              <GeoJSON
                key={`ash-vec-${selectedHazard.id}-${ashPlumeAnalysis.plume.bearingDeg}`}
                data={zone.geometry}
                style={ASH_VECTOR_STYLE}
              >
                <Tooltip sticky>
                  <div className="text-xs">
                    <p className="font-bold">Arah Sebaran Abu VONA: {ashPlumeAnalysis.plume.directionLabelId}</p>
                    <p className="text-[11px] opacity-90">
                      {ashPlumeAnalysis.plume.ashHeightAsl
                        ? `Tinggi kolom abu: ${ashPlumeAnalysis.plume.ashHeightAsl.toLocaleString('id-ID')} mdpl`
                        : 'Tinggi kolom abu: sesuai laporan VONA'}
                      {ashPlumeAnalysis.plume.colorCode ? ` · VONA ${ashPlumeAnalysis.plume.colorCode}` : ''}
                    </p>
                    <p className="text-[10px] opacity-80">
                      Panjang sektor sekadar ilustrasi arah angin (bukan batas jarak sebaran abu resmi).
                    </p>
                  </div>
                </Tooltip>
              </GeoJSON>
            ))}
            <GeoJSON
              key={`ash-axis-${selectedHazard.id}-${ashPlumeAnalysis.plume.bearingDeg}`}
              data={ashPlumeAnalysis.centerLine}
              style={ASH_AXIS_STYLE}
            />
            <Marker
              key={`ash-tip-${selectedHazard.id}-${ashPlumeAnalysis.plume.bearingDeg}`}
              position={toLatLng(ashPlumeAnalysis.tipCoords)}
              icon={getAshTipIcon(ashPlumeAnalysis.plume.directionLabelId, ashPlumeAnalysis.plume.ashHeightAsl)}
              interactive={false}
            />
          </>
        ) : null}

        {/* Poligon Kawasan Rawan Bencana (KRB I/II/III) dari PVMBG jika tersedia */}
        {selectedHazard?.krbZones?.map((zone) => (
          <GeoJSON
            key={`krb-${selectedHazard.id}-${zone.id}`}
            data={zone.geometry}
            style={KRB_STYLE[zone.level]}
          >
            <Tooltip sticky>{zone.label}</Tooltip>
          </GeoJSON>
        ))}

        {/* Lingkaran radius setiap bencana (ikut berubah saat slider simulasi digeser). */}
        {hazards
          .filter((hazard) => hazard.id !== safeZoneHazardId)
          .map((hazard) => {
            const isSelected = hazard.id === selectedHazard?.id;
            const color = SEVERITY_HEX[hazard.severity];
            return (
              <Circle
                key={`radius-${hazard.id}`}
                center={toLatLng(hazard.coordinates)}
                radius={hazard.radiusKm * 1000}
                pathOptions={{
                  color,
                  weight: isSelected ? 2.5 : 1.5,
                  opacity: 0.8,
                  fillColor: color,
                  fillOpacity: isSelected ? 0.16 : 0.08,
                  dashArray: isSelected ? undefined : '6 6',
                  interactive: false,
                }}
              />
            );
          })}

        {/* Batas zona bahaya 360° + vektor arah menjauh (hanya saat berada di dalam radius bahaya). */}
        {safeZone && zoneKey && safeTargetCoords ? (
          <>
            <GeoJSON key={`ring-${zoneKey}`} data={safeZone.safeZoneRing} style={SAFE_RING_STYLE} />
            <GeoJSON key={`danger-${zoneKey}`} data={safeZone.dangerZone} style={DANGER_ZONE_STYLE} />
            {safeZone.isUserInsideDangerZone ? (
              <>
                <GeoJSON key={`escape-${zoneKey}`} data={safeZone.escapeLine} style={ESCAPE_LINE_STYLE} />
                <Marker
                  key={`escape-dir-${zoneKey}`}
                  position={toLatLng(safeTargetCoords)}
                  icon={getEscapeDirectionIcon(safeZone.escapeBearingDeg)}
                >
                  <Tooltip direction="top" offset={[0, -4]}>
                    Arah menjauh keluar batas bahaya ({safeZone.escapeDistanceKm} km) · Ikuti jalur evakuasi resmi BPBD
                  </Tooltip>
                </Marker>
              </>
            ) : null}
          </>
        ) : null}

        {/* Marker bencana */}
        {hazards.map((hazard) => {
          const isSelected = hazard.id === selectedHazard?.id;
          return (
            <Marker
              key={hazard.id}
              position={toLatLng(hazard.coordinates)}
              icon={getHazardIcon(hazard.category, hazard.severity, isSelected)}
              eventHandlers={{
                click: () => onSelectHazard(hazard.id),
              }}
            >
              <Tooltip direction="top" offset={[0, -8]} className="sigap-hazard-tooltip">
                {hazard.title}
              </Tooltip>
            </Marker>
          );
        })}

        {/* Marker watchlist keluarga (klik untuk memilih titik pantau & bencana terdekatnya) */}
        {watchlistEvaluations.map((evaluation) => (
          <Marker
            key={evaluation.item.id}
            position={toLatLng(evaluation.item.coordinates)}
            icon={getWatchIcon(evaluation.status)}
            eventHandlers={{
              click: () => onSelectWatchlist?.(evaluation.item),
            }}
          >
            <Tooltip direction="top" offset={[0, -16]}>
              Pantau: {evaluation.item.label} ({evaluation.status})
            </Tooltip>
          </Marker>
        ))}

        {pickedCoords ? (
          <Marker
            key={`picked-${pickedCoords[0].toFixed(6)}-${pickedCoords[1].toFixed(6)}`}
            position={toLatLng(pickedCoords)}
            draggable
            icon={L.divIcon({
              className: 'sigap-divicon',
              html: '<div class="sigap-pin sigap-pin--round sigap-pin--selected" style="--pin-color:#0284c7"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg></div>',
              iconSize: new L.Point(40, 40),
              iconAnchor: new L.Point(20, 20),
              tooltipAnchor: [0, -22],
            })}
            zIndexOffset={1200}
            eventHandlers={{
              dragend: (e) => {
                const pos = e.target.getLatLng();
                onPickLocation?.([pos.lng, pos.lat]);
              },
            }}
          >
            <Tooltip permanent direction="top" className="sigap-tooltip">
              Pin Terpilih (Klik titik lain untuk pindah)
            </Tooltip>
          </Marker>
        ) : null}

      {/* Marker pengguna */}
        {userCoords ? (
          <Marker position={toLatLng(userCoords)} icon={getUserIcon()} />
        ) : null}
                {showPvmbgWms ? <PvmbgWmsFeatureCard active={showPvmbgWms} /> : null}
      </MapContainer>
      </div>
    </div>
  );
}