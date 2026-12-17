'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Camera, X, RefreshCw, Zap, Image as ImageIcon } from 'lucide-react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { cameraErrorMessage } from '@/lib/camera-errors';
import { detectCameraPlatform, type CameraPlatform } from '@/lib/device/device-preferences';

const CAMERA_PERMISSION_GUIDANCE: Record<CameraPlatform, { waiting: string; denied: string }> = {
  ios: {
    waiting: 'Menunggu izin kamera… Jika belum muncul, buka Pengaturan iOS → Safari → Kamera dan pilih Izinkan.',
    denied: 'Buka ikon "aA" / Pengaturan Situs di bilah alamat Safari → Pengaturan Situs Web → Kamera → Izinkan, lalu coba lagi.',
  },
  android: {
    waiting: 'Menunggu izin kamera… Jika belum muncul, periksa izin situs browser dan izin Kamera di Pengaturan Android.',
    denied: 'Ketuk ikon kontrol situs di samping alamat URL → Izin → Kamera → Izinkan, lalu coba lagi.',
  },
  desktop: {
    waiting: 'Menunggu izin kamera… Periksa popup izin kamera di bilah alamat browser Anda.',
    denied: 'Klik ikon gembok atau kamera di bilah alamat browser → Izin Situs → Kamera → Izinkan, lalu muat ulang.',
  },
};

type Props = { onScanSuccess: (barcode: string) => Promise<void> | void; onClose: () => void };
type CameraResource = { scanner: Html5Qrcode; host: HTMLDivElement; pending: Promise<unknown> | null; disposed: boolean };

async function stop(resource: CameraResource) {
  try { if (resource.scanner.isScanning) await resource.scanner.stop(); }
  finally {
    resource.host.querySelectorAll('video').forEach(video => {
      (video.srcObject as MediaStream | null)?.getTracks().forEach(track => track.stop());
    });
  }
}

export default function CameraScannerModal({ onScanSuccess, onClose }: Props) {
  const id = useId().replace(/:/g, '');
  const dialog = useRef<HTMLDialogElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const resource = useRef<CameraResource | null>(null);
  const callback = useRef(onScanSuccess);
  const alive = useRef(false);
  const busy = useRef(false);
  const detected = useRef(false);
  const [state, setState] = useState<'idle' | 'starting' | 'scanning' | 'photo'>('idle');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [torch, setTorch] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const platform = detectCameraPlatform();
  const permissionCopy = CAMERA_PERMISSION_GUIDANCE[platform];

  useEffect(() => { callback.current = onScanSuccess; }, [onScanSuccess]);
  useEffect(() => {
    alive.current = true;
    const previousFocus = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => {
      alive.current = false;
      const active = resource.current;
      resource.current = null;
      if (active) {
        active.disposed = true;
        // Permission requests cannot be cancelled. Retain the target until
        // resolution so a stream granted after closing can still be stopped.
        active.host.style.cssText = 'position:fixed;width:320px;left:-10000px;visibility:hidden;pointer-events:none';
        document.body.appendChild(active.host);
        void Promise.resolve(active.pending).catch(() => {}).then(() => stop(active)).catch(() => {}).finally(() => {
          try { active.scanner.clear(); } catch { /* Host is removed below. */ }
          active.host.remove();
        });
      }
      previousFocus?.focus({ preventScroll: true });
    };
  }, []);

  function getResource() {
    if (resource.current) return resource.current;
    const host = document.createElement('div');
    host.id = `camera-${id}`;
    mount.current!.appendChild(host);
    const scanner = new Html5Qrcode(host.id, { verbose: false, formatsToSupport: [
      Html5QrcodeSupportedFormats.EAN_13, Html5QrcodeSupportedFormats.EAN_8,
      Html5QrcodeSupportedFormats.UPC_A, Html5QrcodeSupportedFormats.UPC_E,
      Html5QrcodeSupportedFormats.CODE_128, Html5QrcodeSupportedFormats.CODE_39,
      Html5QrcodeSupportedFormats.QR_CODE,
    ] });
    resource.current = { scanner, host, pending: null, disposed: false };
    return resource.current;
  }

  function accept(code: string) {
    if (!alive.current || detected.current || resource.current?.disposed) return;
    detected.current = true;
    if (resource.current?.scanner.isScanning) {
      try { resource.current.scanner.pause(); } catch { /* A first frame can precede start resolution. */ }
    }
    setFeedback(code);
    try { navigator.vibrate?.(60); } catch { /* Optional feedback. */ }
    void Promise.resolve().then(() => callback.current(code)).catch(() => {
      if (alive.current) setError('Barcode terbaca, tetapi barang belum berhasil diproses. Tutup pemindai dan periksa koneksi.');
    });
  }

  function startCamera(nextFacing = facing) {
    if (busy.current || !alive.current) return;
    setError(''); setFeedback(''); detected.current = false;
    if (!window.isSecureContext) { setError('Kamera membutuhkan HTTPS. Buka POS melalui domain HTTPS yang biasa digunakan.'); return; }
    if (!navigator.mediaDevices?.getUserMedia) { setError('Akses kamera tidak tersedia pada browser ini. Gunakan foto barcode sebagai alternatif.'); return; }
    busy.current = true; setState('starting'); setTorch(false); setTorchAvailable(false);
    const active = getResource();
    // A tap starts one stream; no automatic permission request on mount.
    const run = async () => {
      if (active.scanner.isScanning) await stop(active);
      if (active.disposed) return;
      await active.scanner.start({ facingMode: { ideal: nextFacing } }, {
        fps: 12,
        qrbox: (width, height) => ({ width: Math.max(50, Math.min(280, width - 24)), height: Math.max(50, Math.min(160, height - 24)) }),
      }, accept, () => {});
      if (active.disposed) return;
      setState('scanning');
      if (detected.current) { try { active.scanner.pause(); } catch {} }
      try { setTorchAvailable(Boolean((active.scanner.getRunningTrackCapabilities() as MediaTrackCapabilities & { torch?: boolean }).torch)); } catch {}
    };
    active.pending = run().catch(caught => {
      if (!active.disposed) { setState('idle'); setError(cameraErrorMessage(caught)); }
    }).finally(() => { busy.current = false; active.pending = null; });
  }

  function scanPhoto(photo: File) {
    if (busy.current || !alive.current) return;
    busy.current = true; detected.current = false; setFeedback(''); setError(''); setState('photo'); setTorch(false);
    const active = getResource();
    active.pending = (async () => {
      await stop(active);
      if (active.disposed) return;
      const result = await active.scanner.scanFile(photo, true);
      if (!active.disposed) accept(result);
    })().catch(() => {
      if (!active.disposed) setError('Barcode tidak terbaca pada foto. Coba foto yang lebih terang dan pastikan seluruh barcode terlihat.');
    }).finally(() => { busy.current = false; active.pending = null; if (!active.disposed) setState('idle'); });
  }

  async function toggleTorch() {
    if (busy.current || !resource.current?.scanner.isScanning) return;
    try {
      await resource.current.scanner.applyVideoConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      if (alive.current) setTorch(!torch);
    } catch { setError('Senter tidak tersedia pada kamera ini.'); }
  }

  const pending = state === 'starting' || state === 'photo';
  return <dialog ref={dialog} className="camera-dialog" aria-labelledby="camera-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2 id="camera-title">Scan barcode</h2><button type="button" aria-label="Tutup pemindai" onClick={onClose}><X size={22} /></button></header>
    <p>Arahkan kamera ke barcode barang. Setelah terbaca, tekan “Scan lagi” untuk barang berikutnya.</p>
    <div ref={mount} className="camera-view" />
    <div aria-live="polite" className="camera-status">
      {pending && <p>{state === 'starting' ? permissionCopy.waiting : 'Membaca foto…'}</p>}
      {error && <div role="alert"><p>{error}</p>{/izin/i.test(error) && <p>{permissionCopy.denied}</p>}</div>}
      {feedback && <p>Barcode terbaca: <strong>{feedback}</strong></p>}
    </div>
    <div className="camera-actions">
      {state !== 'scanning' && <button type="button" className="camera-primary" disabled={pending} onClick={() => startCamera()}><Camera size={19} />{error ? 'Coba kamera lagi' : 'Buka kamera'}</button>}
      {feedback && state === 'scanning' && <button type="button" className="camera-primary" onClick={() => { detected.current = false; setFeedback(''); setError(''); resource.current?.scanner.resume(); }}><RefreshCw size={19} /> Scan lagi</button>}
      <button type="button" disabled={pending} onClick={() => file.current?.click()}><ImageIcon size={19} />Foto barcode</button>
      <button type="button" disabled={pending} onClick={() => { const next = facing === 'environment' ? 'user' : 'environment'; setFacing(next); startCamera(next); }}><RefreshCw size={19} />Ganti kamera</button>
      {torchAvailable && state === 'scanning' && <button type="button" aria-pressed={torch} onClick={() => void toggleTorch()}><Zap size={19} />Senter {torch ? 'aktif' : 'mati'}</button>}
    </div>
    <input ref={file} type="file" accept="image/*" capture="environment" className="hidden" onChange={event => { const photo = event.target.files?.[0]; event.target.value = ''; if (photo) scanPhoto(photo); }} />
    <button className="camera-manual" onClick={onClose}>Tutup dan ketik barcode</button>
  </dialog>;
}
