import { NextResponse } from 'next/server';
import { hasMagmaCredentials, magmaFetchAuth } from '@/lib/magmaClient';
import type { MagmaPressReleaseFeed, MagmaPressReleaseItem } from '@/types/magmaLive';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&deg;/gi, '°')
    .replace(/&ndash;|&mdash;/gi, '–')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function parseTimestamp(raw: string | null): string {
  if (!raw) return new Date().toISOString();
  const normalized = raw.trim().replace(' ', 'T');
  const withTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}+07:00`;
  const parsed = Date.parse(withTz);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
}

function extractArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (isRecord(payload)) {
    if (Array.isArray(payload.data)) return payload.data;
    if (isRecord(payload.data) && Array.isArray(payload.data.data)) {
      return payload.data.data;
    }
  }
  return [];
}

function normalizePressRelease(raw: unknown, index: number): MagmaPressReleaseItem | null {
  if (!isRecord(raw)) return null;
  const title = asString(raw.title) ?? asString(raw.judul);
  if (!title) return null;

  const volcanoObj = isRecord(raw.volcano) ? raw.volcano : null;
  const volcanoName = volcanoObj ? asString(volcanoObj.name) : null;
  const letterNumber = asString(raw.letter_number);
  const author = asString(raw.author);

  const rawBody =
    asString(raw.deskripsi) ??
    asString(raw.ringkasan) ??
    asString(raw.content) ??
    asString(raw.body) ??
    '';
  const cleanedBody = stripHtml(rawBody);
  const fallbackMeta = [
    letterNumber,
    volcanoName ? `Gunung Api ${volcanoName}` : null,
    author ? `Penyusun: ${author}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const summary =
    cleanedBody ||
    fallbackMeta ||
    'Laporan khusus dan informasi kebencanaan resmi dari PVMBG, Badan Geologi.';

  const category =
    asString(raw.kategori) ??
    asString(raw.category) ??
    (/hoaks|hoax|klarifikasi/i.test(`${title} ${summary}`)
      ? 'Klarifikasi Hoaks'
      : volcanoName
        ? `Laporan Khusus · G. ${volcanoName}`
        : 'Siaran Pers PVMBG');

  const imageCandidate =
    asString(raw.thumbnail) ??
    asString(raw.gambar) ??
    asString(raw.image);
  const detailCandidate = asString(raw.detail_url) ?? asString(raw.url);

  return {
    id: asString(raw.id) ?? `pr-${index}`,
    title: stripHtml(title),
    category,
    summary,
    publishedAt: parseTimestamp(
      asString(raw.date) ??
        asString(raw.iso_datetime) ??
        asString(raw.tanggal) ??
        asString(raw.published_at) ??
        asString(raw.created_at),
    ),
    letterNumber,
    author,
    volcanoName,
    detailUrl: detailCandidate && /^https?:\/\//i.test(detailCandidate) ? detailCandidate : null,
    imageUrl: imageCandidate && /^https?:\/\//i.test(imageCandidate) ? imageCandidate : null,
  };
}

export async function GET(): Promise<NextResponse> {
  const fallback: MagmaPressReleaseFeed = {
    items: [],
    fetchedAt: new Date().toISOString(),
    attribution: 'MAGMA Indonesia, PVMBG',
  };

  if (!hasMagmaCredentials()) {
    return NextResponse.json(fallback, { status: 200 });
  }

  try {
    const raw = await magmaFetchAuth<unknown>('/api/v2/press-release', {
      query: { page: 1 },
      revalidateSeconds: 120,
    });

    const items = extractArray(raw)
      .map((entry, idx) => normalizePressRelease(entry, idx))
      .filter((entry): entry is MagmaPressReleaseItem => entry !== null)
      .slice(0, 12);

    const payload: MagmaPressReleaseFeed = {
      items,
      fetchedAt: new Date().toISOString(),
      attribution: 'MAGMA Indonesia, PVMBG',
    };

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=600',
      },
    });
  } catch {
    return NextResponse.json(fallback, { status: 200 });
  }
}
