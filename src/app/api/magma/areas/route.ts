import { NextResponse } from 'next/server';
import { hasMagmaCredentials, magmaFetchAuth } from '@/lib/magmaClient';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export async function GET(): Promise<NextResponse> {
  if (!hasMagmaCredentials()) {
    return NextResponse.json({ provinces: [] }, { status: 200 });
  }

  try {
    const raw = await magmaFetchAuth<unknown>('/api/v2/area/provinces', {
      revalidateSeconds: 86400,
    });

    const list = Array.isArray(raw)
      ? raw
      : isRecord(raw) && Array.isArray(raw.data)
        ? raw.data
        : [];

    const provinces = list
      .map((item) => {
        if (!isRecord(item)) return null;
        const id = asString(item.id) ?? asString(item.code) ?? String(item.id ?? '');
        const name = asString(item.name) ?? asString(item.nama) ?? asString(item.province);
        if (!id || !name) return null;
        return { id, name };
      })
      .filter((item): item is { id: string; name: string } => item !== null)
      .sort((a, b) => a.name.localeCompare(b.name, 'id-ID'));

    return NextResponse.json(
      { provinces },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
        },
      },
    );
  } catch {
    return NextResponse.json({ provinces: [] }, { status: 200 });
  }
}
