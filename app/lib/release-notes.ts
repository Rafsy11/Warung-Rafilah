export interface ReleaseNoteItem {
  title: string;
  description: string;
  tag: 'Perbaikan' | 'Fitur Baru' | 'Keamanan';
}

export const APP_RELEASE_VERSION = '2.6.0';
export const APP_RELEASE_DATE = '2 Januari 2027';
export const RELEASE_NOTES_SEEN_KEY = 'fahinex_seen_release_version';

/**
 * User-facing UX highlights for the active Fahinex POS release.
 * Displayed once via a non-blocking toast and accessible from "Apa yang Baru".
 */
export const CURRENT_RELEASE_NOTES: ReleaseNoteItem[] = [
  {
    tag: 'Perbaikan',
    title: 'Notifikasi Tutup Shift Awal & Diskon Global Otomatis',
    description:
      'Peringatan tutup shift lebih awal kini terkirim ke Owner & Admin lintas cabang. Diskon Global otomatis terpasang di kasir dan kartu katalog menampilkan badge seragam (Individu, Kategori, Global) beserta nama promo.',
  },
  {
    tag: 'Fitur Baru',
    title: 'Edit Qty Keyboard, Pembayaran Split Aktif & Layar Kunci Alfanumerik',
    description:
      'Jumlah barang di keranjang kini bisa diketik langsung dengan keyboard di semua mode (Retail, Katalog, Mobile, & Offline). Metode Split aktif default dan layar kunci mendukung kata sandi huruf + angka hingga 64 karakter.',
  },
  {
    tag: 'Fitur Baru',
    title: 'Batch FEFO + FIFO Ketat, Asal Batch Transaksi & Bukti Foto',
    description:
      'Stok otomatis memotong batch dengan kedaluwarsa terdekat lalu masuk paling awal (FIFO), menampilkan asal batch pada detail transaksi, serta mendukung unggah & tinjau foto bukti penerimaan batch.',
  },
  {
    tag: 'Fitur Baru',
    title: 'Laporan Tren Stok, Grafik Laba Rugi & Sinkronisasi Online Langsung',
    description:
      'Laporan baru Trending & Weakest Stock (plus notifikasi otomatis mingguan/bulanan), grafik Laba Rugi & Neraca dengan filter 7 Hari / Mingguan / Bulanan / Tahunan / Kustom, serta sinkronisasi antrean langsung dari mode online.',
  },
  {
    tag: 'Keamanan',
    title: 'Retensi Backup 60 Hari Sebelum Penghapusan Permanen',
    description:
      'Toko yang diarsipkan disimpan aman minimal 60 hari sebelum dapat dihapus permanen, lengkap dengan opsi Pulihkan di Platform Admin dan visibilitas Pemilik lintas cabang.',
  },
];
