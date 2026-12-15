import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"

/**
 * A status chip, rounded as VisionBitz rounds them (2026-12-15).
 *
 * Badges in an ERP sit inside table rows, forty at a time, and a column of
 * saturated pills is unreadable. So the default treatment is a tinted wash with
 * matching text and a hairline ring — legible at a glance, quiet in bulk. Only
 * `solid` fills, and it is reserved for counts and the one badge on a screen
 * that genuinely needs to shout.
 */
const badgeVariants = cva(
  [
    "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full",
    "px-2 py-0.5 text-xs font-medium whitespace-nowrap",
    "ring-1 ring-inset transition-colors",
    "outline-none focus-visible:ring-2 focus-visible:ring-ring",
    "[&>svg]:pointer-events-none [&>svg]:size-3",
  ],
  {
    variants: {
      variant: {
        default: "bg-primary-subtle text-primary-subtle-foreground ring-primary/20",
        solid:
          "bg-primary text-primary-foreground ring-transparent [a&]:hover:bg-primary-hover",
        secondary: "bg-muted text-muted-foreground ring-border",
        success: "bg-success-subtle text-success-strong ring-success/25",
        warning: "bg-warning-subtle text-warning-foreground ring-warning/40",
        info: "bg-info-subtle text-info-strong ring-info/25",
        destructive: "bg-destructive-subtle text-destructive ring-destructive/25",
        outline:
          "bg-transparent text-foreground ring-border [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost:
          "bg-transparent text-muted-foreground ring-transparent [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "bg-transparent text-primary-strong ring-transparent underline-offset-4 [a&]:hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
