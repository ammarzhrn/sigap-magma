'use client';

import { BookOpen, FlaskConical, SlidersHorizontal, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import type { HazardSeverity } from '@/types/hazard';
import { NEUTRAL_BADGE, SEVERITY_THEME, type ViewMode } from './uiShared';
import { PWAInstallPrompt } from './PWAInstallPrompt';

export interface TopBarProps {
  /** Status keamanan lokasi pengguna; null jika lokasi belum tersedia. */
  userStatus: HazardSeverity | null;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  isSimulationActive: boolean;
  onToggleSimulation: () => void;
  onOpenEducation: () => void;
  /** False jika pengambilan data terbaru gagal; indikator berubah menjadi abu-abu. */
  isLive?: boolean;
  /** Timestamp ISO data terakhir untuk ditampilkan saat mode offline/cache aktif. */
  lastUpdatedAt?: string | null;
  /** Kartu pratinjau visual khusus layar ponsel (relatif di bawah Simulasi & Edukasi). */
  mobileVisualPreview?: ReactNode;
}

const VIEW_MODES: ReadonlyArray<{ value: ViewMode; label: string; icon: typeof Users }> = [
  { value: 'WARGA', label: 'Mode Warga', icon: Users },
  { value: 'TEKNIS', label: 'Mode Teknis', icon: SlidersHorizontal },
];

function formatCompactTime(isoString: string): string | null {
  const parsed = Date.parse(isoString);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function TopBar({
  userStatus,
  viewMode,
  onViewModeChange,
  isSimulationActive,
  onToggleSimulation,
  onOpenEducation,
  isLive = true,
  lastUpdatedAt = null,
  mobileVisualPreview = null,
}: TopBarProps) {
  const theme = userStatus ? SEVERITY_THEME[userStatus] : null;
  const offlineTimeLabel = !isLive && lastUpdatedAt ? formatCompactTime(lastUpdatedAt) : null;

  return (
    <header className="sigap-topbar p-2 sm:p-4">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2">
        {/* Pill status lokasi - hidden di mobile browser & PWA (< 768px atau standalone), tampil di desktop saja */}
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-auto hidden md:flex [@media(display-mode:standalone)]:hidden items-center gap-2 rounded-full border border-slate-200/80 bg-white/90 py-1.5 pl-1.5 pr-3 shadow-lg backdrop-blur-md"
        >
          <span
            title={
              offlineTimeLabel
                ? `Mode offline — menampilkan data terakhir pukul ${offlineTimeLabel}`
                : undefined
            }
            className={`flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-bold ${
              isLive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
            }`}
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              {isLive ? (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75 motion-reduce:animate-none" />
              ) : null}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  isLive ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
              />
            </span>
            {isLive ? 'LIVE' : offlineTimeLabel ? `OFFLINE · ${offlineTimeLabel}` : 'OFFLINE'}
          </span>
          <span className="text-sm text-slate-600">Lokasi Anda</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-sm font-bold ring-1 ring-inset ${
              theme ? theme.badge : NEUTRAL_BADGE
            }`}
          >
            {theme ? theme.label : 'Belum aktif'}
          </span>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <PWAInstallPrompt />
          
          {/* Segmented toggle */}
          <div
            role="radiogroup"
            aria-label="Mode tampilan"
            className="relative grid grid-cols-2 rounded-full border border-slate-200/80 bg-slate-100/90 p-1 shadow-lg backdrop-blur-md"
          >
            <span
              aria-hidden="true"
              className={`absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-full bg-white shadow transition-transform duration-300 ease-out motion-reduce:transition-none ${
                viewMode === 'TEKNIS' ? 'translate-x-full' : 'translate-x-0'
              }`}
            />
            {VIEW_MODES.map(({ value, label, icon: Icon }) => {
              const isActive = viewMode === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  onClick={() => onViewModeChange(value)}
                  className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    isActive ? 'text-slate-900' : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-pressed={isSimulationActive}
            onClick={onToggleSimulation}
            className={`flex h-10 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold shadow-lg backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
              isSimulationActive
                ? 'border-violet-600 bg-violet-600 text-white hover:bg-violet-700'
                : 'border-slate-200/80 bg-white/90 text-slate-700 hover:bg-white'
            }`}
          >
            <FlaskConical className="h-4 w-4" aria-hidden="true" />
            Simulasi
          </button>

          <button
            type="button"
            onClick={onOpenEducation}
            className="flex h-10 items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/90 px-4 text-sm font-semibold text-slate-700 shadow-lg backdrop-blur-md transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            Edukasi
          </button>
        </div>

        {mobileVisualPreview}
      </div>
    </header>
  );
}
