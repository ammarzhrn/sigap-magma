import { NextResponse } from 'next/server';
import { magmaFetchPublic } from '@/lib/magmaClient';
import type { GeohazardLocationAudit } from '@/types/magmaPublic';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const rawLat = searchParams.get('lat');
  const rawLng = searchParams.get('lng');

  const lat = rawLat !== null ? Number.parseFloat(rawLat) : Number.NaN;
  const lng = rawLng !== null ? Number.parseFloat(rawLng) : Number.NaN;

  // Validasi input ketat (Pasal 7.3 Ketentuan Teknis MAGMA API Hack 2026)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return NextResponse.json(
      { error: 'Parameter koordinat lat/lng tidak valid.' },
      { status: 400 },
    );
  }

  // Pembulatan 3 desimal (~110m) untuk privasi lokasi presisi & efektivitas Edge cache
  const roundedLat = Number(lat.toFixed(3));
  const roundedLng = Number(lng.toFixed(3));

  try {
    const upstream = await magmaFetchPublic<unknown>('/api/public/geohazard/my-location', {
      query: { lat: roundedLat, lng: roundedLng },
      revalidateSeconds: 3600,
    });

    const data = isRecord(upstream) && isRecord(upstream.data) ? upstream.data : {};
    const vol = isRecord(data.volcano) ? data.volcano : null;
    const gm = isRecord(data.ground_movement) ? data.ground_movement : null;
    const eq = isRecord(data.earthquake) ? data.earthquake : null;
    const tsu = isRecord(data.tsunami) ? data.tsunami : null;

    const payload: GeohazardLocationAudit = {
      provinsi: asString(data.provinsi),
      kabKota: asString(data.kab_kota),
      volcano:
        vol && (asString(vol.namobj) || asString(vol.remark))
          ? {
              name: asString(vol.namobj) ?? 'Kawasan Rawan Gunung Api',
              remark: asString(vol.remark) ?? 'Termasuk dalam kawasan rawan bencana gunung api PVMBG.',
              indga: asNumber(vol.indga),
            }
          : null,
      groundMovement:
        gm && (asString(gm.unsur) || asString(gm.keterangan))
          ? {
              level: asString(gm.unsur) ?? 'Teridentifikasi',
              description:
                asString(gm.keterangan) ??
                'Zona kerentanan gerakan tanah teridentifikasi oleh PVMBG.',
              region: asString(gm.wilayah) ?? '',
            }
          : null,
      earthquake:
        eq && (asString(eq.kelas) || asString(eq.namobj))
          ? {
              zoneClass: asString(eq.kelas) ?? 'Kawasan Rawan Bencana Gempabumi',
              intensityDescription:
                asString(eq.namobj) ??
                'Kawasan berpotensi terlanda goncangan gempabumi berdasarkan peta KRB PVMBG.',
            }
          : null,
      tsunami:
        tsu && (asString(tsu.kelas) || asString(tsu.namobj) || asString(tsu.keterangan))
          ? {
              zoneClass: asString(tsu.kelas) ?? 'Kawasan Rawan Bencana Tsunami',
              description:
                asString(tsu.namobj) ??
                asString(tsu.keterangan) ??
                'Kawasan pesisir berpotensi terdampak tsunami berdasarkan kajian PVMBG.',
            }
          : null,
      checkedAt: new Date().toISOString(),
      attribution: 'MAGMA Indonesia, PVMBG',
    };

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Gagal memeriksa kerawanan lokasi.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
