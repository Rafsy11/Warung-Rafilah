import { useEffect, useRef } from 'react';

type HotkeysConfig = {
  onScan?:   (barcode: string) => void;
  onF1:      () => void;
  onF2?:     () => void;
  onF4?:     () => void;
  onF6?:     () => void;
  onF7?:     () => void;
  onF8?:     () => void;
  onF9?:     () => void;
  onF10?:    () => void;
  onEscape?: () => void;
  onAlt1?:   () => void;
  onAlt2?:   () => void;
  onAlt3?:   () => void;
  onAlt4?:   () => void;
  onAltA?:   () => void;
  onAltC?:   () => void;
  onAltN?:   () => void;
  onAltP?:   () => void;
  onAsterisk?: () => void;
};

/**
 * Mengubah nilai input secara programmatik dengan memicu pembaruan state internal React.
 */
function setInputValueReact(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  if (setter) {
    setter.call(input, value);
  } else {
    input.value = value;
  }
  const event = new Event('input', { bubbles: true });
  input.dispatchEvent(event);
}

const MIN_SCANNER_BARCODE_LENGTH = 4;
const SCANNER_KEY_INTERVAL_MS = 35;
const SCANNER_RESET_TIMEOUT_MS = 50;

export function useGlobalHotkeys(config: HotkeysConfig) {
  const configRef = useRef<HotkeysConfig>(config);
  useEffect(() => {
    configRef.current = config;
  }, [config]);

  const bufferRef = useRef<string>('');
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  
  // State pelacakan interval untuk mendeteksi scanner
  const lastKeyTimeRef = useRef<number>(0);
  const lastCharRef = useRef<string>('');
  const lastInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const isScanningRef = useRef<boolean>(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;

      const cfg = configRef.current;
      const activeElement = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
      const isInputFocused = Boolean(
        activeElement && (activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA')
      );
      const isBlockingModalOpen = Boolean(
        document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
      );

      // Saat modal aktif, hanya izinkan Escape agar shortcut global / scanner tidak membajak modal.
      if (isBlockingModalOpen && e.key !== 'Escape') {
        return;
      }

      const now = performance.now();
      const interval = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      // Ambang batas kecepatan pengetikan scanner (35 milidetik)
      const isRapid = interval < SCANNER_KEY_INTERVAL_MS;

      switch (e.key) {
        case 'F1':
          e.preventDefault();
          cfg.onF1();
          return;
        case 'F2':
          if (cfg.onF2) {
            e.preventDefault();
            cfg.onF2();
          }
          return;
        case 'F4':
          if (cfg.onF4) {
            e.preventDefault();
            cfg.onF4();
          }
          return;

        case 'F6':
          if (cfg.onF6) {
            e.preventDefault();
            cfg.onF6();
          }
          return;
        case 'F7':
          if (cfg.onF7) {
            e.preventDefault();
            cfg.onF7();
          }
          return;
        case 'F8':
          if (cfg.onF8) {
            e.preventDefault();
            cfg.onF8();
          }
          return;
        case 'F9':
          if (cfg.onF9) {
            e.preventDefault();
            cfg.onF9();
          }
          return;
        case 'F10':
          if (cfg.onF10) {
            e.preventDefault();
            cfg.onF10();
          }
          return;
        case '*':
          // Buka laci hanya jika tidak sedang mengetik di input field
          if (!isInputFocused && cfg.onAsterisk) {
            e.preventDefault();
            cfg.onAsterisk();
            return;
          }
          break;
        case 'Escape': {
          if (activeElement?.getAttribute('data-local-escape') === 'true') {
            return;
          }
          const openHeaderMenu = document.querySelector(
            '[data-header-menu-open="true"], :popover-open:not(.toast-region)'
          );
          if (openHeaderMenu) {
            e.preventDefault();
            window.dispatchEvent(new CustomEvent('pos-close-header-menus'));
            return;
          }
          if (isBlockingModalOpen) {
            return;
          }
          if (cfg.onEscape) {
            e.preventDefault();
            cfg.onEscape();
          }
          return;
        }
      }

      // Handle Alt + combinations
      if (e.altKey) {
        if (e.key === '1' && cfg.onAlt1) {
          e.preventDefault();
          cfg.onAlt1();
          return;
        }
        if (e.key === '2' && cfg.onAlt2) {
          e.preventDefault();
          cfg.onAlt2();
          return;
        }
        if (e.key === '3' && cfg.onAlt3) {
          e.preventDefault();
          cfg.onAlt3();
          return;
        }
        if (e.key === '4' && cfg.onAlt4) {
          e.preventDefault();
          cfg.onAlt4();
          return;
        }
        if ((e.key === 'a' || e.key === 'A') && cfg.onAltA) {
          e.preventDefault();
          cfg.onAltA();
          return;
        }
        if ((e.key === 'c' || e.key === 'C') && cfg.onAltC) {
          e.preventDefault();
          cfg.onAltC();
          return;
        }
        if ((e.key === 'n' || e.key === 'N') && cfg.onAltN) {
          e.preventDefault();
          cfg.onAltN();
          return;
        }
        if ((e.key === 'p' || e.key === 'P') && cfg.onAltP) {
          e.preventDefault();
          cfg.onAltP();
          return;
        }
      }

      // Intersepsi pengetikan scanner vs manusia
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (isInputFocused) {
          const inputEl = activeElement as HTMLInputElement;
          const isNumericOrPassword =
            inputEl.type === 'number' ||
            inputEl.type === 'password' ||
            inputEl.inputMode === 'numeric' ||
            inputEl.inputMode === 'decimal';
          if (isRapid && !isNumericOrPassword) {
            // Kumpulkan kandidat burst cepat tanpa langsung menghapus karakter pada 2 ketukan pertama.
            const nextBuffer = isScanningRef.current
              ? bufferRef.current + e.key
              : lastCharRef.current + e.key;
            bufferRef.current = nextBuffer;

            if (nextBuffer.length >= MIN_SCANNER_BARCODE_LENGTH) {
              e.preventDefault();
              if (!isScanningRef.current) {
                isScanningRef.current = true;
                const prefix = nextBuffer.slice(0, -1);
                const targetInput = lastInputRef.current;
                if (targetInput && targetInput === activeElement && prefix) {
                  const val = targetInput.value;
                  if (val.endsWith(prefix)) {
                    setInputValueReact(targetInput, val.slice(0, -prefix.length));
                  }
                }
              }
            } else {
              lastInputRef.current = activeElement;
            }
          } else {
            // Pengetikan manual manusia (lambat) atau input angka/password
            isScanningRef.current = false;
            bufferRef.current = '';

            // Catat karakter ini sebagai kandidat karakter awal pemindaian scanner
            lastCharRef.current = e.key;
            lastInputRef.current = activeElement;
          }
        } else {
          // Input sedang tidak fokus, kumpulkan langsung ke buffer scanner
          bufferRef.current += e.key;
          isScanningRef.current = true;
        }

        // Reset buffer jika terputus/berhenti mengetik (di atas 50ms berarti bukan scanner)
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
        }
        timeoutRef.current = setTimeout(() => {
          bufferRef.current = '';
          isScanningRef.current = false;
          lastCharRef.current = '';
          lastInputRef.current = null;
        }, SCANNER_RESET_TIMEOUT_MS);

        return;
      }

      // Intersepsi tombol Enter dari Scanner vs Manusia
      if (e.key === 'Enter') {
        if (
          isScanningRef.current &&
          cfg.onScan &&
          bufferRef.current.length >= MIN_SCANNER_BARCODE_LENGTH
        ) {
          e.preventDefault();
          e.stopPropagation();
          cfg.onScan(bufferRef.current);
          bufferRef.current = '';
          isScanningRef.current = false;
          return;
        }
      }
    };

    // Daftarkan event listener di capture phase (true) untuk mendahului element input browser
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);
}
