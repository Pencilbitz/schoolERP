import { titleCase } from '@/lib/format';
import type { ChatActivityLogRow } from '@/types/database';

/**
 * Reading the chat trail back.
 *
 * `activity-log.ts` is the WRITE side — the closed list of what chat is
 * allowed to record. This is the READ side: the same rows turned into words a
 * head teacher recognises. Nothing here may gate a write, and nothing here may
 * be `server-only` — the board that uses it is a client component.
 *
 * ── Why this file exists at all ───────────────────────────────────────────
 * The screen was printing `event_type` raw, in a monospace column:
 * `monitor.viewed_conversation`, `group_member_synced_in`, `message.sent`.
 * That is a wire format, not a sentence, and it left the reader to work out
 * that the first of those means a member of staff opened a conversation they
 * are not part of — which is the single most sensitive line the table can
 * carry and read like the least.
 *
 * Worse, the column next to it was usually EMPTY. `entity_label` is `''` for
 * every `message.sent`, every `monitor.viewed_conversation` and every settings
 * change, so the table's widest column printed nothing at all on two thirds of
 * its rows while a raw UUID sat underneath it. What those rows carry instead
 * is `meta`, so `chatActivityDetail` turns it into the line the label should
 * have been.
 *
 * ── Why unknown event types still land somewhere ──────────────────────────
 * `ChatEventType` is not the whole story: `group_member_synced_in` and
 * `group_member_synced_out` are written by the Smart Group sync TRIGGER, in
 * SQL, and never pass through the TypeScript union. They are the two most
 * common rows in the table. Anything else new gets a titleCased label and the
 * Everything else area rather than being dropped — a trail that quietly hides
 * rows it was not told about is worse than one that files them awkwardly.
 */

export type ChatActivityArea = 'messages' | 'groups' | 'moderation' | 'settings' | 'other';

export interface ChatActivityAreaDef {
  key: ChatActivityArea;
  label: string;
  /** One line under the name in the picker — what it covers. */
  hint: string;
}

/** The areas, in the order the trail is usually read. `other` sorts last. */
export const CHAT_ACTIVITY_AREAS: ChatActivityAreaDef[] = [
  { key: 'messages', label: 'Messages', hint: 'Sent, edited, deleted, pinned, starred, forwarded' },
  { key: 'groups', label: 'Groups & members', hint: 'Groups made, people added and removed, sync' },
  { key: 'moderation', label: 'Oversight', hint: 'Monitor views, reports, blocks, keyword filters' },
  { key: 'settings', label: 'Settings', hint: 'Who may chat with whom, and group policies' },
  { key: 'other', label: 'Everything else', hint: 'Events this screen has not been taught yet' },
];

export const CHAT_AREA_LABELS: Record<ChatActivityArea, string> = Object.fromEntries(
  CHAT_ACTIVITY_AREAS.map((area) => [area.key, area.label]),
) as Record<ChatActivityArea, string>;

/**
 * What each event is called, in the past tense, as an act rather than a topic.
 *
 * "Message sent" and not "Send message": every row on this screen is a thing
 * that already happened, and a column of infinitives reads as a list of
 * buttons somebody could press.
 */
const EVENT_LABELS: Record<string, string> = {
  'message.sent': 'Message sent',
  'message.edited': 'Message edited',
  'message.deleted': 'Message deleted',
  // Not "deleted": a moderator clearing somebody else's message is a different
  // act from the sender withdrawing their own, and the log is where that
  // distinction has to survive.
  'message.taken_down': 'Message taken down by a moderator',
  'message.starred': 'Starred',
  'message.unstarred': 'Unstarred',
  'message.pinned': 'Pinned',
  'message.unpinned': 'Unpinned',
  'message.reacted': 'Reacted',
  'message.reaction_removed': 'Reaction removed',
  'message.forwarded': 'Forwarded',
  'group.created': 'Group created',
  'group.member_added': 'Member added',
  'group.member_removed': 'Member removed',
  'group.admin_changed': 'Admin changed',
  'group.settings_changed': 'Group settings changed',
  'chat.settings_changed': 'Chat settings changed',
  'monitor.viewed_conversation': 'Conversation opened by a monitor',
  'monitor.intervened': 'Monitor stepped into a conversation',
  'block.created': 'Person blocked',
  'block.removed': 'Block lifted',
  'report.created': 'Message reported',
  'report.resolved': 'Report upheld',
  'report.dismissed': 'Report dismissed',
  'keyword_filter.created': 'Keyword filter added',
  'keyword_filter.updated': 'Keyword filter changed',
  'keyword_filter.deleted': 'Keyword filter removed',
  'broadcast.created': 'Broadcast created',
  // Written by the Smart Group sync trigger, not by app code.
  group_member_synced_in: 'Added by sync',
  group_member_synced_out: 'Removed by sync',
};

const EVENT_AREAS: Record<string, ChatActivityArea> = {
  'chat.settings_changed': 'settings',
  'group.settings_changed': 'settings',
  // The prefix rule would file this under Messages. It is a moderator acting on
  // somebody else's message, which is the one place a reader auditing
  // moderation must not have to go looking in another area for.
  'message.taken_down': 'moderation',
};

/**
 * Where an event belongs.
 *
 * The explicit map above holds only the exceptions; everything else is decided
 * by PREFIX, which is how a `message.quoted` written next month lands under
 * Messages on the day it is written rather than the day somebody remembers to
 * edit this file.
 */
export function chatEventArea(eventType: string): ChatActivityArea {
  const known = EVENT_AREAS[eventType];
  if (known) return known;

  if (eventType.startsWith('message.') || eventType.startsWith('broadcast.')) return 'messages';
  if (eventType.startsWith('group')) return 'groups';
  if (
    eventType.startsWith('monitor.') ||
    eventType.startsWith('report.') ||
    eventType.startsWith('block.') ||
    eventType.startsWith('keyword_filter.')
  ) {
    return 'moderation';
  }
  if (eventType.startsWith('chat.')) return 'settings';
  return 'other';
}

export function chatEventLabel(eventType: string): string {
  return EVENT_LABELS[eventType] ?? titleCase(eventType.replace(/[._]/g, ' '));
}

/**
 * The tone the event's chip wears.
 *
 * One tone per verb, and the tone says what the verb DID — creating is green,
 * removing is red, looking at somebody else's conversation is amber. Ordinary
 * traffic is deliberately grey: a table where every row is coloured is a table
 * where no row stands out, and the row somebody opened this screen for is the
 * monitor view or the deletion, not the four hundred messages around it.
 */
export type ChatEventTone = 'neutral' | 'info' | 'success' | 'warning' | 'destructive';

const EVENT_TONES: Record<string, ChatEventTone> = {
  'message.sent': 'neutral',
  'message.edited': 'info',
  'message.deleted': 'destructive',
  'message.taken_down': 'destructive',
  'message.pinned': 'info',
  'message.unpinned': 'neutral',
  'message.forwarded': 'warning',
  'group.created': 'success',
  'group.member_added': 'success',
  'group.member_removed': 'destructive',
  'group.admin_changed': 'warning',
  'group.settings_changed': 'warning',
  'chat.settings_changed': 'warning',
  'monitor.viewed_conversation': 'warning',
  'monitor.intervened': 'destructive',
  'block.created': 'destructive',
  'block.removed': 'success',
  'report.created': 'destructive',
  'report.resolved': 'success',
  'report.dismissed': 'neutral',
  'keyword_filter.created': 'info',
  'keyword_filter.updated': 'info',
  'keyword_filter.deleted': 'destructive',
  'broadcast.created': 'info',
  group_member_synced_in: 'neutral',
  group_member_synced_out: 'neutral',
};

export function chatEventTone(eventType: string): ChatEventTone {
  return EVENT_TONES[eventType] ?? 'neutral';
}

/**
 * The rows an oversight complaint actually starts with.
 *
 * Reading somebody else's conversation, taking a copy of a message out to a
 * third one, and deleting one — the three acts that are not "chat happening".
 * They get their own filter, the way the sign-in board gives refusals one:
 * scattering nine of these through four hundred `message.sent` rows makes the
 * reader do the filtering by eye.
 */
export const CHAT_SENSITIVE_EVENTS = [
  'monitor.viewed_conversation',
  'monitor.intervened',
  'message.deleted',
  'message.taken_down',
  'message.forwarded',
  'block.created',
  'report.created',
  'group.member_removed',
];

export function isSensitiveChatEvent(eventType: string): boolean {
  return CHAT_SENSITIVE_EVENTS.includes(eventType);
}

/**
 * The line the row prints where its label is empty.
 *
 * Every branch below reads `meta`, because `meta` is where the fact went:
 * `message.sent` records whether a file rode along, `keyword_filter.created`
 * records what the filter DOES, and `chat.settings_changed` records nine
 * switches. Printing `{}` in a monospace block — which is what the detail
 * dialog did and the table did not do at all — makes the reader parse JSON to
 * learn that a message had no attachment.
 */
export function chatActivityDetail(row: ChatActivityLogRow): string {
  const meta = (row.meta ?? {}) as Record<string, unknown>;
  const label = row.entity_label?.trim();

  switch (row.event_type) {
    case 'message.sent':
      return meta.hasAttachment ? 'Carried an attachment' : 'A message in the thread';
    case 'message.forwarded':
      return label ? `Forwarded to ${label}` : 'Copied into another conversation';
    case 'message.deleted':
      return label ? `Removed “${label}”` : 'A message was withdrawn';
    case 'message.reacted':
    case 'message.reaction_removed':
      return typeof meta.emoji === 'string' ? `Reaction ${meta.emoji}` : 'A reaction on a message';
    case 'message.taken_down':
      return 'A moderator removed a message from the thread';
    case 'monitor.viewed_conversation':
      return 'A monitor opened a conversation they are not a part of';
    case 'monitor.intervened':
      return 'A monitor wrote into a conversation they are not a part of';
    case 'keyword_filter.created':
    case 'keyword_filter.deleted':
      return typeof meta.action === 'string'
        ? `Matching messages are ${meta.action === 'block' ? 'blocked outright' : 'flagged for review'}`
        : 'A word list that watches every message';
    case 'chat.settings_changed':
      return switchSummary(meta);
    case 'group.settings_changed':
      return settingSummary(meta) || 'Group policy changed';
    case 'group_member_synced_in':
      return `Roll change added a member automatically${groupKindSuffix(meta)}`;
    case 'group_member_synced_out':
      return `Roll change removed a member automatically${groupKindSuffix(meta)}`;
    case 'group.member_added':
      return label ? `${label} joined` : 'Somebody was added to the group';
    case 'group.member_removed':
      return label ? `${label} was taken out` : 'Somebody was removed from the group';
    default:
      return label || changedKeys(meta) || 'No further detail was recorded.';
  }
}

/** "Class group" / "Department group", when the sync row says which. */
function groupKindSuffix(meta: Record<string, unknown>): string {
  const kind = meta.group_kind;
  return typeof kind === 'string' ? ` · ${titleCase(kind)} group` : '';
}

/**
 * A policy change, said as the change.
 *
 * `changedKeys` alone prints "Add Policy", which names the switch and not the
 * position it was moved to — and the position is the whole fact. The value is
 * short and enumerated on these events, so it fits on the line.
 */
function settingSummary(meta: Record<string, unknown>): string {
  const entries = Object.entries(meta);
  if (entries.length === 0) return '';
  const said = entries
    .slice(0, 2)
    .map(([key, value]) => `${humaniseMetaKey(key)} set to ${describeSettingValue(value)}`);
  return `${said.join(', ')}${entries.length > 2 ? ` and ${entries.length - 2} more` : ''}`;
}

function describeSettingValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (value === null || value === undefined || value === '') return 'nothing';
  return String(value).replace(/_/g, ' ');
}

/** A settings blob of booleans, counted rather than listed. */
function switchSummary(meta: Record<string, unknown>): string {
  const entries = Object.entries(meta).filter(([, value]) => typeof value === 'boolean');
  if (entries.length === 0) return changedKeys(meta) || 'Chat permissions were changed';
  const on = entries.filter(([, value]) => value).length;
  return `${entries.length} permission${entries.length === 1 ? '' : 's'}, ${on} switched on`;
}

/**
 * A payload key, as words.
 *
 * `titleCase` alone is not enough here: `meta` is written by TypeScript in
 * some places and by SQL in others, so its keys arrive both snake_cased and
 * camelCased in the same table — `group_kind` beside `addPolicy`. Feeding the
 * second to `titleCase` yields "AddPolicy", which is the raw key with a
 * capital letter rather than a word anybody reads. The boundary is restored
 * first, then both spellings go through the one caser.
 */
export function humaniseMetaKey(key: string): string {
  return titleCase(key.replace(/([a-z0-9])([A-Z])/g, '$1 $2'));
}

/** The keys a blob carries, capped — for the events with no branch of their own. */
function changedKeys(meta: Record<string, unknown>): string {
  const keys = Object.keys(meta);
  if (keys.length === 0) return '';
  const names = keys.slice(0, 3).map(humaniseMetaKey);
  return `${names.join(', ')}${keys.length > 3 ? ` and ${keys.length - 3} more` : ''}`;
}

/**
 * What to call a conversation on a screen whose reader is not in it.
 *
 * A dm has no name by design (`conversations.name` is null for one), so the
 * pair is the name — but the pair is exactly what an oversight screen must not
 * invent out of participant rows it did not read. "Direct message" is honest,
 * and the id is one click away in the detail panel for anybody who needs to
 * chase it.
 */
export interface ChatConversationLabel {
  id: string;
  name: string | null;
  kind: string;
  groupKind: string | null;
}

export function conversationName(label: ChatConversationLabel | undefined): string {
  if (!label) return 'Not recorded';
  if (label.name?.trim()) return label.name.trim();
  return label.kind === 'dm' ? 'Direct message' : 'Unnamed group';
}

export function conversationKindLabel(label: ChatConversationLabel | undefined): string {
  if (!label) return 'Outside any conversation';
  if (label.kind === 'dm') return 'One to one';
  if (label.groupKind === 'class') return 'Class group · kept in step with the roll';
  if (label.groupKind === 'department') return 'Department group · kept in step with staffing';
  if (label.groupKind === 'transport') return 'Transport group · kept in step with the bus roll';
  return 'Group';
}
