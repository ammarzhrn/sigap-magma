'use client';

import { Download, X } from 'lucide-react';
import { useEffect, useState } from 'react';

const PWA_INSTALL_DISMISSED_KEY = 'sigap-magma:pwa-install-dismissed:v1';
const TOAST_AUTO_DISMISS_MS = 8000;

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function PWAInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showToast, setShowToast] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    // Deteksi standalone mode
    const checkStandalone = () => {
      const isStandaloneMode =
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as any).standalone === true;
      setIsStandalone(isStandaloneMode);
    };

    checkStandalone();

    // Deteksi iOS
    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIOSDevice);

    // Jika sudah standalone, jangan tampilkan apapun
    if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone) {
      return;
    }

    // Cek apakah user sudah dismiss toast
    const isDismissed = localStorage.getItem(PWA_INSTALL_DISMISSED_KEY) === 'true';

    // Cek apakah di desktop browser (> 768px)
    const isDesktop = window.matchMedia('(min-width: 768px)').matches;

    // Handler untuk Android/Desktop Chromium
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      
      // Tampilkan toast hanya jika belum pernah di-dismiss dan BUKAN di desktop
      if (!isDismissed && !isDesktop) {
        setShowToast(true);
        // Auto-dismiss setelah 8 detik
        setTimeout(() => {
          setShowToast(false);
        }, TOAST_AUTO_DISMISS_MS);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // Untuk iOS, tampilkan toast jika belum dismiss dan BUKAN di desktop
    if (isIOSDevice && !isDismissed && !isDesktop) {
      setShowToast(true);
      setTimeout(() => {
        setShowToast(false);
      }, TOAST_AUTO_DISMISS_MS);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;

    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;

    if (outcome === 'accepted') {
      setDeferredPrompt(null);
      setShowToast(false);
    }
  };

  const handleDismissToast = () => {
    setShowToast(false);
    localStorage.setItem(PWA_INSTALL_DISMISSED_KEY, 'true');
  };

  // Jangan render apapun jika sudah dalam mode standalone
  if (isStandalone) {
    return null;
  }

  return (
    <>
      {/* Chip kecil di TopBar - hanya tampil untuk Android/Chromium yang support beforeinstallprompt */}
      {deferredPrompt && (
        <button
          type="button"
          onClick={handleInstallClick}
          className="flex h-10 items-center gap-1.5 rounded-full border border-sky-200/80 bg-sky-50/90 px-4 text-sm font-semibold text-sky-700 shadow-lg backdrop-blur-md transition-colors hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          aria-label="Install aplikasi ke home screen"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Install App
        </button>
      )}

      {/* Toast ringan di bawah layar - tampil di kunjungan pertama */}
      {showToast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 bottom-[env(safe-area-inset-bottom,0px)] z-[1700] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          <div className="pointer-events-auto mx-auto max-w-md rounded-2xl border border-slate-200/80 bg-white/95 p-4 shadow-2xl backdrop-blur-xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-100">
                <Download className="h-5 w-5 text-sky-700" aria-hidden="true" />
              </div>
              <div className="flex-1 space-y-1">
                <h3 className="text-sm font-bold text-slate-900">Install SIGAP MAGMA</h3>
                {isIOS ? (
                  <p className="text-xs text-slate-600">
                    Tap tombol <strong>Share</strong> <span className="inline-block">⬆️</span> lalu pilih{' '}
                    <strong>Add to Home Screen</strong>
                  </p>
                ) : (
                  <p className="text-xs text-slate-600">
                    Install aplikasi untuk akses cepat dan notifikasi bencana real-time
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleDismissToast}
                className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {deferredPrompt && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="mt-3 w-full rounded-full bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                Install Sekarang
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
