"use client"

import * as React from "react"
import { XIcon } from "@/components/icon-set"
import { Dialog as DialogPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

/**
 * The colour a dialog's header band is painted in (see `.dialog-band` in
 * globals.css). `brand` follows the school's theme; the status tones are fixed
 * hues. `plain` is the old unbanded header, for the rare popup whose head is
 * not a head — a picker whose first row IS the content, a full-bleed preview.
 */
type DialogTone = "brand" | "info" | "warning" | "destructive" | "plain"

/**
 * What the header needs to know about the panel it sits in. The ✕ lives in the
 * band when there is one — white on colour, and pinned with the band while the
 * body scrolls — so the header has to know whether the panel wants a ✕ at all.
 */
const DialogChromeContext = React.createContext<{ showCloseButton: boolean }>({
  showCloseButton: false,
})

/**
 * The icon a header falls back to when its caller names none.
 *
 * The reference design's tile shows the SUBJECT — a route glyph on "Add New
 * Route" — and two hundred and seventy headers were written before there was a
 * tile to fill. Rather than guess an icon for each, the authenticated shell
 * provides the icon of the screen the popup was opened from (its menu row's
 * own glyph; see `ScreenDialogIcon`), so a popup on Transport › Routes wears
 * the route glyph and one on Fees › Ledgers the ledger's — the same mark the
 * reader just clicked in the menu to get here. A header that passes `icon`
 * wins; `icon={null}` asks for no tile at all.
 */
/**
 * Any icon component that takes a className — a Lucide glyph (`Bus`), or one
 * of the app's own icon maps (`MODULE_ICONS[area]`), which are typed this way.
 */
type IconComponent = React.ComponentType<{ className?: string }>

const DialogIconContext = React.createContext<IconComponent | null>(null)

function DialogIconProvider({
  icon,
  children,
}: {
  icon: IconComponent | null
  children: React.ReactNode
}) {
  return <DialogIconContext.Provider value={icon}>{children}</DialogIconContext.Provider>
}

type BandIconProp = IconComponent | React.ReactElement | null

/** The caller's icon, else the screen's; `null` from the caller means none. */
function useBandIcon(icon: BandIconProp | undefined) {
  const fallback = React.useContext(DialogIconContext)
  return icon === undefined ? fallback : icon
}

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogChromeContext.Provider value={{ showCloseButton }}>
        <DialogPrimitive.Content
          data-slot="dialog-content"
          className={cn(
            "group/dialog fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-card border border-card-border bg-card p-6 shadow-xl duration-200 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 sm:max-w-lg",
            /*
             * A dialog may not grow taller than the window.
             *
             * This is `fixed` and centred by `translate-y-[-50%]`, so a panel
             * taller than the viewport hangs off BOTH ends and neither end can be
             * reached: the page behind it does not scroll a fixed child, and
             * without an overflow of its own there is nothing here to scroll
             * either. Measured on the parent-login dialog 2026-09-05 — 1040px of
             * content in a 900px window, sitting at top:-70, which cut off the
             * title AND put the "Create logins" button 70px below the bottom of
             * the screen. The dialog was not merely ugly, it could not be used.
             *
             * Roughly twenty dialogs had already discovered this one at a time
             * and pasted their own `max-h-[90vh] overflow-y-auto`; two hundred
             * more had not, and were one long label away from the same trap. The
             * default belongs here.
             *
             * `dvh`, not `vh`: on a phone `vh` is the address-bar-less height, so
             * a `90vh` dialog is taller than what the browser is actually showing.
             * And it stays overridable — `cn` is tailwind-merge, so a caller
             * passing `max-h-[92vh]` or `overflow-hidden` (the flex-column
             * dialogs that scroll an inner body instead) still wins.
             */
            "max-h-[calc(100dvh-2rem)] overflow-y-auto",
            /*
             * How far the header and footer bands reach past the panel's
             * padding to touch its edges. It is the padding, so it has to
             * follow the padding: the ~35 dialogs that pass `p-0` lay out
             * their own full-bleed columns and already put the band at the
             * edge, so for them the reach is nothing. Keyed on the class the
             * caller actually passed rather than a prop, so none of those
             * thirty-five had to change to keep working.
             */
            "[--dialog-inset:1.5rem] [&.p-0]:[--dialog-inset:0px]",
            className
          )}
          {...props}
        >
          {children}
          {showCloseButton && (
            <DialogPrimitive.Close
              data-slot="dialog-close"
              className={cn(
                "absolute top-4 right-4 rounded-xs opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
                // A banded header draws its own ✕, in its own ink, pinned with it.
                "group-has-data-[slot=dialog-header-close]/dialog:hidden"
              )}
            >
              <XIcon />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </DialogChromeContext.Provider>
    </DialogPortal>
  )
}

/**
 * Classes that make a header a band. Shared with `AlertDialogHeader` and
 * `SheetHeader`, so a confirmation, a drawer and a form all wear the same
 * head and only the tone tells them apart.
 */
const bandClasses = [
  "dialog-band relative text-left",
  /*
   * The band owns the colour of what it holds. Callers wrote their titles for
   * a white panel — `text-primary` icons, `text-muted-foreground` asides,
   * `text-foreground` names in bold — and on the band every one of those is
   * green-on-green or grey-on-green. A descendant rule outranks the caller's
   * single class, so all of them take the band's ink without 200 edits. A
   * Badge keeps its own colours: it carries its own ground, so it reads.
   */
  "[&_:is([data-slot$=dialog-title],[data-slot=sheet-title])]:text-(--band-ink)",
  "[&_:is([data-slot$=dialog-description],[data-slot=sheet-description])]:text-(--band-ink-soft)",
  "[&_:is([data-slot$=dialog-title],[data-slot$=dialog-description],[data-slot=sheet-title],[data-slot=sheet-description])_:is(svg,strong,b,em,a,p,span:not([data-slot=badge]))]:text-inherit",
]

/** The frosted square the header's icon sits in. */
function BandIcon({ icon }: { icon: IconComponent | React.ReactElement }) {
  return (
    <span
      data-slot="dialog-header-icon"
      aria-hidden
      className="dialog-band-tile grid size-10 shrink-0 place-items-center rounded-xl [&_svg:not([class*='size-'])]:size-5"
    >
      {React.isValidElement(icon)
        ? icon
        : React.createElement(icon as IconComponent)}
    </span>
  )
}

/**
 * The head of a popup: a coloured band with the title, the line under it, an
 * optional icon in a frosted tile, and the ✕.
 *
 *   <DialogHeader icon={RouteIcon}>
 *     <DialogTitle>Add New Route</DialogTitle>
 *     <DialogDescription>Define route details and set up its stops.</DialogDescription>
 *   </DialogHeader>
 *
 * It reaches to the panel's edges and sticks to the top while the body
 * scrolls, so a long form keeps its name and its ✕ in view. Pass
 * `tone="destructive"` / `"warning"` / `"info"` to say what kind of popup it
 * is, or `tone="plain"` for the old unbanded heading.
 */
function DialogHeader({
  className,
  tone = "brand",
  icon,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  tone?: DialogTone
  /** A Lucide icon (`icon={Bus}`) or any element; drawn in the band's tile. */
  icon?: BandIconProp
}) {
  const { showCloseButton } = React.useContext(DialogChromeContext)
  const shownIcon = useBandIcon(icon)

  if (tone === "plain") {
    return (
      <div
        data-slot="dialog-header"
        className={cn(
          "flex flex-col gap-2 text-center sm:text-left",
          className
        )}
        {...props}
      >
        {children}
      </div>
    )
  }

  return (
    <div
      data-slot="dialog-header"
      data-tone={tone}
      className={cn(
        bandClasses,
        /*
         * Pinned, and pulled out over the panel's padding to its edges.
         *
         * Pinned at MINUS the padding, not at `top-0`: a sticky box sticks to
         * its scroller's content edge, inside the padding, so `top-0` parked
         * the band 24px down with a white strip above it and the first field
         * underneath it. The footer has the same offset at the bottom.
         *
         * The breathing room under it is a fraction of that padding rather
         * than a fixed `mb-1`, so in a `p-0` dialog — whose body sits flush
         * against the band by design — it comes to nothing as well.
         */
        "sticky -top-(--dialog-inset) z-10 -mx-(--dialog-inset) -mt-(--dialog-inset) mb-[calc(var(--dialog-inset)/6)] flex items-center gap-3.5 px-6 py-5",
        showCloseButton && "pr-14",
        className
      )}
      {...props}
    >
      {shownIcon && <BandIcon icon={shownIcon} />}
      <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
      {showCloseButton && (
        <DialogPrimitive.Close
          data-slot="dialog-header-close"
          className="absolute top-3.5 right-3.5 grid size-8 place-items-center rounded-lg text-(--band-ink) opacity-80 transition-[opacity,background-color] outline-none hover:bg-white/15 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white/70 disabled:pointer-events-none"
        >
          <XIcon className="size-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

/**
 * Classes that make a footer the panel's bottom band. The ground is mixed
 * rather than `bg-muted/40` because the band is sticky — a translucent one
 * would show the form scrolling underneath it.
 */
const footerBandClasses = [
  "border-t border-border/70 bg-[color-mix(in_oklab,var(--muted)_55%,var(--card))] px-6 py-4",
  /*
   * The two buttons in the reference design are pills; every footer's are
   * now. Matched by slot, not by `button`, because a Radix checkbox in a
   * footer ("Don't ask again") is also a <button> and must stay a square.
   * Icon buttons keep their shape and link-buttons stay text.
   */
  "[&_:is([data-slot=button],[data-slot=alert-dialog-action],[data-slot=alert-dialog-cancel]):not([data-size^=icon],[data-variant=link])]:rounded-xl",
  "[&_:is([data-slot=button],[data-slot=alert-dialog-action],[data-slot=alert-dialog-cancel]):not([data-size^=icon],[data-variant=link])]:px-5",
  "[&_:is([data-slot=button],[data-slot=alert-dialog-action],[data-slot=alert-dialog-cancel]):not([data-size^=icon],[data-variant=link])]:font-semibold",
]

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        footerBandClasses,
        "sticky -bottom-(--dialog-inset) z-10 -mx-(--dialog-inset) -mb-(--dialog-inset) mt-[calc(var(--dialog-inset)/3)] flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "text-lg leading-tight font-semibold",
        // In a band: the reference's bolder, slightly smaller title.
        "in-data-tone:text-base in-data-tone:font-bold in-data-tone:tracking-tight",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground",
        "in-data-tone:text-[0.8125rem] in-data-tone:leading-snug",
        className
      )}
      {...props}
    />
  )
}

/**
 * A titled group inside a popup's body — the "ROUTE STOPS SEQUENCE" block in
 * the reference: a small-caps heading, an optional line of help under it, an
 * optional count or action on the right, and a hairline above that separates
 * it from the group before.
 */
function DialogSection({
  title,
  description,
  aside,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  title: React.ReactNode
  description?: React.ReactNode
  aside?: React.ReactNode
}) {
  return (
    <section
      data-slot="dialog-section"
      className={cn(
        "space-y-3 border-t border-border/70 pt-4 first:border-t-0 first:pt-0",
        className
      )}
      {...props}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-xs font-bold tracking-wider text-muted-foreground uppercase">
            {title}
          </h4>
          {description && (
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {aside && <div className="shrink-0">{aside}</div>}
      </div>
      {children}
    </section>
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogSection,
  DialogTitle,
  DialogTrigger,
  BandIcon,
  DialogIconProvider,
  bandClasses,
  footerBandClasses,
  useBandIcon,
  type BandIconProp,
  type DialogTone,
}
