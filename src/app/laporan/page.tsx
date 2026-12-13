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
  const locationLabel = firstParam(resolved, 'loc');
  const matchedHazard = await findCachedHazardById(hazardId);

  const baseTitle =
    matchedHazard?.title ??
    firstParam(resolved, 'title') ??
    'Pusat Laporan Status Kebencanaan — SIGAP MAGMA';
  const title = locationLabel ? `Pantauan ${locationLabel}: ${baseTitle}` : baseTitle;
  const category = matchedHazard
    ? CATEGORY_META[matchedHazard.category].label
    : (firstParam(resolved, 'cat') ?? 'Kebencanaan Geologi');
  const severity = matchedHazard?.severity ?? firstParam(resolved, 'sev') ?? 'TERPANTAU';
  const status = firstParam(resolved, 's') ?? firstParam(resolved, 'status') ?? severity;
  const distance = firstParam(resolved, 'd') ?? firstParam(resolved, 'dist');
  const direction = firstParam(resolved, 'dir');
  const bearing = firstParam(resolved, 'bearing');
  const escapeKm = firstParam(resolved, 'esc');
  const walkMin = firstParam(resolved, 'walk');
  const plat = firstParam(resolved, 'plat');
  const plng = firstParam(resolved, 'plng');
  const ashDir = firstParam(resolved, 'ashDir');
  const ashBearing = firstParam(resolved, 'ashBearing');

  const ogQuery = new URLSearchParams();
  if (hazardId) ogQuery.set('hazard', hazardId);
  if (locationLabel) ogQuery.set('loc', locationLabel);
  if (status) ogQuery.set('s', status);
  if (distance) ogQuery.set('d', distance);
  if (direction && direction !== 'Luar Radius') ogQuery.set('dir', direction);
  if (bearing) ogQuery.set('bearing', bearing);
  if (escapeKm) ogQuery.set('esc', escapeKm);
  if (walkMin) ogQuery.set('walk', walkMin);
  if (plat) ogQuery.set('plat', plat);
  if (plng) ogQuery.set('plng', plng);
  if (ashDir) ogQuery.set('ashDir', ashDir);
  if (ashBearing) ogQuery.set('ashBearing', ashBearing);

  if (!matchedHazard) {
    for (const key of ['title', 'cat', 'catCode', 'sev', 'rad', 'hlat', 'hlng', 'lat', 'lng', 'krb']) {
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
  if (locationLabel) pageQuery.set('loc', locationLabel);
  if (status) pageQuery.set('s', status);
  if (distance) pageQuery.set('d', distance);
  if (direction && direction !== 'Luar Radius') pageQuery.set('dir', direction);
  const canonicalUrl = pageQuery.toString()
    ? `${baseOrigin}/laporan?${pageQuery.toString()}`
    : `${baseOrigin}/laporan`;

  const ogImageUrl = `${baseOrigin}/api/og?${ogQuery.toString()}`;

  const ashSummary =
    matchedHazard?.category === 'GUNUNG_API' && matchedHazard.ashPlume
      ? `Arah Abu VONA: ${matchedHazard.ashPlume.directionLabelId}${
          matchedHazard.ashPlume.ashHeightAsl ? ` (${matchedHazard.ashPlume.ashHeightAsl} mdpl)` : ''
        }`
      : ashDir
        ? `Arah Abu VONA: ${ashDir}`
        : null;

  const descriptionParts = [
    locationLabel ? `Titik Pantau: ${locationLabel}` : null,
    `${category} (${severity})`,
    ashSummary,
    `Status Lokasi: ${status}`,
    distance ? `Jarak: ${distance} km` : null,
    direction && direction !== 'Luar Radius'
      ? `Arah Keluar: ${direction}${escapeKm ? ` (±${escapeKm} km)` : ''}`
      : null,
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
          width: 1080,
          height: 1080,
          type: 'image/png',
          alt: `Peta Batas Zona Bahaya — ${title}`,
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
  const locationLabel = firstParam(resolved, 'loc');
  const matchedHazard = await findCachedHazardById(hazardId);
  const baseTitle = matchedHazard?.title ?? firstParam(resolved, 'title');

  return (
    <LaporanHubClient
      selectedHazardId={hazardId}
      selectedTitle={locationLabel && baseTitle ? `Pantauan ${locationLabel} — ${baseTitle}` : baseTitle}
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
