import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./pos-workspace.css";
import { PwaRegistration } from '@/components/pwa/PwaRegistration';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { StoreSettingsProvider } from '@/components/providers/StoreSettingsProvider';

const plusJakartaSans = localFont({
  src: "./fonts/plus-jakarta-sans-latin.woff2",
  weight: "600 700",
  style: "normal",
  variable: "--font-jakarta",
  display: "swap",
});

const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#070709" },
    { media: "(prefers-color-scheme: light)", color: "#F8FAFC" },
  ],
};

export const metadata: Metadata = {
  title: "Fahinex POS",
  description: "Sistem Point of Sale kasir, kontrol stok, dan operasional UMKM oleh Fahinex",
  applicationName: "Fahinex POS",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.svg?v=2", type: "image/svg+xml" },
      { url: "/logo-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/logo.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Fahinex POS",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="id"
      className={`dark h-full antialiased ${plusJakartaSans.variable} ${inter.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <meta name="color-scheme" content="dark light" />
        <meta name="text-scale" content="scale" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const savedTheme = localStorage.getItem('theme');
                const meta = document.querySelector('meta[name="color-scheme"]');
                const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
                const resolved = savedTheme === 'light'
                  ? 'light'
                  : savedTheme === 'system'
                    ? (prefersDark ? 'dark' : 'light')
                    : 'dark';
                document.documentElement.classList.toggle('dark', resolved === 'dark');
                if (meta) meta.setAttribute('content', savedTheme === 'system' ? 'light dark' : resolved);
              } catch (_) {}
            `,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <noscript>
          <div className="noscript-banner" role="alert">
            Fahinex POS memerlukan JavaScript aktif di browser untuk menjalankan kasir, stok, dan sinkronisasi data.
          </div>
        </noscript>
        <PwaRegistration>
          <ToastProvider>
            <StoreSettingsProvider>{children}</StoreSettingsProvider>
          </ToastProvider>
        </PwaRegistration>
      </body>
    </html>
  );
}
