export function cameraErrorMessage(error: unknown): string {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  if (/NotAllowedError|PermissionDenied|Permission denied|permission/i.test(message)) return 'Izin kamera belum diberikan atau diblokir. Browser tidak selalu menampilkan permintaan izin lagi.';
  if (/NotFoundError|DevicesNotFoundError/i.test(message)) return 'Kamera tidak ditemukan. Sambungkan kamera atau gunakan foto barcode.';
  if (/NotReadableError|TrackStartError|AbortError/i.test(message)) return 'Kamera sedang dipakai atau belum siap. Tutup aplikasi kamera lain lalu coba lagi.';
  if (/OverconstrainedError|ConstraintNotSatisfied/i.test(message)) return 'Kamera tidak mendukung pengaturan ini. Coba ganti kamera atau gunakan foto barcode.';
  if (/SecurityError|secure|https/i.test(message)) return 'Browser membatasi akses kamera. Pastikan POS dibuka melalui HTTPS atau localhost.';
  return 'Kamera belum berhasil dibuka. Coba lagi atau gunakan foto barcode.';
}
