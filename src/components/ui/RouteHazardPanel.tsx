'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  Compass,
  LocateFixed,
  MapPin,
  RotateCcw,
  Route,
  X,
} from 'lucide-react';
import type { RoutePickTarget } from '@/components/map/MapView';
import type {
  HazardsApiResponse,
  RouteEndpoint,
  RouteSafetyAnalysis,
  WatchlistItem,
} from '@/types/hazard';

type HazardSources = HazardsApiResponse['meta']['sources'];

interface RoutePanelMeta {
  originSnapDistanceMeters: number;
  destinationSnapDistanceMeters: number;
  attribution: string;
  candidateCount: number;
  selectedCandidateIndex: number;
  allCandidatesImpacted: boolean;
}

interface RouteHazardPanelProps {
  origin: RouteEndpoint | null;
  destination: RouteEndpoint | null;
  routePickTarget: RoutePickTarget | null;
  routeAnalysis: RouteSafetyAnalysis | null;
  routeMeta: RoutePanelMeta | null;
  sourceStatuses: HazardSources | null;
  lastUpdatedAt: string | null;
  isLive: boolean;
  hasUserLocation: boolean;
  isRouting: boolean;
  isSimulationActive: boolean;
  error: string | null;
  watchlist: WatchlistItem[];
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onStartPick: (target: RoutePickTarget) => void;
  onUseMyLocationAsOrigin: () => void;
  onSelectWatchlistEndpoint: (target: RoutePickTarget, item: WatchlistItem) => void;
  onClearEndpoint: (target: RoutePickTarget) => void;
  onSwapEndpoints?: () => void;
  onResetAll?: () => void;
  onCalculate: () => void;
  onClearRoute: () => void;
}

const SOURCE_ROWS = [
  { key: 'MAGMA_API', label: 'MAGMA / PVMBG' },
  { key: 'BMKG', label: 'BMKG' },
  { key: 'USGS', label: 'USGS' },
] as const;

const HIT_LABELS: Record<string, string> = {
  HAZARD_RADIUS: 'Radius bahaya',
  KRB_ZONE: 'Kawasan Rawan Bencana',
  VONA_DIRECTION_CORRIDOR: 'Indikasi koridor VONA',
};

function formatCoordinate(value: number): string {
  return value.toFixed(5);
}

function formatStatus(status: RouteSafetyAnalysis['overallStatus']): string {
  switch (status) {
    case 'ADA_IRISAN_ZONA_BAHAYA':
      return 'Ditemukan irisan zona bahaya';
    case 'INDIKASI_KORIDOR_VONA':
      return 'Ada indikasi irisan koridor VONA';
    default:
      return 'Tidak ditemukan irisan pada dataset';
  }
}

export function RouteHazardPanel({
  origin,
  destination,
  routePickTarget,
  routeAnalysis,
  routeMeta,
  sourceStatuses,
  lastUpdatedAt,
  isLive,
  hasUserLocation,
  isRouting,
  isSimulationActive,
  error,
  watchlist,
  isOpen: controlledIsOpen,
  onOpenChange,
  onStartPick,
  onUseMyLocationAsOrigin,
  onSelectWatchlistEndpoint,
  onClearEndpoint,
  onSwapEndpoints,
  onResetAll,
  onCalculate,
  onClearRoute,
}: RouteHazardPanelProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const isOpen = controlledIsOpen ?? internalIsOpen;
  const setIsOpen = (next: boolean) => {
    setInternalIsOpen(next);
    onOpenChange?.(next);
  };

  // Sembunyikan panel sementara saat mode pilih titik peta aktif agar peta terbuka penuh
  if (routePickTarget) {
    return null;
  }

  const formattedUpdatedAt =
    lastUpdatedAt && Number.isFinite(Date.parse(lastUpdatedAt))
      ? new Date(lastUpdatedAt).toLocaleString('id-ID')
      : 'Waktu pembaruan tidak tersedia';

  const canCalculate =
    Boolean(origin && destination) &&
    !isRouting &&
    !(
      origin &&
      destination &&
      origin.coordinates[0] === destination.coordinates[0] &&
      origin.coordinates[1] === destination.coordinates[1]
    );

  const hasAnyRouteState = Boolean(origin || destination || routeAnalysis || error);

  const endpointRows: {
    target: RoutePickTarget;
    title: string;
    dotColor: string;
    endpoint: RouteEndpoint | null;
  }[] = [
    { target: 'ORIGIN', title: 'Titik asal', dotColor: 'bg-emerald-600', endpoint: origin },
    { target: 'DESTINATION', title: 'Titik tujuan', dotColor: 'bg-rose-600', endpoint: destination },
  ];

  const isStatusAlert =
    routeAnalysis?.overallStatus === 'ADA_IRISAN_ZONA_BAHAYA' ||
    routeAnalysis?.overallStatus === 'INDIKASI_KORIDOR_VONA';

  return (
    <>
      {!isOpen && !isSimulationActive ? (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-expanded={false}
          aria-label="Buka fitur cek bahaya rute"
          className="fixed right-3 top-[calc(var(--sigap-topbar-bottom,68px)+0.5rem)] z-[465] inline-flex h-10 items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 px-3.5 text-xs font-bold text-slate-800 shadow-lg backdrop-blur-md transition hover:bg-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 md:right-4 md:h-11 md:px-4 md:text-sm"
        >
          <Route className="h-4 w-4 text-sky-600" aria-hidden="true" />
          <span>Cek Rute</span>
          {routeAnalysis ? (
            <span
              className={`ml-0.5 h-2 w-2 rounded-full ${
                isStatusAlert ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
              aria-hidden="true"
            />
          ) : null}
        </button>
      ) : null}

      {isOpen ? (
        <section
          aria-label="Analisis bahaya sepanjang rute"
          className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom,0px)+0.5rem)] top-auto z-[475] flex max-h-[min(78dvh,680px)] w-auto flex-col overflow-hidden overscroll-contain rounded-2xl border border-slate-200/90 bg-white/95 shadow-2xl backdrop-blur-xl md:inset-x-auto md:right-4 md:top-[calc(var(--sigap-topbar-bottom,68px)+0.5rem)] md:bottom-auto md:max-h-[calc(100dvh-var(--sigap-topbar-bottom,68px)-1rem)] md:w-[23.5rem]"
        >
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/90 bg-slate-50/70 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-sky-700">
                <Compass className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-extrabold text-slate-900">Cek Bahaya Rute</h2>
                <p className="truncate text-[11px] text-slate-500">
                  Irisan jalur jalan dengan zona bahaya aktif
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {origin && destination && onSwapEndpoints ? (
                <button
                  type="button"
                  onClick={onSwapEndpoints}
                  disabled={isRouting}
                  title="Tukar titik asal dan tujuan"
                  aria-label="Tukar titik asal dan tujuan"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-40"
                >
                  <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
              {hasAnyRouteState && onResetAll ? (
                <button
                  type="button"
                  onClick={onResetAll}
                  disabled={isRouting}
                  title="Reset semua titik & hasil rute"
                  aria-label="Reset semua titik dan hasil rute"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Tutup panel cek bahaya rute"
                className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </header>

          <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain touch-pan-y p-3.5 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
            {endpointRows.map(({ target, title, dotColor, endpoint }) => (
              <div
                key={target}
                className="rounded-xl border border-slate-200/90 bg-white p-3 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      <span className={`h-2 w-2 rounded-full ${dotColor}`} aria-hidden="true" />
                      {title}
                    </p>
                    {endpoint ? (
                      <>
                        <p className="mt-1 break-words text-sm font-bold text-slate-900">
                          {endpoint.label}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                          {formatCoordinate(endpoint.coordinates[1])},{' '}
                          {formatCoordinate(endpoint.coordinates[0])} · {endpoint.source}
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-xs text-slate-400">Belum ditentukan</p>
                    )}
                  </div>
                  {endpoint ? (
                    <button
                      type="button"
                      onClick={() => onClearEndpoint(target)}
                      disabled={isRouting}
                      className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
                    >
                      Hapus
                    </button>
                  ) : null}
                </div>

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onStartPick(target)}
                    disabled={isRouting}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 transition hover:bg-sky-100 active:scale-95 disabled:opacity-40"
                  >
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    Pilih di peta
                  </button>
                  {target === 'ORIGIN' ? (
                    <button
                      type="button"
                      onClick={onUseMyLocationAsOrigin}
                      disabled={!hasUserLocation || isRouting}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 active:scale-95 disabled:opacity-40"
                    >
                      <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
                      Lokasi saya
                    </button>
                  ) : null}
                </div>

                {watchlist.length > 0 ? (
                  <select
                    aria-label={`Pilih ${title.toLowerCase()} dari titik pantau`}
                    value=""
                    disabled={isRouting}
                    onChange={(event) => {
                      const item = watchlist.find((entry) => entry.id === event.target.value);
                      if (item) onSelectWatchlistEndpoint(target, item);
                    }}
                    className="mt-2 min-h-9 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 text-xs font-medium text-slate-700 focus:border-sky-500 focus:bg-white focus:outline-none disabled:opacity-40"
                  >
                    <option value="">Gunakan titik pantau tersimpan…</option>
                    {watchlist.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
            ))}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onCalculate}
                disabled={!canCalculate}
                className="min-h-11 flex-1 rounded-xl bg-sky-600 px-3.5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-sky-700 active:scale-98 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
              >
                {isRouting ? 'Menganalisis rute…' : 'Analisis Bahaya Rute'}
              </button>
              {routeAnalysis || error ? (
                <button
                  type="button"
                  onClick={onClearRoute}
                  className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Hapus hasil
                </button>
              ) : null}
            </div>

            {error ? (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-800"
              >
                {error}
              </p>
            ) : null}

            {routeAnalysis ? (
              <div
                className={`space-y-2.5 rounded-xl border p-3 ${
                  isStatusAlert
                    ? 'border-amber-300/90 bg-amber-50/60'
                    : 'border-emerald-200/90 bg-emerald-50/50'
                }`}
              >
                <div className="flex items-start gap-2">
                  {isStatusAlert ? (
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                      aria-hidden="true"
                    />
                  ) : (
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                      aria-hidden="true"
                    />
                  )}
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      Hasil analisis
                    </p>
                    <p className="mt-0.5 text-sm font-extrabold text-slate-900">
                      {formatStatus(routeAnalysis.overallStatus)}
                    </p>
                  </div>
                </div>

                {routeMeta && routeMeta.candidateCount > 0 ? (
                  <p className="text-[11px] font-medium text-slate-600">
                    Rute terpilih: {routeMeta.selectedCandidateIndex + 1} dari{' '}
                    {routeMeta.candidateCount} alternatif jalan OSRM.
                  </p>
                ) : null}

                {routeMeta?.allCandidatesImpacted ? (
                  <p className="rounded-lg border border-amber-300 bg-amber-100/80 p-2.5 text-xs font-semibold leading-relaxed text-amber-950">
                    Semua alternatif rute yang diperiksa masih beririsan dengan zona bahaya.
                    Rute terpilih merupakan opsi dengan paparan terendah, bukan rute aman resmi.
                  </p>
                ) : null}

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-slate-200/80 bg-white p-2">
                    <p className="text-[10px] text-slate-500">Jarak jalan</p>
                    <p className="text-sm font-extrabold tabular-nums text-slate-900">
                      {routeAnalysis.distanceKm.toFixed(1)} km
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200/80 bg-white p-2">
                    <p className="text-[10px] text-slate-500">Estimasi durasi</p>
                    <p className="text-sm font-extrabold tabular-nums text-slate-900">
                      {routeAnalysis.durationMinutes === null
                        ? '—'
                        : `${Math.round(routeAnalysis.durationMinutes)} menit`}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200/80 bg-white p-2">
                    <p className="text-[10px] text-slate-500">Panjang irisan</p>
                    <p className="text-sm font-extrabold tabular-nums text-slate-900">
                      {routeAnalysis.totalFindingLengthKm.toFixed(2)} km
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200/80 bg-white p-2">
                    <p className="text-[10px] text-slate-500">Bencana terindikasi</p>
                    <p className="text-sm font-extrabold tabular-nums text-slate-900">
                      {routeAnalysis.hits.length}
                    </p>
                  </div>
                </div>

                {routeAnalysis.hits.length > 0 ? (
                  <div className="space-y-2">
                    {routeAnalysis.hits.map((hit) => (
                      <div
                        key={hit.hazardId}
                        className="rounded-lg border border-slate-200 bg-white p-2.5"
                      >
                        <p className="text-xs font-bold text-slate-900">{hit.hazardTitle}</p>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {hit.severity} · {hit.intersectedLengthKm.toFixed(2)} km beririsan
                        </p>
                        <p className="mt-1 text-[10px] leading-relaxed text-slate-600">
                          {hit.hitTypes.map((type) => HIT_LABELS[type] ?? type).join(' · ')}
                        </p>
                        {hit.krbZones.length > 0 ? (
                          <p className="mt-1 text-[10px] text-slate-600">
                            {hit.krbZones
                              .map((zone) => `${zone.label} (${zone.level})`)
                              .join(', ')}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {routeMeta ? (
                  <div className="space-y-1 border-t border-slate-200/80 pt-2 text-[10px] leading-relaxed text-slate-500">
                    <p>
                      Snap asal: {Math.round(routeMeta.originSnapDistanceMeters)} m · tujuan:{' '}
                      {Math.round(routeMeta.destinationSnapDistanceMeters)} m
                    </p>
                    <p>{routeMeta.attribution}</p>
                  </div>
                ) : null}

                {routeAnalysis.isFallbackStraightLine ? (
                  <p className="text-[10px] font-semibold text-amber-800">
                    Geometri garis lurus perkiraan, bukan rute jalan.
                  </p>
                ) : null}

                <p className="text-[10px] leading-relaxed text-slate-500">
                  Hasil menunjukkan irisan geometri dengan data yang tersedia, bukan kepastian
                  paparan atau rekomendasi jalur evakuasi resmi. “Tidak ditemukan” bukan jaminan
                  rute aman.
                </p>
              </div>
            ) : null}

            <div className="rounded-xl border border-slate-200/90 bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Cakupan data bahaya
                </p>
                <span
                  className={`text-[10px] font-bold ${
                    isLive ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {isLive ? 'Koneksi tersedia' : 'Snapshot / luring'}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-slate-500">{formattedUpdatedAt}</p>

              {sourceStatuses ? (
                <div className="mt-2 space-y-1.5">
                  {SOURCE_ROWS.map((row) => {
                    const status = sourceStatuses[row.key];
                    return (
                      <div
                        key={row.key}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="text-slate-600">{row.label}</span>
                        <span
                          title={status.error}
                          className={
                            status.ok
                              ? 'font-semibold text-emerald-700'
                              : 'font-semibold text-amber-700'
                          }
                        >
                          {status.ok ? `Tersedia · ${status.count}` : 'Tidak tersedia'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-2 text-[10px] leading-relaxed text-amber-800">
                  Metadata sumber tidak tersimpan pada snapshot ini. Cakupan sumber tidak dapat
                  dipastikan sampai data terbaru berhasil dimuat.
                </p>
              )}
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
