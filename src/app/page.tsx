'use client';

import { resolveBrowserLocation, type GeolocationFailure } from "@/lib/geolocation";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState , useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { Check, Info, ShieldAlert, X, type LucideIcon } from 'lucide-react';
import type { MapViewFocusRequest, RoutePickTarget } from '@/components/map/MapView';
import { RouteHazardPanel } from '@/components/ui/RouteHazardPanel';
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
import { createRouteHazardAnalyzer } from '@/lib/routeHazardEngine';
import type {
  HazardCategory,
  HazardsApiResponse,
  LngLat,
  RouteEndpoint,
  RouteSafetyAnalysis,
  SourceStatus,
  UnifiedHazard,
  WatchlistItem,
} from '@/types/hazard';

/* -------------------------------------------------------------------------- */
/* Peta (hanya di browser)                                                    */
/* -------------------------------------------------------------------------- */

const MapView = dynamic(() => import('@/components/map/MapView').then((module) => module.MapView), {
  ssr: false,
  loading: () => <div aria-hidden="true" className="h-dvh w-screen animate-pulse bg-slate-200" />,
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

type HazardSources = HazardsApiResponse['meta']['sources'];

interface RouteCandidate {
  geometry: RouteSafetyAnalysis['geometry'];
  durationSeconds: number;
  distanceMeters: number;
}

interface RouteCalculation {
  origin: RouteEndpoint;
  destination: RouteEndpoint;
  candidates: RouteCandidate[];
  originSnapCoordinates: LngLat;
  destinationSnapCoordinates: LngLat;
  originToleranceKm: number;
  destinationToleranceKm: number;
  originSnapDistanceMeters: number;
  destinationSnapDistanceMeters: number;
  attribution: string;
}

interface RouteApiSuccess {
  candidates: RouteCandidate[];
  endpointTolerancesKm: { origin: number; destination: number };
  originSnapCoordinates: LngLat;
  destinationSnapCoordinates: LngLat;
  originSnapDistanceMeters: number;
  destinationSnapDistanceMeters: number;
  attribution: string;
}

function isRouteRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRouteApiSuccess(value: unknown): RouteApiSuccess {
  if (!isRouteRecord(value) || !Array.isArray(value.candidates)) {
    throw new Error('Respons routing tidak memiliki daftar kandidat yang valid.');
  }

  const candidates: RouteCandidate[] = value.candidates.flatMap((item) => {
    if (!isRouteRecord(item) || !isRouteRecord(item.geometry)) return [];

    const raw = item.geometry;
    if (
      raw.type !== 'Feature' ||
      !isRouteRecord(raw.geometry) ||
      raw.geometry.type !== 'LineString' ||
      !Array.isArray(raw.geometry.coordinates) ||
      raw.geometry.coordinates.length < 2
    ) return [];

    const valid = raw.geometry.coordinates.every((position) =>
      Array.isArray(position) &&
      position.length >= 2 &&
      typeof position[0] === 'number' &&
      Number.isFinite(position[0]) &&
      position[0] >= -180 &&
      position[0] <= 180 &&
      typeof position[1] === 'number' &&
      Number.isFinite(position[1]) &&
      position[1] >= -90 &&
      position[1] <= 90
    );

    if (
      !valid ||
      typeof item.distanceMeters !== 'number' ||
      !Number.isFinite(item.distanceMeters) ||
      item.distanceMeters <= 0 ||
      typeof item.durationSeconds !== 'number' ||
      !Number.isFinite(item.durationSeconds) ||
      item.durationSeconds < 0
    ) return [];

    return [{
      geometry: raw as unknown as RouteSafetyAnalysis['geometry'],
      distanceMeters: item.distanceMeters,
      durationSeconds: item.durationSeconds,
    }];
  });

  const tolerances = value.endpointTolerancesKm;
  const waypoints = value.snappedWaypoints;

  const readCoordinates = (point: unknown): LngLat | null => {
    if (!isRouteRecord(point) || !Array.isArray(point.coordinates)) return null;
    const [lng, lat] = point.coordinates;
    if (
      typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180 ||
      typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90
    ) return null;
    return [lng, lat];
  };

  if (
    candidates.length === 0 ||
    !isRouteRecord(tolerances) ||
    typeof tolerances.origin !== 'number' ||
    !Number.isFinite(tolerances.origin) ||
    tolerances.origin < 0 ||
    typeof tolerances.destination !== 'number' ||
    !Number.isFinite(tolerances.destination) ||
    tolerances.destination < 0 ||
    !isRouteRecord(waypoints) ||
    !isRouteRecord(waypoints.origin) ||
    !isRouteRecord(waypoints.destination) ||
    typeof waypoints.origin.distanceMeters !== 'number' ||
    !Number.isFinite(waypoints.origin.distanceMeters) ||
    waypoints.origin.distanceMeters < 0 ||
    typeof waypoints.destination.distanceMeters !== 'number' ||
    !Number.isFinite(waypoints.destination.distanceMeters) ||
    waypoints.destination.distanceMeters < 0 ||
    typeof value.attribution !== 'string'
  ) {
    throw new Error('Metadata routing atau snapping tidak lengkap.');
  }

  const originSnapCoordinates = readCoordinates(waypoints.origin);
  const destinationSnapCoordinates = readCoordinates(waypoints.destination);

  if (!originSnapCoordinates || !destinationSnapCoordinates) {
    throw new Error('Koordinat waypoint hasil snapping tidak valid.');
  }

  return {
    candidates,
    endpointTolerancesKm: {
      origin: tolerances.origin,
      destination: tolerances.destination,
    },
    originSnapCoordinates,
    destinationSnapCoordinates,
    originSnapDistanceMeters: waypoints.origin.distanceMeters,
    destinationSnapDistanceMeters: waypoints.destination.distanceMeters,
    attribution: value.attribution,
  };
}

interface HazardsSnapshot {
  hazards: UnifiedHazard[];
  generatedAt: string;
  savedAt: string;
  /** Tidak tersedia pada snapshot v1 lama. */
  sources?: HazardSources;
}

function isSourceStatus(value: unknown): value is SourceStatus {
  if (typeof value !== 'object' || value === null) return false;

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.ok === 'boolean' &&
    typeof candidate.count === 'number' &&
    Number.isFinite(candidate.count) &&
    candidate.count >= 0 &&
    (candidate.error === undefined || typeof candidate.error === 'string')
  );
}

function isHazardSources(value: unknown): value is HazardSources {
  if (typeof value !== 'object' || value === null) return false;

  const candidate = value as Record<string, unknown>;

  return (
    isSourceStatus(candidate.MAGMA_API) &&
    isSourceStatus(candidate.BMKG) &&
    isSourceStatus(candidate.USGS) &&
    isSourceStatus(candidate.MAGMA_MOCK)
  );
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
      sources: isHazardSources(candidate.sources) ? candidate.sources : undefined,
    };
  } catch {
    return null;
  }
}

function saveHazardsSnapshot(
  hazards: UnifiedHazard[],
  generatedAt: string,
  sources: HazardSources,
): void {
  if (hazards.length === 0) return;
  try {
    const snapshot: HazardsSnapshot = {
      hazards,
      generatedAt,
      savedAt: new Date().toISOString(),
      sources,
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

function Toast({
  toast,
  onDismiss,
  offsetForPickBanner = false,
}: {
  toast: ToastState | null;
  onDismiss: () => void;
  offsetForPickBanner?: boolean;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none fixed left-1/2 z-[1600] w-[calc(100%-1rem)] max-w-sm md:top-20 ${
        offsetForPickBanner
          ? 'max-md:top-[calc(var(--sigap-topbar-bottom,68px)+68px)]'
          : 'max-md:top-[calc(var(--sigap-topbar-bottom,68px)+8px)]'
      }`}
      style={{ transform: 'translateX(-50%)' }}
    >
      {toast ? <ToastBubble key={toast.id} toast={toast} onDismiss={onDismiss} /> : null}
    </div>
  );
}

function ToastBubble({ toast, onDismiss }: { toast: ToastState; onDismiss: () => void }) {
  const { icon: Icon, iconWrap } = TOAST_STYLES[toast.tone];
  return (
    <div className="sigap-toast pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-slate-200/85 bg-white/95 py-2.5 pl-3.5 pr-2.5 shadow-2xl backdrop-blur-xl">
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${iconWrap}`}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <p className="min-w-0 flex-1 text-xs font-medium leading-snug text-slate-800 sm:text-sm">
        {toast.message}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Tutup notifikasi"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 active:scale-95"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Halaman utama                                                              */
/* -------------------------------------------------------------------------- */

const subscribeNoop = () => () => {};
let cachedInitialSnapshot: ReturnType<typeof loadHazardsSnapshot> | undefined;
function getClientSnapshotOnce() {
  if (cachedInitialSnapshot === undefined) {
    cachedInitialSnapshot = loadHazardsSnapshot();
  }
  return cachedInitialSnapshot;
}

let cachedSharedHazardId: string | null | undefined;
function getSharedHazardIdOnce(): string | null {
  if (cachedSharedHazardId === undefined) {
    cachedSharedHazardId =
      new URLSearchParams(window.location.search).get('hazard')?.trim() || null;
  }
  return cachedSharedHazardId;
}

let cachedDefaultCoords: LngLat | null | undefined;
function getSavedDefaultCoordsOnce(): LngLat | null {
  if (cachedDefaultCoords === undefined) {
    const pref = loadLocationPref();
    cachedDefaultCoords = pref?.mode === 'DEFAULT' ? pref.coordinates : null;
  }
  return cachedDefaultCoords;
}

function subscribeOnlineStatus(callback: () => void): () => void {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function getBrowserOnlineStatus(): boolean {
  return window.navigator.onLine;
}

export default function HomePage() {
  const [userCoordsState, setUserCoords] = useState<LngLat | null | undefined>(undefined);
  const [isPermissionModalOpen, setIsPermissionModalOpen] = useState(false);
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('WARGA');
  const [isSimulationActive, setIsSimulationActive] = useState(false);
  const [radiusMultiplier, setRadiusMultiplier] = useState(1);
  const [selectedHazardIdState, setSelectedHazardId] = useState<string | null | undefined>(undefined);
  const [isSafeZoneVisibleState, setIsSafeZoneVisible] = useState<boolean | undefined>(undefined);
  const [safeZoneFocusNonce, setSafeZoneFocusNonce] = useState(0);
  const [isCardExpanded, setIsCardExpanded] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    hazardId: string | undefined;
    index: number;
  } | null>(null);


  const [isEducationOpen, setIsEducationOpen] = useState(false);
  const [activeEducationCategory, setActiveEducationCategory] = useState<HazardCategory | null>(null);
  const [mapCenter, setMapCenter] = useState<LngLat>(DEFAULT_LOCATION.coordinates);
  const [isPickingLocation, setIsPickingLocation] = useState(false);
  const [pickedCoords, setPickedCoords] = useState<LngLat | null>(null);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [activeReferenceCoords, setActiveReferenceCoords] = useState<LngLat | null>(null);
  const [externalWatchlistId, setExternalWatchlistId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<MapViewFocusRequest | null>(null);

  const [routeOrigin, setRouteOrigin] = useState<RouteEndpoint | null>(null);
  const [routeDestination, setRouteDestination] = useState<RouteEndpoint | null>(null);
  const [routePickTarget, setRoutePickTarget] = useState<RoutePickTarget | null>(null);
  const [routeCalculation, setRouteCalculation] = useState<RouteCalculation | null>(null);
  const [isRouteLoading, setIsRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const routeRequestIdRef = useRef(0);

  const [liveHazards, setHazards] = useState<UnifiedHazard[] | null>(null);
  const [isLoadingState, setIsLoading] = useState<boolean>(true);
  const [isFeedOnline, setIsLive] = useState<boolean>(true);
  const [liveLastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [liveHazardSources, setHazardSources] = useState<HazardSources | null>(null);



  const clientSnapshot = useSyncExternalStore(subscribeNoop, getClientSnapshotOnce, () => null);
  const isBrowserOnline = useSyncExternalStore(
    subscribeOnlineStatus,
    getBrowserOnlineStatus,
    () => true,
  );
  const sharedHazardIdFromUrl = useSyncExternalStore(
    subscribeNoop,
    getSharedHazardIdOnce,
    () => null,
  );
  const savedDefaultCoords = useSyncExternalStore(
    subscribeNoop,
    getSavedDefaultCoordsOnce,
    () => null,
  );

  const hazards = useMemo(() => liveHazards ?? clientSnapshot?.hazards ?? [], [liveHazards, clientSnapshot]);
  const lastUpdatedAt = liveLastUpdatedAt ?? clientSnapshot?.generatedAt ?? null;
  const hazardSources = liveHazardSources ?? clientSnapshot?.sources ?? null;
  const isLoading = isLoadingState && hazards.length === 0;
  const isLive = isBrowserOnline && isFeedOnline;
  const userCoords = userCoordsState !== undefined ? userCoordsState : savedDefaultCoords;
  const selectedHazardId =
    selectedHazardIdState !== undefined ? selectedHazardIdState : sharedHazardIdFromUrl;
  const isSafeZoneVisible =
    isSafeZoneVisibleState !== undefined
      ? isSafeZoneVisibleState
      : Boolean(sharedHazardIdFromUrl);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastIdRef = useRef(0);
  const watchlistCountRef = useRef<number | null>(null);
  const hasNotifiedFetchFailureRef = useRef(false);
  const hasLoadedFreshDataRef = useRef(false);

  const showToast = useCallback((message: string, tone: ToastTone = 'success'): void => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, message, tone });
  }, []);

  const dismissToast = useCallback((): void => setToast(null), []);

  useEffect(() => {
    const syncKeyboardState = () => {
      const isMobile = window.matchMedia('(max-width: 767px)').matches;
      if (!isMobile) {
        document.documentElement.dataset.keyboardOpen = 'false';
        document.documentElement.style.setProperty('--sigap-keyboard-offset', '0px');
        return;
      }
      const vv = window.visualViewport;
      const activeTag = document.activeElement?.tagName;
      const isTextFocused = activeTag === 'INPUT' || activeTag === 'TEXTAREA';
      const heightDiff = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      const isOpen = heightDiff > 110 || isTextFocused;
      document.documentElement.dataset.keyboardOpen = isOpen ? 'true' : 'false';
      document.documentElement.style.setProperty(
        '--sigap-keyboard-offset',
        `${Math.round(heightDiff)}px`,
      );
    };

    syncKeyboardState();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncKeyboardState);
    vv?.addEventListener('scroll', syncKeyboardState);
    window.addEventListener('focusin', syncKeyboardState);
    window.addEventListener('focusout', () => window.setTimeout(syncKeyboardState, 80));
    window.addEventListener('resize', syncKeyboardState);
    return () => {
      vv?.removeEventListener('resize', syncKeyboardState);
      vv?.removeEventListener('scroll', syncKeyboardState);
      window.removeEventListener('focusin', syncKeyboardState);
      window.removeEventListener('resize', syncKeyboardState);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /* ----- Preferensi lokasi & silent geolocation ----- */
  useEffect(() => {
    const sharedHazardId = getSharedHazardIdOnce();
    const savedPref = loadLocationPref();
    if (savedPref?.mode === 'DEFAULT') {
      return;
    }

    const trySilentGeolocation = () => {
      void resolveBrowserLocation({ preferFastCoarse: true })
        .then((coords) => {
          setUserCoords(coords);
        })
        .catch(() => {
          if (sharedHazardId) setUserCoords(DEFAULT_LOCATION.coordinates);
        });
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
      queueMicrotask(() => setIsPermissionModalOpen(true));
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
        setHazardSources(body.meta.sources);
        setIsLive(
          window.navigator.onLine &&
            Boolean(
              body.meta.sources.MAGMA_API?.ok ||
                body.meta.sources.BMKG.ok ||
                body.meta.sources.USGS.ok,
            ),
        );
        saveHazardsSnapshot(body.hazards, body.meta.generatedAt, body.meta.sources);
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
  const deferredMultiplier = useDeferredValue(appliedMultiplier);

  const effectiveHazards = useMemo(
    () => applyRadiusMultiplier(hazards, deferredMultiplier),
    [hazards, deferredMultiplier],
  );

  const routeAnalysisResult = useMemo(() => {
    if (!routeCalculation) {
      return {
        analysis: null,
        error: null,
        candidateCount: 0,
        selectedCandidateIndex: -1,
        allCandidatesImpacted: false,
      };
    }

    try {
      const analyze = createRouteHazardAnalyzer(effectiveHazards);
      const evaluated = routeCalculation.candidates.map((candidate, index) => ({
        index,
        candidate,
        analysis: analyze(
          routeCalculation.origin,
          routeCalculation.destination,
          candidate.geometry,
          {
            durationMinutes: candidate.durationSeconds / 60,
            originSnapCoordinates: routeCalculation.originSnapCoordinates,
            destinationSnapCoordinates: routeCalculation.destinationSnapCoordinates,
            originToleranceKm: routeCalculation.originToleranceKm,
            destinationToleranceKm: routeCalculation.destinationToleranceKm,
            isFallbackStraightLine: false,
          },
        ),
      }));

      const severityRank: Record<string, number> = {
        AWAS: 4,
        SIAGA: 3,
        WASPADA: 2,
        AMAN: 0,
      };

      const hasDangerIntersection = (analysis: RouteSafetyAnalysis) =>
        analysis.hits.some((hit) =>
          hit.hitTypes.includes('HAZARD_RADIUS') ||
          hit.hitTypes.includes('KRB_ZONE')
        );

      evaluated.sort((a, b) => {
        const dangerDifference =
          Number(hasDangerIntersection(a.analysis)) -
          Number(hasDangerIntersection(b.analysis));
        if (dangerDifference !== 0) return dangerDifference;

        const severityA = Math.max(
          0,
          ...a.analysis.hits
            .filter((hit) =>
              hit.hitTypes.includes('HAZARD_RADIUS') ||
              hit.hitTypes.includes('KRB_ZONE')
            )
            .map((hit) => severityRank[hit.severity] ?? 0),
        );
        const severityB = Math.max(
          0,
          ...b.analysis.hits
            .filter((hit) =>
              hit.hitTypes.includes('HAZARD_RADIUS') ||
              hit.hitTypes.includes('KRB_ZONE')
            )
            .map((hit) => severityRank[hit.severity] ?? 0),
        );
        if (severityA !== severityB) return severityA - severityB;

        if (a.analysis.totalFindingLengthKm !== b.analysis.totalFindingLengthKm) {
          return a.analysis.totalFindingLengthKm - b.analysis.totalFindingLengthKm;
        }

        const vonaA = a.analysis.hits.some((hit) =>
          hit.hitTypes.includes('VONA_DIRECTION_CORRIDOR')
        );
        const vonaB = b.analysis.hits.some((hit) =>
          hit.hitTypes.includes('VONA_DIRECTION_CORRIDOR')
        );
        if (vonaA !== vonaB) return Number(vonaA) - Number(vonaB);

        return a.candidate.durationSeconds - b.candidate.durationSeconds;
      });

      const selected = evaluated[0];
      return {
        analysis: selected.analysis,
        error: null,
        candidateCount: evaluated.length,
        selectedCandidateIndex: selected.index,
        allCandidatesImpacted: evaluated.every(({ analysis }) =>
          hasDangerIntersection(analysis)
        ),
      };
    } catch (error) {
      return {
        analysis: null,
        error: error instanceof Error ? error.message : 'Analisis geometri rute gagal.',
        candidateCount: routeCalculation.candidates.length,
        selectedCandidateIndex: -1,
        allCandidatesImpacted: false,
      };
    }
  }, [routeCalculation, effectiveHazards]);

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

  const lightboxSlideIndex =
    lightboxState && lightboxState.hazardId === activeHazard?.id ? lightboxState.index : null;

  const setLightboxSlideIndex = useCallback(
    (nextIdx: number | null) => {
      setLightboxState(
        nextIdx === null ? null : { hazardId: activeHazard?.id, index: nextIdx },
      );
    },
    [activeHazard?.id],
  );

  const handleOpenVisualSlideById = useCallback(
    (slideId: string) => {
      const idx = activeVisualSlides.findIndex((slide) => slide.id === slideId);
      setLightboxState({ hazardId: activeHazard?.id, index: idx >= 0 ? idx : 0 });
    },
    [activeVisualSlides, activeHazard?.id],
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
      if (visible && activeHazard) {
        if (selectedHazardId !== activeHazard.id) {
          setSelectedHazardId(activeHazard.id);
        }
        if (typeof window !== 'undefined' && !window.matchMedia('(min-width: 768px)').matches) {
          setIsCardExpanded(false);
        }
        setSafeZoneFocusNonce((prev) => prev + 1);
      }
      showToast(
        visible ? 'Batas zona bahaya & vektor menjauh ditampilkan.' : 'Batas zona bahaya disembunyikan.',
        visible ? 'success' : 'info',
      );
    },
    [activeHazard, selectedHazardId, showToast],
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
    setIsLocatingUser(true);
    void resolveBrowserLocation()
      .then((coords) => {
        setUserCoords(coords);
        handleFocusLocation(coords);
        setIsLocatingUser(false);
      })
      .catch((err: unknown) => {
        setIsLocatingUser(false);
        const failure = err as Partial<GeolocationFailure>;
        if (failure.isPermissionDenied) {
          setIsPermissionModalOpen(true);
          return;
        }
        if (userCoords) {
          handleFocusLocation(userCoords);
          showToast('Sinyal lokasi sedang lemah. Menampilkan posisi terakhir Anda.', 'info');
        } else {
          setIsPermissionModalOpen(true);
        }
      });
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

  const handleSetRouteEndpoint = (
    target: RoutePickTarget,
    endpoint: RouteEndpoint | null,
  ): void => {
    routeRequestIdRef.current += 1;
    if (target === 'ORIGIN') setRouteOrigin(endpoint);
    else setRouteDestination(endpoint);
    setRouteCalculation(null);
    setRouteError(null);
    setIsRouteLoading(false);
  };

  const [isRoutePanelOpen, setIsRoutePanelOpen] = useState(false);

  const handleStartRoutePick = (target: RoutePickTarget): void => {
    setIsPickingLocation(false);
    setRouteError(null);
    setIsRoutePanelOpen(true);
    setRoutePickTarget(target);
  };

  const handleCancelRoutePick = (): void => {
    setRoutePickTarget(null);
    setIsRoutePanelOpen(true);
  };

  const handlePickRouteEndpoint = (coordinates: LngLat): void => {
    if (!routePickTarget) return;

    handleSetRouteEndpoint(routePickTarget, {
      label: routePickTarget === 'ORIGIN' ? 'Titik asal dari peta' : 'Titik tujuan dari peta',
      coordinates,
      source: 'PICKED',
    });
    setRoutePickTarget(null);
    setIsRoutePanelOpen(true);
  };

  const handleSwapRouteEndpoints = (): void => {
    routeRequestIdRef.current += 1;
    const prevOrigin = routeOrigin;
    const prevDestination = routeDestination;
    setRouteOrigin(prevDestination);
    setRouteDestination(prevOrigin);
    setRouteCalculation(null);
    setRouteError(null);
    setIsRouteLoading(false);
  };

  const handleResetAllRoute = (): void => {
    routeRequestIdRef.current += 1;
    setRouteOrigin(null);
    setRouteDestination(null);
    setRouteCalculation(null);
    setRouteError(null);
    setIsRouteLoading(false);
  };

  const handleSelectWatchlistRouteEndpoint = (
    target: RoutePickTarget,
    item: WatchlistItem,
  ): void => {
    handleSetRouteEndpoint(target, {
      label: item.label,
      coordinates: item.coordinates,
      source: 'WATCHLIST',
    });
  };

  const handleUseMyLocationAsOrigin = (): void => {
    if (!userCoords) {
      showToast('Lokasi pengguna belum tersedia.', 'warning');
      return;
    }

    handleSetRouteEndpoint('ORIGIN', {
      label: 'Lokasi saya',
      coordinates: userCoords,
      source: 'USER',
    });
  };

  const handleClearRouteResult = (): void => {
    routeRequestIdRef.current += 1;
    setRouteCalculation(null);
    setRouteError(null);
    setIsRouteLoading(false);
  };

  const handleCalculateRoute = async (): Promise<void> => {
    if (!routeOrigin || !routeDestination || isRouteLoading) return;

    const origin = routeOrigin;
    const destination = routeDestination;
    const requestId = ++routeRequestIdRef.current;

    setIsRouteLoading(true);
    setRouteError(null);
    setRouteCalculation(null);

    try {
      const response = await fetch('/api/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: origin.coordinates,
          destination: destination.coordinates,
        }),
      });

      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const message =
          isRouteRecord(payload) && typeof payload.error === 'string'
            ? payload.error
            : `Routing gagal (HTTP ${response.status}).`;
        throw new Error(message);
      }

      const route = parseRouteApiSuccess(payload);
      if (requestId !== routeRequestIdRef.current) return;

      setRouteCalculation({
        origin,
        destination,
        candidates: route.candidates,
        originSnapCoordinates: route.originSnapCoordinates,
        destinationSnapCoordinates: route.destinationSnapCoordinates,
        originToleranceKm: route.endpointTolerancesKm.origin,
        destinationToleranceKm: route.endpointTolerancesKm.destination,
        originSnapDistanceMeters: route.originSnapDistanceMeters,
        destinationSnapDistanceMeters: route.destinationSnapDistanceMeters,
        attribution: route.attribution,
      });
    } catch (error) {
      if (requestId !== routeRequestIdRef.current) return;
      setRouteError(
        error instanceof Error ? error.message : 'Tidak dapat menghitung rute saat ini.',
      );
    } finally {
      if (requestId === routeRequestIdRef.current) {
        setIsRouteLoading(false);
      }
    }
  };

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
        referenceCoords={activeReferenceCoords ?? userCoords}
        watchlist={watchlist}
        onSelectWatchlist={(item) => {
          setExternalWatchlistId(item.id);
          setActiveReferenceCoords(item.coordinates);
          setFocusRequest((prev) => ({ coordinates: item.coordinates, nonce: (prev?.nonce ?? 0) + 1 }));
          const nearest = analyzeUserRisk(item.coordinates, effectiveHazards).nearestHazard;
          if (nearest) {
            setSelectedHazardId(nearest.id);
          }
        }}
        focusRequest={focusRequest}
        safeZoneFocusNonce={safeZoneFocusNonce}
        onSelectHazard={setSelectedHazardId}
        onMapCenterChange={setMapCenter}
        isPickingLocation={isPickingLocation}
        pickedCoords={pickedCoords}
        onPickLocation={(coords) => setPickedCoords(coords)}
        onCancelPick={() => {
          setPickedCoords(null);
          setIsPickingLocation(false);
        }}
        routePickTarget={routePickTarget}
        onPickRouteEndpoint={handlePickRouteEndpoint}
        onCancelRoutePick={handleCancelRoutePick}
        routeAnalysis={routeAnalysisResult.analysis}
        routeOrigin={routeOrigin}
        routeDestination={routeDestination}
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
            hidden={isPickingLocation || Boolean(routePickTarget) || isEducationOpen || isPermissionModalOpen || isCardExpanded || isSimulationActive || isRoutePanelOpen}
          />
        }
      />

      <FloatingCard
        userCoords={userCoords}
        mapCenter={pickedCoords ?? mapCenter}
        isPickingLocation={isPickingLocation}
        pickedCoords={pickedCoords}
        onStartPickLocation={() => {
          setRoutePickTarget(null);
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
        externalSelectedWatchlistId={externalWatchlistId}
        onActiveReferenceCoordsChange={setActiveReferenceCoords}
        isLoading={isLoading}
        isRoutePicking={Boolean(routePickTarget)}
        onOpenRoutePanel={() => setIsRoutePanelOpen(true)}
      />

      <RouteHazardPanel
        origin={routeOrigin}
        destination={routeDestination}
        routePickTarget={routePickTarget}
        routeAnalysis={routeAnalysisResult.analysis}
        routeMeta={
          routeCalculation
            ? {
                originSnapDistanceMeters: routeCalculation.originSnapDistanceMeters,
                destinationSnapDistanceMeters: routeCalculation.destinationSnapDistanceMeters,
                attribution: routeCalculation.attribution,
                candidateCount: routeAnalysisResult.candidateCount,
                selectedCandidateIndex: routeAnalysisResult.selectedCandidateIndex,
                allCandidatesImpacted: routeAnalysisResult.allCandidatesImpacted,
              }
            : null
        }
        isSimulationActive={isSimulationActive}
        sourceStatuses={hazardSources}
        lastUpdatedAt={lastUpdatedAt}
        isLive={isLive}
        hasUserLocation={Boolean(userCoords)}
        isRouting={isRouteLoading}
        error={routeError ?? routeAnalysisResult.error}
        watchlist={watchlist}
        isOpen={isRoutePanelOpen}
        onOpenChange={setIsRoutePanelOpen}
        onStartPick={handleStartRoutePick}
        onUseMyLocationAsOrigin={handleUseMyLocationAsOrigin}
        onSelectWatchlistEndpoint={handleSelectWatchlistRouteEndpoint}
        onClearEndpoint={(target) => handleSetRouteEndpoint(target, null)}
        onSwapEndpoints={handleSwapRouteEndpoints}
        onResetAll={handleResetAllRoute}
        onCalculate={() => void handleCalculateRoute()}
        onClearRoute={handleClearRouteResult}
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
        hidden={isPickingLocation || Boolean(routePickTarget) || isEducationOpen || isPermissionModalOpen || isSimulationActive}
      />

      <VisualLightboxModal
        slides={activeVisualSlides}
        activeIndex={lightboxSlideIndex}
        onChangeIndex={(nextIdx) =>
          setLightboxState({ hazardId: activeHazard?.id, index: nextIdx })
        }
        onClose={() => setLightboxState(null)}
        onImageError={markBrokenUrl}
      />

      <Toast toast={toast} onDismiss={dismissToast} offsetForPickBanner={isPickingLocation} />
    </main>
  );
}
