'use client';

import JsBarcode from 'jsbarcode';
import { useEffect, useRef } from 'react';

/**
 * A real, scannable CODE128 barcode rendered client-side onto a canvas — not
 * a placeholder image. Re-renders whenever the value or display options
 * change, which is what makes the configuration panel's toggles feel live.
 */
export function BarcodePreview({
  value,
  height = 60,
  displayValue = true,
  className,
}: {
  value: string;
  height?: number;
  displayValue?: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current || !value) return;
    try {
      JsBarcode(canvasRef.current, value, {
        format: 'CODE128',
        width: 2,
        height,
        displayValue,
        fontSize: 14,
        margin: 8,
        background: '#ffffff',
        lineColor: '#000000',
      });
    } catch {
      // An invalid value (empty, unsupported character) — leave the canvas blank
      // rather than throwing during render.
    }
  }, [value, height, displayValue]);

  if (!value) return null;

  return <canvas ref={canvasRef} className={className} role="img" aria-label={`Barcode ${value}`} />;
}
