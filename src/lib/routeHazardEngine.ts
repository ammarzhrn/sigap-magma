import * as turf from '@turf/turf';
import type { Feature, LineString, MultiPolygon, Polygon } from 'geojson';

import { buildAshPlumeAnalysis } from '@/lib/spatialEngine';
import {
  SEVERITY_ORDER,
  type HazardSeverity,
  type LngLat,
  type RouteEndpoint,
  type RouteHazardHit,
  type RouteHazardHitType,
  type RouteKrbZoneHit,
  type RouteSafetyAnalysis,
  type UnifiedHazard,
} from '@/types/hazard';

const KM_OPTIONS = { units: 'kilometers' } as const;
const BUFFER_STEPS = 64;
const LENGTH_EPSILON_KM = 1e-9;

const HIT_TYPE_ORDER: readonly RouteHazardHitType[] = [
  'HAZARD_RADIUS',
  'KRB_ZONE',
  'VONA_DIRECTION_CORRIDOR',
];

/** Geometri area dampak yang akan dibandingkan dengan geometri rute. */
type ImpactGeometry = Feature<Polygon | MultiPolygon>;

interface RouteImpactZone {
  hazard: UnifiedHazard;
  type: RouteHazardHitType;
  geometry: ImpactGeometry;
  krbZone?: RouteKrbZoneHit;
}

interface HazardAccumulator {
  hazard: UnifiedHazard;
  hitTypes: Set<RouteHazardHitType>;
  krbZones: Map<string, RouteKrbZoneHit>;
  intersectedLengthKm: number;
  entryPoint?: LngLat;
  entryPointOffsetKm: number;
}

export interface RouteHazardAnalysisOptions {
  /** Durasi dari routing engine. Null jika tidak tersedia. */
  durationMinutes?: number | null;
  /** Jarak maksimum snapping endpoint terhadap geometri rute (km). Default 0. */
  /** Koordinat waypoint jalan hasil snapping routing provider. */
  originSnapCoordinates?: LngLat;
  destinationSnapCoordinates?: LngLat;
  /** Toleransi geometri terhadap waypoint hasil snapping (km). Default 0. */
  originToleranceKm?: number;
  destinationToleranceKm?: number;
  /** Wajib dinyatakan pemanggil agar garis lurus tidak disamarkan sebagai rute jalan. */
  isFallbackStraightLine: boolean;
}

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

function assertEndpoint(endpoint: RouteEndpoint, label: string): void {
  if (!endpoint.label.trim()) {
    throw new RangeError(`${label}.label tidak boleh kosong.`);
  }

  if (!isValidLngLat(endpoint.coordinates)) {
    throw new RangeError(`${label}.coordinates harus berupa [lng, lat] yang valid.`);
  }
}

function assertRouteGeometry(route: Feature<LineString>): void {
  if (!route || route.type !== 'Feature' || !route.geometry) {
    throw new TypeError('Geometri rute harus berupa Feature LineString yang valid.');
  }

  if (route.geometry.type !== 'LineString') {
    throw new TypeError('Geometri rute harus berupa LineString.');
  }

  const coordinates = route.geometry.coordinates;

  if (coordinates.length < 2) {
    throw new RangeError('LineString rute minimal harus mempunyai dua koordinat.');
  }

  coordinates.forEach((coordinate, index) => {
    if (!isValidLngLat(coordinate)) {
      throw new RangeError(`Koordinat rute ke-${index} tidak valid.`);
    }
  });
}

/**
 * Memastikan geometri rute sesuai dengan endpoint dan arahnya.
 *
 * Toleransi diberikan secara eksplisit dalam kilometer untuk
 * mengakomodasi snapping yang kelak ditentukan routing provider.
 */
function assertRouteEndpoints(
  route: Feature<LineString>,
  originValidationCoordinates: LngLat,
  destinationValidationCoordinates: LngLat,
  originToleranceKm: number,
  destinationToleranceKm: number,
): void {
  const coordinates = route.geometry.coordinates;
  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];

  if (!first || !last) {
    throw new RangeError('Endpoint geometri rute tidak tersedia.');
  }

  const routeStart = turf.point(first);
  const routeEnd = turf.point(last);
  const originPoint = turf.point(originValidationCoordinates);
  const destinationPoint = turf.point(destinationValidationCoordinates);

  const startToOriginKm = turf.distance(
    routeStart,
    originPoint,
    KM_OPTIONS,
  );

  const endToDestinationKm = turf.distance(
    routeEnd,
    destinationPoint,
    KM_OPTIONS,
  );

  const startToDestinationKm = turf.distance(
    routeStart,
    destinationPoint,
    KM_OPTIONS,
  );

  const endToOriginKm = turf.distance(
    routeEnd,
    originPoint,
    KM_OPTIONS,
  );

  const forwardErrorKm = startToOriginKm + endToDestinationKm;
  const reverseErrorKm = startToDestinationKm + endToOriginKm;

  if (reverseErrorKm + LENGTH_EPSILON_KM < forwardErrorKm) {
    throw new RangeError(
      'Arah geometri rute terbalik: awal dan akhir tidak sesuai origin dan destination.',
    );
  }

  if (
    startToOriginKm > originToleranceKm ||
    endToDestinationKm > destinationToleranceKm
  ) {
    throw new RangeError(
      'Endpoint geometri rute berada di luar toleransi origin atau destination.',
    );
  }
}

function roundKm(value: number): number {
  return Math.round(value * 100) / 100;
}

function severityRank(severity: HazardSeverity): number {
  return SEVERITY_ORDER.indexOf(severity);
}

/**
 * Membentuk seluruh poligon dampak dari data hazard.
 *
 * Radius menggunakan radiusKm yang diterima dari pemanggil.
 * Karena itu, pemanggil harus mengirim effectiveHazards ketika simulasi aktif.
 */
function collectImpactZones(hazards: UnifiedHazard[]): RouteImpactZone[] {
  const zones: RouteImpactZone[] = [];

  for (const hazard of hazards) {
    // 1. Radius bahaya aktif.
    if (
      hazard.severity !== 'AMAN' &&
      isValidLngLat(hazard.coordinates) &&
      Number.isFinite(hazard.radiusKm) &&
      hazard.radiusKm > 0
    ) {
      const dangerRadius = turf.buffer(
        turf.point(hazard.coordinates),
        hazard.radiusKm,
        {
          ...KM_OPTIONS,
          steps: BUFFER_STEPS,
        },
      );

      if (dangerRadius) {
        zones.push({
          hazard,
          type: 'HAZARD_RADIUS',
          geometry: dangerRadius,
        });
      }
    }

    // 2. Poligon KRB PVMBG.
    for (const krbZone of hazard.krbZones ?? []) {
      zones.push({
        hazard,
        type: 'KRB_ZONE',
        geometry: krbZone.geometry,
        krbZone: {
          id: krbZone.id,
          level: krbZone.level,
          label: krbZone.label,
          description: krbZone.description,
        },
      });
    }

    // 3. Sektor ilustrasi arah abu VONA.
    const plume = hazard.ashPlume;

    if (
      hazard.category === 'GUNUNG_API' &&
      plume &&
      Number.isFinite(plume.bearingDeg) &&
      plume.bearingDeg >= 0 &&
      plume.bearingDeg <= 360 &&
      Number.isFinite(plume.spreadDeg) &&
      plume.spreadDeg > 0 &&
      plume.spreadDeg <= 360
    ) {
      // Data VONA yang tidak valid tidak boleh menggagalkan analisis
      // radius dan KRB dari bencana yang sama.
      try {
        const ashAnalysis = buildAshPlumeAnalysis(hazard);

        for (const ashZone of ashAnalysis?.zones ?? []) {
          zones.push({
            hazard,
            type: 'VONA_DIRECTION_CORRIDOR',
            geometry: ashZone.geometry,
          });
        }
      } catch {
        // Sektor abu tidak tersedia untuk hazard ini.
      }
    }
  }

  return zones;
}

/**
 * Memotong rute pada batas setiap poligon dampak.
 *
 * Setelah semua batas diproses, setiap potongan rute dapat dievaluasi
 * menggunakan satu titik tengah tanpa kehilangan irisan yang melintas.
 */
function splitRouteByImpactBoundaries(
  route: Feature<LineString>,
  zones: RouteImpactZone[],
): Feature<LineString>[] {
  let pieces: Feature<LineString>[] = [route];

  for (const zone of zones) {
    const boundary = turf.polygonToLine(zone.geometry);

    // polygonToLine dapat menghasilkan FeatureCollection untuk
    // geometri tertentu, sehingga setiap fitur batas diproses terpisah.
    const boundaryFeatures =
      boundary.type === 'FeatureCollection'
        ? boundary.features
        : [boundary];

    for (const boundaryFeature of boundaryFeatures) {
      const nextPieces: Feature<LineString>[] = [];

      for (const piece of pieces) {
        const splitResult = turf.lineSplit(piece, boundaryFeature);

        // Pertahankan segmen jika tidak ditemukan titik potong.
        if (splitResult.features.length === 0) {
          nextPieces.push(piece);
        } else {
          nextPieces.push(...splitResult.features);
        }
      }

      pieces = nextPieces;
    }
  }

  return pieces;
}

/**
 * Membuat geometri fallback garis lurus antara dua endpoint.
 * Fungsi ini tidak menghasilkan rute jalan raya.
 */

interface RouteBoundaryContact {
  zone: RouteImpactZone;
  coordinates: LngLat;
  offsetKm: number;
}

/**
 * Mendeteksi persinggungan antara rute dan batas polygon.
 * Kontak titik dicatat sebagai temuan dengan panjang nol.
 */
function collectRouteBoundaryContacts(
  route: Feature<LineString>,
  zones: RouteImpactZone[],
): RouteBoundaryContact[] {
  const contacts: RouteBoundaryContact[] = [];

  for (const zone of zones) {
    const boundary = turf.polygonToLine(zone.geometry);
    const boundaryFeatures =
      boundary.type === 'FeatureCollection'
        ? boundary.features
        : [boundary];

    for (const boundaryFeature of boundaryFeatures) {
      const intersections = turf.lineIntersect(route, boundaryFeature);

      for (const intersection of intersections.features) {
        const coordinates = intersection.geometry.coordinates;

        if (!isValidLngLat(coordinates)) continue;

        const point: LngLat = [coordinates[0], coordinates[1]];

        const nearest = turf.nearestPointOnLine(
          route,
          turf.point(point),
          KM_OPTIONS,
        );

        const offsetKm = nearest.properties.location;

        if (
          typeof offsetKm !== 'number' ||
          !Number.isFinite(offsetKm)
        ) {
          continue;
        }

        contacts.push({
          zone,
          coordinates: point,
          offsetKm,
        });
      }
    }
  }

  return contacts;
}

export function createStraightLineRouteGeometry(
  origin: RouteEndpoint,
  destination: RouteEndpoint,
): Feature<LineString> {
  assertEndpoint(origin, 'origin');
  assertEndpoint(destination, 'destination');

  return turf.lineString([
    origin.coordinates,
    destination.coordinates,
  ]);
}

/**
 * Menganalisis irisan LineString rute dengan radius bahaya, KRB,
 * dan sektor ilustrasi sebaran abu VONA.
 *
 * Panjang total terdampak adalah union segmen rute yang terkena minimal
 * satu jenis ancaman. Panjang pada setiap RouteHazardHit juga dihitung
 * satu kali per bencana, meskipun beberapa jenis zona saling tumpang tindih.
 */
function analyzeRouteHazardsWithZones(
  origin: RouteEndpoint,
  destination: RouteEndpoint,
  routeGeometry: Feature<LineString>,
  options: RouteHazardAnalysisOptions,
  zones: RouteImpactZone[],
): RouteSafetyAnalysis {
  assertEndpoint(origin, 'origin');
  assertEndpoint(destination, 'destination');
  assertRouteGeometry(routeGeometry);

  if (
    !options ||
    typeof options.isFallbackStraightLine !== 'boolean'
  ) {
    throw new TypeError('isFallbackStraightLine wajib dinyatakan secara eksplisit.');
  }

  const originValidationCoordinates =
    options.originSnapCoordinates ?? origin.coordinates;
  const destinationValidationCoordinates =
    options.destinationSnapCoordinates ?? destination.coordinates;
  const originToleranceKm = options.originToleranceKm ?? 0;
  const destinationToleranceKm = options.destinationToleranceKm ?? 0;

  if (
    !isValidLngLat(originValidationCoordinates) ||
    !isValidLngLat(destinationValidationCoordinates)
  ) {
    throw new RangeError('Koordinat waypoint hasil snapping tidak valid.');
  }

  if (
    !Number.isFinite(originToleranceKm) ||
    originToleranceKm < 0 ||
    !Number.isFinite(destinationToleranceKm) ||
    destinationToleranceKm < 0
  ) {
    throw new RangeError('Toleransi endpoint harus berupa angka non-negatif.');
  }

  assertRouteEndpoints(
    routeGeometry,
    originValidationCoordinates,
    destinationValidationCoordinates,
    originToleranceKm,
    destinationToleranceKm,
  );

  const durationMinutes = options.durationMinutes ?? null;

  if (
    durationMinutes !== null &&
    (!Number.isFinite(durationMinutes) || durationMinutes < 0)
  ) {
    throw new RangeError('durationMinutes harus null atau angka non-negatif.');
  }

  const distanceKm = turf.length(routeGeometry, KM_OPTIONS);

  if (!Number.isFinite(distanceKm) || distanceKm <= LENGTH_EPSILON_KM) {
    throw new RangeError('Geometri rute harus memiliki panjang positif.');
  }
  const pieces = splitRouteByImpactBoundaries(routeGeometry, zones);
  const boundaryContacts = collectRouteBoundaryContacts(routeGeometry, zones);

  const accumulators = new Map<string, HazardAccumulator>();
  let totalFindingLengthKm = 0;

  for (const piece of pieces) {
    const segmentLengthKm = turf.length(piece, KM_OPTIONS);

    if (segmentLengthKm <= LENGTH_EPSILON_KM) continue;

    // Titik tengah menentukan apakah seluruh potongan berada dalam poligon.
    // Potongan sudah dibatasi oleh seluruh batas poligon sebelumnya.
    const midpoint = turf.along(
      piece,
      segmentLengthKm / 2,
      KM_OPTIONS,
    );

    // Kumpulkan jenis ancaman per bencana agar tumpang tindih zona
    // dalam satu bencana tidak menggandakan panjang segmen.
    const matchesByHazard = new Map<
      string,
      {
        hazard: UnifiedHazard;
        hitTypes: Set<RouteHazardHitType>;
        krbZones: Map<string, RouteKrbZoneHit>;
      }
    >();

    for (const zone of zones) {
      const isInside = turf.booleanPointInPolygon(
        midpoint,
        zone.geometry,
        { ignoreBoundary: false },
      );

      if (!isInside) continue;

      let match = matchesByHazard.get(zone.hazard.id);

      if (!match) {
        match = {
          hazard: zone.hazard,
          hitTypes: new Set<RouteHazardHitType>(),
          krbZones: new Map<string, RouteKrbZoneHit>(),
        };
        matchesByHazard.set(zone.hazard.id, match);
      }

      match.hitTypes.add(zone.type);

      if (zone.krbZone) {
        match.krbZones.set(zone.krbZone.id, zone.krbZone);
      }
    }

    if (matchesByHazard.size === 0) continue;

    // Setiap potongan rute hanya dihitung sekali untuk total union.
    totalFindingLengthKm += segmentLengthKm;

    const firstCoordinate = piece.geometry.coordinates[0];

    if (!firstCoordinate || !isValidLngLat(firstCoordinate)) {
      throw new Error('Gagal membaca titik awal segmen rute terdampak.');
    }

    const entryPoint: LngLat = [
      firstCoordinate[0],
      firstCoordinate[1],
    ];

    const entryPointOffsetKm = turf.nearestPointOnLine(
      routeGeometry,
      turf.point(entryPoint),
      KM_OPTIONS,
    ).properties.location;

    if (
      typeof entryPointOffsetKm !== 'number' ||
      !Number.isFinite(entryPointOffsetKm)
    ) {
      throw new Error('Gagal menentukan posisi titik masuk pada geometri rute.');
    }

    for (const [hazardId, match] of matchesByHazard) {
      let accumulator = accumulators.get(hazardId);

      if (!accumulator) {
        accumulator = {
          hazard: match.hazard,
          hitTypes: new Set<RouteHazardHitType>(),
          krbZones: new Map<string, RouteKrbZoneHit>(),
          intersectedLengthKm: 0,
          entryPoint,
          entryPointOffsetKm,
        };
        accumulators.set(hazardId, accumulator);
      }

      // Simpan titik masuk paling awal mengikuti arah rute.
      if (entryPointOffsetKm < accumulator.entryPointOffsetKm) {
        accumulator.entryPoint = entryPoint;
        accumulator.entryPointOffsetKm = entryPointOffsetKm;
      }

      for (const [zoneId, krbZone] of match.krbZones) {
        accumulator.krbZones.set(zoneId, krbZone);
      }

      // Satu potongan dihitung sekali per bencana, bukan per jenis zona.
      accumulator.intersectedLengthKm += segmentLengthKm;

      for (const hitType of match.hitTypes) {
        accumulator.hitTypes.add(hitType);
      }
    }
  }

  // Catat kontak batas meskipun tidak ada segmen dengan panjang positif.
  for (const contact of boundaryContacts) {
    const hazardId = contact.zone.hazard.id;
    let accumulator = accumulators.get(hazardId);

    if (!accumulator) {
      accumulator = {
        hazard: contact.zone.hazard,
        hitTypes: new Set<RouteHazardHitType>(),
        krbZones: new Map<string, RouteKrbZoneHit>(),
        intersectedLengthKm: 0,
        entryPoint: contact.coordinates,
        entryPointOffsetKm: contact.offsetKm,
      };

      accumulators.set(hazardId, accumulator);
    }

    if (contact.offsetKm < accumulator.entryPointOffsetKm) {
      accumulator.entryPoint = contact.coordinates;
      accumulator.entryPointOffsetKm = contact.offsetKm;
    }

    accumulator.hitTypes.add(contact.zone.type);

    if (contact.zone.krbZone) {
      accumulator.krbZones.set(
        contact.zone.krbZone.id,
        contact.zone.krbZone,
      );
    }
  }

  const hits: RouteHazardHit[] = Array.from(accumulators.values())
    .map((accumulator) => ({
      hazardId: accumulator.hazard.id,
      hazardTitle: accumulator.hazard.title,
      category: accumulator.hazard.category,
      severity: accumulator.hazard.severity,
      hitTypes: HIT_TYPE_ORDER.filter((type) =>
        accumulator.hitTypes.has(type),
      ),
      krbZones: Array.from(accumulator.krbZones.values()),
      intersectedLengthKm: roundKm(accumulator.intersectedLengthKm),
      entryPoint: accumulator.entryPoint,
    }))
    .sort((a, b) => {
      const severityDifference =
        severityRank(b.severity) - severityRank(a.severity);

      return severityDifference !== 0
        ? severityDifference
        : b.intersectedLengthKm - a.intersectedLengthKm;
    });

  const hasHazardIntersection = hits.some(
    (hit) =>
      hit.hitTypes.includes('HAZARD_RADIUS') ||
      hit.hitTypes.includes('KRB_ZONE'),
  );

  const hasVonaCorridorIntersection = hits.some((hit) =>
    hit.hitTypes.includes('VONA_DIRECTION_CORRIDOR'),
  );

  const overallStatus = hasHazardIntersection
    ? 'ADA_IRISAN_ZONA_BAHAYA'
    : hasVonaCorridorIntersection
      ? 'INDIKASI_KORIDOR_VONA'
      : 'TIDAK_DITEMUKAN';

  const highestSeverity = hits.reduce<HazardSeverity | null>(
    (highest, hit) => {
      if (
        highest === null ||
        severityRank(hit.severity) > severityRank(highest)
      ) {
        return hit.severity;
      }

      return highest;
    },
    null,
  );

  return {
    origin,
    destination,
    geometry: routeGeometry,
    distanceKm: roundKm(distanceKm),
    durationMinutes:
      durationMinutes === null ? null : Math.round(durationMinutes),
    overallStatus,
    highestSeverity,
    totalFindingLengthKm: roundKm(totalFindingLengthKm),
    hits,
    isFallbackStraightLine: options.isFallbackStraightLine,
  };
}

/**
 * Analisis satu rute. Zona dampak dibangun untuk pemanggilan ini.
 */
export function analyzeRouteHazards(
  origin: RouteEndpoint,
  destination: RouteEndpoint,
  routeGeometry: Feature<LineString>,
  hazards: UnifiedHazard[],
  options: RouteHazardAnalysisOptions,
): RouteSafetyAnalysis {
  return analyzeRouteHazardsWithZones(
    origin,
    destination,
    routeGeometry,
    options,
    collectImpactZones(hazards),
  );
}

/**
 * Membuat analyzer yang memakai ulang poligon dampak untuk beberapa kandidat
 * rute dengan dataset hazard dan radius simulasi yang sama.
 */
export function createRouteHazardAnalyzer(hazards: UnifiedHazard[]) {
  const zones = collectImpactZones(hazards);

  return (
    origin: RouteEndpoint,
    destination: RouteEndpoint,
    routeGeometry: Feature<LineString>,
    options: RouteHazardAnalysisOptions,
  ): RouteSafetyAnalysis =>
    analyzeRouteHazardsWithZones(
      origin,
      destination,
      routeGeometry,
      options,
      zones,
    );
}

