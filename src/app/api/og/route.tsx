import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

type SeverityKey = 'AWAS' | 'SIAGA' | 'WASPADA' | 'AMAN';
type HazardCategoryKey = 'GUNUNG_API' | 'GEMPA' | 'GERAKAN_TANAH' | 'TSUNAMI';
type KrbLevelKey = 'KRB_III' | 'KRB_II' | 'KRB_I';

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

const KRB_BADGE_PALETTE: Record<KrbLevelKey, { short: string; bg: string; border: string; text: string }> = {
  KRB_III: {
    short: 'ZONA KRB III',
    bg: '#450a0a',
    border: '#f87171',
    text: '#fecaca',
  },
  KRB_II: {
    short: 'ZONA KRB II',
    bg: '#431407',
    border: '#fb923c',
    text: '#fed7aa',
  },
  KRB_I: {
    short: 'ZONA KRB I',
    bg: '#422006',
    border: '#fbbf24',
    text: '#fef08a',
  },
};

function parseSeverity(raw: string | null): SeverityKey {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'AWAS' || upper === 'SIAGA' || upper === 'WASPADA' || upper === 'AMAN') {
    return upper;
  }
  return 'WASPADA';
}

function parseCategoryCode(raw: string | null, labelFallback: string): HazardCategoryKey {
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

function parseKrbLevel(raw: string | null): KrbLevelKey | null {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'KRB_III' || upper === 'KRB_II' || upper === 'KRB_I') return upper;
  return null;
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

/** Hitung poligon sektoral KRB PVMBG (identik dengan geometri di /api/hazards) dalam koordinat piksel peta. */
function buildKrbSvgPolygonPoints(
  summitLat: number,
  summitLng: number,
  baseRadiusKm: number,
  southExtensionKm: number,
  viewCenterLat: number,
  viewCenterLng: number,
  zoom: number,
  mapW: number,
  mapH: number,
): string {
  const centerTile = latLngToTileFraction(viewCenterLat, viewCenterLng, zoom);
  const kmPerDegLat = 110.574;
  const kmPerDegLng = 111.32 * Math.cos((summitLat * Math.PI) / 180);
  const steps = 48;
  const pts: string[] = [];

  for (let i = 0; i < steps; i += 1) {
    const bearingRad = (2 * Math.PI * i) / steps;
    const directionalWeight = Math.max(0, Math.cos(bearingRad - (165 * Math.PI) / 180));
    const rKm = baseRadiusKm + southExtensionKm * Math.pow(directionalWeight, 2.2);
    const lat = summitLat + (rKm * Math.cos(bearingRad)) / kmPerDegLat;
    const lng = summitLng + (rKm * Math.sin(bearingRad)) / kmPerDegLng;

    const ptTile = latLngToTileFraction(lat, lng, zoom);
    const px = Math.round(mapW / 2 + (ptTile.tx - centerTile.tx) * 256);
    const py = Math.round(mapH / 2 + (ptTile.ty - centerTile.ty) * 256);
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
          const timer = setTimeout(() => controller.abort(), 1000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { 'User-Agent': 'SIGAP-MAGMA-OG/1.0' },
                next: { revalidate: 86400 },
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
  const catCode = parseCategoryCode(searchParams.get('catCode'), category);
  const severity = parseSeverity(searchParams.get('sev'));
  const userStatus = parseSeverity(searchParams.get('status') ?? searchParams.get('sev'));
  const krbLevel = parseKrbLevel(searchParams.get('krb'));
  const ashDir = clampText(searchParams.get('ashDir'), '', 60);
  const krbLabel = clampText(searchParams.get('krbLabel'), '', 42);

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

  const hasVolcanoKrb = false;

  // Panel peta diperbesar: 760 x 630 px (~64% bidang kartu)
  const mapW = 608;
  const mapH = 504;

  const viewCenterLat = hazardLat;
  const viewCenterLng = hazardLng;

  const effectiveSpanKm = radiusKm + 3;
  const totalDiameterMeters = effectiveSpanKm * 2.35 * 1000;
  const rawZoom = Math.log2(
    (156543.03392 * Math.cos((viewCenterLat * Math.PI) / 180) * 384) / totalDiameterMeters,
  );
  const zoom = Math.max(7, Math.min(14, Math.floor(Number.isFinite(rawZoom) ? rawZoom : 11)));
  const mpp = metersPerPixel(viewCenterLat, zoom);

  const viewCenterTile = latLngToTileFraction(viewCenterLat, viewCenterLng, zoom);
  const hazardTile = latLngToTileFraction(hazardLat, hazardLng, zoom);
  const hx = Math.round(mapW / 2 + (hazardTile.tx - viewCenterTile.tx) * 256);
  const hy = Math.round(mapH / 2 + (hazardTile.ty - viewCenterTile.ty) * 256);

  const dangerR = Math.max(34, Math.min(180, Math.round((radiusKm * 1000) / mpp)));
  const safeOuterR = Math.max(
    dangerR + 30,
    Math.min(275, Math.round(((radiusKm + 3) * 1000) / mpp)),
  );

  // Hitung posisi pin titik aman / lokasi terpantau pada proyeksi peta yang sama
  const hasDistinctSafePin =
    Math.abs(safeLat - hazardLat) > 0.0005 || Math.abs(safeLng - hazardLng) > 0.0005;

  let targetX = Math.round(hx + (dangerR + 24) * Math.cos(bearingRad));
  let targetY = Math.round(hy + (dangerR + 24) * Math.sin(bearingRad));

  if (hasDistinctSafePin) {
    const sTile = latLngToTileFraction(safeLat, safeLng, zoom);
    const dx = (sTile.tx - viewCenterTile.tx) * 256;
    const dy = (sTile.ty - viewCenterTile.ty) * 256;
    targetX = Math.max(44, Math.min(mapW - 44, Math.round(mapW / 2 + dx)));
    targetY = Math.max(64, Math.min(mapH - 64, Math.round(mapH / 2 + dy)));
  }

  // Poligon KRB PVMBG (KRB I, KRB II, KRB III) untuk kategori Gunung Api
  const krb1Points = hasVolcanoKrb
    ? buildKrbSvgPolygonPoints(hazardLat, hazardLng, 6, 12, viewCenterLat, viewCenterLng, zoom, mapW, mapH)
    : '';
  const krb2Points = hasVolcanoKrb
    ? buildKrbSvgPolygonPoints(hazardLat, hazardLng, 4.5, 8.5, viewCenterLat, viewCenterLng, zoom, mapW, mapH)
    : '';
  const krb3Points = hasVolcanoKrb
    ? buildKrbSvgPolygonPoints(hazardLat, hazardLng, 3, 4.5, viewCenterLat, viewCenterLng, zoom, mapW, mapH)
    : '';

  const tiles = await fetchEsriBasemapTiles(viewCenterLat, viewCenterLng, zoom, mapW, mapH);
  const sevTheme = SEVERITY_PALETTE[severity];
  const statusTheme = SEVERITY_PALETTE[userStatus];
  const krbBadge = krbLevel ? KRB_BADGE_PALETTE[krbLevel] : null;

  return new ImageResponse(
    (
      <div
        style={{
          width: '960px',
          height: '504px',
          display: 'flex',
          flexDirection: 'row',
          backgroundColor: '#0f172a',
          color: '#f8fafc',
          fontFamily: 'sans-serif',
        }}
      >
        {/* Panel Kiri (760x630): Peta Esri Asli + KRB PVMBG / Overlay Spasial Bencana */}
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

          {/* Overlay Vektor Spasial */}
          <svg
            width={mapW}
            height={mapH}
            viewBox={`0 0 ${mapW} ${mapH}`}
            style={{ position: 'absolute', left: 0, top: 0 }}
          >
            {/* Cincin Zona Aman (Hijau) */}
            <circle
              cx={hx}
              cy={hy}
              r={safeOuterR}
              fill="rgba(22, 163, 74, 0.16)"
              stroke="#16a34a"
              strokeWidth="3.5"
              strokeDasharray="10 6"
            />

            {/* Layer KRB I, II, III PVMBG untuk Gunung Api */}
            {hasVolcanoKrb ? (
              <>
                <polygon
                  points={krb1Points}
                  fill="rgba(251, 191, 36, 0.22)"
                  stroke="#d97706"
                  strokeWidth="2.5"
                  strokeDasharray="7 5"
                />
                <polygon
                  points={krb2Points}
                  fill="rgba(251, 146, 60, 0.28)"
                  stroke="#ea580c"
                  strokeWidth="3"
                />
                <polygon
                  points={krb3Points}
                  fill="rgba(239, 68, 68, 0.36)"
                  stroke="#b91c1c"
                  strokeWidth="3.5"
                />
              </>
            ) : null}

            {/* Layer Spasial Khusus Gempa Bumi: Gelombang Seismik P/S */}
            {catCode === 'GEMPA' ? (
              <>
                <circle
                  cx={hx}
                  cy={hy}
                  r={Math.round(dangerR * 0.68)}
                  fill="none"
                  stroke={sevTheme.ring}
                  strokeWidth="2.5"
                  strokeDasharray="6 6"
                />
                <circle
                  cx={hx}
                  cy={hy}
                  r={Math.round(dangerR * 0.38)}
                  fill="rgba(239, 68, 68, 0.18)"
                  stroke={sevTheme.ring}
                  strokeWidth="2"
                />
              </>
            ) : null}

            {/* Layer Spasial Khusus Tsunami: Gelombang Inundasi Pesisir */}
            {catCode === 'TSUNAMI' ? (
              <>
                <circle
                  cx={hx}
                  cy={hy}
                  r={Math.round(dangerR * 0.72)}
                  fill="rgba(2, 132, 199, 0.16)"
                  stroke="#0284c7"
                  strokeWidth="3"
                  strokeDasharray="12 6"
                />
                <circle
                  cx={hx}
                  cy={hy}
                  r={Math.round(dangerR * 0.42)}
                  fill="rgba(14, 165, 233, 0.22)"
                  stroke="#0369a1"
                  strokeWidth="2.5"
                />
              </>
            ) : null}

            {/* Layer Spasial Khusus Gerakan Tanah: Kontur Kerentanan Lereng */}
            {catCode === 'GERAKAN_TANAH' ? (
              <circle
                cx={hx}
                cy={hy}
                r={Math.round(dangerR * 0.58)}
                fill="rgba(217, 119, 6, 0.22)"
                stroke="#b45309"
                strokeWidth="2.5"
                strokeDasharray="8 5"
              />
            ) : null}

            {/* Zona Bahaya Utama */}
            <circle
              cx={hx}
              cy={hy}
              r={dangerR}
              fill={sevTheme.fill}
              stroke={sevTheme.ring}
              strokeWidth="4"
            />

            {/* Garis Rute Evakuasi ke Titik Aman */}
            <line
              x1={hx}
              y1={hy}
              x2={targetX}
              y2={targetY}
              stroke="#15803d"
              strokeWidth="4"
              strokeDasharray="10 7"
            />

            {/* Pin Titik Aman / Lokasi Terpantau */}
            <circle
              cx={targetX}
              cy={targetY}
              r="18"
              fill={userStatus === 'AMAN' ? '#16a34a' : '#2563eb'}
              stroke="#ffffff"
              strokeWidth="4"
            />
            <circle cx={targetX} cy={targetY} r="6" fill="#ffffff" />

            {/* Halo & Pin Pusat Bencana */}
            <circle
              cx={hx}
              cy={hy}
              r="28"
              fill={sevTheme.fill}
              stroke="#ffffff"
              strokeWidth="2"
            />
            <circle
              cx={hx}
              cy={hy}
              r="19"
              fill={sevTheme.ring}
              stroke="#ffffff"
              strokeWidth="4"
            />
            <circle cx={hx} cy={hy} r="6" fill="#ffffff" />
          </svg>

          {/* Legenda Peta Pojok Kiri Atas */}
          <div
            style={{
              position: 'absolute',
              top: '18px',
              left: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              backgroundColor: 'rgba(15, 23, 42, 0.92)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              borderRadius: '14px',
              padding: '10px 14px',
              fontSize: '13px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div
                style={{
                  width: '11px',
                  height: '11px',
                  borderRadius: '999px',
                  backgroundColor: sevTheme.ring,
                }}
              />
              <span style={{ color: '#f8fafc', fontWeight: 600 }}>
                Zona Bahaya ({radiusLabel} km)
              </span>
            </div>
            {hasVolcanoKrb ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div
                    style={{
                      width: '11px',
                      height: '11px',
                      borderRadius: '3px',
                      backgroundColor: '#ef4444',
                      border: '1px solid #fecaca',
                    }}
                  />
                  <span style={{ color: '#fecaca', fontWeight: 600 }}>KRB III (Zona Terlarang)</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div
                    style={{
                      width: '11px',
                      height: '11px',
                      borderRadius: '3px',
                      backgroundColor: '#fb923c',
                      border: '1px solid #fed7aa',
                    }}
                  />
                  <span style={{ color: '#fed7aa', fontWeight: 600 }}>KRB II (Awan Panas & Lava)</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div
                    style={{
                      width: '11px',
                      height: '11px',
                      borderRadius: '3px',
                      backgroundColor: '#fbbf24',
                      border: '1px solid #fef08a',
                    }}
                  />
                  <span style={{ color: '#fef08a', fontWeight: 600 }}>KRB I (Lahar & Hujan Abu)</span>
                </div>
              </>
            ) : null}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div
                style={{
                  width: '11px',
                  height: '11px',
                  borderRadius: '999px',
                  backgroundColor: '#22c55e',
                }}
              />
              <span style={{ color: '#bbf7d0', fontWeight: 600 }}>Zona Aman (+3 km)</span>
            </div>
          </div>

          {ashDir ? (
            <div
              style={{
                position: 'absolute',
                top: '18px',
                right: '18px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor: 'rgba(124, 45, 18, 0.92)',
                border: '1px solid rgba(253, 186, 116, 0.45)',
                borderRadius: '12px',
                padding: '8px 13px',
                fontSize: '13px',
                fontWeight: 700,
                color: '#ffedd5',
              }}
            >
              <span>ARAH ABU VONA: {ashDir}</span>
            </div>
          ) : null}

          {/* Koordinat Pusat Bencana Pojok Kiri Bawah */}
          <div
            style={{
              position: 'absolute',
              bottom: '18px',
              left: '18px',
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

        {/* Panel Kanan (440x630): Ringkasan Status, KRB PVMBG & Mitigasi */}
        <div
          style={{
            width: '352px',
            height: '504px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '34px 32px',
            backgroundColor: '#0f172a',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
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
                  fontSize: '28px',
                  fontWeight: 800,
                  lineHeight: 1.22,
                  color: '#f8fafc',
                }}
              >
                {title}
              </span>
            </div>

            {krbBadge ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  padding: '10px 14px',
                  borderRadius: '12px',
                  backgroundColor: krbBadge.bg,
                  border: `1.5px solid ${krbBadge.border}`,
                }}
              >
                <span style={{ fontSize: '12px', fontWeight: 800, color: krbBadge.text }}>
                  {krbBadge.short} PVMBG
                </span>
                {krbLabel ? (
                  <span style={{ fontSize: '14px', color: '#f8fafc', fontWeight: 600 }}>
                    {krbLabel}
                  </span>
                ) : null}
              </div>
            ) : hasVolcanoKrb ? (
              <div
                style={{
                  display: 'flex',
                  padding: '8px 12px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(234, 88, 12, 0.18)',
                  border: '1px solid rgba(251, 146, 60, 0.45)',
                  fontSize: '13px',
                  fontWeight: 600,
                  color: '#fed7aa',
                }}
              >
                <span>Layer KRB I / II / III PVMBG Aktif</span>
              </div>
            ) : null}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '13px 16px',
                borderRadius: '14px',
                backgroundColor: statusTheme.bg,
                border: `1.5px solid ${statusTheme.border}`,
              }}
            >
              <span style={{ fontSize: '15px', color: '#e2e8f0', fontWeight: 600 }}>Status</span>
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
                  padding: '13px 16px',
                  borderRadius: '14px',
                  backgroundColor: '#1e293b',
                  border: '1px solid #334155',
                }}
              >
                <span style={{ fontSize: '15px', color: '#cbd5e1' }}>Jarak Bencana</span>
                <span style={{ fontSize: '18px', fontWeight: 700, color: '#f8fafc' }}>
                  {distanceKm} km
                </span>
              </div>
            ) : null}

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                padding: '13px 16px',
                borderRadius: '14px',
                backgroundColor: '#1e293b',
                border: '1px solid #334155',
              }}
            >
              <span style={{ fontSize: '13px', color: '#94a3b8' }}>Arah Zona Aman Terdekat</span>
              <span style={{ fontSize: '17px', fontWeight: 700, color: '#4ade80' }}>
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
              paddingTop: '12px',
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
      width: 960,
      height: 504,
      headers: {
        'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400',
      },
    },
  );
}
