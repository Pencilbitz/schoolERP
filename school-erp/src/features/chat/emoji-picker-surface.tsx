'use client';

import EmojiPicker, { Theme as EmojiTheme } from 'emoji-picker-react';

/**
 * The emoji picker, behind a boundary the chat thread can load on demand.
 *
 * `emoji-picker-react` carries the whole Unicode emoji catalogue with it — the
 * installed package is ~34MB on disk, and a large slab of it is client JS. The
 * thread imported it at module scope, so every person who opened a conversation
 * downloaded the picker before they could read a message, whether or not they
 * ever clicked the smiley.
 *
 * Wrapping it here rather than calling `dynamic()` on the package directly is
 * what lets the import be deferred at all: `Theme` is an ENUM, so it is a value,
 * and reading `EmojiTheme.DARK` in the thread would pull the package back in
 * eagerly no matter how the component itself was imported. The boolean prop
 * below keeps that value on this side of the split.
 *
 * The two call sites — a reaction on a message and the composer's own button —
 * pass the same fixed geometry, so it lives here instead of being repeated.
 */
export function EmojiPickerSurface({
  dark,
  onPick,
}: {
  dark: boolean;
  onPick: (emoji: string) => void;
}) {
  return (
    <EmojiPicker
      theme={dark ? EmojiTheme.DARK : EmojiTheme.LIGHT}
      onEmojiClick={(data) => onPick(data.emoji)}
      width={300}
      height={360}
      previewConfig={{ showPreview: false }}
    />
  );
}
