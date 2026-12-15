import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * A sheet resting on the page.
 *
 * The card used to be a hairline box on a flat white ground, on the argument
 * that nine shadows on one screen read as grime. That was true of the ground it
 * was written for. The shell now paints an ambient field (`.app-canvas`), and
 * on a tinted ground the unshadowed card inverts: it reads as a hole cut into
 * the page rather than a sheet laid on it, because the only thing separating it
 * from the field is a hairline being asked to do a job it is too quiet for.
 *
 * So the card takes the product's one plane: `--card-radius`, a rim lifted off
 * `--border`, and `--card-shadow` — a single short, wide, hue-tinted step. It is
 * deliberately far below `--elevation-3`. Menus, popovers and dialogs still
 * float, they float much higher, and that distance is what keeps elevation
 * meaningful now that everything has a little of it.
 *
 * A header followed by anything else is ruled off from it with a hairline, so
 * every titled card reads as a panel: title row, divider, body.
 *
 * Written as utility classes rather than as the `.surface-card` shorthand, and
 * that is not a style preference: `cn` merges with tailwind-merge, which can
 * only drop a conflicting class it recognises. Spelled out, a caller passing
 * `border-primary/30` or `rounded-none` REPLACES the corresponding class here.
 * Folded into one custom class, tailwind-merge sees no conflict, both survive,
 * and whichever CSS happens to be emitted last wins — so the dozens of tinted
 * and squared-off cards in this app would silently revert to the default rim.
 *
 * The ground and the shadow are the exception (2026-12-15): they are set on
 * `[data-slot=card]` in the components layer of globals.css, not here. A
 * caller's `bg-*` or `shadow-*` utility still wins outright, and the default
 * can be moved by one rule — a card showing records is paper, one holding a
 * form keeps `--card`.
 */
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={cn(
        "flex flex-col gap-[var(--card-content-gap,1rem)] rounded-card border border-card-border py-[var(--card-padding-block,1.25rem)] text-card-foreground",
        className
      )}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "@container/card-header grid auto-rows-min grid-rows-[auto_auto] items-start gap-1.5 px-[var(--card-padding-inline,1.25rem)] has-data-[slot=card-action]:grid-cols-[1fr_auto] not-last:border-b not-last:border-border not-last:pb-4 [.border-b]:pb-5",
        className
      )}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        "text-[0.9375rem] leading-tight font-semibold tracking-[-0.01em] text-foreground",
        className
      )}
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-[var(--card-padding-inline,1.25rem)]", className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn("flex items-center px-[var(--card-padding-inline,1.25rem)] [.border-t]:pt-5", className)}
      {...props}
    />
  )
}

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
