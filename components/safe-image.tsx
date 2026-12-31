"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
  sizes?: string;
  priority?: boolean;
  unoptimized?: boolean;
  fallback?: ReactNode;
}

// Next.js Image wrapper with broken-image recovery (`onError` fallback) and automatic `unoptimized`
// handling for local `blob:` preview URLs and short-lived Supabase signed URLs.
export function SafeImage({
  src,
  alt,
  className = "object-cover",
  sizes = "(max-width: 768px) 100vw, 320px",
  priority = false,
  unoptimized = false,
  fallback = null,
}: SafeImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) return <>{fallback}</>;
  const skipOptimizer =
    unoptimized || src.startsWith("blob:") || src.includes("/storage/v1/object/sign/");
  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      priority={priority}
      unoptimized={skipOptimizer}
      className={className}
      onError={() => setFailedSrc(src)}
    />
  );
}
