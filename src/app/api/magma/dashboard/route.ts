import { NextResponse } from 'next/server';
import { hasMagmaCredentials, magmaFetchAuth } from '@/lib/magmaClient';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&deg;/gi, '°')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function GET(): Promise<NextResponse> {
  const empty = {
    pulse: null,
    technicalRecommendations: [] as Array<{
      id: string;
      title: string;
      category: string;
      summary: string;
      updatedAt: string | null;
    }>,
    fetchedAt: new Date().toISOString(),
    attribution: 'MAGMA Indonesia, PVMBG',
  };

  if (!hasMagmaCredentials()) {
    return NextResponse.json(empty, { status: 200 });
  }

  const [pulseSettled, rektekSettled] = await Promise.allSettled([
    magmaFetchAuth<unknown>('/api/v2/geohazard-dashboard/pulse', { revalidateSeconds: 90 }),
    magmaFetchAuth<unknown>('/api/v2/geohazard-dashboard/rekomendasi-teknis', { revalidateSeconds: 120 }),
  ]);

  const pulse = pulseSettled.status === 'fulfilled' ? pulseSettled.value : null;

  const rawRektek =
    rektekSettled.status === 'fulfilled'
      ? Array.isArray(rektekSettled.value)
        ? rektekSettled.value
        : isRecord(rektekSettled.value) && Array.isArray(rektekSettled.value.data)
          ? rektekSettled.value.data
          : []
      : [];

  const technicalRecommendations = rawRektek
    .map((entry, idx) => {
      if (!isRecord(entry)) return null;
      const title =
        asString(entry.title) ??
        asString(entry.judul) ??
        asString(entry.nama) ??
        asString(entry.gunung_api) ??
        `Rekomendasi Teknis #${idx + 1}`;
      const summary = stripHtml(
        asString(entry.rekomendasi) ??
          asString(entry.deskripsi) ??
          asString(entry.summary) ??
          asString(entry.keterangan) ??
          'Ikuti zona rekomendasi keselamatan yang ditetapkan PVMBG.',
      );
      return {
        id: asString(entry.id) ?? `rektek-${idx}`,
        title: stripHtml(title),
        category: asString(entry.kategori) ?? asString(entry.category) ?? 'Kebencanaan Geologi',
        summary,
        updatedAt: asString(entry.updated_at) ?? asString(entry.tanggal) ?? null,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .slice(0, 8);

  return NextResponse.json(
    {
      pulse,
      technicalRecommendations,
      fetchedAt: new Date().toISOString(),
      attribution: 'MAGMA Indonesia, PVMBG',
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=90, stale-while-revalidate=300',
      },
    },
  );
}
