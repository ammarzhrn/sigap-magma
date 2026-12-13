# SIGAP MAGMA — Sistem Informasi Geospasial Kebencanaan & Analisis Zona Aman

**SIGAP MAGMA** adalah aplikasi web progresif (*Progressive Web App* / PWA) berbasis peta interaktif untuk meningkatkan ketangguhan masyarakat terhadap bencana geologi (*Geological Disaster Resilience*) di Indonesia. Aplikasi ini mengintegrasikan data kebencanaan **MAGMA Indonesia (PVMBG – Badan Geologi, Kementerian ESDM)** bersama analisis spasial *real-time*, audit kerawanan 4 matra geologi, pemeriksaan bahaya rute perjalanan, alat bantu darurat luring (*offline-first*), serta kanal pelaporan lapangan.

> **Disclaimer Resmi:**  
> Sumber informasi kebencanaan gunung api dan zonasi geologi berasal dari **MAGMA Indonesia, PVMBG**. **Aplikasi ini dikembangkan sebagai karya peserta kompetisi MAGMA API Hackathon 2026 dan BUKAN merupakan kanal peringatan dini resmi PVMBG, Badan Geologi, maupun Kementerian ESDM.** Untuk status resmi dan keputusan evakuasi, masyarakat wajib merujuk langsung pada kanal resmi PVMBG (`https://magma.esdm.go.id`) dan arahan BPBD setempat.

---

## Identitas Tim & Informasi Pengumpulan

| Komponen | Keterangan |
| :--- | :--- |
| **Nama Aplikasi** | SIGAP MAGMA |
| **Nama Tim** | Tim Hore |
| **Ketua Tim** | Ammar Zahran Syafiq |
| **Perguruan Tinggi** | Telkom University (Jl. Telekomunikasi No. 1, Dayeuhkolot, Kab. Bandung, Jawa Barat 40257) |
| **Kompetisi** | MAGMA API Hackathon 2026 — Pusat Vulkanologi dan Mitigasi Bencana Geologi (PVMBG) |
| **Repositori Kode Sumber** | `https://github.com/ammarzahran/sigap-magma` *(sesuaikan dengan URL repositori Anda)* |
| **Tautan Demo Aplikasi (HTTPS)** | *(Isi dengan URL deployment HTTPS Anda)* |
| **Video Demonstrasi** | *(Isi dengan tautan video demonstrasi aplikasi)* |

---

## 1. Permasalahan yang Diselesaikan

1. **Kesenjangan Pemahaman Spasial Warga:** Data tingkat aktivitas gunung api, Kawasan Rawan Bencana (KRB), dan arah sebaran abu vulkanik (VONA) sering kali sulit diterjemahkan secara cepat oleh masyarakat awam menjadi jarak aman dan arah evakuasi dari posisi mereka berdiri.
2. **Kebutuhan Audit Multi-Lokasi & Rute Perjalanan:** Warga membutuhkan cara cepat untuk memeriksa keamanan tidak hanya di titik GPS mereka saat ini, tetapi juga di lokasi keluarga (*watchlist*) serta sepanjang rute perjalanan darat sebelum bepergian.
3. **Keterbatasan Konektivitas Saat Darurat Bencana:** Gangguan jaringan seluler kerap terjadi saat krisis geologi, sehingga dibutuhkan aplikasi ringan yang tetap menyimpan data terakhir beserta cap waktu (*timestamp*) dan *tile* peta secara luring (*offline*).
4. **Minimnya Sarana Literasi & Simulasi Skenario:** Masyarakat memerlukan media interaktif untuk memahami perbedaan antara status resmi MAGMA dengan skenario perluasan radius bahaya serta langkah mitigasi spesifik untuk tiap jenis bencana geologi.

---

## 2. Fitur Utama & Cara Kerja Aplikasi

### A. Peta Kebencanaan Geologi Multi-Layer & Multi-Sumber
- Menampilkan sebaran aktivitas kebencanaan geologi (**Gunung Api**, **Gempa Bumi**, **Tsunami**, dan **Gerakan Tanah**) secara interaktif.
- Mendukung pilihan peta dasar (*basemap*) *open-source* (**OpenStreetMap**, **OpenTopoMap**) serta lapisan (*overlay*) **WMS Zonasi Geologi PVMBG**.
- Menyajikan panel visual observasi kawah/CCTV gunung api, seismogram, dan siaran pers (*press release*) PVMBG dalam tampilan *lightbox* interaktif.

### B. Analisis Zona Aman 360° & Vektor Arah Menjauh (*Spatial Risk Engine*)
- Menghitung jarak geospasial *real-time* menggunakan **Turf.js** antara posisi referensi (Lokasi Saya, Titik Pantau Keluarga, atau Titik Pilihan di Peta) terhadap pusat dan radius bahaya aktif.
- Jika posisi berada di dalam zona bahaya, aplikasi menggambar cincin batas zona bahaya 360° dan **vektor arah menjauh terdekat** beserta estimasi jarak dan waktu jalan kaki sebagai referensi awal menuju jalur evakuasi resmi BPBD.

### C. Proyeksi Arah Sebaran Abu Vulkanik VONA (PVMBG)
- Memvisualisasikan sektor arah sebaran abu vulkanik berdasarkan laporan resmi **VONA (Volcano Observatory Notice for Aviation)**, lengkap dengan *Aviation Color Code* (`GREEN`, `YELLOW`, `ORANGE`, `RED`), ketinggian kolom abu (mdpl), serta deteksi apakah pengguna berada di dalam sektor arah abu.

### D. Audit Kerawanan 4 Matra Geologi Titik Lokasi
- Memeriksa potensi kerawanan geologi pada titik GPS pengguna, pin yang diletakkan langsung di peta (*draggable pin*), maupun input koordinat manual (**WGS84 / EPSG:4326**) untuk 4 matra PVMBG:
  1. **Gunung Api (KRB I/II/III)**
  2. **Gerakan Tanah**
  3. **Gempabumi**
  4. **Tsunami**

### E. Watchlist Pantauan Lokasi Keluarga
- Menyimpan beberapa titik lokasi penting (*Rumah*, *Kampus*, *Orang Tua*) di penyimpanan lokal peramban (`localStorage`) untuk memantau status risiko masing-masing titik secara otomatis dan membagikan ringkasan status melalui WhatsApp dalam satu ketukan.

### F. Cek Bahaya Sepanjang Rute Perjalanan (`/api/route`)
- Menghitung alternatif jalur jalan darat menggunakan mesin routing *open-source* **OSRM** berdasarkan titik asal dan tujuan (dari GPS, *watchlist*, atau klik langsung di peta).
- Melakukan analisis irisan spasial (*spatial intersection*) antara geometri jalan dengan **radius bahaya aktif**, **poligon KRB**, maupun **indikasi koridor VONA**, disertai indikator transparansi cakupan sumber data serta catatan bahwa ketiadaan irisan pada dataset bukan jaminan mutlak rute aman di lapangan.

### G. Mode Warga vs. Mode Teknis
- **Mode Warga:** Penyajian bahasa ringkas, lugas, dan berorientasi tindakan keselamatan bagi masyarakat umum.
- **Mode Teknis:** Menampilkan parameter telemetri, detail observasi vulkanik PVMBG, dan koordinat presisi **WGS84 (EPSG:4326)**.

### H. Mode Simulasi Edukatif (*What-If* Radius Bahaya)
- Penggeser (*slider*) interaktif (`1.0×` hingga `3.0×`) untuk melatih kesiapsiagaan masyarakat dalam memahami skenario perluasan dampak bahaya. Mode simulasi ditandai secara visual agar terpisah jelas dari status resmi MAGMA.

### I. Alat Bantu Keselamatan Darurat & Pusat Literasi (`/laporan`)
- **Panduan Suara Luring (*Text-to-Speech*):** Membacakan ringkasan status dan langkah mitigasi dalam Bahasa Indonesia menggunakan Web Speech API bawaan perangkat.
- **Peluit Darurat Akustik (*Rescue Whistle*):** Generator sinyal audio frekuensi tinggi `3 kHz` berbasis Web Audio API untuk membantu tim SAR menemukan posisi penyintas saat darurat tanpa koneksi internet.
- **Pusat Laporan Lapangan (`/laporan`) & Edukasi:** Kanal penelusuran arsip laporan/rilis pers PVMBG, formulir pelaporan kondisi lapangan warga dengan validasi ketat, serta modul panduan kesiapsiagaan bencana.

### J. Arsitektur Offline-First (PWA)
- Mendukung instalasi langsung ke layar utama Android maupun iOS (*Progressive Web App*) serta dukungan luring melalui **Service Worker** (`public/sw.js`) untuk menyimpan *app shell*, data kebencanaan terakhir (ditandai status `LURING` beserta cap waktu pembaruan), dan hingga **450 *tile* peta**.

### K. Catatan Kondisi *Deployed* (HTTPS & Layanan Eksternal)
- **Share WhatsApp & Pratinjau (`/api/og`):** Fitur *share* WhatsApp dan pratinjau kartu peta dinamis (`/api/og`) bergantung pada aplikasi yang sudah *deployed* di domain publik HTTPS (`NEXT_PUBLIC_SITE_URL` / `VERCEL_PROJECT_PRODUCTION_URL`); di `localhost` tautan dan pratinjau tidak dapat diakses dari jaringan luar.
- **GPS & PWA:** Akses lokasi peramban (`Geolocation`) dan fitur instalasi PWA penuh bergantung pada konteks aman (**HTTPS** atau `localhost`) serta izin pengguna.
- **Ketergantungan Layanan Eksternal:** Rute jalan darat (**OSRM**), *tile* peta dasar/pratinjau, **WMS PVMBG**, serta data pelengkap (**BMKG** & **USGS**) bergantung pada konektivitas dan ketersediaan layanan eksternal; saat terganggu atau *offline*, aplikasi memakai *cache* lokal atau menampilkan status ketersediaan sumber.

---

## 3. Arsitektur Pemanfaatan API MAGMA & Keamanan Sistem

Seluruh integrasi dirancang mematuhi **Ketentuan Teknis dan Keamanan MAGMA API Hackathon 2026** serta **Perjanjian Kerahasiaan Informasi (NDA)**:

```text
┌───────────────────────────┐       HTTPS (JSON)       ┌─────────────────────────────────────┐
│   Browser / Client PWA    │ ───────────────────────► │   Next.js Server Route Handlers     │
│  (Tanpa Secret Key/Token) │ ◄─────────────────────── │   (/api/hazards, /api/magma/*)      │
└───────────────────────────┘                          └──────────────────┬──────────────────┘
                                                                          │
                                                    Bearer Token + Server Memory/ISR Cache
                                                    (Rate-limited & No Polling < 3 detik)
                                                                          │
                                                                          ▼
                                                       ┌─────────────────────────────────────┐
                                                       │    API Resmi MAGMA Indonesia        │
                                                       │    (PVMBG - Badan Geologi ESDM)     │
                                                       └─────────────────────────────────────┘
```

1. **Perlindungan Kredensial Sisi Server (*Backend Proxy Pattern*):**
   - Seluruh proses autentikasi (`MAGMA_APP_ID` & `MAGMA_SECRET_KEY`), pengelolaan *Bearer Token*, dan permintaan ke API MAGMA dilakukan sepenuhnya di sisi server melalui **Next.js Route Handlers** (`/api/hazards`, `/api/magma/dashboard`, `/api/magma/my-location`, `/api/magma/volcano-detail`, `/api/magma/volcano-live`, `/api/magma/archives`, `/api/magma/press-release`, `/api/magma/areas`, dan `/api/magma/wms`).
   - Tidak ada kredensial rahasia atau token akses yang dikirim ke sisi klien (*browser*), disimpan di `localStorage`, maupun tercantum di riwayat Git.
2. **Manajemen Cache & Pembatasan Permintaan (*Rate-Limit Friendly*):**
   - Menerapkan *caching* berlapis di sisi server (Next.js cache / revalidasi berkala) serta *Service Worker* (`public/sw.js`) untuk mencegah *polling* berulang dengan interval di bawah 3 detik dan menjaga efisiensi kuota autentikasi API MAGMA.
3. **Akurasi Data & Atribusi:**
   - Setiap tampilan informasi kebencanaan mencantumkan sumber **MAGMA Indonesia, PVMBG**, waktu pembaruan data (`lastUpdatedAt`), status koneksi (`LIVE` atau `LURING` saat menggunakan *snapshot/cache*), serta disclaimer non-resmi.
   - Status dan tingkat aktivitas gunung api ditampilkan apa adanya sesuai sumber resmi MAGMA tanpa pengubahan maupun prakiraan status baru, serta tidak menggunakan logo resmi PVMBG, Badan Geologi, maupun Kementerian ESDM.
4. **Validasi Input & Pemindaian Kerentanan:**
   - Seluruh parameter koordinat, permintaan rute, dan masukan formulir divalidasi secara ketat di server sebelum diproses. Tidak terdapat endpoint unggah berkas publik maupun panel administrasi tanpa autentikasi.
   - Hasil pemindaian dependensi dilampirkan pada berkas [`npm-audit-report.txt`](./npm-audit-report.txt) (`0 vulnerabilities` pada dependensi produksi).
5. **Kepatuhan NDA & Pengelolaan Data Pasca-Kompetisi:**
   - Kredensial API hanya digunakan semata-mata untuk tujuan evaluasi dan demonstrasi kompetisi **MAGMA API Hackathon 2026**. Tim berkomitmen penuh memusnahkan seluruh kredensial serta salinan data non-publik paling lambat 7 hari kalender setelah kompetisi berakhir sesuai ketentuan NDA.

---

## 4. Teknologi & Daftar Komponen Perangkat Lunak (Open Source)

Seluruh komponen *runtime* yang digunakan dalam aplikasi ini berbasis perangkat lunak sumber terbuka (*open source*) dengan lisensi yang jelas dan kompatibel untuk pemeliharaan maupun pengembangan lebih lanjut oleh **PVMBG – Badan Geologi, Kementerian ESDM**:

| Nama Komponen | Versi | Kategori | Sumber | Lisensi |
| :--- | :--- | :--- | :--- | :--- |
| **Next.js** | `16.5.1` | Full-stack React Framework | `https://github.com/vercel/next.js` | MIT |
| **React & React DOM** | `19.2.4` | UI Library | `https://github.com/facebook/react` | MIT |
| **TypeScript** | `5.x` | Bahasa Pemrograman | `https://github.com/microsoft/TypeScript` | Apache-2.0 |
| **Tailwind CSS** | `4.x` | Utility-First CSS Framework | `https://github.com/tailwindlabs/tailwindcss` | MIT |
| **Leaflet** | `1.9.4` | Interactive Map Engine | `https://github.com/Leaflet/Leaflet` | BSD-2-Clause |
| **React Leaflet** | `5.0.0` | React Bindings for Leaflet | `https://github.com/PaulLeCam/react-leaflet` | Hippocratic-2.1 / MIT |
| **Turf.js (`@turf/turf`)** | `7.3.4` | Geospatial Analysis Library | `https://github.com/Turfjs/turf` | MIT |
| **Lucide React** | `1.16.0` | Open Source Icon Set | `https://github.com/lucide-icons/lucide` | ISC |
| **OpenStreetMap & OpenTopoMap** | — | Basemap & Data Geografis | `https://www.openstreetmap.org` | ODbL / CC-BY-SA |
| **OSRM (Open Source Routing Machine)** | — | Road Network Routing Engine | `https://project-osrm.org` | BSD-2-Clause |
| **Data Sekunder BMKG & USGS** | — | Data Gempabumi Pelengkap | `https://data.bmkg.go.id` & `https://earthquake.usgs.gov` | Publik / Domain Publik |

> *Catatan: Versi pasti seluruh dependensi tercatat lengkap di berkas `package.json` dan `package-lock.json`.*

---

## 5. Deklarasi Penggunaan Asisten Kecerdasan Artifisial (AI)

Sesuai **Bagian 9 Lampiran Ketentuan Teknis dan Keamanan MAGMA API Hackathon 2026**, tim mencantumkan secara transparan penggunaan alat bantu AI selama proses pengembangan:

- **Asisten AI yang Digunakan:** Google Gemini (Large Language Model) dan asisten pemrograman berbasis AI.
- **Tujuan & Kegunaan:** Membantu penyusunan *boilerplate* komponen antarmuka responsif, penulisan dokumentasi teknis, serta peninjauan struktur kode dan tipe TypeScript.
- **Tanggung Jawab Tim:** Seluruh arsitektur sistem, logika analisis geospasial, integrasi endpoint API MAGMA, pengujian fungsionalitas, keamanan kredensial, serta pemahaman atas setiap baris kode sumber sepenuhnya ditinjau, diverifikasi, dan menjadi tanggung jawab **Tim Hore**.

---

## 6. Petunjuk Instalasi & Menjalankan Aplikasi Secara Lokal

### Prasyarat
- **Node.js** versi `20.x` atau lebih baru
- **npm** versi `10.x` atau lebih baru

### Langkah Instalasi

1. **Clone repositori ini:**
   ```bash
   git clone https://github.com/ammarzahran/sigap-magma.git
   cd sigap-magma
   ```

2. **Instal seluruh dependensi:**
   ```bash
   npm install
   ```

3. **Konfigurasi variabel lingkungan (*environment variables*):**
   Salin berkas `.env.example` menjadi `.env.local` dan isi kredensial API MAGMA yang diberikan panitia:
   ```bash
   cp .env.example .env.local
   ```
   Isi nilai pada `.env.local`:
   ```env
   MAGMA_API_BASE_URL=https://magma.esdm.go.id/api/v1
   MAGMA_APP_ID=isi_app_id_tim_anda
   MAGMA_SECRET_KEY=isi_secret_key_tim_anda
   # Opsional (bearer token statis / domain publik khusus):
   # MAGMA_BEARER_TOKEN=
   # NEXT_PUBLIC_SITE_URL=https://domain-produksi-anda.example
   ```

4. **Jalankan server pengembangan (*development*):**
   ```bash
   npm run dev
   ```
   Buka `http://localhost:3000` di peramban.

5. **Lint, bangun versi produksi (*production build*) & audit keamanan:**
   ```bash
   npm run lint
   npm run build
   ``` (*production build*) & audit keamanan:**
   ```bash
   npm run build
   npm run start
   npm audit --omit=dev
   ```

---

## 7. Struktur Direktori Utama

```text
sigap-magma/
├── public/
│   ├── manifest.json          # Konfigurasi Progressive Web App (PWA)
│   ├── sw.js                  # Service Worker untuk dukungan offline & cache tile peta
│   └── icon-*.png             # Aset ikon aplikasi & manifest
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── hazards/       # Agregasi & caching data kebencanaan multi-sumber
│   │   │   ├── magma/         # Proxy aman sisi server ke endpoint resmi API MAGMA & WMS
│   │   │   └── route/         # Kalkulasi rute OSRM & endpoint toleransi spasial
│   │   ├── laporan/           # Halaman pelaporan kondisi bahaya lapangan oleh warga
│   │   └── page.tsx           # Halaman utama peta interaktif & orkestrasi state
│   ├── components/
│   │   ├── map/               # Komponen peta Leaflet, layer KRB, VONA, & vektor evakuasi
│   │   └── ui/                # FloatingCard, RouteHazardPanel, TopBar, EducationDrawer, PWAInstallPrompt
│   ├── data/                  # Konten edukasi & mitigasi bencana geologi
│   ├── hooks/                 # Custom React hooks pengambilan visual & detail gunung api
│   ├── lib/                   # Spatial engine (Turf.js), geo-utils, audio penyelamatan, & storage
│   └── types/                 # Definisi tipe TypeScript untuk data MAGMA, hazard, & rute
├── .env.example               # Contoh konfigurasi environment variable (tanpa kredensial)
├── npm-audit-report.txt       # Laporan hasil pemindaian kerentanan dependensi
└── README.md                  # Dokumentasi utama submission hackathon
```

---

## 8. Pengalihan Hak Kekayaan Intelektual

Sesuai **Peraturan dan Ketentuan MAGMA API Hackathon 2026 Bagian 9**, **Tim Hore** (Telkom University) menyatakan bersedia mengalihkan hak ekonomi atas program, aplikasi, kode sumber, dokumentasi, desain, dan hasil karya **SIGAP MAGMA** kepada **Pusat Vulkanologi dan Mitigasi Bencana Geologi (PVMBG) – Badan Geologi – Kementerian Energi dan Sumber Daya Mineral (ESDM)** untuk kepentingan pemanfaatan, pengembangan, dan ketangguhan masyarakat Indonesia menghadapi bencana geologi, dengan tetap menghormati hak moral pencipta serta ketentuan lisensi komponen *open source* yang digunakan.