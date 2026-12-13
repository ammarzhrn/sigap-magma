import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import { findCachedHazardById } from '@/lib/hazardsServer';
import { CATEGORY_META } from '@/components/ui/uiShared';

type SeverityKey = 'AWAS' | 'SIAGA' | 'WASPADA' | 'AMAN';
type HazardCategoryKey = 'GUNUNG_API' | 'GEMPA' | 'GERAKAN_TANAH' | 'TSUNAMI';

const SEVERITY_PALETTE: Record<
  SeverityKey,
  { label: string; bg: string; border: string; text: string; ring: string; fill: string }
> = {
  AWAS: {
    label: 'LEVEL IV • AWAS',
    bg: '#450a0a',
    border: '#ef4444',
    text: '#fca5a5',
    ring: '#dc2626',
    fill: 'rgba(220, 38, 38, 0.28)',
  },
  SIAGA: {
    label: 'LEVEL III • SIAGA',
    bg: '#431407',
    border: '#f97316',
    text: '#fdba74',
    ring: '#ea580c',
    fill: 'rgba(234, 88, 12, 0.26)',
  },
  WASPADA: {
    label: 'LEVEL II • WASPADA',
    bg: '#422006',
    border: '#eab308',
    text: '#fde047',
    ring: '#d97706',
    fill: 'rgba(217, 119, 6, 0.25)',
  },
  AMAN: {
    label: 'STATUS • AMAN',
    bg: '#052e16',
    border: '#22c55e',
    text: '#86efac',
    ring: '#16a34a',
    fill: 'rgba(22, 163, 74, 0.22)',
  },
};

function parseSeverity(raw: string | null | undefined): SeverityKey {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'AWAS' || upper === 'SIAGA' || upper === 'WASPADA' || upper === 'AMAN') {
    return upper;
  }
  return 'WASPADA';
}

function parseCategoryCode(raw: string | null | undefined, labelFallback: string): HazardCategoryKey {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'GUNUNG_API' || upper === 'GEMPA' || upper === 'GERAKAN_TANAH' || upper === 'TSUNAMI') {
    return upper;
  }
  const lower = labelFallback.toLowerCase();
  if (lower.includes('gunung')) return 'GUNUNG_API';
  if (lower.includes('tsunami')) return 'TSUNAMI';
  if (lower.includes('tanah') || lower.includes('longsor')) return 'GERAKAN_TANAH';
  return 'GEMPA';
}

function clampText(value: string | null | undefined, fallback: string, maxLen: number): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

function parseCoord(raw: string | null | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseFloat(raw ?? '');
  if (!Number.isFinite(n) || n < min || n > max) return fallback;
  return n;
}

function compassToBearingDeg(label: string): number {
  const lower = label.toLowerCase();
  if (lower.includes('barat barat laut')) return 292.5;
  if (lower.includes('barat daya')) return 225;
  if (lower.includes('barat laut')) return 315;
  if (lower.includes('timur laut')) return 45;
  if (lower.includes('tenggara')) return 135;
  if (lower.includes('utara')) return 0;
  if (lower.includes('timur')) return 90;
  if (lower.includes('selatan')) return 180;
  if (lower.includes('barat')) return 270;
  return 45;
}

function latLngToTileFraction(lat: number, lng: number, zoom: number): { tx: number; ty: number } {
  const n = 2 ** zoom;
  const latRad = (lat * Math.PI) / 180;
  const tx = ((lng + 180) / 360) * n;
  const ty = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { tx, ty };
}

function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

function buildAshSectorPolygonPoints(
  cx: number,
  cy: number,
  radiusPx: number,
  bearingDeg: number,
  spreadDeg: number,
): string {
  const steps = 22;
  const startDeg = bearingDeg - spreadDeg / 2;
  const pts: string[] = [`${cx},${cy}`];
  for (let i = 0; i <= steps; i += 1) {
    const deg = startDeg + (spreadDeg * i) / steps;
    const rad = ((deg - 90) * Math.PI) / 180;
    const px = Math.round(cx + radiusPx * Math.cos(rad));
    const py = Math.round(cy + radiusPx * Math.sin(rad));
    pts.push(`${px},${py}`);
  }
  return pts.join(' ');
}

interface MapTileData {
  key: string;
  left: number;
  top: number;
  dataUri: string;
}

async function fetchSingleTileWithFallback(
  zoom: number,
  tileX: number,
  tileY: number,
): Promise<{ dataUri: string } | null> {
  const candidates = [
    `https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zoom}/${tileY}/${tileX}`,
    `https://tile.openstreetmap.org/${zoom}/${tileX}/${tileY}.png`,
  ];

  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'SIGAP-MAGMA/1.0 (+https://sigapmagma.vercel.app)',
          Referer: 'https://sigapmagma.vercel.app/',
          Accept: 'image/png,image/jpeg,image/*;q=0.8',
        },
        next: { revalidate: 86400 },
      });
      if (!res.ok || res.headers.get('x-blocked')) {
        continue;
      }
      const buffer = await res.arrayBuffer();
      if (buffer.byteLength < 1800) {
        continue;
      }
      const contentType = res.headers.get('content-type') || 'image/png';
      const base64 = Buffer.from(buffer).toString('base64');
      return { dataUri: `data:${contentType};base64,${base64}` };
    } catch {
      // Lanjut ke kandidat tile berikutnya
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function fetchBasemapTiles(
  centerLat: number,
  centerLng: number,
  zoom: number,
  viewportW: number,
  viewportH: number,
): Promise<MapTileData[]> {
  const { tx, ty } = latLngToTileFraction(centerLat, centerLng, zoom);
  const worldCenterX = tx * 256;
  const worldCenterY = ty * 256;
  const leftWorld = worldCenterX - viewportW / 2;
  const topWorld = worldCenterY - viewportH / 2;

  const minTileX = Math.floor(leftWorld / 256);
  const maxTileX = Math.floor((leftWorld + viewportW) / 256);
  const minTileY = Math.floor(topWorld / 256);
  const maxTileY = Math.floor((topWorld + viewportH) / 256);
  const maxIndex = 2 ** zoom;

  const requests: Promise<MapTileData | null>[] = [];

  for (let tileY = minTileY; tileY <= maxTileY; tileY += 1) {
    if (tileY < 0 || tileY >= maxIndex) continue;
    for (let tileX = minTileX; tileX <= maxTileX; tileX += 1) {
      const wrappedX = ((tileX % maxIndex) + maxIndex) % maxIndex;
      const left = Math.round(tileX * 256 - leftWorld);
      const top = Math.round(tileY * 256 - topWorld);

      requests.push(
        (async () => {
          const tile = await fetchSingleTileWithFallback(zoom, wrappedX, tileY);
          if (!tile) return null;
          return {
            key: `${zoom}-${tileX}-${tileY}`,
            left,
            top,
            dataUri: tile.dataUri,
          };
        })(),
      );
    }
  }

  const settled = await Promise.all(requests);
  return settled.filter((item): item is MapTileData => item !== null);
}

export async function GET(request: NextRequest): Promise<ImageResponse> {
  const { searchParams } = request.nextUrl;
  const hazardId = searchParams.get('hazard');
  const locationLabel = clampText(searchParams.get('loc'), '', 28);
  const matchedHazard = await findCachedHazardById(hazardId);

  const title = clampText(
    matchedHazard?.title ?? searchParams.get('title'),
    'Pemantauan Batas Zona Bahaya',
    64,
  );
  const category = clampText(
    matchedHazard ? CATEGORY_META[matchedHazard.category].label : searchParams.get('cat'),
    'Kebencanaan Geologi',
    30,
  );
  const catCode = matchedHazard?.category ?? parseCategoryCode(searchParams.get('catCode'), category);
  const severity = parseSeverity(matchedHazard?.severity ?? searchParams.get('sev'));
  const userStatus = parseSeverity(
    searchParams.get('s') ?? searchParams.get('status') ?? matchedHazard?.severity ?? searchParams.get('sev'),
  );

  const radiusKmRaw = matchedHazard?.radiusKm ?? Number.parseFloat(searchParams.get('rad') ?? '4');
  const radiusKm = Number.isFinite(radiusKmRaw) && radiusKmRaw > 0 ? radiusKmRaw : 4;
  const radiusLabel = radiusKm.toLocaleString('id-ID', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

  const distanceKm = clampText(searchParams.get('d') ?? searchParams.get('dist'), '', 12);
  const rawDirection = clampText(searchParams.get('dir'), '', 26);
  const escapeKm = clampText(searchParams.get('esc'), '', 12);
  const walkMin = clampText(searchParams.get('walk'), '', 8);

  const isInsideDanger = Boolean(
    rawDirection && rawDirection !== 'Luar Radius' && userStatus !== 'AMAN',
  );

  const hazardLat = matchedHazard
    ? matchedHazard.coordinates[1]
    : parseCoord(searchParams.get('hlat'), -6.9175, -90, 90);
  const hazardLng = matchedHazard
    ? matchedHazard.coordinates[0]
    : parseCoord(searchParams.get('hlng'), 107.6191, -180, 180);

  const pointLatRaw = Number.parseFloat(searchParams.get('plat') ?? 'NaN');
  const pointLngRaw = Number.parseFloat(searchParams.get('plng') ?? 'NaN');
  const hasWatchedPoint =
    Number.isFinite(pointLatRaw) &&
    Number.isFinite(pointLngRaw) &&
    pointLatRaw >= -90 &&
    pointLatRaw <= 90 &&
    pointLngRaw >= -180 &&
    pointLngRaw <= 180;

  const bearingDegRaw = Number.parseFloat(searchParams.get('bearing') ?? 'NaN');
  const escapeBearingDeg = Number.isFinite(bearingDegRaw)
    ? bearingDegRaw
    : rawDirection
      ? compassToBearingDeg(rawDirection)
      : 45;
  const escapeBearingRad = ((escapeBearingDeg - 90) * Math.PI) / 180;

  const ashPlume = matchedHazard?.category === 'GUNUNG_API' ? matchedHazard.ashPlume : undefined;
  const ashDirLabel = ashPlume?.directionLabelId ?? clampText(searchParams.get('ashDir'), '', 36);
  const ashBearingDeg = ashPlume?.bearingDeg ?? Number.parseFloat(searchParams.get('ashBearing') ?? 'NaN');
  const ashSpreadDeg = ashPlume?.spreadDeg ?? 44;
  const ashHeightAsl = ashPlume?.ashHeightAsl;
  const hasAshVector = Boolean(ashDirLabel) && Number.isFinite(ashBearingDeg);

  const cardW = 1080;
  const mapW = 1080;
  const mapH = 550;

  const effectiveSpanKm = radiusKm + 3;
  const totalDiameterMeters = effectiveSpanKm * 2.15 * 1000;
  const rawZoom = Math.log2(
    (156543.03392 * Math.cos((hazardLat * Math.PI) / 180) * 460) / totalDiameterMeters,
  );
  const zoom = Math.max(7, Math.min(14, Math.round(Number.isFinite(rawZoom) ? rawZoom : 11)));
  const mpp = metersPerPixel(hazardLat, zoom);

  const viewCenterTile = latLngToTileFraction(hazardLat, hazardLng, zoom);
  const hx = Math.round(mapW / 2);
  const hy = Math.round(mapH / 2);

  const dangerR = Math.max(54, Math.min(195, Math.round((radiusKm * 1000) / mpp)));
  const safeOuterR = Math.max(
    dangerR + 28,
    Math.min(248, Math.round(((radiusKm + 3) * 1000) / mpp)),
  );

  const ashReachR = Math.max(dangerR + 68, Math.min(250, Math.round(dangerR * 1.65)));
  const ashSectorPoints = hasAshVector
    ? buildAshSectorPolygonPoints(hx, hy, ashReachR, ashBearingDeg, ashSpreadDeg)
    : '';
  const ashAxisRad = Number.isFinite(ashBearingDeg) ? ((ashBearingDeg - 90) * Math.PI) / 180 : 0;
  const ashTipX = Math.round(hx + ashReachR * Math.cos(ashAxisRad));
  const ashTipY = Math.round(hy + ashReachR * Math.sin(ashAxisRad));

  // Koordinat piksel titik pantau (jika berada dalam bingkai peta)
  let px = hx;
  let py = hy;
  let isWatchedPointInFrame = false;
  if (hasWatchedPoint) {
    const pTile = latLngToTileFraction(pointLatRaw, pointLngRaw, zoom);
    const candX = Math.round(hx + (pTile.tx - viewCenterTile.tx) * 256);
    const candY = Math.round(hy + (pTile.ty - viewCenterTile.ty) * 256);
    if (candX >= 40 && candX <= mapW - 40 && candY >= 50 && candY <= mapH - 50) {
      px = candX;
      py = candY;
      isWatchedPointInFrame = true;
    }
  }

  // Titik keluar terdekat tepat di atas garis batas lingkaran bahaya (selaras dengan peta utama)
  const exitX = Math.round(hx + dangerR * Math.cos(escapeBearingRad));
  const exitY = Math.round(hy + dangerR * Math.sin(escapeBearingRad));

  const tiles = await fetchBasemapTiles(hazardLat, hazardLng, zoom, mapW, mapH);
  const sevTheme = SEVERITY_PALETTE[severity];
  const statusTheme = SEVERITY_PALETTE[userStatus];
  const sourceLabel = matchedHazard?.source === 'MAGMA_API' ? 'PVMBG' : (matchedHazard?.source ?? 'PVMBG');

  return new ImageResponse(
    (
      <div
        style={{
          width: `${cardW}px`,
          height: '1080px',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#0f172a',
          color: '#f8fafc',
          fontFamily: 'sans-serif',
        }}
      >
        {/* Bagian Atas (1080x550): Peta + Batas Zona Bahaya 360° + Sektor Arah Abu VONA */}
        <div
          style={{
            width: `${mapW}px`,
            height: `${mapH}px`,
            display: 'flex',
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#cbd5e1',
            borderBottom: '3px solid #1e293b',
          }}
        >
          {tiles.map((tile) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={tile.key}
              src={tile.dataUri}
              alt=""
              width={256}
              height={256}
              style={{
                position: 'absolute',
                left: `${tile.left}px`,
                top: `${tile.top}px`,
                width: '256px',
                height: '256px',
              }}
            />
          ))}

          <svg
            width={mapW}
            height={mapH}
            viewBox={`0 0 ${mapW} ${mapH}`}
            style={{ position: 'absolute', left: 0, top: 0 }}
          >
            {/* Cincin Batas Luar Zona Bahaya (+3 km) */}
            <circle
              cx={hx}
              cy={hy}
              r={safeOuterR}
              fill="rgba(22, 163, 74, 0.16)"
              stroke="#16a34a"
              strokeWidth="4"
              strokeDasharray="11 7"
            />

            {/* Sektor Ilustrasi Arah Sebaran Abu VONA PVMBG */}
            {hasAshVector ? (
              <>
                <polygon
                  points={ashSectorPoints}
                  fill="rgba(234, 88, 12, 0.30)"
                  stroke="#9a3412"
                  strokeWidth="3.5"
                  strokeDasharray="9 6"
                />
                <line
                  x1={hx}
                  y1={hy}
                  x2={ashTipX}
                  y2={ashTipY}
                  stroke="#7c2d12"
                  strokeWidth="4.5"
                  strokeDasharray="9 6"
                />
                <circle
                  cx={ashTipX}
                  cy={ashTipY}
                  r="9"
                  fill="#9a3412"
                  stroke="#ffffff"
                  strokeWidth="3"
                />
              </>
            ) : null}

            {/* Gelombang Seismik untuk Gempa Bumi */}
            {catCode === 'GEMPA' ? (
              <circle
                cx={hx}
                cy={hy}
                r={Math.round(dangerR * 0.6)}
                fill="none"
                stroke={sevTheme.ring}
                strokeWidth="3"
                strokeDasharray="7 7"
              />
            ) : null}

            {/* Lingkaran Radius Bahaya Utama */}
            <circle
              cx={hx}
              cy={hy}
              r={dangerR}
              fill={sevTheme.fill}
              stroke={sevTheme.ring}
              strokeWidth="4.5"
            />

            {/* Vektor Menjauh dari Titik Pantau ke Batas Keluar Terdekat */}
            {isInsideDanger ? (
              <>
                <line
                  x1={px}
                  y1={py}
                  x2={exitX}
                  y2={exitY}
                  stroke="#15803d"
                  strokeWidth="5"
                  strokeDasharray="10 6"
                />
                <circle
                  cx={exitX}
                  cy={exitY}
                  r="16"
                  fill="#15803d"
                  stroke="#ffffff"
                  strokeWidth="4"
                />
                <circle cx={exitX} cy={exitY} r="5" fill="#ffffff" />
              </>
            ) : null}

            {/* Pin Titik Pantau (jika berada di dalam bingkai peta) */}
            {isWatchedPointInFrame ? (
              <>
                <circle
                  cx={px}
                  cy={py}
                  r="20"
                  fill="rgba(234, 88, 12, 0.28)"
                  stroke="#ffffff"
                  strokeWidth="2.5"
                />
                <circle
                  cx={px}
                  cy={py}
                  r="13"
                  fill="#ea580c"
                  stroke="#ffffff"
                  strokeWidth="3.5"
                />
                <circle cx={px} cy={py} r="4.5" fill="#ffffff" />
              </>
            ) : null}

            {/* Pin Pusat Bencana */}
            <circle cx={hx} cy={hy} r="30" fill={sevTheme.fill} stroke="#ffffff" strokeWidth="2.5" />
            <circle cx={hx} cy={hy} r="20" fill={sevTheme.ring} stroke="#ffffff" strokeWidth="4.5" />
            <circle cx={hx} cy={hy} r="7" fill="#ffffff" />
          </svg>

          {/* Legenda Peta Pojok Kiri Atas */}
          <div
            style={{
              position: 'absolute',
              top: '22px',
              left: '22px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              backgroundColor: 'rgba(15, 23, 42, 0.92)',
              border: '1.5px solid rgba(148, 163, 184, 0.4)',
              borderRadius: '16px',
              padding: '14px 18px',
              fontSize: '18px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div
                style={{
                  width: '14px',
                  height: '14px',
                  borderRadius: '999px',
                  backgroundColor: sevTheme.ring,
                }}
              />
              <span style={{ color: '#f8fafc', fontWeight: 700 }}>
                Zona Bahaya ({radiusLabel} km)
              </span>
            </div>
            {hasAshVector ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '14px',
                    height: '14px',
                    borderRadius: '4px',
                    backgroundColor: '#ea580c',
                    border: '1.5px solid #fed7aa',
                  }}
                />
                <span style={{ color: '#fed7aa', fontWeight: 700 }}>
                  Arah Abu: {ashDirLabel}
                </span>
              </div>
            ) : null}
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div
                style={{
                  width: '14px',
                  height: '14px',
                  borderRadius: '999px',
                  backgroundColor: '#22c55e',
                }}
              />
              <span style={{ color: '#bbf7d0', fontWeight: 700 }}>
                Batas Luar Bahaya (+3 km)
              </span>
            </div>
          </div>

          {/* Badge Arah Abu VONA Pojok Kanan Atas Peta */}
          {hasAshVector ? (
            <div
              style={{
                position: 'absolute',
                top: '22px',
                right: '22px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                gap: '4px',
                backgroundColor: 'rgba(124, 45, 18, 0.95)',
                border: '1.5px solid rgba(253, 186, 116, 0.65)',
                borderRadius: '16px',
                padding: '12px 18px',
              }}
            >
              <span style={{ fontSize: '18px', fontWeight: 800, color: '#ffedd5' }}>
                ARAH ABU → {ashDirLabel.toUpperCase()}
              </span>
              {ashHeightAsl ? (
                <span style={{ fontSize: '16px', fontWeight: 600, color: '#fed7aa' }}>
                  Kolom Abu: {ashHeightAsl.toLocaleString('id-ID')} mdpl
                </span>
              ) : null}
            </div>
          ) : null}

          {/* Koordinat Pusat Bencana Pojok Kiri Bawah */}
          <div
            style={{
              position: 'absolute',
              bottom: '20px',
              left: '22px',
              display: 'flex',
              backgroundColor: 'rgba(15, 23, 42, 0.90)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              borderRadius: '12px',
              padding: '9px 16px',
              fontSize: '17px',
              fontWeight: 600,
              color: '#e2e8f0',
            }}
          >
            <span>
              PUSAT: {hazardLat.toFixed(4)}, {hazardLng.toFixed(4)} • {sourceLabel}
            </span>
          </div>
        </div>

        {/* Bagian Bawah (1080x530): Panel Ringkasan Besar & Mudah Dibaca di HP */}
        <div
          style={{
            width: `${cardW}px`,
            height: '530px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '32px 40px',
            backgroundColor: '#0f172a',
          }}
        >
          {/* Baris Identitas & Tingkat Bahaya */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <span
                  style={{
                    fontSize: '20px',
                    fontWeight: 900,
                    letterSpacing: '0.08em',
                    color: '#38bdf8',
                  }}
                >
                  SIGAP MAGMA
                </span>
                <span style={{ fontSize: '18px', color: '#64748b' }}>•</span>
                <span style={{ fontSize: '20px', fontWeight: 700, color: '#cbd5e1' }}>
                  {category}
                </span>
                {locationLabel ? (
                  <span
                    style={{
                      fontSize: '18px',
                      fontWeight: 700,
                      padding: '4px 12px',
                      borderRadius: '999px',
                      backgroundColor: '#1e293b',
                      border: '1px solid #475569',
                      color: '#f8fafc',
                    }}
                  >
                    Titik: {locationLabel}
                  </span>
                ) : null}
              </div>

              <span
                style={{
                  fontSize: '19px',
                  fontWeight: 800,
                  padding: '8px 18px',
                  borderRadius: '999px',
                  backgroundColor: sevTheme.bg,
                  border: `2px solid ${sevTheme.border}`,
                  color: sevTheme.text,
                }}
              >
                {sevTheme.label}
              </span>
            </div>

            <span
              style={{
                fontSize: '36px',
                fontWeight: 800,
                lineHeight: 1.2,
                color: '#f8fafc',
              }}
            >
              {title}
            </span>
          </div>

          {/* Grid 2x2 Informasi Utama dengan Font Besar */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', flexDirection: 'row', gap: '16px' }}>
              {/* Kartu 1: Status Lokasi */}
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  padding: '18px 22px',
                  borderRadius: '18px',
                  backgroundColor: statusTheme.bg,
                  border: `2px solid ${statusTheme.border}`,
                }}
              >
                <span style={{ fontSize: '17px', fontWeight: 600, color: '#cbd5e1' }}>
                  {locationLabel ? `Status (${locationLabel})` : 'Status Lokasi Anda'}
                </span>
                <span style={{ fontSize: '30px', fontWeight: 900, color: statusTheme.text }}>
                  {userStatus}
                </span>
              </div>

              {/* Kartu 2: Jarak & Radius Bahaya */}
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  padding: '18px 22px',
                  borderRadius: '18px',
                  backgroundColor: '#1e293b',
                  border: '1.5px solid #334155',
                }}
              >
                <span style={{ fontSize: '17px', fontWeight: 600, color: '#94a3b8' }}>
                  Jarak ke Pusat Bencana
                </span>
                <span style={{ fontSize: '30px', fontWeight: 800, color: '#f8fafc' }}>
                  {distanceKm ? `${distanceKm} km` : `Radius ${radiusLabel} km`}
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'row', gap: '16px' }}>
              {/* Kartu 3: Sebaran Abu VONA / Radius Bahaya */}
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  padding: '18px 22px',
                  borderRadius: '18px',
                  backgroundColor: hasAshVector ? 'rgba(124, 45, 18, 0.38)' : '#1e293b',
                  border: hasAshVector ? '1.5px solid rgba(251, 146, 60, 0.55)' : '1.5px solid #334155',
                }}
              >
                <span
                  style={{
                    fontSize: '17px',
                    fontWeight: 600,
                    color: hasAshVector ? '#fdba74' : '#94a3b8',
                  }}
                >
                  {hasAshVector ? 'Arah Sebaran Abu (VONA)' : 'Radius Rekomendasi Bahaya'}
                </span>
                <span
                  style={{
                    fontSize: '26px',
                    fontWeight: 800,
                    color: hasAshVector ? '#ffedd5' : '#f8fafc',
                  }}
                >
                  {hasAshVector
                    ? `${ashDirLabel}${ashHeightAsl ? ` (${ashHeightAsl.toLocaleString('id-ID')} mdpl)` : ''}`
                    : `${radiusLabel} km dari pusat`}
                </span>
              </div>

              {/* Kartu 4: Arah Keluar Terdekat / Status Perimeter */}
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  padding: '18px 22px',
                  borderRadius: '18px',
                  backgroundColor: '#1e293b',
                  border: '1.5px solid #334155',
                }}
              >
                <span style={{ fontSize: '17px', fontWeight: 600, color: '#94a3b8' }}>
                  {isInsideDanger ? 'Arah Keluar Terdekat' : 'Status Perimeter Bahaya'}
                </span>
                <span style={{ fontSize: '26px', fontWeight: 800, color: '#4ade80' }}>
                  {isInsideDanger
                    ? escapeKm
                      ? `${rawDirection} • ±${escapeKm} km${walkMin ? ` (~${walkMin} mnt)` : ''}`
                      : rawDirection
                    : 'Di Luar Batas Bahaya'}
                </span>
              </div>
            </div>
          </div>

          {/* Footer Sumber Data */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderTop: '1.5px solid #1e293b',
              paddingTop: '14px',
              fontSize: '17px',
              color: '#94a3b8',
            }}
          >
            <span>Data Resmi: PVMBG • BMKG • USGS</span>
            <span style={{ color: '#38bdf8', fontWeight: 700 }}>
              Ketuk untuk buka peta interaktif →
            </span>
          </div>
        </div>
      </div>
    ),
    {
      width: 1080,
      height: 1080,
      headers: {
        'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400',
      },
    },
  );
}
