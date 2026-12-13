import { NextResponse } from 'next/server';
import type { Feature, LineString } from 'geojson';

type LngLat = [number, number];
type JsonRecord = Record<string, unknown>;

const OSRM_BASE_URL = 'https://router.project-osrm.org';
const OSRM_TIMEOUT_MS = 10_000;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readLngLat(value: unknown): LngLat | null {
  if (!Array.isArray(value) || value.length !== 2) return null;

  const lng = value[0];
  const lat = value[1];

  if (
    typeof lng !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    lng < -180 ||
    lng > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return null;
  }

  return [lng, lat];
}

function readWaypoint(value: unknown): {
  coordinates: LngLat;
  distanceMeters: number;
  name: string | null;
} | null {
  if (!isRecord(value)) return null;

  const coordinates = readLngLat(value.location);
  const distanceMeters = value.distance;

  if (
    !coordinates ||
    typeof distanceMeters !== 'number' ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters < 0
  ) {
    return null;
  }

  return {
    coordinates,
    distanceMeters,
    name: typeof value.name === 'string' ? value.name : null,
  };
}

function isValidRouteGeometry(value: unknown): value is {
  type: 'LineString';
  coordinates: number[][];
} {
  if (!isRecord(value) || value.type !== 'LineString') return false;

  if (
    !Array.isArray(value.coordinates) ||
    value.coordinates.length < 2
  ) {
    return false;
  }

  return value.coordinates.every((coordinate) => {
    if (!Array.isArray(coordinate) || coordinate.length < 2) return false;

    const lng = coordinate[0];
    const lat = coordinate[1];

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
  });
}

function errorResponse(error: string, status: number, code?: string) {
  return NextResponse.json(
    { error, ...(code ? { code } : {}) },
    {
      status,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return errorResponse('Body request harus berupa JSON yang valid.', 400);
  }

  if (!isRecord(body)) {
    return errorResponse('Format body request tidak valid.', 400);
  }

  const origin = readLngLat(body.origin);
  const destination = readLngLat(body.destination);

  if (!origin || !destination) {
    return errorResponse(
      'Origin dan destination harus berupa koordinat [lng, lat] yang valid.',
      400,
    );
  }

  if (
    origin[0] === destination[0] &&
    origin[1] === destination[1]
  ) {
    return errorResponse(
      'Origin dan destination tidak boleh sama.',
      400,
    );
  }

  const coordinatePath =
    origin[0] + ',' + origin[1] + ';' +
    destination[0] + ',' + destination[1];

  const url = new URL(
    '/route/v1/driving/' + coordinatePath,
    OSRM_BASE_URL,
  );

  url.searchParams.set('alternatives', '3');
  url.searchParams.set('steps', 'false');
  url.searchParams.set('geometries', 'geojson');
  url.searchParams.set('overview', 'full');
  url.searchParams.set('generate_hints', 'false');

  try {
    const upstreamResponse = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(OSRM_TIMEOUT_MS),
    });

    let payload: unknown;

    try {
      payload = await upstreamResponse.json();
    } catch {
      return errorResponse(
        'Respons routing provider bukan JSON yang valid.',
        502,
      );
    }

    if (!isRecord(payload)) {
      return errorResponse('Format respons routing provider tidak valid.', 502);
    }

    const providerCode =
      typeof payload.code === 'string' ? payload.code : 'UnknownError';

    if (!upstreamResponse.ok || providerCode !== 'Ok') {
      if (providerCode === 'NoRoute' || providerCode === 'NoSegment') {
        return errorResponse(
          'OSRM tidak menemukan rute jalan yang menghubungkan kedua titik. Periksa kembali lokasi pilihan.',
          422,
          providerCode,
        );
      }

      return errorResponse(
        'Routing provider gagal memproses permintaan.',
        502,
        providerCode,
      );
    }

    const routes = payload.routes;
    const waypoints = payload.waypoints;

    if (
      !Array.isArray(routes) ||
      routes.length === 0 ||
      !Array.isArray(waypoints) ||
      waypoints.length !== 2
    ) {
      return errorResponse('Respons OSRM tidak memiliki rute atau waypoint lengkap.', 502);
    }

    const candidates = routes.slice(0, 3).flatMap((candidate) => {
      if (!isRecord(candidate)) return [];

      const geometry = candidate.geometry;
      const distanceMeters = candidate.distance;
      const durationSeconds = candidate.duration;

      if (
        !isValidRouteGeometry(geometry) ||
        typeof distanceMeters !== 'number' ||
        !Number.isFinite(distanceMeters) ||
        distanceMeters <= 0 ||
        typeof durationSeconds !== 'number' ||
        !Number.isFinite(durationSeconds) ||
        durationSeconds < 0
      ) {
        return [];
      }

      const routeGeometry: Feature<LineString> = {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: geometry.coordinates,
        },
      };

      return [{ geometry: routeGeometry, distanceMeters, durationSeconds }];
    });

    if (candidates.length === 0) {
      return errorResponse('OSRM tidak mengembalikan geometri rute yang valid.', 502);
    }

    const snappedOrigin = readWaypoint(waypoints[0]);
    const snappedDestination = readWaypoint(waypoints[1]);

    if (!snappedOrigin || !snappedDestination) {
      return errorResponse('Informasi snapping waypoint OSRM tidak lengkap.', 502);
    }

    // Validasi geometri dilakukan terhadap waypoint snapped, bukan jarak
    // snapping dari pin mentah pengguna. Toleransi ini hanya untuk geometri.
    const endpointTolerancesKm = {
      origin: 0.05,
      destination: 0.05,
    };

    return NextResponse.json(
      {
        provider: 'OSRM',
        profile: 'driving',
        candidates,
        endpointTolerancesKm,
        snappedWaypoints: {
          origin: snappedOrigin,
          destination: snappedDestination,
        },
        dataVersion:
          typeof payload.data_version === 'string'
            ? payload.data_version
            : null,
        attribution: 'Routing by OSRM · Map data © OpenStreetMap contributors',
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return errorResponse(
        'Permintaan routing OSRM melewati batas waktu. Silakan coba kembali.',
        504,
      );
    }

    return errorResponse(
      'Tidak dapat terhubung ke routing provider OSRM.',
      502,
    );
  }
}
