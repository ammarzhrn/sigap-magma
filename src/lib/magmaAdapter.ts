import { hasMagmaCredentials, magmaFetchAuth } from '@/lib/magmaClient';
import type {
  HazardSeverity,
  LngLat,
  UnifiedHazard,
} from '@/types/hazard';

if (typeof window !== 'undefined') {
  throw new Error('src/lib/magmaAdapter.ts hanya boleh dijalankan di server.');
}

const REQUEST_SPACING_MS = 200;
const VOLCANO_CACHE_SECONDS = 60;
const REPORT_CACHE_SECONDS = 120;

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
    const parsed = Number.parseFloat(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toLngLat(lat: number, lng: number): LngLat | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return [lng, lat];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripHtmlAndEntities(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&deg;/gi, '°')
    .replace(/&ndash;|&mdash;/gi, '–')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function extractArrayPayload(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (isRecord(payload)) {
    if (Array.isArray(payload.data)) return payload.data;
    if (isRecord(payload.data) && Array.isArray(payload.data.data)) {
      return payload.data.data;
    }
  }
  return [];
}

function parseWibTimestamp(dateStr: string | null): string {
  if (!dateStr) return new Date().toISOString();
  const trimmed = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(`${trimmed}T00:00:00+07:00`);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
  }
  const normalized = trimmed.replace(' ', 'T');
  const withTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}+07:00`;
  const parsed = Date.parse(withTz);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
}

/* -------------------------------------------------------------------------- */
/* Gunung Api (VAR + VEN + VONA)                                              */
/* -------------------------------------------------------------------------- */

function mapVolcanoStatus(statusNum: number): {
  severity: HazardSeverity;
  officialLabel: string;
} {
  switch (statusNum) {
    case 4:
      return { severity: 'AWAS', officialLabel: 'Level IV (Awas)' };
    case 3:
      return { severity: 'SIAGA', officialLabel: 'Level III (Siaga)' };
    case 2:
      return { severity: 'WASPADA', officialLabel: 'Level II (Waspada)' };
    default:
      return { severity: 'AMAN', officialLabel: 'Level I (Normal)' };
  }
}

function extractExclusionRadiusKm(recommendation: string, statusNum: number): number {
  const matches = Array.from(
    recommendation.matchAll(/(?:radius|sejauh|jarak)\s+(\d+(?:[.,]\d+)?)\s*km/gi),
  );
  const values = matches
    .map((m) => Number.parseFloat((m[1] ?? '').replace(',', '.')))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 40);

  if (values.length > 0) {
    return Math.max(...values);
  }
  if (statusNum >= 4) return 8;
  if (statusNum === 3) return 5;
  return 3;
}

interface ParsedVen {
  volcanoCode: string;
  isoDatetime: string;
  visualDesc: string | null;
  photoUrl: string | null;
  recommendation: string | null;
  activityLabel: string | null;
}

function parseVenEntry(raw: unknown): ParsedVen | null {
  if (!isRecord(raw)) return null;
  const volcanoCode = asString(raw.code_ga);
  if (!volcanoCode) return null;

  const deskripsi = isRecord(raw.deskripsi) ? raw.deskripsi : null;
  const visualDesc = deskripsi ? asString(deskripsi.visual) : null;
  const isoRaw = asString(raw.iso_datetime) ?? asString(raw.local_datetime);

  return {
    volcanoCode,
    isoDatetime: parseWibTimestamp(isoRaw),
    visualDesc: visualDesc ? stripHtmlAndEntities(visualDesc) : null,
    photoUrl: asString(raw.foto),
    recommendation: asString(raw.rekomendasi) ? stripHtmlAndEntities(String(raw.rekomendasi)) : null,
    activityLabel: asString(raw.tingkat_aktivitas),
  };
}

function parseVonaAshDirection(rawText: string | null): {
  bearingDeg: number;
  spreadDeg: number;
  directionLabelId: string;
} | null {
  if (!rawText) return null;
  const cleaned = rawText.toLowerCase();

  // Tangkap pola arah bergerak "moving to ..." atau "drift(ing) to ..." atau Bahasa Indonesia
  const movingMatch = cleaned.match(
    /(?:moving|drift(?:ing)?|bergerak|mengarah|ke arah)\s+(?:towards?\s+|to\s+)?([a-z\s\-–/]+)/i,
  );
  const targetPhrase = (movingMatch ? movingMatch[1] : cleaned)
    .replace(/[^a-z\s\-–/]/g, ' ')
    .trim();

  const COMPASS_MAP: Array<{ pattern: RegExp; deg: number; label: string }> = [
    { pattern: /\b(?:north[-\s]?northeast|nne|utara[-\s]?timur laut)\b/, deg: 22.5, label: 'Utara – Timur Laut' },
    { pattern: /\b(?:east[-\s]?northeast|ene|timur[-\s]?timur laut)\b/, deg: 67.5, label: 'Timur – Timur Laut' },
    { pattern: /\b(?:east[-\s]?southeast|ese|timur[-\s]?tenggara)\b/, deg: 112.5, label: 'Timur – Tenggara' },
    { pattern: /\b(?:south[-\s]?southeast|sse|selatan[-\s]?tenggara)\b/, deg: 157.5, label: 'Selatan – Tenggara' },
    { pattern: /\b(?:south[-\s]?southwest|ssw|selatan[-\s]?barat daya)\b/, deg: 202.5, label: 'Selatan – Barat Daya' },
    { pattern: /\b(?:west[-\s]?southwest|wsw|barat[-\s]?barat daya)\b/, deg: 247.5, label: 'Barat – Barat Daya' },
    { pattern: /\b(?:west[-\s]?northwest|wnw|barat[-\s]?barat laut)\b/, deg: 292.5, label: 'Barat – Barat Laut' },
    { pattern: /\b(?:north[-\s]?northwest|nnw|utara[-\s]?barat laut)\b/, deg: 337.5, label: 'Utara – Barat Laut' },
    { pattern: /\b(?:northeast|ne|timur laut)\b/, deg: 45, label: 'Timur Laut' },
    { pattern: /\b(?:southeast|se|tenggara)\b/, deg: 135, label: 'Tenggara' },
    { pattern: /\b(?:southwest|sw|barat daya)\b/, deg: 225, label: 'Barat Daya' },
    { pattern: /\b(?:northwest|nw|barat laut)\b/, deg: 315, label: 'Barat Laut' },
    { pattern: /\b(?:north|utara)\b/, deg: 0, label: 'Utara' },
    { pattern: /\b(?:east|timur)\b/, deg: 90, label: 'Timur' },
    { pattern: /\b(?:south|selatan)\b/, deg: 180, label: 'Selatan' },
    { pattern: /\b(?:west|barat)\b/, deg: 270, label: 'Barat' },
  ];

  const matched: Array<{ deg: number; label: string }> = [];
  for (const item of COMPASS_MAP) {
    if (item.pattern.test(targetPhrase)) {
      matched.push({ deg: item.deg, label: item.label });
    }
  }

  if (matched.length === 0) return null;

  if (matched.length === 1) {
    return {
      bearingDeg: matched[0].deg,
      spreadDeg: 44,
      directionLabelId: matched[0].label,
    };
  }

  // Jika VONA menyebut dua sektor (mis. "west and northwest"), hitung rata-rata vektor lingkaran
  let sinSum = 0;
  let cosSum = 0;
  for (const m of matched) {
    const rad = (m.deg * Math.PI) / 180;
    sinSum += Math.sin(rad);
    cosSum += Math.cos(rad);
  }
  const avgDeg = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;
  const uniqueLabels = Array.from(new Set(matched.map((m) => m.label)));
  return {
    bearingDeg: Math.round(avgDeg * 10) / 10,
    spreadDeg: 58,
    directionLabelId: uniqueLabels.slice(0, 2).join(' – '),
  };
}

interface ParsedVona {
  volcanoCode: string;
  noticeNumber: string | null;
  colorCode: string | null;
  ashHeightAsl: number | null;
  ashDirection: string | null;
  description: string | null;
  issuedIso: string;
}

function parseVonaEntry(raw: unknown): ParsedVona | null {
  if (!isRecord(raw)) return null;
  const volcanoInfo = isRecord(raw.volcano_information) ? raw.volcano_information : null;
  const volcanoCode = asString(raw.code_id) ?? (volcanoInfo ? asString(volcanoInfo.code) : null);
  if (!volcanoCode) return null;

  return {
    volcanoCode,
    noticeNumber: asString(raw.noticenumber),
    colorCode: asString(raw.cu_code),
    ashHeightAsl: asNumber(raw.vch_asl),
    ashDirection: asString(raw.vch_other),
    description: asString(raw.description) ? stripHtmlAndEntities(String(raw.description)) : null,
    issuedIso: parseWibTimestamp(asString(raw.issued_utc) ?? asString(raw.issued)),
  };
}

function normalizeVolcanoVar(
  raw: unknown,
  latestVenByCode: Map<string, ParsedVen>,
  latestVonaByCode: Map<string, ParsedVona>,
): UnifiedHazard | null {
  if (!isRecord(raw) || !isRecord(raw.gunung_api)) return null;

  const ga = raw.gunung_api;
  const code = asString(ga.code);
  const nama = asString(ga.nama);
  const statusNum = asNumber(ga.status) ?? 1;

  // Tampilkan gunung api berstatus aktif (Level II Waspada, Level III Siaga, Level IV Awas)
  if (!code || !nama || statusNum < 2) return null;

  const coordObj = isRecord(ga.koordinat) ? ga.koordinat : null;
  const lat = coordObj ? asNumber(coordObj.latitude) : null;
  const lng = coordObj ? asNumber(coordObj.longitude) : null;
  if (lat === null || lng === null) return null;

  const coordinates = toLngLat(lat, lng);
  if (!coordinates) return null;

  const elevation = asNumber(ga.elevation);
  const gaDesc = asString(ga.deskripsi) ? stripHtmlAndEntities(String(ga.deskripsi)) : '';
  const laporan = isRecord(raw.laporan_terakhir) ? raw.laporan_terakhir : null;

  const visualObj = laporan && isRecord(laporan.visual) ? laporan.visual : null;
  const klimatologiObj = laporan && isRecord(laporan.klimatologi) ? laporan.klimatologi : null;
  const gempaObj = laporan && isRecord(laporan.gempa) ? laporan.gempa : null;

  const visualText = visualObj ? stripHtmlAndEntities(String(visualObj.deskripsi ?? '')) : '';
  const visualPhoto = visualObj ? asString(visualObj.foto) : null;
  const climateText = klimatologiObj ? stripHtmlAndEntities(String(klimatologiObj.deskripsi ?? '')) : '';
  const rawQuakeList = gempaObj && Array.isArray(gempaObj.deskripsi) ? gempaObj.deskripsi : [];
  const quakeSummary = rawQuakeList
    .map((entry) => stripHtmlAndEntities(String(entry)))
    .filter(Boolean)
    .slice(0, 3)
    .join(' · ');

  const varRecommendation = laporan ? stripHtmlAndEntities(String(laporan.rekomendasi ?? '')) : '';
  const ven = latestVenByCode.get(code) ?? null;
  const vona = latestVonaByCode.get(code) ?? null;

  const { severity, officialLabel } = mapVolcanoStatus(statusNum);
  const activeActivityLabel = ven?.activityLabel || officialLabel;
  const activeRecommendation =
    (ven?.recommendation && ven.recommendation.length > 20 ? ven.recommendation : varRecommendation) ||
    'Ikuti rekomendasi resmi PVMBG dan jangan memasuki radius bahaya yang ditetapkan.';
  const radiusKm = extractExclusionRadiusKm(activeRecommendation, statusNum);

  const reportDate = laporan ? asString(laporan.tanggal) : null;
  const updatedAt = ven?.isoDatetime ?? parseWibTimestamp(reportDate);

  const technicalDetail: Record<string, string | number> = {
    'Kode Gunung Api': code,
    'Tingkat Aktivitas': activeActivityLabel,
    'Radius Rekomendasi (km)': radiusKm,
  };
  if (elevation !== null) technicalDetail['Ketinggian Puncak (mdpl)'] = Math.round(elevation);
  if (laporan && asString(laporan.noticenumber)) {
    technicalDetail['Nomor Laporan VAR'] = String(laporan.noticenumber);
  }
  if (laporan && asString(laporan.dibuat_oleh)) {
    technicalDetail['Pengamat POS PGA'] = String(laporan.dibuat_oleh);
  }
  if (vona?.colorCode) {
    technicalDetail['Kode Warna VONA'] = vona.colorCode;
  }
  if (vona?.ashHeightAsl !== null && vona?.ashHeightAsl !== undefined && vona.ashHeightAsl > 0) {
    technicalDetail['Tinggi Kolom Abu (mdpl)'] = vona.ashHeightAsl;
  }
  if (vona?.ashDirection) {
    technicalDetail['Arah Sebaran Abu'] = vona.ashDirection;
  }
  const parsedAsh = vona ? parseVonaAshDirection(vona.ashDirection) : null;
  if (quakeSummary) {
    technicalDetail['Kegempaan Vulkanik'] = quakeSummary;
  }
  if (climateText) {
    technicalDetail['Klimatologi Puncak'] = climateText;
  }
  technicalDetail['Sumber Resmi'] = 'MAGMA Indonesia, PVMBG';

  const summaryParts = [
    ven?.visualDesc,
    visualText,
    gaDesc,
  ].filter((part): part is string => Boolean(part && part.trim() !== ''));

  return {
    id: `magma-volcano-${code.toLowerCase()}`,
    source: 'MAGMA_API',
    category: 'GUNUNG_API',
    title: `Gunung ${nama} – ${activeActivityLabel}`,
    severity,
    radiusKm,
    coordinates,
    summary: summaryParts[0] ?? `Status aktivitas Gunung ${nama} berada pada ${activeActivityLabel}.`,
    advice: activeRecommendation,
    technicalDetail,
    observationImageUrl: ven?.photoUrl ?? visualPhoto ?? undefined,
    observationCaption: visualText || ven?.visualDesc || undefined,
    ashPlume:
      vona && parsedAsh
        ? {
            rawDirectionText: vona.ashDirection ?? parsedAsh.directionLabelId,
            directionLabelId: parsedAsh.directionLabelId,
            bearingDeg: parsedAsh.bearingDeg,
            spreadDeg: parsedAsh.spreadDeg,
            ashHeightAsl:
              vona.ashHeightAsl !== null && vona.ashHeightAsl > 0 ? vona.ashHeightAsl : undefined,
            colorCode: vona.colorCode ?? undefined,
            noticeNumber: vona.noticeNumber ?? undefined,
            issuedAt: vona.issuedIso,
          }
        : undefined,
    updatedAt,
  };
}

/* -------------------------------------------------------------------------- */
/* Gerakan Tanah (Ground Movement)                                            */
/* -------------------------------------------------------------------------- */

function normalizeGroundMovement(raw: unknown): UnifiedHazard | null {
  if (!isRecord(raw)) return null;
  const id = asString(raw.id);
  const judul = asString(raw.judul);
  const lat = asNumber(raw.latitude);
  const lng = asNumber(raw.longitude);
  if (!id || !judul || lat === null || lng === null) return null;

  const coordinates = toLngLat(lat, lng);
  if (!coordinates) return null;

  const prov = asString(raw.provinsi) ?? '';
  const kab = asString(raw.kabupaten_kota) ?? '';
  const kec = asString(raw.kecamatan) ?? '';
  const kel = asString(raw.kelurahan) ?? '';

  const deskripsi = raw.deskripsi ? stripHtmlAndEntities(String(raw.deskripsi)) : '';
  const kerentanan = raw.kerentanan ? stripHtmlAndEntities(String(raw.kerentanan)) : '';
  const rekomendasi = raw.rekomendasi ? stripHtmlAndEntities(String(raw.rekomendasi)) : '';
  const pelapor = asString(raw.pelapor);
  const isoDatetime = asString(raw.iso_datetime) ?? asString(raw.local_datetime);

  const combinedText = `${judul} ${kerentanan}`.toLowerCase();
  const isHighRisk =
    /tinggi|bencana gerakan tanah|longsor/i.test(combinedText) &&
    !/pemeriksaan lahan relokasi/i.test(judul);
  const severity: HazardSeverity = isHighRisk ? 'SIAGA' : 'WASPADA';

  const areaLabel = [kec, kab, prov].filter(Boolean).join(', ') || 'Indonesia';
  const technicalDetail: Record<string, string | number> = {
    'Wilayah': areaLabel,
    'Koordinat (lat, lng)': `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
  };
  if (kel) technicalDetail['Kelurahan/Desa'] = kel;
  if (pelapor) technicalDetail['Tim Penyelidik PVMBG'] = pelapor;
  if (kerentanan) technicalDetail['Zona Kerentanan'] = kerentanan.slice(0, 220);
  technicalDetail['Sumber Resmi'] = 'MAGMA Indonesia, PVMBG';

  return {
    id: `magma-gm-${id}`,
    source: 'MAGMA_API',
    category: 'GERAKAN_TANAH',
    title: stripHtmlAndEntities(judul),
    severity,
    radiusKm: 3,
    coordinates,
    summary:
      deskripsi.slice(0, 320) ||
      `Tanggapan kejadian dan kajian kerentanan gerakan tanah oleh PVMBG di ${areaLabel}.`,
    advice:
      rekomendasi.slice(0, 360) ||
      'Waspadai retakan tanah dan aliran air keruh pada lereng curam saat hujan deras. Ikuti rekomendasi teknis PVMBG dan BPBD setempat.',
    technicalDetail,
    observationImageUrl: asString(raw.thumbnail) ?? undefined,
    updatedAt: parseWibTimestamp(isoDatetime),
  };
}

/* -------------------------------------------------------------------------- */
/* Kajian Geologi Gempa Bumi & Tsunami                                        */
/* -------------------------------------------------------------------------- */

function parseEarthquakeDescription(text: string): {
  coordinates: LngLat | null;
  magnitude: number | null;
  depthKm: number | null;
} {
  // Pola resmi PVMBG: "koordinat 7,08 LS – 130,07 BT" atau "4,4 LS - 132,49 BT"
  const coordMatch = text.match(
    /koordinat\s+(\d+(?:[.,]\d+)?)\s*(LS|LU)\s*[–—-]\s*(\d+(?:[.,]\d+)?)\s*(BT|BB)/i,
  );
  let coordinates: LngLat | null = null;
  if (coordMatch) {
    const rawLat = Number.parseFloat((coordMatch[1] ?? '').replace(',', '.'));
    const latHem = (coordMatch[2] ?? '').toUpperCase();
    const rawLng = Number.parseFloat((coordMatch[3] ?? '').replace(',', '.'));
    const lngHem = (coordMatch[4] ?? '').toUpperCase();
    const lat = latHem === 'LS' ? -Math.abs(rawLat) : Math.abs(rawLat);
    const lng = lngHem === 'BB' ? -Math.abs(rawLng) : Math.abs(rawLng);
    coordinates = toLngLat(lat, lng);
  }

  const magMatch = text.match(/magnitudo\s+M\s*(\d+(?:[.,]\d+)?)/i);
  const magnitude = magMatch
    ? Number.parseFloat((magMatch[1] ?? '').replace(',', '.'))
    : null;

  const depthMatch = text.match(/kedalaman\s+(?:hiposenter\s+)?(\d+(?:[.,]\d+)?)\s*km/i);
  const depthKm = depthMatch
    ? Number.parseFloat((depthMatch[1] ?? '').replace(',', '.'))
    : null;

  return {
    coordinates,
    magnitude: magnitude !== null && Number.isFinite(magnitude) ? magnitude : null,
    depthKm: depthKm !== null && Number.isFinite(depthKm) ? depthKm : null,
  };
}

function normalizeEarthquakeStudy(raw: unknown): UnifiedHazard | null {
  if (!isRecord(raw)) return null;
  const id = asString(raw.id);
  const judul = asString(raw.judul);
  const deskripsiRaw = asString(raw.deskripsi);
  if (!id || !judul) return null;

  const deskripsi = deskripsiRaw ? stripHtmlAndEntities(deskripsiRaw) : '';
  const rekomendasi = raw.rekomendasi ? stripHtmlAndEntities(String(raw.rekomendasi)) : '';
  const parsedFromText = deskripsi ? parseEarthquakeDescription(deskripsi) : { coordinates: null, magnitude: null, depthKm: null };

  const nativeLat = asNumber(raw.latitude);
  const nativeLng = asNumber(raw.longitude);
  const coordinates =
    nativeLat !== null && nativeLng !== null
      ? toLngLat(nativeLat, nativeLng)
      : parsedFromText.coordinates;
  if (!coordinates) return null;

  const magnitude = asNumber(raw.magnitude) ?? parsedFromText.magnitude;
  const depthKm = asNumber(raw.kedalaman) ?? parsedFromText.depthKm;
  const magValue = magnitude ?? 5.0;

  const tsunamiRaw = raw.berpotensi_tsunami;
  const hasTsunami =
    tsunamiRaw === true ||
    tsunamiRaw === 1 ||
    (typeof tsunamiRaw === 'string' && /^(1|true|ya|berpotensi)/i.test(tsunamiRaw.trim())) ||
    (/berpotensi tsunami/i.test(`${judul} ${deskripsi}`) && !/tidak berpotensi tsunami/i.test(deskripsi));

  const severity: HazardSeverity =
    magValue >= 7 ? 'AWAS' : magValue >= 6 || hasTsunami ? 'SIAGA' : 'WASPADA';
  const radiusKm = Math.round(
    Math.min(250, Math.max(10, Math.pow(10, 0.5 * magValue - 1.2))),
  );

  const [lng, lat] = coordinates;
  const nearestCity = asString(raw.kota_terdekat) ?? asString(raw.lokasi);
  const intensity = asString(raw.intensitas);
  const zoneLabel = asString(raw.zone);

  const technicalDetail: Record<string, string | number> = {
    'Magnitudo (BMKG/PVMBG)': magnitude !== null ? `M ${magnitude.toFixed(1)}` : 'N/A',
    'Kedalaman Hiposenter (km)': depthKm ?? 'N/A',
    'Episenter (lat, lng)': `${lat.toFixed(2)}, ${lng.toFixed(2)}`,
    'Potensi Tsunami': hasTsunami ? 'Berpotensi Tsunami' : 'Tidak Berpotensi Tsunami',
  };
  if (nearestCity) technicalDetail['Wilayah Terdekat'] = nearestCity;
  if (intensity) technicalDetail['Intensitas (MMI)'] = intensity;
  if (zoneLabel) technicalDetail['Zona Tektonik'] = zoneLabel;
  technicalDetail['Sumber Resmi'] = 'MAGMA Indonesia, PVMBG';

  return {
    id: `magma-eq-${id}`,
    source: 'MAGMA_API',
    category: 'GEMPA',
    title: stripHtmlAndEntities(judul),
    severity,
    radiusKm,
    coordinates,
    summary:
      deskripsi.slice(0, 340) ||
      `Kajian geologi kejadian gempabumi ${nearestCity ? `di sekitar ${nearestCity}` : ''} oleh PVMBG.`,
    advice:
      rekomendasi.slice(0, 360) ||
      'Periksa kondisi struktur bangunan pascaguncangan, waspadai gempa susulan, dan ikuti arahan PVMBG serta BPBD setempat.',
    technicalDetail,
    observationImageUrl: asString(raw.thumbnail) ?? undefined,
    updatedAt: parseWibTimestamp(asString(raw.updated_at) ?? asString(raw.local_datetime) ?? asString(raw.date)),
  };
}

/* -------------------------------------------------------------------------- */
/* Orkestrator Fetch Sekuensial (Anti-Burst WAF)                              */
/* -------------------------------------------------------------------------- */

export async function fetchMagmaHazards(): Promise<UnifiedHazard[]> {
  if (!hasMagmaCredentials()) {
    throw new Error('Kredensial MAGMA_APP_ID / MAGMA_SECRET_KEY belum tersedia.');
  }

  // 1. Gunung Api: VAR (wajib), VEN & VONA (opsional untuk pengayaan data)
  const varRaw = await magmaFetchAuth<unknown>('/api/v2/volcano/var', {
    revalidateSeconds: VOLCANO_CACHE_SECONDS,
  });

  await sleep(REQUEST_SPACING_MS);
  const venSettled = await Promise.allSettled([
    magmaFetchAuth<unknown>('/api/v2/volcano/ven', {
      query: { page: 1 },
      revalidateSeconds: VOLCANO_CACHE_SECONDS,
    }),
  ]);

  await sleep(REQUEST_SPACING_MS);
  const vonaSettled = await Promise.allSettled([
    magmaFetchAuth<unknown>('/api/v2/volcano/vona', {
      revalidateSeconds: VOLCANO_CACHE_SECONDS,
    }),
  ]);

  const latestVenByCode = new Map<string, ParsedVen>();
  if (venSettled[0]?.status === 'fulfilled') {
    for (const item of extractArrayPayload(venSettled[0].value)) {
      const parsed = parseVenEntry(item);
      if (parsed && !latestVenByCode.has(parsed.volcanoCode)) {
        latestVenByCode.set(parsed.volcanoCode, parsed);
      }
    }
  }

  const latestVonaByCode = new Map<string, ParsedVona>();
  if (vonaSettled[0]?.status === 'fulfilled') {
    for (const item of extractArrayPayload(vonaSettled[0].value)) {
      const parsed = parseVonaEntry(item);
      if (parsed && !latestVonaByCode.has(parsed.volcanoCode)) {
        latestVonaByCode.set(parsed.volcanoCode, parsed);
      }
    }
  }

  const volcanoHazards: UnifiedHazard[] = [];
  for (const item of extractArrayPayload(varRaw)) {
    const normalized = normalizeVolcanoVar(item, latestVenByCode, latestVonaByCode);
    if (normalized) {
      volcanoHazards.push(normalized);
    }
  }

  // 2. Gerakan Tanah & Kajian Geologi Gempa Bumi (berurutan agar tidak memicu WAF)
  await sleep(REQUEST_SPACING_MS);
  const [gmSettled] = await Promise.allSettled([
    magmaFetchAuth<unknown>('/api/v2/ground-movement', {
      query: { page: 1 },
      revalidateSeconds: REPORT_CACHE_SECONDS,
    }),
  ]);

  const groundMovementHazards: UnifiedHazard[] = [];
  if (gmSettled.status === 'fulfilled') {
    for (const item of extractArrayPayload(gmSettled.value).slice(0, 10)) {
      const normalized = normalizeGroundMovement(item);
      if (normalized) {
        groundMovementHazards.push(normalized);
      }
    }
  }

  await sleep(REQUEST_SPACING_MS);
  const [eqSettled] = await Promise.allSettled([
    magmaFetchAuth<unknown>('/api/v2/earthquake-tsunami', {
      query: { page: 1 },
      revalidateSeconds: REPORT_CACHE_SECONDS,
    }),
  ]);

  const eqHazards: UnifiedHazard[] = [];
  if (eqSettled.status === 'fulfilled') {
    for (const item of extractArrayPayload(eqSettled.value).slice(0, 8)) {
      const normalized = normalizeEarthquakeStudy(item);
      if (normalized) {
        eqHazards.push(normalized);
      }
    }
  }

  return [...volcanoHazards, ...groundMovementHazards, ...eqHazards];
}
