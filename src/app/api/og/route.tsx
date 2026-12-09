import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

type SeverityKey = 'AWAS' | 'SIAGA' | 'WASPADA' | 'AMAN';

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

function parseSeverity(raw: string | null): SeverityKey {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'AWAS' || upper === 'SIAGA' || upper === 'WASPADA' || upper === 'AMAN') {
    return upper;
  }
  return 'WASPADA';
}

function clampText(value: string | null, fallback: string, maxLen: number): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

function parseCoord(raw: string | null, fallback: number, min: number, max: number): number {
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

interface MapTileData {
  key: string;
  left: number;
  top: number;
  dataUri: string;
}

async function fetchEsriBasemapTiles(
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
      const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zoom}/${tileY}/${wrappedX}`;

      requests.push(
        (async () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2400);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { 'User-Agent': 'SIGAP-MAGMA-OG/1.0' },
            });
            if (!res.ok) return null;
            const buffer = await res.arrayBuffer();
            const contentType = res.headers.get('content-type') || 'image/jpeg';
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

  const title = clampText(searchParams.get('title'), 'Pemantauan Zona Aman Kebencanaan', 52);
  const category = clampText(searchParams.get('cat'), 'Kebencanaan Geologi', 30);
  const severity = parseSeverity(searchParams.get('sev'));
  const userStatus = parseSeverity(searchParams.get('status') ?? searchParams.get('sev'));
  const radiusKmRaw = Number.parseFloat(searchParams.get('rad') ?? '4');
  const radiusKm = Number.isFinite(radiusKmRaw) && radiusKmRaw > 0 ? radiusKmRaw : 4;
  const radiusLabel = clampText(searchParams.get('rad'), radiusKm.toFixed(1), 10);
  const distanceKm = clampText(searchParams.get('dist'), '', 12);
  const direction = clampText(searchParams.get('dir'), 'Luar Radius', 18);
  const escapeKm = clampText(searchParams.get('esc'), '', 12);
  const walkMin = clampText(searchParams.get('walk'), '', 8);

  const safeLat = parseCoord(searchParams.get('lat'), -6.9175, -90, 90);
  const safeLng = parseCoord(searchParams.get('lng'), 107.6191, -180, 180);
  const hazardLat = parseCoord(searchParams.get('hlat'), safeLat, -90, 90);
  const hazardLng = parseCoord(searchParams.get('hlng'), safeLng, -180, 180);

  const bearingDeg = Number.parseFloat(searchParams.get('bearing') ?? '45');
  const validBearing = Number.isFinite(bearingDeg) ? bearingDeg : 45;
  const bearingRad = ((validBearing - 90) * Math.PI) / 180;

  // Panel peta diperbesar: 760 x 630 px (~64% kartu)
  const mapW = 760;
  const mapH = 630;
  const cx = mapW / 2;
  const cy = mapH / 2;

  // Hitung zoom Web Mercator agar zona bahaya + cincin aman (+3 km) pas di bingkai 760x630
  const totalDiameterMeters = (radiusKm + 3) * 2.45 * 1000;
  const rawZoom = Math.log2((156543.03392 * Math.cos((hazardLat * Math.PI) / 180) * 470) / totalDiameterMeters);
  const zoom = Math.max(7, Math.min(14, Math.floor(Number.isFinite(rawZoom) ? rawZoom : 11)));
  const mpp = metersPerPixel(hazardLat, zoom);

  const dangerR = Math.max(36, Math.min(185, Math.round((radiusKm * 1000) / mpp)));
  const safeOuterR = Math.max(dangerR + 34, Math.min(275, Math.round(((radiusKm + 3) * 1000) / mpp)));

  // Hitung posisi pin titik aman pada proyeksi peta yang sama
  const hasDistinctSafePin =
    Math.abs(safeLat - hazardLat) > 0.0005 || Math.abs(safeLng - hazardLng) > 0.0005;

  let targetX = Math.round(cx + (dangerR + 24) * Math.cos(bearingRad));
  let targetY = Math.round(cy + (dangerR + 24) * Math.sin(bearingRad));

  if (hasDistinctSafePin) {
    const hTile = latLngToTileFraction(hazardLat, hazardLng, zoom);
    const sTile = latLngToTileFraction(safeLat, safeLng, zoom);
    const dx = (sTile.tx - hTile.tx) * 256;
    const dy = (sTile.ty - hTile.ty) * 256;
    targetX = Math.max(44, Math.min(mapW - 44, Math.round(cx + dx)));
    targetY = Math.max(64, Math.min(mapH - 64, Math.round(cy + dy)));
  }

  const tiles = await fetchEsriBasemapTiles(hazardLat, hazardLng, zoom, mapW, mapH);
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
        {/* Panel Kiri (760x630): Peta Esri Asli + Zona Bahaya & Zona Aman */}
        <div
          style={{
            width: `${mapW}px`,
            height: `${mapH}px`,
            display: 'flex',
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#e2e8f0',
            borderRight: '2px solid #1e293b',
          }}
        >
          {/* Layer Basemap Esri World Street Map */}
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

          {/* Overlay Vektor Zona Bahaya, Cincin Zona Aman & Pin */}
          <svg
            width={mapW}
            height={mapH}
            viewBox={`0 0 ${mapW} ${mapH}`}
            style={{ position: 'absolute', left: 0, top: 0 }}
          >
            {/* Cincin Zona Aman (Hijau) */}
            <circle
              cx={cx}
              cy={cy}
              r={safeOuterR}
              fill="rgba(22, 163, 74, 0.22)"
              stroke="#16a34a"
              strokeWidth="4"
            />

            {/* Zona Bahaya Utama */}
            <circle
              cx={cx}
              cy={cy}
              r={dangerR}
              fill={sevTheme.fill}
              stroke={sevTheme.ring}
              strokeWidth="4.5"
            />

            {/* Garis Rute Evakuasi ke Titik Aman */}
            <line
              x1={cx}
              y1={cy}
              x2={targetX}
              y2={targetY}
              stroke="#15803d"
              strokeWidth="4"
              strokeDasharray="10 7"
            />

            {/* Pin Titik Aman Terdekat */}
            <circle
              cx={targetX}
              cy={targetY}
              r="18"
              fill="#16a34a"
              stroke="#ffffff"
              strokeWidth="4"
            />
            <circle cx={targetX} cy={targetY} r="6" fill="#ffffff" />

            {/* Halo & Pin Pusat Bencana */}
            <circle
              cx={cx}
              cy={cy}
              r="30"
              fill={sevTheme.fill}
              stroke="#ffffff"
              strokeWidth="2"
            />
            <circle
              cx={cx}
              cy={cy}
              r="20"
              fill={sevTheme.ring}
              stroke="#ffffff"
              strokeWidth="4"
            />
            <circle cx={cx} cy={cy} r="6" fill="#ffffff" />
          </svg>

          {/* Legenda Peta Pojok Kiri Atas */}
          <div
            style={{
              position: 'absolute',
              top: '20px',
              left: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              backgroundColor: 'rgba(15, 23, 42, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              borderRadius: '14px',
              padding: '10px 14px',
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

          {/* Koordinat Pusat Bencana Pojok Kiri Bawah */}
          <div
            style={{
              position: 'absolute',
              bottom: '18px',
              left: '20px',
              display: 'flex',
              backgroundColor: 'rgba(15, 23, 42, 0.88)',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              borderRadius: '10px',
              padding: '7px 12px',
              fontSize: '13px',
              color: '#e2e8f0',
            }}
          >
            <span>
              PUSAT: {hazardLat.toFixed(4)}, {hazardLng.toFixed(4)} • Tiles © Esri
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
            padding: '36px 34px',
            backgroundColor: '#0f172a',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span
                style={{
                  fontSize: '16px',
                  fontWeight: 800,
                  letterSpacing: '0.08em',
                  color: '#38bdf8',
                }}
              >
                SIGAP MAGMA
              </span>
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: 700,
                  padding: '5px 12px',
                  borderRadius: '999px',
                  backgroundColor: sevTheme.bg,
                  border: `1.5px solid ${sevTheme.border}`,
                  color: sevTheme.text,
                }}
              >
                {sevTheme.label}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={{ fontSize: '16px', color: '#94a3b8', fontWeight: 600 }}>
                {category}
              </span>
              <span
                style={{
                  fontSize: '30px',
                  fontWeight: 800,
                  lineHeight: 1.22,
                  color: '#f8fafc',
                }}
              >
                {title}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '14px 16px',
                borderRadius: '14px',
                backgroundColor: statusTheme.bg,
                border: `1.5px solid ${statusTheme.border}`,
              }}
            >
              <span style={{ fontSize: '16px', color: '#e2e8f0', fontWeight: 600 }}>Status</span>
              <span style={{ fontSize: '20px', fontWeight: 800, color: statusTheme.text }}>
                {userStatus}
              </span>
            </div>

            {distanceKm ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 16px',
                  borderRadius: '14px',
                  backgroundColor: '#1e293b',
                  border: '1px solid #334155',
                }}
              >
                <span style={{ fontSize: '15px', color: '#cbd5e1' }}>Jarak Bencana</span>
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
                padding: '14px 16px',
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
              gap: '2px',
              borderTop: '1px solid #1e293b',
              paddingTop: '14px',
              fontSize: '13px',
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
