import { Suspense } from 'react';
import type { Metadata } from 'next';
import { LaporanHubClient } from './LaporanHubClient';

type SearchParamsRecord = Record<string, string | string[] | undefined>;

function firstParam(params: SearchParamsRecord, key: string): string | undefined {
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}): Promise<Metadata> {
  const resolved = await searchParams;
  const title = firstParam(resolved, 'title') ?? 'Pusat Laporan Status Kebencanaan — SIGAP MAGMA';
  const category = firstParam(resolved, 'cat') ?? 'Kebencanaan Geologi';
  const severity = firstParam(resolved, 'sev') ?? 'TERPANTAU';
  const status = firstParam(resolved, 'status') ?? severity;
  const distance = firstParam(resolved, 'dist');
  const direction = firstParam(resolved, 'dir');

  const ogQuery = new URLSearchParams();
  for (const key of ['title', 'cat', 'catCode', 'krb', 'krbLabel', 'sev', 'rad', 'dist', 'status', 'dir', 'bearing', 'esc', 'walk', 'hlat', 'hlng', 'lat', 'lng']) {
    const val = firstParam(resolved, key);
    if (val) ogQuery.set(key, val);
  }

  const configuredSite = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '');
  const baseOrigin =
    configuredSite && !configuredSite.includes('sigap-magma.vercel.app')
      ? configuredSite
      : 'https://sigapmagma.vercel.app';
  const ogImageUrl = `${baseOrigin}/api/og?${ogQuery.toString()}`;
  const descriptionParts = [
    `Kategori: ${category}`,
    `Tingkat: ${severity}`,
    `Status Lokasi: ${status}`,
    distance ? `Jarak: ${distance} km` : null,
    direction ? `Arah Aman: ${direction}` : null,
  ].filter(Boolean);
  const description = descriptionParts.join(' • ');

  return {
    title: `${title} (${severity}) — SIGAP MAGMA`,
    description,
    openGraph: {
      title: `${title} — SIGAP MAGMA`,
      description,
      type: 'website',
      images: [
        {
          url: ogImageUrl,
          width: 960,
          height: 504,
          alt: `Peta Zona Aman — ${title}`,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} — SIGAP MAGMA`,
      description,
      images: [ogImageUrl],
    },
  };
}

async function LaporanResolved({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  const resolved = await searchParams;
  return (
    <LaporanHubClient
      selectedHazardId={firstParam(resolved, 'hazard')}
      selectedTitle={firstParam(resolved, 'title')}
      selectedCategory={firstParam(resolved, 'cat')}
      selectedSeverity={firstParam(resolved, 'sev')}
      selectedDistance={firstParam(resolved, 'dist')}
      selectedDirection={firstParam(resolved, 'dir')}
    />
  );
}

export default function LaporanPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-slate-50 text-sm text-slate-600">
          Memuat Pusat Laporan Kebencanaan…
        </div>
      }
    >
      <LaporanResolved searchParams={searchParams} />
    </Suspense>
  );
}
