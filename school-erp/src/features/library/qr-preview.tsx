'use client';

import QRCode from 'qrcode';
import { useEffect, useRef } from 'react';

/**
 * A real, scannable QR code rendered client-side onto a canvas — the QR
 * counterpart to inventory's `BarcodePreview` (`src/features/inventory/barcode-preview.tsx`),
 * reused directly for the CODE128 half of every label here. Encodes the same
 * value as the barcode (0212) — a QR label is a drop-in alternate for the
 * barcode scan box at Issue/Return, not a link.
 */
export function QrPreview({
  value,
  size = 96,
  className,
}: {
  value: string;
  size?: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current || !value) return;
    QRCode.toCanvas(canvasRef.current, value, {
      width: size,
      margin: 1,
      color: { dark: '#000000', light: '#ffffff' },
    }).catch(() => {
      // An invalid/oversized value — leave the canvas blank rather than throwing during render.
    });
  }, [value, size]);

  if (!value) return null;

  return <canvas ref={canvasRef} className={className} role="img" aria-label={`QR code ${value}`} />;
}
