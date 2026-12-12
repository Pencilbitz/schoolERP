'use client';

import dynamic from 'next/dynamic';
import type { ComponentProps } from 'react';

import type { AppDock as AppDockComponent } from '@/components/layout/app-dock';

/**
 * The dock, fetched only by somebody who has chosen it.
 *
 * ── The cost this removes ──────────────────────────────────────────────────
 * The dashboard layout draws ONE of three menus — rail, dock or grid — and the
 * rail is the default. But a client component a server layout imports is
 * shipped with that layout whether or not it renders, so the dock's code went
 * to every page for everybody, and with it framer-motion's spring engine: 42 KB
 * gzipped, measured on `/attendance`, a screen with no animation on it at all.
 *
 * ── Why a wrapper and not `dynamic()` in the layout ────────────────────────
 * Next does not code-split a client component that a SERVER component imports
 * dynamically (see the lazy-loading guide in `node_modules/next/dist/docs`).
 * The split has to happen on the client side of the boundary, which is this
 * file. It is server-rendered as before (`ssr` stays on), so a dock user sees
 * the dock in the first paint; the only difference is that its chunk is
 * requested when the dock is rendered rather than on every page.
 */
const AppDock = dynamic(() =>
  import('@/components/layout/app-dock').then((m) => m.AppDock),
);

export function LazyAppDock(props: ComponentProps<typeof AppDockComponent>) {
  return <AppDock {...props} />;
}
