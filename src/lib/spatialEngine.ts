import type { VolcanicAshPlumeData } from '@/types/hazard';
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

function normalizeBearing360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function toSignedBearing180(deg360: number): number {
  const norm = normalizeBearing360(deg360);
  return norm > 180 ? norm - 360 : norm;
}

function shortestAngularDiffDeg(aDeg: number, bDeg: number): number {
  const diff = Math.abs(normalizeBearing360(aDeg) - normalizeBearing360(bDeg));
  return diff > 180 ? 360 - diff : diff;
}

export function generateSafeZone(
  userCoords: [number, number],
  hazardCoords: [number, number],
  dangerRadiusKm: number,
  ashPlume?: VolcanicAshPlumeData,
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
    throw new Error('Gagal membuat cincin batas luar zona bahaya.');
  }

  const userDistanceKm = turf.distance(hazardPoint, userPoint, KM_OPTIONS);
  const rawRadialBearing = turf.bearing(hazardPoint, userPoint);
  const isUserInsideDangerZone = userDistanceKm <= dangerRadiusKm;

  let chosenBearing360 = normalizeBearing360(rawRadialBearing);
  let isDeflectedFromAshPlume = false;

  // Jika berada di dalam zona bahaya dan ada arah angin abu VONA, geser vektor menjauh ke tepi luar sektor abu
  if (isUserInsideDangerZone && ashPlume && Number.isFinite(ashPlume.bearingDeg)) {
    const ashAxis = normalizeBearing360(ashPlume.bearingDeg);
    const clearanceDeg = Math.min(85, ashPlume.spreadDeg / 2 + 15);
    if (shortestAngularDiffDeg(chosenBearing360, ashAxis) < clearanceDeg) {
      const flankClockwise = normalizeBearing360(ashAxis + clearanceDeg);
      const flankCounterClockwise = normalizeBearing360(ashAxis - clearanceDeg);
      const diffCw = shortestAngularDiffDeg(chosenBearing360, flankClockwise);
      const diffCcw = shortestAngularDiffDeg(chosenBearing360, flankCounterClockwise);
      chosenBearing360 = diffCw <= diffCcw ? flankClockwise : flankCounterClockwise;
      isDeflectedFromAshPlume = true;
    }
  }

  const escapeBearingDeg = toSignedBearing180(chosenBearing360);

  // Titik keluar terpendek tepat di batas luar radius bahaya (bukan pin tujuan sintetis)
  const boundaryExitPoint = turf.destination(
    hazardPoint,
    dangerRadiusKm + 0.15,
    escapeBearingDeg,
    KM_OPTIONS,
  );
  const boundaryExitCoords = positionToLngLat(boundaryExitPoint.geometry.coordinates);

  const escapeLine = isUserInsideDangerZone
    ? turf.lineString([effectiveUser, boundaryExitCoords])
    : turf.lineString([boundaryExitCoords, boundaryExitCoords]);
  const escapeDistanceKm = isUserInsideDangerZone
    ? roundKm(turf.length(escapeLine, KM_OPTIONS))
    : 0;

  return {
    dangerZone,
    safeZoneRing,
    safeTargetCoords: boundaryExitCoords,
    escapeLine,
    userDistanceKm: roundKm(userDistanceKm),
    isUserInsideDangerZone,
    escapeBearingDeg,
    escapeDistanceKm,
    isDeflectedFromAshPlume,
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
/* buildAshPlumeAnalysis (Vektor Arah Sebaran Abu VONA PVMBG)               */
/* -------------------------------------------------------------------------- */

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

  // Panjang vektor visual proporsional terhadap radius rekomendasi resmi gunung (bukan klaim jarak abu resmi PVMBG)
  const visualReachKm = Math.round(Math.max(12, Math.min(35, hazard.radiusKm * 3.5)) * 10) / 10;
  const coneGeometry = turf.sector(ventPoint, visualReachKm, bearing1, bearing2, {
    ...KM_OPTIONS,
    steps: 48,
  });

  const tipPoint = turf.destination(ventPoint, visualReachKm, plume.bearingDeg, KM_OPTIONS);
  const tipCoords = positionToLngLat(tipPoint.geometry.coordinates);
  const centerLine = turf.lineString([hazard.coordinates, tipCoords]);

  const zones: AshPlumeZone[] = [
    {
      id: 'NEAR',
      label: 'Vektor Arah Sebaran Abu VONA',
      rangeLabel: `Arah ${plume.directionLabelId} · Ilustrasi arah angin VONA`,
      impactSummary:
        'Ilustrasi arah angin berdasarkan data resmi VONA PVMBG (bukan batas jarak sebaran abu resmi).',
      geometry: coneGeometry,
    },
  ];

  let isUserInAshSector = false;
  let matchedZone: AshPlumeZone | null = null;
  let distanceFromVentKm = 0;

  if (referenceCoords && isValidLngLat(referenceCoords)) {
    const userPt = turf.point(referenceCoords);
    distanceFromVentKm = roundKm(turf.distance(ventPoint, userPt, KM_OPTIONS));
    if (turf.booleanPointInPolygon(userPt, coneGeometry)) {
      isUserInAshSector = true;
      matchedZone = zones[0] ?? null;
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
