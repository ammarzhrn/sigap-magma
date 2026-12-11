import { NextResponse } from 'next/server';
import { cacheLife } from 'next/cache';
import type { Feature, Polygon } from 'geojson';
import { fetchMagmaHazards } from '@/lib/magmaAdapter';
import {
  SEVERITY_ORDER,
  type HazardSeverity,
  type HazardsApiResponse,
  type KrbZonePolygon,
  type LngLat,
  type SourceStatus,
  type UnifiedHazard,
} from '@/types/hazard';

/* -------------------------------------------------------------------------- */
/* Konfigurasi                                                                */
/* -------------------------------------------------------------------------- */

const FETCH_TIMEOUT_MS = 8000;
const DEDUPE_WINDOW_MS = 5 * 60 * 1000;
const DEDUPE_DISTANCE_KM = 150;

const BMKG_HOST = 'https://data.bmkg.go.id';
const BMKG_ENDPOINTS = [
  `${BMKG_HOST}/DataMKG/TEWS/autogempa.json`,
  `${BMKG_HOST}/DataMKG/TEWS/gempaterkini.json`,
] as const;

function buildUsgsUrl(): string {
  const since = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  const url = new URL('/fdsnws/event/1/query', 'https://earthquake.usgs.gov');
  url.searchParams.set('format', 'geojson');
  url.searchParams.set('minlatitude', '-11');
  url.searchParams.set('maxlatitude', '6');
  url.searchParams.set('minlongitude', '95');
  url.searchParams.set('maxlongitude', '141');
  url.searchParams.set('minmagnitude', '4.5');
  url.searchParams.set('orderby', 'time');
  url.searchParams.set('limit', '25');
  url.searchParams.set('starttime', since.toISOString().slice(0, 10));
  return url.toString();
}



/* -------------------------------------------------------------------------- */
/* Utilitas umum                                                              */
/* -------------------------------------------------------------------------- */

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function errorMessage(reason: unknown): string {
  if (reason instanceof Error) {
    return reason.name === 'AbortError'
      ? `Timeout setelah ${FETCH_TIMEOUT_MS} ms`
      : reason.message;
  }
  return String(reason);
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} dari ${new URL(url).host}`);
    }
    return (await response.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/** Validasi rentang lalu susun menjadi [lng, lat]. */
function toLngLat(lat: number, lng: number): LngLat | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return [lng, lat];
}

function haversineKm(a: LngLat, b: LngLat): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371.0088;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)));
}

function maxSeverity(a: HazardSeverity, b: HazardSeverity): HazardSeverity {
  return SEVERITY_ORDER.indexOf(a) >= SEVERITY_ORDER.indexOf(b) ? a : b;
}

/* -------------------------------------------------------------------------- */
/* Klasifikasi gempa (dipakai BMKG & USGS)                                    */
/* -------------------------------------------------------------------------- */

function classifyQuake(
  magnitude: number,
  hasTsunamiPotential: boolean,
): { severity: HazardSeverity; radiusKm: number } {
  let severity: HazardSeverity =
    magnitude >= 7 ? 'AWAS' : magnitude >= 6 ? 'SIAGA' : magnitude >= 5 ? 'WASPADA' : 'AMAN';
  if (hasTsunamiPotential) {
    severity = maxSeverity(severity, 'SIAGA');
  }
  const radiusKm = Math.round(
    Math.min(300, Math.max(5, Math.pow(10, 0.5 * magnitude - 1.2))),
  );
  return { severity, radiusKm };
}

function quakeAdvice(severity: HazardSeverity, hasTsunamiPotential: boolean): string {
  const tsunamiNote = hasTsunamiPotential
    ? ' Jika berada di pesisir, segera menuju tempat tinggi dan ikuti arahan resmi BMKG/BPBD.'
    : '';
  switch (severity) {
    case 'AWAS':
      return `Lindungi kepala (Drop, Cover, Hold On), setelah guncangan berhenti segera evakuasi ke area terbuka dan hindari bangunan rusak.${tsunamiNote}`;
    case 'SIAGA':
      return `Waspadai gempa susulan, periksa kondisi bangunan, dan siapkan tas siaga bencana.${tsunamiNote}`;
    case 'WASPADA':
      return `Tetap tenang, jauhi benda yang mudah jatuh, dan pantau informasi resmi BMKG.${tsunamiNote}`;
    default:
      return `Tidak diperlukan tindakan khusus. Tetap pantau informasi resmi BMKG.${tsunamiNote}`;
  }
}

/* -------------------------------------------------------------------------- */
/* BMKG                                                                       */
/* -------------------------------------------------------------------------- */

/** Parse string "lat,lng" milik BMKG (mis. "-6.50,106.20") menjadi [lng, lat]. */
function parseBmkgLatLngString(value: string): LngLat | null {
  const parts = value.split(',');
  if (parts.length !== 2) return null;
  const lat = Number.parseFloat(parts[0] ?? '');
  const lng = Number.parseFloat(parts[1] ?? '');
  return toLngLat(lat, lng);
}

/** Fallback: "5.12 LS" / "106.20 BT" -> nilai bertanda. */
function parseBmkgHemisphere(value: string, negativeSuffix: 'LS' | 'BB'): number | null {
  const numeric = Number.parseFloat(value);
  if (!Number.isFinite(numeric)) return null;
  return value.toUpperCase().includes(negativeSuffix) ? -Math.abs(numeric) : Math.abs(numeric);
}

function resolveBmkgCoordinates(raw: JsonRecord): LngLat | null {
  const combined = asString(raw.Coordinates);
  if (combined) {
    const parsed = parseBmkgLatLngString(combined);
    if (parsed) return parsed;
  }
  const lintang = asString(raw.Lintang);
  const bujur = asString(raw.Bujur);
  if (lintang && bujur) {
    const lat = parseBmkgHemisphere(lintang, 'LS');
    const lng = parseBmkgHemisphere(bujur, 'BB');
    if (lat !== null && lng !== null) return toLngLat(lat, lng);
  }
  return null;
}

function normalizeBmkgQuake(raw: unknown): UnifiedHazard | null {
  if (!isRecord(raw)) return null;

  const coordinates = resolveBmkgCoordinates(raw);
  const magnitude = asNumber(raw.Magnitude);
  if (!coordinates || magnitude === null) return null;

  const wilayah = asString(raw.Wilayah) ?? 'Wilayah tidak diketahui';
  const depthKm = asNumber(raw.Kedalaman);
  const potensi = asString(raw.Potensi) ?? 'Tidak ada informasi potensi';
  const dirasakan = asString(raw.Dirasakan);
  const hasTsunamiPotential = /berpotensi tsunami/i.test(potensi) && !/tidak/i.test(potensi);

  const dateTimeRaw = asString(raw.DateTime);
  const parsedTime = dateTimeRaw ? Date.parse(dateTimeRaw) : Number.NaN;
  const eventTime = Number.isFinite(parsedTime) ? parsedTime : Date.now();

  const { severity, radiusKm } = classifyQuake(magnitude, hasTsunamiPotential);
  const [lng, lat] = coordinates;

  const technicalDetail: Record<string, string | number> = {
    'Magnitudo': magnitude,
    'Kedalaman (km)': depthKm ?? 'N/A',
    'Wilayah': wilayah,
    'Potensi': potensi,
    'Koordinat (lat, lng)': `${lat.toFixed(2)}, ${lng.toFixed(2)}`,
    'Waktu kejadian (UTC)': new Date(eventTime).toISOString(),
  };
  if (dirasakan) {
    technicalDetail['Dirasakan'] = dirasakan;
  }

  return {
    id: `bmkg-${Math.round(eventTime / 1000)}-${lat.toFixed(2)}_${lng.toFixed(2)}`,
    source: 'BMKG',
    category: 'GEMPA',
    title: `Gempa M${magnitude.toFixed(1)} – ${wilayah}`,
    severity,
    radiusKm,
    coordinates,
    summary: `Gempa bumi magnitudo ${magnitude.toFixed(1)}${
      depthKm !== null ? ` pada kedalaman ${depthKm} km` : ''
    }. ${potensi}.`,
    advice: quakeAdvice(severity, hasTsunamiPotential),
    technicalDetail,
    updatedAt: new Date(eventTime).toISOString(),
  };
}

function extractBmkgEntries(payload: unknown): unknown[] {
  if (!isRecord(payload) || !isRecord(payload.Infogempa)) return [];
  const gempa = payload.Infogempa.gempa;
  if (Array.isArray(gempa)) return gempa as unknown[];
  return gempa ? [gempa] : [];
}

async function fetchBmkgHazards(): Promise<UnifiedHazard[]> {
  const results = await Promise.allSettled(BMKG_ENDPOINTS.map((url) => fetchJson(url)));

  const entries: unknown[] = [];
  const failures: string[] = [];
  for (const result of results) {
    if (result.status === 'fulfilled') {
      entries.push(...extractBmkgEntries(result.value));
    } else {
      failures.push(errorMessage(result.reason));
    }
  }

  if (failures.length === results.length) {
    throw new Error(`Semua endpoint BMKG gagal: ${failures.join('; ')}`);
  }

  const unique = new Map<string, UnifiedHazard>();
  for (const entry of entries) {
    const hazard = normalizeBmkgQuake(entry);
    if (hazard && !unique.has(hazard.id)) {
      unique.set(hazard.id, hazard);
    }
  }
  return Array.from(unique.values());
}

/* -------------------------------------------------------------------------- */
/* USGS                                                                       */
/* -------------------------------------------------------------------------- */

function normalizeUsgsFeature(raw: unknown): UnifiedHazard | null {
  if (!isRecord(raw) || !isRecord(raw.properties) || !isRecord(raw.geometry)) return null;

  const rawCoordinates = raw.geometry.coordinates;
  if (!Array.isArray(rawCoordinates)) return null;

  const lng = asNumber(rawCoordinates[0]);
  const lat = asNumber(rawCoordinates[1]);
  const depthKm = asNumber(rawCoordinates[2]);
  if (lng === null || lat === null) return null;

  const coordinates = toLngLat(lat, lng);
  if (!coordinates) return null;

  const props = raw.properties;
  const magnitude = asNumber(props.mag);
  const timeMs = asNumber(props.time);
  if (magnitude === null || timeMs === null) return null;

  const idRaw = asString(raw.id);
  const place = asString(props.place) ?? 'Indonesia dan sekitarnya';
  const hasTsunamiPotential = asNumber(props.tsunami) === 1;
  const magType = asString(props.magType);
  const url = asString(props.url);

  const { severity, radiusKm } = classifyQuake(magnitude, hasTsunamiPotential);

  const technicalDetail: Record<string, string | number> = {
    'Magnitudo': magnitude,
    'Kedalaman (km)': depthKm ?? 'N/A',
    'Lokasi': place,
    'Flag tsunami USGS': hasTsunamiPotential ? 'Ya' : 'Tidak',
    'Waktu kejadian (UTC)': new Date(timeMs).toISOString(),
  };
  if (magType) technicalDetail['Tipe magnitudo'] = magType;
  if (url) technicalDetail['Detail USGS'] = url;

  return {
    id: `usgs-${idRaw ?? `${Math.round(timeMs / 1000)}-${lat.toFixed(2)}_${lng.toFixed(2)}`}`,
    source: 'USGS',
    category: 'GEMPA',
    title: `Gempa M${magnitude.toFixed(1)} – ${place}`,
    severity,
    radiusKm,
    coordinates,
    summary: `Gempa bumi magnitudo ${magnitude.toFixed(1)}${
      depthKm !== null ? ` pada kedalaman ${depthKm.toFixed(0)} km` : ''
    } tercatat oleh USGS.`,
    advice: quakeAdvice(severity, hasTsunamiPotential),
    technicalDetail,
    updatedAt: new Date(timeMs).toISOString(),
  };
}

async function fetchUsgsHazards(): Promise<UnifiedHazard[]> {
  const payload = await fetchJson(buildUsgsUrl());
  if (!isRecord(payload) || !Array.isArray(payload.features)) {
    throw new Error('Format respons USGS tidak dikenali');
  }

  const unique = new Map<string, UnifiedHazard>();
  for (const feature of payload.features as unknown[]) {
    const hazard = normalizeUsgsFeature(feature);
    if (hazard && !unique.has(hazard.id)) {
      unique.set(hazard.id, hazard);
    }
  }
  return Array.from(unique.values());
}

/** Buang kejadian USGS yang kemungkinan besar sama dengan kejadian BMKG. */
function dropDuplicatesOf(primary: UnifiedHazard[], candidates: UnifiedHazard[]): UnifiedHazard[] {
  return candidates.filter(
    (candidate) =>
      !primary.some(
        (existing) =>
          Math.abs(Date.parse(existing.updatedAt) - Date.parse(candidate.updatedAt)) <=
            DEDUPE_WINDOW_MS &&
          haversineKm(existing.coordinates, candidate.coordinates) <= DEDUPE_DISTANCE_KM,
      ),
  );
}

/* -------------------------------------------------------------------------- */
/* Data mock (MAGMA_MOCK)                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Bangun poligon sektoral KRB arah selatan-tenggara (memodelkan bukaan kawah
 * dan alur sungai berhulu di puncak seperti Kali Gendol/Kuning/Boyong).
 */
function buildDirectionalKrbPolygon(
  center: LngLat,
  baseRadiusKm: number,
  southExtensionKm: number,
): Feature<Polygon> {
  const [lng0, lat0] = center;
  const kmPerDegLat = 110.574;
  const kmPerDegLng = 111.32 * Math.cos((lat0 * Math.PI) / 180);
  const steps = 48;
  const ring: LngLat[] = [];

  for (let i = 0; i < steps; i += 1) {
    const bearingRad = (2 * Math.PI * i) / steps; // 0 = Utara, PI = Selatan
    // Arah dominan Selatan-Tenggara (~165 derajat)
    const directionalWeight = Math.max(0, Math.cos(bearingRad - (165 * Math.PI) / 180));
    const radiusKm = baseRadiusKm + southExtensionKm * Math.pow(directionalWeight, 2.2);
    const dLng = (radiusKm * Math.sin(bearingRad)) / kmPerDegLng;
    const dLat = (radiusKm * Math.cos(bearingRad)) / kmPerDegLat;
    ring.push([Number((lng0 + dLng).toFixed(5)), Number((lat0 + dLat).toFixed(5))]);
  }
  if (ring[0]) {
    ring.push([...ring[0]]);
  }

  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [ring],
    },
  };
}

function buildMerapiKrbZones(): KrbZonePolygon[] {
  const merapiSummit: LngLat = [110.4457, -7.5407];
  return [
    {
      id: 'merapi-krb-1',
      level: 'KRB_I',
      label: 'KRB I – Potensi Lahar & Hujan Abu',
      description:
        'Kawasan berpotensi terlanda aliran lahar hujan di sepanjang lembah sungai berhulu di puncak serta hujan abu lebat.',
      geometry: buildDirectionalKrbPolygon(merapiSummit, 6, 12),
    },
    {
      id: 'merapi-krb-2',
      level: 'KRB_II',
      label: 'KRB II – Aliran Awan Panas & Lontaran Batu',
      description:
        'Kawasan berpotensi terlanda awan panas guguran, aliran lava, lontaran batu pijar, dan hujan abu lebat. Wajib siap mengungsi.',
      geometry: buildDirectionalKrbPolygon(merapiSummit, 4.5, 8.5),
    },
    {
      id: 'merapi-krb-3',
      level: 'KRB_III',
      label: 'KRB III – Zona Terlarang / Bahaya Tinggi',
      description:
        'Kawasan yang sering terlanda awan panas, aliran lava, guguran batu, dan gas beracun. Tidak direkomendasikan untuk hunian tetap.',
      geometry: buildDirectionalKrbPolygon(merapiSummit, 3, 4.5),
    },
  ];
}

function buildMockHazards(nowIso: string): UnifiedHazard[] {
  return [
    {
      id: 'mock-merapi-level-iii',
      source: 'MAGMA_MOCK',
      category: 'GUNUNG_API',
      title: 'Gunung Merapi – Level III (Siaga)',
      severity: 'SIAGA',
      radiusKm: 7,
      coordinates: [110.4457, -7.5407],
      summary:
        'Aktivitas guguran lava dan awan panas guguran meningkat. Potensi bahaya berada di sektor selatan–tenggara dalam radius 7 km dari puncak.',
      advice:
        'Jangan beraktivitas dalam radius 7 km dari puncak, siapkan masker dan kacamata pelindung, dan ikuti arahan BPBD serta PVMBG.',
      technicalDetail: {
        'Tingkat aktivitas': 'Level III (Siaga)',
        'Pos pengamatan': 'POS PGA Kaliurang & Babadan',
        'Radius bahaya (km)': 7,
        'Ketinggian puncak (mdpl)': 2930,
        'Potensi bahaya': 'Guguran lava, awan panas, lontaran material vulkanik',
        'Kegempaan 24 jam': '118 Guguran, 14 Fase Banyak, 3 Vulkanik Dangkal',
        'Rujukan': 'Data simulasi MAGMA Indonesia',
      },
      observationImageUrl: 'https://magma.vsi.esdm.go.id/img/ga/MER/MERAPI.jpg',
      observationCaption:
        'Gunung api terlihat jelas hingga tertutup kabut. Asap kawah utama berwarna putih dengan intensitas sedang tinggi sekitar 100 m dari puncak.',
      seismicSeries: [
        { label: '03 Des', count: 94 },
        { label: '04 Des', count: 108 },
        { label: '05 Des', count: 102 },
        { label: '06 Des', count: 121 },
        { label: '07 Des', count: 115 },
        { label: '08 Des', count: 129 },
        { label: '09 Des', count: 135 },
      ],
      krbZones: buildMerapiKrbZones(),
      updatedAt: nowIso,
    },
    {
      id: 'mock-bandung-selatan-gerakan-tanah',
      source: 'MAGMA_MOCK',
      category: 'GERAKAN_TANAH',
      title: 'Potensi Gerakan Tanah – Bandung Selatan',
      severity: 'WASPADA',
      radiusKm: 4,
      coordinates: [107.5043, -7.1861],
      summary:
        'Curah hujan tinggi meningkatkan potensi longsor di lereng curam wilayah Bandung Selatan, terutama sekitar Pangalengan dan Ciwidey.',
      advice:
        'Hindari area lereng curam dan tebing saat hujan deras, perhatikan retakan tanah atau mata air yang keruh, dan siapkan jalur evakuasi.',
      technicalDetail: {
        'Zona potensi': 'Menengah',
        'Radius bahaya (km)': 4,
        'Pemicu utama': 'Curah hujan tinggi',
        'Jenis gerakan tanah': 'Longsoran translasional dan aliran bahan rombakan',
        'Rujukan': 'Data simulasi MAGMA Indonesia',
      },
      updatedAt: nowIso,
    },
    {
      id: 'mock-selat-sunda-tsunami',
      source: 'MAGMA_MOCK',
      category: 'TSUNAMI',
      title: 'Peringatan Dini Tsunami – Selat Sunda',
      severity: 'WASPADA',
      radiusKm: 15,
      coordinates: [105.4231, -6.1021],
      summary:
        'Aktivitas vulkanik di sekitar Anak Krakatau dan potensi longsoran bawah laut memicu status waspada tsunami di pesisir Selat Sunda.',
      advice:
        'Warga pesisir perlu mengetahui jalur dan titik kumpul evakuasi. Jika air laut surut mendadak atau terjadi gempa kuat, segera menuju tempat tinggi.',
      technicalDetail: {
        'Sumber potensi': 'Aktivitas vulkanik dan longsoran bawah laut',
        'Radius waspada (km)': 15,
        'Perkiraan waktu tiba': '< 30 menit',
        'Wilayah terdampak': 'Pesisir Banten dan Lampung Selatan',
        'Rujukan': 'Data simulasi MAGMA Indonesia',
      },
      updatedAt: nowIso,
    },
  ];
}

/* -------------------------------------------------------------------------- */
/* Handler                                                                    */
/* -------------------------------------------------------------------------- */

function toSourceStatus(result: PromiseSettledResult<UnifiedHazard[]>): SourceStatus {
  return result.status === 'fulfilled'
    ? { ok: true, count: result.value.length }
    : { ok: false, count: 0, error: errorMessage(result.reason) };
}

function sortHazards(hazards: UnifiedHazard[]): UnifiedHazard[] {
  return [...hazards].sort((a, b) => {
    const severityDiff = SEVERITY_ORDER.indexOf(b.severity) - SEVERITY_ORDER.indexOf(a.severity);
    if (severityDiff !== 0) return severityDiff;
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });
}

async function getCachedHazardsPayload(): Promise<HazardsApiResponse> {
  'use cache';
  cacheLife('minutes');

  const generatedAt = new Date().toISOString();
  const [magmaResult, bmkgResult, usgsResult] = await Promise.allSettled([
    fetchMagmaHazards(),
    fetchBmkgHazards(),
    fetchUsgsHazards(),
  ]);

  const magmaHazards = magmaResult.status === 'fulfilled' ? magmaResult.value : [];
  const bmkgHazards = bmkgResult.status === 'fulfilled' ? bmkgResult.value : [];
  const usgsHazards =
    usgsResult.status === 'fulfilled' ? dropDuplicatesOf(bmkgHazards, usgsResult.value) : [];

  // Pasal 8 Ketentuan Teknis: jangan mencampur data simulasi apabila data resmi MAGMA API aktif
  const useMockFallback = magmaHazards.length === 0;
  const mockHazards = useMockFallback ? buildMockHazards(generatedAt) : [];

  const hazards = sortHazards([
    ...magmaHazards,
    ...bmkgHazards,
    ...usgsHazards,
    ...mockHazards,
  ]);

  return {
    hazards,
    meta: {
      generatedAt,
      sources: {
        MAGMA_API: toSourceStatus(magmaResult),
        BMKG: toSourceStatus(bmkgResult),
        USGS: toSourceStatus(usgsResult),
        MAGMA_MOCK: { ok: useMockFallback, count: mockHazards.length },
      },
    },
  };
}

export async function GET(): Promise<NextResponse> {
  const body = await getCachedHazardsPayload();
  return NextResponse.json(body, {
    status: 200,
    headers: { 'Cache-Control': 's-maxage=60, stale-while-revalidate=120' },
  });
}