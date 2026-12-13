'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { BookOpen, FileText, FlaskConical, Menu, SlidersHorizontal, Users, X } from 'lucide-react';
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
  /** Kartu pratinjau visual khusus layar ponsel (relatif di bawah switch Mode Warga / Mode Teknis). */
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
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const topRowRef = useRef<HTMLDivElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = topRowRef.current;
    if (!el) return;
    const syncTopBarBottom = () => {
      const rect = el.getBoundingClientRect();
      document.documentElement.style.setProperty(
        '--sigap-topbar-bottom',
        `${Math.max(56, Math.round(rect.bottom))}px`,
      );
    };
    syncTopBarBottom();
    const ro = new ResizeObserver(syncTopBarBottom);
    ro.observe(el);
    window.addEventListener('resize', syncTopBarBottom);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncTopBarBottom);
    };
  }, []);

  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(event.target as Node)) {
        setIsMobileMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMobileMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMobileMenuOpen]);

  return (
    <header className="sigap-topbar p-2 sm:p-4">
      <div className="flex w-full flex-col">
        {/* Baris utama: sejajar vertikal (items-center) antara toggle kiri & tombol kanan */}
        <div ref={topRowRef} className="flex w-full items-center justify-between gap-2">
          {/* Pill status lokasi - tampil di desktop saja */}
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto hidden md:flex [@media(display-mode:standalone)]:hidden items-center gap-2 rounded-full border border-slate-200/80 bg-white/90 py-1.5 pl-1.5 pr-3 shadow-lg backdrop-blur-md"
          >
            <span
              title={
                offlineTimeLabel
                  ? `Mode luring — menampilkan data terakhir pukul ${offlineTimeLabel}`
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
              {isLive ? 'LANGSUNG' : offlineTimeLabel ? `LURING · ${offlineTimeLabel}` : 'LURING'}
            </span>
            <span className="text-sm text-slate-600">Lokasi Anda</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-sm font-bold ring-1 ring-inset ${
                theme ? theme.badge : NEUTRAL_BADGE
              }`}
            >
              {theme ? theme.label : 'Belum aktif'}
            </span>
            {isSimulationActive ? (
              <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-violet-800 ring-1 ring-inset ring-violet-500/30">
                Simulasi
              </span>
            ) : null}
          </div>

          {/* Segmented toggle + tombol desktop */}
          <div className="pointer-events-auto flex items-center gap-2">
            <div className="hidden md:block">
              <PWAInstallPrompt />
            </div>

            <div
              role="radiogroup"
              aria-label="Mode tampilan"
              className="relative grid h-12 grid-cols-2 rounded-full border border-slate-200/80 bg-slate-100/90 p-1 shadow-lg backdrop-blur-md md:h-auto"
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
                    className={`relative z-10 flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold sm:px-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:text-sm md:min-h-[38px] md:py-2 ${
                      isActive ? 'text-slate-900' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Tombol Simulasi & Edukasi langsung tampil di Desktop */}
            <button
              type="button"
              aria-pressed={isSimulationActive}
              onClick={onToggleSimulation}
              className={`hidden h-10 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold shadow-lg backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 md:flex ${
                isSimulationActive
                  ? 'border-violet-600 bg-violet-600 text-white hover:bg-violet-700'
                  : 'border-slate-200/80 bg-white/90 text-slate-700 hover:bg-white'
              }`}
            >
              {isSimulationActive ? (
                <>
                  <X className="h-4 w-4" aria-hidden="true" />
                  Selesai Simulasi
                </>
              ) : (
                <>
                  <FlaskConical className="h-4 w-4" aria-hidden="true" />
                  Simulasi
                </>
              )}
            </button>

            <Link
              href="/laporan"
              className="hidden h-10 items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/90 px-4 text-sm font-semibold text-slate-700 shadow-lg backdrop-blur-md transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 md:flex"
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              Laporan
            </Link>

            <button
              type="button"
              onClick={onOpenEducation}
              className="hidden h-10 items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/90 px-4 text-sm font-semibold text-slate-700 shadow-lg backdrop-blur-md transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 md:flex"
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              Edukasi
            </button>
          </div>

          {/* Pojok kanan atas Mobile: Sejajar horizontal (h-12) dengan switch Mode Warga / Mode Teknis */}
          <div ref={mobileMenuRef} className="pointer-events-auto relative flex items-center gap-1.5 md:hidden">
            {isSimulationActive ? (
              <button
                type="button"
                onClick={onToggleSimulation}
                aria-label="Keluar dari mode simulasi"
                className="flex h-12 items-center gap-1.5 rounded-full border border-violet-500 bg-violet-600 px-3.5 text-xs font-bold text-white shadow-lg backdrop-blur-md transition hover:bg-violet-700 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                Selesai
              </button>
            ) : (
              <>
                <button
                  type="button"
                  aria-expanded={isMobileMenuOpen}
                  aria-haspopup="menu"
                  aria-label="Menu Simulasi dan Edukasi"
                  onClick={() => setIsMobileMenuOpen((prev) => !prev)}
                  className="relative flex h-12 w-12 items-center justify-center rounded-full border border-slate-200/80 bg-white/95 text-slate-800 shadow-lg backdrop-blur-md transition hover:bg-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  {isMobileMenuOpen ? (
                    <X className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Menu className="h-5 w-5" aria-hidden="true" />
                  )}
                </button>

                {isMobileMenuOpen ? (
                  <div
                    role="menu"
                    aria-label="Menu fitur tambahan"
                    className="absolute right-0 top-14 z-[600] w-48 overflow-hidden rounded-2xl border border-slate-200/90 bg-white/95 p-1.5 shadow-2xl backdrop-blur-xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      aria-pressed={isSimulationActive}
                      onClick={() => {
                        onToggleSimulation();
                        setIsMobileMenuOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100"
                    >
                      <span className="flex items-center gap-2">
                        <FlaskConical className="h-4 w-4 shrink-0 text-violet-600" aria-hidden="true" />
                        Simulasi
                      </span>
                    </button>

                    <Link
                      href="/laporan"
                      role="menuitem"
                      onClick={() => setIsMobileMenuOpen(false)}
                      className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                    >
                      <FileText className="h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />
                      Pusat Laporan
                    </Link>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onOpenEducation();
                        setIsMobileMenuOpen(false);
                      }}
                      className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                    >
                      <BookOpen className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
                      Edukasi
                    </button>

                    <PWAInstallPrompt
                      variant="menu-item"
                      onActionComplete={() => setIsMobileMenuOpen(false)}
                    />
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>

        {/* Preview kecil relatif di bawah switch Mode Warga & Mode Teknis di layar HP */}
        <div className="flex flex-col items-start md:hidden">{mobileVisualPreview}</div>
      </div>
    </header>
  );
}
