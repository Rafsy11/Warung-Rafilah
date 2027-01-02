import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, Lock } from 'lucide-react';
import FahinexLogo from '@/components/brand/FahinexLogo';
import SupportEmailLinks from '@/components/legal/SupportEmailLinks';
import { CURRENT_TERMS_VERSION } from '@/lib/saas/plans';

export const metadata: Metadata = {
  title: 'Kebijakan Privasi — Fahinex POS',
  description:
    'Kebijakan Privasi Fahinex POS sesuai prinsip Undang-Undang Pelindungan Data Pribadi (UU PDP) No. 27 Tahun 2022.',
};

const EFFECTIVE_DATE_ID = '25 Desember 2026';

/**
 * Public Privacy Policy page for Fahinex POS aligned with Indonesia's UU PDP No. 27/2022.
 * Renders a flat, readable Obsidian/Light layout matching the app's design system.
 */
export default function PrivacyPage() {
  return (
    <div className="min-h-dvh bg-background text-on-background flex flex-col">
      <header className="sticky top-0 z-20 bg-surface-container border-b border-outline-variant">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <Link
            href="/signup"
            className="inline-flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary rounded-md"
          >
            <FahinexLogo variant="horizontal" tone="auto" size="sm" />
          </Link>
          <nav aria-label="Navigasi halaman legal" className="flex items-center gap-2 text-xs sm:text-sm">
            <Link
              href="/terms"
              className="px-2.5 py-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors"
            >
              Syarat &amp; Ketentuan
            </Link>
            <Link
              href="/login"
              className="px-3 py-1.5 rounded-lg border border-outline-variant text-on-surface font-medium hover:bg-surface-container-high transition-colors"
            >
              Masuk
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <article className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-6 sm:p-10 flex flex-col gap-8">
          <header className="border-b border-outline-variant pb-6 flex flex-col gap-3">
            <div className="inline-flex items-center gap-2 self-start px-2.5 py-1 rounded-md bg-surface-container-high border border-outline-variant text-xs font-mono text-on-surface-variant">
              <Lock size={14} className="text-signal-teal" aria-hidden="true" />
              <span>Versi {CURRENT_TERMS_VERSION}</span>
              <span aria-hidden="true">·</span>
              <span>Berlaku {EFFECTIVE_DATE_ID}</span>
            </div>
            <h1 className="font-heading text-2xl sm:text-3xl font-bold text-on-surface tracking-tight">
              Kebijakan Privasi Fahinex POS
            </h1>
            <p className="text-sm sm:text-base text-on-surface-variant leading-relaxed">
              Kebijakan Privasi ini menjelaskan bagaimana <strong>Fahinex POS</strong> mengumpulkan, menyimpan, mengamankan, dan memberikan kendali atas data pribadi maupun data usaha sesuai prinsip Undang-Undang Pelindungan Data Pribadi (<strong>UU PDP No. 27 Tahun 2022</strong>).
            </p>
          </header>

          <section aria-labelledby="privacy-section-1" className="flex flex-col gap-3">
            <h2 id="privacy-section-1" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              1. Data yang Kami Kumpulkan
            </h2>
            <h3 className="font-heading text-sm sm:text-base font-semibold text-on-surface">
              1.1 Data Akun &amp; Identitas Usaha
            </h3>
            <ul className="list-disc pl-5 text-sm text-on-surface-variant leading-relaxed flex flex-col gap-1.5">
              <li>Nama lengkap pemilik, alamat email, kata sandi/PIN (disimpan dalam bentuk hash kriptografis <em>bcrypt</em>, tidak pernah disimpan sebagai teks polos).</li>
              <li>Nama usaha, kategori/subjudul usaha, alamat cabang, nomor telepon toko, NMID/gambar QRIS statis opsional, serta informasi staf (nama, peran, status aktif).</li>
              <li>Waktu dan versi persetujuan Syarat &amp; Ketentuan serta status langganan/kuota paket.</li>
            </ul>

            <h3 className="font-heading text-sm sm:text-base font-semibold text-on-surface pt-1">
              1.2 Data Operasional &amp; Transaksi
            </h3>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Katalog produk, stok, pergerakan inventori, transaksi penjualan tunai/QRIS/transfer/gabungan, shift kasir, pengeluaran operasional, catatan konsinyasi, serta log audit aktivitas keamanan (termasuk alamat IP dan <em>user-agent</em> untuk investigasi akses tidak sah).
            </p>

            <h3 className="font-heading text-sm sm:text-base font-semibold text-on-surface pt-1">
              1.3 Data Pelanggan / Member Loyalty
            </h3>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Apabila toko mengaktifkan program loyalitas, pemilik/kasir dapat mencatat data pelanggan berupa nama, nomor telepon/kontak, catatan poin, dan riwayat penukaran poin. Dalam konteks UU PDP, pemilik usaha bertindak sebagai <strong>Pengendali Data</strong> atas data pelanggan tokonya, dan Fahinex POS bertindak sebagai <strong>Prosesor Data</strong> yang hanya memproses data sesuai instruksi operasional toko.
            </p>
          </section>

          <section aria-labelledby="privacy-section-2" className="flex flex-col gap-3">
            <h2 id="privacy-section-2" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              2. Tujuan Pemrosesan &amp; Keamanan Isolasi Multi-Tenant
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Data digunakan semata-mata untuk mengoperasikan layanan kasir, menjaga keamanan sesi, mengirim tautan pengaturan ulang kata sandi apabila diminta, menyediakan laporan bisnis usaha Pengguna, serta mematuhi kewajiban hukum yang berlaku. Kami tidak menjual atau menyewakan data usaha maupun data pelanggan Pengguna kepada pihak ketiga.
            </p>
            <h3 className="font-heading text-sm sm:text-base font-semibold text-on-surface pt-1">
              2.1 Isolasi Ketat PostgreSQL Row-Level Security (FORCE RLS)
            </h3>
            <ul className="list-disc pl-5 text-sm text-on-surface-variant leading-relaxed flex flex-col gap-1.5">
              <li>Seluruh data bisnis multi-tenant diisolasi pada tingkat basis data menggunakan PostgreSQL <strong>Row-Level Security dengan penegakan <code>FORCE RLS</code></strong> sehingga setiap kueri terikat pada konteks <code>tenant_id</code> dan cabang yang sah.</li>
              <li>Token sesi login disimpan dalam bentuk hash di basis data serta dikirim melalui cookie <code>HttpOnly</code>, sementara token pemulihan kata sandi hanya disimpan sebagai hash SHA-256 dengan masa berlaku terbatas dan tidak dapat diakses oleh peran basis data aplikasi umum.</li>
              <li><strong>Kerahasiaan Kredensial Pengguna:</strong> Untuk menjaga keamanan data pribadi dan data usaha, Pemilik maupun setiap karyawan (Kasir/Gudang) wajib menjaga kerahasiaan <em>username</em>, kata sandi, dan PIN masing-masing serta sangat tidak disarankan membagikannya kepada pihak lain (lihat juga <em>Syarat &amp; Ketentuan §2.1</em>).</li>
              <li>Preferensi perangkat lokal (seperti ukuran kertas printer lokal, tema tampilan, dan konfigurasi printer desktop) disimpan di perangkat Pengguna sendiri.</li>
            </ul>
          </section>

          <section aria-labelledby="privacy-section-3" className="flex flex-col gap-3">
            <h2 id="privacy-section-3" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              3. Berbagi Data &amp; Penyedia Infrastruktur
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Kami hanya dapat melibatkan penyedia infrastruktur tepercaya yang diperlukan untuk menjalankan layanan (misalnya penyedia server/basis data terkelola atau layanan pengiriman email transaksional untuk pemulihan kata sandi). Setiap pihak yang memproses data terikat kewajiban kerahasiaan dan pembatasan akses minimum yang diperlukan.
            </p>
          </section>

          <section aria-labelledby="privacy-section-4" className="flex flex-col gap-3">
            <h2 id="privacy-section-4" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              4. Hak Subjek Data &amp; Kendali Mandiri (UU PDP No. 27/2022)
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Sesuai prinsip UU PDP, Pengguna memiliki hak untuk mengakses, memperbarui, memperoleh salinan, serta menghentikan pemrosesan data Pengguna:
            </p>
            <ul className="list-disc pl-5 text-sm text-on-surface-variant leading-relaxed flex flex-col gap-1.5">
              <li>
                <strong>Hak Akses &amp; Portabilitas (Ekspor JSON):</strong> Pemilik usaha dapat mengunduh snapshot data toko kapan saja dalam format JSON terstruktur melalui menu <em>Admin → Pengaturan Toko → Unduh Data Toko (JSON)</em> (termasuk ketika masa langganan telah berakhir).
              </li>
              <li>
                <strong>Hak Perbaikan:</strong> Profil usaha, cabang, produk, staf, dan data pelanggan loyalty dapat diperbarui langsung dari antarmuka aplikasi.
              </li>
              <li>
                <strong>Hak Penonaktifan &amp; Penutupan Akun:</strong> Pemilik usaha dapat menonaktifkan akun usaha secara mandiri dengan konfirmasi kata sandi melalui menu <em>Nonaktifkan Akun Usaha</em>, yang langsung menghentikan seluruh sesi aktif.
              </li>
              <li>
                <strong>Permintaan Penghapusan Permanen:</strong> Untuk permintaan penghapusan data permanen atau pemenuhan hak subjek data lainnya, silakan hubungi kontak dukungan di bawah ini dengan menyertakan email pemilik terdaftar.
              </li>
            </ul>
          </section>

          <section aria-labelledby="privacy-section-5" className="flex flex-col gap-3">
            <h2 id="privacy-section-5" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              5. Retensi Data &amp; Perubahan Kebijakan
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Data usaha disimpan selama akun aktif atau selama diperlukan untuk pemenuhan kewajiban pencatatan, audit keamanan, dan penanganan sengketa sesuai ketentuan hukum yang berlaku. Apabila Pengguna menonaktifkan atau mengarsipkan akun usaha, data tetap dicadangkan secara aman selama minimal <strong>60 hari kalender</strong> sebelum dapat dihapus secara permanen agar Pengguna dapat memulihkan layanan bila diperlukan. Kami dapat memperbarui Kebijakan Privasi ini dengan menaikkan nomor versi dan tanggal berlaku pada halaman ini.
            </p>
          </section>

          <section aria-labelledby="privacy-section-6" className="flex flex-col gap-3">
            <h2 id="privacy-section-6" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              6. Kontak Dukungan &amp; Privasi
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Untuk pertanyaan terkait kebijakan privasi, pelaporan insiden keamanan data, atau permintaan terkait UU PDP, hubungi tim dukungan Fahinex POS melalui menu <strong>Hubungi Admin</strong> di dalam aplikasi atau email berikut:{' '}
              <SupportEmailLinks subject="Pertanyaan Kebijakan Privasi Fahinex POS" compact />
            </p>
          </section>

          <footer className="border-t border-outline-variant pt-6 flex flex-wrap items-center justify-between gap-3">
            <Link
              href="/signup"
              className="inline-flex items-center gap-2 text-sm font-medium text-primary dark:text-signal-teal hover:underline underline-offset-4"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>Kembali ke Pendaftaran</span>
            </Link>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Link
                href="/terms"
                className="text-on-surface-variant hover:text-on-surface underline-offset-4 hover:underline"
              >
                Syarat &amp; Ketentuan
              </Link>
              <span className="text-outline-variant" aria-hidden="true">·</span>
              <Link
                href="/login"
                className="font-medium text-on-surface hover:text-primary dark:hover:text-signal-teal underline-offset-4 hover:underline"
              >
                Masuk ke Akun
              </Link>
            </div>
          </footer>
        </article>
      </main>
    </div>
  );
}
