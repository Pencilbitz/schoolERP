import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Fields are recessed rather than raised: the canvas colour sits inside a
 * hairline, so on a white card the field reads as a slot cut into it. That is
 * the one treatment that works in both themes without a shadow.
 */
const fieldClasses = [
  "w-full min-w-0 rounded-md border border-input bg-background text-foreground",
  "transition-[color,border-color,box-shadow] outline-none",
  "selection:bg-primary selection:text-primary-foreground",
  "placeholder:text-muted-foreground/70",
  "hover:border-input/80",
  "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30",
  "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-60",
  "aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/25",
]

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        fieldClasses,
        "h-9 px-3 py-1 text-base md:text-sm",
        "file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground",
        className
      )}
      suppressHydrationWarning
      {...props}
    />
  )
}

export { Input, fieldClasses }
