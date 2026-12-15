"use client"

import * as React from "react"
import { Progress as ProgressPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

/**
 * The gauge (VisionBitz, 2026-12-15).
 *
 * A smooth, round-ended bar on a faint track of its own colour, as VisionBitz
 * draws them. `data-keep-line` exempts it from the rule that hides thin
 * full-width bars.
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
        "meter-track relative h-2 w-full overflow-hidden rounded-full bg-primary/12",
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
