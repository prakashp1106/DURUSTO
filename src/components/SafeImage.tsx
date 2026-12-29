import React, { useEffect, useState } from 'react';
import { Image as ImageIcon, User, Wrench } from 'lucide-react';

export type SafeImageFallback = 'avatar' | 'service' | 'photo';

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
  containerClassName?: string;
  fallbackMode?: SafeImageFallback;
  fallbackLabel?: string;
  width?: number;
  height?: number;
  loading?: 'lazy' | 'eager';
  decoding?: 'async' | 'sync' | 'auto';
  objectPosition?: string;
  showSkeleton?: boolean;
}

export function isSafeImageSrc(raw: string): boolean {
  const value = raw.trim();
  if (!value) return false;
  if (value.startsWith('/') && !value.startsWith('//')) return true;
  if (/^data:image\/(png|jpe?g|webp|gif|avif|bmp|svg\+xml);base64,[a-z0-9+/=\s]+$/i.test(value)) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const SafeImage: React.FC<SafeImageProps> = ({
  src,
  alt,
  className = '',
  containerClassName = '',
  fallbackMode = 'avatar',
  fallbackLabel,
  width,
  height,
  loading = 'lazy',
  decoding = 'async',
  objectPosition,
  showSkeleton = false,
}) => {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [src]);

  const safe = isSafeImageSrc(src);

  if (failed || !safe) {
    const FallbackIcon =
      fallbackMode === 'service' ? Wrench : fallbackMode === 'photo' ? ImageIcon : User;
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-[var(--surface-subtle)] text-[var(--muted)] ${className}`}
        role="img"
        aria-label={alt}
      >
        <FallbackIcon className="h-6 w-6 opacity-60" aria-hidden="true" />
        {fallbackLabel && (
          <span className="max-w-[90%] truncate text-center text-xs font-medium opacity-75">
            {fallbackLabel}
          </span>
        )}
      </div>
    );
  }

  const imgStyle = objectPosition ? { objectPosition } : undefined;

  if (!showSkeleton) {
    return (
      <img
        src={src.trim()}
        alt={alt}
        width={width}
        height={height}
        loading={loading}
        decoding={decoding}
        style={imgStyle}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={className}
      />
    );
  }

  return (
    <div className={`relative overflow-hidden bg-[var(--surface-subtle)] ${containerClassName}`}>
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-[var(--surface-subtle)]"
        />
      )}
      <img
        src={src.trim()}
        alt={alt}
        width={width}
        height={height}
        loading={loading}
        decoding={decoding}
        style={imgStyle}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={`${className} transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  );
};
