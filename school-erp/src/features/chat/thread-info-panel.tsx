'use client';

import { Ban, Bell, BellOff, Download, FileText, Loader2, Music, Settings, Users, X, type AppIcon } from '@/components/icon-set';
import { useState } from 'react';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ActionResult } from '@/lib/actions/types';
import type { ChatAttachment, ChatMessage, ChatPerson, GroupInfo } from '@/features/chat/queries';
import { cn } from '@/lib/utils';

/** Inline preview caps — "See all" is what a longer history is for. */
const MEDIA_PREVIEW_LIMIT = 6;
const DOCUMENT_PREVIEW_LIMIT = 4;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The contact/group snapshot next to a thread — a third column rather than a
 * dialog, so "who is this and what have they sent me" doesn't cost a click
 * away from the conversation.
 *
 * The preview grids below come from `messages`, the same array the thread
 * itself renders — no fetch, capped to a handful of items. "See all" is what
 * fetches this conversation's whole attachment history instead, so an idle
 * panel never pays for more than what's already on screen.
 */
export function ThreadInfoPanel({
  kind,
  other,
  group,
  isOnline,
  muted,
  onToggleMute,
  isOtherBlocked,
  canBlock = true,
  onBlock,
  onUnblock,
  onManageGroup,
  messages,
  conversationId,
  listConversationAttachments,
  onClose,
}: {
  kind: 'dm' | 'group';
  other: ChatPerson | null;
  group: GroupInfo | null;
  isOnline: boolean;
  muted: boolean;
  onToggleMute: () => void;
  isOtherBlocked: boolean;
  /** Whether the reader may block this person at all. Off in the parent portal — see `ChatWorkspace`. */
  canBlock?: boolean;
  onBlock: () => void;
  onUnblock: () => void;
  onManageGroup: () => void;
  messages: ChatMessage[];
  conversationId: string;
  listConversationAttachments: (conversationId: string) => Promise<ActionResult<ChatAttachment[]>>;
  onClose: () => void;
}) {
  const isGroup = kind === 'group';
  const name = isGroup ? (group?.name ?? 'Group') : (other?.fullName ?? 'Unknown');

  const attachments = messages.filter((message) => !message.deleted_at).flatMap((message) => message.attachments);
  const media = attachments.filter((attachment) => attachment.mimeType.startsWith('image/'));
  const documents = attachments.filter((attachment) => !attachment.mimeType.startsWith('image/'));

  const [gallery, setGallery] = useState<'media' | 'documents' | null>(null);
  const [galleryItems, setGalleryItems] = useState<ChatAttachment[] | null>(null);

  function openGallery(kindToOpen: 'media' | 'documents') {
    setGallery(kindToOpen);
    setGalleryItems(null);
    listConversationAttachments(conversationId).then((result) => {
      setGalleryItems(result.ok ? result.data : []);
    });
  }

  const galleryTitle = gallery === 'media' ? 'Shared media' : 'Recent documents';
  const galleryFiltered =
    galleryItems === null
      ? null
      : galleryItems.filter((item) =>
          gallery === 'media' ? item.mimeType.startsWith('image/') : !item.mimeType.startsWith('image/'),
        );

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
        <p className="text-sm font-semibold">{isGroup ? 'Group info' : 'Contact info'}</p>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close details">
          <X className="size-4" aria-hidden />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="flex flex-col items-center gap-3 border-b border-border px-4 py-6 text-center">
          <div className="relative">
            <Avatar className="size-16">
              {isGroup ? (
                <>
                  {group?.iconUrl && <AvatarImage src={group.iconUrl} alt="" />}
                  <AvatarFallback className="text-lg">
                    <Users className="size-6" aria-hidden />
                  </AvatarFallback>
                </>
              ) : (
                <AvatarFallback className="text-lg">{name.slice(0, 1).toUpperCase()}</AvatarFallback>
              )}
            </Avatar>
            {/* A plain span, not `AvatarBadge`: that component sizes itself off
                the avatar's `size="sm"|"default"|"lg"` prop, which tops out at
                40px — this avatar is a one-off 64px, outside that scale, so its
                badge is sized and positioned by hand instead. */}
            {!isGroup && isOnline && (
              <span
                className="absolute right-0 bottom-0 size-3.5 rounded-full bg-success ring-2 ring-background"
                aria-hidden
              />
            )}
          </div>
          <div>
            <p className="font-semibold">{name}</p>
            <p className="text-xs text-muted-foreground capitalize">
              {isGroup ? `${group?.memberCount ?? 0} members` : other?.role}
            </p>
          </div>

          <div className="flex items-center gap-5">
            <PanelAction icon={muted ? BellOff : Bell} label={muted ? 'Unmute' : 'Mute'} onClick={onToggleMute} />
            {isGroup ? (
              <PanelAction icon={Settings} label="Manage" onClick={onManageGroup} />
            ) : (
              canBlock && (
                <PanelAction
                  icon={Ban}
                  label={isOtherBlocked ? 'Unblock' : 'Block'}
                  destructive={!isOtherBlocked}
                  onClick={isOtherBlocked ? onUnblock : onBlock}
                />
              )
            )}
          </div>
        </div>

        <div className="space-y-3 border-b border-border px-4 py-6">
          <SectionHeading
            title="Shared media"
            count={media.length}
            onSeeAll={media.length > 0 ? () => openGallery('media') : undefined}
          />
          {media.length === 0 ? (
            <p className="py-1 text-xs text-muted-foreground">No media shared yet.</p>
          ) : (
            <MediaGrid items={media.slice(0, MEDIA_PREVIEW_LIMIT)} />
          )}
        </div>

        <div className="space-y-3 px-4 py-6">
          <SectionHeading
            title="Recent documents"
            count={documents.length}
            onSeeAll={documents.length > 0 ? () => openGallery('documents') : undefined}
          />
          {documents.length === 0 ? (
            <p className="py-1 text-xs text-muted-foreground">No documents shared yet.</p>
          ) : (
            <DocumentList items={documents.slice(0, DOCUMENT_PREVIEW_LIMIT)} />
          )}
        </div>
      </div>

      <Dialog open={gallery !== null} onOpenChange={(open) => !open && setGallery(null)}>
        <DialogContent className="max-h-[80dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{galleryTitle}</DialogTitle>
          </DialogHeader>
          {galleryFiltered === null ? (
            <div className="flex justify-center py-10">
              <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
            </div>
          ) : galleryFiltered.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {gallery === 'media' ? 'No media shared yet.' : 'No documents shared yet.'}
            </p>
          ) : gallery === 'media' ? (
            <MediaGrid items={galleryFiltered} />
          ) : (
            <DocumentList items={galleryFiltered} />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SectionHeading({
  title,
  count,
  onSeeAll,
}: {
  title: string;
  count: number;
  onSeeAll?: () => void;
}) {
  return (
    <div className="flex items-center justify-between">
      <p className="text-sm font-semibold text-foreground">
        {title} <span className="font-normal text-muted-foreground">({count})</span>
      </p>
      {onSeeAll && (
        <button type="button" onClick={onSeeAll} className="text-xs font-medium text-primary-strong hover:underline">
          See all
        </button>
      )}
    </div>
  );
}

function MediaGrid({ items }: { items: ChatAttachment[] }) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {items.map((item) => (
        <a
          key={item.id}
          href={item.url ?? undefined}
          target="_blank"
          rel="noreferrer"
          className="block aspect-square overflow-hidden rounded-md bg-muted"
        >
          {item.url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.url} alt={item.fileName} className="size-full object-cover" />
          )}
        </a>
      ))}
    </div>
  );
}

function DocumentList({ items }: { items: ChatAttachment[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li key={item.id} className="flex items-center gap-2 rounded-md border border-border px-2.5 py-2 text-xs">
          {item.mimeType.startsWith('audio/') ? (
            <Music className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{item.fileName}</p>
            <p className="text-muted-foreground">{formatBytes(item.sizeBytes)}</p>
          </div>
          {item.downloadUrl && (
            <a
              href={item.downloadUrl}
              download={item.fileName}
              className="shrink-0 text-muted-foreground hover:text-foreground"
              aria-label={`Download ${item.fileName}`}
            >
              <Download className="size-3.5" aria-hidden />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

function PanelAction({
  icon: Icon,
  label,
  onClick,
  destructive,
}: {
  icon: AppIcon;
  label: string;
  onClick: () => void;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-1 text-muted-foreground hover:text-foreground"
    >
      <span
        className={cn(
          'flex size-9 items-center justify-center rounded-full border border-border',
          destructive && 'border-destructive/40 text-destructive',
        )}
      >
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="text-[0.6875rem]">{label}</span>
    </button>
  );
}
