'use client';

import { useRef, useState, useCallback } from 'react';
import Webcam from 'react-webcam';
import { Camera, RefreshCw, Check } from '@/components/icon-set';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

interface WebcamCaptureProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCapture: (file: File) => void;
}

export function WebcamCapture({ open, onOpenChange, onCapture }: WebcamCaptureProps) {
  const webcamRef = useRef<Webcam>(null);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);

  const capture = useCallback(() => {
    const image = webcamRef.current?.getScreenshot();
    if (image) {
      setImageSrc(image);
    }
  }, [webcamRef]);

  const handleConfirm = async () => {
    if (!imageSrc) return;
    
    // Convert base64 to File
    const res = await fetch(imageSrc);
    const blob = await res.blob();
    const file = new File([blob], `capture-${Date.now()}.jpg`, { type: 'image/jpeg' });
    
    onCapture(file);
    setImageSrc(null);
    onOpenChange(false);
  };

  const handleRetake = () => {
    setImageSrc(null);
  };

  return (
    <Dialog open={open} onOpenChange={(val) => {
      onOpenChange(val);
      if (!val) {
        setImageSrc(null);
        setHasError(false);
      }
    }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Take Photo</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4">
          <div className="relative overflow-hidden rounded-lg border bg-black w-full aspect-square flex items-center justify-center">
            {imageSrc ? (
              <img src={imageSrc} alt="Captured" className="w-full h-full object-cover" />
            ) : (
              <Webcam
                audio={false}
                ref={webcamRef}
                screenshotFormat="image/jpeg"
                className="w-full h-full object-cover"
                onUserMediaError={(err) => {
                  console.error('Webcam error:', err);
                  setHasError(true);
                }}
              />
            )}
            {hasError && !imageSrc && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-4 bg-black/80 text-white">
                <Camera className="h-10 w-10 text-muted-foreground mb-2 opacity-50" />
                <p className="text-sm font-medium">Camera not available</p>
                <p className="text-xs text-muted-foreground mt-1">Please check your permissions or try uploading a file instead.</p>
              </div>
            )}
          </div>
          <div className="flex justify-center gap-4 w-full">
            {imageSrc ? (
              <>
                <Button variant="outline" onClick={handleRetake} className="flex-1">
                  <RefreshCw className="mr-2 h-4 w-4" />
                  Retake
                </Button>
                <Button onClick={handleConfirm} className="flex-1">
                  <Check className="mr-2 h-4 w-4" />
                  Use Photo
                </Button>
              </>
            ) : (
              <Button onClick={capture} className="w-full">
                <Camera className="mr-2 h-4 w-4" />
                Capture
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
