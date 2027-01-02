"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  retry,
  reset,
}: {
  error: unknown;
  retry?: () => void;
  reset?: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled global error:", error);
  }, [error]);

  const handleRetry = () => {
    const recover = retry ?? reset;
    if (recover) recover();
    else window.location.reload();
  };

  return (
    <html lang="th">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>เกิดข้อผิดพลาด | ScanSip</title>
      </head>
      <body
        style={{
          boxSizing: "border-box",
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "1rem",
          backgroundColor: "#f4ecdf",
          color: "#2b1d12",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <main
          id="main-content"
          style={{
            boxSizing: "border-box",
            maxWidth: "28rem",
            width: "100%",
            backgroundColor: "#fffaf2",
            border: "1px solid #d8c6ad",
            padding: "2rem",
            textAlign: "center",
            boxShadow: "6px 8px 0 #e2d2bb",
          }}
        >
          <h1 style={{ fontSize: "1.5rem", fontWeight: 700, margin: "0 0 0.75rem" }}>
            ระบบขัดข้องชั่วคราว
          </h1>
          <p style={{ fontSize: "0.95rem", lineHeight: 1.6, color: "#5a4636", margin: "0 0 1.5rem" }}>
            ไม่สามารถโหลดหน้าเว็บได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง
          </p>
          <button
            type="button"
            onClick={handleRetry}
            style={{
              minHeight: "44px",
              padding: "0 1.25rem",
              borderRadius: "0.5rem",
              border: "none",
              backgroundColor: "#2b1d12",
              color: "#f4ecdf",
              fontSize: "0.95rem",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            ลองโหลดใหม่
          </button>
        </main>
      </body>
    </html>
  );
}
