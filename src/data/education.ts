import type { HazardCategory } from '@/types/hazard';

export interface EducationArticle {
  id: string;
  category: HazardCategory;
  title: string;
  readTime: string;
  summary: string;
  warningSigns: string[];
  actionSteps: string[];
}

export const EDUCATION_ARTICLES: EducationArticle[] = [
  {
    id: 'edu-gempa-bumi',
    category: 'GEMPA',
    title: 'Selamat dari Gempa Bumi: Sebelum, Saat, dan Sesudah Guncangan',
    readTime: '4 menit baca',
    summary:
      'Indonesia berada di pertemuan tiga lempeng besar sehingga gempa bumi sering terjadi dan tidak dapat diprediksi. Kesiapan sebelum guncangan dan reaksi cepat yang tepat saat gempa menentukan keselamatan Anda.',
    warningSigns: [
      'Guncangan tiba-tiba yang terasa horizontal atau vertikal, kadang diawali suara gemuruh.',
      'Benda tergantung berayun dan perabot bergeser atau jatuh.',
      'Retakan baru pada dinding, lantai, atau pondasi setelah guncangan.',
      'Gempa susulan yang terasa beruntun setelah gempa utama.',
    ],
    actionSteps: [
      'Saat guncangan: lakukan Drop, Cover, Hold On: merunduk, berlindung di bawah meja kokoh, dan berpegangan sampai guncangan berhenti.',
      'Jauhi kaca, lemari tinggi, lampu gantung, dan benda yang mudah jatuh. Jangan menggunakan lift.',
      'Jika berada di luar ruangan, menjauhlah dari bangunan, tiang listrik, dan pohon. Cari area terbuka.',
      'Setelah guncangan berhenti, evakuasi dengan tenang melalui tangga dan periksa diri serta orang di sekitar.',
      'Periksa kebocoran gas dan korsleting listrik. Matikan listrik dan gas bila ada tanda bahaya.',
      'Siapkan tas siaga bencana berisi dokumen penting, obat, air minum, senter, dan powerbank. Tentukan titik kumpul keluarga.',
      'Waspadai gempa susulan dan hanya percayai informasi resmi dari BMKG atau BPBD.',
    ],
  },
  {
    id: 'edu-gunung-api',
    category: 'GUNUNG_API',
    title: 'Mengenal Status Gunung Api dan Cara Menghadapi Erupsi',
    readTime: '5 menit baca',
    summary:
      'Status gunung api di Indonesia terbagi dalam empat level: Normal (I), Waspada (II), Siaga (III), dan Awas (IV). Memahami tiap level dan mematuhi radius bahaya yang ditetapkan PVMBG adalah kunci keselamatan.',
    warningSigns: [
      'Peningkatan jumlah gempa vulkanik dan guguran yang tercatat seismograf.',
      'Perubahan bentuk tubuh gunung (inflasi) dan kenaikan suhu atau gas di sekitar kawah.',
      'Munculnya asap atau kolom abu yang lebih tebal dan tinggi dari kawah.',
      'Mata air mengering atau menjadi panas dan hewan liar turun dari lereng.',
    ],
    actionSteps: [
      'Patuhi radius bahaya dan zona Kawasan Rawan Bencana (KRB) yang ditetapkan PVMBG. Jangan mendekati puncak atau alur sungai yang berhulu di gunung.',
      'Ikuti perintah evakuasi BPBD dan segera menuju pengungsian sebelum jalur terputus.',
      'Gunakan masker (minimal N95 atau kain basah berlapis), kacamata pelindung, serta baju lengan panjang saat hujan abu.',
      'Lindungi sumber air dan makanan dari abu vulkanik, tutup sumur dan wadah penyimpanan.',
      'Waspadai lahar dingin saat hujan, hindari bantaran sungai yang berhulu di gunung.',
      'Jangan membersihkan abu dari atap tanpa pengaman dan hindari menumpuk abu basah karena sangat berat.',
      'Kembali ke rumah hanya setelah ada pernyataan resmi bahwa status sudah diturunkan.',
    ],
  },
  {
    id: 'edu-gerakan-tanah',
    category: 'GERAKAN_TANAH',
    title: 'Waspada Tanah Longsor di Musim Hujan',
    readTime: '4 menit baca',
    summary:
      'Gerakan tanah atau longsor sering dipicu hujan lebat pada lereng curam yang gundul atau jenuh air. Mengenali tanda awal memberi Anda waktu berharga untuk menyelamatkan diri.',
    warningSigns: [
      'Retakan baru berbentuk lengkung pada tanah, jalan, atau dinding rumah di dekat lereng.',
      'Pohon, tiang, atau pagar tampak miring dan akar pohon terlihat putus.',
      'Mata air baru muncul di lereng atau air sumur dan sungai mendadak keruh.',
      'Terdengar suara gemuruh dari arah lereng atau jatuhnya kerikil dan tanah kecil.',
      'Hujan deras lebih dari satu jam atau hujan terus-menerus berhari-hari.',
    ],
    actionSteps: [
      'Saat hujan deras, jauhi kaki dan tebing lereng curam serta alur sungai kecil di bawah lereng.',
      'Jika melihat tanda longsor, segera tinggalkan area dan peringatkan warga sekitar, jangan menunggu longsoran besar.',
      'Evakuasi ke arah tegak lurus dari arah longsoran dan menuju tempat lebih tinggi dan stabil.',
      'Laporkan kondisi ke perangkat desa, BPBD, atau nomor darurat setempat.',
      'Jangan kembali ke rumah sebelum area dinyatakan aman, karena longsor susulan bisa terjadi.',
      'Jaga drainase tetap lancar, tanam vegetasi berakar kuat, dan hindari membangun di lereng curam.',
    ],
  },
  {
    id: 'edu-tsunami',
    category: 'TSUNAMI',
    title: 'Tsunami: Kenali Tanda Alam dan Selamatkan Diri Segera',
    readTime: '4 menit baca',
    summary:
      'Tsunami dapat tiba hanya dalam hitungan menit setelah gempa kuat di dekat pantai. Jangan menunggu sirene atau peringatan resmi bila tanda alam sudah terlihat; langsung menuju tempat tinggi.',
    warningSigns: [
      'Gempa kuat di wilayah pantai yang membuat sulit berdiri atau berlangsung lama.',
      'Air laut surut mendadak secara tidak wajar sehingga dasar laut terlihat.',
      'Terdengar suara gemuruh keras dari arah laut.',
      'Peringatan resmi BMKG berupa sirene, SMS, atau siaran darurat.',
    ],
    actionSteps: [
      'Setelah gempa kuat di pesisir, segera menjauhi pantai tanpa menunggu peringatan resmi.',
      'Menuju bukit, gedung tinggi evakuasi, atau tempat tertinggi terdekat, minimal 20 meter dari permukaan laut bila memungkinkan.',
      'Gunakan jalan kaki bila memungkinkan agar tidak terjebak kemacetan, kecuali bagi orang yang membutuhkan alat bantu.',
      'Jangan kembali ke pantai untuk mengambil barang atau menonton air surut.',
      'Tetap di tempat aman sampai BMKG atau BPBD menyatakan peringatan berakhir, karena gelombang dapat datang berkali-kali.',
      'Kenali jalur evakuasi dan titik kumpul di wilayah Anda sebelum bencana terjadi dan latih bersama keluarga.',
    ],
  },
];