'use client';

import { useId, useState } from 'react';
import { Download } from 'lucide-react';
import { usePwaInstall } from './PwaRegistration';

export function InstallAppButton({ className = '' }: { className?: string }) {
  const { installed, promptAvailable, requestInstall } = usePwaInstall();
  const [showHelp, setShowHelp] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const helpId = useId();
  if (installed) return null;

  const install = async () => {
    if (!promptAvailable) { setShowHelp(value => !value); return; }
    setRequesting(true);
    const accepted = await requestInstall();
    setShowHelp(!accepted);
    setRequesting(false);
  };

  return <div className={className}>
    <button type="button" onClick={install} disabled={requesting} aria-expanded={showHelp} aria-controls={helpId}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-outline-variant bg-surface-container px-3 py-2 text-sm font-semibold text-on-surface hover:bg-surface-container-high disabled:opacity-60">
      <Download size={17} aria-hidden="true" />{requesting ? 'Membuka pemasangan…' : 'Pasang aplikasi'}
    </button>
    {showHelp && <p id={helpId} role="status" className="mt-2 max-w-sm text-sm leading-relaxed text-on-surface-variant">
      Di Chrome Android, buka menu tiga titik lalu pilih <strong>Tambahkan ke layar utama</strong> atau <strong>Instal aplikasi</strong>.
      {' '}Jika menu belum tersedia, muat ulang saat terhubung. Di iPhone, gunakan menu Bagikan di Safari lalu Tambahkan ke Layar Utama.
    </p>}
  </div>;
}
