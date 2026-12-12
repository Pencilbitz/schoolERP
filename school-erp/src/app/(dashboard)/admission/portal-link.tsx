'use client';

import { Check, Copy, Download, ExternalLink, QrCode } from '@/components/icon-set';
import QRCode from 'qrcode';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

/**
 * The address a parent types, and the square they scan instead.
 *
 * ── Why this is on the hub and not only in settings ───────────────────────
 * The link was reachable, in the sense that a determined administrator could
 * reconstruct it from the rewrite rules. Nobody did. A school ran the online
 * form for a season and handed out a hand-typed `/apply/s/DEMO01` off the
 * developer's screenshot, because the screen that says "Online admission is
 * open" never said WHERE. The two facts belong in one sentence.
 *
 * ── Why a QR rather than a barcode ────────────────────────────────────────
 * The ask was for a barcode and this is the honest reading of it. `jsbarcode`
 * is already here and would happily render a CODE128 of the URL — sixty-odd
 * characters comes out roughly a metre wide at scannable density, and no phone
 * camera reads CODE128 into a browser anyway. CODE128 is for the inventory
 * scanner gun; a QR is what a parent points a phone at from a banner, and it
 * is the only one of the two that carries a URL a phone will then open.
 */

/** Big enough to survive being printed on a banner and photographed. */
const DOWNLOAD_PX = 1024;

export function PortalLink({
  url,
  /** False when the form is switched off, expired, or has no session behind it. */
  live,
  schoolName,
}: {
  url: string;
  live: boolean;
  schoolName: string;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      // Long enough to be seen, short enough that the button is not stuck
      // saying "Copied" when somebody comes back to it a minute later.
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access is refused over plain HTTP and in some locked-down
      // browsers. The URL is on screen and selectable either way, so this is
      // worth a sentence rather than a silence.
      toast.error('Your browser would not let the page copy. Select the address and copy it.');
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {/* Selectable text, not a button that hides it. Somebody reading this
            aloud down a telephone needs the characters, and somebody checking
            a printed banner against it needs to compare them. */}
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            'inline-flex min-w-0 items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1',
            'font-mono text-xs break-all text-foreground underline-offset-4 hover:underline',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          )}
          title="Open the public admission form in a new tab"
        >
          <span className="truncate">{url}</span>
          <ExternalLink className="size-3 shrink-0 opacity-60" aria-hidden />
        </a>

        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={copy}
          aria-label="Copy the admission form address"
        >
          {copied ? (
            <Check className="size-3.5 text-success-strong" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
          {copied ? 'Copied' : 'Copy'}
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={() => setOpen(true)}
        >
          <QrCode className="size-3.5" aria-hidden /> QR code
        </Button>
      </div>

      <QrDialog
        open={open}
        onOpenChange={setOpen}
        url={url}
        live={live}
        schoolName={schoolName}
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */

function QrDialog({
  open,
  onOpenChange,
  url,
  live,
  schoolName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string;
  live: boolean;
  schoolName: string;
}) {
  /**
   * Drawn by a ref callback rather than an effect.
   *
   * The effect version shipped blank. `QrDialog` renders its `<Dialog>` on
   * every render and Radix only mounts the content — through a portal, behind
   * its presence machinery — once `open` turns true, so the effect keyed on
   * `[open, url]` fired while the ref was still null. It returned early, and
   * because neither dependency changed again it never ran a second time: a
   * white square where the QR code should be, with nothing in the console.
   *
   * A ref callback cannot get this wrong. It runs exactly when the element
   * attaches, whenever that turns out to be, and again on every reopen.
   *
   * Drawn at screen size here and generated again at print size only when
   * somebody actually downloads it — a 1024px canvas scaled to 208 by CSS is
   * four times the pixels for a preview nobody prints.
   */
  const drawInto = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return;
      QRCode.toCanvas(canvas, url, {
        width: 208,
        // One module of quiet zone is the minimum a scanner tolerates; two is
        // what survives being cropped by whoever puts this into a poster.
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' },
      }).catch(() => {
        toast.error('The address could not be turned into a QR code.');
      });
    },
    [url],
  );

  async function download() {
    try {
      /**
       * `H` — the highest error correction the format has.
       *
       * A QR on a school noticeboard gets a drawing pin through it, rain, and
       * a photograph taken at an angle from four metres away. `H` recovers
       * from about a third of the code being unreadable and costs nothing but
       * a slightly denser square, which at 1024px is invisible.
       */
      const dataUrl = await QRCode.toDataURL(url, {
        width: DOWNLOAD_PX,
        margin: 2,
        errorCorrectionLevel: 'H',
        color: { dark: '#000000', light: '#ffffff' },
      });

      // Same shape as `downloadCsv`, minus the object URL — a data: href needs
      // no revoking.
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `${slug(schoolName)}-admission-qr.png`;
      link.click();
    } catch {
      toast.error('The QR code could not be saved.');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Admission form QR code</DialogTitle>
          <DialogDescription>
            Point a phone camera at it to open the admission form. Print it on a banner, a
            prospectus or the school gate.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-3">
          <div className="rounded-xl border border-border bg-white p-4">
            <canvas
              ref={drawInto}
              role="img"
              aria-label={`QR code for ${url}`}
              className="block"
            />
          </div>
          <p className="max-w-full font-mono text-[0.7rem] break-all text-muted-foreground">
            {url}
          </p>
        </div>

        {/*
          Said here rather than only on the hub behind the dialog, because this
          is the moment the code becomes a thousand printed copies. A QR leading
          to a closed form is not a bug anybody notices until a parent scans it.
        */}
        {!live && (
          <p className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
            Online admission is not open at the moment, so this code currently leads to a closed
            form. It will start working the moment the form is published — the address does not
            change, so anything already printed stays valid.
          </p>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={download}>
            <Download className="size-4" aria-hidden /> Download PNG
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A school's name as something a filesystem will accept. */
function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'school'
  );
}
