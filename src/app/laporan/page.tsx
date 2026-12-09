import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { LaporanRedirect } from './LaporanRedirect';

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
  const title = firstParam(resolved, 'title') ?? 'Laporan Status Kebencanaan — SIGAP MAGMA';
  const category = firstParam(resolved, 'cat') ?? 'Kebencanaan Geologi';
  const severity = firstParam(resolved, 'sev') ?? 'WASPADA';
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

async function LaporanDynamicContent({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  const resolved = await searchParams;
  const title = firstParam(resolved, 'title') ?? 'Laporan Status Kebencanaan';
  const hazardId = firstParam(resolved, 'hazard');
  const targetHref = hazardId ? `/?hazard=${encodeURIComponent(hazardId)}` : '/';

  return (
    <>
      <LaporanRedirect hazardId={hazardId} />
      <h1 className="mt-2 max-w-md text-xl font-bold">{title}</h1>
      <p className="mt-2 text-sm text-slate-400">Membuka peta interaktif zona aman…</p>
      <Link
        href={targetHref}
        className="mt-5 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-500"
      >
        Buka Peta Sekarang
      </Link>
    </>
  );
}

export default function LaporanPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-6 text-center text-slate-100">
      <p className="text-xs font-bold uppercase tracking-widest text-sky-400">SIGAP MAGMA</p>
      <Suspense
        fallback={
          <>
            <h1 className="mt-2 max-w-md text-xl font-bold">Laporan Status Kebencanaan</h1>
            <p className="mt-2 text-sm text-slate-400">Memuat peta interaktif zona aman…</p>
          </>
        }
      >
        <LaporanDynamicContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
