'use client';

import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Lock, MapPin, ShieldCheck } from 'lucide-react';
import type { LngLat } from '@/types/hazard';

/** Bandung, standar GeoJSON [lng, lat]. */
export const DEFAULT_LOCATION: { label: string; coordinates: LngLat } = {
  label: 'Bandung',
  coordinates: [107.6191, -6.9175],
};

export interface LocationPermissionModalProps {
  isOpen: boolean;
  /** Dipanggil dengan [lng, lat] hasil Geolocation browser. */
  onLocationGranted: (coordinates: LngLat) => void;
  /** Dipanggil dengan koordinat default Bandung. */
  onUseDefaultLocation: (coordinates: LngLat) => void;
}

const RADAR_RINGS: ReadonlyArray<{ delay: string }> = [
  { delay: '0s' },
  { delay: '0.8s' },
  { delay: '1.6s' },
];

function describeGeolocationError(error: GeolocationPositionError): string {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return 'Izin lokasi ditolak. Aktifkan izin lokasi di pengaturan browser, atau gunakan lokasi default.';
    case error.POSITION_UNAVAILABLE:
      return 'Posisi Anda belum bisa ditentukan. Pastikan GPS atau layanan lokasi menyala, lalu coba lagi.';
    case error.TIMEOUT:
      return 'Pencarian lokasi terlalu lama. Coba lagi atau gunakan lokasi default.';
    default:
      return 'Terjadi kendala saat membaca lokasi. Coba lagi atau gunakan lokasi default.';
  }
}

function ModalContent({
  onLocationGranted,
  onUseDefaultLocation,
}: Omit<LocationPermissionModalProps, 'isOpen'>) {
  const [entered, setEntered] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const primaryButtonRef = useRef<HTMLButtonElement>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    const frame = requestAnimationFrame(() => setEntered(true));
    primaryButtonRef.current?.focus();
    return () => {
      isMountedRef.current = false;
      cancelAnimationFrame(frame);
    };
  }, []);

  const handleActivate = (): void => {
    if (isLoading) return;
    setErrorMessage(null);

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setErrorMessage('Browser ini tidak mendukung layanan lokasi. Gunakan lokasi default.');
      return;
    }

    setIsLoading(true);

    const handleSuccess = (position: GeolocationPosition): void => {
      if (!isMountedRef.current) return;
      setIsLoading(false);
      onLocationGranted([position.coords.longitude, position.coords.latitude]);
    };

    const handleFinalError = (error: GeolocationPositionError): void => {
      if (!isMountedRef.current) return;
      setIsLoading(false);
      setErrorMessage(describeGeolocationError(error));
    };

    // Tahap 1: Akurasi tinggi (GPS mobile), fallback ke Tahap 2 (Wi-Fi/network desktop)
    navigator.geolocation.getCurrentPosition(
      handleSuccess,
      (firstError) => {
        if (firstError.code === firstError.PERMISSION_DENIED) {
          handleFinalError(firstError);
          return;
        }
        navigator.geolocation.getCurrentPosition(
          handleSuccess,
          handleFinalError,
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
        );
      },
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 15000 },
    );
  };

  return (
    <div
      className={`fixed inset-0 z-[2000] flex items-center justify-center bg-slate-900/40 p-3 backdrop-blur-md transition-opacity duration-300 sm:p-4 ${
        entered ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="location-modal-title"
        aria-describedby="location-modal-desc"
        className={`max-h-[92dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/60 bg-white p-4 shadow-2xl transition-all duration-300 sm:max-w-md sm:rounded-3xl sm:p-7 ${
          entered ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-4 scale-95 opacity-0'
        }`}
      >
        <div className="relative mx-auto flex h-16 w-16 items-center justify-center sm:h-24 sm:w-24" aria-hidden="true">
          {RADAR_RINGS.map((ring) => (
            <span
              key={ring.delay}
              className="absolute inset-1.5 rounded-full bg-sky-400/25 animate-ping motion-reduce:animate-none sm:inset-2.5"
              style={{ animationDelay: ring.delay, animationDuration: '2.6s' }}
            />
          ))}
          <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-lg shadow-sky-500/30 sm:h-14 sm:w-14">
            <MapPin className="h-5 w-5 sm:h-7 sm:w-7" strokeWidth={2.2} />
          </span>
        </div>

        <h2
          id="location-modal-title"
          className="mt-2.5 text-center text-lg font-bold tracking-tight text-slate-900 sm:mt-4 sm:text-2xl"
        >
          Cek keamanan di lokasi Anda
        </h2>
        <p id="location-modal-desc" className="mt-1.5 text-center text-xs leading-relaxed text-slate-600 sm:mt-2 sm:text-sm">
          SIGAP MAGMA menghitung jarak Anda ke gempa, gunung api, longsor, dan tsunami, lalu
          menunjukkan arah evakuasi terdekat.
        </p>

        <div className="mt-3.5 flex gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 sm:mt-5 sm:gap-3 sm:rounded-2xl sm:p-4">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 sm:h-5 sm:w-5" aria-hidden="true" />
          <div className="text-xs leading-snug text-emerald-900 sm:text-sm sm:leading-relaxed">
            <p className="font-semibold">Lokasi Anda tetap privat</p>
            <p className="mt-0.5 text-emerald-800">
              Koordinat hanya diproses di browser Anda. Tidak dikirim ke server dan tidak disimpan di
              database.
            </p>
          </div>
        </div>

        {errorMessage ? (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {errorMessage}
          </p>
        ) : null}

        <div className="mt-4 flex flex-col gap-2 sm:mt-6 sm:gap-3">
          <button
            ref={primaryButtonRef}
            type="button"
            onClick={handleActivate}
            disabled={isLoading}
            aria-busy={isLoading}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 text-sm font-semibold text-white shadow-md shadow-sky-600/25 transition-colors hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-500/40 disabled:cursor-wait disabled:bg-sky-500 sm:h-12 sm:text-base"
          >
            {isLoading ? (
              <>
                <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none sm:h-5 sm:w-5" aria-hidden="true" />
                Mencari lokasi…
              </>
            ) : (
              <>
                <MapPin className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                Aktifkan Lokasi Saya
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => onUseDefaultLocation(DEFAULT_LOCATION.coordinates)}
            disabled={isLoading}
            className="h-10 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-400/30 disabled:cursor-not-allowed disabled:opacity-60 sm:h-12 sm:text-base"
          >
            Gunakan Lokasi Default ({DEFAULT_LOCATION.label})
          </button>
        </div>

        <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-slate-500 sm:mt-4 sm:text-xs">
          <Lock className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
          Anda bisa mengubah izin lokasi kapan saja lewat pengaturan browser.
        </p>
      </div>
    </div>
  );
}

export function LocationPermissionModal({
  isOpen,
  onLocationGranted,
  onUseDefaultLocation,
}: LocationPermissionModalProps) {
  if (!isOpen) return null;
  return (
    <ModalContent
      onLocationGranted={onLocationGranted}
      onUseDefaultLocation={onUseDefaultLocation}
    />
  );
}