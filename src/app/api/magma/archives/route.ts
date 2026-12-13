import { NextResponse } from 'next/server';
import { hasMagmaCredentials, magmaFetchAuth } from '@/lib/magmaClient';

type JsonRecord = Record<string, unknown>;

export interface ArchiveHazardItem {
  id: string;
  category: 'GERAKAN_TANAH' | 'GEMPA_TSUNAMI';
  title: string;
  province: string | null;
  regency: string | null;
  occurredAt: string;
  summary: string;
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
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&deg;/gi, '°')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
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

function formatArchiveTimestamp(rawDate: string | null): string {
  if (!rawDate) return 'Terkini';
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsedDateOnly = Date.parse(`${trimmed}T00:00:00+07:00`);
    if (Number.isFinite(parsedDateOnly)) {
      return new Intl.DateTimeFormat('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
      }).format(new Date(parsedDateOnly));
    }
  }
  const normalized = trimmed.replace(' ', 'T');
  const withTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}+07:00`;
  const parsed = Date.parse(withTz);
  if (!Number.isFinite(parsed)) return trimmed;
  const formatted = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(parsed));
  return `${formatted} WIB`;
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

        items.push({
          id: asString(raw.id) ?? `gm-${idx}`,
          category: 'GERAKAN_TANAH',
          title: stripHtml(title),
          province,
          regency,
          occurredAt: formatArchiveTimestamp(asString(raw.iso_datetime) ?? asString(raw.local_datetime) ?? asString(raw.tanggal) ?? asString(raw.updated_at) ?? asString(raw.created_at)),
          summary: stripHtml(
            asString(raw.deskripsi) ??
              asString(raw.dampak) ??
              asString(raw.keterangan) ??
              'Tanggapan kejadian gerakan tanah oleh tim PVMBG.',
          ),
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

        items.push({
          id: asString(raw.id) ?? `eq-${idx}`,
          category: 'GEMPA_TSUNAMI',
          title: stripHtml(title),
          province: asString(raw.provinsi),
          regency: asString(raw.kabupaten),
          occurredAt:
            formatArchiveTimestamp(asString(raw.updated_at) ?? asString(raw.local_datetime) ?? asString(raw.iso_datetime) ?? asString(raw.date) ?? asString(raw.tanggal) ?? asString(raw.waktu) ?? asString(raw.created_at)),
          summary: stripHtml(
            asString(raw.deskripsi) ??
              asString(raw.tanggapan) ??
              asString(raw.keterangan) ??
              'Kajian sumber gempabumi dan potensi bahaya ikutan oleh PVMBG.',
          ),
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
