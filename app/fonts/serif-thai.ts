import localFont from "next/font/local";

// Display serif for the "paper menu" look (home, owner login, dashboard headings). Exposed as --font-serif-thai.
export const notoSerifThai = localFont({
  src: "./noto-serif-thai/NotoSerifThai-Variable.woff2",
  weight: "100 900",
  variable: "--font-serif-thai",
  preload: false,
  display: "swap",
});
