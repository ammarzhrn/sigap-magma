'use client';
import { createPortal } from 'react-dom';

import type { KrbMatch } from '@/types/hazard';

import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type FormEvent , useSyncExternalStore , useCallback } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  Flame,
  FlaskConical,
  LocateFixed,
  MapPin,
  Plane,
  Plus,
  Radio,
  Route,
  Search,
  Share2,
  Siren,
  Square,
  Volume2,
  Wind,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { GeohazardLocationAudit } from '@/types/magmaPublic';
import type { VolcanoDetailBundle, VolcanoLiveObservation } from '@/types/magmaLive';
import { useHazardVisuals, useVolcanoDetail } from '@/hooks/useHazardVisuals';
import { EDUCATION_ARTICLES } from '@/data/education';
import { analyzeUserRisk, buildAshPlumeAnalysis, evaluateWatchlist, generateSafeZone } from '@/lib/spatialEngine';
import { speakVoiceGuidance, startRescueWhistle, stopRescueWhistle, stopVoiceGuidance } from '@/lib/survivalAudio';
import type {
  HazardCategory,
  HazardSeverity,
  LngLat,
  SafeZoneAnalysis,
  SeismicDataPoint,
  UnifiedHazard,
  UserRiskAnalysis,
  WatchlistEvaluation,
  WatchlistItem,
} from '@/types/hazard';
import {
  CATEGORY_META,
  NEUTRAL_BADGE,
  SEVERITY_THEME,
  applyRadiusMultiplier,
  bearingToCompass,
  formatKm,
  formatLngLat,
  type ViewMode,
} from './uiShared';

/* -------------------------------------------------------------------------- */
/* Konstanta & helper                                                         */
/* -------------------------------------------------------------------------- */

const WATCHLIST_STORAGE_KEY = 'sigap-magma:watchlist:v1';
const MAX_WATCHLIST_ITEMS = 3;
const MAX_HAZARD_CHIPS = 6;
const WALKING_SPEED_KMH = 5;
const SIMULATION_PRESETS = [1, 1.5, 2, 3] as const;

type AuditContextKey = 'USER' | 'PICKED' | `WATCHLIST:${string}`;

function isLngLat(value: unknown): value is LngLat {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [lng, lat] = value as unknown[];
  return (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function loadWatchlist(): WatchlistItem[] {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const items: WatchlistItem[] = [];
    for (const entry of parsed as unknown[]) {
      if (typeof entry !== 'object' || entry === null) continue;
      const candidate = entry as Record<string, unknown>;
      if (
        typeof candidate.id === 'string' &&
        typeof candidate.label === 'string' &&
        isLngLat(candidate.coordinates)
      ) {
        items.push({
          id: candidate.id,
          label: candidate.label,
          coordinates: candidate.coordinates,
        });
      }
    }
    return items.slice(0, MAX_WATCHLIST_ITEMS);
  } catch {
    return [];
  }
}

function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `wl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatCompactTime(isoString: string): string | null {
  const parsed = Date.parse(isoString);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Input manual "lat, lng" (urutan Google Maps) -> [lng, lat] standar GeoJSON. */
function parseManualLatLng(input: string): LngLat | null {
  const parts = input.split(/[,;\s]+/).filter((part) => part !== '');
  if (parts.length !== 2) return null;
  const lat = Number.parseFloat(parts[0] ?? '');
  const lng = Number.parseFloat(parts[1] ?? '');
  const coords: unknown = [lng, lat];
  return isLngLat(coords) ? coords : null;
}

function formatUpdatedAt(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  return `${new Date(time).toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  })} WIB`;
}

function buildGoogleMapsPinUrl([lng, lat]: LngLat): string {
  return `https://maps.google.com/?q=${lat.toFixed(5)},${lng.toFixed(5)}`;
}

function buildOgReportUrl(params: Record<string, string | undefined>): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '');
  const browserOrigin =
    typeof window !== 'undefined' &&
    window.location?.origin &&
    !window.location.hostname.endsWith('-projects.vercel.app')
      ? window.location.origin
      : null;
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : configured || browserOrigin || 'https://sigapmagma.vercel.app';
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  return `${origin}/laporan?${query.toString()}`;
}

function buildEmergencyShareMessage(params: {
  hazard: UnifiedHazard;
  userCoords: LngLat | null;
  locationLabel?: string | null;
  userStatus: HazardSeverity | null;
  distanceKm: number | null;
  safeZone: SafeZoneAnalysis | null;
  walkingMinutes: number | null;
  krbMatch?: KrbMatch | null;
}): string {
  const { hazard, userCoords, locationLabel, userStatus, distanceKm, safeZone, walkingMinutes, krbMatch } = params;
  const isInsideDanger = Boolean(safeZone?.isUserInsideDangerZone);
  const effectiveLabel = locationLabel && locationLabel !== 'Lokasi Anda' ? locationLabel : null;

  const reportUrl = buildOgReportUrl({
    hazard: hazard.id,
    loc: effectiveLabel ?? undefined,
    s: userStatus ?? hazard.severity,
    d: distanceKm !== null ? distanceKm.toFixed(1) : undefined,
    dir: isInsideDanger && safeZone ? bearingToCompass(safeZone.escapeBearingDeg) : undefined,
    bearing: isInsideDanger && safeZone ? safeZone.escapeBearingDeg.toFixed(1) : undefined,
    esc: isInsideDanger && safeZone ? safeZone.escapeDistanceKm.toFixed(1) : undefined,
    walk: isInsideDanger && walkingMinutes !== null ? String(walkingMinutes) : undefined,
    plat: userCoords ? userCoords[1].toFixed(5) : undefined,
    plng: userCoords ? userCoords[0].toFixed(5) : undefined,
    ashDir: hazard.category === 'GUNUNG_API' && hazard.ashPlume ? hazard.ashPlume.directionLabelId : undefined,
    ashBearing:
      hazard.category === 'GUNUNG_API' && hazard.ashPlume
        ? hazard.ashPlume.bearingDeg.toFixed(1)
        : undefined,
  });

  const lines: string[] = [
    effectiveLabel
      ? '*SIGAP MAGMA — Pantauan Lokasi Keluarga*'
      : '*SIGAP MAGMA — Info Kebencanaan*',
    reportUrl,
    '',
    `*${hazard.title}*`,
    `• Status: *${hazard.severity}* (Radius ${formatKm(hazard.radiusKm)})`,
  ];

  if (effectiveLabel) {
    lines.push(`• Titik Pantau: *${effectiveLabel}*`);
  }

  if (hazard.category === 'GUNUNG_API' && hazard.ashPlume) {
    const heightNote = hazard.ashPlume.ashHeightAsl
      ? ` (${hazard.ashPlume.ashHeightAsl.toLocaleString('id-ID')} mdpl)`
      : '';
    lines.push(`• Arah Abu VONA: *${hazard.ashPlume.directionLabelId}*${heightNote}`);
  }

  if (krbMatch) {
    lines.push(`• Zona Geologi: *${krbMatch.label}*`);
  }

  if (userStatus && distanceKm !== null) {
    const posNote =
      distanceKm <= hazard.radiusKm
        ? 'di DALAM radius bahaya'
        : `${formatKm(Math.max(0, distanceKm - hazard.radiusKm))} di luar batas bahaya`;
    const subject = effectiveLabel ? `Status ${effectiveLabel}` : 'Posisi Saya';
    lines.push(`• ${subject}: *${userStatus}* (${formatKm(distanceKm)} • ${posNote})`);
  }

  if (isInsideDanger && safeZone) {
    const ashAvoidNote = safeZone.isDeflectedFromAshPlume ? ' · menghindari arah abu VONA' : '';
    const walkNote = walkingMinutes !== null ? `, ~${walkingMinutes} mnt` : '';
    lines.push(
      `• Arah Keluar Terdekat: *${bearingToCompass(safeZone.escapeBearingDeg)}* (±${formatKm(safeZone.escapeDistanceKm)} ke luar batas bahaya${walkNote}${ashAvoidNote})`,
      '• Mitigasi: Ikuti jalur evakuasi & titik kumpul resmi BPBD setempat.',
    );
  }

  if (userCoords) {
    const pinLabel = effectiveLabel ? `Titik ${effectiveLabel}` : 'Lokasi Saya';
    lines.push(`• ${pinLabel}: ${buildGoogleMapsPinUrl(userCoords)}`);
  }

  return lines.join('\n');
}

function buildWatchlistShareMessage(evaluation: WatchlistEvaluation): string {
  const { item, status, nearestHazard, distanceKm, isInsideDangerZone, krbMatch } = evaluation;

  let watchSafeZone: SafeZoneAnalysis | null = null;
  if (nearestHazard) {
    try {
      watchSafeZone = generateSafeZone(
        item.coordinates,
        nearestHazard.coordinates,
        nearestHazard.radiusKm,
        nearestHazard.ashPlume,
      );
    } catch {
      watchSafeZone = null;
    }
  }

  const isInside = Boolean(watchSafeZone?.isUserInsideDangerZone ?? isInsideDangerZone);
  const exitCompass = isInside && watchSafeZone ? bearingToCompass(watchSafeZone.escapeBearingDeg) : undefined;
  const exitDist = isInside && watchSafeZone ? watchSafeZone.escapeDistanceKm : undefined;
  const walkMin =
    exitDist !== undefined ? Math.max(1, Math.round((exitDist / WALKING_SPEED_KMH) * 60)) : undefined;

  const reportUrl = buildOgReportUrl({
    hazard: nearestHazard?.id,
    loc: item.label,
    s: status,
    d: distanceKm !== null ? distanceKm.toFixed(1) : undefined,
    dir: exitCompass,
    bearing: isInside && watchSafeZone ? watchSafeZone.escapeBearingDeg.toFixed(1) : undefined,
    esc: exitDist !== undefined ? exitDist.toFixed(1) : undefined,
    walk: walkMin !== undefined ? String(walkMin) : undefined,
    plat: item.coordinates[1].toFixed(5),
    plng: item.coordinates[0].toFixed(5),
    ashDir:
      nearestHazard?.category === 'GUNUNG_API' && nearestHazard.ashPlume
        ? nearestHazard.ashPlume.directionLabelId
        : undefined,
    ashBearing:
      nearestHazard?.category === 'GUNUNG_API' && nearestHazard.ashPlume
        ? nearestHazard.ashPlume.bearingDeg.toFixed(1)
        : undefined,
  });

  const lines: string[] = [
    '*SIGAP MAGMA — Pantauan Lokasi Keluarga*',
    reportUrl,
    '',
    `• Titik Pantau: *${item.label}*`,
    `• Status Keamanan: *${status}*`,
  ];

  if (krbMatch) {
    lines.push(`• Zona Geologi: *${krbMatch.label}*`);
  }

  if (nearestHazard && distanceKm !== null) {
    const posDetail = isInside
      ? 'di DALAM radius bahaya'
      : `${formatKm(Math.max(0, distanceKm - nearestHazard.radiusKm))} di luar batas bahaya`;
    lines.push(`• Bencana Terdekat: *${nearestHazard.title}* (${formatKm(distanceKm)} • ${posDetail})`);

    if (nearestHazard.category === 'GUNUNG_API' && nearestHazard.ashPlume) {
      const heightNote = nearestHazard.ashPlume.ashHeightAsl
        ? ` (${nearestHazard.ashPlume.ashHeightAsl.toLocaleString('id-ID')} mdpl)`
        : '';
      lines.push(`• Arah Abu VONA: *${nearestHazard.ashPlume.directionLabelId}*${heightNote}`);
    }
  }

  if (isInside && watchSafeZone && exitCompass && exitDist !== undefined) {
    const ashAvoidNote = watchSafeZone.isDeflectedFromAshPlume ? ' · menghindari arah abu VONA' : '';
    const walkNote = walkMin !== undefined ? `, ~${walkMin} mnt` : '';
    lines.push(
      `• Arah Keluar Terdekat: *${exitCompass}* (±${formatKm(exitDist)} ke luar batas bahaya${walkNote}${ashAvoidNote})`,
      '• Mitigasi: Ikuti jalur evakuasi & titik kumpul resmi BPBD setempat.',
    );
  }

  lines.push(`• Titik Pantau: ${buildGoogleMapsPinUrl(item.coordinates)}`);

  return lines.join('\n');
}

function openWhatsAppShare(message: string): void {
  const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

/* -------------------------------------------------------------------------- */
/* Subkomponen kecil                                                          */
/* -------------------------------------------------------------------------- */

function VolcanoLivePanel({
  volcanoCode,
  volcanoTitle,
  liveData,
  isLoading,
  onImageError,
  onOpenSlideById,
}: {
  volcanoCode: string;
  volcanoTitle: string;
  liveData: VolcanoLiveObservation | null;
  isLoading: boolean;
  onImageError: (url: string) => void;
  onOpenSlideById?: (slideId: string) => void;
}) {
  const [panelState, setPanelState] = useState<{
    code: string;
    brokenUrls: ReadonlySet<string>;
    visualIdx: number;
    heliIdx: number;
  }>(() => ({ code: volcanoCode, brokenUrls: new Set(), visualIdx: 0, heliIdx: 0 }));

  const currentPanel =
    panelState.code === volcanoCode
      ? panelState
      : { code: volcanoCode, brokenUrls: new Set<string>(), visualIdx: 0, heliIdx: 0 };
  const brokenUrls = currentPanel.brokenUrls;
  const selectedVisualIdx = currentPanel.visualIdx;
  const selectedHeliIdx = currentPanel.heliIdx;

  const setSelectedVisualIdx = (idx: number) => {
    setPanelState((prev) => {
      const base =
        prev.code === volcanoCode
          ? prev
          : { code: volcanoCode, brokenUrls: new Set<string>(), visualIdx: 0, heliIdx: 0 };
      return { ...base, visualIdx: idx };
    });
  };

  const setSelectedHeliIdx = (idx: number) => {
    setPanelState((prev) => {
      const base =
        prev.code === volcanoCode
          ? prev
          : { code: volcanoCode, brokenUrls: new Set<string>(), visualIdx: 0, heliIdx: 0 };
      return { ...base, heliIdx: idx };
    });
  };

  const validVisuals = (liveData?.visuals ?? []).filter((item) => !brokenUrls.has(item.imageUrl));
  const validHelicorders = (liveData?.helicorders ?? []).filter(
    (item) => !brokenUrls.has(item.imageUrl),
  );

  const safeVisualIdx = validVisuals.length > 0 ? Math.min(selectedVisualIdx, validVisuals.length - 1) : 0;
  const activeVisual = validVisuals[safeVisualIdx] ?? null;

  const safeHeliIdx = validHelicorders.length > 0 ? Math.min(selectedHeliIdx, validHelicorders.length - 1) : 0;
  const activeHeli = validHelicorders[safeHeliIdx] ?? null;

  const markBroken = (url: string) => {
    setPanelState((prev) => {
      const base =
        prev.code === volcanoCode
          ? prev
          : { code: volcanoCode, brokenUrls: new Set<string>(), visualIdx: 0, heliIdx: 0 };
      const next = new Set(base.brokenUrls);
      next.add(url);
      return { ...base, brokenUrls: next };
    });
    onImageError(url);
  };

  if (isLoading && !liveData) {
    return (
      <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
        Menghubungkan ke instrumen pos pengamatan ({volcanoCode})…
      </div>
    );
  }

  if (validVisuals.length === 0 && validHelicorders.length === 0) {
    return null;
  }

  return (
    <div className="mb-3 space-y-3">
      {activeVisual ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3 py-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Camera className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
              Kamera Pos Pengamatan ({validVisuals.length})
            </span>
            <span className="text-[10px] font-medium text-slate-500">Pos Pengamatan PVMBG</span>
          </div>

          {validVisuals.length > 1 ? (
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200/70 bg-slate-50/90 px-2.5 py-2">
              {validVisuals.map((cam, idx) => {
                const isSelected = idx === safeVisualIdx;
                return (
                  <button
                    key={cam.id}
                    type="button"
                    onClick={() => setSelectedVisualIdx(idx)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                      isSelected
                        ? 'border-sky-600 bg-sky-600 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {cam.sensor ? (
                      <span
                        className={`rounded px-1 py-0.2 font-mono text-[9px] uppercase ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {cam.sensor}
                      </span>
                    ) : null}
                    <span title={cam.station} className="max-w-[8rem] truncate">{cam.station.replace(/\s*\([^)]+\)/, '')}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="p-2.5">
            <figure className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <button
                type="button"
                onClick={() => onOpenSlideById?.(`cctv-${activeVisual.id}`)}
                aria-label={`Perbesar CCTV ${activeVisual.station}`}
                className="group relative block aspect-[16/9] w-full cursor-zoom-in overflow-hidden bg-slate-900 text-left"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={activeVisual.imageUrl}
                  alt={`${activeVisual.station} — ${volcanoTitle}`}
                  loading="lazy"
                  onError={() => markBroken(activeVisual.imageUrl)}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <span className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-slate-950/75 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                  Ketuk perbesar
                </span>
              </button>
              <figcaption className="px-2.5 py-2 text-[11px] leading-snug text-slate-600">
                <span className="font-semibold text-slate-800">{activeVisual.station}</span> ·{' '}
                <span>
                  {new Date(activeVisual.capturedAt).toLocaleString('id-ID', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                    timeZone: 'Asia/Jakarta',
                  })}{' '}
                  WIB
                </span>
                {activeVisual.caption ? <p className="mt-0.5 text-slate-500">{activeVisual.caption}</p> : null}
              </figcaption>
            </figure>
          </div>
        </div>
      ) : null}

      {activeHeli ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3 py-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Radio className="h-3.5 w-3.5 text-orange-600" aria-hidden="true" />
              Seismograf Helicorder ({validHelicorders.length} Stasiun)
            </span>
            <span className="font-mono text-[10px] font-medium text-slate-500">24 JAM</span>
          </div>

          {validHelicorders.length > 1 ? (
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200/70 bg-slate-50/90 px-2.5 py-2">
              {validHelicorders.map((heli, idx) => {
                const isSelected = idx === safeHeliIdx;
                const shortLabel = heli.scnl ?? heli.station;
                return (
                  <button
                    key={heli.id}
                    type="button"
                    onClick={() => setSelectedHeliIdx(idx)}
                    className={`shrink-0 rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                      isSelected
                        ? 'border-orange-600 bg-orange-600 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {shortLabel}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="p-2.5">
            <figure className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <button
                type="button"
                onClick={() => onOpenSlideById?.(`heli-${activeHeli.id}`)}
                aria-label={`Perbesar rekaman seismograf ${activeHeli.station}`}
                className="group relative block aspect-[16/9] w-full cursor-zoom-in bg-white text-left"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={activeHeli.imageUrl}
                  alt={`Helicorder ${activeHeli.station} — ${volcanoTitle}`}
                  loading="lazy"
                  onError={() => markBroken(activeHeli.imageUrl)}
                  className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                />
                <span className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-slate-900/80 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                  Perbesar grafik penuh
                </span>
              </button>
              <figcaption className="border-t border-slate-100 px-2.5 py-1.5 text-[11px] text-slate-600">
                <span className="font-semibold text-slate-800">{activeHeli.station}</span> ·{' '}
                <span>Rekaman seismik kontinu PVMBG</span>
              </figcaption>
            </figure>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const VONA_COLOR_THEME: Record<string, { badge: string; dot: string; label: string }> = {
  RED: {
    badge: 'bg-red-50 text-red-800 ring-red-600/30',
    dot: 'bg-red-600',
    label: 'AWAS PENERBANGAN (RED)',
  },
  ORANGE: {
    badge: 'bg-orange-50 text-orange-800 ring-orange-600/30',
    dot: 'bg-orange-500',
    label: 'SIAGA ABU VULKANIK (ORANGE)',
  },
  YELLOW: {
    badge: 'bg-amber-50 text-amber-800 ring-amber-600/30',
    dot: 'bg-amber-500',
    label: 'WASPADA ABU (YELLOW)',
  },
  GREEN: {
    badge: 'bg-emerald-50 text-emerald-800 ring-emerald-600/30',
    dot: 'bg-emerald-500',
    label: 'NORMAL PENERBANGAN (GREEN)',
  },
};

function formatIndonesianDate(rawYmd: string | null): string | null {
  if (!rawYmd) return null;
  const parsed = Date.parse(rawYmd.includes('T') ? rawYmd : `${rawYmd}T00:00:00+07:00`);
  if (!Number.isFinite(parsed)) return rawYmd;
  return new Date(parsed).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function VolcanoBulletinSection({
  detail,
  isLoading,
}: {
  detail: VolcanoDetailBundle | null;
  isLoading: boolean;
}) {
  const [showAllVars, setShowAllVars] = useState(false);
  const [brokenVenPhotoUrl, setBrokenVenPhotoUrl] = useState<string | null>(null);
  const [isVenPreviewOpen, setIsVenPreviewOpen] = useState(false);
  const isVenPhotoBroken = Boolean(
    detail?.latestVen?.photoUrl && brokenVenPhotoUrl === detail.latestVen.photoUrl,
  );

  useEffect(() => {
    if (!isVenPreviewOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsVenPreviewOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isVenPreviewOpen]);

  if (isLoading && !detail) {
    return (
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 text-xs text-slate-500">
        Memuat laporan aktivitas (VAR), info letusan (VEN), & status penerbangan (VONA)…
      </div>
    );
  }

  if (!detail) return null;

  const { statusSinceDate, latestVen, latestVona, recentVars } = detail;
  const hasAnyContent = Boolean(statusSinceDate || latestVen || latestVona || recentVars.length > 0);
  if (!hasAnyContent) return null;

  const formattedSinceDate = formatIndonesianDate(statusSinceDate);
  const vonaTheme = latestVona
    ? (VONA_COLOR_THEME[latestVona.colorCode] ?? {
        badge: 'bg-slate-100 text-slate-800 ring-slate-300',
        dot: 'bg-slate-500',
        label: latestVona.colorCode,
      })
    : null;

  const displayedVars = showAllVars ? recentVars : recentVars.slice(0, 2);

  return (
    <div className="space-y-2.5 border-t border-slate-100 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
          Buletin Gunung Api (PVMBG)
        </h3>
        {formattedSinceDate ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
            <Calendar className="h-3 w-3 text-slate-500" aria-hidden="true" />
            Status sejak {formattedSinceDate}
          </span>
        ) : null}
      </div>

      {/* Strip Status Penerbangan (VONA) */}
      {latestVona && vonaTheme ? (
        <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
              <Plane className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
              VONA · {latestVona.noticeNumber}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ring-inset ${vonaTheme.badge}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${vonaTheme.dot}`} aria-hidden="true" />
              {latestVona.previousColorCode && latestVona.previousColorCode !== latestVona.colorCode
                ? `${latestVona.previousColorCode} → ${latestVona.colorCode}`
                : latestVona.colorCode}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-700">{latestVona.ashSummary}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
            {latestVona.ashHeightAslMeters !== null ? (
              <span>Tinggi abu: ±{latestVona.ashHeightAslMeters.toLocaleString('id-ID')} m dpl</span>
            ) : null}
            {latestVona.ashMovement ? <span>{latestVona.ashMovement}</span> : null}
            {latestVona.issuedLocal ? <span>Terbit: {latestVona.issuedLocal}</span> : null}
          </div>
        </div>
      ) : null}

      {/* Kartu Kejadian Letusan Terkini (VEN) */}
      {latestVen ? (
        <div className="overflow-hidden rounded-xl border border-orange-200/90 bg-orange-50/50 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-orange-950">
              <Flame className="h-3.5 w-3.5 text-orange-600" aria-hidden="true" />
              Informasi Letusan Terkini (VEN)
            </span>
            <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-orange-800 ring-1 ring-inset ring-orange-200">
              {latestVen.localDatetime} {latestVen.timeZone}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-800">
            {latestVen.visualDescription}
          </p>
          {latestVen.photoUrl && !isVenPhotoBroken ? (
            <button
              type="button"
              onClick={() => setIsVenPreviewOpen(true)}
              aria-label={`Perbesar dokumentasi erupsi ${latestVen.volcanoName}`}
              className="group relative mt-2 block aspect-[16/9] w-full cursor-zoom-in overflow-hidden rounded-lg border border-orange-200/80 bg-slate-900 text-left"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={latestVen.photoUrl}
                alt={`Dokumentasi erupsi ${latestVen.volcanoName}`}
                loading="lazy"
                onError={() => setBrokenVenPhotoUrl(latestVen.photoUrl ?? null)}
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
              <span className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-slate-950/75 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                Ketuk perbesar
              </span>
            </button>
          ) : null}

          {isVenPreviewOpen && latestVen.photoUrl && typeof document !== 'undefined'
            ? createPortal(
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label={`Dokumentasi Letusan Terkini ${latestVen.volcanoName}`}
                  onClick={() => setIsVenPreviewOpen(false)}
                  className="fixed inset-0 z-[2100] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:p-6"
                >
                  <div
                    onClick={(event) => event.stopPropagation()}
                    className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-2xl"
                  >
                    {/* Header (selaras dengan VisualLightboxModal CCTV / POS PGA) */}
                    <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-3.5 py-2.5 sm:px-5 sm:py-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-orange-800 ring-1 ring-inset ring-orange-200">
                            <Flame className="h-3 w-3 text-orange-600" aria-hidden="true" />
                            Dokumentasi VEN
                          </span>
                          <span className="font-mono text-xs font-medium text-slate-500">
                            {latestVen.localDatetime} {latestVen.timeZone}
                          </span>
                        </div>
                        <h2 className="mt-1 truncate text-sm font-bold text-slate-900 sm:text-base">
                          {latestVen.volcanoName}
                        </h2>
                      </div>

                      <button
                        type="button"
                        onClick={() => setIsVenPreviewOpen(false)}
                        aria-label="Tutup pratinjau dokumentasi VEN"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 active:scale-95"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Image Stage */}
                    <div className="relative flex min-h-[220px] items-center justify-center bg-slate-950 sm:min-h-[340px]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={latestVen.photoUrl}
                        alt={`Dokumentasi erupsi ${latestVen.volcanoName}`}
                        className="max-h-[54vh] w-full select-none object-contain sm:max-h-[62vh]"
                      />
                    </div>

                    {/* Footer */}
                    <div className="overflow-y-auto border-t border-slate-200/80 bg-white px-3.5 py-2.5 sm:px-5 sm:py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="font-medium text-slate-700">
                          Laporan Letusan Gunung Api (VEN)
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Sumber: MAGMA Indonesia, PVMBG
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-700 sm:text-sm">
                        {latestVen.visualDescription}
                      </p>
                    </div>
                  </div>
                </div>,
                document.body,
              )
            : null}
        </div>
      ) : null}

      {/* Linimasa Laporan Aktivitas (VAR) */}
      {displayedVars.length > 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-2.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-800">
              Laporan Aktivitas Terbaru (VAR)
            </span>
            <span className="text-[10px] font-medium text-slate-500">
              {recentVars.length} laporan terakhir
            </span>
          </div>

          <ol className="space-y-2.5 border-l-2 border-slate-200 pl-3">
            {displayedVars.map((item) => (
              <li key={item.noticeNumber} className="relative text-xs">
                <span
                  className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full bg-sky-600 ring-2 ring-white"
                  aria-hidden="true"
                />
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-semibold text-slate-900">
                    {formatIndonesianDate(item.date) ?? item.date}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">#{item.noticeNumber}</span>
                </div>
                <p className="mt-0.5 leading-relaxed text-slate-600">{item.visualSummary}</p>
                {item.seismicSummary.length > 0 ? (
                  <p className="mt-1 rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-700">
                    Seismik: {item.seismicSummary[0]}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>

          {recentVars.length > 2 ? (
            <button
              type="button"
              onClick={() => setShowAllVars((prev) => !prev)}
              className="mt-2.5 flex w-full items-center justify-center rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              {showAllVars
                ? 'Sembunyikan riwayat lebih lama'
                : `Lihat ${recentVars.length - 2} laporan aktivitas sebelumnya`}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ObservationVisualCard({
  title,
  imageUrl,
  caption,
  onPreviewClick,
  onImageError,
}: {
  title: string;
  imageUrl?: string;
  caption?: string;
  onPreviewClick?: () => void;
  onImageError?: (url: string) => void;
}) {
  const [hasImageError, setHasImageError] = useState(false);

  if (!imageUrl && !caption) return null;

  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      <div className="flex flex-col gap-0.5 border-b border-slate-200/80 bg-white px-3 py-2 md:flex-row md:items-center md:justify-between">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Camera className="h-3.5 w-3.5 shrink-0 text-sky-600" aria-hidden="true" />
          <span>Observasi Visual POS PGA</span>
        </span>
        <span className="pl-5 font-mono text-[10px] text-slate-400 md:pl-0">magma.vsi.esdm.go.id</span>
      </div>

      {imageUrl && !hasImageError ? (
        <button
          type="button"
          onClick={() => onPreviewClick?.()}
          aria-label={`Perbesar foto observasi visual ${title}`}
          className="group relative block aspect-[16/9] w-full cursor-zoom-in overflow-hidden bg-slate-900 text-left"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt={`Foto observasi visual ${title}`}
            loading="lazy"
            onError={() => {
              setHasImageError(true);
              onImageError?.(imageUrl);
            }}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
          <span className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-slate-950/75 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
            Ketuk perbesar
          </span>
        </button>
      ) : (
        <div className="flex items-center gap-2.5 bg-slate-100/80 px-3 py-3 text-xs text-slate-600">
          <Camera className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <span>
            Pratinjau kamera CCTV/POS PGA belum tersedia saat offline atau menunggu sinkronisasi
            endpoint resmi.
          </span>
        </div>
      )}

      {caption ? (
        <p className="border-t border-slate-200/70 bg-white px-3 py-2 text-xs leading-relaxed text-slate-600">
          {caption}
        </p>
      ) : null}
    </div>
  );
}

function TechnicalVisualSection({
  hazard,
  onOpenVisualSlide,
}: {
  hazard: UnifiedHazard;
  onOpenVisualSlide?: (slideId: string) => void;
}) {
  const { volcanoCode, liveData, isLoadingLive, markBrokenUrl } = useHazardVisuals(hazard);

  return (
    <>
      {volcanoCode ? (
        <VolcanoLivePanel
          key={`live-${volcanoCode}`}
          volcanoCode={volcanoCode}
          volcanoTitle={hazard.title}
          liveData={liveData}
          isLoading={isLoadingLive}
          onImageError={markBrokenUrl}
          onOpenSlideById={onOpenVisualSlide}
        />
      ) : null}
      <ObservationVisualCard
        key={hazard.id}
        title={hazard.title}
        imageUrl={hazard.observationImageUrl}
        caption={hazard.observationCaption}
        onPreviewClick={() => onOpenVisualSlide?.(`pga-${hazard.id}`)}
        onImageError={markBrokenUrl}
      />
    </>
  );
}

function SeismicMiniChart({ series }: { series: SeismicDataPoint[] }) {
  if (series.length < 2) return null;

  const maxCount = Math.max(...series.map((point) => point.count), 1);
  const latest = series[series.length - 1];
  const previous = series[series.length - 2];
  const delta = latest && previous ? latest.count - previous.count : 0;

  return (
    <div className="mb-3 rounded-xl border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Activity className="h-3.5 w-3.5 text-orange-600" aria-hidden="true" />
          Kegempaan Harian (7 Hari)
        </span>
        {latest ? (
          <span className="rounded-full bg-orange-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-orange-700">
            {latest.count} kejadian ({delta >= 0 ? `+${delta}` : delta})
          </span>
        ) : null}
      </div>

      <svg
        viewBox="0 0 280 86"
        role="img"
        aria-label="Grafik batang jumlah kegempaan 7 hari terakhir"
        className="h-24 w-full overflow-visible"
      >
        {series.map((point, index) => {
          const slotWidth = 280 / series.length;
          const barWidth = Math.min(24, slotWidth * 0.58);
          const x = index * slotWidth + (slotWidth - barWidth) / 2;
          const barHeight = Math.max(4, Math.round((point.count / maxCount) * 48));
          const y = 62 - barHeight;
          const isLatest = index === series.length - 1;

          return (
            <g key={point.label}>
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={barHeight}
                rx={4}
                fill={isLatest ? '#ea580c' : '#cbd5e1'}
              />
              <text
                x={x + barWidth / 2}
                y={y - 4}
                textAnchor="middle"
                fontSize="9"
                fontFamily="monospace"
                fill={isLatest ? '#9a3412' : '#64748b'}
                fontWeight={isLatest ? '700' : '500'}
              >
                {point.count}
              </text>
              <text
                x={x + barWidth / 2}
                y={78}
                textAnchor="middle"
                fontSize="8.5"
                fill="#64748b"
              >
                {point.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function SeverityBadge({ severity }: { severity: HazardSeverity }) {
  const theme = SEVERITY_THEME[severity];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold leading-none ring-1 ring-inset ${theme.badge}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${theme.dot}`} aria-hidden="true" />
      {theme.label}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Komponen utama                                                             */
/* -------------------------------------------------------------------------- */

export interface FloatingCardProps {
  /** Posisi pengguna [lng, lat]; null jika belum tersedia. */
  userCoords: LngLat | null;
  /** Titik tengah peta saat ini [lng, lat]. */
  mapCenter: LngLat;
  /** Data bencana mentah (radius dasar, belum dikalikan simulasi). */
  hazards: UnifiedHazard[];
  viewMode: ViewMode;
  selectedHazardId: string | null;
  onSelectHazard: (id: string | null) => void;
  isSafeZoneVisible: boolean;
  onSafeZoneVisibleChange: (visible: boolean) => void;
  onExpandedChange?: (expanded: boolean) => void;
  onOpenVisualSlide?: (slideId: string) => void;
  isSimulationActive: boolean;
  radiusMultiplier: number;
  onRadiusMultiplierChange: (value: number) => void;
  onOpenEducation: (category: HazardCategory) => void;
  /** Dipanggil setiap daftar watchlist berubah (untuk menggambar marker di peta). */
  onWatchlistChange?: (items: WatchlistItem[]) => void;
  /** Dipanggil saat label lokasi tersimpan diklik (mis. terbang ke titik tersebut). */
  onFocusLocation?: (coordinates: LngLat) => void;
  /** ID watchlist yang diklik langsung dari marker peta. */
  externalSelectedWatchlistId?: string | null;
  /** Beri tahu peta koordinat referensi aktif (Lokasi Saya / Titik Pantau / Titik Peta). */
  onActiveReferenceCoordsChange?: (coords: LngLat | null) => void;
  isPickingLocation?: boolean;
  pickedCoords?: LngLat | null;
  onStartPickLocation?: () => void;
  onSetPickedCoords?: (coords: LngLat) => void;
  onClearPickedLocation?: () => void;
  isLoading?: boolean;
  /** True saat mode pemilihan titik asal/tujuan rute di peta sedang aktif. */
  isRoutePicking?: boolean;
  /** Buka panel analisis bahaya rute. */
  onOpenRoutePanel?: () => void;
  /** False jika pengambilan data terbaru gagal; indikator berubah menjadi abu-abu. */
  isLive?: boolean;
  /** Timestamp ISO data terakhir untuk ditampilkan saat mode offline/cache aktif. */
  lastUpdatedAt?: string | null;
}

function formatHazardRecordedTimestamp(hazard: UnifiedHazard | null): string | null {
  if (!hazard?.updatedAt) return null;
  const parsed = Date.parse(hazard.updatedAt);
  if (!Number.isFinite(parsed)) return null;

  let prefix = 'Pembaruan PVMBG';
  if (hazard.source === 'BMKG') {
    prefix = 'Waktu Gempa BMKG';
  } else if (hazard.source === 'USGS') {
    prefix = 'Waktu Gempa USGS';
  } else if (hazard.category === 'GEMPA') {
    prefix = 'Kajian PVMBG';
  } else if (hazard.category === 'GERAKAN_TANAH') {
    prefix = 'Laporan PVMBG';
  }

  const formatted = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(parsed));

  return `${prefix} · ${formatted} WIB`;
}

const subscribeNoopFc = () => () => {};
let cachedInitialWatchlist: WatchlistItem[] | null | undefined;
function getInitialWatchlistOnce(): WatchlistItem[] | null {
  if (cachedInitialWatchlist === undefined) {
    cachedInitialWatchlist = loadWatchlist();
  }
  return cachedInitialWatchlist;
}

export function FloatingCard({
  userCoords,
  mapCenter,
  hazards,
  viewMode,
  selectedHazardId,
  onSelectHazard,
  isSafeZoneVisible,
  onSafeZoneVisibleChange,
  onExpandedChange,
  onOpenVisualSlide,
  isSimulationActive,
  radiusMultiplier,
  onRadiusMultiplierChange,
  onOpenEducation,
  onWatchlistChange,
  onFocusLocation,
  externalSelectedWatchlistId = null,
  onActiveReferenceCoordsChange,
  isPickingLocation = false,
  pickedCoords = null,
  onStartPickLocation,
  onSetPickedCoords,
  onClearPickedLocation,
  isLoading = false,
  isRoutePicking = false,
  onOpenRoutePanel,
  isLive = true,
  lastUpdatedAt = null,
}: FloatingCardProps) {
  const bodyId = useId();
  const sliderId = useId();

  const cardRef = useRef<HTMLElement>(null);
  const simDockRef = useRef<HTMLElement>(null);
  const pickDockRef = useRef<HTMLElement>(null);
  const cardBodyRef = useRef<HTMLDivElement>(null);
  const heroHeaderRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isHeaderScrolled, setIsHeaderScrolled] = useState(false);

  const handleBodyScroll = (event: { currentTarget: { scrollTop: number } }) => {
    const scrollTop = event.currentTarget.scrollTop;
    const heroHeight = heroHeaderRef.current?.offsetHeight ?? 140;
    const showThreshold = Math.max(64, heroHeight - 48);
    const hideThreshold = Math.max(32, heroHeight - 84);
    setIsHeaderScrolled((prev) => {
      if (!prev && scrollTop >= showThreshold) return true;
      if (prev && scrollTop <= hideThreshold) return false;
      return prev;
    });
  };

  const effectiveHeaderScrolled = isExpanded && isHeaderScrolled;

  useEffect(() => {
    onExpandedChange?.(isExpanded);
    if (!isExpanded && cardBodyRef.current) {
      cardBodyRef.current.scrollTop = 0;
    }
  }, [isExpanded, onExpandedChange]);

  const [hasCopiedShare, setHasCopiedShare] = useState(false);
  const [shareToast, setShareToast] = useState<string | null>(null);
  const speechScopeKey = `${selectedHazardId ?? ''}:${viewMode}`;
  const [speakingScopeKey, setSpeakingScopeKey] = useState<string | null>(null);
  const isSpeakingGuidance = speakingScopeKey === speechScopeKey;
  const [isWhistleActive, setIsWhistleActive] = useState(false);

  useEffect(() => {
    return () => {
      stopVoiceGuidance();
      stopRescueWhistle();
    };
  }, []);

  useEffect(() => {
    stopVoiceGuidance();
  }, [selectedHazardId, viewMode]);

  // Auto-select hazard jika pengguna membuka tautan /?hazard=... dari WhatsApp
  useEffect(() => {
    if (typeof window === 'undefined' || hazards.length === 0) return;
    const hazardParam = new URLSearchParams(window.location.search).get('hazard');
    if (hazardParam && hazards.some((item) => item.id === hazardParam)) {
      onSelectHazard(hazardParam);
    }
  }, [hazards, onSelectHazard]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<HazardSeverity | null>(null);
  const [isExploreOpen, setIsExploreOpen] = useState(false);

  /* ----- Watchlist & Konteks Audit Lokasi ----- */
  const hydratedWatchlist = useSyncExternalStore(
    subscribeNoopFc,
    getInitialWatchlistOnce,
    () => null,
  );
  const [watchlistOverride, setWatchlistOverride] = useState<WatchlistItem[] | null>(null);
  const watchlist = useMemo(
    () => watchlistOverride ?? hydratedWatchlist ?? [],
    [watchlistOverride, hydratedWatchlist],
  );
  const setWatchlist = useCallback(
    (updater: WatchlistItem[] | ((current: WatchlistItem[]) => WatchlistItem[])) => {
      setWatchlistOverride((prev) => {
        const base = prev ?? hydratedWatchlist ?? [];
        return typeof updater === 'function' ? updater(base) : updater;
      });
    },
    [hydratedWatchlist],
  );

  const pickedCoordKey = pickedCoords
    ? `${pickedCoords[0].toFixed(6)},${pickedCoords[1].toFixed(6)}`
    : null;
  const [contextSelection, setContextSelection] = useState<{
    key: AuditContextKey;
    externalId: string | null;
    pickedKey: string | null;
  }>({ key: 'USER', externalId: null, pickedKey: null });

  const activeContextKey: AuditContextKey = useMemo(() => {
    if (pickedCoordKey && contextSelection.pickedKey !== pickedCoordKey) {
      return 'PICKED';
    }
    if (
      externalSelectedWatchlistId &&
      contextSelection.externalId !== externalSelectedWatchlistId &&
      watchlist.some((item) => item.id === externalSelectedWatchlistId)
    ) {
      return `WATCHLIST:${externalSelectedWatchlistId}` as AuditContextKey;
    }
    if (contextSelection.key === 'PICKED' && !pickedCoordKey) {
      return 'USER';
    }
    return contextSelection.key;
  }, [pickedCoordKey, contextSelection, externalSelectedWatchlistId, watchlist]);

  const setActiveContextKey = useCallback(
    (nextKey: AuditContextKey) => {
      setContextSelection({
        key: nextKey,
        externalId: externalSelectedWatchlistId,
        pickedKey: pickedCoordKey,
      });
    },
    [externalSelectedWatchlistId, pickedCoordKey],
  );

  const [isPointPickerPanelOpen, setIsPointPickerPanelOpen] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [saveLabel, setSaveLabel] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const onWatchlistChangeRef = useRef(onWatchlistChange);

  useEffect(() => {
    onWatchlistChangeRef.current = onWatchlistChange;
  });

  useEffect(() => {
    if (hydratedWatchlist === null) return;
    try {
      window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(watchlist));
    } catch {
      /* penyimpanan penuh / diblokir: abaikan, state tetap berjalan di memori */
    }
    onWatchlistChangeRef.current?.(watchlist);
  }, [watchlist, hydratedWatchlist]);

  // Sinkronkan tinggi panel bawah (collapsed card atau simulation dock) ke --sigap-card-offset
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mobileQuery = window.matchMedia('(max-width: 767px)');
    const root = document.documentElement;

    const sync = (): void => {
      if (!mobileQuery.matches) {
        root.style.setProperty('--sigap-card-offset', '0px');
        return;
      }

      if (isSimulationActive && simDockRef.current) {
        const rect = simDockRef.current.getBoundingClientRect();
        const offset = Math.max(0, Math.round(window.innerHeight - rect.top));
        root.style.setProperty('--sigap-card-offset', `${offset}px`);
        return;
      }

      if ((isPickingLocation || Boolean(pickedCoords)) && pickDockRef.current) {
        const rect = pickDockRef.current.getBoundingClientRect();
        const offset = Math.max(0, Math.round(window.innerHeight - rect.top));
        root.style.setProperty('--sigap-card-offset', `${offset}px`);
        return;
      }

      if (!isExpanded && cardRef.current) {
        const rect = cardRef.current.getBoundingClientRect();
        if (rect.height > 0) {
          const offset = Math.max(0, Math.round(window.innerHeight - rect.top));
          root.style.setProperty('--sigap-card-offset', `${offset}px`);
          root.style.setProperty('--sigap-card-height', `${Math.round(rect.height)}px`);
          return;
        }
      }

      root.style.setProperty('--sigap-card-offset', '0px');
    };

    sync();
    const rafId = window.requestAnimationFrame(sync);
    const observer = new ResizeObserver(sync);
    if (cardRef.current) observer.observe(cardRef.current);
    if (simDockRef.current) observer.observe(simDockRef.current);
    if (pickDockRef.current) observer.observe(pickDockRef.current);
    window.addEventListener('resize', sync);
    mobileQuery.addEventListener('change', sync);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', sync);
      mobileQuery.removeEventListener('change', sync);
      root.style.setProperty('--sigap-card-offset', '0px');
    };
  }, [isExpanded, isSimulationActive, isPickingLocation, pickedCoords]);

  const offlineTimeLabel = !isLive && lastUpdatedAt ? formatCompactTime(lastUpdatedAt) : null;

  /* ----- Analisis spasial ----- */
  const appliedMultiplier = isSimulationActive ? radiusMultiplier : 1;
  const deferredMultiplier = useDeferredValue(appliedMultiplier);

  const effectiveHazards = useMemo(
    () => applyRadiusMultiplier(hazards, deferredMultiplier),
    [hazards, deferredMultiplier],
  );

  const userAnalysis = useMemo<UserRiskAnalysis | null>(
    () => (userCoords ? analyzeUserRisk(userCoords, effectiveHazards) : null),
    [userCoords, effectiveHazards],
  );

  const ranked = useMemo(() => {
    const entries = effectiveHazards.map((hazard) => ({
      hazard,
      distanceKm: userCoords ? analyzeUserRisk(userCoords, [hazard]).distanceKm : null,
    }));
    if (!userCoords) return entries;
    return entries.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  }, [effectiveHazards, userCoords]);

  const severityCounts = useMemo(() => {
    const counts: Record<HazardSeverity, number> = {
      AWAS: 0,
      SIAGA: 0,
      WASPADA: 0,
      AMAN: 0,
    };
    for (const hazard of effectiveHazards) {
      counts[hazard.severity] += 1;
    }
    return counts;
  }, [effectiveHazards]);

  const filteredRanked = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return ranked.filter(({ hazard }) => {
      if (statusFilter && hazard.severity !== statusFilter) return false;
      if (!query) return true;
      const categoryLabel = CATEGORY_META[hazard.category].label.toLowerCase();
      const detailValues = Object.values(hazard.technicalDetail).join(' ').toLowerCase();
      return (
        hazard.title.toLowerCase().includes(query) ||
        hazard.summary.toLowerCase().includes(query) ||
        hazard.source.toLowerCase().includes(query) ||
        categoryLabel.includes(query) ||
        detailValues.includes(query)
      );
    });
  }, [ranked, searchQuery, statusFilter]);

  /* ----- Penentuan Target Audit Geologi 4 Matra (Lokasi Saya vs Titik Peta vs Watchlist) ----- */
  const watchlistEvaluations = useMemo(
    () => evaluateWatchlist(watchlist, effectiveHazards),
    [watchlist, effectiveHazards],
  );

  const activeAuditTarget = useMemo<{
    key: AuditContextKey;
    label: string;
    coords: LngLat | null;
    isTemporary: boolean;
  }>(() => {
    if (activeContextKey === 'PICKED' && pickedCoords) {
      return {
        key: 'PICKED',
        label: 'Titik Peta Terpilih',
        coords: pickedCoords,
        isTemporary: true,
      };
    }
    if (activeContextKey.startsWith('WATCHLIST:')) {
      const watchId = activeContextKey.slice('WATCHLIST:'.length);
      const found = watchlist.find((item) => item.id === watchId);
      if (found) {
        return {
          key: activeContextKey,
          label: found.label,
          coords: found.coordinates,
          isTemporary: false,
        };
      }
    }
    return {
      key: 'USER',
      label: 'Lokasi Anda',
      coords: userCoords,
      isTemporary: false,
    };
  }, [activeContextKey, pickedCoords, watchlist, userCoords]);

  useEffect(() => {
    onActiveReferenceCoordsChange?.(activeAuditTarget.coords);
  }, [activeAuditTarget.coords, onActiveReferenceCoordsChange]);

  const activeReferenceCoords = activeAuditTarget.coords ?? userCoords;
  const isCustomContextActive = activeAuditTarget.key !== 'USER';

  const selectedHazard = effectiveHazards.find((hazard) => hazard.id === selectedHazardId) ?? null;
  const { detail: volcanoDetail, isLoadingDetail: isLoadingVolcanoDetail } = useVolcanoDetail(
    selectedHazard ?? userAnalysis?.nearestHazard ?? effectiveHazards[0] ?? null,
  );
  const isSelectionExplicit = selectedHazard !== null;
  const activeHazard: UnifiedHazard | null =
    selectedHazard ?? userAnalysis?.nearestHazard ?? effectiveHazards[0] ?? null;

  const safeZone = useMemo(() => {
    if (!activeReferenceCoords || !activeHazard) return null;
    try {
      return generateSafeZone(
        activeReferenceCoords,
        activeHazard.coordinates,
        activeHazard.radiusKm,
        activeHazard.ashPlume,
      );
    } catch {
      return null;
    }
  }, [activeReferenceCoords, activeHazard]);

  const activeDistanceKm = useMemo(() => {
    if (!activeHazard) return null;
    if (safeZone) return safeZone.userDistanceKm;
    return ranked.find((entry) => entry.hazard.id === activeHazard.id)?.distanceKm ?? null;
  }, [safeZone, ranked, activeHazard]);

  const baseRadiusKm = activeHazard
    ? (hazards.find((hazard) => hazard.id === activeHazard.id)?.radiusKm ?? activeHazard.radiusKm)
    : 0;

  const article = useMemo(() => {
    const category: HazardCategory = activeHazard?.category ?? 'GEMPA';
    return EDUCATION_ARTICLES.find((item) => item.category === category) ?? EDUCATION_ARTICLES[0];
  }, [activeHazard]);

  const pickedRisk = useMemo<UserRiskAnalysis | null>(
    () => (pickedCoords ? analyzeUserRisk(pickedCoords, effectiveHazards) : null),
    [pickedCoords, effectiveHazards],
  );
  const isMobilePickDockActive = !isSimulationActive && (isPickingLocation || Boolean(pickedCoords));

  const activeAuditRisk = useMemo<UserRiskAnalysis | null>(
    () => (activeAuditTarget.coords ? analyzeUserRisk(activeAuditTarget.coords, effectiveHazards) : null),
    [activeAuditTarget.coords, effectiveHazards],
  );

  const auditQueryKey = activeAuditTarget.coords
    ? `${activeAuditTarget.coords[1].toFixed(3)},${activeAuditTarget.coords[0].toFixed(3)}`
    : null;

  const [auditState, setAuditState] = useState<{
    queryKey: string;
    data: GeohazardLocationAudit | null;
    loading: boolean;
  }>({ queryKey: '', data: null, loading: false });

  const locationAudit =
    auditQueryKey && auditState.queryKey === auditQueryKey ? auditState.data : null;
  const isAuditingLocation = Boolean(
    auditQueryKey && (auditState.queryKey !== auditQueryKey || auditState.loading),
  );

  useEffect(() => {
    if (!auditQueryKey) {
      return;
    }

    const [latStr, lngStr] = auditQueryKey.split(',');
    const controller = new AbortController();

    fetch(`/api/magma/my-location?lat=${encodeURIComponent(latStr)}&lng=${encodeURIComponent(lngStr)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as GeohazardLocationAudit;
      })
      .then((data) => {
        setAuditState({ queryKey: auditQueryKey, data, loading: false });
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setAuditState({ queryKey: auditQueryKey, data: null, loading: false });
      });

    return () => controller.abort();
  }, [auditQueryKey]);

  const handleApplyManualPoint = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const parsed = parseManualLatLng(manualInput);
    if (!parsed) {
      setFormError('Format koordinat tidak valid. Gunakan "lat, lng", contoh: -6.9175, 107.6191.');
      return;
    }
    setFormError(null);
    setManualInput('');
    setIsPointPickerPanelOpen(false);
    onSetPickedCoords?.(parsed);
    onFocusLocation?.(parsed);
  };

  const handleSavePickedToWatchlist = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!pickedCoords) return;
    const trimmed = saveLabel.trim();
    if (!trimmed) {
      setFormError('Isi nama singkat lokasi, mis. "Rumah" atau "Kampus".');
      return;
    }
    if (watchlist.length >= MAX_WATCHLIST_ITEMS) {
      setFormError(`Maksimal ${MAX_WATCHLIST_ITEMS} lokasi pantau.`);
      return;
    }
    const newId = createId();
    setWatchlist((current) => [...current, { id: newId, label: trimmed, coordinates: pickedCoords }]);
    setSaveLabel('');
    setFormError(null);
    onClearPickedLocation?.();
    setActiveContextKey(`WATCHLIST:${newId}`);
    const nearest = analyzeUserRisk(pickedCoords, effectiveHazards).nearestHazard;
    if (nearest) {
      onSelectHazard(nearest.id);
    }
  };

  /* ----- Turunan Teks & Tema ----- */
  const userStatusTheme = userAnalysis ? SEVERITY_THEME[userAnalysis.status] : null;
  const activeTheme = activeHazard ? SEVERITY_THEME[activeHazard.severity] : null;
  const ActiveIcon = activeHazard ? CATEGORY_META[activeHazard.category].icon : MapPin;

  const headerTitle = activeHazard
    ? activeHazard.title
    : isLoading
      ? 'Memuat data kebencanaan…'
      : 'Belum ada bencana aktif terpantau';

  const headerScentText = useMemo(() => {
    if (!activeHazard) {
      return 'Data PVMBG & BMKG diperbarui otomatis setiap menit.';
    }
    if (activeDistanceKm === null) {
      return `${CATEGORY_META[activeHazard.category].label} · Radius bahaya ${formatKm(activeHazard.radiusKm)}`;
    }
    const subjectLabel = isCustomContextActive ? activeAuditTarget.label : 'Anda';
    if (activeDistanceKm <= activeHazard.radiusKm) {
      return `⚠ ${subjectLabel} ${formatKm(activeHazard.radiusKm - activeDistanceKm)} di dalam zona bahaya · Jarak ${formatKm(activeDistanceKm)}`;
    }
    return `Jarak ${formatKm(activeDistanceKm)} dari ${subjectLabel} · ${formatKm(activeDistanceKm - activeHazard.radiusKm)} di luar batas bahaya`;
  }, [activeHazard, activeDistanceKm, isCustomContextActive, activeAuditTarget.label]);

  const simulationImpactSummary = useMemo(() => {
    if (!activeHazard) return 'Tidak ada objek bencana aktif untuk disimulasikan.';
    const radiusTransition = `Radius ${activeHazard.title}: ${baseRadiusKm} km → ${formatKm(activeHazard.radiusKm)}`;
    if (userAnalysis?.isInsideDangerZone) {
      return `⚠ Dampak simulasi: Lokasi Anda MASUK zona bahaya (${radiusTransition})`;
    }
    if (activeDistanceKm !== null) {
      const remaining = Math.max(0, activeDistanceKm - activeHazard.radiusKm);
      return `✓ Lokasi Anda aman (${formatKm(remaining)} dari batas) · ${radiusTransition}`;
    }
    return radiusTransition;
  }, [activeHazard, baseRadiusKm, userAnalysis, activeDistanceKm]);

  const mitigationSteps = activeHazard
    ? [activeHazard.advice, ...(article ? article.actionSteps.slice(0, 3) : [])]
    : [];

  const technicalRows: Array<[string, string]> = activeHazard
    ? [
        ['ID Kejadian', activeHazard.id],
        ['Sumber Resmi', activeHazard.source],
        ['Kategori', CATEGORY_META[activeHazard.category].label],
        ['Tingkat Aktivitas', activeHazard.severity],
        [
          'Radius Bahaya',
          appliedMultiplier !== 1
            ? `${baseRadiusKm} km × ${appliedMultiplier.toFixed(1)} = ${formatKm(activeHazard.radiusKm)}`
            : formatKm(activeHazard.radiusKm),
        ],
        ['Koordinat Bencana [lng, lat]', formatLngLat(activeHazard.coordinates)],
        ['Koordinat Konteks Aktif', activeAuditTarget.coords ? formatLngLat(activeAuditTarget.coords) : 'Belum aktif'],
        ['Jarak ke Pusat', activeDistanceKm !== null ? formatKm(activeDistanceKm) : '—'],
        ['Waktu Pembaruan', formatUpdatedAt(activeHazard.updatedAt)],
        ...(activeHazard.krbZones && activeHazard.krbZones.length > 0
          ? [
              [
                'Zona KRB Terpetakan',
                activeHazard.krbZones.map((zone) => zone.level.replace('_', ' ')).join(', '),
              ] as [string, string],
            ]
          : []),
        ...Object.entries(activeHazard.technicalDetail).map(
          ([key, value]): [string, string] => [key, String(value)],
        ),
      ]
    : [];

  const walkingMinutes = safeZone
    ? Math.max(1, Math.round((safeZone.escapeDistanceKm / WALKING_SPEED_KMH) * 60))
    : null;

  return (
    <>
      {/* ==================================================================== */}
      {/* 1. SIMULATION CONTROL DOCK (Full-Map Direct Manipulation)            */}
      {/* Di HP menggantikan FloatingCard agar peta terbuka >75%.              */}
      {/* ==================================================================== */}
      {isSimulationActive ? (
        <section
          ref={simDockRef}
          aria-label="Kontrol simulasi radius bahaya"
          style={{ ['--sim-bottom' as string]: 'max(1.5rem, calc(env(safe-area-inset-bottom, 0px) + 1rem))' }}
          className="fixed inset-x-2 z-[460] rounded-2xl border border-violet-300/90 bg-white/95 p-3.5 shadow-2xl backdrop-blur-xl md:inset-x-auto md:bottom-4 md:left-[432px] md:right-20 md:max-w-lg bottom-[var(--sim-bottom)] pb-5 md:bottom-4 md:pb-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-normal text-white sm:px-2.5 sm:tracking-wider">
                <FlaskConical className="h-3 w-3" aria-hidden="true" />
                Simulasi Aktif
              </span>
              <span className="whitespace-nowrap text-[10px] font-medium text-slate-500 sm:text-[11px]">Bukan status resmi</span>
            </div>
            <div className="flex items-center gap-2">
              <output
                htmlFor={sliderId}
                className="text-base font-extrabold tabular-nums text-violet-700"
              >
                {radiusMultiplier.toFixed(1)}×
              </output>
              <button
                type="button"
                onClick={() => onRadiusMultiplierChange(1)}
                disabled={radiusMultiplier === 1}
                className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Reset
              </button>
            </div>
          </div>

          {/* Vonis Dampak Real-Time (Anti Blind-Throttle) */}
          <p
            className={`mt-2 rounded-xl px-2.5 py-1.5 text-xs font-semibold leading-snug ${
              userAnalysis?.isInsideDangerZone
                ? 'bg-red-50 text-red-800 ring-1 ring-inset ring-red-200'
                : 'bg-violet-50/80 text-violet-950'
            }`}
          >
            {simulationImpactSummary}
          </p>

          {/* Preset Skala Cepat (Target sentuh besar untuk ibu jari) */}
          <div className="mt-2.5 grid grid-cols-4 gap-1.5" role="group" aria-label="Preset pengali radius">
            {SIMULATION_PRESETS.map((preset) => {
              const isCurrent = Math.abs(radiusMultiplier - preset) < 0.05;
              return (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={isCurrent}
                  onClick={() => onRadiusMultiplierChange(preset)}
                  className={`flex h-9 items-center justify-center rounded-xl border text-xs font-bold tabular-nums transition active:scale-95 ${
                    isCurrent
                      ? 'border-violet-600 bg-violet-600 text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-violet-50'
                  }`}
                >
                  {preset.toFixed(1)}×
                </button>
              );
            })}
          </div>

          {/* Slider Presisi */}
          <div className="mt-2 flex items-center gap-2.5">
            <span className="text-[11px] font-semibold text-slate-500">1×</span>
            <input
              id={sliderId}
              type="range"
              min={1}
              max={3}
              step={0.1}
              value={radiusMultiplier}
              onChange={(event) =>
                onRadiusMultiplierChange(Math.round(Number(event.target.value) * 10) / 10)
              }
              aria-label="Pengali radius bahaya"
              aria-valuetext={`${radiusMultiplier.toFixed(1)} kali radius asli`}
              className="h-2 w-full cursor-pointer accent-violet-600"
            />
            <span className="text-[11px] font-semibold text-slate-500">3×</span>
          </div>
        </section>
      ) : null}

      {/* ==================================================================== */}
      {/* 1B. MOBILE PICK & SAVE WATCHLIST DOCK (Khusus Layar HP)              */}
      {/* ==================================================================== */}
      {isMobilePickDockActive ? (
        <section
          ref={pickDockRef}
          aria-label="Panel simpan titik pantau lokasi"
          style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom), calc(var(--sigap-keyboard-offset, 0px) + 0.75rem))" }} className="fixed inset-x-2 z-[460] rounded-2xl border border-sky-300/90 bg-white/95 px-3.5 pt-3.5 pb-4 shadow-2xl backdrop-blur-xl transition-[bottom] duration-150 md:hidden"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-600 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                <MapPin className="h-3 w-3" aria-hidden="true" />
                Titik Pantau
              </span>
              <span className="text-[11px] font-semibold text-slate-500">
                {watchlist.length}/{MAX_WATCHLIST_ITEMS} tersimpan
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSaveLabel('');
                setFormError(null);
                onClearPickedLocation?.();
              }}
              aria-label="Tutup panel titik pantau"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {!pickedCoords ? (
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <p className="text-xs leading-snug text-slate-600">
                Ketuk titik mana saja di peta untuk menandai lokasi.
              </p>
              <button
                type="button"
                onClick={() => onSetPickedCoords?.(mapCenter)}
                className="h-9 shrink-0 rounded-xl border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-800 hover:bg-sky-100"
              >
                Tengah Peta
              </button>
            </div>
          ) : (
            <div className="mt-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-2.5 py-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900">Pin Terpilih</p>
                  <p className="truncate text-[11px] text-slate-500">
                    {pickedRisk?.nearestHazard
                      ? `${pickedRisk.isInsideDangerZone ? 'Di dalam zona' : 'Terdekat'}: ${pickedRisk.nearestHazard.title} (${formatKm(pickedRisk.distanceKm ?? 0)})`
                      : 'Tidak ada bencana aktif di dekat titik ini'}
                  </p>
                </div>
                {pickedRisk ? <SeverityBadge severity={pickedRisk.status} /> : null}
              </div>

              {watchlist.length < MAX_WATCHLIST_ITEMS ? (
                <form onSubmit={handleSavePickedToWatchlist} className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={saveLabel}
                      maxLength={24}
                      onChange={(event) => {
                        setSaveLabel(event.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="Ketik nama lokasi (mis. Rumah / Kampus)"
                      aria-label="Nama lokasi untuk disimpan ke pantauan"
                      className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 placeholder:text-xs placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/25 md:h-10 md:text-xs"
                    />
                    <button
                      type="submit"
                      className="h-11 shrink-0 whitespace-nowrap rounded-xl bg-sky-600 px-4 text-xs font-bold text-white shadow-sm hover:bg-sky-700 active:scale-95 md:h-10 md:px-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                    >
                      Simpan
                    </button>
                  </div>
                  {formError ? (
                    <p role="alert" className="text-[11px] font-medium text-rose-600">
                      {formError}
                    </p>
                  ) : null}
                </form>
              ) : (
                <p className="text-[11px] font-medium text-amber-800">
                  Batas maksimal {MAX_WATCHLIST_ITEMS} lokasi pantau tercapai.
                </p>
              )}
            </div>
          )}
        </section>
      ) : null}

      {/* ==================================================================== */}
      {/* 2. FLOATING CARD UTAMA                                               */}
      {/* Di mobile disembunyikan saat Simulasi atau Pilih Titik aktif.        */}
      {/* ==================================================================== */}
      <aside
        ref={cardRef}
        aria-label="Ringkasan kebencanaan dan keamanan lokasi"
        className={`${
          (isSimulationActive || isMobilePickDockActive || isRoutePicking) ? 'hidden md:flex' : 'flex'
        } fixed inset-x-2 bottom-2 z-[450] max-h-[74dvh] flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white/95 shadow-2xl backdrop-blur-xl [@media(display-mode:standalone)]:bottom-[max(0.75rem,calc(env(safe-area-inset-bottom,0px)-0.65rem))] md:inset-x-auto md:bottom-4 md:left-4 md:top-24 md:max-h-none md:w-[404px]`}
      >
        {/* ---------- Header: Status Context Strip + Subjek Bencana Utama ---------- */}
        <header
            className={`shrink-0 px-4 pt-2 md:hidden ${
              isExpanded ? 'pb-1' : 'border-b border-slate-100 pb-3'
            }`}
          >
            <button
            type="button"
            onClick={() => setIsExpanded((value) => !value)}
            aria-expanded={isExpanded}
            aria-controls={bodyId}
            className="mx-auto flex min-h-[38px] w-full flex-col items-center justify-center gap-0.5 rounded-lg py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 md:hidden"
          >
            <span className="h-1.5 w-10 rounded-full bg-slate-300" aria-hidden="true" />
            <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
              {isExpanded ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isExpanded ? 'Ciutkan detail' : 'Lihat detail & cek lokasi'}
            </span>
          </button>

            {/* Ringkasan Header saat kartu HP tertutup (!isExpanded) */}
            {!isExpanded ? (
              <div className="md:hidden">
                {/* Context Strip: Status Pengguna + Indikator Mode + Reset Pilihan Bencana */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                title={
                  offlineTimeLabel
                    ? `Mode offline — menampilkan data terakhir pukul ${offlineTimeLabel}`
                    : undefined
                }
                className={`inline-flex md:hidden items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  isLive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${isLive ? 'bg-emerald-500' : 'bg-slate-400'}`}
                  aria-hidden="true"
                />
                {isLive ? 'LIVE' : offlineTimeLabel ? `LURING · ${offlineTimeLabel}` : 'LURING'}
              </span>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset ${
                  userStatusTheme ? userStatusTheme.badge : NEUTRAL_BADGE
                }`}
              >
                {userStatusTheme ? (
                  <span className={`h-1.5 w-1.5 rounded-full ${userStatusTheme.dot}`} aria-hidden="true" />
                ) : null}
                Lokasi Anda: {userStatusTheme ? userStatusTheme.label : 'Belum aktif'}
              </span>
            </div>

            {isSelectionExplicit ? (
              <button
                type="button"
                onClick={() => onSelectHazard(null)}
                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                Terdekat
              </button>
            ) : null}
          </div>

          {/* Subjek Utama Kartu: Bencana Terpilih atau Bencana Terdekat */}
          <div className="mt-2.5 flex items-start gap-2.5">
            {activeHazard && activeTheme ? (
              <span
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${activeTheme.panel}`}
              >
                <ActiveIcon className={`h-5 w-5 ${activeTheme.text}`} aria-hidden="true" />
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-[11px] font-semibold uppercase leading-none tracking-wide text-slate-500">
                  {activeHazard
                    ? `${isSelectionExplicit ? 'Terpilih' : 'Terdekat'} · ${CATEGORY_META[activeHazard.category].label}`
                    : 'Pemantauan Nasional'}
                </p>
                {activeHazard ? <SeverityBadge severity={activeHazard.severity} /> : null}
              </div>

              <h2
                className={`mt-1.5 w-full text-base font-extrabold text-slate-900 md:mt-2 md:text-lg ${
                  isExpanded
                    ? 'whitespace-normal break-words leading-snug'
                    : 'truncate leading-tight md:whitespace-normal md:break-words md:leading-snug'
                }`}
              >
                {headerTitle}
              </h2>

              {/* Information Scent 1 Baris (Sejajar dalam container judul utama) */}
              <p
                className={`mt-1.5 text-xs font-medium leading-snug ${
                  activeHazard && activeDistanceKm !== null && activeDistanceKm <= activeHazard.radiusKm
                    ? 'text-red-700'
                    : 'text-slate-600'
                }`}
              >
                {headerScentText}
              </p>

              {formatHazardRecordedTimestamp(activeHazard) ? (
                <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium tabular-nums text-slate-500">
                  <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span>{formatHazardRecordedTimestamp(activeHazard)}</span>
                </p>
              ) : null}
            </div>
          </div>
              </div>
            ) : null}
          </header>

        {/* ---------- Body (scrollable) ---------- */}
        <div className="relative min-h-0 flex-1 flex flex-col">
            {/* Sticky Mini-Header Overlay: transparan frosted glass, 0px gap, & smooth fade-in/out */}
            <button
              type="button"
              onClick={() => cardBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
              aria-hidden={!effectiveHeaderScrolled}
              tabIndex={effectiveHeaderScrolled ? 0 : -1}
              className={`absolute inset-x-0 -top-px z-20 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/85 px-4 py-2.5 text-left shadow-[0_6px_16px_-8px_rgba(15,23,42,0.12)] backdrop-blur-md transition-opacity duration-300 ease-out motion-reduce:transition-none ${
                isExpanded ? 'flex' : 'hidden md:flex'
              } ${
                effectiveHeaderScrolled
                  ? 'pointer-events-auto opacity-100'
                  : 'pointer-events-none opacity-0'
              }`}
            >
              <span
                className={`flex min-w-0 flex-1 items-center justify-between gap-2 transition-transform duration-300 ease-out motion-reduce:transition-none ${
                  effectiveHeaderScrolled ? 'translate-y-0' : 'translate-y-1.5'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {activeHazard && activeTheme ? (
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${activeTheme.panel}`}
                    >
                      <ActiveIcon className={`h-3.5 w-3.5 ${activeTheme.text}`} aria-hidden="true" />
                    </span>
                  ) : null}
                  <span className="min-w-0 truncate text-xs font-bold text-slate-900">
                    {headerTitle}
                  </span>
                </span>
                {activeHazard ? <SeverityBadge severity={activeHazard.severity} /> : null}
              </span>
            </button>

          <div
            onScroll={handleBodyScroll}
          ref={cardBodyRef}
          id={bodyId}
          className={`${isExpanded ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col gap-4 overflow-y-auto [overflow-anchor:none] overscroll-contain p-4 md:flex`}
        >
            {/* Hero Header Lengkap (Ikut ter-scroll agar ruang baca maksimal) */}
            <div ref={heroHeaderRef} className="border-b border-slate-100 pb-3.5">
              {/* Context Strip: Status Pengguna + Indikator Mode + Reset Pilihan Bencana */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                title={
                  offlineTimeLabel
                    ? `Mode offline — menampilkan data terakhir pukul ${offlineTimeLabel}`
                    : undefined
                }
                className={`inline-flex md:hidden items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  isLive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${isLive ? 'bg-emerald-500' : 'bg-slate-400'}`}
                  aria-hidden="true"
                />
                {isLive ? 'LIVE' : offlineTimeLabel ? `LURING · ${offlineTimeLabel}` : 'LURING'}
              </span>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset ${
                  userStatusTheme ? userStatusTheme.badge : NEUTRAL_BADGE
                }`}
              >
                {userStatusTheme ? (
                  <span className={`h-1.5 w-1.5 rounded-full ${userStatusTheme.dot}`} aria-hidden="true" />
                ) : null}
                Lokasi Anda: {userStatusTheme ? userStatusTheme.label : 'Belum aktif'}
              </span>
            </div>

            {isSelectionExplicit ? (
              <button
                type="button"
                onClick={() => onSelectHazard(null)}
                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                Terdekat
              </button>
            ) : null}
          </div>

          {/* Subjek Utama Kartu: Bencana Terpilih atau Bencana Terdekat */}
          <div className="mt-2.5 flex items-start gap-2.5">
            {activeHazard && activeTheme ? (
              <span
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${activeTheme.panel}`}
              >
                <ActiveIcon className={`h-5 w-5 ${activeTheme.text}`} aria-hidden="true" />
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-[11px] font-semibold uppercase leading-none tracking-wide text-slate-500">
                  {activeHazard
                    ? `${isSelectionExplicit ? 'Bencana Terpilih' : 'Bencana Terdekat'} · ${CATEGORY_META[activeHazard.category].label}`
                    : 'Pemantauan Nasional'}
                </p>
                {activeHazard ? <SeverityBadge severity={activeHazard.severity} /> : null}
              </div>

              <h2
                className={`mt-2 w-full text-lg font-extrabold text-slate-900 ${
                  isExpanded
                    ? 'whitespace-normal break-words leading-snug'
                    : 'truncate leading-tight md:whitespace-normal md:break-words md:leading-snug'
                }`}
              >
                {headerTitle}
              </h2>

              {/* Information Scent 1 Baris (Sejajar dalam container judul utama) */}
              <p
                className={`mt-1.5 text-xs font-medium leading-snug ${
                  activeHazard && activeDistanceKm !== null && activeDistanceKm <= activeHazard.radiusKm
                    ? 'text-red-700'
                    : 'text-slate-600'
                }`}
              >
                {headerScentText}
              </p>

              {formatHazardRecordedTimestamp(activeHazard) ? (
                <div className="mt-1.5 md:mt-2">
                  <span className="inline-flex max-w-full items-center gap-1 rounded-lg border border-sky-200/90 bg-sky-50/90 px-2 py-0.5 text-[10.5px] font-semibold leading-tight whitespace-nowrap tabular-nums text-sky-950 shadow-2xs md:gap-1.5 md:px-2.5 md:py-1 md:text-xs">
                    <Calendar className="h-3 w-3 shrink-0 text-sky-600 md:h-3.5 md:w-3.5" aria-hidden="true" />
                    <span className="truncate">{formatHazardRecordedTimestamp(activeHazard)}</span>
                  </span>
                </div>
              ) : null}
            </div>
          </div>
            </div>
          {/* Banner Mode Teknis (Penegasan Perbedaan Mode) */}
          {viewMode === 'TEKNIS' ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-200/90 bg-gradient-to-r from-sky-50/90 via-white to-slate-50/90 px-3 py-2 text-xs text-slate-800">
                <span className="flex items-center gap-2 font-semibold text-slate-800">
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-sky-600" aria-hidden="true" />
                  <span>Mode Teknis · Telemetri & Parameter PVMBG</span>
                </span>
                <span
                  title="World Geodetic System 1984 (EPSG:4326) — sistem referensi koordinat standar GPS & GIS"
                  className="shrink-0 rounded-md border border-sky-200 bg-sky-100/80 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide text-sky-800"
                >
                  WGS84
                </span>
              </div>
          ) : null}

          {/* ================================================================ */}
          {/* BLOK 1: DETAIL BENCANA AKTIF & AKSI EVAKUASI                     */}
          {/* ================================================================ */}
          {activeHazard && activeTheme ? (
            <section
              aria-label={isSelectionExplicit ? 'Detail bencana terpilih' : 'Detail bencana terdekat'}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"
            >
              <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-2.5">
                <div>
                  <dt className="truncate text-[11px] font-medium text-slate-500">
                    {isCustomContextActive ? `Jarak (${activeAuditTarget.label})` : 'Jarak dari Anda'}
                  </dt>
                  <dd className="text-xl font-extrabold tabular-nums text-slate-900">
                    {activeDistanceKm !== null ? formatKm(activeDistanceKm) : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-slate-500">Radius Bahaya</dt>
                  <dd className="text-xl font-extrabold tabular-nums text-slate-900">
                    {formatKm(activeHazard.radiusKm)}
                  </dd>
                </div>
              </dl>

              <p className="text-xs leading-relaxed text-slate-700">{activeHazard.summary}</p>

              {/* CTA Utama: Zona Aman & Evakuasi */}
              <button
                type="button"
                aria-pressed={isSafeZoneVisible}
                disabled={!safeZone}
                onClick={() => {
                  const next = !isSafeZoneVisible;
                  if (
                    next &&
                    typeof window !== 'undefined' &&
                    !window.matchMedia('(min-width: 768px)').matches
                  ) {
                    setIsExpanded(false);
                  }
                  onSafeZoneVisibleChange(next);
                }}
                className={`flex h-11 w-full items-center justify-center gap-2 rounded-xl px-3 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/30 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 ${
                  isSafeZoneVisible
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                <Route className="h-4 w-4 shrink-0" aria-hidden="true" />
                {isSafeZoneVisible
                  ? 'Sembunyikan Batas Zona Bahaya'
                  : 'Tampilkan Batas Zona Bahaya & Arah Menjauh'}
              </button>

              {onOpenRoutePanel ? (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      typeof window !== 'undefined' &&
                      !window.matchMedia('(min-width: 768px)').matches
                    ) {
                      setIsExpanded(false);
                    }
                    onOpenRoutePanel();
                  }}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-sky-200 bg-sky-50/80 px-3 text-xs font-bold text-sky-900 transition-colors hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  <ArrowRight className="h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />
                  Cek Bahaya Rute Perjalanan
                </button>
              ) : null}

              {activeHazard.category === 'GUNUNG_API' && activeHazard.ashPlume ? (() => {
                const ashAnalysis = buildAshPlumeAnalysis(activeHazard, userCoords);
                const plume = activeHazard.ashPlume;
                if (!ashAnalysis || !plume) return null;
                const rawCode = plume.colorCode?.trim();
                const upperCode = rawCode?.toUpperCase() ?? '';
                const codeBadgeClass =
                  upperCode === 'RED'
                    ? 'bg-red-100 text-red-900 ring-red-300'
                    : upperCode === 'ORANGE'
                      ? 'bg-orange-100 text-orange-900 ring-orange-300'
                      : upperCode === 'YELLOW'
                        ? 'bg-amber-100 text-amber-900 ring-amber-300'
                        : upperCode === 'GREEN'
                          ? 'bg-emerald-100 text-emerald-900 ring-emerald-300'
                          : 'bg-amber-900/10 text-amber-950 ring-amber-900/20';
                const codeDotClass =
                  upperCode === 'RED'
                    ? 'bg-red-600'
                    : upperCode === 'ORANGE'
                      ? 'bg-orange-500'
                      : upperCode === 'YELLOW'
                        ? 'bg-amber-500'
                        : upperCode === 'GREEN'
                          ? 'bg-emerald-600'
                          : 'bg-amber-700';
                return (
                  <div
                    className={`rounded-xl border p-3 text-xs ${
                      ashAnalysis.isUserInAshSector
                        ? 'border-amber-400 bg-amber-50/95 text-amber-950'
                        : 'border-stone-200 bg-stone-50/90 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-bold text-amber-900">
                        <Wind className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                        <span className="truncate">
                          Sebaran Abu VONA <span className="hidden sm:inline">(PVMBG)</span>
                        </span>
                      </span>
                      {rawCode ? (
                        <span
                          className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ring-1 ring-inset ${codeBadgeClass}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${codeDotClass}`} aria-hidden="true" />
                          {rawCode}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 leading-relaxed">
                      Arah sebaran abu: <span className="font-bold">{plume.directionLabelId}</span>
                      {plume.ashHeightAsl
                        ? ` · Tinggi kolom abu: ${plume.ashHeightAsl.toLocaleString('id-ID')} mdpl`
                        : ''}
                      .
                    </p>
                    {ashAnalysis.isUserInAshSector ? (
                      <p className="mt-1.5 rounded-lg bg-amber-100/90 px-2.5 py-1.5 font-semibold text-amber-950">
                        Lokasi Anda berada di sektor arah angin abu VONA. Gunakan masker pelindung dan tutup penampungan air.
                      </p>
                    ) : null}
                    <p className="mt-1 text-[11px] text-slate-600">
                      Panjang sektor pada peta sekadar ilustrasi arah angin, bukan batas jarak sebaran abu resmi.
                    </p>
                  </div>
                );
              })() : null}

              {safeZone ? (
                <div className="rounded-xl bg-slate-50 p-2.5 text-xs text-slate-700">
                  {safeZone.isUserInsideDangerZone ? (
                    <div className="space-y-1">
                      <p className="font-semibold text-red-700">
                        {isCustomContextActive ? `Titik "${activeAuditTarget.label}"` : 'Anda'} berada di
                        dalam radius bahaya. Arah keluar terdekat menuju{' '}
                        <span className="underline">{bearingToCompass(safeZone.escapeBearingDeg)}</span>{' '}
                        sejauh ±{formatKm(safeZone.escapeDistanceKm)}
                        {walkingMinutes !== null ? ` (~${walkingMinutes} menit jalan kaki)` : ''} untuk
                        keluar dari batas bahaya
                        {safeZone.isDeflectedFromAshPlume
                          ? ' (arah disesuaikan menghindari koridor abu VONA)'
                          : ''}
                        .
                      </p>
                      <p className="text-[11px] text-red-800">
                        Ikuti jalur evakuasi &amp; titik kumpul resmi BPBD setempat; hindari lembah dan
                        alur sungai.
                      </p>
                    </div>
                  ) : (
                    <p className="leading-relaxed text-emerald-800">
                      {isCustomContextActive ? `Titik "${activeAuditTarget.label}"` : 'Posisi Anda'}{' '}
                      berada{' '}
                      <span className="font-semibold">
                        {formatKm(
                          Math.max(0, (activeDistanceKm ?? safeZone.userDistanceKm) - activeHazard.radiusKm),
                        )}{' '}
                        di luar batas bahaya
                      </span>
                      . Cincin hijau pada peta menandai batas luar zona bahaya 360°.
                    </p>
                  )}
                </div>
              ) : null}

              {/* Zero-Signal Survival Mode: Panduan Suara Offline & Peluit SAR 3 kHz */}
              <div
                className={`rounded-xl border p-2.5 ${
                  !isLive
                    ? 'border-amber-300 bg-amber-50/80'
                    : 'border-slate-200/90 bg-slate-50/80'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold tracking-tight text-slate-700">
                    {!isLive ? 'Mode Darurat Luring' : 'Aksesibilitas & Darurat'}
                  </span>
                  <span className="shrink-0 rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                    Luring
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  <button
                    type="button"
                    aria-pressed={isSpeakingGuidance}
                    onClick={() => {
                      if (isSpeakingGuidance) {
                        stopVoiceGuidance();
                        setSpeakingScopeKey(null);
                        return;
                      }
                      const ashInfo =
                        activeHazard.category === 'GUNUNG_API' && activeHazard.ashPlume
                          ? `Arah angin abu vulkanik menurut VONA P V M B G mengarah ke ${activeHazard.ashPlume.directionLabelId}. `
                          : '';
                      const navInfo = safeZone
                        ? safeZone.isUserInsideDangerZone
                          ? `Anda berada di dalam radius bahaya. Segera menjauh ke arah ${bearingToCompass(safeZone.escapeBearingDeg)} sejauh ${safeZone.escapeDistanceKm} kilometer untuk keluar dari batas bahaya${safeZone.isDeflectedFromAshPlume ? ', menghindari arah angin abu vulkanik' : ''}. Ikuti jalur evakuasi dan titik kumpul resmi B P B D setempat. `
                          : `Posisi Anda berada di luar radius bahaya pada jarak ${activeDistanceKm ?? safeZone.userDistanceKm} kilometer dari pusat bencana. `
                        : '';
                      const script = `Informasi kebencanaan: ${activeHazard.title}, status ${activeHazard.severity}. ${navInfo}${ashInfo}${mitigationSteps[0] ?? activeHazard.advice}`;
                      setSpeakingScopeKey(speechScopeKey);
                      void speakVoiceGuidance(script, {
                        onEnd: () => setSpeakingScopeKey(null),
                        onError: () => setSpeakingScopeKey(null),
                        onNoIndonesianVoice: () => {
                          setShareToast(
                            'Suara Bahasa Indonesia belum terpasang di perangkat ini; memakai suara bawaan sistem.',
                          );
                          window.setTimeout(() => setShareToast(null), 4000);
                        },
                      }).then((started) => {
                        if (!started) setSpeakingScopeKey(null);
                      });
                    }}
                    className={`flex h-10 w-full items-center justify-center gap-2 rounded-lg border px-3 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                      isSpeakingGuidance
                        ? 'border-sky-600 bg-sky-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {isSpeakingGuidance ? (
                      <>
                        <Square className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Hentikan Suara</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5 shrink-0 text-sky-600" aria-hidden="true" />
                        <span>Bacakan Panduan</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    aria-pressed={isWhistleActive}
                    onClick={() => {
                      if (isWhistleActive) {
                        stopRescueWhistle();
                        setIsWhistleActive(false);
                        return;
                      }
                      const started = startRescueWhistle();
                      setIsWhistleActive(started);
                    }}
                    className={`flex h-10 w-full items-center justify-center gap-2 rounded-lg border px-3 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 ${
                      isWhistleActive
                        ? 'border-red-600 bg-red-600 text-white animate-pulse'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-red-50 hover:text-red-700'
                    }`}
                  >
                    <Siren className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{isWhistleActive ? 'Matikan Peluit SAR' : 'Peluit SAR 3 kHz'}</span>
                  </button>
                </div>
                {userCoords ? (
                  <p className="mt-2 font-mono text-[10px] text-slate-500">
                    Koordinat SOS (WGS84): {userCoords[1].toFixed(5)}°, {userCoords[0].toFixed(5)}°
                  </p>
                ) : null}
              </div>

              {/* Bagikan WhatsApp & Salin */}
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const effectiveRisk = isCustomContextActive ? activeAuditRisk : userAnalysis;
                    const krbMatchForActive =
                      effectiveRisk?.krbMatch?.hazardId === activeHazard.id
                        ? effectiveRisk.krbMatch
                        : null;
                    const message = buildEmergencyShareMessage({
                      hazard: activeHazard,
                      userCoords: activeReferenceCoords,
                      locationLabel: isCustomContextActive ? activeAuditTarget.label : null,
                      userStatus: effectiveRisk?.status ?? null,
                      distanceKm: activeDistanceKm,
                      safeZone,
                      walkingMinutes,
                      krbMatch: krbMatchForActive,
                    });
                    window.dispatchEvent(
                      new CustomEvent('sigap:prepare-snapshot', {
                        detail: {
                          coordinates: activeHazard.coordinates,
                          radiusKm: activeHazard.radiusKm,
                        },
                      }),
                    );
                    window.setTimeout(() => {
                      openWhatsAppShare(message);
                      window.dispatchEvent(new CustomEvent('sigap:restore-snapshot'));
                    }, 450);
                    setShareToast('Menggeser peta ke bencana & membuka WhatsApp...');
                    window.setTimeout(() => setShareToast(null), 4000);
                  }}
                  className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-600/25 transition-colors hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <Share2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Bagikan ke WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const effectiveRisk = isCustomContextActive ? activeAuditRisk : userAnalysis;
                    const message = buildEmergencyShareMessage({
                      hazard: activeHazard,
                      userCoords: activeReferenceCoords,
                      locationLabel: isCustomContextActive ? activeAuditTarget.label : null,
                      userStatus: effectiveRisk?.status ?? null,
                      distanceKm: activeDistanceKm,
                      safeZone,
                      walkingMinutes,
                      krbMatch:
                        effectiveRisk?.krbMatch?.hazardId === activeHazard.id
                          ? effectiveRisk.krbMatch
                          : null,
                    });
                    void navigator.clipboard?.writeText(message).then(() => {
                      setHasCopiedShare(true);
                      window.setTimeout(() => setHasCopiedShare(false), 2000);
                    });
                  }}
                  aria-label="Salin laporan status darurat"
                  className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  {hasCopiedShare ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Salin
                    </>
                  )}
                </button>
              </div>
              {shareToast ? (
                <p className="rounded-lg bg-emerald-50/90 px-2.5 py-1.5 text-[11px] leading-snug text-emerald-900">
                  {shareToast}
                </p>
              ) : null}

              {/* Perbedaan Tegas Mode Warga vs Mode Teknis */}
              {viewMode === 'WARGA' ? (
                <>
                  <div className="border-t border-slate-100 pt-3">
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                      Langkah yang Perlu Dilakukan
                    </h3>
                    <ol className="space-y-2">
                      {mitigationSteps.map((step, index) => (
                        <li
                          key={`${index}-${step.slice(0, 16)}`}
                          className="flex gap-2.5 text-xs text-slate-700"
                        >
                          <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-sky-100 text-[10px] font-bold text-sky-700">
                            {index + 1}
                          </span>
                          <span className="leading-relaxed">{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                  {activeHazard.category === 'GUNUNG_API' ? (
                    <VolcanoBulletinSection
                      detail={volcanoDetail}
                      isLoading={isLoadingVolcanoDetail}
                    />
                  ) : null}
                </>
              ) : (
                <>
                  {activeHazard.category === 'GUNUNG_API' ? (
                    <VolcanoBulletinSection
                      detail={volcanoDetail}
                      isLoading={isLoadingVolcanoDetail}
                    />
                  ) : null}
                  <div className="border-t border-slate-200 pt-3">
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-700">
                      Telemetri & Parameter Teknis
                    </h3>
                  <TechnicalVisualSection
                    hazard={activeHazard}
                    onOpenVisualSlide={onOpenVisualSlide}
                  />
                  {activeHazard.seismicSeries && activeHazard.seismicSeries.length >= 2 ? (
                    <SeismicMiniChart series={activeHazard.seismicSeries} />
                  ) : null}
                  <div className="overflow-hidden rounded-xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <caption className="sr-only">Parameter teknis {activeHazard.title}</caption>
                      <tbody className="divide-y divide-slate-100">
                        {technicalRows.map(([key, value]) => (
                          <tr key={key} className="odd:bg-slate-50/70">
                            <th
                              scope="row"
                              className="w-2/5 px-2.5 py-1.5 align-top font-medium text-slate-500"
                            >
                              {key}
                            </th>
                            <td className="break-all px-2.5 py-1.5 font-mono text-[11px] text-slate-900">
                              {value}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  </div>
                </>
              )}
            </section>
          ) : (
            <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
              {isLoading
                ? 'Memuat data bencana terbaru…'
                : 'Tidak ada data bencana saat ini. Data diperbarui otomatis setiap menit.'}
            </section>
          )}

          {/* ================================================================ */}
          {/* BLOK 2: AUDIT KERAWANAN GEOLOGI 4 MATRA & LOCATION SWITCHER       */}
          {/* Menggabungkan Lokasi Saya, Cek Titik Peta Instan, dan Watchlist.  */}
          {/* ================================================================ */}
          <section
            aria-label="Audit kerawanan geologi dan titik pantau"
            className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-sky-700 md:h-4 md:w-4" aria-hidden="true" />
                <h3 className="truncate text-[11px] font-bold text-slate-900 md:text-xs">
                  Audit Kerawanan Geologi (4 Matra)
                </h3>
              </div>
              <span className="shrink-0 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600 ring-1 ring-inset ring-slate-200">
                Pantau {watchlist.length}/{MAX_WATCHLIST_ITEMS}
              </span>
            </div>

            {/* Horizontal Location Context Switcher Chips */}
            <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5">
              <button
                type="button"
                aria-pressed={activeAuditTarget.key === 'USER'}
                onClick={() => {
                  setActiveContextKey('USER');
                  if (userCoords) onFocusLocation?.(userCoords);
                }}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-semibold transition ${
                  activeAuditTarget.key === 'USER'
                    ? 'border-sky-600 bg-sky-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <LocateFixed className="h-3 w-3" aria-hidden="true" />
                Lokasi Saya
              </button>

              {pickedCoords ? (
                <button
                  type="button"
                  aria-pressed={activeAuditTarget.key === 'PICKED'}
                  onClick={() => {
                    setActiveContextKey('PICKED');
                    onFocusLocation?.(pickedCoords);
                    if (pickedRisk?.nearestHazard) {
                      onSelectHazard(pickedRisk.nearestHazard.id);
                    }
                  }}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-semibold transition ${
                    activeAuditTarget.key === 'PICKED'
                      ? 'border-sky-600 bg-sky-600 text-white shadow-sm'
                      : 'border-sky-300 bg-sky-50 text-sky-900'
                  }`}
                >
                  <MapPin className="h-3 w-3" aria-hidden="true" />
                  Titik Peta
                </button>
              ) : null}

              {watchlistEvaluations.map((evaluation) => {
                const key: AuditContextKey = `WATCHLIST:${evaluation.item.id}`;
                const isSelected = activeAuditTarget.key === key;
                const dotColor = SEVERITY_THEME[evaluation.status].dot;
                return (
                  <button
                    key={evaluation.item.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setActiveContextKey(key);
                      onFocusLocation?.(evaluation.item.coordinates);
                      if (evaluation.nearestHazard) {
                        onSelectHazard(evaluation.nearestHazard.id);
                      }
                    }}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold transition ${
                      isSelected
                        ? 'border-sky-600 bg-sky-600 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${isSelected ? 'bg-white' : dotColor}`}
                      aria-hidden="true"
                    />
                    <span title={evaluation.item.label} className="max-w-[7.5rem] truncate">{evaluation.item.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setIsPointPickerPanelOpen((prev) => !prev);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-sky-400 bg-sky-50/70 px-2.5 py-1.5 text-xs font-semibold text-sky-800 transition hover:bg-sky-100"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                Cek / Pantau Titik
              </button>
            </div>

            {/* Panel Aksi Cepat: Ketuk di Peta atau Input Koordinat (Tanpa Wajib Simpan) */}
            {isPointPickerPanelOpen && !pickedCoords ? (
              <div className="space-y-2 rounded-xl border border-sky-200 bg-white p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPointPickerPanelOpen(false);
                      setIsExpanded(false);
                      onStartPickLocation?.();
                    }}
                    className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white transition hover:bg-sky-700"
                  >
                    <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                    {isPickingLocation ? 'Ketuk titik di peta…' : 'Pilih Titik di Peta'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPointPickerPanelOpen(false)}
                    aria-label="Tutup panel cek titik"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <form onSubmit={handleApplyManualPoint} className="flex gap-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={manualInput}
                    onChange={(event) => setManualInput(event.target.value)}
                    placeholder="Atau ketik lat, lng (-6.9175, 107.6191)"
                    aria-label="Koordinat manual lat, lng"
                    className="h-9 flex-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="h-9 shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  >
                    Cek
                  </button>
                </form>
                {formError ? <p className="text-[11px] font-medium text-rose-600">{formError}</p> : null}
              </div>
            ) : null}

            {/* Info Konteks Aktif + Koordinat (hanya di Mode Teknis) + Aksi Watchlist */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-2 text-xs ring-1 ring-inset ring-slate-200/80">
              <div className="min-w-0">
                <p className="font-bold text-slate-900">{activeAuditTarget.label}</p>
                {locationAudit && (locationAudit.kabKota || locationAudit.provinsi) ? (
                  <p className="truncate text-[11px] text-slate-500">
                    {[locationAudit.kabKota, locationAudit.provinsi].filter(Boolean).join(', ')}
                  </p>
                ) : null}
                {viewMode === 'TEKNIS' && activeAuditTarget.coords ? (
                  <p className="font-mono text-[10px] text-slate-500">
                    {formatLngLat(activeAuditTarget.coords)}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center gap-1.5">
                {activeAuditRisk ? <SeverityBadge severity={activeAuditRisk.status} /> : null}

                {activeAuditTarget.isTemporary ? (
                  <button
                    type="button"
                    onClick={() => onClearPickedLocation?.()}
                    title="Hapus pin titik peta sementara"
                    className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                  >
                    Tutup Titik
                  </button>
                ) : null}

                {activeAuditTarget.key.startsWith('WATCHLIST:') ? (
                  <>
                    <button
                      type="button"
                      aria-label={`Bagikan status ${activeAuditTarget.label}`}
                      onClick={() => {
                        const found = watchlistEvaluations.find(
                          (item) => `WATCHLIST:${item.item.id}` === activeAuditTarget.key,
                        );
                        if (found) openWhatsAppShare(buildWatchlistShareMessage(found));
                      }}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
                    >
                      <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Hapus ${activeAuditTarget.label} dari pantauan`}
                      onClick={() => {
                        const id = activeAuditTarget.key.slice('WATCHLIST:'.length);
                        setWatchlist((current) => current.filter((entry) => entry.id !== id));
                        setActiveContextKey('USER');
                      }}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {/* Form Simpan Opsional (Hanya muncul saat konteks = Titik Peta sementara) */}
            {activeAuditTarget.isTemporary && watchlist.length < MAX_WATCHLIST_ITEMS ? (
              <form
                onSubmit={handleSavePickedToWatchlist}
                className="flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/70 p-2"
              >
                <Bookmark className="h-3.5 w-3.5 shrink-0 text-sky-700" aria-hidden="true" />
                <input
                  type="text"
                  value={saveLabel}
                  maxLength={24}
                  onChange={(event) => setSaveLabel(event.target.value)}
                  placeholder="Simpan titik ini (mis. Rumah / Kampus)"
                  aria-label="Nama lokasi untuk disimpan ke pantauan"
                  className="h-8 flex-1 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="h-8 shrink-0 rounded-md bg-sky-600 px-2.5 text-xs font-semibold text-white hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  Simpan
                </button>
              </form>
            ) : null}

            {/* Grid 4 Matra Geologi PVMBG */}
            {!activeAuditTarget.coords ? (
              <p className="rounded-lg bg-white p-2.5 text-xs text-slate-500">
                Aktifkan lokasi Anda atau klik <span className="font-semibold">+ Cek / Pantau Titik</span> untuk memeriksa kerawanan geologi titik mana pun.
              </p>
            ) : isAuditingLocation && !locationAudit ? (
              <p className="text-xs text-slate-500">
                Memeriksa zonasi gunung api, gerakan tanah, gempa, dan tsunami…
              </p>
            ) : locationAudit ? (
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-slate-200/80 bg-white p-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Gunung Api
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-800">
                    {locationAudit.volcano ? locationAudit.volcano.name : 'Di luar KRB'}
                  </dd>
                  {locationAudit.volcano ? (
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500">
                      {locationAudit.volcano.remark}
                    </p>
                  ) : null}
                </div>

                <div className="rounded-lg border border-slate-200/80 bg-white p-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Gerakan Tanah
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-800">
                    {locationAudit.groundMovement ? locationAudit.groundMovement.level : 'Rendah / Aman'}
                  </dd>
                  {locationAudit.groundMovement ? (
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500">
                      {locationAudit.groundMovement.description}
                    </p>
                  ) : null}
                </div>

                <div className="rounded-lg border border-slate-200/80 bg-white p-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Gempabumi
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-800">
                    {locationAudit.earthquake ? locationAudit.earthquake.zoneClass : 'Terpantau'}
                  </dd>
                  {locationAudit.earthquake ? (
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500">
                      {locationAudit.earthquake.intensityDescription}
                    </p>
                  ) : null}
                </div>

                <div className="rounded-lg border border-slate-200/80 bg-white p-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Tsunami
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-800">
                    {locationAudit.tsunami ? locationAudit.tsunami.zoneClass : 'Di luar KRB'}
                  </dd>
                  {locationAudit.tsunami ? (
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500">
                      {locationAudit.tsunami.description}
                    </p>
                  ) : null}
                </div>
              </dl>
            ) : null}
          </section>

          {/* ================================================================ */}
          {/* BLOK 3: PANTAUAN NASIONAL & PENCARIAN KEJADIAN                    */}
          {/* ================================================================ */}
          {ranked.length > 0 ? (
            <section
              aria-label="Pantauan status dan pencarian bencana"
              className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-800">
                  Pantauan Nasional ({effectiveHazards.length})
                </p>
                <button
                  type="button"
                  onClick={() => setIsExploreOpen((prev) => !prev)}
                  className="text-xs font-semibold text-sky-700 hover:underline"
                >
                  {isExploreOpen ? 'Ringkas' : 'Filter & Cari'}
                </button>
              </div>

              {/* Strip Chip Terdekat (Selalu mudah diakses dalam 1 ketukan) */}
              {ranked.length > 1 ? (
                <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
                  {ranked.slice(0, MAX_HAZARD_CHIPS).map(({ hazard, distanceKm }) => {
                    const isActive = hazard.id === activeHazard?.id;
                    const Icon = CATEGORY_META[hazard.category].icon;
                    return (
                      <button
                        key={hazard.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() =>
                          onSelectHazard(isActive && isSelectionExplicit ? null : hazard.id)
                        }
                        className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                          isActive
                            ? 'border-sky-600 bg-sky-50 text-sky-900'
                            : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span title={hazard.title} className="max-w-[8.5rem] truncate">{hazard.title}</span>
                        {distanceKm !== null ? (
                          <span className="tabular-nums text-slate-500">
                            {distanceKm.toFixed(0)} km
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Filter Severity & Pencarian (Progressive Disclosure) */}
              {isExploreOpen || searchQuery.trim() !== '' || statusFilter !== null ? (
                <div className="space-y-2.5 border-t border-slate-100 pt-2.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['AWAS', 'SIAGA', 'WASPADA', 'AMAN'] as const).map((level) => {
                      const theme = SEVERITY_THEME[level];
                      const isFiltered = statusFilter === level;
                      return (
                        <button
                          key={level}
                          type="button"
                          aria-pressed={isFiltered}
                          onClick={() =>
                            setStatusFilter((current) => (current === level ? null : level))
                          }
                          className={`flex flex-col items-center rounded-xl border px-2 py-1.5 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                            isFiltered
                              ? `${theme.panel} ring-2 ring-slate-900/15`
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <span className="flex items-center gap-1 text-[10px] font-bold tracking-wide text-slate-600">
                            <span className={`h-1.5 w-1.5 rounded-full ${theme.dot}`} aria-hidden="true" />
                            {level}
                          </span>
                          <span className={`mt-0.5 text-sm font-bold tabular-nums leading-none ${theme.text}`}>
                            {severityCounts[level]}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      placeholder="Cari gunung, gempa, atau wilayah…"
                      aria-label="Cari bencana atau wilayah"
                      className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/80 pl-9 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/25"
                    />
                    {searchQuery ? (
                      <button
                        type="button"
                        aria-label="Hapus pencarian"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  {searchQuery.trim() !== '' || statusFilter !== null ? (
                    filteredRanked.length > 0 ? (
                      <div className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
                        {filteredRanked.map(({ hazard, distanceKm }) => {
                          const isActive = hazard.id === activeHazard?.id;
                          const theme = SEVERITY_THEME[hazard.severity];
                          const Icon = CATEGORY_META[hazard.category].icon;
                          return (
                            <button
                              key={hazard.id}
                              type="button"
                              aria-pressed={isActive}
                              onClick={() => {
                                onSelectHazard(hazard.id);
                                cardBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                                isActive
                                  ? 'border-sky-600 bg-sky-50/90 text-sky-950'
                                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                              }`}
                            >
                              <Icon className={`h-4 w-4 shrink-0 ${theme.text}`} aria-hidden="true" />
                              <div className="min-w-0 flex-1">
                                <p title={hazard.title} className="truncate text-xs font-semibold">{hazard.title}</p>
                                <p className="text-[11px] text-slate-500">
                                  {CATEGORY_META[hazard.category].label}
                                  {distanceKm !== null ? ` · ${distanceKm.toFixed(1)} km` : ''}
                                </p>
                              </div>
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ring-inset ${theme.badge}`}
                              >
                                {hazard.severity}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                        <span>Tidak ada kejadian yang cocok.</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setStatusFilter(null);
                          }}
                          className="font-semibold text-sky-700 hover:underline"
                        >
                          Reset
                        </button>
                      </div>
                    )
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* ================================================================ */}
          {/* BLOK 4: EDUKASI KONTEKSTUAL & ATRIBUSI RESMI PVMBG                */}
          {/* ================================================================ */}
          {article ? (
            <button
              type="button"
              onClick={() => onOpenEducation(article.category)}
              className="group flex w-full items-start gap-3 rounded-xl border border-sky-200 bg-gradient-to-br from-sky-50 to-white p-3 text-left transition-colors hover:border-sky-300 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-500/30"
            >
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
                {(() => {
                  const Icon = CATEGORY_META[article.category].icon;
                  return <Icon className="h-4 w-4" aria-hidden="true" />;
                })()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-semibold text-sky-700">
                  Panduan Mitigasi Kontekstual
                </span>
                <span className="mt-0.5 block text-xs font-bold leading-snug text-slate-900">
                  {article.title}
                </span>
                <span className="mt-0.5 block text-[11px] text-slate-500">{article.readTime}</span>
              </span>
              <ArrowRight
                className="mt-1 h-4 w-4 shrink-0 text-sky-600 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </button>
          ) : null}

          <footer className="rounded-xl border border-slate-200/80 bg-slate-50/90 px-3 py-2.5 text-[11px] leading-relaxed text-slate-600">
            <p className="font-semibold text-slate-800">
              Sumber data: MAGMA Indonesia, PVMBG (Badan Geologi, KESDM)
            </p>
            <p className="mt-0.5 text-slate-500">
              {activeHazard
                ? `Pembaruan data kejadian: ${formatUpdatedAt(activeHazard.updatedAt)}`
                : 'Data disinkronkan secara berkala dari server MAGMA Indonesia, PVMBG.'}
            </p>
            <p className="mt-1 text-[10px] text-slate-500">
              Aplikasi ini dikembangkan untuk kompetisi dan bukan merupakan kanal peringatan resmi PVMBG. Selalu ikuti arahan resmi PVMBG, BMKG, dan BPBD setempat.
            </p>
          </footer>
        </div>
          </div>
      </aside>
    </>
  );
}
