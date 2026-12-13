import * as turf from '@turf/turf';
import type { Position } from 'geojson';
import {
  SEVERITY_ORDER,
  type HazardSeverity,
  type KrbLevel,
  type KrbMatch,
  type LngLat,
  type SafeZoneAnalysis,
  type UnifiedHazard,
  type UserRiskAnalysis,
  type AshPlumeAnalysis,
  type AshPlumeZone,
  type WatchlistEvaluation,
  type WatchlistItem,
} from '@/types/hazard';

/* -------------------------------------------------------------------------- */
/* Konstanta                                                                  */
/* -------------------------------------------------------------------------- */

/** Offset derajat jika posisi user identik dengan pusat bencana. */
const COINCIDENT_OFFSET_DEG = 0.001;
const COINCIDENT_EPSILON = 1e-9;
/** Lebar cincin zona aman di luar zona bahaya (km). */
const SAFE_RING_WIDTH_KM = 3;
/** Jarak tambahan titik evakuasi di luar batas (km). */
const SAFE_TARGET_MARGIN_KM = 2;
/** Zona penyangga: di luar radius hingga radius × faktor ini status turun satu tingkat. */
const BUFFER_FACTOR = 2;
const BUFFER_STEPS = 64;

const KM_OPTIONS = { units: 'kilometers' } as const;

/* -------------------------------------------------------------------------- */
/* Utilitas                                                                   */
/* -------------------------------------------------------------------------- */

function isValidLngLat(coords: readonly number[]): coords is LngLat {
  const lng = coords[0];
  const lat = coords[1];
  return (
    coords.length >= 2 &&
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

function assertLngLat(coords: readonly number[], label: string): void {
  if (!isValidLngLat(coords)) {
    throw new RangeError(
      `${label} tidak valid: harus [lng, lat] dengan lng ∈ [-180, 180] dan lat ∈ [-90, 90].`,
    );
  }
}

function positionToLngLat(position: Position): LngLat {
  const lng = position[0];
  const lat = position[1];
  if (typeof lng !== 'number' || typeof lat !== 'number') {
    throw new Error('Hasil Turf tidak memiliki koordinat yang valid.');
  }
  return [lng, lat];
}

function roundKm(value: number): number {
  return Math.round(value * 100) / 100;
}

function severityRank(severity: HazardSeverity): number {
  return SEVERITY_ORDER.indexOf(severity);
}

function lowerSeverity(severity: HazardSeverity): HazardSeverity {
  return SEVERITY_ORDER[Math.max(0, severityRank(severity) - 1)] ?? 'AMAN';
}

/**
 * Status efektif sebuah bencana bagi titik tertentu:
 * - di dalam radius: severity bencana,
 * - di zona penyangga (radius hingga radius × BUFFER_FACTOR): turun satu tingkat,
 * - di luar itu: AMAN.
 */
function effectiveSeverity(hazard: UnifiedHazard, distanceKm: number): HazardSeverity {
  if (distanceKm <= hazard.radiusKm) return hazard.severity;
  if (distanceKm <= hazard.radiusKm * BUFFER_FACTOR) return lowerSeverity(hazard.severity);
  return 'AMAN';
}

const KRB_PRIORITY: Record<KrbLevel, number> = {
  KRB_III: 3,
  KRB_II: 2,
  KRB_I: 1,
};

/**
 * Cek apakah koordinat titik berada di dalam poligon Kawasan Rawan Bencana (KRB)
 * menggunakan turf.booleanPointInPolygon. Mengembalikan zona tingkat tertinggi.
 */
export function detectKrbZone(
  pointCoords: [number, number],
  hazards: UnifiedHazard[],
): KrbMatch | null {
  assertLngLat(pointCoords, 'pointCoords');
  const point = turf.point(pointCoords);

  let bestMatch: KrbMatch | null = null;
  let bestPriority = 0;

  for (const hazard of hazards) {
    if (!hazard.krbZones || hazard.krbZones.length === 0) continue;

    for (const zone of hazard.krbZones) {
      const priority = KRB_PRIORITY[zone.level];
      if (priority <= bestPriority) continue;

      if (turf.booleanPointInPolygon(point, zone.geometry)) {
        bestPriority = priority;
        bestMatch = {
          hazardId: hazard.id,
          hazardTitle: hazard.title,
          level: zone.level,
          label: zone.label,
          description: zone.description,
        };
      }
    }
  }

  return bestMatch;
}

/* -------------------------------------------------------------------------- */
/* analyzeUserRisk                                                            */
/* -------------------------------------------------------------------------- */

export function analyzeUserRisk(
  userCoords: [number, number],
  hazards: UnifiedHazard[],
): UserRiskAnalysis {
  assertLngLat(userCoords, 'userCoords');

  const userPoint = turf.point(userCoords);

  let status: HazardSeverity = 'AMAN';
  let isInsideDangerZone = false;
  let nearestHazard: UnifiedHazard | null = null;
  let nearestDistanceKm = Number.POSITIVE_INFINITY;
  const affecting: Array<{ hazard: UnifiedHazard; severity: HazardSeverity; distanceKm: number }> =
    [];

  for (const hazard of hazards) {
    if (!isValidLngLat(hazard.coordinates) || !(hazard.radiusKm > 0)) continue;

    const distanceKm = turf.distance(userPoint, turf.point(hazard.coordinates), KM_OPTIONS);
    const severity = effectiveSeverity(hazard, distanceKm);

    if (distanceKm < nearestDistanceKm) {
      nearestDistanceKm = distanceKm;
      nearestHazard = hazard;
    }

    if (severity !== 'AMAN') {
      affecting.push({ hazard, severity, distanceKm });
      if (severityRank(severity) > severityRank(status)) {
        status = severity;
      }
      if (distanceKm <= hazard.radiusKm) {
        isInsideDangerZone = true;
      }
    }
  }

  affecting.sort((a, b) => {
    const diff = severityRank(b.severity) - severityRank(a.severity);
    return diff !== 0 ? diff : a.distanceKm - b.distanceKm;
  });

  const krbMatch = detectKrbZone(userCoords, hazards);

  return {
    status,
    nearestHazard,
    distanceKm: nearestHazard ? roundKm(nearestDistanceKm) : null,
    isInsideDangerZone,
    affectingHazards: affecting.map((entry) => entry.hazard),
    krbMatch,
  };
}

/* -------------------------------------------------------------------------- */
/* generateSafeZone                                                           */
/* -------------------------------------------------------------------------- */

export function generateSafeZone(
  userCoords: [number, number],
  hazardCoords: [number, number],
  dangerRadiusKm: number,
): SafeZoneAnalysis {
  assertLngLat(userCoords, 'userCoords');
  assertLngLat(hazardCoords, 'hazardCoords');
  if (!Number.isFinite(dangerRadiusKm) || dangerRadiusKm <= 0) {
    throw new RangeError('dangerRadiusKm harus berupa angka lebih besar dari 0.');
  }

  // Edge-case: user tepat di pusat bencana -> beri offset agar bearing/jarak stabil.
  const isCoincident =
    Math.abs(userCoords[0] - hazardCoords[0]) < COINCIDENT_EPSILON &&
    Math.abs(userCoords[1] - hazardCoords[1]) < COINCIDENT_EPSILON;

  const effectiveUser: LngLat = isCoincident
    ? [
        userCoords[0] + COINCIDENT_OFFSET_DEG,
        Math.min(90, userCoords[1] + COINCIDENT_OFFSET_DEG),
      ]
    : [userCoords[0], userCoords[1]];

  const hazardPoint = turf.point(hazardCoords);
  const userPoint = turf.point(effectiveUser);

  const dangerZone = turf.buffer(hazardPoint, dangerRadiusKm, {
    ...KM_OPTIONS,
    steps: BUFFER_STEPS,
  });
  const outerZone = turf.buffer(hazardPoint, dangerRadiusKm + SAFE_RING_WIDTH_KM, {
    ...KM_OPTIONS,
    steps: BUFFER_STEPS,
  });
  if (!dangerZone || !outerZone) {
    throw new Error('Gagal membuat buffer zona bahaya.');
  }

  const safeZoneRing = turf.difference(turf.featureCollection([outerZone, dangerZone]));
  if (!safeZoneRing) {
    throw new Error('Gagal membuat cincin zona aman.');
  }

  const userDistanceKm = turf.distance(hazardPoint, userPoint, KM_OPTIONS);
  const escapeBearingDeg = turf.bearing(hazardPoint, userPoint);
  const isUserInsideDangerZone = userDistanceKm <= dangerRadiusKm;

  // Titik aman selalu ditempatkan di cincin aman luar perimeter bencana tersebut
  const targetDistanceKm = dangerRadiusKm + SAFE_TARGET_MARGIN_KM;
  const targetPoint = turf.destination(hazardPoint, targetDistanceKm, escapeBearingDeg, KM_OPTIONS);
  const safeTargetCoords = positionToLngLat(targetPoint.geometry.coordinates);

  const boundaryPoint = turf.destination(hazardPoint, dangerRadiusKm, escapeBearingDeg, KM_OPTIONS);
  const boundaryCoords = positionToLngLat(boundaryPoint.geometry.coordinates);

  const escapeLine = isUserInsideDangerZone
    ? turf.lineString([effectiveUser, safeTargetCoords])
    : turf.lineString([boundaryCoords, safeTargetCoords]);
  const escapeDistanceKm = isUserInsideDangerZone
    ? roundKm(turf.length(escapeLine, KM_OPTIONS))
    : 0;

  return {
    dangerZone,
    safeZoneRing,
    safeTargetCoords,
    escapeLine,
    userDistanceKm: roundKm(userDistanceKm),
    isUserInsideDangerZone,
    escapeBearingDeg,
    escapeDistanceKm,
  };
}

/* -------------------------------------------------------------------------- */
/* evaluateWatchlist                                                          */
/* -------------------------------------------------------------------------- */

export function evaluateWatchlist(
  items: WatchlistItem[],
  hazards: UnifiedHazard[],
): WatchlistEvaluation[] {
  return items.map((item) => ({
    item,
    ...analyzeUserRisk(item.coordinates, hazards),
  }));
}

/* -------------------------------------------------------------------------- */
/* buildAshPlumeAnalysis (Sektor Sebaran Abu Vulkanik VONA)                   */
/* -------------------------------------------------------------------------- */

function buildSectorRing(
  center: ReturnType<typeof turf.point>,
  innerKm: number,
  outerKm: number,
  bearing1: number,
  bearing2: number,
) {
  const outerSector = turf.sector(center, outerKm, bearing1, bearing2, {
    ...KM_OPTIONS,
    steps: 48,
  });
  if (innerKm <= 0) return outerSector;
  const innerSector = turf.sector(center, innerKm, bearing1, bearing2, {
    ...KM_OPTIONS,
    steps: 48,
  });
  return turf.difference(turf.featureCollection([outerSector, innerSector])) ?? outerSector;
}

export function buildAshPlumeAnalysis(
  hazard: UnifiedHazard,
  referenceCoords?: [number, number] | null,
): AshPlumeAnalysis | null {
  if (hazard.category !== 'GUNUNG_API' || !hazard.ashPlume) return null;
  if (!isValidLngLat(hazard.coordinates)) return null;

  const plume = hazard.ashPlume;
  const ventPoint = turf.point(hazard.coordinates);
  const halfSpread = plume.spreadDeg / 2;
  const bearing1 = (plume.bearingDeg - halfSpread + 360) % 360;
  const bearing2 = (plume.bearingDeg + halfSpread + 360) % 360;

  const nearRadius = Math.max(5, Math.min(8, hazard.radiusKm + 1.5));
  const midRadius = Math.max(14, nearRadius + 8);
  const farRadius = Math.max(26, midRadius + 12);

  const nearPoly = buildSectorRing(ventPoint, 0, nearRadius, bearing1, bearing2);
  const midPoly = buildSectorRing(ventPoint, nearRadius, midRadius, bearing1, bearing2);
  const farPoly = buildSectorRing(ventPoint, midRadius, farRadius, bearing1, bearing2);

  const zones: AshPlumeZone[] = [
    {
      id: 'NEAR',
      label: 'Zona Inti Hujan Abu Tebal',
      rangeLabel: `0–${roundKm(nearRadius)} km dari kawah`,
      impactSummary: 'Potensi hujan abu pekat, pasir vulkanik, dan jarak pandang sangat terbatas.',
      geometry: nearPoly,
    },
    {
      id: 'MID',
      label: 'Zona Sebaran Abu Menengah',
      rangeLabel: `${roundKm(nearRadius)}–${roundKm(midRadius)} km dari kawah`,
      impactSummary: 'Potensi hujan abu signifikan; gunakan masker N95, kacamata pelindung, dan tutup penampungan air.',
      geometry: midPoly,
    },
    {
      id: 'FAR',
      label: 'Zona Terbawa Angin Lanjutan',
      rangeLabel: `${roundKm(midRadius)}–${roundKm(farRadius)} km dari kawah`,
      impactSummary: 'Sebaran abu halus mengikuti angin dominan VONA; waspadai gangguan pernapasan dan jalur penerbangan.',
      geometry: farPoly,
    },
  ];

  const tipPoint = turf.destination(ventPoint, farRadius, plume.bearingDeg, KM_OPTIONS);
  const tipCoords = positionToLngLat(tipPoint.geometry.coordinates);
  const centerLine = turf.lineString([hazard.coordinates, tipCoords]);

  let isUserInAshSector = false;
  let matchedZone: AshPlumeZone | null = null;
  let distanceFromVentKm = 0;

  if (referenceCoords && isValidLngLat(referenceCoords)) {
    const userPt = turf.point(referenceCoords);
    distanceFromVentKm = roundKm(turf.distance(ventPoint, userPt, KM_OPTIONS));
    for (const zone of zones) {
      if (turf.booleanPointInPolygon(userPt, zone.geometry)) {
        isUserInAshSector = true;
        matchedZone = zone;
        break;
      }
    }
  }

  return {
    plume,
    zones,
    centerLine,
    tipCoords,
    isUserInAshSector,
    matchedZone,
    distanceFromVentKm,
  };
}
