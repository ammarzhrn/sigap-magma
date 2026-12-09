import { toBlob } from 'html-to-image';
import type { LngLat } from '@/types/hazard';

export type MapShareOutcome =
  | 'NATIVE_WITH_IMAGE'
  | 'ABORTED'
  | 'CLIPBOARD_AND_WA'
  | 'DOWNLOAD_AND_WA'
  | 'TEXT_ONLY_WA';

export interface SnapshotFocusTarget {
  coordinates: LngLat;
  radiusKm: number;
}

export interface CaptureResult {
  blob: Blob | null;
  previewUrl?: string;
  errorDetail?: string;
}

export interface MapShareResult {
  outcome: MapShareOutcome;
  whatsappUrl: string;
  blob: Blob | null;
  previewUrl?: string;
  errorDetail?: string;
}

const CAPTURE_SELECTOR = '[data-map-capture-root="true"]';
const TRANSPARENT_PIXEL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function isMobileOrTablet(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isTouchIpad =
    navigator.platform === 'MacIntel' &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) || isTouchIpad;
}

export function buildWhatsAppUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

function openWhatsAppInNewTab(whatsappUrl: string): void {
  window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
}

export function triggerPngDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
}

export async function copyPngBlobToClipboard(blob: Blob): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

function waitForSnapshotCamera(focusTarget: SnapshotFocusTarget): Promise<void> {
  return new Promise((resolve) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('sigap:snapshot-ready', handleReady);
      window.setTimeout(resolve, 140);
    };

    const handleReady = (event: Event) => {
      const detail = (event as CustomEvent<{ requestId?: string }>).detail;
      if (detail?.requestId === requestId) {
        finish();
      }
    };

    window.addEventListener('sigap:snapshot-ready', handleReady);
    window.dispatchEvent(
      new CustomEvent('sigap:prepare-snapshot', {
        detail: { ...focusTarget, requestId },
      }),
    );

    window.setTimeout(finish, 1650);
  });
}

/**
 * Memfokuskan kamera peta sementara ke titik bencana + zona aman,
 * memotret layer peta tanpa kontrol UI, lalu mengembalikan kamera semula.
 */
export async function captureCleanMapPng(
  focusTarget?: SnapshotFocusTarget,
): Promise<CaptureResult> {
  if (typeof document === 'undefined') {
    return { blob: null, errorDetail: 'Dokumen browser tidak tersedia.' };
  }
  const target = document.querySelector<HTMLElement>(CAPTURE_SELECTOR);
  if (!target) {
    return { blob: null, errorDetail: 'Elemen peta tidak ditemukan.' };
  }

  if (focusTarget) {
    await waitForSnapshotCamera(focusTarget);
  }

  try {
    const blob = await toBlob(target, {
      pixelRatio: 1.5,
      cacheBust: false,
      skipFonts: true,
      fontEmbedCSS: '',
      imagePlaceholder: TRANSPARENT_PIXEL_PNG,
      backgroundColor: '#f1f5f9',
      filter: (node) => {
        if (!(node instanceof HTMLElement)) return true;
        return !node.classList.contains('leaflet-control-container');
      },
    });

    if (!blob) {
      return { blob: null, errorDetail: 'Canvas menghasilkan blob kosong.' };
    }

    const previewUrl = URL.createObjectURL(blob);
    return { blob, previewUrl };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn('[SIGAP Snapshot] Gagal memotret peta:', error);
    return { blob: null, errorDetail: detail };
  } finally {
    if (focusTarget) {
      window.dispatchEvent(new CustomEvent('sigap:restore-snapshot'));
    }
  }
}

/**
 * Membagikan snapshot peta Safe Zone beserta laporan teks ke WhatsApp:
 * - Mobile/Tablet: melampirkan file PNG + caption via Web Share API
 * - Desktop (macOS/Windows): menyalin gambar ke clipboard SEBELUM membuka tab WhatsApp
 *   agar izin fokus browser tetap valid, sekaligus menyediakan pratinjau snapshot
 */
export async function shareMapSnapshotWithText(params: {
  filename?: string;
  title: string;
  text: string;
  focusTarget?: SnapshotFocusTarget;
}): Promise<MapShareResult> {
  const { filename = 'sigap-magma-safezone.png', title, text, focusTarget } = params;
  const whatsappUrl = buildWhatsAppUrl(text);
  const { blob, previewUrl, errorDetail } = await captureCleanMapPng(focusTarget);

  if (!blob) {
    openWhatsAppInNewTab(whatsappUrl);
    return { outcome: 'TEXT_ONLY_WA', whatsappUrl, blob: null, errorDetail };
  }

  // 1. Mobile / Tablet: native share sheet (WhatsApp menerima file + caption)
  if (isMobileOrTablet()) {
    const file = new File([blob], filename, { type: 'image/png' });
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      try {
        await navigator.share({ files: [file], title, text });
        return { outcome: 'NATIVE_WITH_IMAGE', whatsappUrl, blob, previewUrl };
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return { outcome: 'ABORTED', whatsappUrl, blob, previewUrl };
        }
      }
    }

    triggerPngDownload(blob, filename);
    openWhatsAppInNewTab(whatsappUrl);
    return { outcome: 'DOWNLOAD_AND_WA', whatsappUrl, blob, previewUrl };
  }

  // 2. Desktop (macOS / Windows): tulis clipboard SAAT tab SIGAP masih aktif (sebelum window.open)
  const copied = await copyPngBlobToClipboard(blob);
  openWhatsAppInNewTab(whatsappUrl);

  return {
    outcome: copied ? 'CLIPBOARD_AND_WA' : 'DOWNLOAD_AND_WA',
    whatsappUrl,
    blob,
    previewUrl,
  };
}
