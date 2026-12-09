import { Activity, Flame, Mountain, Waves, type LucideIcon } from 'lucide-react';
import type { HazardCategory, HazardSeverity, LngLat, UnifiedHazard } from '@/types/hazard';

export type ViewMode = 'WARGA' | 'TEKNIS';

export interface SeverityTheme {
  label: HazardSeverity;
  /** Pill/badge: latar + teks + ring. */
  badge: string;
  /** Titik indikator solid. */
  dot: string;
  /** Panel penekanan: latar + border. */
  panel: string;
  /** Warna teks/ikon beraksen. */
  text: string;
}

/** Seluruh class ditulis utuh agar terdeteksi oleh JIT Tailwind. */
export const SEVERITY_THEME: Record<HazardSeverity, SeverityTheme> = {
  AMAN: {
    label: 'AMAN',
    badge: 'bg-emerald-100 text-emerald-800 ring-emerald-600/25',
    dot: 'bg-emerald-500',
    panel: 'border-emerald-200 bg-emerald-50',
    text: 'text-emerald-700',
  },
  WASPADA: {
    label: 'WASPADA',
    badge: 'bg-yellow-100 text-yellow-800 ring-yellow-600/30',
    dot: 'bg-yellow-400',
    panel: 'border-yellow-200 bg-yellow-50',
    text: 'text-yellow-700',
  },
  SIAGA: {
    label: 'SIAGA',
    badge: 'bg-orange-100 text-orange-800 ring-orange-600/30',
    dot: 'bg-orange-500',
    panel: 'border-orange-200 bg-orange-50',
    text: 'text-orange-700',
  },
  AWAS: {
    label: 'AWAS',
    badge: 'bg-red-100 text-red-800 ring-red-600/30',
    dot: 'bg-red-600',
    panel: 'border-red-200 bg-red-50',
    text: 'text-red-700',
  },
};

export const NEUTRAL_BADGE = 'bg-slate-100 text-slate-600 ring-slate-400/30';

export const HAZARD_CATEGORIES: readonly HazardCategory[] = [
  'GEMPA',
  'GUNUNG_API',
  'GERAKAN_TANAH',
  'TSUNAMI',
] as const;

export const CATEGORY_META: Record<HazardCategory, { label: string; icon: LucideIcon }> = {
  GEMPA: { label: 'Gempa Bumi', icon: Activity },
  GUNUNG_API: { label: 'Gunung Api', icon: Flame },
  GERAKAN_TANAH: { label: 'Gerakan Tanah', icon: Mountain },
  TSUNAMI: { label: 'Tsunami', icon: Waves },
};

/**
 * Kalikan radius semua bencana (mode simulasi what-if).
 * Mengembalikan array asli jika pengali = 1 agar referensi stabil untuk useMemo.
 * Gunakan fungsi yang SAMA di komponen peta supaya visual dan analisis konsisten.
 */
export function applyRadiusMultiplier(
  hazards: UnifiedHazard[],
  multiplier: number,
): UnifiedHazard[] {
  if (!Number.isFinite(multiplier) || multiplier === 1) return hazards;
  return hazards.map((hazard) => ({ ...hazard, radiusKm: hazard.radiusKm * multiplier }));
}

export function formatKm(value: number): string {
  return `${value.toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} km`;
}

/** Tampilkan dengan urutan GeoJSON [lng, lat], presisi 5 desimal (~1 m). */
export function formatLngLat(coords: LngLat): string {
  return `${coords[0].toFixed(5)}, ${coords[1].toFixed(5)}`;
}

export function bearingToCompass(bearingDeg: number): string {
  const names = [
    'Utara',
    'Timur Laut',
    'Timur',
    'Tenggara',
    'Selatan',
    'Barat Daya',
    'Barat',
    'Barat Laut',
  ];
  const normalized = ((bearingDeg % 360) + 360) % 360;
  return names[Math.round(normalized / 45) % 8] ?? 'Utara';
}