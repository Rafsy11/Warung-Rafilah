import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "./pos-workspace.css";
import { PwaRegistration } from '@/components/pwa/PwaRegistration';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { StoreSettingsProvider } from '@/components/providers/StoreSettingsProvider';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["600", "700"],
  variable: "--font-jakarta",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#070709" },
    { media: "(prefers-color-scheme: light)", color: "#070709" },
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
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const savedTheme = localStorage.getItem('theme');
                const meta = document.querySelector('meta[name="color-scheme"]');
                if (savedTheme === 'light') {
                  document.documentElement.classList.remove('dark');
                  if (meta) meta.setAttribute('content', 'light');
                } else {
                  document.documentElement.classList.add('dark');
                  if (meta) meta.setAttribute('content', 'dark');
                }
              } catch (_) {}
            `,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <PwaRegistration>
          <ToastProvider>
            <StoreSettingsProvider>{children}</StoreSettingsProvider>
          </ToastProvider>
        </PwaRegistration>
      </body>
    </html>
  );
}
