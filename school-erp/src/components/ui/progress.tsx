"use client"

import * as React from "react"
import { Progress as ProgressPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

/**
 * The segmented gauge (2026-12-15).
 *
 * Square-ended and cut into 8px segments by `.meter-track` (globals.css), so
 * a bar reads as a measured quantity — "about three-quarters" — rather than as
 * a decorative stripe. The cuts are a mask, so they show the ground the bar is
 * on. `data-keep-line` exempts it from the rule that hides thin full-width bars.
 */
function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      data-keep-line=""
      className={cn(
        "meter-track relative h-2 w-full overflow-hidden bg-primary/12",
        className
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full w-full flex-1 bg-primary transition-transform duration-500 ease-out"
        style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  )
}

export { Progress }
