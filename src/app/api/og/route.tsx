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
    ring: '#ef4444',
    fill: 'rgba(239, 68, 68, 0.32)',
  },
  SIAGA: {
    label: 'LEVEL III • SIAGA',
    bg: '#431407',
    border: '#f97316',
    text: '#fdba74',
    ring: '#f97316',
    fill: 'rgba(249, 115, 22, 0.30)',
  },
  WASPADA: {
    label: 'LEVEL II • WASPADA',
    bg: '#422006',
    border: '#eab308',
    text: '#fde047',
    ring: '#eab308',
    fill: 'rgba(234, 179, 8, 0.28)',
  },
  AMAN: {
    label: 'STATUS • AMAN',
    bg: '#052e16',
    border: '#22c55e',
    text: '#86efac',
    ring: '#22c55e',
    fill: 'rgba(34, 197, 94, 0.24)',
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

export async function GET(request: NextRequest): Promise<ImageResponse> {
  const { searchParams } = request.nextUrl;

  const title = clampText(searchParams.get('title'), 'Pemantauan Zona Aman Kebencanaan', 56);
  const category = clampText(searchParams.get('cat'), 'Kebencanaan Geologi', 32);
  const severity = parseSeverity(searchParams.get('sev'));
  const userStatus = parseSeverity(searchParams.get('status') ?? searchParams.get('sev'));
  const radiusKm = clampText(searchParams.get('rad'), '4,0', 10);
  const distanceKm = clampText(searchParams.get('dist'), '', 12);
  const direction = clampText(searchParams.get('dir'), 'Luar Radius', 20);
  const escapeKm = clampText(searchParams.get('esc'), '', 12);
  const walkMin = clampText(searchParams.get('walk'), '', 8);
  const lat = clampText(searchParams.get('lat'), '-6.91750', 14);
  const lng = clampText(searchParams.get('lng'), '107.61910', 14);

  const bearingDeg = Number.parseFloat(searchParams.get('bearing') ?? '45');
  const validBearing = Number.isFinite(bearingDeg) ? bearingDeg : 45;
  const bearingRad = ((validBearing - 90) * Math.PI) / 180;

  // Titik pusat radar di panel peta kiri (600x630)
  const cx = 300;
  const cy = 315;
  const safeOuterR = 205;
  const dangerR = 122;
  const targetDist = 178;
  const targetX = Math.round(cx + targetDist * Math.cos(bearingRad));
  const targetY = Math.round(cy + targetDist * Math.sin(bearingRad));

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
        {/* Panel Kiri: Visualisasi Radar Zona Bahaya & Cincin Zona Aman */}
        <div
          style={{
            width: '600px',
            height: '630px',
            display: 'flex',
            position: 'relative',
            backgroundColor: '#0b1324',
            borderRight: '2px solid #1e293b',
          }}
        >
          <svg width="600" height="630" viewBox="0 0 600 630">
            {/* Grid koordinat latar */}
            <line x1="150" y1="0" x2="150" y2="630" stroke="#1e293b" strokeWidth="1" />
            <line x1="300" y1="0" x2="300" y2="630" stroke="#1e293b" strokeWidth="1" />
            <line x1="450" y1="0" x2="450" y2="630" stroke="#1e293b" strokeWidth="1" />
            <line x1="0" y1="157" x2="600" y2="157" stroke="#1e293b" strokeWidth="1" />
            <line x1="0" y1="315" x2="600" y2="315" stroke="#1e293b" strokeWidth="1" />
            <line x1="0" y1="472" x2="600" y2="472" stroke="#1e293b" strokeWidth="1" />

            {/* Lingkaran skala luar */}
            <circle
              cx={cx}
              cy={cy}
              r="260"
              fill="none"
              stroke="#334155"
              strokeWidth="1"
              strokeDasharray="6 6"
            />

            {/* Cincin Zona Aman (Hijau) */}
            <circle
              cx={cx}
              cy={cy}
              r={safeOuterR}
              fill="rgba(22, 163, 74, 0.20)"
              stroke="#22c55e"
              strokeWidth="3"
            />

            {/* Zona Bahaya Utama */}
            <circle
              cx={cx}
              cy={cy}
              r={dangerR}
              fill={sevTheme.fill}
              stroke={sevTheme.ring}
              strokeWidth="3.5"
            />

            {/* Garis Vektor Evakuasi menuju Titik Aman */}
            <line
              x1={cx}
              y1={cy}
              x2={targetX}
              y2={targetY}
              stroke="#4ade80"
              strokeWidth="3"
              strokeDasharray="8 6"
            />

            {/* Pin Titik Aman Terdekat */}
            <circle
              cx={targetX}
              cy={targetY}
              r="16"
              fill="#16a34a"
              stroke="#f0fdf4"
              strokeWidth="3"
            />
            <circle cx={targetX} cy={targetY} r="5" fill="#ffffff" />

            {/* Episentrum / Pusat Bencana */}
            <circle
              cx={cx}
              cy={cy}
              r="20"
              fill={sevTheme.ring}
              stroke="#ffffff"
              strokeWidth="3.5"
            />
            <circle cx={cx} cy={cy} r="6" fill="#ffffff" />
          </svg>

          {/* Legenda Peta Pojok Kiri Atas */}
          <div
            style={{
              position: 'absolute',
              top: '24px',
              left: '24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              backgroundColor: 'rgba(15, 23, 42, 0.88)',
              border: '1px solid #334155',
              borderRadius: '14px',
              padding: '12px 16px',
              fontSize: '15px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div
                style={{
                  width: '12px',
                  height: '12px',
                  borderRadius: '999px',
                  backgroundColor: sevTheme.ring,
                }}
              />
              <span style={{ color: '#e2e8f0' }}>Zona Bahaya ({radiusKm} km)</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div
                style={{
                  width: '12px',
                  height: '12px',
                  borderRadius: '999px',
                  backgroundColor: '#22c55e',
                }}
              />
              <span style={{ color: '#bbf7d0' }}>Cincin Zona Aman (+3 km)</span>
            </div>
          </div>

          {/* Koordinat Pojok Kiri Bawah */}
          <div
            style={{
              position: 'absolute',
              bottom: '24px',
              left: '24px',
              display: 'flex',
              backgroundColor: 'rgba(15, 23, 42, 0.88)',
              border: '1px solid #334155',
              borderRadius: '12px',
              padding: '8px 14px',
              fontSize: '15px',
              color: '#94a3b8',
            }}
          >
            <span>
              KOORDINAT: {lat}, {lng}
            </span>
          </div>
        </div>

        {/* Panel Kanan: Ringkasan Status & Arah Evakuasi */}
        <div
          style={{
            width: '600px',
            height: '630px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '44px 48px',
            backgroundColor: '#0f172a',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span
                style={{
                  fontSize: '18px',
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                  color: '#38bdf8',
                }}
              >
                SIGAP MAGMA
              </span>
              <span
                style={{
                  fontSize: '15px',
                  fontWeight: 700,
                  padding: '6px 14px',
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
              <span style={{ fontSize: '18px', color: '#94a3b8', fontWeight: 600 }}>
                {category}
              </span>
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
          </div>

          {/* Kartu Metrik Utama */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '16px 20px',
                borderRadius: '16px',
                backgroundColor: statusTheme.bg,
                border: `1.5px solid ${statusTheme.border}`,
              }}
            >
              <span style={{ fontSize: '18px', color: '#e2e8f0', fontWeight: 600 }}>
                Status Lokasi Terpantau
              </span>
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
                  padding: '16px 20px',
                  borderRadius: '16px',
                  backgroundColor: '#1e293b',
                  border: '1px solid #334155',
                }}
              >
                <span style={{ fontSize: '18px', color: '#cbd5e1' }}>Jarak ke Pusat Bencana</span>
                <span style={{ fontSize: '22px', fontWeight: 700, color: '#f8fafc' }}>
                  {distanceKm} km
                </span>
              </div>
            ) : null}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '16px 20px',
                borderRadius: '16px',
                backgroundColor: '#1e293b',
                border: '1px solid #334155',
              }}
            >
              <span style={{ fontSize: '18px', color: '#cbd5e1' }}>Arah Zona Aman</span>
              <span style={{ fontSize: '21px', fontWeight: 700, color: '#4ade80' }}>
                {escapeKm
                  ? `${direction} • ${escapeKm} km${walkMin ? ` (~${walkMin} mnt)` : ''}`
                  : direction}
              </span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderTop: '1px solid #1e293b',
              paddingTop: '16px',
              fontSize: '15px',
              color: '#64748b',
            }}
          >
            <span>Analisis Geospasial PVMBG / BMKG</span>
            <span>Klik tautan untuk buka peta interaktif</span>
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
