import { NextResponse } from 'next/server';
import { hasMagmaCredentials, magmaFetchAuth } from '@/lib/magmaClient';

type JsonRecord = Record<string, unknown>;

const ALLOWED_TYPES: Record<string, string> = {
  'press-release': '/api/v2/press-release',
  'ground-movement': '/api/v2/ground-movement',
  'earthquake-tsunami': '/api/v2/earthquake-tsunami',
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&deg;/gi, '°')
    .replace(/&ndash;|&mdash;/gi, '–')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function collectSections(record: JsonRecord): Array<{ heading: string; content: string }> {
  const fieldOrder: Array<[string, string]> = [
    ['deskripsi', 'Deskripsi & Kronologi'],
    ['description', 'Deskripsi & Kronologi'],
    ['content', 'Isi Laporan'],
    ['body', 'Isi Laporan'],
    ['isi', 'Isi Laporan'],
    ['kondisi_daerah', 'Kondisi Daerah Terdampak'],
    ['geologi', 'Kondisi Geologi'],
    ['penyebab', 'Faktor Penyebab'],
    ['dampak', 'Dampak Kejadian'],
    ['tanggapan', 'Tanggapan & Evaluasi PVMBG'],
    ['rekomendasi', 'Rekomendasi Teknis'],
    ['recommendation', 'Rekomendasi Teknis'],
    ['keterangan', 'Keterangan Tambahan'],
  ];

  const sections: Array<{ heading: string; content: string }> = [];
  const seenContent = new Set<string>();

  for (const [key, heading] of fieldOrder) {
    const rawVal = asString(record[key]);
    if (!rawVal) continue;
    const cleaned = stripHtml(rawVal);
    if (cleaned.length < 8 || seenContent.has(cleaned)) continue;
    seenContent.add(cleaned);
    sections.push({ heading, content: cleaned });
  }

  return sections;
}

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const type = (searchParams.get('type') ?? '').trim();
  const id = (searchParams.get('id') ?? '').trim();

  const endpointPrefix = ALLOWED_TYPES[type];
  if (!endpointPrefix || !id || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
    return NextResponse.json({ found: false, sections: [] }, { status: 400 });
  }

  if (!hasMagmaCredentials()) {
    return NextResponse.json({ found: false, sections: [] }, { status: 200 });
  }

  try {
    const raw = await magmaFetchAuth<unknown>(`${endpointPrefix}/${encodeURIComponent(id)}`, {
      revalidateSeconds: 300,
    });

    const record = isRecord(raw)
      ? isRecord(raw.data)
        ? raw.data
        : raw
      : null;

    if (!record) {
      return NextResponse.json({ found: false, sections: [] }, { status: 200 });
    }

    const sections = collectSections(record);
    const letterNumber = asString(record.letter_number) ?? asString(record.nomor_surat);
    const author = asString(record.author) ?? asString(record.penyusun);

    return NextResponse.json(
      {
        found: sections.length > 0,
        letterNumber,
        author,
        sections,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900',
        },
      },
    );
  } catch {
    return NextResponse.json({ found: false, sections: [] }, { status: 200 });
  }
}
