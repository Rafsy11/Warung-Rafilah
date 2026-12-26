export interface ReleaseNoteItem {
  title: string;
  description: string;
  tag: 'Perbaikan' | 'Fitur Baru' | 'Keamanan';
}

export const APP_RELEASE_VERSION = '2.5.0';
export const APP_RELEASE_DATE = '25 Desember 2026';
export const RELEASE_NOTES_SEEN_KEY = 'fahinex_seen_release_version';

/**
 * User-facing UX highlights for the active Fahinex POS release.
 * Displayed once via a non-blocking toast and accessible from "Apa yang Baru".
 */
export const CURRENT_RELEASE_NOTES: ReleaseNoteItem[] = [
  {
    tag: 'Perbaikan',
    title: 'Logout Kasir Tanpa Looping Shift',
    description:
      'Setelah menutup shift, kasir kini langsung bisa memilih "Selesai & Keluar Akun" atau keluar dari layar buka shift tanpa dipaksa membuka shift baru.',
  },
  {
    tag: 'Fitur Baru',
    title: 'Scanner Kamera & Foto Bukti Terima Barang (Gudang)',
    description:
      'Akun Gudang kini dilengkapi ikon pemindai barcode dan lampiran foto bukti nota/fisik barang yang bisa ditinjau Pemilik di Riwayat Stok.',
  },
  {
    tag: 'Fitur Baru',
    title: 'Diskon Per Kategori & Masa Berlaku',
    description:
      'Pengajuan diskon Gudang dan tab Diskon Pemilik kini mendukung pilihan produk dengan pencarian cepat, target kategori, serta durasi berlaku.',
  },
  {
    tag: 'Perbaikan',
    title: 'Laporan Bantuan Langsung & Refresh Menu Admin',
    description:
      'Kirim laporan kendala langsung dari dalam aplikasi tanpa membuka tab pencarian email, serta tombol Muat Ulang kini kembali tersedia di header Admin.',
  },
  {
    tag: 'Keamanan',
    title: 'Pembaruan Tampilan Password & Ketentuan Akun',
    description:
      'Ikon lihat password ganda pada browser telah dirapikan dan klausul kerahasiaan akun ditambahkan pada Syarat & Ketentuan.',
  },
];
