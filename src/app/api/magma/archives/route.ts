import { NextResponse } from 'next/server';
import { hasMagmaCredentials, magmaFetchAuth } from '@/lib/magmaClient';

type JsonRecord = Record<string, unknown>;

export interface ArchiveHazardItem {
  id: string;
  endpointType: 'ground-movement' | 'earthquake-tsunami';
  category: 'GERAKAN_TANAH' | 'GEMPA_TSUNAMI';
  title: string;
  province: string | null;
  regency: string | null;
  occurredAt: string;
  summary: string;
  fullText: string;
  severityLabel: string;
}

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
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&deg;/gi, '°')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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

function formatReadableDate(raw: string | null): string {
  if (!raw) return 'Terkini';
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return raw;
  return new Date(parsed).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function combineAvailableText(raw: JsonRecord, fallback: string): string {
  const keys = [
    'deskripsi',
    'description',
    'kondisi_daerah',
    'geologi',
    'penyebab',
    'dampak',
    'tanggapan',
    'rekomendasi',
    'keterangan',
  ];
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    const val = asString(raw[k]);
    if (!val) continue;
    const cleaned = stripHtml(val);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      parts.push(cleaned);
    }
  }
  return parts.length > 0 ? parts.join('\n\n') : fallback;
}

export async function GET(): Promise<NextResponse> {
  if (!hasMagmaCredentials()) {
    return NextResponse.json({ items: [], fetchedAt: new Date().toISOString() }, { status: 200 });
  }

  const [gmSettled, eqSettled] = await Promise.allSettled([
    magmaFetchAuth<unknown>('/api/v2/ground-movement', {
      query: { page: 1 },
      revalidateSeconds: 180,
    }),
    magmaFetchAuth<unknown>('/api/v2/earthquake-tsunami', {
      query: { page: 1 },
      revalidateSeconds: 180,
    }),
  ]);

  const items: ArchiveHazardItem[] = [];

  if (gmSettled.status === 'fulfilled') {
    extractArray(gmSettled.value)
      .slice(0, 12)
      .forEach((raw, idx) => {
        if (!isRecord(raw)) return;
        const provObj = isRecord(raw.province) ? raw.province : null;
        const regObj = isRecord(raw.regency) ? raw.regency : null;
        const province = (provObj ? asString(provObj.name) : null) ?? asString(raw.provinsi);
        const regency = (regObj ? asString(regObj.name) : null) ?? asString(raw.kabupaten);
        const title =
          asString(raw.title) ??
          asString(raw.judul) ??
          (regency ? `Gerakan Tanah — ${regency}` : `Kejadian Gerakan Tanah #${idx + 1}`);

        const fullText = combineAvailableText(
          raw,
          'Tanggapan kejadian gerakan tanah oleh tim tanggap darurat PVMBG.',
        );

        items.push({
          id: asString(raw.id) ?? String(raw.id ?? `gm-${idx}`),
          endpointType: 'ground-movement',
          category: 'GERAKAN_TANAH',
          title: stripHtml(title),
          province,
          regency,
          occurredAt: formatReadableDate(
            asString(raw.tanggal) ?? asString(raw.iso_datetime) ?? asString(raw.created_at),
          ),
          summary: fullText.split('\n\n')[0] ?? fullText,
          fullText,
          severityLabel: asString(raw.potensi) ?? 'Tanggapan Gerakan Tanah',
        });
      });
  }

  if (eqSettled.status === 'fulfilled') {
    extractArray(eqSettled.value)
      .slice(0, 12)
      .forEach((raw, idx) => {
        if (!isRecord(raw)) return;
        const magnitude = asString(raw.magnitude) ?? asString(raw.magnitudo);
        const location = asString(raw.lokasi) ?? asString(raw.wilayah) ?? asString(raw.title);
        const title = location
          ? `Gempabumi ${magnitude ? `M ${magnitude} — ` : ''}${location}`
          : `Kajian Gempabumi #${idx + 1}`;

        const fullText = combineAvailableText(
          raw,
          'Kajian sumber gempabumi dan potensi bahaya ikutan oleh tim PVMBG.',
        );

        items.push({
          id: asString(raw.id) ?? String(raw.id ?? `eq-${idx}`),
          endpointType: 'earthquake-tsunami',
          category: 'GEMPA_TSUNAMI',
          title: stripHtml(title),
          province: asString(raw.provinsi),
          regency: asString(raw.kabupaten),
          occurredAt: formatReadableDate(
            asString(raw.tanggal) ??
              asString(raw.waktu) ??
              asString(raw.iso_datetime) ??
              asString(raw.created_at),
          ),
          summary: fullText.split('\n\n')[0] ?? fullText,
          fullText,
          severityLabel: magnitude ? `Magnitudo ${magnitude}` : 'Kajian Gempa & Tsunami',
        });
      });
  }

  return NextResponse.json(
    {
      items,
      fetchedAt: new Date().toISOString(),
      attribution: 'MAGMA Indonesia, PVMBG',
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=180, stale-while-revalidate=600',
      },
    },
  );
}
