import { z } from 'zod';

/**
 * Kept out of `actions.ts` for the same reason as `communication`'s schema —
 * that module is `'use server'` and may export only async functions, and a
 * schema exported alongside them arrives at the client as `undefined`.
 */

export const startConversationSchema = z.object({
  profileId: z.string().uuid(),
});
export type StartConversationInput = z.input<typeof startConversationSchema>;

export const createGroupSchema = z.object({
  name: z.string().trim().min(1, 'Give the group a name').max(120),
  description: z.string().trim().max(500).optional(),
  memberIds: z.array(z.string().uuid()).min(1, 'Add at least one other member'),
});
export type CreateGroupInput = z.input<typeof createGroupSchema>;

export const updateGroupSchema = z.object({
  conversationId: z.string().uuid(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  sendPolicy: z.enum(['everyone', 'admins_only']).optional(),
  /** 0295 — the other two switches on the group-permissions screen. */
  addPolicy: z.enum(['everyone', 'admins_only']).optional(),
  editPolicy: z.enum(['everyone', 'admins_only']).optional(),
});
export type UpdateGroupInput = z.input<typeof updateGroupSchema>;

/**
 * The biggest attachment chat will take (0386).
 *
 * Mirrors the `chat-attachments` bucket's own `file_size_limit`, and must keep
 * mirroring it. The upload goes straight from the browser to Storage, so the
 * bucket is the real gate; a client-side number that disagrees produces the
 * worse of the two failures — a file the composer accepted, uploaded for
 * thirty seconds, and then had refused by a bare 413.
 *
 * Not higher than this: above ~50 MB a browser upload wants to be resumable,
 * because a dropped connection at 90% otherwise starts again from nothing, and
 * nothing here is resumable.
 */
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;

/** The same ceiling as a person reads it. `formatBytes` would render a round limit as "50.0 MB". */
export const MAX_ATTACHMENT_LABEL = `${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`;

/**
 * Above this, an image is worth offering to shrink.
 *
 * Set where a photograph stops being "a picture in a message" and starts being
 * a download: a phone camera produces 3–12 MB of a thing that renders at 400px
 * in a bubble. Under 1 MB there is nothing to win and the offer is just
 * another button.
 */
export const COMPRESS_SUGGEST_BYTES = 1024 * 1024;

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  // Voice notes — MediaRecorder's output MIME varies by browser (webm on
  // Chromium, mp4 on Safari), so every common encoding is allow-listed
  // rather than picking one (mirrored in the chat-attachments bucket, 0123).
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/mpeg',
] as const;

/** File picker `accept` should offer documents/images; the mic button never goes through it. */
export const RECORDABLE_AUDIO_MIME_TYPES = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'] as const;

const attachmentSchema = z.object({
  storagePath: z.string().min(1).max(500),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(ALLOWED_ATTACHMENT_MIME_TYPES),
  sizeBytes: z.number().int().positive().max(MAX_ATTACHMENT_BYTES),
});

export const sendMessageSchema = z
  .object({
    conversationId: z.string().uuid(),
    body: z.string().trim().max(4000).optional(),
    attachment: attachmentSchema.optional(),
    replyToId: z.string().uuid().optional(),
    /**
     * The id the composer gave this message before it had one (0383).
     *
     * It is what lets the sender's own tab match the bubble it drew instantly
     * to the row that comes back, and what makes a retry land once: the same
     * token twice returns the message that already exists instead of posting a
     * second copy.
     */
    clientToken: z.string().uuid().optional(),
  })
  .refine((value) => Boolean(value.body) || Boolean(value.attachment), {
    message: 'Write a message or attach a file',
    path: ['body'],
  });
export type SendMessageInput = z.input<typeof sendMessageSchema>;

export const editMessageSchema = z.object({
  messageId: z.string().uuid(),
  body: z.string().trim().min(1, 'A message needs a body').max(4000),
});
export type EditMessageInput = z.input<typeof editMessageSchema>;

export const forwardMessageSchema = z.object({
  messageId: z.string().uuid(),
  targetConversationId: z.string().uuid(),
});
export type ForwardMessageInput = z.input<typeof forwardMessageSchema>;

export const reactionSchema = z.object({
  messageId: z.string().uuid(),
  emoji: z.string().trim().min(1).max(32),
});
export type ReactionInput = z.input<typeof reactionSchema>;

export const blockProfileSchema = z.object({
  profileId: z.string().uuid(),
});
export type BlockProfileInput = z.input<typeof blockProfileSchema>;

export const reportMessageSchema = z.object({
  messageId: z.string().uuid(),
  conversationId: z.string().uuid(),
  reason: z.string().trim().min(1, 'Give a reason').max(300),
});
export type ReportMessageInput = z.input<typeof reportMessageSchema>;

export const resolveReportSchema = z.object({
  /**
   * One or many. A message reported by four people is four rows in the queue,
   * and a moderator who judged the message has judged all four — resolving
   * them one at a time was busywork that also left the queue looking unworked.
   */
  reportIds: z.array(z.string().uuid()).min(1, 'Pick at least one report').max(200),
  status: z.enum(['resolved', 'dismissed']),
  note: z.string().trim().max(300).optional(),
});
export type ResolveReportInput = z.input<typeof resolveReportSchema>;

export const takeDownMessageSchema = z.object({
  messageId: z.string().uuid(),
  note: z.string().trim().max(300).optional(),
});
export type TakeDownMessageInput = z.input<typeof takeDownMessageSchema>;

export const keywordFilterSchema = z.object({
  keyword: z.string().trim().min(2, 'At least 2 characters').max(80),
  action: z.enum(['flag', 'block']),
  /** 0379 — match only where the keyword stands as a word of its own. */
  wholeWord: z.boolean().default(false),
});
export type KeywordFilterInput = z.input<typeof keywordFilterSchema>;

export const updateKeywordFilterSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(['flag', 'block']),
  wholeWord: z.boolean(),
});
export type UpdateKeywordFilterInput = z.input<typeof updateKeywordFilterSchema>;

export const saveMonitorSchema = z
  .object({
    monitorProfileId: z.string().uuid(),
    /** 0383 — 'school' is one assignment over every conversation in the tenant. */
    scopeKind: z.enum(['section', 'department', 'school']),
    sectionId: z.string().uuid().optional(),
    departmentId: z.string().uuid().optional(),
    /** Whether the assignment also reaches the one-to-one chats of the people inside it. */
    includeDirect: z.boolean().default(true),
    /** Whether this monitor may also write into what they watch. Off unless asked for. */
    canIntervene: z.boolean().default(false),
  })
  .refine(
    (value) =>
      value.scopeKind === 'school'
        ? true
        : value.scopeKind === 'section'
          ? Boolean(value.sectionId)
          : Boolean(value.departmentId),
    { message: 'Pick a scope', path: ['sectionId'] },
  );

/** The two switches on an existing assignment, changed without re-creating it. */
export const updateMonitorSchema = z.object({
  id: z.string().uuid(),
  includeDirect: z.boolean().optional(),
  canIntervene: z.boolean().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateMonitorInput = z.input<typeof updateMonitorSchema>;

/** A monitor stepping into a conversation they watch but are not in (0383). */
export const monitorInterveneSchema = z.object({
  conversationId: z.string().uuid(),
  body: z.string().trim().min(1, 'Write something before sending it').max(4000),
  clientToken: z.string().uuid().optional(),
});
export type MonitorInterveneInput = z.input<typeof monitorInterveneSchema>;
export type SaveMonitorInput = z.input<typeof saveMonitorSchema>;

export const createBroadcastSchema = z.object({
  name: z.string().trim().min(1, 'Give the broadcast a name').max(120),
  description: z.string().trim().max(500).optional(),
  memberIds: z.array(z.string().uuid()).min(1, 'Add at least one recipient'),
});
export type CreateBroadcastInput = z.input<typeof createBroadcastSchema>;

/** The nine chat-setting switches (0296). Every key optional-with-default so a partial save cannot silently clear the rest. */
export const chatSettingsSchema = z.object({
  staff_group_creation: z.boolean().default(false),
  staff_direct_messages: z.boolean().default(false),
  teacher_parent_group_creation: z.boolean().default(false),
  class_teacher_initiates: z.boolean().default(false),
  subject_teacher_initiates: z.boolean().default(false),
  parent_initiates_class_teacher: z.boolean().default(false),
  parent_initiates_subject_teacher: z.boolean().default(false),
  additional_class_teacher: z.boolean().default(false),
  additional_subject_teacher: z.boolean().default(false),
  staff_class_group_creation: z.boolean().default(false),
  staff_transport_group_creation: z.boolean().default(false),
});

/** 0631 — the sections whose class groups to create, from the Class groups dialog. */
export const createClassGroupsSchema = z.object({
  sectionIds: z.array(z.string().uuid()).min(1, 'Pick at least one class').max(500),
});

/** 0632 — the bus routes whose transport groups to create, from the Transport groups dialog. */
export const createTransportGroupsSchema = z.object({
  routeIds: z.array(z.string().uuid()).min(1, 'Pick at least one route').max(500),
});

/**
 * 0631 — rows the staff picker's Parents bucket asks for at once. A class is
 * ~40 children × 2 parents, so one class always fits; the whole school does
 * not, and the picker says so and points at the class filter.
 */
export const FAMILY_DIRECTORY_LIMIT = 300;

/** 0631 — the staff picker's Parents filters. Every field optional; absent means "any". */
export const contactFiltersSchema = z
  .object({
    classId: z.string().uuid().optional(),
    sectionId: z.string().uuid().optional(),
    relation: z.enum(['father', 'mother', 'guardian']).optional(),
  })
  .optional();

// -----------------------------------------------------------------------------
// 0385 — scheduling and templates.
// -----------------------------------------------------------------------------

/**
 * A message to send later.
 *
 * `sendAt` arrives as an ISO instant built from the composer's LOCAL date and
 * time fields — never `toISOString()` on a date-only value, which in IST
 * serialises local midnight to the previous day (see toisostring-shifts-the-date).
 * The "must be in the future" check lives here rather than in the database so
 * the refusal is a sentence in the dialog instead of a constraint violation.
 */
export const scheduleMessageSchema = z.object({
  conversationId: z.string().uuid(),
  body: z.string().trim().min(1, 'Write the message first').max(4000),
  sendAt: z
    .string()
    .datetime({ offset: true })
    .refine((value) => new Date(value).getTime() > Date.now() + 30_000, {
      message: 'Pick a time at least a minute from now',
    }),
});
export type ScheduleMessageInput = z.input<typeof scheduleMessageSchema>;

export const saveTemplateSchema = z.object({
  /** Absent when creating. */
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1, 'Give it a name').max(120),
  body: z.string().trim().min(1, 'A template needs something to say').max(4000),
  /** Typed as `/name` in the composer. Letters, digits, dash and underscore only — it has to be typeable mid-sentence. */
  shortcut: z
    .string()
    .trim()
    .max(32)
    .regex(/^[a-zA-Z0-9_-]*$/, 'Use letters, numbers, - and _ only')
    .optional()
    .transform((value) => (value ? value.toLowerCase() : undefined)),
  /** Shared with the whole school rather than kept private. Needs the chat edit grant, enforced by RLS. */
  isShared: z.boolean().default(false),
});
export type SaveTemplateInput = z.input<typeof saveTemplateSchema>;
