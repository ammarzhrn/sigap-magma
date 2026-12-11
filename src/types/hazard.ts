import type { Feature, LineString, MultiPolygon, Polygon } from 'geojson';

/**
 * Koordinat WAJIB standar GeoJSON: [longitude, latitude].
 * Jangan pernah menyimpan atau mengoper urutan [lat, lng] di luar lapisan UI Leaflet.
 */
export type LngLat = [longitude: number, latitude: number];

export type HazardSource = 'BMKG' | 'USGS' | 'MAGMA_MOCK' | 'MAGMA_API';

export type HazardCategory = 'GEMPA' | 'GUNUNG_API' | 'GERAKAN_TANAH' | 'TSUNAMI';

export type HazardSeverity = 'AMAN' | 'WASPADA' | 'SIAGA' | 'AWAS';

/** Urutan tingkat keparahan dari terendah ke tertinggi. Indeks = bobot. */
export const SEVERITY_ORDER: readonly HazardSeverity[] = [
  'AMAN',
  'WASPADA',
  'SIAGA',
  'AWAS',
] as const;

export type KrbLevel = 'KRB_III' | 'KRB_II' | 'KRB_I';

export interface KrbZonePolygon {
  id: string;
  level: KrbLevel;
  /** Label resmi PVMBG, mis. "KRB III – Sektor Selatan–Tenggara". */
  label: string;
  /** Penjelasan ancaman geologi pada zona KRB tersebut. */
  description: string;
  /** Poligon GeoJSON standar [lng, lat]. */
  geometry: Feature<Polygon | MultiPolygon>;
}

export interface KrbMatch {
  hazardId: string;
  hazardTitle: string;
  level: KrbLevel;
  label: string;
  description: string;
}

export interface SeismicDataPoint {
  /** Label tanggal singkat, mis. "03 Des". */
  label: string;
  /** Jumlah kejadian gempa tercatat pada hari tersebut. */
  count: number;
}

export interface UnifiedHazard {
  id: string;
  source: HazardSource;
  category: HazardCategory;
  title: string;
  severity: HazardSeverity;
  radiusKm: number;
  coordinates: LngLat;
  summary: string;
  advice: string;
  technicalDetail: Record<string, string | number>;
  /** URL foto observasi visual dari POS PGA MAGMA (opsional). */
  observationImageUrl?: string;
  /** Keterangan kondisi visual kawah/cuaca dari pengamat POS PGA (opsional). */
  observationCaption?: string;
  /** Deret harian aktivitas kegempaan untuk mini-chart Mode Teknis (opsional). */
  seismicSeries?: SeismicDataPoint[];
  /** Poligon Kawasan Rawan Bencana (KRB I/II/III) dari PVMBG/MAGMA (opsional). */
  krbZones?: KrbZonePolygon[];
  /** ISO 8601 (UTC). */
  updatedAt: string;
}

export interface SafeZoneAnalysis {
  /** Poligon zona bahaya (buffer radiusKm dari pusat bencana). */
  dangerZone: Feature<Polygon | MultiPolygon>;
  /** Cincin zona aman: buffer (radiusKm + 3) dikurangi dangerZone. */
  safeZoneRing: Feature<Polygon | MultiPolygon>;
  /** Titik target evakuasi aman, [lng, lat]. */
  safeTargetCoords: LngLat;
  /** Garis evakuasi dari posisi pengguna menuju safeTargetCoords. */
  escapeLine: Feature<LineString>;
  /** Jarak pengguna ke pusat bencana (km). */
  userDistanceKm: number;
  /** True jika pengguna berada di dalam zona bahaya. */
  isUserInsideDangerZone: boolean;
  /** Arah (derajat, -180..180) dari pusat bencana ke pengguna, dipakai untuk menjauh. */
  escapeBearingDeg: number;
  /** Panjang garis evakuasi (km). */
  escapeDistanceKm: number;
}

export interface WatchlistItem {
  id: string;
  label: string;
  coordinates: LngLat;
}

export interface UserRiskAnalysis {
  /** Status keseluruhan pengguna (tertinggi dari semua bencana). */
  status: HazardSeverity;
  nearestHazard: UnifiedHazard | null;
  /** Jarak ke pusat bencana terdekat (km), null jika tidak ada bencana. */
  distanceKm: number | null;
  isInsideDangerZone: boolean;
  /** Bencana yang berdampak (status efektif bukan AMAN), terurut dari terparah. */
  affectingHazards: UnifiedHazard[];
  /** Zona KRB PVMBG tertinggi yang melingkupi titik ini (via booleanPointInPolygon). */
  krbMatch: KrbMatch | null;
}

export interface WatchlistEvaluation extends UserRiskAnalysis {
  item: WatchlistItem;
}

export type SourceStatus = {
  ok: boolean;
  count: number;
  error?: string;
};

export interface HazardsApiResponse {
  hazards: UnifiedHazard[];
  meta: {
    generatedAt: string;
    sources: {
      MAGMA_API: SourceStatus;
      BMKG: SourceStatus;
      USGS: SourceStatus;
      MAGMA_MOCK: SourceStatus;
    };
  };
}