import { NextResponse } from 'next/server';
import { getCachedHazardsPayload } from '@/lib/hazardsServer';

export async function GET(): Promise<NextResponse> {
  const body = await getCachedHazardsPayload();
  return NextResponse.json(body, {
    status: 200,
    headers: { 'Cache-Control': 's-maxage=60, stale-while-revalidate=120' },
  });
}
