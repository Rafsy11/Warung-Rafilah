'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface InstallContextValue {
  installed: boolean;
  promptAvailable: boolean;
  requestInstall(): Promise<boolean>;
}

const InstallContext = createContext<InstallContextValue>({
  installed: false, promptAvailable: false, requestInstall: async () => false,
});

export function usePwaInstall() { return useContext(InstallContext); }

export function PwaRegistration({ children }: { children: ReactNode }) {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const display = window.matchMedia('(display-mode: standalone)');
    const refreshInstalled = () => setInstalled(display.matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    const receivePrompt = (event: Event) => { event.preventDefault(); setPrompt(event as InstallPromptEvent); };
    const didInstall = () => { setInstalled(true); setPrompt(null); };
    refreshInstalled();
    display.addEventListener('change', refreshInstalled);
    window.addEventListener('beforeinstallprompt', receivePrompt);
    window.addEventListener('appinstalled', didInstall);

    if ('serviceWorker' in navigator && window.isSecureContext) {
      if (process.env.NODE_ENV === 'production') {
        void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(error => {
          console.warn('Halaman offline belum tersedia:', error);
        });
      } else {
        void navigator.serviceWorker.getRegistrations().then(registrations => Promise.all(registrations
          .filter(registration => [registration.active, registration.waiting, registration.installing]
            .some(worker => worker && new URL(worker.scriptURL).pathname === '/sw.js'))
          .map(registration => registration.unregister()))).catch(() => {});
      }
    }
    return () => {
      display.removeEventListener('change', refreshInstalled);
      window.removeEventListener('beforeinstallprompt', receivePrompt);
      window.removeEventListener('appinstalled', didInstall);
    };
  }, []);

  const requestInstall = useCallback(async () => {
    if (!prompt) return false;
    setPrompt(null);
    try {
      await prompt.prompt();
      return (await prompt.userChoice).outcome === 'accepted';
    } catch { return false; }
  }, [prompt]);

  return <InstallContext.Provider value={{ installed, promptAvailable: Boolean(prompt), requestInstall }}>{children}</InstallContext.Provider>;
}
