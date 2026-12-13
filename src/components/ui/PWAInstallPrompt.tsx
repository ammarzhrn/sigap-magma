'use client';

import { Download, Share, Smartphone, X } from 'lucide-react';
import { useEffect, useState } from 'react';

const PWA_INSTALL_DISMISSED_KEY = 'sigap-magma:pwa-install-dismissed:v2';
const OPEN_INSTALL_GUIDE_EVENT = 'sigap:open-pwa-install-guide';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PWAInstallPromptProps {
  variant?: 'topbar' | 'menu-item';
  onActionComplete?: () => void;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

function detectIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isAppleMobile = /iphone|ipad|ipod/.test(ua);
  const isIPadOS =
    window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1;
  return isAppleMobile || isIPadOS;
}

function readDismissedFlag(): boolean {
  try {
    return window.localStorage.getItem(PWA_INSTALL_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeDismissedFlag(): void {
  try {
    window.localStorage.setItem(PWA_INSTALL_DISMISSED_KEY, 'true');
  } catch {
    /* abaikan jika storage diblokir */
  }
}

export function PWAInstallPrompt({
  variant = 'topbar',
  onActionComplete,
}: PWAInstallPromptProps) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showToast, setShowToast] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const standalone = detectStandalone();
    const ios = detectIOS();
    setIsStandalone(standalone);
    setIsIOS(ios);

    if (standalone) return;

    const isDismissed = readDismissedFlag();
    const isMobileViewport = !window.matchMedia('(min-width: 768px)').matches;

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      if (variant === 'topbar' && isMobileViewport && !isDismissed) {
        setShowToast(true);
      }
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setShowToast(false);
      setIsStandalone(true);
    };

    const handleOpenGuide = () => {
      if (variant === 'topbar') {
        setShowToast(true);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener(OPEN_INSTALL_GUIDE_EVENT, handleOpenGuide);

    // Tampilkan arahan install di HP (baik iOS maupun Android) pada kunjungan pertama
    if (variant === 'topbar' && isMobileViewport && !isDismissed) {
      setShowToast(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener(OPEN_INSTALL_GUIDE_EVENT, handleOpenGuide);
    };
  }, [variant]);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setDeferredPrompt(null);
        setShowToast(false);
      }
      onActionComplete?.();
      return;
    }

    window.dispatchEvent(new Event(OPEN_INSTALL_GUIDE_EVENT));
    setShowToast(true);
    onActionComplete?.();
  };

  const handleDismissToast = () => {
    setShowToast(false);
    writeDismissedFlag();
  };

  if (isStandalone) {
    return null;
  }

  if (variant === 'menu-item') {
    return (
      <button
        type="button"
        role="menuitem"
        onClick={() => void handleInstallClick()}
        className="mt-1 flex w-full items-center gap-2 rounded-xl bg-sky-50/90 px-3 py-2.5 text-left text-sm font-semibold text-sky-800 transition-colors hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
      >
        {deferredPrompt ? (
          <Download className="h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />
        ) : (
          <Smartphone className="h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />
        )}
        <span>{deferredPrompt ? 'Install Aplikasi' : 'Cara Install di HP'}</span>
      </button>
    );
  }

  return (
    <>
      {deferredPrompt ? (
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          className="hidden h-10 items-center gap-1.5 rounded-full border border-sky-200/80 bg-sky-50/90 px-4 text-sm font-semibold text-sky-700 shadow-lg backdrop-blur-md transition-colors hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 md:flex"
          aria-label="Install aplikasi ke home screen"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Install App
        </button>
      ) : null}

      {showToast ? (
        <div
          role="region"
          aria-label="Panduan instalasi aplikasi SIGAP MAGMA"
          className="pointer-events-none fixed inset-x-0 bottom-[env(safe-area-inset-bottom,0px)] z-[1700] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          <div className="pointer-events-auto mx-auto max-w-md rounded-2xl border border-slate-200/90 bg-white/95 p-4 shadow-2xl backdrop-blur-xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sky-700">
                {isIOS ? (
                  <Share className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Download className="h-5 w-5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="text-sm font-extrabold text-slate-900">Install SIGAP MAGMA</h3>
                {isIOS ? (
                  <p className="text-xs leading-relaxed text-slate-600">
                    Buka di Safari, ketuk tombol <strong>Bagikan (Share)</strong> lalu pilih{' '}
                    <strong>Tambah ke Layar Utama (Add to Home Screen)</strong>.
                  </p>
                ) : deferredPrompt ? (
                  <p className="text-xs leading-relaxed text-slate-600">
                    Pasang aplikasi ke layar utama untuk akses cepat &amp; mode luring bencana.
                  </p>
                ) : (
                  <p className="text-xs leading-relaxed text-slate-600">
                    Ketuk ikon menu browser <strong>(⋮)</strong> di pojok kanan atas lalu pilih{' '}
                    <strong>Install aplikasi</strong> atau <strong>Tambahkan ke layar utama</strong>.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleDismissToast}
                className="-mr-2 -mt-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                aria-label="Tutup panduan instalasi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {deferredPrompt ? (
              <button
                type="button"
                onClick={() => void handleInstallClick()}
                className="mt-3 w-full rounded-full bg-sky-600 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                Install Sekarang
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
