import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./pos-workspace.css";
import { PwaRegistration } from '@/components/pwa/PwaRegistration';

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0f172a",
};

export const metadata: Metadata = {
  title: "Warung Rafilah POS",
  description: "Warung Rafilah POS - Hybrid System",
  applicationName: "Warung POS",
  manifest: "/manifest.json",
  icons: {
    icon: "/logo.png",
    apple: "/logo.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Warung POS",
  },
};


export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <meta name="theme-color" content="#0f172a" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const savedTheme = localStorage.getItem('theme');
                if (savedTheme === 'light') {
                  document.documentElement.classList.remove('dark');
                } else {
                  document.documentElement.classList.add('dark');
                }
              } catch (_) {}

            `,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col"><PwaRegistration>{children}</PwaRegistration></body>
    </html>
  );
}
