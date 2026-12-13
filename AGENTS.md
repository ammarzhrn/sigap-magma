# SIGAP MAGMA — Sistem Informasi Geospasial Kebencanaan Vulkanik

## Arsitektur Proyek

**Framework:** Next.js 16.5.1 (App Router) + React 19 + TypeScript  
**Styling:** Tailwind CSS 4.3.3  
**Maps:** Leaflet + React-Leaflet  
**Deployment:** Vercel  
**Package Manager:** npm

## Struktur Direktori

```
sigap-magma/
├── public/
│   ├── sigap-magma-icon.svg       # Logo SVG (512x512, safe padding maskable)
│   ├── icon-192.png               # PWA icon 192x192 (any + maskable)
│   ├── icon-512.png               # PWA icon 512x512 (any + maskable)
│   ├── apple-touch-icon.png       # iOS Home Screen icon 180x180
│   ├── manifest.json              # PWA manifest (standalone, dark theme)
│   └── sw.js                      # Service Worker untuk offline support
├── src/
│   ├── app/
│   │   ├── layout.tsx             # Root layout (PWA metadata, viewport cover, fonts)
│   │   ├── page.tsx               # Halaman utama (peta + floating card + modals)
│   │   ├── globals.css            # Global styles + iOS notch support + safe area
│   │   └── api/
│   │       └── hazards/           # API endpoint data bencana (BMKG + USGS)
│   ├── components/
│   │   ├── map/
│   │   │   └── MapView.tsx        # Leaflet map container (full-bleed, basemap switcher)
│   │   └── ui/
│   │       ├── TopBar.tsx         # Header bar (status, mode toggle, simulasi, edukasi, PWA install chip)
│   │       ├── FloatingCard.tsx   # Bottom sheet (analisis, watchlist, safe zone)
│   │       ├── PWAInstallPrompt.tsx # Komponen install PWA (chip + toast hybrid)
│   │       ├── LocationPermissionModal.tsx
│   │       └── EducationDrawer.tsx
│   ├── lib/
│   │   └── spatialEngine.ts       # Analisis spasial (safe zone, risk analysis)
│   └── types/
│       └── hazard.ts              # Type definitions (UnifiedHazard, HazardCategory, dll)
└── AGENTS.md                      # Dokumentasi ini
```

## Fitur PWA yang Telah Diimplementasikan

### 1. Logo & Icon Multi-Platform
- **Logo baru:** `public/sigap-magma-icon.svg` — desain minimalis kontras tinggi dengan latar rounded-square gelap (#0B1120), siluet gunung berapi (#F97316 / #EF4444), gelombang radar putih dengan safe padding untuk maskable/iOS.
- **Icon generated:** 
  - `icon-192.png` (192x192) — purpose: any + maskable
  - `icon-512.png` (512x512) — purpose: any + maskable
  - `apple-touch-icon.png` (180x180) — iOS Home Screen
- **Manifest:** `display: standalone`, `background_color: #0B1120`, `theme_color: #0B1120`
- **Metadata:** Terdaftar di `src/app/layout.tsx` dengan viewport `viewportFit: cover` dan `statusBarStyle: black-translucent`

### 2. Panduan Install PWA — Hybrid Approach
- **Komponen:** `src/components/ui/PWAInstallPrompt.tsx`
- **Deteksi standalone mode:** UI install otomatis hilang saat app dibuka dari Home Screen
- **Platform-specific behavior:**
  - **Android/Desktop Chromium:** Tangkap event `beforeinstallprompt`, tampilkan chip "Install App" di TopBar, trigger install native saat diklik
  - **iOS Safari:** Tampilkan panduan ringkas 2 langkah (Share button → Add to Home Screen)
- **UI Hybrid:**
  - Chip/tombol kecil "Install App" di TopBar (hanya Android/Chromium)
  - Toast ringan di bottom screen pada kunjungan pertama, auto-dismiss 8 detik, dismissible dengan localStorage flag
- **LocalStorage key:** `sigap-magma:pwa-install-dismissed:v1`

### 3. iOS Notch Support (Google Maps Style)
- **Full-bleed map:** MapView menggunakan `position: fixed` dengan `top: 0`, `height: 100dvh` untuk menembus area notch
- **Gradient scrim:** `div.sigap-notch-scrim` di `src/app/page.tsx` — gradient tipis di area `env(safe-area-inset-top)` agar status bar iOS tetap terbaca
- **TopBar positioning:** Class `.sigap-topbar` menggunakan `top: env(safe-area-inset-top)` untuk floating position yang aware safe area
- **Safe area utilities:** `.pb-safe`, `.pt-safe`, `.top-safe` di `globals.css`
- **Viewport config:** `viewportFit: cover` + `statusBarStyle: black-translucent` di `layout.tsx`

### 4. Offline Support
- **Service Worker:** `public/sw.js` — cache assets untuk offline access
- **Data snapshot:** LocalStorage key `sigap-magma:hazards-snapshot:v1` menyimpan data bencana terakhir
- **Offline indicator:** TopBar menampilkan badge "OFFLINE" dengan timestamp data terakhir saat koneksi terputus

## Design System

**Warna Utama:**
- Background gelap: `#0B1120` (PWA splash, theme color)
- Accent: `#3b82f6` (sky-500) untuk interaksi
- Severity colors: 
  - AMAN: `#10b981` (emerald-500)
  - WASPADA: `#eab308` (yellow-500)
  - SIAGA: `#f97316` (orange-500)
  - AWAS: `#dc2626` (red-600)

**Typography:**
- Primary: Geist Sans (variable font)
- Mono: Geist Mono (untuk koordinat, kode)

**Spacing & Layout:**
- TopBar: floating glass dengan safe-area-aware positioning
- FloatingCard: bottom sheet dengan drag handle
- Toast: centered top dengan auto-dismiss
- PWA install toast: bottom dengan safe padding

## Alur Pengembangan

1. **Local Development:**
   ```bash
   cd ~/.hermes/workspace/sigap-magma
   npm run dev  # Port 3000
   ```

2. **Build & Validasi:**
   ```bash
   npm run build  # Harus 0 error sebelum commit
   ```

3. **Git Workflow:**
   - Branch utama: `main` (production)
   - Branch development: `dev` (preview deployments)
   - **JANGAN** push langsung ke `main`, selalu gunakan `dev` atau feature branch

4. **Deployment:**
   - Vercel auto-deploy dari `main` → production
   - Vercel auto-deploy dari `dev` → preview

## Konvensi Kode

- **Komponen:** PascalCase (TopBar, PWAInstallPrompt)
- **CSS classes custom:** kebab-case dengan prefix `sigap-` (sigap-topbar, sigap-notch-scrim)
- **LocalStorage keys:** kebab-case dengan namespace `sigap-magma:*:v1`
- **Type safety:** Semua props dan state harus memiliki type definition eksplisit
- **Accessibility:** Semua interactive elements harus memiliki ARIA labels dan keyboard navigation

## Pitfalls & Lessons Learned

1. **Viewport metadata harus di viewport export terpisah** (Next.js 16+), bukan di metadata export
2. **Safe area inset hanya work di iOS Safari jika viewport menggunakan `viewportFit: cover`**
3. **PWA install prompt hanya tersedia di Android/Chromium via beforeinstallprompt event**, iOS memerlukan panduan manual
4. **Icon maskable memerlukan safe padding minimal 10% dari ukuran canvas** untuk menghindari cropping oleh launcher rounded mask
5. **Service Worker harus di public/ agar accessible di root path `/sw.js`**
6. **Display mode detection:** `window.matchMedia('(display-mode: standalone)')` untuk universal, `navigator.standalone` untuk iOS legacy

## Next.js Version Notes

This project uses Next.js 16.5.1 with breaking changes from earlier versions. Always check `node_modules/next/dist/docs/` for current API documentation before making assumptions based on training data.

Upgrade reminders from `experimental.agentUpgrade` are part of the CLI workflow and should be followed while respecting user instructions.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
