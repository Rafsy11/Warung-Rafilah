import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import FahinexLogo from '@/components/brand/FahinexLogo';
import SupportEmailLinks from '@/components/legal/SupportEmailLinks';
import { CURRENT_TERMS_VERSION, PLAN_LIMITS } from '@/lib/saas/plans';

export const metadata: Metadata = {
  title: 'Syarat & Ketentuan — Fahinex POS',
  description:
    'Syarat dan Ketentuan Penggunaan layanan Point of Sale (POS) SaaS Fahinex POS untuk pelaku usaha ritel dan UMKM.',
};

const EFFECTIVE_DATE_ID = '25 Desember 2026';

/**
 * Public Terms & Conditions page for Fahinex POS (Bahasa Indonesia).
 * Renders a flat, high-contrast document aligned with the Obsidian/Light design system.
 */
export default function TermsPage() {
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
              href="/privacy"
              className="px-2.5 py-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors"
            >
              Kebijakan Privasi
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
              <ShieldCheck size={14} className="text-signal-teal" aria-hidden="true" />
              <span>Versi {CURRENT_TERMS_VERSION}</span>
              <span aria-hidden="true">·</span>
              <span>Berlaku {EFFECTIVE_DATE_ID}</span>
            </div>
            <h1 className="font-heading text-2xl sm:text-3xl font-bold text-on-surface tracking-tight">
              Syarat &amp; Ketentuan Penggunaan Fahinex POS
            </h1>
            <p className="text-sm sm:text-base text-on-surface-variant leading-relaxed">
              Dokumen ini mengatur hak, kewajiban, dan batasan penggunaan layanan perangkat lunak kasir (Point of Sale) berbasis SaaS dan aplikasi desktop pendamping <strong>Fahinex POS</strong>. Dengan mendaftar atau menggunakan layanan, Pengguna menyatakan telah membaca dan menyetujui seluruh ketentuan berikut.
            </p>
          </header>

          <section aria-labelledby="terms-section-1" className="flex flex-col gap-3">
            <h2 id="terms-section-1" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              1. Ruang Lingkup Layanan
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Fahinex POS menyediakan platform kasir ritel dan UMKM untuk pencatatan penjualan, manajemen katalog dan stok, pengelolaan shift kasir, pencatatan pengeluaran operasional, laporan harian, konsinyasi sederhana, serta program loyalitas pelanggan berbasis web/PWA dan aplikasi desktop opsional.
            </p>
            <h3 className="font-heading text-sm sm:text-base font-semibold text-on-surface pt-1">
              1.1 Ruang Lingkup Permanen Non-Bon
            </h3>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Fahinex POS secara permanen berfokus pada transaksi ritel lunas secara langsung (Tunai, QRIS, pembayaran gabungan Tunai+QRIS, dan Transfer Bank/EDC sesuai pengaturan toko). Layanan <strong>tidak</strong> menyediakan fitur pencatatan utang/piutang pelanggan (bon/kasbon) maupun layanan keagenan PPOB/produk digital. Pelaku usaha bertanggung jawab memastikan kesesuaian alur operasional toko dengan ruang lingkup tersebut.
            </p>
          </section>

          <section aria-labelledby="terms-section-2" className="flex flex-col gap-3">
            <h2 id="terms-section-2" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              2. Akun Usaha, Uji Coba, dan Langganan SaaS
            </h2>
            <h3 className="font-heading text-sm sm:text-base font-semibold text-on-surface">
              2.1 Pendaftaran &amp; Keamanan Kredensial
            </h3>
            <ul className="list-disc pl-5 text-sm text-on-surface-variant leading-relaxed flex flex-col gap-1.5">
              <li>Pemilik usaha (<em>Owner</em>) wajib memberikan data pendaftaran yang akurat dan aktif serta menjaga kerahasiaan kata sandi maupun PIN staf.</li>
              <li><strong>Kerahasiaan &amp; Tanggung Jawab Kredensial Akun:</strong> Baik Pemilik usaha (<em>Owner</em>) maupun setiap karyawan (<em>Kasir</em> dan <em>Gudang</em>) wajib menjaga kerahasiaan <em>username</em>, kata sandi (<em>password</em>), dan PIN masing-masing secara mandiri serta <strong>sangat tidak disarankan untuk membagikan kredensial akun kepada pihak lain</strong> (termasuk sesama staf).</li>
              <li>Seluruh aktivitas dan transaksi yang dilakukan melalui akun pemilik maupun akun staf (kasir/gudang) dalam ruang kerja toko (<em>tenant</em>) tercatat pada jejak audit dan menjadi tanggung jawab pemegang akun serta pemilik usaha.</li>
              <li>Pengguna wajib segera mengganti kata sandi atau menonaktifkan akun staf terkait apabila terindikasi kebocoran kredensial atau akses tanpa izin.</li>
            </ul>

            <h3 className="font-heading text-sm sm:text-base font-semibold text-on-surface pt-1">
              2.2 Masa Uji Coba, Paket Kuota, dan Masa Tenggang
            </h3>
            <ul className="list-disc pl-5 text-sm text-on-surface-variant leading-relaxed flex flex-col gap-1.5">
              <li>Akun usaha baru memperoleh masa uji coba gratis selama <strong>14 hari</strong> pada paket Starter tanpa kewajiban kartu kredit.</li>
              <li>
                Batas kuota aktif mengikuti paket langganan toko Pengguna:
                {' '}<strong>{PLAN_LIMITS.starter.label}</strong> (maks. {PLAN_LIMITS.starter.maxOutlets} cabang, {PLAN_LIMITS.starter.maxStaff} staf),
                {' '}<strong>{PLAN_LIMITS.pro.label}</strong> (maks. {PLAN_LIMITS.pro.maxOutlets} cabang, {PLAN_LIMITS.pro.maxStaff} staf), dan
                {' '}<strong>{PLAN_LIMITS.enterprise.label}</strong> (maks. {PLAN_LIMITS.enterprise.maxOutlets} cabang, {PLAN_LIMITS.enterprise.maxStaff} staf).
              </li>
              <li>Apabila masa uji coba atau langganan berakhir, sistem memberikan <strong>masa tenggang</strong> (default 3 hari) agar operasional kasir tidak terhenti mendadak.</li>
              <li>Setelah masa tenggang selesai atau apabila akun ditangguhkan (<em>suspended</em>), akses operasional kasir dan API bisnis dibatasi. Pemilik usaha tetap dapat melihat status akun, mengunduh salinan data toko (JSON), dan keluar dari sesi.</li>
            </ul>
          </section>

          <section aria-labelledby="terms-section-3" className="flex flex-col gap-3">
            <h2 id="terms-section-3" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              3. Penggunaan yang Diperbolehkan &amp; Larangan
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Layanan hanya boleh digunakan untuk kegiatan usaha ritel/UMKM yang sah menurut hukum Republik Indonesia. Pengguna dilarang:
            </p>
            <ul className="list-disc pl-5 text-sm text-on-surface-variant leading-relaxed flex flex-col gap-1.5">
              <li>Mencoba mengakses data toko (<em>tenant</em>) lain, memanipulasi sesi otentikasi, atau melewati batas kuota dan kontrol akses.</li>
              <li>Menggunakan layanan untuk aktivitas melanggar hukum, pencucian uang, penipuan transaksi, atau distribusi barang terlarang.</li>
              <li>Melakukan rekayasa balik (<em>reverse engineering</em>), pemindaian kerentanan tanpa izin, atau mengirimkan beban trafik berlebih (DoS) yang mengganggu ketersediaan layanan bagi pengguna lain.</li>
              <li>Mengunggah berkas berbahaya atau menyalahgunakan fitur gambar QRIS statis untuk konten yang tidak sah.</li>
            </ul>
          </section>

          <section aria-labelledby="terms-section-4" className="flex flex-col gap-3">
            <h2 id="terms-section-4" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              4. Kepemilikan Data, Ekspor, dan Penutupan Akun
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Seluruh data bisnis yang Pengguna masukkan (produk, transaksi, laporan, dan data pelanggan loyalty) tetap menjadi milik usaha Pengguna. Pemilik usaha dapat mengunduh snapshot data toko dalam format JSON serta menonaktifkan akun usaha secara mandiri melalui tab <strong>Pengaturan Toko &amp; Operasional</strong>. Pemrosesan data pribadi diatur lebih lanjut dalam{' '}
              <Link href="/privacy" className="text-primary dark:text-signal-teal font-medium hover:underline underline-offset-4">
                Kebijakan Privasi
              </Link>.
            </p>
          </section>

          <section aria-labelledby="terms-section-5" className="flex flex-col gap-3">
            <h2 id="terms-section-5" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              5. Ketersediaan Layanan &amp; Batasan Tanggung Jawab
            </h2>
            <h3 className="font-heading text-sm sm:text-base font-semibold text-on-surface">
              5.1 Ketersediaan &amp; Pemeliharaan
            </h3>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Kami berupaya menjaga ketersediaan layanan sebaik mungkin, namun tidak menjamin layanan bebas gangguan 100% akibat pemeliharaan terjadwal, gangguan jaringan internet lokal, kerusakan perangkat keras pengguna (printer thermal, scanner barcode, laci kasir), maupun gangguan penyedia pihak ketiga.
            </p>
            <h3 className="font-heading text-sm sm:text-base font-semibold text-on-surface pt-1">
              5.2 Batasan Tanggung Jawab Hukum
            </h3>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Sejauh diizinkan hukum yang berlaku, Fahinex POS disediakan sebagaimana adanya (<em>as is</em>). Kami tidak bertanggung jawab atas kerugian tidak langsung, kehilangan keuntungan bisnis, selisih fisik kas akibat kelalaian operasional, atau kesalahan pencatatan pajak/pembukuan yang bersumber dari input pengguna. Pengguna disarankan melakukan ekspor data dan rekonsiliasi kas secara berkala.
            </p>
          </section>

          <section aria-labelledby="terms-section-6" className="flex flex-col gap-3">
            <h2 id="terms-section-6" className="font-heading text-lg sm:text-xl font-semibold text-on-surface">
              6. Perubahan Ketentuan, Hukum yang Berlaku, dan Kontak
            </h2>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Kami dapat memperbarui Syarat &amp; Ketentuan ini sewaktu-waktu dengan memperbarui nomor versi dan tanggal berlaku di bagian atas halaman. Ketentuan ini diatur dan ditafsirkan berdasarkan hukum Republik Indonesia. Pertanyaan, permintaan perpanjangan paket, atau pelaporan kendala dapat disampaikan melalui menu <strong>Hubungi Admin</strong> di dalam aplikasi atau email berikut:{' '}
              <SupportEmailLinks subject="Pertanyaan Syarat & Ketentuan Fahinex POS" compact />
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
                href="/privacy"
                className="text-on-surface-variant hover:text-on-surface underline-offset-4 hover:underline"
              >
                Kebijakan Privasi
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
