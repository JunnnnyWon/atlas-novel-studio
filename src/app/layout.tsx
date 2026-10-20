import type { Metadata, Viewport } from "next";
import { Providers } from "@/components/atlas2/Providers";
import { STUDIO_THEME_KEY } from "@/lib/atlas2/studio-copy";
import "./globals.css";
import "./styles/import.css";
import "./styles/projects.css";
import "./styles/studio.css";
import "./styles/editor.css";
import "./styles/panels.css";
import "./styles/landing.css";
import "./styles/analytics.css";

export const metadata: Metadata = {
  title: "ATLAS. 쓴 문장이 기준이 된다",
  description: "자료에 없는 설정은 만들지 않습니다. 원고와 기획을 근거로 집필, 점검, 제출까지 이어가는 창작 작업실.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f5f1" },
    { media: "(prefers-color-scheme: dark)", color: "#111514" },
  ],
};

/* Runs before first paint so every route reads the same theme from <html>. */
const THEME_BOOT = `try{var t=localStorage.getItem(${JSON.stringify(STUDIO_THEME_KEY)});document.documentElement.dataset.theme=t==="dark"?"dark":"light"}catch(e){document.documentElement.dataset.theme="light"}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Noto+Serif+KR:wght@400;500;600&family=Space+Grotesk:wght@600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
