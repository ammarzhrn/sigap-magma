'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Check, Info, ShieldAlert, type LucideIcon } from 'lucide-react';
import type { MapViewFocusRequest } from '@/components/map/MapView';
import { EducationDrawer } from '@/components/ui/EducationDrawer';
import { FloatingCard } from '@/components/ui/FloatingCard';
import { MapVisualPreviewCard } from '@/components/ui/MapVisualPreviewCard';
import { VisualLightboxModal } from '@/components/ui/VisualLightboxModal';
import { useHazardVisuals } from '@/hooks/useHazardVisuals';
import {
  DEFAULT_LOCATION,
  LocationPermissionModal,
} from '@/components/ui/LocationPermissionModal';
import { TopBar } from '@/components/ui/TopBar';
import { applyRadiusMultiplier, type ViewMode } from '@/components/ui/uiShared';
import { analyzeUserRisk } from '@/lib/spatialEngine';
import type {
  HazardCategory,
  HazardsApiResponse,
  LngLat,
  UnifiedHazard,
  WatchlistItem,
} from '@/types/hazard';

/* -------------------------------------------------------------------------- */
/* Peta (hanya di browser)                                                    */
/* -------------------------------------------------------------------------- */

const MapView = dynamic(() => import('@/components/map/MapView').then((module) => module.MapView), {
  ssr: false,
  loading: () => <div aria-hidden="true" className="h-screen w-screen animate-pulse bg-slate-200" />,
});

/* -------------------------------------------------------------------------- */
/* Offline Snapshot Storage                                                   */
/* -------------------------------------------------------------------------- */

const HAZARDS_SNAPSHOT_KEY = 'sigap-magma:hazards-snapshot:v1';
const LOCATION_PREF_KEY = 'sigap-magma:location-pref:v1';

type SavedLocationPref =
  | { mode: 'DEFAULT'; coordinates: LngLat }
  | { mode: 'GRANTED' };

function loadLocationPref(): SavedLocationPref | null {
  try {
    const raw = window.localStorage.getItem(LOCATION_PREF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLocationPref>;
    if (parsed.mode === 'GRANTED') return { mode: 'GRANTED' };
    if (
      parsed.mode === 'DEFAULT' &&
      Array.isArray(parsed.coordinates) &&
      parsed.coordinates.length === 2 &&
      typeof parsed.coordinates[0] === 'number' &&
      typeof parsed.coordinates[1] === 'number'
    ) {
      return { mode: 'DEFAULT', coordinates: parsed.coordinates as LngLat };
    }
    return null;
  } catch {
    return null;
  }
}

function saveLocationPref(pref: SavedLocationPref): void {
  try {
    window.localStorage.setItem(LOCATION_PREF_KEY, JSON.stringify(pref));
  } catch {
    // Abaikan kuota penuh atau private browsing
  }
}

interface HazardsSnapshot {
  hazards: UnifiedHazard[];
  generatedAt: string;
  savedAt: string;
}

function loadHazardsSnapshot(): HazardsSnapshot | null {
  try {
    const raw = window.localStorage.getItem(HAZARDS_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const candidate = parsed as Record<string, unknown>;
    if (!Array.isArray(candidate.hazards) || candidate.hazards.length === 0) return null;
    if (typeof candidate.generatedAt !== 'string') return null;

    return {
      hazards: candidate.hazards as UnifiedHazard[],
      generatedAt: candidate.generatedAt,
      savedAt: typeof candidate.savedAt === 'string' ? candidate.savedAt : candidate.generatedAt,
    };
  } catch {
    return null;
  }
}

function saveHazardsSnapshot(hazards: UnifiedHazard[], generatedAt: string): void {
  if (hazards.length === 0) return;
  try {
    const snapshot: HazardsSnapshot = {
      hazards,
      generatedAt,
      savedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(HAZARDS_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // Abaikan kuota penuh atau mode private browsing.
  }
}

/* -------------------------------------------------------------------------- */
/* Toast                                                                      */
/* -------------------------------------------------------------------------- */

type ToastTone = 'success' | 'info' | 'warning';

interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
}

const TOAST_DURATION_MS = 3200;
const REFRESH_INTERVAL_MS = 60_000;

const TOAST_STYLES: Record<ToastTone, { icon: LucideIcon; iconWrap: string }> = {
  success: { icon: Check, iconWrap: 'bg-emerald-100 text-emerald-700' },
  info: { icon: Info, iconWrap: 'bg-sky-100 text-sky-700' },
  warning: { icon: ShieldAlert, iconWrap: 'bg-amber-100 text-amber-700' },
};

function Toast({ toast }: { toast: ToastState | null }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed left-1/2 top-[7.5rem] z-[1600] w-[calc(100%-1.5rem)] max-w-sm md:top-20"
      style={{ transform: 'translateX(-50%)' }}
    >
      {toast ? (
        <ToastBubble key={toast.id} toast={toast} />
      ) : null}
    </div>
  );
}

function ToastBubble({ toast }: { toast: ToastState }) {
  const { icon: Icon, iconWrap } = TOAST_STYLES[toast.tone];
  return (
    <div className="sigap-toast pointer-events-auto flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white/95 px-4 py-3 shadow-2xl backdrop-blur-xl">
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${iconWrap}`}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <p className="text-sm font-medium text-slate-800">{toast.message}</p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Halaman utama                                                              */
/* -------------------------------------------------------------------------- */

export default function HomePage() {
  const [userCoords, setUserCoords] = useState<LngLat | null>(null);
  const [isPermissionModalOpen, setIsPermissionModalOpen] = useState(false);
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('WARGA');
  const [isSimulationActive, setIsSimulationActive] = useState(false);
  const [radiusMultiplier, setRadiusMultiplier] = useState(1);
  const [selectedHazardId, setSelectedHazardId] = useState<string | null>(null);
  const [isSafeZoneVisible, setIsSafeZoneVisible] = useState(false);
  const [isCardExpanded, setIsCardExpanded] = useState(false);
  const [lightboxSlideIndex, setLightboxSlideIndex] = useState<number | null>(null);
  const [isEducationOpen, setIsEducationOpen] = useState(false);
  const [activeEducationCategory, setActiveEducationCategory] = useState<HazardCategory | null>(null);
  const [mapCenter, setMapCenter] = useState<LngLat>(DEFAULT_LOCATION.coordinates);
  const [isPickingLocation, setIsPickingLocation] = useState(false);
  const [pickedCoords, setPickedCoords] = useState<LngLat | null>(null);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [focusRequest, setFocusRequest] = useState<MapViewFocusRequest | null>(null);

  const [hazards, setHazards] = useState<UnifiedHazard[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLive, setIsLive] = useState(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastIdRef = useRef(0);
  const watchlistCountRef = useRef<number | null>(null);
  const hasNotifiedFetchFailureRef = useRef(false);
  const hasLoadedFreshDataRef = useRef(false);

  const showToast = useCallback((message: string, tone: ToastTone = 'success'): void => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /* ----- Hydrate snapshot offline, deep-link ?hazard=..., & preferensi lokasi ----- */
  useEffect(() => {
    const snapshot = loadHazardsSnapshot();
    if (snapshot && !hasLoadedFreshDataRef.current) {
      setHazards(snapshot.hazards);
      setLastUpdatedAt(snapshot.generatedAt);
      setIsLoading(false);
      if (!window.navigator.onLine) {
        setIsLive(false);
      }
    }

    const params = new URLSearchParams(window.location.search);
    const sharedHazardId = params.get('hazard')?.trim() || null;
    if (sharedHazardId) {
      setSelectedHazardId(sharedHazardId);
      setIsSafeZoneVisible(true);
    }

    const savedPref = loadLocationPref();
    if (savedPref?.mode === 'DEFAULT') {
      setUserCoords(savedPref.coordinates);
      return;
    }

    const trySilentGeolocation = () => {
      if (!('geolocation' in navigator)) {
        if (sharedHazardId) setUserCoords(DEFAULT_LOCATION.coordinates);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setUserCoords([pos.coords.longitude, pos.coords.latitude]);
        },
        () => {
          if (sharedHazardId) setUserCoords(DEFAULT_LOCATION.coordinates);
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
      );
    };

    if (savedPref?.mode === 'GRANTED') {
      trySilentGeolocation();
      return;
    }

    // Jika membuka tautan berbagi (?hazard=...), jangan blokir layar dengan modal lokasi
    if (sharedHazardId) {
      trySilentGeolocation();
      return;
    }

    // Cek izin geolocation browser; jika sudah granted, langsung aktifkan tanpa modal
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((status) => {
          if (status.state === 'granted') {
            saveLocationPref({ mode: 'GRANTED' });
            trySilentGeolocation();
          } else {
            setIsPermissionModalOpen(true);
          }
        })
        .catch(() => setIsPermissionModalOpen(true));
    } else {
      setIsPermissionModalOpen(true);
    }
  }, []);

  /* ----- Data bencana (polling 60 detik, selaras dengan revalidate API) ----- */
  useEffect(() => {
    let isActive = true;
    let controller: AbortController | null = null;

    const load = async (): Promise<void> => {
      controller?.abort();
      const currentController = new AbortController();
      controller = currentController;

      try {
        const response = await fetch('/api/hazards', { signal: currentController.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as HazardsApiResponse;
        if (!isActive) return;
        if (!Array.isArray(body.hazards)) throw new Error('Format respons tidak valid');

        hasLoadedFreshDataRef.current = true;
        setHazards(body.hazards);
        setLastUpdatedAt(body.meta.generatedAt);
        setIsLive(
          window.navigator.onLine &&
            Boolean(
              body.meta.sources.MAGMA_API?.ok ||
                body.meta.sources.BMKG.ok ||
                body.meta.sources.USGS.ok,
            ),
        );
        saveHazardsSnapshot(body.hazards, body.meta.generatedAt);
        hasNotifiedFetchFailureRef.current = false;
      } catch (error) {
        if (!isActive || (error instanceof DOMException && error.name === 'AbortError')) return;
        setIsLive(false);
        if (!hasNotifiedFetchFailureRef.current) {
          hasNotifiedFetchFailureRef.current = true;
          showToast('Gagal memperbarui data bencana. Menampilkan data terakhir.', 'warning');
        }
      } finally {
        if (isActive) setIsLoading(false);
      }
    };

    const handleOffline = (): void => {
      setIsLive(false);
      showToast('Koneksi terputus. Menampilkan data terakhir yang tersimpan.', 'warning');
    };

    const handleOnline = (): void => {
      void load();
    };

    void load();
    const interval = window.setInterval(() => void load(), REFRESH_INTERVAL_MS);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      isActive = false;
      controller?.abort();
      window.clearInterval(interval);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [showToast]);

  /* ----- Turunan: radius simulasi, analisis, bencana aktif ----- */
  const appliedMultiplier = isSimulationActive ? radiusMultiplier : 1;

  const effectiveHazards = useMemo(
    () => applyRadiusMultiplier(hazards, appliedMultiplier),
    [hazards, appliedMultiplier],
  );

  const userAnalysis = useMemo(
    () => (userCoords ? analyzeUserRisk(userCoords, effectiveHazards) : null),
    [userCoords, effectiveHazards],
  );

  // Aturan pemilihan identik dengan FloatingCard agar peta dan kartu selalu sinkron.
  const activeHazard = useMemo<UnifiedHazard | null>(
    () =>
      effectiveHazards.find((hazard) => hazard.id === selectedHazardId) ??
      userAnalysis?.nearestHazard ??
      effectiveHazards[0] ??
      null,
    [effectiveHazards, selectedHazardId, userAnalysis],
  );

  const { slides: activeVisualSlides, markBrokenUrl } = useHazardVisuals(activeHazard);

  useEffect(() => {
    setLightboxSlideIndex(null);
  }, [activeHazard?.id]);

  const handleOpenVisualSlideById = useCallback(
    (slideId: string) => {
      const idx = activeVisualSlides.findIndex((slide) => slide.id === slideId);
      setLightboxSlideIndex(idx >= 0 ? idx : 0);
    },
    [activeVisualSlides],
  );

  /* ----- Handler ----- */
  const handleLocationGranted = useCallback(
    (coordinates: LngLat): void => {
      saveLocationPref({ mode: 'GRANTED' });
      setUserCoords(coordinates);
      setIsPermissionModalOpen(false);
      setFocusRequest((previous) => ({ coordinates, nonce: (previous?.nonce ?? 0) + 1 }));
      showToast('Lokasi Anda aktif. Memantau bencana di sekitar Anda.');
    },
    [showToast],
  );

  const handleUseDefaultLocation = useCallback(
    (coordinates: LngLat): void => {
      saveLocationPref({ mode: 'DEFAULT', coordinates });
      setUserCoords(coordinates);
      setIsPermissionModalOpen(false);
      showToast(`Menggunakan lokasi default (${DEFAULT_LOCATION.label}).`, 'info');
    },
    [showToast],
  );

  const handleViewModeChange = useCallback(
    (mode: ViewMode): void => {
      if (mode === viewMode) return;
      setViewMode(mode);
      showToast(mode === 'TEKNIS' ? 'Mode Teknis aktif.' : 'Mode Warga aktif.', 'info');
    },
    [viewMode, showToast],
  );

  const handleToggleSimulation = useCallback((): void => {
    const next = !isSimulationActive;
    setIsSimulationActive(next);
    if (next) {
      showToast('Simulasi aktif. Geser slider untuk memperluas radius bahaya.', 'info');
    } else {
      setRadiusMultiplier(1);
      showToast('Simulasi dimatikan. Radius kembali ke nilai asli.', 'info');
    }
  }, [isSimulationActive, showToast]);

  const handleSafeZoneVisibleChange = useCallback(
    (visible: boolean): void => {
      setIsSafeZoneVisible(visible);
      showToast(
        visible ? 'Areal Safe Zone dan arah evakuasi ditampilkan.' : 'Areal Safe Zone disembunyikan.',
        visible ? 'success' : 'info',
      );
    },
    [showToast],
  );

  const handleWatchlistChange = useCallback(
    (items: WatchlistItem[]): void => {
      setWatchlist(items);
      const previousCount = watchlistCountRef.current;
      watchlistCountRef.current = items.length;
      if (previousCount === null || previousCount === items.length) return;
      showToast(
        items.length > previousCount ? 'Lokasi keluarga disimpan.' : 'Lokasi keluarga dihapus.',
        items.length > previousCount ? 'success' : 'info',
      );
    },
    [showToast],
  );

  const handleFocusLocation = useCallback((coordinates: LngLat): void => {
    setFocusRequest((previous) => ({ coordinates, nonce: (previous?.nonce ?? 0) + 1 }));
  }, []);

  const handleRequestMyLocation = useCallback((): void => {
    const savedPref = loadLocationPref();
    if (savedPref?.mode !== 'GRANTED') {
      setIsPermissionModalOpen(true);
      return;
    }
    if (!('geolocation' in navigator)) {
      if (userCoords) handleFocusLocation(userCoords);
      showToast('Browser tidak mendukung GPS. Menampilkan lokasi tersimpan.', 'info');
      return;
    }
    setIsLocatingUser(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: LngLat = [pos.coords.longitude, pos.coords.latitude];
        setUserCoords(coords);
        handleFocusLocation(coords);
        setIsLocatingUser(false);
      },
      () => {
        setIsLocatingUser(false);
        if (userCoords) handleFocusLocation(userCoords);
        setIsPermissionModalOpen(true);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 },
    );
  }, [handleFocusLocation, showToast, userCoords]);

  const handleOpenEducationFromTopBar = useCallback((): void => {
    setActiveEducationCategory(null);
    setIsEducationOpen(true);
  }, []);

  const handleOpenEducationFromCard = useCallback((category: HazardCategory): void => {
    setActiveEducationCategory(category);
    setIsEducationOpen(true);
  }, []);

  const handleCloseEducation = useCallback((): void => setIsEducationOpen(false), []);

  return (
    <main className="fixed inset-0 overflow-hidden bg-slate-950">
      {/* Gradient scrim untuk iOS notch area */}
      <div className="sigap-notch-scrim" aria-hidden="true" />
      
      <MapView
        initialCenter={DEFAULT_LOCATION.coordinates}
        userCoords={userCoords}
        hazards={effectiveHazards}
        selectedHazard={activeHazard}
        selectedHazardId={selectedHazardId}
        isSafeZoneVisible={isSafeZoneVisible}
        watchlist={watchlist}
        focusRequest={focusRequest}
        onSelectHazard={setSelectedHazardId}
        onMapCenterChange={setMapCenter}
        isPickingLocation={isPickingLocation}
        pickedCoords={pickedCoords}
        onPickLocation={(coords) => setPickedCoords(coords)}
        onCancelPick={() => {
          setPickedCoords(null);
          setIsPickingLocation(false);
        }}
        onRequestMyLocation={handleRequestMyLocation}
        isLocatingUser={isLocatingUser}
      />

      <TopBar
        userStatus={userAnalysis?.status ?? null}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        isSimulationActive={isSimulationActive}
        onToggleSimulation={handleToggleSimulation}
        onOpenEducation={handleOpenEducationFromTopBar}
        isLive={isLive}
        lastUpdatedAt={lastUpdatedAt}
        mobileVisualPreview={
          <MapVisualPreviewCard
            variant="mobile-topbar"
            slides={activeVisualSlides}
            onOpenSlide={(idx) => setLightboxSlideIndex(idx)}
            onImageError={markBrokenUrl}
            hidden={isPickingLocation || isEducationOpen || isPermissionModalOpen || isCardExpanded || isSimulationActive}
          />
        }
      />

      <FloatingCard
        userCoords={userCoords}
        mapCenter={pickedCoords ?? mapCenter}
        isPickingLocation={isPickingLocation}
        pickedCoords={pickedCoords}
        onStartPickLocation={() => {
          setIsPickingLocation(true);
        }}
        onSetPickedCoords={(coords) => {
          setPickedCoords(coords);
          setIsPickingLocation(false);
        }}
        onClearPickedLocation={() => {
          setPickedCoords(null);
          setIsPickingLocation(false);
        }}
        hazards={hazards}
        viewMode={viewMode}
        selectedHazardId={selectedHazardId}
        onSelectHazard={setSelectedHazardId}
        isSafeZoneVisible={isSafeZoneVisible}
        onSafeZoneVisibleChange={handleSafeZoneVisibleChange}
        onExpandedChange={setIsCardExpanded}
        onOpenVisualSlide={handleOpenVisualSlideById}
        isSimulationActive={isSimulationActive}
        radiusMultiplier={radiusMultiplier}
        onRadiusMultiplierChange={setRadiusMultiplier}
        onOpenEducation={handleOpenEducationFromCard}
        onWatchlistChange={handleWatchlistChange}
        onFocusLocation={handleFocusLocation}
        isLoading={isLoading}
      />

      <EducationDrawer
        isOpen={isEducationOpen}
        onClose={handleCloseEducation}
        initialCategory={activeEducationCategory}
      />

      <LocationPermissionModal
        isOpen={isPermissionModalOpen}
        onLocationGranted={handleLocationGranted}
        onUseDefaultLocation={handleUseDefaultLocation}
      />

      <MapVisualPreviewCard
        variant="desktop-map"
        slides={activeVisualSlides}
        onOpenSlide={(idx) => setLightboxSlideIndex(idx)}
        onImageError={markBrokenUrl}
        hidden={isPickingLocation || isEducationOpen || isPermissionModalOpen || isSimulationActive}
      />

      <VisualLightboxModal
        slides={activeVisualSlides}
        activeIndex={lightboxSlideIndex}
        onChangeIndex={setLightboxSlideIndex}
        onClose={() => setLightboxSlideIndex(null)}
        onImageError={markBrokenUrl}
      />

      <Toast toast={toast} />
    </main>
  );
}
