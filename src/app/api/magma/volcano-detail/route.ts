import { NextResponse } from 'next/server';
import { hasMagmaCredentials, magmaFetchAuth } from '@/lib/magmaClient';
import type {
  VolcanoDetailBundle,
  VolcanoVarReportItem,
  VolcanoVenEventItem,
  VolcanoVonaNoticeItem,
} from '@/types/magmaLive';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function cleanText(raw: string | null): string | null {
  if (!raw) return null;
  return raw
    .replace(/&deg;/gi, '°')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/<[^>]+>/g, ' ')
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

function formatDateRange(daysBack = 30): { startDate: string; endDate: string } {
  const now = new Date();
  const past = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
  const toYmd = (d: Date) => d.toISOString().slice(0, 10);
  return { startDate: toYmd(past), endDate: toYmd(now) };
}

function normalizeVarItem(raw: unknown, index: number): VolcanoVarReportItem | null {
  if (!isRecord(raw)) return null;
  const report = isRecord(raw.laporan_terakhir) ? raw.laporan_terakhir : raw;
  const noticeNumber = asString(report.noticenumber) ?? `var-${index}`;
  const date = asString(report.tanggal) ?? '';

  const visualObj = isRecord(report.visual) ? report.visual : null;
  const visualSummary =
    cleanText(visualObj ? asString(visualObj.deskripsi) : asString(report.visual)) ??
    'Pengamatan visual dilaporkan oleh Pos Pengamatan Gunung Api.';

  const rawPhoto = visualObj ? asString(visualObj.foto) : null;
  const photoUrl = rawPhoto && /^https?:\/\//i.test(rawPhoto) ? rawPhoto : null;

  const climaObj = isRecord(report.klimatologi) ? report.klimatologi : null;
  const climatologySummary = cleanText(climaObj ? asString(climaObj.deskripsi) : null);

  const gempaObj = isRecord(report.gempa) ? report.gempa : null;
  const seismicSummary: string[] = [];
  if (gempaObj && Array.isArray(gempaObj.deskripsi)) {
    for (const entry of gempaObj.deskripsi) {
      const cleaned = cleanText(asString(entry));
      if (cleaned) seismicSummary.push(cleaned);
    }
  }

  return {
    noticeNumber,
    date,
    author: cleanText(asString(report.dibuat_oleh)),
    visualSummary,
    climatologySummary,
    seismicSummary: seismicSummary.slice(0, 4),
    recommendation: cleanText(asString(report.rekomendasi)),
    photoUrl,
  };
}

function normalizeVenItem(raw: unknown, targetCode: string): VolcanoVenEventItem | null {
  if (!isRecord(raw)) return null;
  const code = (asString(raw.code_ga) ?? asString(raw.volcano_code) ?? '').toUpperCase();
  if (code && code !== targetCode) return null;

  const descObj = isRecord(raw.deskripsi) ? raw.deskripsi : null;
  const visualDescription =
    cleanText(descObj ? asString(descObj.visual) : asString(raw.deskripsi)) ??
    'Terjadi aktivitas erupsi terpantau oleh Pos Pengamatan Gunung Api.';
  const instrumentalDescription = cleanText(
    descObj ? asString(descObj.instrumental) : null,
  );

  const rawPhoto = asString(raw.foto);
  const photoUrl = rawPhoto && /^https?:\/\//i.test(rawPhoto) ? rawPhoto : null;

  return {
    id: asString(raw.id) ?? `ven-${targetCode}-${Date.now()}`,
    volcanoCode: code || targetCode,
    volcanoName: asString(raw.nama_gunung_api) ?? targetCode,
    localDatetime:
      asString(raw.local_datetime) ??
      [asString(raw.local_date), asString(raw.local_time)].filter(Boolean).join(' ') ??
      '',
    timeZone: asString(raw.time_zone) ?? 'WIB',
    isoDatetime: asString(raw.iso_datetime) ?? new Date().toISOString(),
    activityLevel: asString(raw.tingkat_aktivitas),
    visualDescription,
    instrumentalDescription,
    recommendation: cleanText(asString(raw.rekomendasi)),
    photoUrl,
    reporter: asString(raw.pelapor),
  };
}

function normalizeVonaItem(raw: unknown, targetCode: string): VolcanoVonaNoticeItem | null {
  if (!isRecord(raw)) return null;
  const infoObj = isRecord(raw.volcano_information) ? raw.volcano_information : null;
  const code = (
    asString(raw.code_id) ??
    (infoObj ? asString(infoObj.code) : null) ??
    ''
  ).toUpperCase();
  if (code && code !== targetCode) return null;

  const colorCode = (asString(raw.cu_code) ?? 'UNKNOWN').toUpperCase();
  const prevRaw = asString(raw.prev_code);

  return {
    uuid: asString(raw.uuid) ?? `vona-${targetCode}-${Date.now()}`,
    noticeNumber: asString(raw.noticenumber) ?? '-',
    issuedLocal: asString(raw.issued) ?? '',
    issuedUtc: asString(raw.issued_utc) ?? '',
    volcanoCode: code || targetCode,
    volcanoName: asString(raw.volcano) ?? (infoObj ? asString(infoObj.name) : null) ?? targetCode,
    colorCode,
    previousColorCode: prevRaw ? prevRaw.toUpperCase() : null,
    ashSummary: cleanText(asString(raw.vas)) ?? 'Informasi peringatan abu vulkanik penerbangan.',
    ashHeightAslMeters: asNumber(raw.vch_asl),
    ashMovement: cleanText(asString(raw.vch_other)),
    remarks: cleanText(asString(raw.remarks)),
  };
}

function findStatusSinceDate(
  statusPayload: unknown,
  volcanoName: string | null,
): { sinceDate: string | null; statusLabel: string | null } {
  if (!volcanoName || !isRecord(statusPayload) || !Array.isArray(statusPayload.latest)) {
    return { sinceDate: null, statusLabel: null };
  }
  const normalizedTarget = volcanoName.toLowerCase().replace(/^g\.\s*/i, '').trim();

  for (const group of statusPayload.latest) {
    if (!isRecord(group) || !Array.isArray(group.daftar_gunungapi)) continue;
    const statusLabel = asString(group.status);
    for (const item of group.daftar_gunungapi) {
      if (!isRecord(item)) continue;
      const itemName = (asString(item.name) ?? '').toLowerCase().trim();
      if (itemName && (itemName === normalizedTarget || normalizedTarget.includes(itemName))) {
        return {
          sinceDate: asString(item.date),
          statusLabel,
        };
      }
    }
  }
  return { sinceDate: null, statusLabel: null };
}

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const rawCode = (searchParams.get('code') ?? '').trim().toUpperCase();

  if (!/^[A-Z0-9]{2,6}$/.test(rawCode)) {
    return NextResponse.json({ error: 'Kode gunung api tidak valid.' }, { status: 400 });
  }

  const emptyBundle: VolcanoDetailBundle = {
    volcanoCode: rawCode,
    volcanoName: null,
    statusSinceDate: null,
    statusLabel: null,
    latestVen: null,
    latestVona: null,
    recentVars: [],
    fetchedAt: new Date().toISOString(),
    attribution: 'MAGMA Indonesia, PVMBG',
  };

  if (!hasMagmaCredentials()) {
    return NextResponse.json(emptyBundle, { status: 200 });
  }

  const { startDate, endDate } = formatDateRange(45);

  const [varSettled, venSettled, vonaSettled, statusDateSettled] = await Promise.allSettled([
    magmaFetchAuth<unknown>(`/api/v2/volcano/var/${encodeURIComponent(rawCode)}`, {
      revalidateSeconds: 60,
    }),
    magmaFetchAuth<unknown>('/api/v2/volcano/ven/filter', {
      query: { code: rawCode, start_date: startDate, end_date: endDate },
      revalidateSeconds: 60,
    }),
    magmaFetchAuth<unknown>('/api/v2/volcano/vona/filter', {
      query: { code: rawCode, start_date: startDate, end_date: endDate },
      revalidateSeconds: 60,
    }),
    magmaFetchAuth<unknown>('/api/v2/volcano/list/status-date', {
      revalidateSeconds: 300,
    }),
  ]);

  const rawVars = varSettled.status === 'fulfilled' ? extractArray(varSettled.value) : [];
  const firstVarRecord = rawVars[0];
  let volcanoName: string | null = null;
  if (isRecord(firstVarRecord) && isRecord(firstVarRecord.gunung_api)) {
    volcanoName = asString(firstVarRecord.gunung_api.nama);
  }

  const recentVars = rawVars
    .map((item, idx) => normalizeVarItem(item, idx))
    .filter((item): item is VolcanoVarReportItem => item !== null)
    .slice(0, 5);

  let venItems =
    venSettled.status === 'fulfilled'
      ? extractArray(venSettled.value)
          .map((item) => normalizeVenItem(item, rawCode))
          .filter((item): item is VolcanoVenEventItem => item !== null)
      : [];

  // Fallback ke daftar VEN page 1 jika rentang filter 45 hari kosong
  if (venItems.length === 0) {
    try {
      const venFallback = await magmaFetchAuth<unknown>('/api/v2/volcano/ven', {
        query: { page: 1 },
        revalidateSeconds: 60,
      });
      venItems = extractArray(venFallback)
        .map((item) => normalizeVenItem(item, rawCode))
        .filter((item): item is VolcanoVenEventItem => item !== null);
    } catch {
      // Abaikan jika fallback gagal
    }
  }

  let vonaItems =
    vonaSettled.status === 'fulfilled'
      ? extractArray(vonaSettled.value)
          .map((item) => normalizeVonaItem(item, rawCode))
          .filter((item): item is VolcanoVonaNoticeItem => item !== null)
      : [];

  if (vonaItems.length === 0) {
    try {
      const vonaFallback = await magmaFetchAuth<unknown>('/api/v2/volcano/vona', {
        revalidateSeconds: 60,
      });
      vonaItems = extractArray(vonaFallback)
        .map((item) => normalizeVonaItem(item, rawCode))
        .filter((item): item is VolcanoVonaNoticeItem => item !== null);
    } catch {
      // Abaikan jika fallback gagal
    }
  }

  if (!volcanoName) {
    volcanoName = venItems[0]?.volcanoName ?? vonaItems[0]?.volcanoName ?? null;
  }

  const { sinceDate, statusLabel } =
    statusDateSettled.status === 'fulfilled'
      ? findStatusSinceDate(statusDateSettled.value, volcanoName)
      : { sinceDate: null, statusLabel: null };

  const payload: VolcanoDetailBundle = {
    volcanoCode: rawCode,
    volcanoName,
    statusSinceDate: sinceDate,
    statusLabel,
    latestVen: venItems[0] ?? null,
    latestVona: vonaItems[0] ?? null,
    recentVars,
    fetchedAt: new Date().toISOString(),
    attribution: 'MAGMA Indonesia, PVMBG',
  };

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
    },
  });
}
