import type { LngLat } from '@/types/hazard';

export interface GeolocationFailure {
  code: number;
  isPermissionDenied: boolean;
  message: string;
}

export function describeGeolocationError(code: number): string {
  switch (code) {
    case 1: // PERMISSION_DENIED
      return 'Izin lokasi ditolak. Aktifkan izin lokasi di pengaturan browser, atau gunakan lokasi default.';
    case 2: // POSITION_UNAVAILABLE
      return 'Sinyal lokasi belum tersedia dari perangkat/Wi-Fi. Pastikan Location Services aktif, lalu coba lagi.';
    case 3: // TIMEOUT
      return 'Pencarian koordinat melebihi batas waktu. Coba lagi atau gunakan lokasi default.';
    default:
      return 'Kendala saat membaca lokasi perangkat. Coba lagi atau gunakan lokasi default.';
  }
}

function isLikelyMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(max-width: 767px)').matches || 'ontouchstart' in window;
}

function getPositionOnce(options: PositionOptions): Promise<LngLat> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve([pos.coords.longitude, pos.coords.latitude]),
      (err) => reject(err),
      options,
    );
  });
}

function watchPositionWithTimeout(timeoutMs: number): Promise<LngLat> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let watchId: number | null = null;

    const cleanup = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject({ code: 3, message: 'Watch position timeout' });
    }, timeoutMs);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cleanup();
        resolve([pos.coords.longitude, pos.coords.latitude]);
      },
      (err) => {
        if (err.code === 1 && !settled) {
          settled = true;
          window.clearTimeout(timer);
          cleanup();
          reject(err);
        }
      },
      { enableHighAccuracy: false, maximumAge: 300_000, timeout: timeoutMs },
    );
  });
}

/**
 * Resolver lokasi berlapis (GPS mobile -> Wi-Fi/network -> warm-up watchPosition)
 * agar tahan terhadap cold-start CoreLocation di macOS/iOS maupun timeout GPS.
 */
export async function resolveBrowserLocation(
  options: { preferFastCoarse?: boolean } = {},
): Promise<LngLat> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    throw {
      code: 0,
      isPermissionDenied: false,
      message: 'Browser ini tidak mendukung layanan lokasi. Gunakan lokasi default.',
    } satisfies GeolocationFailure;
  }

  const useCoarseFirst = options.preferFastCoarse || !isLikelyMobileDevice();

  const stages: PositionOptions[] = useCoarseFirst
    ? [
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 180_000 },
        { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
      ]
    : [
        { enableHighAccuracy: true, timeout: 8_000, maximumAge: 30_000 },
        { enableHighAccuracy: false, timeout: 12_000, maximumAge: 300_000 },
      ];

  let lastCode = 2;

  for (const stage of stages) {
    try {
      return await getPositionOnce(stage);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'number'
          ? err.code
          : 2;
      lastCode = code;
      if (code === 1) {
        throw {
          code: 1,
          isPermissionDenied: true,
          message: describeGeolocationError(1),
        } satisfies GeolocationFailure;
      }
    }
  }

  // Tahap akhir: beri kesempatan Location Services melakukan warm-up Wi-Fi/GPS selama 8 detik
  try {
    return await watchPositionWithTimeout(8_000);
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'number'
        ? err.code
        : lastCode;
    throw {
      code,
      isPermissionDenied: code === 1,
      message: describeGeolocationError(code),
    } satisfies GeolocationFailure;
  }
}
