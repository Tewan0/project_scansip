import localFont from "next/font/local";

// Display serif for the "paper menu" look (home and owner login). Exposed as --font-serif-thai.
export const notoSerifThai = localFont({
  src: "./noto-serif-thai/NotoSerifThai-Variable.ttf",
  weight: "100 900",
  variable: "--font-serif-thai",
  display: "swap",
});
