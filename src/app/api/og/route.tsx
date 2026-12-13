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

/** Hitung titik poligon sektor kipas arah angin abu VONA pada koordinat piksel peta. */
function buildAshSectorPolygonPoints(
  cx: number,
  cy: number,
  radiusPx: number,
  bearingDeg: number,
  spreadDeg: number,
): string {
  const steps = 20;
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
      // Carto Voyager: ringan (~12-18 KB/tile) sehingga PNG OG akhir tetap < 220 KB (lolos batas WhatsApp)
      const url = `https://basemaps.cartocdn.com/rastertiles/voyager/${zoom}/${wrappedX}/${tileY}.png`;

      requests.push(
        (async () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 950);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { 'User-Agent': 'SIGAP-MAGMA-OG/1.0' },
              next: { revalidate: 86400 },
            });
            if (!res.ok) return null;
            const buffer = await res.arrayBuffer();
            const contentType = res.headers.get('content-type') || 'image/png';
            const base64 = Buffer.from(buffer).toString('base64');
            return {
              key: `${zoom}-${tileX}-${tileY}`,
              left,
              top,
              dataUri: `data:${contentType};base64,${base64}`,
            };
          } catch {
            return null;
          } finally {
            clearTimeout(timer);
          }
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
  const matchedHazard = await findCachedHazardById(hazardId);

  const title = clampText(
    matchedHazard?.title ?? searchParams.get('title'),
    'Pemantauan Zona Aman Kebencanaan',
    52,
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
  const direction = clampText(searchParams.get('dir'), 'Luar Radius', 18);
  const escapeKm = clampText(searchParams.get('esc'), '', 12);
  const walkMin = clampText(searchParams.get('walk'), '', 8);

  const hazardLat = matchedHazard
    ? matchedHazard.coordinates[1]
    : parseCoord(searchParams.get('hlat'), -6.9175, -90, 90);
  const hazardLng = matchedHazard
    ? matchedHazard.coordinates[0]
    : parseCoord(searchParams.get('hlng'), 107.6191, -180, 180);

  const safeLat = parseCoord(searchParams.get('lat'), hazardLat, -90, 90);
  const safeLng = parseCoord(searchParams.get('lng'), hazardLng, -180, 180);

  const bearingDeg = Number.parseFloat(searchParams.get('bearing') ?? '45');
  const validBearing = Number.isFinite(bearingDeg) ? bearingDeg : 45;
  const bearingRad = ((validBearing - 90) * Math.PI) / 180;

  // Data sebaran abu VONA resmi PVMBG (jika bencana adalah Gunung Api dengan VONA aktif)
  const ashPlume = matchedHazard?.category === 'GUNUNG_API' ? matchedHazard.ashPlume : undefined;
  const ashDirLabel = ashPlume?.directionLabelId ?? clampText(searchParams.get('ashDir'), '', 36);
  const ashBearingDeg = ashPlume?.bearingDeg ?? Number.parseFloat(searchParams.get('ashBearing') ?? 'NaN');
  const ashSpreadDeg = ashPlume?.spreadDeg ?? 44;
  const ashHeightAsl = ashPlume?.ashHeightAsl;
  const hasAshVector = Boolean(ashDirLabel) && Number.isFinite(ashBearingDeg);

  // Standar ukuran 1200x630 (1.91:1) agar WhatsApp mobile menampilkan large full-width banner card
  const mapW = 760;
  const mapH = 630;

  const effectiveSpanKm = radiusKm + 3;
  const totalDiameterMeters = effectiveSpanKm * 2.4 * 1000;
  const rawZoom = Math.log2(
    (156543.03392 * Math.cos((hazardLat * Math.PI) / 180) * 460) / totalDiameterMeters,
  );
  const zoom = Math.max(7, Math.min(14, Math.floor(Number.isFinite(rawZoom) ? rawZoom : 11)));
  const mpp = metersPerPixel(hazardLat, zoom);

  const viewCenterTile = latLngToTileFraction(hazardLat, hazardLng, zoom);
  const hx = Math.round(mapW / 2);
  const hy = Math.round(mapH / 2);

  const dangerR = Math.max(42, Math.min(195, Math.round((radiusKm * 1000) / mpp)));
  const safeOuterR = Math.max(
    dangerR + 34,
    Math.min(285, Math.round(((radiusKm + 3) * 1000) / mpp)),
  );

  // Panjang sektor ilustrasi arah angin abu (proporsional dengan lingkaran peta agar jelas terbaca)
  const ashReachR = Math.max(dangerR + 68, Math.min(275, Math.round(dangerR * 1.65)));
  const ashSectorPoints = hasAshVector
    ? buildAshSectorPolygonPoints(hx, hy, ashReachR, ashBearingDeg, ashSpreadDeg)
    : '';
  const ashAxisRad = Number.isFinite(ashBearingDeg) ? ((ashBearingDeg - 90) * Math.PI) / 180 : 0;
  const ashTipX = Math.round(hx + ashReachR * Math.cos(ashAxisRad));
  const ashTipY = Math.round(hy + ashReachR * Math.sin(ashAxisRad));

  const hasDistinctSafePin =
    Math.abs(safeLat - hazardLat) > 0.0005 || Math.abs(safeLng - hazardLng) > 0.0005;

  let targetX = Math.round(hx + (dangerR + 26) * Math.cos(bearingRad));
  let targetY = Math.round(hy + (dangerR + 26) * Math.sin(bearingRad));

  if (hasDistinctSafePin) {
    const sTile = latLngToTileFraction(safeLat, safeLng, zoom);
    const dx = (sTile.tx - viewCenterTile.tx) * 256;
    const dy = (sTile.ty - viewCenterTile.ty) * 256;
    targetX = Math.max(48, Math.min(mapW - 48, Math.round(mapW / 2 + dx)));
    targetY = Math.max(72, Math.min(mapH - 72, Math.round(mapH / 2 + dy)));
  }

  const tiles = await fetchBasemapTiles(hazardLat, hazardLng, zoom, mapW, mapH);
  const sevTheme = SEVERITY_PALETTE[severity];
  const statusTheme = SEVERITY_PALETTE[userStatus];

  return new ImageResponse(
    (
      <div
        style={{
          width: '1200px',
          height: '630px',
          display: 'flex',
          flexDirection: 'row',
          backgroundColor: '#0f172a',
          color: '#f8fafc',
          fontFamily: 'sans-serif',
        }}
      >
        {/* Panel Kiri (760x630): Peta + Zona Bahaya + Sektor Arah Abu VONA */}
        <div
          style={{
            width: `${mapW}px`,
            height: `${mapH}px`,
            display: 'flex',
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#e8eef2',
            borderRight: '2px solid #1e293b',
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
            {/* Cincin Zona Aman (+3 km) */}
            <circle
              cx={hx}
              cy={hy}
              r={safeOuterR}
              fill="rgba(22, 163, 74, 0.14)"
              stroke="#16a34a"
              strokeWidth="3.5"
              strokeDasharray="10 6"
            />

            {/* Sektor Ilustrasi Arah Sebaran Abu VONA PVMBG */}
            {hasAshVector ? (
              <>
                <polygon
                  points={ashSectorPoints}
                  fill="rgba(234, 88, 12, 0.28)"
                  stroke="#9a3412"
                  strokeWidth="3"
                  strokeDasharray="8 5"
                />
                <line
                  x1={hx}
                  y1={hy}
                  x2={ashTipX}
                  y2={ashTipY}
                  stroke="#7c2d12"
                  strokeWidth="4"
                  strokeDasharray="8 6"
                />
                <circle
                  cx={ashTipX}
                  cy={ashTipY}
                  r="8"
                  fill="#9a3412"
                  stroke="#ffffff"
                  strokeWidth="2.5"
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
                strokeWidth="2.5"
                strokeDasharray="6 6"
              />
            ) : null}

            {/* Lingkaran Radius Bahaya Utama */}
            <circle
              cx={hx}
              cy={hy}
              r={dangerR}
              fill={sevTheme.fill}
              stroke={sevTheme.ring}
              strokeWidth="4"
            />

            {/* Garis Evakuasi ke Titik Aman */}
            <line
              x1={hx}
              y1={hy}
              x2={targetX}
              y2={targetY}
              stroke="#15803d"
              strokeWidth="4"
              strokeDasharray="10 7"
            />

            {/* Pin Titik Aman */}
            <circle
              cx={targetX}
              cy={targetY}
              r="18"
              fill={userStatus === 'AMAN' ? '#16a34a' : '#2563eb'}
              stroke="#ffffff"
              strokeWidth="4"
            />
            <circle cx={targetX} cy={targetY} r="6" fill="#ffffff" />

            {/* Pin Pusat Bencana */}
            <circle cx={hx} cy={hy} r="28" fill={sevTheme.fill} stroke="#ffffff" strokeWidth="2" />
            <circle cx={hx} cy={hy} r="19" fill={sevTheme.ring} stroke="#ffffff" strokeWidth="4" />
            <circle cx={hx} cy={hy} r="6" fill="#ffffff" />
          </svg>

          {/* Legenda Peta Pojok Kiri Atas */}
          <div
            style={{
              position: 'absolute',
              top: '20px',
              left: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '7px',
              backgroundColor: 'rgba(15, 23, 42, 0.92)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              borderRadius: '14px',
              padding: '12px 16px',
              fontSize: '14px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div
                style={{
                  width: '12px',
                  height: '12px',
                  borderRadius: '999px',
                  backgroundColor: sevTheme.ring,
                }}
              />
              <span style={{ color: '#f8fafc', fontWeight: 600 }}>
                Zona Bahaya ({radiusLabel} km)
              </span>
            </div>
            {hasAshVector ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div
                  style={{
                    width: '12px',
                    height: '12px',
                    borderRadius: '3px',
                    backgroundColor: '#ea580c',
                    border: '1px solid #fed7aa',
                  }}
                />
                <span style={{ color: '#fed7aa', fontWeight: 600 }}>
                  Arah Abu VONA: {ashDirLabel}
                </span>
              </div>
            ) : null}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div
                style={{
                  width: '12px',
                  height: '12px',
                  borderRadius: '999px',
                  backgroundColor: '#22c55e',
                }}
              />
              <span style={{ color: '#bbf7d0', fontWeight: 600 }}>Zona Aman (+3 km)</span>
            </div>
          </div>

          {/* Badge Arah Abu VONA Pojok Kanan Atas Peta */}
          {hasAshVector ? (
            <div
              style={{
                position: 'absolute',
                top: '20px',
                right: '20px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                gap: '2px',
                backgroundColor: 'rgba(124, 45, 18, 0.94)',
                border: '1px solid rgba(253, 186, 116, 0.55)',
                borderRadius: '14px',
                padding: '10px 14px',
              }}
            >
              <span style={{ fontSize: '13px', fontWeight: 800, color: '#ffedd5' }}>
                ARAH ABU VONA → {ashDirLabel.toUpperCase()}
              </span>
              {ashHeightAsl ? (
                <span style={{ fontSize: '12px', fontWeight: 600, color: '#fed7aa' }}>
                  Tinggi Kolom: {ashHeightAsl.toLocaleString('id-ID')} mdpl
                </span>
              ) : null}
            </div>
          ) : null}

          {/* Koordinat Pusat Bencana Pojok Kiri Bawah */}
          <div
            style={{
              position: 'absolute',
              bottom: '20px',
              left: '20px',
              display: 'flex',
              backgroundColor: 'rgba(15, 23, 42, 0.88)',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              borderRadius: '10px',
              padding: '8px 14px',
              fontSize: '14px',
              color: '#e2e8f0',
            }}
          >
            <span>
              PUSAT: {hazardLat.toFixed(4)}, {hazardLng.toFixed(4)} • SIGAP MAGMA
            </span>
          </div>
        </div>

        {/* Panel Kanan (440x630): Ringkasan Status & Mitigasi */}
        <div
          style={{
            width: '440px',
            height: '630px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '40px 36px',
            backgroundColor: '#0f172a',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span
                style={{
                  fontSize: '15px',
                  fontWeight: 800,
                  letterSpacing: '0.1em',
                  color: '#38bdf8',
                }}
              >
                SIGAP MAGMA
              </span>
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: 700,
                  padding: '6px 12px',
                  borderRadius: '999px',
                  backgroundColor: sevTheme.bg,
                  border: `1.5px solid ${sevTheme.border}`,
                  color: sevTheme.text,
                }}
              >
                {sevTheme.label}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ fontSize: '16px', fontWeight: 600, color: '#94a3b8' }}>
                {category}
              </span>
              <span
                style={{
                  fontSize: '28px',
                  fontWeight: 800,
                  lineHeight: 1.24,
                  color: '#f8fafc',
                }}
              >
                {title}
              </span>
            </div>

            {hasAshVector ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                  padding: '10px 14px',
                  borderRadius: '12px',
                  backgroundColor: 'rgba(124, 45, 18, 0.35)',
                  border: '1px solid rgba(251, 146, 60, 0.45)',
                  fontSize: '14px',
                  color: '#fed7aa',
                }}
              >
                <span style={{ fontWeight: 700 }}>
                  Sebaran Abu VONA: {ashDirLabel}
                </span>
                <span style={{ fontSize: '12px', color: '#fdba74' }}>
                  {ashHeightAsl
                    ? `Tinggi kolom ${ashHeightAsl.toLocaleString('id-ID')} mdpl · Ilustrasi arah angin`
                    : 'Ilustrasi arah angin resmi PVMBG'}
                </span>
              </div>
            ) : null}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '14px 18px',
                borderRadius: '14px',
                backgroundColor: statusTheme.bg,
                border: `1.5px solid ${statusTheme.border}`,
              }}
            >
              <span style={{ fontSize: '16px', color: '#e2e8f0', fontWeight: 600 }}>Status</span>
              <span style={{ fontSize: '22px', fontWeight: 800, color: statusTheme.text }}>
                {userStatus}
              </span>
            </div>

            {distanceKm ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 18px',
                  borderRadius: '14px',
                  backgroundColor: '#1e293b',
                  border: '1px solid #334155',
                }}
              >
                <span style={{ fontSize: '16px', color: '#cbd5e1' }}>Jarak Bencana</span>
                <span style={{ fontSize: '19px', fontWeight: 700, color: '#f8fafc' }}>
                  {distanceKm} km
                </span>
              </div>
            ) : null}

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                padding: '14px 18px',
                borderRadius: '14px',
                backgroundColor: '#1e293b',
                border: '1px solid #334155',
              }}
            >
              <span style={{ fontSize: '14px', color: '#94a3b8' }}>Arah Zona Aman Terdekat</span>
              <span style={{ fontSize: '18px', fontWeight: 700, color: '#4ade80' }}>
                {escapeKm
                  ? `${direction} • ${escapeKm} km${walkMin ? ` (~${walkMin} mnt)` : ''}`
                  : direction}
              </span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
              borderTop: '1px solid #1e293b',
              paddingTop: '14px',
              fontSize: '14px',
              color: '#64748b',
            }}
          >
            <span>Sumber Data: PVMBG • BMKG • USGS</span>
            <span style={{ color: '#94a3b8' }}>Ketuk kartu untuk buka peta interaktif</span>
          </div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: {
        'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400',
      },
    },
  );
}
