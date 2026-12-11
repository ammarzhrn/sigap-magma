'use client';

import type { KrbMatch } from '@/types/hazard';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  Copy,
  ChevronUp,
  LocateFixed,
  MapPin,
  Plus,
  Route,
  Search,
  Share2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type { GeohazardLocationAudit } from '@/types/magmaPublic';
import type { VolcanoLiveObservation } from '@/types/magmaLive';
import { useHazardVisuals } from '@/hooks/useHazardVisuals';
import { EDUCATION_ARTICLES } from '@/data/education';
import { analyzeUserRisk, evaluateWatchlist, generateSafeZone } from '@/lib/spatialEngine';
import type {
  HazardCategory,
  HazardSeverity,
  KrbLevel,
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

type CoordinateSource = 'MAP' | 'USER' | 'MANUAL';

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
  userStatus: HazardSeverity | null;
  distanceKm: number | null;
  safeZone: SafeZoneAnalysis | null;
  walkingMinutes: number | null;
  krbMatch?: KrbMatch | null;
}): string {
  const { hazard, userCoords, userStatus, distanceKm, safeZone, walkingMinutes, krbMatch } = params;
  const lines: string[] = [
    '*LAPORAN STATUS KEBENCANAAN — SIGAP MAGMA*',
    `• Kejadian: *${hazard.title}* (${CATEGORY_META[hazard.category].label})`,
    `• Tingkat Bahaya: *${hazard.severity}* (Radius ${formatKm(hazard.radiusKm)})`,
  ];

  if (krbMatch) {
    lines.push(`• Kawasan Rawan Bencana: *${krbMatch.label}*`);
  } else if (hazard.krbZones && hazard.krbZones.length > 0) {
    lines.push(`• Pemetaan Geologi: *Kawasan Rawan Bencana (KRB I / II / III PVMBG)*`);
  }
  if (userStatus) {
    lines.push(`• Status Lokasi Saya: *${userStatus}*`);
  }
  if (distanceKm !== null) {
    const zoneNote =
      distanceKm <= hazard.radiusKm
        ? `di DALAM zona bahaya (${formatKm(hazard.radiusKm - distanceKm)} dari batas luar)`
        : `${formatKm(distanceKm - hazard.radiusKm)} di luar batas zona bahaya`;
    lines.push(`• Jarak ke Pusat Bencana: ${formatKm(distanceKm)} (${zoneNote})`);
  }
  const [hazardLng, hazardLat] = hazard.coordinates;
  const [pinLng, pinLat] = safeZone?.safeTargetCoords ?? userCoords ?? hazard.coordinates;
  const reportUrl = buildOgReportUrl({
    hazard: hazard.id,
    title: hazard.title,
    cat: CATEGORY_META[hazard.category].label,
    catCode: hazard.category,
    krb: krbMatch?.level,
    krbLabel: krbMatch?.label,
    sev: hazard.severity,
    rad: hazard.radiusKm.toFixed(1),
    dist: distanceKm !== null ? distanceKm.toFixed(2) : undefined,
    status: userStatus ?? hazard.severity,
    dir: safeZone ? bearingToCompass(safeZone.escapeBearingDeg) : 'Luar Radius',
    bearing: safeZone ? String(Math.round(safeZone.escapeBearingDeg)) : undefined,
    esc: safeZone ? safeZone.escapeDistanceKm.toFixed(2) : undefined,
    walk: walkingMinutes !== null ? String(walkingMinutes) : undefined,
    hlat: hazardLat.toFixed(5),
    hlng: hazardLng.toFixed(5),
    lat: pinLat.toFixed(5),
    lng: pinLng.toFixed(5),
  });

  if (safeZone) {
    if (safeZone.isUserInsideDangerZone && walkingMinutes !== null) {
      lines.push(
        `• Arah & Titik Aman Terdekat: ke arah *${bearingToCompass(safeZone.escapeBearingDeg)}* sejauh ${formatKm(safeZone.escapeDistanceKm)} (~ ${walkingMinutes} menit jalan kaki)`,
        `• Peta Titik Aman: ${buildGoogleMapsPinUrl(safeZone.safeTargetCoords)}`,
      );
    } else {
      lines.push(
        `• Titik Perimeter Aman Bencana: sektor *${bearingToCompass(safeZone.escapeBearingDeg)}* (${formatKm(hazard.radiusKm + 2)} dari pusat bencana)`,
        `• Peta Titik Aman: ${buildGoogleMapsPinUrl(safeZone.safeTargetCoords)}`,
      );
    }
  } else if (userCoords) {
    lines.push(`• Koordinat Lokasi Saya: ${buildGoogleMapsPinUrl(userCoords)}`);
  }

  lines.splice(1, 0, reportUrl);
  lines.push(`• Arahan Mitigasi: ${hazard.advice}`);
  return lines.join('\n');
}

function buildWatchlistShareMessage(evaluation: WatchlistEvaluation): string {
  const { item, status, nearestHazard, distanceKm, isInsideDangerZone, krbMatch } = evaluation;
  const lines: string[] = [
    `*PANTAUAN LOKASI KELUARGA — SIGAP MAGMA*`,
    `• Lokasi: *${item.label}*`,
    `• Status Keamanan: *${status}*`,
  ];

  if (krbMatch) {
    lines.push(`• Zona Geologi PVMBG: *${krbMatch.label}*`);
  }
  if (nearestHazard && distanceKm !== null) {
    lines.push(
      `• Bencana Terdekat: ${nearestHazard.title} (${formatKm(distanceKm)} — ${isInsideDangerZone ? 'di dalam zona bahaya' : 'di luar zona bahaya'})`,
    );
  }
  const [wLng, wLat] = item.coordinates;
  const [hLng, hLat] = nearestHazard?.coordinates ?? item.coordinates;
  const reportUrl = buildOgReportUrl({
    hazard: nearestHazard?.id,
    title: `Pantauan: ${item.label}`,
    cat: nearestHazard ? CATEGORY_META[nearestHazard.category].label : 'Titik Pantau Keluarga',
    catCode: nearestHazard?.category,
    krb: krbMatch?.level,
    krbLabel: krbMatch?.label,
    sev: nearestHazard?.severity ?? status,
    rad: nearestHazard ? nearestHazard.radiusKm.toFixed(1) : '4.0',
    dist: distanceKm !== null ? distanceKm.toFixed(2) : undefined,
    status,
    dir: isInsideDangerZone ? 'Segera Evakuasi' : 'Di Luar Zona Bahaya',
    hlat: hLat.toFixed(5),
    hlng: hLng.toFixed(5),
    lat: wLat.toFixed(5),
    lng: wLng.toFixed(5),
  });

  lines.splice(1, 0, reportUrl);
  lines.push(`• Titik Peta: ${buildGoogleMapsPinUrl(item.coordinates)}`);
  return lines.join('\n');
}

function openWhatsAppShare(message: string): void {
  const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

function buildHeadline(analysis: UserRiskAnalysis | null, hasHazards: boolean): string {
  if (!analysis) {
    return hasHazards
      ? 'Aktifkan lokasi untuk melihat status keamanan Anda'
      : 'Belum ada bencana aktif yang terpantau';
  }
  if (!analysis.nearestHazard) return 'Belum ada bencana aktif yang terpantau';
  if (analysis.status === 'AMAN') return 'Lokasi Anda aman saat ini';

  const leading = analysis.affectingHazards[0] ?? analysis.nearestHazard;
  const categoryLabel = CATEGORY_META[leading.category].label;
  return analysis.isInsideDangerZone
    ? `Anda berada di dalam zona bahaya ${categoryLabel}`
    : `Anda mendekati zona bahaya ${categoryLabel}`;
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
  const [brokenUrls, setBrokenUrls] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    setBrokenUrls(new Set());
  }, [volcanoCode]);

  const validVisuals = (liveData?.visuals ?? []).filter((item) => !brokenUrls.has(item.imageUrl));
  const validHelicorders = (liveData?.helicorders ?? []).filter(
    (item) => !brokenUrls.has(item.imageUrl),
  );

  const markBroken = (url: string) => {
    setBrokenUrls((prev) => {
      const next = new Set(prev);
      next.add(url);
      return next;
    });
    onImageError(url);
  };

  if (isLoading && !liveData) {
    return (
      <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
        Menghubungkan ke Pos Pengamatan Gunung Api ({volcanoCode})…
      </div>
    );
  }

  if (validVisuals.length === 0 && validHelicorders.length === 0) {
    return null;
  }

  return (
    <div className="mb-3 space-y-3">
      {validVisuals.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
          <div className="flex items-center justify-between border-b border-slate-200/80 bg-white px-3 py-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Camera className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
              CCTV / Visual Pos Pengamatan ({volcanoCode})
            </span>
            <span className="text-[10px] font-medium text-slate-500">MAGMA Indonesia, PVMBG</span>
          </div>
          <div className="space-y-2.5 p-2.5">
            {validVisuals.map((item) => (
              <figure key={item.id} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={() => onOpenSlideById?.(`cctv-${item.id}`)}
                  aria-label={`Perbesar CCTV ${item.station}`}
                  className="group relative block aspect-[16/9] w-full cursor-zoom-in overflow-hidden bg-slate-900 text-left"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.imageUrl}
                    alt={`${item.station} — ${volcanoTitle}`}
                    loading="lazy"
                    onError={() => markBroken(item.imageUrl)}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <span className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-slate-950/75 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                    Ketuk perbesar
                  </span>
                </button>
                <figcaption className="px-2.5 py-2 text-[11px] leading-snug text-slate-600">
                  <span className="font-semibold text-slate-800">{item.station}</span> ·{' '}
                  <span>
                    {new Date(item.capturedAt).toLocaleString('id-ID', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                      timeZone: 'Asia/Jakarta',
                    })}{' '}
                    WIB
                  </span>
                  {item.caption ? <p className="mt-0.5 text-slate-500">{item.caption}</p> : null}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      ) : null}

      {validHelicorders.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
          <div className="flex items-center justify-between border-b border-slate-200/80 bg-white px-3 py-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Activity className="h-3.5 w-3.5 text-orange-600" aria-hidden="true" />
              Seismogram Helicorder Live ({volcanoCode})
            </span>
            <span className="text-[10px] font-medium text-slate-500">MAGMA Indonesia, PVMBG</span>
          </div>
          <div className="space-y-2.5 p-2.5">
            {validHelicorders.slice(0, 2).map((item) => (
              <figure key={item.id} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <div className="relative aspect-[16/9] w-full bg-white">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.imageUrl}
                    alt={`Helicorder ${item.station} — ${volcanoTitle}`}
                    loading="lazy"
                    onError={() => markBroken(item.imageUrl)}
                    className="h-full w-full object-contain"
                  />
                </div>
                <figcaption className="border-t border-slate-100 px-2.5 py-1.5 text-[11px] text-slate-600">
                  <span className="font-semibold text-slate-800">{item.station}</span> ·{' '}
                  <span>
                    {new Date(item.capturedAt).toLocaleString('id-ID', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                      timeZone: 'Asia/Jakarta',
                    })}{' '}
                    WIB
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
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
      <div className="flex items-center justify-between border-b border-slate-200/80 bg-white px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Camera className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
          Observasi Visual POS PGA
        </span>
        <span className="font-mono text-[10px] text-slate-400">magma.vsi.esdm.go.id</span>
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
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset ${theme.badge}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${theme.dot}`} aria-hidden="true" />
      {theme.label}
    </span>
  );
}

const KRB_BADGE_THEME: Record<KrbLevel, { shortLabel: string; badge: string; panel: string }> = {
  KRB_III: {
    shortLabel: 'KRB III',
    badge: 'bg-red-100 text-red-800 ring-red-600/30',
    panel: 'border-red-200 bg-red-50/90 text-red-950',
  },
  KRB_II: {
    shortLabel: 'KRB II',
    badge: 'bg-orange-100 text-orange-800 ring-orange-600/30',
    panel: 'border-orange-200 bg-orange-50/90 text-orange-950',
  },
  KRB_I: {
    shortLabel: 'KRB I',
    badge: 'bg-amber-100 text-amber-800 ring-amber-600/30',
    panel: 'border-amber-200 bg-amber-50/90 text-amber-950',
  },
};

const INPUT_CLASS =
  'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/30 sm:text-sm';

/* -------------------------------------------------------------------------- */
/* Komponen utama                                                             */
/* -------------------------------------------------------------------------- */

export interface FloatingCardProps {
  /** Posisi pengguna [lng, lat]; null jika belum tersedia. */
  userCoords: LngLat | null;
  /** Titik tengah peta saat ini [lng, lat] (untuk watchlist). */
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
  isPickingLocation?: boolean;
  pickedCoords?: LngLat | null;
  onStartPickLocation?: () => void;
  onClearPickedLocation?: () => void;
  isLoading?: boolean;
  /** False jika pengambilan data terbaru gagal; indikator berubah menjadi abu-abu. */
  isLive?: boolean;
  /** Timestamp ISO data terakhir untuk ditampilkan saat mode offline/cache aktif. */
  lastUpdatedAt?: string | null;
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
  isPickingLocation = false,
  pickedCoords = null,
  onStartPickLocation,
  onClearPickedLocation,
  isLoading = false,
  isLive = true,
  lastUpdatedAt = null,
}: FloatingCardProps) {
  const bodyId = useId();
  const sliderId = useId();
  const watchlistTitleId = useId();

  const cardRef = useRef<HTMLElement>(null);
  const cardBodyRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    onExpandedChange?.(isExpanded);
  }, [isExpanded, onExpandedChange]);
  const [hasCopiedShare, setHasCopiedShare] = useState(false);
  const [shareToast, setShareToast] = useState<string | null>(null);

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

  /**
   * Publikasikan jarak card (collapsed, mobile) ke viewport lewat CSS variable
   * `--sigap-card-offset`. Kontrol peta (zoom, basemap, tombol lokasi) memakai
   * nilai ini agar selalu menempel konsisten ~12px di atas card.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const element = cardRef.current;
    if (!element) return;

    const mobileQuery = window.matchMedia('(max-width: 767px)');
    const root = document.documentElement;

    const sync = (): void => {
      const isCollapsedMobile = mobileQuery.matches && !isExpanded;
      const offset = isCollapsedMobile
        ? Math.round(window.innerHeight - element.getBoundingClientRect().top)
        : 0;
      root.style.setProperty('--sigap-card-offset', `${Math.max(0, offset)}px`);
    };

    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    window.addEventListener('resize', sync);
    mobileQuery.addEventListener('change', sync);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', sync);
      mobileQuery.removeEventListener('change', sync);
      root.style.setProperty('--sigap-card-offset', '0px');
    };
  }, [isExpanded]);

  const offlineTimeLabel = !isLive && lastUpdatedAt ? formatCompactTime(lastUpdatedAt) : null;

  /* ----- Analisis spasial ----- */
  const appliedMultiplier = isSimulationActive ? radiusMultiplier : 1;

  const effectiveHazards = useMemo(
    () => applyRadiusMultiplier(hazards, appliedMultiplier),
    [hazards, appliedMultiplier],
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

  const selectedHazard = effectiveHazards.find((hazard) => hazard.id === selectedHazardId) ?? null;
  const isSelectionExplicit = selectedHazard !== null;
  const activeHazard: UnifiedHazard | null =
    selectedHazard ?? userAnalysis?.nearestHazard ?? effectiveHazards[0] ?? null;

  const activeDistanceKm = useMemo(() => {
    if (!activeHazard) return null;
    return ranked.find((entry) => entry.hazard.id === activeHazard.id)?.distanceKm ?? null;
  }, [ranked, activeHazard]);

  const safeZone = useMemo(() => {
    if (!userCoords || !activeHazard) return null;
    try {
      return generateSafeZone(userCoords, activeHazard.coordinates, activeHazard.radiusKm);
    } catch {
      return null;
    }
  }, [userCoords, activeHazard]);

  const baseRadiusKm = activeHazard
    ? (hazards.find((hazard) => hazard.id === activeHazard.id)?.radiusKm ?? activeHazard.radiusKm)
    : 0;

  const article = useMemo(() => {
    const category: HazardCategory = activeHazard?.category ?? 'GEMPA';
    return EDUCATION_ARTICLES.find((item) => item.category === category) ?? EDUCATION_ARTICLES[0];
  }, [activeHazard]);

  /* ----- Audit Kerawanan Lahan 4 Matra (PVMBG my-location) ----- */
  const [locationAudit, setLocationAudit] = useState<GeohazardLocationAudit | null>(null);
  const [isAuditingLocation, setIsAuditingLocation] = useState(false);

  const auditQueryKey = userCoords
    ? `${userCoords[1].toFixed(3)},${userCoords[0].toFixed(3)}`
    : null;

  useEffect(() => {
    if (!auditQueryKey) {
      setLocationAudit(null);
      setIsAuditingLocation(false);
      return;
    }

    const [latStr, lngStr] = auditQueryKey.split(',');
    const controller = new AbortController();
    setIsAuditingLocation(true);

    fetch(`/api/magma/my-location?lat=${encodeURIComponent(latStr)}&lng=${encodeURIComponent(lngStr)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as GeohazardLocationAudit;
      })
      .then((data) => {
        setLocationAudit(data);
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setLocationAudit(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsAuditingLocation(false);
        }
      });

    return () => controller.abort();
  }, [auditQueryKey]);

  /* ----- Watchlist (localStorage) ----- */
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [isWatchlistHydrated, setIsWatchlistHydrated] = useState(false);
  const [label, setLabel] = useState('');
  const [source, setSource] = useState<CoordinateSource>('MAP');
  const [manualInput, setManualInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const onWatchlistChangeRef = useRef(onWatchlistChange);

  useEffect(() => {
    onWatchlistChangeRef.current = onWatchlistChange;
  });

  useEffect(() => {
    setWatchlist(loadWatchlist());
    setIsWatchlistHydrated(true);
  }, []);

  useEffect(() => {
    if (!isWatchlistHydrated) return;
    try {
      window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(watchlist));
    } catch {
      /* penyimpanan penuh / diblokir: abaikan, state tetap berjalan di memori */
    }
    onWatchlistChangeRef.current?.(watchlist);
  }, [watchlist, isWatchlistHydrated]);

  const watchlistEvaluations = useMemo(
    () => evaluateWatchlist(watchlist, effectiveHazards),
    [watchlist, effectiveHazards],
  );

  const handleAddWatchlist = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = label.trim();
    if (trimmed === '') {
      setFormError('Beri nama lokasi, misalnya "Rumah Nenek".');
      return;
    }
    if (watchlist.length >= MAX_WATCHLIST_ITEMS) {
      setFormError(`Maksimal ${MAX_WATCHLIST_ITEMS} lokasi. Hapus salah satu terlebih dahulu.`);
      return;
    }

    let coordinates: LngLat | null = null;
    if (source === 'MAP') {
      if (!pickedCoords) {
        setFormError('Klik satu titik lokasi pada peta terlebih dahulu.');
        return;
      }
      coordinates = pickedCoords;
    }
    if (source === 'USER') coordinates = userCoords;
    if (source === 'MANUAL') coordinates = parseManualLatLng(manualInput);

    if (!coordinates) {
      setFormError(
        source === 'MANUAL'
          ? 'Koordinat tidak valid. Gunakan format "lat, lng", contoh: -6.9175, 107.6191.'
          : 'Lokasi Anda belum aktif. Pilih sumber koordinat lain.',
      );
      return;
    }

    setWatchlist((current) => [...current, { id: createId(), label: trimmed, coordinates }]);
    setLabel('');
    onClearPickedLocation?.();
    setIsQuickAddOpen(false);
    setManualInput('');
    setFormError(null);
  };

  /* ----- Render ----- */
  const hasHazards = effectiveHazards.length > 0;
  const headline = buildHeadline(userAnalysis, hasHazards);
  const userStatusTheme = userAnalysis ? SEVERITY_THEME[userAnalysis.status] : null;
  const activeTheme = activeHazard ? SEVERITY_THEME[activeHazard.severity] : null;
  const ActiveIcon = activeHazard ? CATEGORY_META[activeHazard.category].icon : MapPin;

  const mitigationSteps = activeHazard
    ? [activeHazard.advice, ...(article ? article.actionSteps.slice(0, 3) : [])]
    : [];

  const technicalRows: Array<[string, string]> = activeHazard
    ? [
        ['ID', activeHazard.id],
        ['Sumber', activeHazard.source],
        ['Kategori', CATEGORY_META[activeHazard.category].label],
        ['Tingkat', activeHazard.severity],
        [
          'Radius bahaya',
          appliedMultiplier !== 1
            ? `${baseRadiusKm} km × ${appliedMultiplier.toFixed(1)} = ${formatKm(activeHazard.radiusKm)}`
            : formatKm(activeHazard.radiusKm),
        ],
        ['Koordinat bencana [lng, lat]', formatLngLat(activeHazard.coordinates)],
        ['Posisi Anda [lng, lat]', userCoords ? formatLngLat(userCoords) : 'Belum aktif'],
        ['Jarak ke pusat', activeDistanceKm !== null ? formatKm(activeDistanceKm) : '—'],
        ['Diperbarui', formatUpdatedAt(activeHazard.updatedAt)],
        ...(activeHazard.krbZones && activeHazard.krbZones.length > 0
          ? [
              [
                'Zona KRB terpetakan',
                activeHazard.krbZones.map((zone) => zone.level.replace('_', ' ')).join(',, '),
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

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    const syncCollapsedOffset = () => {
      if (isExpanded) return;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) return;
      const offsetFromBottom = Math.max(0, Math.round(window.innerHeight - rect.top));
      document.documentElement.style.setProperty('--sigap-card-offset', `${offsetFromBottom}px`);
      document.documentElement.style.setProperty('--sigap-card-height', `${Math.round(rect.height)}px`);
    };

    syncCollapsedOffset();
    const rafId = window.requestAnimationFrame(syncCollapsedOffset);
    const observer = new ResizeObserver(syncCollapsedOffset);
    observer.observe(el);
    window.addEventListener('resize', syncCollapsedOffset);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', syncCollapsedOffset);
    };
  }, [isExpanded]);

  return (
    <>
      {/* Quick Add Location Mobile (Muncul saat mode tambah lokasi aktif, desktop tidak terpengaruh) */}
      {isQuickAddOpen && watchlist.length < MAX_WATCHLIST_ITEMS ? (
        <div className="fixed inset-x-2 bottom-2 z-[470] rounded-2xl border border-slate-200 bg-white/98 p-4 shadow-2xl backdrop-blur-xl md:hidden">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-sky-700">
              {source === 'MAP'
                ? 'Titik dari Peta'
                : source === 'USER'
                  ? 'Gunakan Lokasi Saya'
                  : 'Input Koordinat Manual'}
            </span>
            <button
              type="button"
              onClick={() => {
                onClearPickedLocation?.();
                setIsQuickAddOpen(false);
                setFormError(null);
              }}
              className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              Batal
            </button>
          </div>

          <form onSubmit={handleAddWatchlist} className="space-y-2.5">
            {source === 'MANUAL' ? (
              <input
                type="text"
                inputMode="decimal"
                value={manualInput}
                onChange={(event) => setManualInput(event.target.value)}
                placeholder="lat, lng (-6.9175, 107.6191)"
                className={INPUT_CLASS}
              />
            ) : (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                {source === 'MAP'
                  ? pickedCoords
                    ? `Pin terpilih: ${formatLngLat(pickedCoords)} (klik peta lain untuk pindah)`
                    : 'Silakan tap 1 titik pada peta di atas...'
                  : `Lokasi saat ini: ${userCoords ? formatLngLat(userCoords) : 'Belum aktif'}`}
              </p>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={label}
                maxLength={24}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="Nama lokasi (mis. Kampus / Rumah)"
                className={INPUT_CLASS}
              />
              <button
                type="submit"
                className="shrink-0 rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700 active:scale-95"
              >
                Simpan
              </button>
            </div>
            {formError ? <p className="text-xs font-medium text-rose-600">{formError}</p> : null}
          </form>
        </div>
      ) : null}

      <aside
      ref={cardRef}
      aria-label="Ringkasan keamanan lokasi"
      className="fixed inset-x-2 bottom-2 z-[450] flex max-h-[72dvh] flex-col rounded-2xl border border-slate-200/80 bg-white/95 shadow-2xl backdrop-blur-xl [@media(display-mode:standalone)]:bottom-[max(0.75rem,calc(env(safe-area-inset-bottom,0px)-0.65rem))] md:inset-x-auto md:bottom-4 md:left-4 md:top-24 md:max-h-none md:w-[400px]"
    >
      {/* ---------- Header: status + headline ---------- */}
      <header className="shrink-0 border-b border-slate-200/70 px-4 pb-3 pt-2 md:pt-4">
        <button
          type="button"
          onClick={() => setIsExpanded((value) => !value)}
          aria-expanded={isExpanded}
          aria-controls={bodyId}
          className="mx-auto mb-1 flex w-full flex-col items-center gap-0.5 rounded-lg py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 md:hidden"
        >
          <span className="h-1.5 w-10 rounded-full bg-slate-300" aria-hidden="true" />
          <span className="flex items-center gap-1 text-xs font-medium text-slate-500">
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isExpanded ? 'Ciutkan detail' : 'Lihat detail'}
          </span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <span
            title={
              offlineTimeLabel
                ? `Mode offline — menampilkan data terakhir pukul ${offlineTimeLabel}`
                : undefined
            }
            className={`inline-flex md:hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
              isLive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
            }`}
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              {isLive ? (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75 motion-reduce:animate-none" />
              ) : null}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  isLive ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
              />
            </span>
            {isLive ? 'LIVE' : offlineTimeLabel ? `OFFLINE · ${offlineTimeLabel}` : 'OFFLINE'}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold ring-1 ring-inset ${
              userStatusTheme ? userStatusTheme.badge : NEUTRAL_BADGE
            }`}
          >
            {userStatusTheme ? (
              <span className={`h-2 w-2 rounded-full ${userStatusTheme.dot}`} aria-hidden="true" />
            ) : null}
            {userStatusTheme ? userStatusTheme.label : 'Belum aktif'}
          </span>
          <span className="text-sm text-slate-500">Lokasi Anda</span>
        </div>
        <h2 className="mt-2 text-xl font-bold leading-snug text-slate-900">{headline}</h2>

        {userAnalysis?.krbMatch ? (
          <div
            className={`mt-2.5 rounded-xl border px-3 py-2 text-xs ${KRB_BADGE_THEME[userAnalysis.krbMatch.level].panel}`}
          >
            <div className="flex items-center justify-between gap-2 font-bold">
              <span>Deteksi Spasial PVMBG: {userAnalysis.krbMatch.label}</span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ring-inset ${KRB_BADGE_THEME[userAnalysis.krbMatch.level].badge}`}
              >
                {KRB_BADGE_THEME[userAnalysis.krbMatch.level].shortLabel}
              </span>
            </div>
            <p className="mt-0.5 leading-snug opacity-90">{userAnalysis.krbMatch.description}</p>
          </div>
        ) : null}
      </header>

      {/* ---------- Body (scrollable) ---------- */}
      <div
        ref={cardBodyRef}
        id={bodyId}
        className={`${isExpanded ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain p-4 md:flex`}
      >
        {/* Bencana aktif */}
        {activeHazard && activeTheme ? (
          <section
            aria-label={isSelectionExplicit ? 'Bencana terpilih' : 'Bencana terdekat'}
            className={`rounded-xl border p-3.5 ${activeTheme.panel}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2.5">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/80 shadow-sm">
                  <ActiveIcon className={`h-5 w-5 ${activeTheme.text}`} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">
                    {isSelectionExplicit ? 'Bencana terpilih' : 'Bencana terdekat'}
                  </p>
                  <h3 className="text-sm font-semibold leading-snug text-slate-900">
                    {activeHazard.title}
                  </h3>
                </div>
              </div>
              <SeverityBadge severity={activeHazard.severity} />
            </div>

            <dl className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <dt className="text-xs text-slate-500">Jarak ke pusat bencana</dt>
                <dd className="text-2xl font-bold tabular-nums text-slate-900">
                  {activeDistanceKm !== null ? formatKm(activeDistanceKm) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Radius bahaya</dt>
                <dd className="text-2xl font-bold tabular-nums text-slate-900">
                  {formatKm(activeHazard.radiusKm)}
                </dd>
              </div>
            </dl>

            <p className="mt-2 text-sm font-medium text-slate-800">
              {activeDistanceKm === null
                ? 'Aktifkan lokasi untuk melihat jarak Anda ke bencana ini.'
                : activeDistanceKm <= activeHazard.radiusKm
                  ? `Anda berada ${formatKm(activeHazard.radiusKm - activeDistanceKm)} di dalam batas zona bahaya.`
                  : `${formatKm(activeDistanceKm - activeHazard.radiusKm)} dari batas zona bahaya.`}
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{activeHazard.summary}</p>
          </section>
        ) : (
          <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            {isLoading
              ? 'Memuat data bencana terbaru…'
              : 'Tidak ada data bencana saat ini. Data diperbarui otomatis setiap menit.'}
          </section>
        )}

        {/* Audit Kerawanan Lahan 4 Matra Resmi PVMBG (my-location) */}
        {userCoords && (isAuditingLocation || locationAudit) ? (
          <section
            aria-label="Audit kerawanan geologi titik lokasi"
            className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    Audit Kerawanan Geologi Titik Anda
                  </h3>
                  {locationAudit && (locationAudit.kabKota || locationAudit.provinsi) ? (
                    <p className="text-[11px] text-slate-500">
                      {[locationAudit.kabKota, locationAudit.provinsi].filter(Boolean).join(', ')}
                    </p>
                  ) : null}
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">
                PVMBG
              </span>
            </div>

            {isAuditingLocation && !locationAudit ? (
              <p className="mt-2 text-xs text-slate-500">
                Memeriksa zonasi gunung api, gerakan tanah, gempa, dan tsunami…
              </p>
            ) : locationAudit ? (
              <dl className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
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
        ) : null}

        {/* Ringkasan status nasional & pencarian cepat */}
        {ranked.length > 0 ? (
          <section aria-label="Pantauan status dan pencarian bencana" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Pantauan Nasional</p>
              <span className="text-xs tabular-nums text-slate-400">
                {effectiveHazards.length} kejadian
              </span>
            </div>

            {/* Counter per tingkat status (klik untuk filter) */}
            <div className="grid grid-cols-4 gap-1.5">
              {(['AWAS', 'SIAGA', 'WASPADA', 'AMAN'] as const).map((level) => {
                const theme = SEVERITY_THEME[level];
                const isFiltered = statusFilter === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={isFiltered}
                    onClick={() => setStatusFilter((current) => (current === level ? null : level))}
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
                    <span className={`mt-0.5 text-base font-bold tabular-nums leading-none ${theme.text}`}>
                      {severityCounts[level]}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Input pencarian cepat */}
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
                className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/80 pl-9 pr-8 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/25"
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

            {/* Daftar hasil saat difilter/dicari, atau strip chip terdekat saat default */}
            {searchQuery.trim() !== '' || statusFilter !== null ? (
              filteredRanked.length > 0 ? (
                <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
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
                          <p className="truncate text-xs font-semibold">{hazard.title}</p>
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
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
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
            ) : ranked.length > 1 ? (
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs text-slate-500">
                  <span>Terdekat dari Anda</span>
                  {ranked.length > MAX_HAZARD_CHIPS ? (
                    <span className="text-[11px] text-slate-400">
                      {MAX_HAZARD_CHIPS} dari {ranked.length}
                    </span>
                  ) : null}
                </div>
                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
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
                        className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                          isActive
                            ? 'border-sky-600 bg-sky-50 text-sky-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="max-w-[9rem] truncate">{hazard.title}</span>
                        {distanceKm !== null ? (
                          <span className="tabular-nums text-slate-500">
                            {distanceKm.toFixed(1)} km
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Mode Warga: langkah mitigasi  |  Mode Teknis: tabel parameter */}
        {activeHazard ? (
          viewMode === 'WARGA' ? (
            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">
                Langkah yang bisa Anda lakukan
              </h3>
              <ol className="space-y-2.5">
                {mitigationSteps.map((step, index) => (
                  <li key={`${index}-${step.slice(0, 16)}`} className="flex gap-2.5 text-sm text-slate-700">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-100 text-xs font-bold text-sky-700">
                      {index + 1}
                    </span>
                    <span className="leading-relaxed">{step}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : (
            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Parameter teknis</h3>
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
                        <th scope="row" className="w-2/5 px-3 py-2 align-top font-medium text-slate-500">
                          {key}
                        </th>
                        <td className="break-all px-3 py-2 font-mono text-slate-900">{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )
        ) : null}

        {/* Safe zone */}
        {activeHazard ? (
          <section className="rounded-xl border border-slate-200 bg-white p-3.5">
            <button
              type="button"
              aria-pressed={isSafeZoneVisible}
              disabled={!safeZone}
              onClick={() => onSafeZoneVisibleChange(!isSafeZoneVisible)}
              className={`flex h-12 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/30 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 ${
                isSafeZoneVisible
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              <Route className="h-4 w-4 shrink-0" aria-hidden="true" />
              {isSafeZoneVisible ? 'Sembunyikan Safe Zone & Arah Evakuasi' : 'Tampilkan Areal Safe Zone & Arah Evakuasi'}
            </button>

            {safeZone ? (
              <div className="mt-3 text-sm text-slate-700">
                {safeZone.isUserInsideDangerZone && walkingMinutes !== null ? (
                  <>
                    <p className="mb-2 font-semibold text-red-700">
                      Anda di dalam zona bahaya. Segera bergerak ke arah{' '}
                      {bearingToCompass(safeZone.escapeBearingDeg)}.
                    </p>
                    <dl className="grid grid-cols-2 gap-3">
                      <div>
                        <dt className="text-xs text-slate-500">Jarak ke titik aman</dt>
                        <dd className="text-lg font-bold tabular-nums text-slate-900">
                          {formatKm(safeZone.escapeDistanceKm)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">Jalan kaki sekitar</dt>
                        <dd className="text-lg font-bold tabular-nums text-slate-900">
                          {walkingMinutes} menit
                        </dd>
                      </div>
                    </dl>
                    <p className="mt-2 text-xs text-slate-500">
                      Arah menjauh dari pusat bencana: {bearingToCompass(safeZone.escapeBearingDeg)}.
                      Estimasi garis lurus dengan kecepatan {WALKING_SPEED_KMH} km/jam; ikuti jalur evakuasi
                      resmi setempat.
                    </p>
                  </>
                ) : (
                  <p className="text-xs leading-relaxed text-emerald-800">
                    Posisi Anda sudah berada di luar radius bahaya ({formatKm(safeZone.userDistanceKm)} dari pusat bencana). Titik perimeter aman bencana ditandai pada sektor{' '}
                    <span className="font-semibold">{bearingToCompass(safeZone.escapeBearingDeg)}</span>.
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-3 text-sm text-slate-500">
                Aktifkan lokasi Anda untuk menghitung titik aman dan jarak evakuasi.
              </p>
            )}

            <div className="mt-3 border-t border-slate-100 pt-3">
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <button
                  type="button"
                  onClick={() => {
                      const krbMatchForActive =
                        userAnalysis?.krbMatch?.hazardId === activeHazard.id
                          ? userAnalysis.krbMatch
                          : null;
                      const message = buildEmergencyShareMessage({
                        hazard: activeHazard,
                        userCoords,
                        userStatus: userAnalysis?.status ?? null,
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
                    Bagikan Peta & Status (WhatsApp)
                  </button>
                  <button
                  type="button"
                  onClick={() => {
                    const message = buildEmergencyShareMessage({
                      hazard: activeHazard,
                      userCoords,
                      userStatus: userAnalysis?.status ?? null,
                      distanceKm: activeDistanceKm,
                      safeZone,
                      walkingMinutes,
                      krbMatch: userAnalysis?.krbMatch?.hazardId === activeHazard.id ? userAnalysis.krbMatch : null,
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
                <p className="mt-2 rounded-lg bg-emerald-50/90 px-2.5 py-1.5 text-[11px] leading-snug text-emerald-900">
                  {shareToast}
                </p>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Simulasi what-if */}
        {isSimulationActive ? (
          <section className="rounded-xl border border-violet-200 bg-violet-50 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <label htmlFor={sliderId} className="block text-sm font-semibold text-violet-900">
                  Simulasi: perluas radius bahaya
                </label>
                <span className="text-[11px] font-medium text-violet-700">
                  Mode simulasi interaktif — bukan status resmi PVMBG
                </span>
              </div>
              <output htmlFor={sliderId} className="text-lg font-bold tabular-nums text-violet-700">
                {radiusMultiplier.toFixed(1)}×
              </output>
            </div>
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
              aria-valuetext={`${radiusMultiplier.toFixed(1)} kali radius asli`}
              className="mt-3 h-2 w-full cursor-pointer accent-violet-600"
            />
            <div className="mt-1 flex justify-between text-xs text-violet-700" aria-hidden="true">
              <span>1×</span>
              <span>2×</span>
              <span>3×</span>
            </div>
            {activeHazard ? (
              <p className="mt-2 text-sm text-violet-900">
                Radius {activeHazard.title}: {baseRadiusKm} km → {formatKm(activeHazard.radiusKm)}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => onRadiusMultiplierChange(1)}
              disabled={radiusMultiplier === 1}
              className="mt-2 text-sm font-semibold text-violet-700 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-violet-400 disabled:no-underline"
            >
              Kembalikan ke radius asli
            </button>
          </section>
        ) : null}

        {/* Watchlist */}
        <section aria-labelledby={watchlistTitleId}>
          <div className="mb-2 flex items-center justify-between">
            <h3 id={watchlistTitleId} className="text-sm font-semibold text-slate-900">
              Titik Pantau Lokasi
            </h3>
            <span className="text-xs tabular-nums text-slate-500">
              {watchlist.length}/{MAX_WATCHLIST_ITEMS}
            </span>
          </div>

          {watchlistEvaluations.length > 0 ? (
            <ul className="mb-3 space-y-2">
              {watchlistEvaluations.map((evaluation) => {
                const theme = SEVERITY_THEME[evaluation.status];
                const nearest = evaluation.nearestHazard;
                const detail = !nearest
                  ? 'Tidak ada bencana terpantau'
                  : evaluation.status === 'AMAN'
                    ? `Aman. Terdekat: ${nearest.title} (${formatKm(evaluation.distanceKm ?? 0)})`
                    : `${evaluation.isInsideDangerZone ? 'Di dalam zona' : 'Dekat zona'}: ${nearest.title} (${formatKm(evaluation.distanceKm ?? 0)})`;
                return (
                  <li
                    key={evaluation.item.id}
                    onClick={() => onFocusLocation?.(evaluation.item.coordinates)}
                    className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white p-2.5 transition hover:border-sky-300 hover:bg-sky-50/40"
                  >
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${theme.dot}`} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {onFocusLocation ? (
                          <button
                            type="button"
                            onClick={() => onFocusLocation(evaluation.item.coordinates)}
                            className="block min-w-0 truncate text-left text-sm font-semibold text-slate-900 hover:text-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                          >
                            {evaluation.item.label}
                          </button>
                        ) : (
                          <p className="min-w-0 truncate text-sm font-semibold text-slate-900">
                            {evaluation.item.label}
                          </p>
                        )}
                        {evaluation.krbMatch ? (
                          <span
                            title={evaluation.krbMatch.label}
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ring-1 ring-inset ${KRB_BADGE_THEME[evaluation.krbMatch.level].badge}`}
                          >
                            {KRB_BADGE_THEME[evaluation.krbMatch.level].shortLabel}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs leading-snug text-slate-500">{detail}</p>
                    </div>
                    <SeverityBadge severity={evaluation.status} />
                    <button
                      type="button"
                      aria-label={`Bagikan status lokasi ${evaluation.item.label} ke WhatsApp`}
                      title="Bagikan snapshot peta & status ke WhatsApp"
                      onClick={(e) => {
                        e.stopPropagation();
                        const text = buildWatchlistShareMessage(evaluation);
                        openWhatsAppShare(text);
                      }}
                      className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-emerald-50 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Share2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Hapus lokasi ${evaluation.item.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setWatchlist((current) =>
                          current.filter((entry) => entry.id !== evaluation.item.id),
                        );
                      }}
                      className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-slate-500">
              Simpan lokasi penting (rumah, kampus, kantor, atau aset) untuk memantau status keamanannya.
            </p>
          )}

          {watchlist.length < MAX_WATCHLIST_ITEMS ? (
            <form onSubmit={handleAddWatchlist} className="space-y-2.5 rounded-xl bg-slate-50 p-3">
              <input
                type="text"
                value={label}
                maxLength={24}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="Nama lokasi, mis. Kampus / Rumah"
                aria-label="Nama lokasi"
                className={INPUT_CLASS}
              />

              <div role="group" aria-label="Sumber koordinat" className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['MAP', pickedCoords ? 'Ubah titik di peta' : isPickingLocation ? 'Klik titik di peta...' : 'Pilih di peta'],
                    ['USER', 'Lokasi saya'],
                    ['MANUAL', 'Isi manual'],
                  ] as const
                ).map(([value, text]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={source === value}
                    disabled={value === 'USER' && !userCoords}
                    onClick={() => {
                      setSource(value);
                      setFormError(null);
                      if (value === 'MAP') {
                        onStartPickLocation?.();
                      } else {
                        onClearPickedLocation?.();
                      }
                      setIsExpanded(false);
                      setIsQuickAddOpen(true);
                    }}
                    className={`flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-50 ${
                      source === value
                        ? 'border-sky-600 bg-sky-600 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {value === 'USER' ? <LocateFixed className="h-3 w-3" aria-hidden="true" /> : null}
                    {text}
                  </button>
                ))}
              </div>

              {source === 'MANUAL' ? (
                <input
                  type="text"
                  inputMode="decimal"
                  value={manualInput}
                  onChange={(event) => setManualInput(event.target.value)}
                  placeholder="lat, lng  (-6.9175, 107.6191)"
                  aria-label="Koordinat manual dalam format lat, lng"
                  className={INPUT_CLASS}
                />
              ) : (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    {source === 'MAP'
                      ? pickedCoords
                        ? `Pin terpilih [lng, lat]: ${formatLngLat(pickedCoords)}`
                        : 'Belum ada titik dipilih — klik pada peta'
                      : `Koordinat saya [lng, lat]: ${userCoords ? formatLngLat(userCoords) : '-'}`}
                  </span>
                  {source === 'MAP' && (isPickingLocation || pickedCoords) ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClearPickedLocation?.();
                        setIsQuickAddOpen(false);
                      }}
                      className="shrink-0 font-semibold text-rose-600 hover:text-rose-700"
                    >
                      Batal
                    </button>
                  ) : null}
                </div>
              )}

              {formError ? (
                <p role="alert" className="text-sm text-red-700">
                  {formError}
                </p>
              ) : null}

              <button
                type="submit"
                className="flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 text-sm font-semibold text-white transition-colors hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-500/30"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Simpan Lokasi
              </button>
            </form>
          ) : (
            <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
              Batas {MAX_WATCHLIST_ITEMS} lokasi tercapai. Hapus salah satu untuk menambah lokasi baru.
            </p>
          )}
        </section>

        {/* Kartu edukasi kontekstual */}
        {article ? (
          <button
            type="button"
            onClick={() => onOpenEducation(article.category)}
            className="group flex w-full items-start gap-3 rounded-xl border border-sky-200 bg-gradient-to-br from-sky-50 to-white p-3.5 text-left transition-colors hover:border-sky-300 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-500/30"
          >
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
              {(() => {
                const Icon = CATEGORY_META[article.category].icon;
                return <Icon className="h-5 w-5" aria-hidden="true" />;
              })()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-sky-700">Bacaan untuk situasi Anda</span>
              <span className="mt-0.5 block text-sm font-semibold leading-snug text-slate-900">
                {article.title}
              </span>
              <span className="mt-1 block text-xs text-slate-500">{article.readTime}</span>
            </span>
            <ArrowRight
              className="mt-1 h-4 w-4 shrink-0 text-sky-600 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </button>
        ) : null}
        {/* Atribusi resmi & disclaimer (Ketentuan Teknis MAGMA API Hack 2026) */}
        <footer className="rounded-xl border border-slate-200/80 bg-slate-50/90 px-3 py-2.5 text-[11px] leading-relaxed text-slate-600">
          <p className="font-semibold text-slate-800">
            Sumber data: MAGMA Indonesia, PVMBG (Badan Geologi, KESDM)
          </p>
          <p className="mt-0.5 text-slate-500">
            {activeHazard
              ? `Pembaruan data kejadian: ${new Date(activeHazard.updatedAt).toLocaleString('id-ID', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'Asia/Jakarta',
                })} WIB`
              : 'Data disinkronkan secara berkala dari server MAGMA Indonesia, PVMBG.'}
          </p>
          <p className="mt-1 text-[10px] text-slate-500">
            Aplikasi ini dikembangkan untuk kompetisi dan bukan merupakan kanal peringatan resmi PVMBG. Selalu ikuti arahan resmi PVMBG, BMKG, dan BPBD setempat.
          </p>
        </footer>
      </div>
    </aside>
    </>
  );
}