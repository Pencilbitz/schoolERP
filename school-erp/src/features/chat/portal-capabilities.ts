import type { ComponentProps } from 'react';

import type { ChatWorkspace } from '@/features/chat/chat-workspace';

/**
 * WHAT A FAMILY'S MESSENGER IS, IN ONE PLACE.
 *
 * `ChatWorkspace` is one component serving three callers — the staff desk, the
 * parent portal and the student portal — and every capability it withholds is
 * a prop that DEFAULTS TO TRUE (`canSchedule = true`, `canBlock = true`,
 * `canHideConversations = true`, …). A portal caller that forgets one does not
 * get a smaller messenger with a gap in it; it gets the staff messenger.
 *
 * These flags used to be nine literals written out in the body of
 * `/parent/chat`'s page. That worked for exactly as long as there was one
 * portal page: the student portal, rendering the same workspace, passes only
 * `canCreateGroups={false}` and still offers a child Send-later, voice notes,
 * Block and "Delete conversation". And the mobile app derived its own copy of
 * the same seven answers from a role string that is empty until a permissions
 * RPC comes back, so a family on a bad connection was handed the staff set
 * including the whole-school directory.
 *
 * So the set lives here, named, with the reasoning attached, and every surface
 * that renders a messenger for a FAMILY spreads this one object. It is typed
 * off `ChatWorkspace`'s own props, so renaming or adding a capability prop
 * there fails the build here rather than silently granting it: a new
 * withholding flag has to be answered for the portal before it compiles.
 *
 * It is a plain module on purpose — no `'use client'`. A `const` exported from
 * a client module and imported by a server component arrives as a reference
 * proxy, i.e. `undefined` at runtime with no error anywhere, which for this
 * object would mean every flag reading as its `true` default.
 *
 * MIRRORED BY THE MOBILE APP (`ChatCaps` in `mobile/lib/chat_screens.dart`).
 * The contract the app must match, and which this object is the authority for:
 *   * the seven capabilities below are a property of the AUDIENCE, not of a
 *     role string that may not have loaded yet;
 *   * when it is not yet known whether the reader is a family or a member of
 *     staff, the portal set is the answer — withholding a tool from staff for
 *     a moment is a nuisance, handing a family the school's directory is not;
 *   * `curatedContacts` and the contact search go together. The flag says how
 *     to draw the recipient list, the search says what is in it, and one
 *     without the other is a blank dialog. For a family that search is
 *     `searchParentContacts` → `chat_parent_directory` (0404), never
 *     `searchContacts` → `chat_directory`, which is every active profile in
 *     the school.
 */
export type PortalChatCapabilities = Required<
  Pick<
    ComponentProps<typeof ChatWorkspace>,
    | 'canCreateGroups'
    | 'canSchedule'
    | 'canRecordVoice'
    | 'canUseSavedReplies'
    | 'canBlock'
    | 'canHideConversations'
    | 'curatedContacts'
    | 'broadcastSections'
    | 'broadcastDepartments'
  >
>;

/**
 * The messenger a family gets. Spread into `ChatWorkspace`; see the type above
 * for why it is not written out at the call site any more.
 */
export const PARENT_CHAT_CAPABILITIES: PortalChatCapabilities = {
  /* Staff-only server-side too (`create_group_conversation`, 0116). */
  canCreateGroups: false,

  /*
   * Three staff tools a family has no use for, switched off rather than left
   * to be discovered and regretted.
   *
   * Send-later is a queue: something written today leaves tomorrow, from an
   * outbox that has to be found again to be cancelled. That is a desk's
   * workflow. A parent writing one sentence to one teacher wants it sent, and
   * an unsent message sitting somewhere they will not think to look is worse
   * than no feature at all.
   *
   * A voice note is an attachment nobody on the receiving side can skim,
   * search or quote — a teacher reading forty threads between lessons reads;
   * they do not listen.
   *
   * Saved replies are canned text, and canned text is what you need when you
   * answer the same question forty times. A family writes to the school a
   * handful of times a year; a template library is a button that would never
   * have anything in it.
   *
   * Staff keep all three. `sendMessageFromPortal` and `scheduleMessage` still
   * check their own grants server-side — these flags only stop the portal from
   * offering a door.
   *
   * NOT removed, deliberately: starred messages. Bookmarking "the fee is due
   * on the 16th" to find it again is a parent's use, not a clerk's.
   */
  canSchedule: false,
  canRecordVoice: false,
  canUseSavedReplies: false,

  /*
   * Blocking is a peer's tool and a family is not the school's peer. A parent
   * who blocks the class teacher has not drawn a boundary — they have cut the
   * one line the school uses to reach them about their own child, silently,
   * from a menu they may have opened by accident. Mute stays, and is the thing
   * they actually wanted: quiet, reversible, and the message still arrives.
   * Blocks already in the table are still honoured server-side; this only
   * takes the buttons away.
   */
  canBlock: false,

  /*
   * And neither may they take a thread off their own list.
   *
   * The row menu called it "Delete" and it deletes nothing — it stamps
   * `conversation_state.hidden_at`, which filters that conversation out of
   * this caller's list for ever. Nothing in the product clears it. So one tap
   * on an unconfirmed destructive menu item, and the class teacher's thread is
   * gone along with every message the school sends down it afterwards — while
   * the school goes on believing it has a line to this family.
   *
   * Exactly the harm `canBlock: false` above is written to prevent, one menu
   * item lower and with less warning. Staff keep it: a desk with a hundred
   * threads needs a way to tidy, and a clerk who loses one has a colleague and
   * a roll to find it again.
   */
  canHideConversations: false,

  /*
   * "New" opens on the few people a family escalates through — their own
   * children's class and subject teachers, the principal, the office — each
   * labelled with what they are TO THIS CHILD. The staff picker this replaces
   * listed the whole school alphabetically, every teacher rendering as the
   * word "teacher", with chips offering "Students" and "Parents". See 0404.
   * Paired with `searchParentContacts` in the actions bag: the flag says how to
   * draw the list, the action says what is in it, and one without the other is
   * a blank dialog.
   */
  curatedContacts: true,

  /*
   * A broadcast is a one-to-many announcement addressed by class or
   * department, which is a thing the school does to families and never a thing
   * a family does. Empty scopes, and `canCreateGroups: false` above is what
   * actually hides the dialog.
   */
  broadcastSections: [],
  broadcastDepartments: [],
};
