import { NextResponse } from 'next/server';

const DEFAULT_BASE_URL = 'https://vsi.esdm.go.id/data';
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

  // Allowlist parameter WMS agar tidak ada injeksi parameter asing (Pasal 7.3)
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
  if (!/^[a-zA-Z0-9_.:,-]{1,120}$/.test(layers)) {
    return NextResponse.json({ error: 'Parameter layers WMS tidak valid.' }, { status: 400 });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const upstreamRes = await fetch(upstreamUrl.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'SIGAP-MAGMA-Hackathon/1.0',
      },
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
