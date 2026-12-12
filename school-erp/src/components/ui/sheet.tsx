"use client"

import * as React from "react"
import { XIcon } from "@/components/icon-set"
import { Dialog as SheetPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import {
  BandIcon,
  bandClasses,
  footerBandClasses,
  useBandIcon,
  type BandIconProp,
  type DialogTone,
} from "@/components/ui/dialog"

/** Whether the drawer wants a ✕ — which the header band draws, when there is one. */
const SheetChromeContext = React.createContext<{ showCloseButton: boolean }>({
  showCloseButton: false,
})

function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
        className
      )}
      {...props}
    />
  )
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
}) {
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetChromeContext.Provider value={{ showCloseButton }}>
        <SheetPrimitive.Content
          data-slot="sheet-content"
          className={cn(
            "group/sheet fixed z-50 flex flex-col gap-4 border-border bg-card shadow-xl transition ease-in-out data-[state=closed]:animate-out data-[state=closed]:duration-300 data-[state=open]:animate-in data-[state=open]:duration-500",
            side === "right" &&
              "inset-y-0 right-0 h-full w-3/4 border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm",
            side === "left" &&
              "inset-y-0 left-0 h-full w-3/4 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm",
            side === "top" &&
              "inset-x-0 top-0 h-auto border-b data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
            side === "bottom" &&
              "inset-x-0 bottom-0 h-auto border-t data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
            className
          )}
          {...props}
        >
          {children}
          {showCloseButton && (
            <SheetPrimitive.Close className="absolute top-4 right-4 rounded-xs opacity-70 ring-offset-background transition-opacity group-has-data-[slot=sheet-header-close]/sheet:hidden hover:opacity-100 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none data-[state=open]:bg-secondary">
              <XIcon className="size-4" />
              <span className="sr-only">Close</span>
            </SheetPrimitive.Close>
          )}
        </SheetPrimitive.Content>
      </SheetChromeContext.Provider>
    </SheetPortal>
  )
}

/**
 * A drawer's head: the same band a dialog wears (see `DialogHeader`), at the
 * drawer's top edge, pinned while the drawer scrolls, with the ✕ in it.
 * `tone="plain"` for the old unbanded heading.
 */
function SheetHeader({
  className,
  tone = "brand",
  icon,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  tone?: DialogTone
  icon?: BandIconProp
}) {
  const shownIcon = useBandIcon(icon)
  const { showCloseButton } = React.useContext(SheetChromeContext)

  if (tone === "plain") {
    return (
      <div
        data-slot="sheet-header"
        className={cn("flex flex-col gap-1.5 p-4", className)}
        {...props}
      >
        {children}
      </div>
    )
  }

  return (
    <div
      data-slot="sheet-header"
      data-tone={tone}
      className={cn(
        bandClasses,
        "sticky top-0 z-10 flex shrink-0 items-center gap-3.5 px-5 py-4",
        showCloseButton && "pr-14",
        className
      )}
      {...props}
    >
      {shownIcon && <BandIcon icon={shownIcon} />}
      <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
      {showCloseButton && (
        <SheetPrimitive.Close
          data-slot="sheet-header-close"
          className="absolute top-3 right-3 grid size-8 place-items-center rounded-lg text-(--band-ink) opacity-80 transition-[opacity,background-color] outline-none hover:bg-white/15 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <XIcon className="size-4" />
          <span className="sr-only">Close</span>
        </SheetPrimitive.Close>
      )}
    </div>
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn(
        footerBandClasses,
        "sticky bottom-0 z-10 mt-auto flex flex-col gap-2 p-4",
        className
      )}
      {...props}
    />
  )
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn(
        "font-semibold text-foreground",
        "in-data-tone:text-base in-data-tone:font-bold in-data-tone:tracking-tight",
        className
      )}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn(
        "text-sm text-muted-foreground",
        "in-data-tone:text-[0.8125rem] in-data-tone:leading-snug",
        className
      )}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
