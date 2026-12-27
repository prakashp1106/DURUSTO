import React, { useEffect, useState } from 'react';
import { User } from 'lucide-react';

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
}

function isSafeImageSrc(raw: string): boolean {
  const value = raw.trim();
  if (!value) return false;
  if (value.startsWith('/') && !value.startsWith('//')) return true;
  if (/^data:image\/(png|jpe?g|webp|gif|avif|bmp);base64,[a-z0-9+/=\s]+$/i.test(value)) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const SafeImage: React.FC<SafeImageProps> = ({ src, alt, className = '' }) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  const safe = isSafeImageSrc(src);

  if (failed || !safe) {
    return (
      <div
        className={`flex items-center justify-center bg-[var(--surface-subtle)] text-[var(--muted)] ${className}`}
        role="img"
        aria-label={alt}
      >
        <User className="h-6 w-6 opacity-60" />
      </div>
    );
  }

  return (
    <img
      src={src.trim()}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};
