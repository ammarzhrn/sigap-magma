'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { BookOpen, Check, Clock, Megaphone, ShieldAlert, X } from 'lucide-react';
import { EDUCATION_ARTICLES, type EducationArticle } from '@/data/education';
import type { HazardCategory } from '@/types/hazard';
import type { MagmaPressReleaseFeed, MagmaPressReleaseItem } from '@/types/magmaLive';
import { CATEGORY_META, HAZARD_CATEGORIES } from './uiShared';

type CategoryFilter = HazardCategory | 'SEMUA' | 'RILIS_PVMBG';

export interface EducationDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Kategori yang dibuka pertama kali (mis. dari Smart Contextual Education Card). */
  initialCategory?: HazardCategory | null;
}

export function EducationDrawer({ isOpen, onClose, initialCategory = null }: EducationDrawerProps) {
  const titleId = useId();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);

  const [activeCategory, setActiveCategory] = useState<CategoryFilter>(initialCategory ?? 'SEMUA');
  const [activeArticleId, setActiveArticleId] = useState<string | null>(null);
  const [checkedSteps, setCheckedSteps] = useState<ReadonlySet<string>>(new Set());
  const [pressReleases, setPressReleases] = useState<MagmaPressReleaseItem[]>([]);
  const [isLoadingPress, setIsLoadingPress] = useState(false);

  // Setel ulang filter setiap drawer dibuka atau kategori awal berubah (tanpa efek samping).
  const openKey = `${isOpen ? 'open' : 'closed'}:${initialCategory ?? ''}`;
  const [previousOpenKey, setPreviousOpenKey] = useState(openKey);
  if (openKey !== previousOpenKey) {
    setPreviousOpenKey(openKey);
    setActiveCategory(initialCategory ?? 'SEMUA');
    setActiveArticleId(null);
  }

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Kunci scroll body, tutup dengan Escape, kembalikan fokus ke pemicu.
  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || activeCategory !== 'RILIS_PVMBG') return;
    const controller = new AbortController();
    setIsLoadingPress(true);

    fetch('/api/magma/press-release', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as MagmaPressReleaseFeed;
      })
      .then((feed) => {
        if (Array.isArray(feed.items)) {
          setPressReleases(feed.items);
        }
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingPress(false);
        }
      });

    return () => controller.abort();
  }, [isOpen, activeCategory]);

  const visibleArticles: EducationArticle[] =
    activeCategory === 'SEMUA'
      ? EDUCATION_ARTICLES
      : activeCategory === 'RILIS_PVMBG'
        ? []
        : EDUCATION_ARTICLES.filter((article) => article.category === activeCategory);

  const article: EducationArticle | undefined =
    visibleArticles.find((item) => item.id === activeArticleId) ?? visibleArticles[0];

  const totalSteps = article?.actionSteps.length ?? 0;
  const completedSteps = article
    ? article.actionSteps.filter((_, index) => checkedSteps.has(`${article.id}:${index}`)).length
    : 0;

  const toggleStep = (key: string): void => {
    setCheckedSteps((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const tabs: ReadonlyArray<{ value: CategoryFilter; label: string; icon?: typeof BookOpen }> = [
    { value: 'SEMUA', label: 'Semua', icon: BookOpen },
    { value: 'RILIS_PVMBG', label: 'Rilis PVMBG', icon: Megaphone },
    ...HAZARD_CATEGORIES.map((category) => ({
      value: category,
      label: CATEGORY_META[category].label,
      icon: CATEGORY_META[category].icon,
    })),
  ];

  return (
    <>
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-[1400] bg-slate-900/40 backdrop-blur-sm transition-[opacity,visibility] duration-300 motion-reduce:transition-none ${
          isOpen ? 'visible opacity-100' : 'invisible opacity-0'
        }`}
      />

      {/* Panel */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-hidden={!isOpen}
        className={`fixed inset-y-0 right-0 z-[1500] flex w-full flex-col bg-white shadow-2xl transition-[transform,visibility] duration-300 ease-out motion-reduce:transition-none md:w-[480px] md:max-w-[92vw] md:border-l md:border-slate-200 ${
          isOpen ? 'visible translate-x-0' : 'invisible translate-x-full'
        }`}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-5 pb-3 pt-4 [@media(display-mode:standalone)]:pt-[calc(env(safe-area-inset-top,0px)+0.75rem)]">
          <div>
            <h2 id={titleId} className="text-xl font-bold text-slate-900">
              Pusat Edukasi Bencana
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Kenali tanda bahaya dan latih langkah penyelamatan diri.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Tutup pusat edukasi"
            className="rounded-full p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        {/* Tab kategori */}
        <div
          role="tablist"
          aria-label="Filter kategori bencana"
          className="flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 px-5 py-3"
        >
          {tabs.map(({ value, label, icon: Icon }) => {
            const isActive = activeCategory === value;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  setActiveCategory(value);
                  setActiveArticleId(null);
                }}
                className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                  isActive
                    ? 'border-sky-600 bg-sky-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {Icon ? <Icon className="h-4 w-4" aria-hidden="true" /> : null}
                {label}
              </button>
            );
          })}
        </div>

        {/* Isi artikel & Rilis Resmi PVMBG */}
        <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 [@media(display-mode:standalone)]:pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)]">
          {activeCategory === 'RILIS_PVMBG' ? (
            <section aria-label="Siaran pers dan klarifikasi resmi PVMBG" className="space-y-4">
              <div className="rounded-xl border border-sky-200 bg-sky-50/80 p-3.5 text-xs leading-relaxed text-sky-950">
                <p className="font-bold">Kanal Klarifikasi & Laporan Khusus Kebencanaan</p>
                <p className="mt-1 text-sky-900/90">
                  Gunakan rilis resmi ini untuk memverifikasi kebenaran informasi aktivitas gunung api,
                  gempa bumi, tsunami, dan gerakan tanah sebelum menyebarkannya.
                </p>
              </div>

              {isLoadingPress && pressReleases.length === 0 ? (
                <p className="text-sm text-slate-500">Memuat siaran pers resmi PVMBG…</p>
              ) : pressReleases.length > 0 ? (
                <ul className="space-y-3">
                  {pressReleases.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-900">
                          {item.category}
                        </span>
                        <time className="text-slate-500">
                          {new Date(item.publishedAt).toLocaleString('id-ID', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                            timeZone: 'Asia/Jakarta',
                          })}{' '}
                          WIB
                        </time>
                      </div>
                      <h3 className="mt-2 text-base font-bold leading-snug text-slate-900">
                        {item.title}
                      </h3>
                      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-700">
                        {item.summary}
                      </p>
                      {item.detailUrl ? (
                        <a
                          href={item.detailUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline"
                        >
                          Buka dokumen resmi PVMBG →
                        </a>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                  Belum ada rilis khusus terbaru yang tersinkronisasi saat ini. Pantau terus kanal
                  resmi MAGMA Indonesia, PVMBG.
                </div>
              )}

              <p className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-500">
                Sumber informasi: MAGMA Indonesia, PVMBG. Aplikasi ini bukan merupakan kanal peringatan
                resmi PVMBG.
              </p>
            </section>
          ) : article ? (
            <article className="space-y-6">
              {visibleArticles.length > 1 ? (
                <ul className="space-y-2" aria-label="Daftar artikel">
                  {visibleArticles.map((item) => {
                    const Icon = CATEGORY_META[item.category].icon;
                    const isCurrent = item.id === article.id;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          aria-current={isCurrent}
                          onClick={() => setActiveArticleId(item.id)}
                          className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                            isCurrent
                              ? 'border-sky-600 bg-sky-50'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <Icon className="h-5 w-5 shrink-0 text-sky-700" aria-hidden="true" />
                          <span className="min-w-0 flex-1 text-sm font-semibold text-slate-900">
                            {item.title}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              <header>
                <div className="flex items-center gap-3 text-sm text-slate-500">
                  <span className="rounded-full bg-sky-100 px-2.5 py-0.5 font-semibold text-sky-800">
                    {CATEGORY_META[article.category].label}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {article.readTime}
                  </span>
                </div>
                <h3 className="mt-3 text-2xl font-bold leading-tight text-slate-900">{article.title}</h3>
                <p className="mt-3 text-base leading-relaxed text-slate-700">{article.summary}</p>
              </header>

              <section aria-label="Tanda bahaya">
                <h4 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                  <ShieldAlert className="h-5 w-5 text-amber-600" aria-hidden="true" />
                  Tanda Bahaya
                </h4>
                <ul className="mt-3 space-y-2">
                  {article.warningSigns.map((sign) => (
                    <li
                      key={sign}
                      className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-950"
                    >
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                      <span>{sign}</span>
                    </li>
                  ))}
                </ul>
              </section>

              <section aria-label="Langkah penyelamatan diri">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-base font-semibold text-slate-900">Langkah Penyelamatan Diri</h4>
                  <span className="text-sm tabular-nums text-slate-500">
                    {completedSteps}/{totalSteps} dipahami
                  </span>
                </div>
                <div
                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={totalSteps}
                  aria-valuenow={completedSteps}
                  aria-label="Progres membaca langkah penyelamatan"
                >
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-[width] duration-300 motion-reduce:transition-none"
                    style={{ width: totalSteps === 0 ? '0%' : `${(completedSteps / totalSteps) * 100}%` }}
                  />
                </div>
                <ul className="mt-3 space-y-2">
                  {article.actionSteps.map((step, index) => {
                    const key = `${article.id}:${index}`;
                    return (
                      <li key={key}>
                        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 transition-colors hover:bg-slate-50 has-[:checked]:border-emerald-300 has-[:checked]:bg-emerald-50/60">
                          <input
                            type="checkbox"
                            className="peer sr-only"
                            checked={checkedSteps.has(key)}
                            onChange={() => toggleStep(key)}
                          />
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 border-slate-300 bg-white text-white transition-colors peer-checked:border-emerald-600 peer-checked:bg-emerald-600 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500/50 [&>svg]:opacity-0 peer-checked:[&>svg]:opacity-100">
                            <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
                          </span>
                          <span className="text-sm leading-relaxed text-slate-800 peer-checked:text-slate-500">
                            {step}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <p className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-500">
                Konten ini bersifat umum. Selalu utamakan arahan resmi BMKG, PVMBG, dan BPBD di wilayah
                Anda.
              </p>
            </article>
          ) : (
            <p className="text-sm text-slate-500">Belum ada artikel untuk kategori ini.</p>
          )}
        </div>
      </aside>
    </>
  );
}