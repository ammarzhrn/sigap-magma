import { NextResponse } from 'next/server';
import { hasMagmaCredentials, magmaFetchAuth } from '@/lib/magmaClient';
import type {
  VolcanoHelicorderItem,
  VolcanoLiveObservation,
  VolcanoLiveVisualItem,
} from '@/types/magmaLive';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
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

function parseTimestamp(raw: string | null): string {
  if (!raw) return new Date().toISOString();
  const normalized = raw.trim().replace(' ', 'T');
  const withTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}+07:00`;
  const parsed = Date.parse(withTz);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
}

function matchesVolcanoCode(entry: JsonRecord, targetCode: string): boolean {
  const nestedGa = isRecord(entry.gunung_api) ? entry.gunung_api : null;
  const candidate =
    asString(entry.volcano_code) ??
    asString(entry.code_ga) ??
    asString(entry.ga_code) ??
    asString(entry.code) ??
    (nestedGa ? asString(nestedGa.code) : null);

  if (!candidate) return true;
  return candidate.toUpperCase() === targetCode;
}

function normalizeVisual(raw: unknown, index: number, targetCode: string): VolcanoLiveVisualItem | null {
  if (!isRecord(raw) || !matchesVolcanoCode(raw, targetCode)) return null;

  const firstFromArray = Array.isArray(raw.urls)
    ? raw.urls.map((u) => asString(u)).find((u): u is string => Boolean(u && /^https?:\/\//i.test(u)))
    : null;

  const imageUrl =
    firstFromArray ??
    asString(raw.url) ??
    asString(raw.foto) ??
    asString(raw.image) ??
    asString(raw.file);
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return null;

  const station =
    asString(raw.station) ??
    asString(raw.pos) ??
    asString(raw.stasiun) ??
    `POS ${targetCode}`;
  const sensor = asString(raw.sensor)?.toUpperCase() ?? null;

  const caption =
    asString(raw.keterangan) ??
    asString(raw.deskripsi) ??
    asString(raw.title) ??
    (sensor ? `Kamera ${sensor} · Pos Pengamatan ${station}` : `Citra visual pos pengamatan (${station})`);

  const capturedAt = parseTimestamp(
    asString(raw.captured_at) ??
      asString(raw.iso_datetime) ??
      asString(raw.updated_at) ??
      asString(raw.created_at) ??
      asString(raw.tanggal),
  );

  return {
    id: asString(raw.id) ?? `vis-${targetCode}-${index}`,
    station: sensor ? `${station} (${sensor})` : station,
    sensor,
    imageUrl,
    caption,
    capturedAt,
  };
}

function normalizeHelicorder(raw: unknown, index: number, targetCode: string): VolcanoHelicorderItem | null {
  if (!isRecord(raw) || !matchesVolcanoCode(raw, targetCode)) return null;

  const previewObj = isRecord(raw.preview) ? raw.preview : null;
  const imageUrl =
    (previewObj ? asString(previewObj.url) : null) ??
    asString(raw.url) ??
    asString(raw.image) ??
    asString(raw.foto) ??
    asString(raw.file);
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return null;

  const fullImageUrl = imageUrl.includes('size=thumb')
    ? imageUrl.replace('size=thumb', 'size=full')
    : imageUrl;

  const baseStation =
    asString(raw.station) ??
    asString(raw.stasiun) ??
    asString(raw.pos) ??
    `Stasiun ${targetCode}`;
  const scnl = asString(raw.scnl);
  const station = scnl ? `${baseStation} · ${scnl}` : baseStation;

  const capturedAt = parseTimestamp(
    asString(raw.captured_at) ??
      asString(raw.iso_datetime) ??
      asString(raw.updated_at) ??
      asString(raw.created_at) ??
      asString(raw.tanggal),
  );

  return {
    id: String(raw.id ?? `heli-${targetCode}-${index}`),
    station,
    scnl,
    imageUrl,
    fullImageUrl,
    capturedAt,
  };
}

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const rawCode = (searchParams.get('code') ?? '').trim().toUpperCase();

  if (!/^[A-Z0-9]{2,6}$/.test(rawCode)) {
    return NextResponse.json(
      { error: 'Kode gunung api tidak valid.' },
      { status: 400 },
    );
  }

  const emptyPayload: VolcanoLiveObservation = {
    volcanoCode: rawCode,
    visuals: [],
    helicorders: [],
    fetchedAt: new Date().toISOString(),
    attribution: 'MAGMA Indonesia, PVMBG',
  };

  if (!hasMagmaCredentials()) {
    return NextResponse.json(emptyPayload, { status: 200 });
  }

  try {
    const [visualSettled, heliSettled] = await Promise.allSettled([
      magmaFetchAuth<unknown>('/api/v2/volcano/visual', {
        query: { code: rawCode, limit: 100 },
        revalidateSeconds: 45,
      }),
      magmaFetchAuth<unknown>('/api/v2/volcano/helicorder', {
        query: { code: rawCode, limit: 200 },
        revalidateSeconds: 45,
      }),
    ]);

    const visuals =
      visualSettled.status === 'fulfilled'
        ? extractArray(visualSettled.value)
            .map((item, idx) => normalizeVisual(item, idx, rawCode))
            .filter((item): item is VolcanoLiveVisualItem => item !== null)
            .slice(0, 8)
        : [];

    const helicorders =
      heliSettled.status === 'fulfilled'
        ? extractArray(heliSettled.value)
            .map((item, idx) => normalizeHelicorder(item, idx, rawCode))
            .filter((item): item is VolcanoHelicorderItem => item !== null)
            .slice(0, 6)
        : [];

    const payload: VolcanoLiveObservation = {
      volcanoCode: rawCode,
      visuals,
      helicorders,
      fetchedAt: new Date().toISOString(),
      attribution: 'MAGMA Indonesia, PVMBG',
    };

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=45, stale-while-revalidate=240',
      },
    });
  } catch {
    return NextResponse.json(emptyPayload, { status: 200 });
  }
}
