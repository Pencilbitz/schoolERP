"use client"

import * as React from "react"
import { ScrollArea as ScrollAreaPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

function ScrollArea({
  className,
  children,
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Root>) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={cn("relative", className)}
      {...props}
    >
      {/* `[&>div]:block!` is not cosmetic. Radix wraps the children in a div it
          styles inline as `min-width:100%; display:table`, so that content wider
          than the viewport can be scrolled to horizontally. A table box sizes to
          its content, which means every width constraint inside it — `truncate`,
          `min-w-0`, `w-full`, a two-column grid — is measured against the text
          rather than against the panel: a menu row with a description grew to
          474px inside a 270px panel, the ellipsis never appeared, and the tail
          of every label sat outside the rounded edge.

          This component renders a vertical scrollbar and only a vertical one, so
          horizontal overflow here is content nobody can reach with anything but
          a trackpad swipe. Making the wrapper a block ties it to the viewport's
          width, which is what every caller already assumes. It has to be
          `!important`: the display it is overriding is an inline style. */}
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        // `relative` keeps absolutely positioned children (the hidden input
        // Radix puts beside each checkbox in a form) inside the scroller. Without
        // it they escape the clip and add blank space to whatever holds the list.
        // `max-h-[inherit]` is what lets a caller cap the root with `max-h-*`:
        // `size-full` cannot resolve against a max-height, so without it the
        // viewport grew to its content and spilled out of the panel.
        className="relative size-full max-h-[inherit] rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-1 [&>div]:block!"
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  )
}

function ScrollBar({
  className,
  orientation = "vertical",
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>) {
  return (
    <ScrollAreaPrimitive.ScrollAreaScrollbar
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      className={cn(
        "flex touch-none p-px transition-colors select-none",
        orientation === "vertical" &&
          "h-full w-2.5 border-l border-l-transparent",
        orientation === "horizontal" &&
          "h-2.5 flex-col border-t border-t-transparent",
        className
      )}
      {...props}
    >
      <ScrollAreaPrimitive.ScrollAreaThumb
        data-slot="scroll-area-thumb"
        className="relative flex-1 rounded-full bg-border"
      />
    </ScrollAreaPrimitive.ScrollAreaScrollbar>
  )
}

export { ScrollArea, ScrollBar }
