"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
  sizes?: string;
  priority?: boolean;
  fallback?: ReactNode;
}

// Next.js Image wrapper with broken-image recovery (`onError` fallback) and automatic `unoptimized`
// handling for local `blob:` preview URLs.
export function SafeImage({
  src,
  alt,
  className = "object-cover",
  sizes = "(max-width: 768px) 100vw, 320px",
  priority = false,
  fallback = null,
}: SafeImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) return <>{fallback}</>;
  const isBlob = src.startsWith("blob:");
  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      priority={priority}
      unoptimized={isBlob}
      className={className}
      onError={() => setFailedSrc(src)}
    />
  );
}
