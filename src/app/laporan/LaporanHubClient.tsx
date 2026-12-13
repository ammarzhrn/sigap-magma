'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Compass,
  FileText,
  Filter,
  Loader2,
  Mountain,
  Newspaper,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { MagmaPressReleaseItem } from '@/types/magmaLive';
import type { ArchiveHazardItem } from '@/app/api/magma/archives/route';

interface ProvinceItem {
  id: string;
  name: string;
}

interface TechnicalRecItem {
  id: string;
  title: string;
  category: string;
  summary: string;
  updatedAt: string | null;
}

interface ActiveDocumentModal {
  id: string;
  endpointType: 'press-release' | 'ground-movement' | 'earthquake-tsunami';
  badge: string;
  title: string;
  subtitle: string;
  dateLabel: string;
  fallbackBody: string;
}

interface DetailSection {
  heading: string;
  content: string;
}

export function LaporanHubClient({
  selectedHazardId,
  selectedTitle,
  selectedCategory,
  selectedSeverity,
  selectedDistance,
  selectedDirection,
}: {
  selectedHazardId?: string;
  selectedTitle?: string;
  selectedCategory?: string;
  selectedSeverity?: string;
  selectedDistance?: string;
  selectedDirection?: string;
}) {
  const [activeTab, setActiveTab] = useState<'ARSIP' | 'SIARAN_PERS' | 'REKOMENDASI'>('ARSIP');
  const [provinces, setProvinces] = useState<ProvinceItem[]>([]);
  const [selectedProvince, setSelectedProvince] = useState<string>('');
  const [query, setQuery] = useState<string>('');
  const [archives, setArchives] = useState<ArchiveHazardItem[]>([]);
  const [pressReleases, setPressReleases] = useState<MagmaPressReleaseItem[]>([]);
  const [recommendations, setRecommendations] = useState<TechnicalRecItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const [activeDoc, setActiveDoc] = useState<ActiveDocumentModal | null>(null);
  const [docSections, setDocSections] = useState<DetailSection[]>([]);
  const [docMeta, setDocMeta] = useState<{ letterNumber: string | null; author: string | null }>({
    letterNumber: null,
    author: null,
  });
  const [isLoadingDoc, setIsLoadingDoc] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);

    Promise.allSettled([
      fetch('/api/magma/areas').then((r) => (r.ok ? r.json() : { provinces: [] })),
      fetch('/api/magma/archives').then((r) => (r.ok ? r.json() : { items: [] })),
      fetch('/api/magma/press-release').then((r) => (r.ok ? r.json() : { items: [] })),
      fetch('/api/magma/dashboard').then((r) =>
        r.ok ? r.json() : { technicalRecommendations: [] },
      ),
    ]).then(([areaRes, arcRes, prRes, dashRes]) => {
      if (cancelled) return;
      if (areaRes.status === 'fulfilled' && Array.isArray(areaRes.value.provinces)) {
        setProvinces(areaRes.value.provinces);
      }
      if (arcRes.status === 'fulfilled' && Array.isArray(arcRes.value.items)) {
        setArchives(arcRes.value.items);
      }
      if (prRes.status === 'fulfilled' && Array.isArray(prRes.value.items)) {
        setPressReleases(prRes.value.items);
      }
      if (
        dashRes.status === 'fulfilled' &&
        Array.isArray(dashRes.value.technicalRecommendations)
      ) {
        setRecommendations(dashRes.value.technicalRecommendations);
      }
      setIsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!activeDoc) return;
    let cancelled = false;
    setIsLoadingDoc(true);
    setDocSections([]);
    setDocMeta({ letterNumber: null, author: null });

    const params = new URLSearchParams({
      type: activeDoc.endpointType,
      id: activeDoc.id,
    });

    fetch(`/api/magma/report-detail?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.sections) && data.sections.length > 0) {
          setDocSections(data.sections);
        }
        setDocMeta({
          letterNumber: typeof data.letterNumber === 'string' ? data.letterNumber : null,
          author: typeof data.author === 'string' ? data.author : null,
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsLoadingDoc(false);
      });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveDoc(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeDoc]);

  const filteredArchives = useMemo(() => {
    const q = query.trim().toLowerCase();
    const prov = selectedProvince.trim().toLowerCase();
    return archives.filter((item) => {
      if (prov && !(item.province ?? '').toLowerCase().includes(prov)) return false;
      if (!q) return true;
      return `${item.title} ${item.province ?? ''} ${item.regency ?? ''} ${item.fullText}`
        .toLowerCase()
        .includes(q);
    });
  }, [archives, selectedProvince, query]);

  const filteredPress = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return pressReleases;
    return pressReleases.filter((item) =>
      `${item.title} ${item.category} ${item.summary} ${item.volcanoName ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [pressReleases, query]);

  const mapHref = selectedHazardId ? `/?hazard=${encodeURIComponent(selectedHazardId)}` : '/';

  return (
    <div className="h-dvh overflow-y-auto overscroll-y-contain bg-slate-50 text-slate-900">
      {/* Header tunggal dengan dukungan safe-area notch/Dynamic Island iOS */}
      <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 sm:px-6">
          <a
            href={mapHref}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-3.5 text-xs font-bold text-slate-800 shadow-2xs transition hover:bg-slate-100 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Peta</span>
          </a>

          <div className="min-w-0 flex-1">
            <p className="truncate text-[10px] font-bold uppercase tracking-wider text-sky-700 sm:text-[11px]">
              SIGAP MAGMA · PVMBG
            </p>
            <h1 className="truncate text-sm font-extrabold leading-tight text-slate-900 sm:text-lg">
              Pusat Laporan & Arsip Kebencanaan
            </h1>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 px-4 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:space-y-5 sm:px-6 sm:pt-6">
        {selectedTitle || selectedHazardId ? (
          <section
            aria-label="Ringkasan laporan kejadian dibagikan"
            className="rounded-2xl border border-sky-200 bg-gradient-to-br from-sky-50 via-white to-slate-50 p-4 shadow-2xs sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-0.5 text-[11px] font-bold text-sky-800">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  {selectedCategory ?? 'Laporan Status Kebencanaan'} · {selectedSeverity ?? 'TERPANTAU'}
                </span>
                <h2 className="text-base font-extrabold text-slate-900 sm:text-xl">
                  {selectedTitle ?? 'Kejadian Kebencanaan Geologi'}
                </h2>
                <p className="text-xs text-slate-600 sm:text-sm">
                  {selectedDistance ? `Jarak terukur: ${selectedDistance} km` : 'Pantauan resmi PVMBG'}
                  {selectedDirection ? ` · Arah zona aman: ${selectedDirection}` : ''}
                </p>
              </div>
              <a
                href={mapHref}
                className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-sky-600 px-4 text-xs font-bold text-white shadow-xs transition hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:text-sm"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                Buka Titik di Peta
              </a>
            </div>
          </section>
        ) : null}

        <section aria-label="Ringkasan arsip nasional" className="grid grid-cols-3 gap-2.5 sm:gap-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <p className="text-[11px] font-semibold leading-snug text-slate-500">
              Arsip Gerakan Tanah & Gempa
            </p>
            <p className="mt-1 text-xl font-extrabold tabular-nums text-slate-900 sm:text-2xl">
              {isLoading ? '…' : archives.length}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <p className="text-[11px] font-semibold leading-snug text-slate-500">
              Siaran Pers & Cek Hoaks
            </p>
            <p className="mt-1 text-xl font-extrabold tabular-nums text-slate-900 sm:text-2xl">
              {isLoading ? '…' : pressReleases.length}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <p className="text-[11px] font-semibold leading-snug text-slate-500">
              Rekomendasi Teknis Aktif
            </p>
            <p className="mt-1 text-xl font-extrabold tabular-nums text-slate-900 sm:text-2xl">
              {isLoading ? '…' : recommendations.length}
            </p>
          </div>
        </section>

        <section
          aria-label="Filter wilayah dan pencarian laporan"
          className="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs sm:flex-row sm:items-center"
        >
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari gunung api, kabupaten, atau kata kunci…"
              aria-label="Cari laporan kebencanaan"
              className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none sm:text-sm"
            />
          </div>

          <div className="relative sm:w-64">
            <Filter
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <select
              value={selectedProvince}
              onChange={(e) => setSelectedProvince(e.target.value)}
              aria-label="Filter berdasarkan provinsi"
              className="h-11 w-full appearance-none rounded-xl border border-slate-200 bg-slate-50 bg-none pl-9 pr-9 text-base font-medium text-slate-800 focus:border-sky-500 focus:bg-white focus:outline-none sm:text-sm"
            >
              <option value="">Semua Provinsi ({provinces.length})</option>
              {provinces.map((prov) => (
                <option key={prov.id} value={prov.name}>
                  {prov.name}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
          </div>
        </section>

        <div
          role="tablist"
          aria-label="Kategori laporan resmi PVMBG"
          className="flex gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ARSIP'}
            onClick={() => setActiveTab('ARSIP')}
            className={`flex min-h-[42px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:text-sm ${
              activeTab === 'ARSIP'
                ? 'bg-sky-600 text-white shadow-2xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Mountain className="h-4 w-4 shrink-0" aria-hidden="true" />
            Gerakan Tanah & Gempa ({filteredArchives.length})
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'SIARAN_PERS'}
            onClick={() => setActiveTab('SIARAN_PERS')}
            className={`flex min-h-[42px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:text-sm ${
              activeTab === 'SIARAN_PERS'
                ? 'bg-sky-600 text-white shadow-2xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Newspaper className="h-4 w-4 shrink-0" aria-hidden="true" />
            Siaran Pers & Cek Hoaks ({filteredPress.length})
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'REKOMENDASI'}
            onClick={() => setActiveTab('REKOMENDASI')}
            className={`flex min-h-[42px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:text-sm ${
              activeTab === 'REKOMENDASI'
                ? 'bg-sky-600 text-white shadow-2xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            Rekomendasi Teknis ({recommendations.length})
          </button>
        </div>

        {isLoading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Menyinkronkan arsip kebencanaan resmi dari server MAGMA Indonesia, PVMBG…
          </div>
        ) : activeTab === 'ARSIP' ? (
          <div className="space-y-3">
            {filteredArchives.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                Tidak ada arsip gerakan tanah atau gempabumi yang sesuai filter saat ini.
              </div>
            ) : (
              filteredArchives.map((item) => {
                const regionText = [item.regency, item.province].filter(Boolean).join(', ');
                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-slate-300"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          item.category === 'GERAKAN_TANAH'
                            ? 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-300'
                            : 'bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-300'
                        }`}
                      >
                        {item.severityLabel}
                      </span>
                      <span className="text-xs font-medium text-slate-500">{item.occurredAt}</span>
                    </div>
                    <h3 className="mt-2 text-sm font-bold text-slate-900 sm:text-base">{item.title}</h3>
                    {regionText ? (
                      <p className="mt-0.5 text-xs font-semibold text-sky-700">{regionText}</p>
                    ) : null}
                    <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-600 sm:text-sm">
                      {item.fullText}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveDoc({
                          id: item.id,
                          endpointType: item.endpointType,
                          badge: item.severityLabel,
                          title: item.title,
                          subtitle: regionText || 'PVMBG, Badan Geologi',
                          dateLabel: item.occurredAt,
                          fallbackBody: item.fullText,
                        })
                      }
                      className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 transition hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      Baca Uraian & Rekomendasi Lengkap
                    </button>
                  </article>
                );
              })
            )}
          </div>
        ) : activeTab === 'SIARAN_PERS' ? (
          <div className="space-y-3">
            {filteredPress.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                Tidak ada siaran pers yang sesuai pencarian.
              </div>
            ) : (
              filteredPress.map((pr) => {
                const dateLabel = new Date(pr.publishedAt).toLocaleDateString('id-ID', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                });
                return (
                  <article
                    key={pr.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-sky-800 ring-1 ring-inset ring-sky-200">
                        {pr.category}
                      </span>
                      <span className="text-xs font-medium text-slate-500">{dateLabel}</span>
                    </div>
                    <h3 className="mt-2 text-sm font-bold text-slate-900 sm:text-base">{pr.title}</h3>
                    <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-600 sm:text-sm">
                      {pr.summary}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveDoc({
                          id: pr.id,
                          endpointType: 'press-release',
                          badge: pr.category,
                          title: pr.title,
                          subtitle: [pr.letterNumber, pr.author ? `Penyusun: ${pr.author}` : null]
                            .filter(Boolean)
                            .join(' · ') || 'Siaran Pers Resmi PVMBG',
                          dateLabel,
                          fallbackBody: pr.summary,
                        })
                      }
                      className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 transition hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      Baca Dokumen Resmi PVMBG
                    </button>
                  </article>
                );
              })
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {recommendations.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                Belum ada pembaruan rekomendasi teknis tambahan dari dasbor PVMBG.
              </div>
            ) : (
              recommendations.map((rec) => (
                <article
                  key={rec.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 ring-1 ring-inset ring-emerald-200">
                      <FileText className="h-3 w-3" aria-hidden="true" />
                      {rec.category}
                    </span>
                    {rec.updatedAt ? (
                      <span className="text-xs text-slate-500">{rec.updatedAt}</span>
                    ) : null}
                  </div>
                  <h3 className="mt-2 text-sm font-bold text-slate-900 sm:text-base">{rec.title}</h3>
                  <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-600 sm:text-sm">
                    {rec.summary}
                  </p>
                </article>
              ))
            )}
          </div>
        )}
      </main>

      {/* Modal Pembaca Dokumen Resmi PVMBG (In-App via API Terautentikasi) */}
      {activeDoc ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pvmbg-doc-modal-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveDoc(null);
          }}
        >
          <div className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-sky-800 ring-1 ring-inset ring-sky-200">
                    {activeDoc.badge}
                  </span>
                  <span className="text-xs text-slate-500">{activeDoc.dateLabel}</span>
                </div>
                <h2
                  id="pvmbg-doc-modal-title"
                  className="text-sm font-extrabold leading-snug text-slate-900 sm:text-base"
                >
                  {activeDoc.title}
                </h2>
                <p className="text-xs text-slate-500">
                  {[docMeta.letterNumber, activeDoc.subtitle, docMeta.author ? `Penyusun: ${docMeta.author}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveDoc(null)}
                aria-label="Tutup pembaca dokumen"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 text-slate-600 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
              {isLoadingDoc ? (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                  <Loader2 className="h-4 w-4 animate-spin text-sky-600" aria-hidden="true" />
                  Mengambil naskah lengkap dari API resmi MAGMA Indonesia, PVMBG…
                </div>
              ) : docSections.length > 0 ? (
                docSections.map((sec, idx) => (
                  <section key={`${sec.heading}-${idx}`} className="space-y-1.5">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-sky-800">
                      {sec.heading}
                    </h3>
                    <p className="whitespace-pre-line text-xs leading-relaxed text-slate-700 sm:text-sm">
                      {sec.content}
                    </p>
                  </section>
                ))
              ) : (
                <p className="whitespace-pre-line text-xs leading-relaxed text-slate-700 sm:text-sm">
                  {activeDoc.fallbackBody}
                </p>
              )}

              <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-500">
                Sumber resmi: Pusat Vulkanologi dan Mitigasi Bencana Geologi (PVMBG), Badan Geologi — Kementerian ESDM.
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
