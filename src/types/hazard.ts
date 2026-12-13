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

export interface VolcanicAshPlumeData {
  /** Arah pergerakan abu dari field resmi VONA vch_other (mis. "Ash cloud moving to west"). */
  rawDirectionText: string;
  /** Label arah mata angin dalam Bahasa Indonesia (mis. "Barat", "Tenggara – Selatan"). */
  directionLabelId: string;
  /** Azimut arah angin bergerak (derajat searah jarum jam dari Utara, 0..360). */
  bearingDeg: number;
  /** Sudut lebar sektor sebaran angin (derajat). */
  spreadDeg: number;
  /** Ketinggian kolom abu di atas permukaan laut (mdpl) jika tercatat di VONA. */
  ashHeightAsl?: number;
  /** Kode warna penerbangan VONA (RED / ORANGE / YELLOW / GREEN). */
  colorCode?: string;
  /** Nomor berita VONA resmi PVMBG. */
  noticeNumber?: string;
  /** Waktu terbit VONA ISO 8601. */
  issuedAt?: string;
}

export interface AshPlumeZone {
  id: 'NEAR' | 'MID' | 'FAR';
  label: string;
  rangeLabel: string;
  impactSummary: string;
  geometry: Feature<Polygon | MultiPolygon>;
}

export interface AshPlumeAnalysis {
  plume: VolcanicAshPlumeData;
  zones: AshPlumeZone[];
  centerLine: Feature<LineString>;
  tipCoords: LngLat;
  isUserInAshSector: boolean;
  matchedZone: AshPlumeZone | null;
  distanceFromVentKm: number;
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
  /** Proyeksi sektor sebaran abu vulkanik berbasis laporan resmi VONA PVMBG (opsional). */
  ashPlume?: VolcanicAshPlumeData;
  /** ISO 8601 (UTC). */
  updatedAt: string;
}

export interface SafeZoneAnalysis {
  /** Poligon zona bahaya (buffer radiusKm dari pusat bencana). */
  dangerZone: Feature<Polygon | MultiPolygon>;
  /** Cincin batas luar zona bahaya: buffer (radiusKm + 3) dikurangi dangerZone. */
  safeZoneRing: Feature<Polygon | MultiPolygon>;
  /** Koordinat titik batas keluar perimeter bahaya pada arah menjauh, [lng, lat]. */
  safeTargetCoords: LngLat;
  /** Garis vektor menjauh dari posisi pengguna menuju batas luar zona bahaya. */
  escapeLine: Feature<LineString>;
  /** Jarak pengguna ke pusat bencana (km). */
  userDistanceKm: number;
  /** True jika pengguna berada di dalam zona bahaya. */
  isUserInsideDangerZone: boolean;
  /** Arah menjauh yang direkomendasikan (derajat, -180..180), sudah menghindari sektor abu VONA. */
  escapeBearingDeg: number;
  /** Jarak minimum keluar dari batas radius bahaya (km). */
  escapeDistanceKm: number;
  /** True jika arah menjauh digeser untuk menghindari koridor arah angin abu VONA. */
  isDeflectedFromAshPlume?: boolean;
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

/* -------------------------------------------------------------------------- */
/* Route Hazard Check                                                         */
/* -------------------------------------------------------------------------- */

export type RouteEndpointSource = 'USER' | 'WATCHLIST' | 'PICKED' | 'MANUAL';

export interface RouteEndpoint {
  label: string;
  coordinates: LngLat;
  source: RouteEndpointSource;
}

export type RouteHazardHitType =
  | 'HAZARD_RADIUS'
  | 'KRB_ZONE'
  | 'VONA_DIRECTION_CORRIDOR';

export interface RouteKrbZoneHit {
  id: string;
  level: KrbLevel;
  label: string;
  description: string;
}

export interface RouteHazardHit {
  hazardId: string;
  hazardTitle: string;
  category: HazardCategory;
  severity: HazardSeverity;
  hitTypes: RouteHazardHitType[];
  /** Detail zona KRB yang benar-benar beririsan dengan rute. */
  krbZones: RouteKrbZoneHit[];
  /** Panjang gabungan segmen yang beririsan dengan zona milik bencana ini. */
  intersectedLengthKm: number;
  /** Titik awal irisan pertama ketika mengikuti arah rute dari asal ke tujuan. */
  entryPoint?: LngLat;
}

/** Status temuan geometri; TIDAK_DITEMUKAN bukan jaminan rute aman. */
export type RouteOverallStatus =
  | 'ADA_IRISAN_ZONA_BAHAYA'
  | 'INDIKASI_KORIDOR_VONA'
  | 'TIDAK_DITEMUKAN';

export interface RouteSafetyAnalysis {
  origin: RouteEndpoint;
  destination: RouteEndpoint;
  geometry: Feature<LineString>;
  distanceKm: number;
  durationMinutes: number | null;
  overallStatus: RouteOverallStatus;
  highestSeverity: HazardSeverity | null;
  /** Panjang gabungan segmen yang beririsan dengan minimal satu zona teranalisis. */
  totalFindingLengthKm: number;
  hits: RouteHazardHit[];
  isFallbackStraightLine: boolean;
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