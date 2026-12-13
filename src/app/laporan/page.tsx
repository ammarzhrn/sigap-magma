import { Suspense } from 'react';
import type { Metadata } from 'next';
import { findCachedHazardById } from '@/lib/hazardsServer';
import { CATEGORY_META } from '@/components/ui/uiShared';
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
  const hazardId = firstParam(resolved, 'hazard');
  const matchedHazard = await findCachedHazardById(hazardId);

  const title =
    matchedHazard?.title ??
    firstParam(resolved, 'title') ??
    'Pusat Laporan Status Kebencanaan — SIGAP MAGMA';
  const category = matchedHazard
    ? CATEGORY_META[matchedHazard.category].label
    : (firstParam(resolved, 'cat') ?? 'Kebencanaan Geologi');
  const severity = matchedHazard?.severity ?? firstParam(resolved, 'sev') ?? 'TERPANTAU';
  const status = firstParam(resolved, 's') ?? firstParam(resolved, 'status') ?? severity;
  const distance = firstParam(resolved, 'd') ?? firstParam(resolved, 'dist');
  const direction = firstParam(resolved, 'dir');

  const ogQuery = new URLSearchParams();
  if (hazardId) ogQuery.set('hazard', hazardId);
  if (status) ogQuery.set('s', status);
  if (distance) ogQuery.set('d', distance);
  if (direction) ogQuery.set('dir', direction);

  // Fallback jika hazardId sudah tidak aktif di feed live
  if (!matchedHazard) {
    for (const key of ['title', 'cat', 'catCode', 'sev', 'rad', 'hlat', 'hlng', 'lat', 'lng', 'bearing', 'esc', 'walk', 'krb']) {
      const val = firstParam(resolved, key);
      if (val) ogQuery.set(key, val);
    }
  }

  const configuredSite = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '');
  const baseOrigin =
    configuredSite && !configuredSite.includes('sigap-magma.vercel.app')
      ? configuredSite
      : 'https://sigapmagma.vercel.app';

  const pageQuery = new URLSearchParams();
  if (hazardId) pageQuery.set('hazard', hazardId);
  if (status) pageQuery.set('s', status);
  if (distance) pageQuery.set('d', distance);
  if (direction) pageQuery.set('dir', direction);
  const canonicalUrl = pageQuery.toString()
    ? `${baseOrigin}/laporan?${pageQuery.toString()}`
    : `${baseOrigin}/laporan`;

  const ogImageUrl = `${baseOrigin}/api/og?${ogQuery.toString()}`;

  const ashSummary =
    matchedHazard?.category === 'GUNUNG_API' && matchedHazard.ashPlume
      ? `Arah Abu VONA: ${matchedHazard.ashPlume.directionLabelId}${
          matchedHazard.ashPlume.ashHeightAsl ? ` (${matchedHazard.ashPlume.ashHeightAsl} mdpl)` : ''
        }`
      : null;

  const descriptionParts = [
    `${category} (${severity})`,
    ashSummary,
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
      url: canonicalUrl,
      siteName: 'SIGAP MAGMA',
      type: 'website',
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          type: 'image/png',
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
  const hazardId = firstParam(resolved, 'hazard');
  const matchedHazard = await findCachedHazardById(hazardId);

  return (
    <LaporanHubClient
      selectedHazardId={hazardId}
      selectedTitle={matchedHazard?.title ?? firstParam(resolved, 'title')}
      selectedCategory={
        matchedHazard ? CATEGORY_META[matchedHazard.category].label : firstParam(resolved, 'cat')
      }
      selectedSeverity={matchedHazard?.severity ?? firstParam(resolved, 'sev')}
      selectedDistance={firstParam(resolved, 'd') ?? firstParam(resolved, 'dist')}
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
