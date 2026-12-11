'use client';

import { Camera, Images, Maximize2 } from 'lucide-react';
import type { HazardVisualSlide } from '@/hooks/useHazardVisuals';

interface MapVisualPreviewCardProps {
  slides: HazardVisualSlide[];
  onOpenSlide: (index: number) => void;
  onImageError: (url: string) => void;
  hidden?: boolean;
  variant?: 'mobile-topbar' | 'desktop-map';
}

export function MapVisualPreviewCard({
  slides,
  onOpenSlide,
  onImageError,
  hidden = false,
  variant = 'desktop-map',
}: MapVisualPreviewCardProps) {
  const primary = slides[0];
  if (hidden || !primary) return null;

  const isMobileTopbar = variant === 'mobile-topbar';

  return (
    <button
      type="button"
      onClick={() => onOpenSlide(0)}
      aria-label={`Buka pratinjau visual ${primary.title} (${slides.length} dokumentasi)`}
      className={
        isMobileTopbar
          ? 'group pointer-events-auto mt-2 block w-[124px] overflow-hidden rounded-2xl border border-slate-200/80 bg-white/95 text-left text-slate-900 shadow-lg backdrop-blur-md transition-transform duration-200 hover:bg-white active:scale-[0.98] sm:w-[138px] md:hidden'
          : 'group fixed bottom-5 left-[26.25rem] z-[460] hidden w-[216px] overflow-hidden rounded-2xl border border-slate-200/80 bg-white/95 text-left text-slate-900 shadow-lg backdrop-blur-md transition-transform duration-200 hover:scale-[1.02] hover:bg-white active:scale-[0.98] md:block'
      }
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={primary.imageUrl}
          alt={primary.title}
          loading="lazy"
          onError={() => onImageError(primary.imageUrl)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
        />

        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-1 p-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200/80 bg-white/90 px-1.5 py-0.5 text-[9px] font-semibold text-slate-800 shadow-sm backdrop-blur-sm md:text-[10px]">
            <Camera className="h-2.5 w-2.5 text-slate-600" aria-hidden="true" />
            {primary.kind === 'CCTV' ? 'CCTV Live' : 'POS PGA'}
          </span>

          {slides.length > 1 ? (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-900/85 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white shadow-sm backdrop-blur-sm md:text-[10px]">
              <Images className="h-2.5 w-2.5" aria-hidden="true" />
              1/{slides.length}
            </span>
          ) : (
            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-slate-200/80 bg-white/90 text-slate-700 shadow-sm">
              <Maximize2 className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
          )}
        </div>
      </div>

      <div className="border-t border-slate-200/70 bg-white/95 px-2 py-1.5 md:px-2.5 md:py-2">
        <p className="truncate text-[10px] font-semibold leading-tight text-slate-900 md:text-xs">
          {primary.title}
        </p>
        <p className="mt-0.5 truncate text-[8.5px] text-slate-500 md:text-[10px]">
          {slides.length > 1 ? `Ketuk geser ${slides.length} foto` : 'Ketuk perbesar'}
        </p>
      </div>
    </button>
  );
}
