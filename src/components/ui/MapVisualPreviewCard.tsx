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
          ? 'group pointer-events-auto mt-2 block w-[144px] overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-900 text-left shadow-xl ring-1 ring-slate-900/10 transition-transform duration-200 hover:scale-[1.02] active:scale-[0.98] sm:w-[164px] md:hidden'
          : 'group fixed bottom-5 left-[27.25rem] z-[460] hidden w-[216px] overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-900 text-left shadow-xl ring-1 ring-slate-900/10 transition-transform duration-200 hover:scale-[1.02] active:scale-[0.98] md:block'
      }
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-900">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={primary.imageUrl}
          alt={primary.title}
          loading="lazy"
          onError={() => onImageError(primary.imageUrl)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
        />

        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-1 bg-gradient-to-b from-slate-950/75 via-slate-950/35 to-transparent px-2 py-1.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-1.5 py-0.5 text-[9.5px] font-semibold text-white backdrop-blur-sm md:text-[10px]">
            <Camera className="h-2.5 w-2.5 text-sky-400" aria-hidden="true" />
            {primary.kind === 'CCTV' ? 'CCTV Live' : 'POS PGA'}
          </span>

          {slides.length > 1 ? (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-600/90 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-white shadow-sm md:text-[10px]">
              <Images className="h-2.5 w-2.5" aria-hidden="true" />
              1/{slides.length}
            </span>
          ) : (
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-slate-950/65 text-white/90">
              <Maximize2 className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
          )}
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-transparent px-2 pb-1.5 pt-4">
          <p className="truncate text-[10.5px] font-semibold leading-tight text-white md:text-xs">
            {primary.title}
          </p>
          <p className="mt-0.5 truncate text-[9px] text-slate-300 md:text-[10px]">
            {slides.length > 1 ? `Ketuk untuk geser ${slides.length} foto` : 'Ketuk untuk perbesar'}
          </p>
        </div>
      </div>
    </button>
  );
}
