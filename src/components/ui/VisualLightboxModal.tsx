'use client';

import { useCallback, useEffect, useRef } from 'react';
import { Camera, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { HazardVisualSlide } from '@/hooks/useHazardVisuals';

interface VisualLightboxModalProps {
  slides: HazardVisualSlide[];
  activeIndex: number | null;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  onImageError: (url: string) => void;
}

export function VisualLightboxModal({
  slides,
  activeIndex,
  onChangeIndex,
  onClose,
  onImageError,
}: VisualLightboxModalProps) {
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const safeIndex =
    activeIndex !== null && slides.length > 0
      ? Math.max(0, Math.min(activeIndex, slides.length - 1))
      : null;

  const goPrev = useCallback(() => {
    if (safeIndex === null || slides.length <= 1) return;
    onChangeIndex((safeIndex - 1 + slides.length) % slides.length);
  }, [safeIndex, slides.length, onChangeIndex]);

  const goNext = useCallback(() => {
    if (safeIndex === null || slides.length <= 1) return;
    onChangeIndex((safeIndex + 1) % slides.length);
  }, [safeIndex, slides.length, onChangeIndex]);

  useEffect(() => {
    if (safeIndex === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') goPrev();
      if (event.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [safeIndex, onClose, goPrev, goNext]);

  if (safeIndex === null) return null;
  const current = slides[safeIndex];
  if (!current) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Dokumentasi visual ${current.title}`}
      onClick={onClose}
      className="fixed inset-0 z-[2100] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:p-6"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        onTouchStart={(event) => {
          const touch = event.touches[0];
          if (touch) touchStartRef.current = { x: touch.clientX, y: touch.clientY };
        }}
        onTouchEnd={(event) => {
          const start = touchStartRef.current;
          const touch = event.changedTouches[0];
          touchStartRef.current = null;
          if (!start || !touch || slides.length <= 1) return;
          const dx = touch.clientX - start.x;
          const dy = touch.clientY - start.y;
          if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
            if (dx < 0) goNext();
            else goPrev();
          }
        }}
        className="flex w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-3.5 py-2.5 sm:px-5 sm:py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-inset ring-slate-200">
                <Camera className="h-3 w-3 text-slate-600" aria-hidden="true" />
                {current.badge}
              </span>
              {slides.length > 1 ? (
                <span className="font-mono text-xs font-medium text-slate-500">
                  {safeIndex + 1} / {slides.length}
                </span>
              ) : null}
            </div>
            <h2 className="mt-1 truncate text-sm font-bold text-slate-900 sm:text-base">
              {current.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau visual"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 active:scale-95"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Image Stage */}
        <div className="relative flex min-h-[220px] items-center justify-center bg-slate-950 sm:min-h-[340px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={current.imageUrl}
            src={current.imageUrl}
            alt={current.title}
            onError={() => onImageError(current.imageUrl)}
            className="max-h-[56vh] w-full select-none object-contain sm:max-h-[66vh]"
          />

          {slides.length > 1 ? (
            <>
              <button
                type="button"
                onClick={goPrev}
                aria-label="Dokumentasi sebelumnya"
                className="absolute left-2.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200/80 bg-white/90 text-slate-900 shadow-lg backdrop-blur-md transition hover:bg-white active:scale-95 sm:left-4"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={goNext}
                aria-label="Dokumentasi berikutnya"
                className="absolute right-2.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200/80 bg-white/90 text-slate-900 shadow-lg backdrop-blur-md transition hover:bg-white active:scale-95 sm:right-4"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            </>
          ) : null}
        </div>

        {/* Footer & Dots */}
        <div className="border-t border-slate-200/80 bg-white px-3.5 py-2.5 sm:px-5 sm:py-3">
          {slides.length > 1 ? (
            <div className="mb-2 flex items-center justify-center gap-1.5">
              {slides.map((slide, idx) => (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => onChangeIndex(idx)}
                  aria-label={`Lihat dokumentasi ${idx + 1}: ${slide.title}`}
                  className={`h-2 rounded-full transition-all ${
                    idx === safeIndex ? 'w-6 bg-slate-900' : 'w-2 bg-slate-300 hover:bg-slate-400'
                  }`}
                />
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-medium text-slate-700">{current.subtitle ?? 'MAGMA Indonesia, PVMBG'}</span>
            <span className="text-[11px] text-slate-500">
              {slides.length > 1 ? 'Geser kiri/kanan untuk berpindah · ' : ''}
              Sumber: MAGMA Indonesia, PVMBG
            </span>
          </div>

          {current.caption ? (
            <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-slate-700 sm:text-sm">
              {current.caption}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
