import { NextResponse } from 'next/server';
import { getMagmaBearerToken, hasMagmaCredentials } from '@/lib/magmaClient';

const DEFAULT_BASE_URL = 'https://vsi.esdm.go.id/data';
const ALLOWED_WMS_LAYER = 'stakeholder_pvmbg:Jabar_Zonasi';
const ALLOWED_WMS_PARAMS = new Set([
  'service',
  'request',
  'layers',
  'styles',
  'format',
  'transparent',
  'version',
  'tiled',
  'width',
  'height',
  'srs',
  'crs',
  'bbox',
]);

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const baseUrl = (process.env.MAGMA_API_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const upstreamUrl = new URL(`${baseUrl}/api/public/geohazard/map-layer/wms`);

  for (const [key, value] of searchParams.entries()) {
    const normalizedKey = key.toLowerCase();
    if (ALLOWED_WMS_PARAMS.has(normalizedKey) && value.length <= 256) {
      upstreamUrl.searchParams.set(normalizedKey, value);
    }
  }

  if (!upstreamUrl.searchParams.has('version')) {
    upstreamUrl.searchParams.set('version', '1.1.1');
  }
  if (!upstreamUrl.searchParams.has('tiled')) {
    upstreamUrl.searchParams.set('tiled', 'true');
  }

  const layers = upstreamUrl.searchParams.get('layers') ?? '';
  if (layers !== ALLOWED_WMS_LAYER) {
    return NextResponse.json(
      { error: 'Layer WMS tidak tersedia pada katalog resmi.' },
      { status: 400 },
    );
  }

  const headers: Record<string, string> = {
    'User-Agent': 'SIGAP-MAGMA-Hackathon/1.0',
    Accept: 'image/png,image/*;q=0.9,*/*;q=0.8',
  };

  if (hasMagmaCredentials()) {
    try {
      const token = await getMagmaBearerToken();
      headers.Authorization = `Bearer ${token}`;
    } catch {
      // Tetap lanjutkan tanpa header jika token tidak tersedia
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const upstreamRes = await fetch(upstreamUrl.toString(), {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (!upstreamRes.ok) {
      return new Response(null, { status: upstreamRes.status });
    }

    const contentType = upstreamRes.headers.get('content-type') || 'image/png';
    const body = await upstreamRes.arrayBuffer();

    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return new Response(null, { status: 504 });
  } finally {
    clearTimeout(timer);
  }
}
