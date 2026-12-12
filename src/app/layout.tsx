import type { Metadata, Viewport } from "next";
import "./themes.css";
import "./globals.css";
import SW from "./sw";

export const metadata: Metadata = {
  title: "Content Studio",
  description: "Social content planner",
  appleWebApp: { capable: true, title: "Studio", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  // App feel on phones: fill the screen edge to edge, with no pinch or double-tap zoom.
  width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false,
  viewportFit: "cover", themeColor: "#FBFAF7",
};

const FONTS = "https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700;9..40,800&family=Cormorant+Garamond:wght@600;700&family=Montserrat:wght@400;500;600;700&family=Fraunces:opsz,wght@9..144,600;9..144,700&family=Manrope:wght@400;500;600;700;800&display=swap";
// Show the last-used look before the page paints, so it never flashes the wrong colors.
// It also keeps Android's "Install app" offer if it arrives before the page is ready.
const PICK_LOOK = `try{var l=localStorage.getItem("studio-look");if(l)document.documentElement.dataset.look=l}catch(e){}addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__installPrompt=e;dispatchEvent(new Event("installready"))});`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-look="pop" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href={FONTS} />
        <script dangerouslySetInnerHTML={{ __html: PICK_LOOK }} />
      </head>
      <body>{children}<SW /></body>
    </html>
  );
}
