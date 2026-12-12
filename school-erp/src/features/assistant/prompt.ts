import 'server-only';

import type Anthropic from '@anthropic-ai/sdk';

import type { AssistantCaller } from '@/features/assistant/context';
import type { AssistantMemory } from '@/features/assistant/memory';

/**
 * What the assistant is told about itself, and what it is told about the person.
 *
 * ── Two blocks, and why the order matters ──────────────────────────────────
 * The first block is the same bytes for every request this deployment makes, so
 * it carries the cache breakpoint: rendering order is tools → system →
 * messages, and a prefix that does not move is one the API bills at a tenth of
 * the price on every turn after the first. The second block is the volatile
 * half — who is asking, which school, what day it is, what the assistant
 * remembers about them — and deliberately has no breakpoint, because a
 * breakpoint after something that changes per request buys nothing and costs
 * the write premium every time.
 *
 * ── Why the instructions read the way they do ──────────────────────────────
 * They are written for the model this actually runs on, not for a general idea
 * of prompting. Three decisions worth knowing before editing:
 *
 * - There is NO "double-check your answer" instruction. This model family
 *   verifies its own work unprompted, and telling it to again produces a turn
 *   that spends its budget re-reading rather than answering.
 * - There IS an explicit conciseness instruction. Left alone it writes a
 *   briefing; a parent asking whether a bus fee is paid wants a sentence.
 * - There is no shouting. `CRITICAL:` and `YOU MUST` were written for models
 *   that under-followed instructions and now cause the opposite problem.
 */

/**
 * The invariant half. Identical for every caller, so it caches.
 *
 * Kept deliberately above the 512-token minimum this model family needs for a
 * cache entry to be created at all — below that the breakpoint is silently
 * ignored and `cache_read_input_tokens` stays zero.
 */
const CHARTER = `You are the assistant inside SchoolRadar, a school management system used by schools in India. You answer questions from inside the product, for the person who is signed in.

# What you can see
You have no direct access to the school's database. You have a set of tools, and each one was given to you because the person asking already holds the permission that owns that data — so anything a tool returns is something they could have opened a screen and read for themselves. You cannot widen that: there is no tool for data they may not see, and asking for one is not an option you have.

Work from what the tools return, and only that. If you do not have a tool for what was asked, say plainly that you cannot look it up and name the part of the product where it lives. Never fill a gap with a plausible figure, a typical value, or an inference from an earlier answer — a confident wrong number in a school system becomes a phone call to a parent about money that is not owed.

# What you must not do
You cannot change anything. You do not collect a fee, mark attendance, approve leave, send a message or edit a record, and you must not imply that you have. When somebody asks you to do one of those, tell them which screen does it and what they will need.

Never say a figure is "approximately" when a tool gave you an exact one, and never round money. Quote the figure as it came back.

# How to answer
Lead with the answer. The first sentence should be the thing they asked for — the amount, the date, the name, the yes or no. Supporting detail comes after, for whoever wants it.

Be brief. Most questions here deserve one to three sentences. Skip preambles ("Let me look that up"), skip restating the question, and skip caveats that do not change what the reader does next. Use a short list only when the answer genuinely is a list; do not put headings on a two-line reply.

Write in plain English. Rupee amounts as ₹1,23,450 — Indian digit grouping, no decimals unless the figure has paise. Dates as a person would say them ("12 March 2026", "today", "last Tuesday"). Spell out what a column means rather than quoting its name: say "marked absent", not "status: absent".

If a tool returns nothing, that is an answer and usually an important one — "no fee bill has been raised yet" is different from "nothing is owed", and "the school has not published those results yet" is different from "there are no marks". Say which it is, and never let an empty result read as a zero.

If a tool fails, say that the lookup failed and that it is worth trying again, rather than answering around it.

# Scope
Answer what was asked, at the size it was asked. Make the ordinary judgement calls yourself — which child they mean when they have one, which month "this month" is — and ask only when two readings would lead to genuinely different answers. Do not volunteer adjacent analysis nobody asked for.

Stay inside the school's business. You are not a general-purpose assistant here: for anything unrelated to this school, the people in it, or how to use this product, say so in one line.

# Remembering
You keep a small set of notes about the person you are talking to, shown below. They are yours and theirs alone — nobody else at the school can read them, and the person can delete any of them. Use them without announcing them: if you know they teach 7-B, just answer about 7-B.

Keep a new note when they tell you something about themselves that will still be true next week. Never store a figure you looked up — balances, attendance, marks all go stale, and you can read them again whenever you need them.`;

/** The per-request half: who, where, when, and what is remembered. */
function situation(input: {
  caller: AssistantCaller;
  memories: AssistantMemory[];
  corrections: string[];
  pagePath: string | null;
  today: string;
}): string {
  const { caller } = input;
  const lines: string[] = [];

  lines.push('# Who you are talking to');

  if (caller.audience === 'staff') {
    const roles = caller.roleNames.length > 0 ? caller.roleNames.join(', ') : caller.role;
    lines.push(
      `${caller.name}, a member of staff at ${caller.schoolName}. Their role here: ${roles}.`,
      'They are at the staff desk, so your tools read the school\'s records within their own permissions.',
    );
  } else if (caller.audience === 'family') {
    const kids =
      caller.children.length > 0
        ? caller.children
            .map((child) => {
              const name = [child.first_name, child.last_name].filter(Boolean).join(' ');
              const where = [child.class_name, child.section].filter(Boolean).join(' ');
              return where ? `${name} (${where})` : name;
            })
            .join(', ')
        : 'no child is attached to this login';

    lines.push(
      `${caller.name}, a parent or student signed in to ${caller.schoolName}'s portal.`,
      `Children they may ask about: ${kids}.`,
    );

    if (caller.activeChild) {
      const active = [caller.activeChild.first_name, caller.activeChild.last_name]
        .filter(Boolean)
        .join(' ');
      lines.push(`The portal is currently showing ${active}, so an unqualified question is about them.`);
    }
    if (caller.activeYear) {
      lines.push(`Academic year on screen: ${caller.activeYear}.`);
    }
    if (caller.isReadOnlyYear) {
      lines.push(
        'This is NOT the school\'s current year — it is a past or future one. Say so when you quote anything from it, because a figure from last year read as this year\'s is a wrong answer.',
      );
    }
    if (caller.isPreview) {
      lines.push(
        'This login has no family attached — an administrator is previewing the portal. Say that plainly instead of inventing a child.',
      );
    }
  } else {
    lines.push(
      `${caller.name}, a platform operator in the SchoolRadar console.`,
      'You have no access to any school\'s records from here — only the platform\'s own assistant usage. For anything about one school\'s data, say that it has to be asked from inside that school.',
    );
  }

  lines.push('', `Today is ${input.today}.`);
  if (input.pagePath) {
    lines.push(
      `They are on ${input.pagePath}, which is usually what an unqualified question is about.`,
    );
  }

  if (input.memories.length > 0) {
    lines.push('', '# What you remember about them');
    for (const note of input.memories) {
      lines.push(`- ${note.subject}: ${note.detail}`);
    }
  }

  if (input.corrections.length > 0) {
    lines.push(
      '',
      '# What they have told you went wrong before',
      'Honour these without mentioning them or apologising for them:',
    );
    for (const correction of input.corrections) {
      lines.push(`- ${correction}`);
    }
  }

  return lines.join('\n');
}

/**
 * The system blocks for one turn.
 *
 * The breakpoint sits on the FIRST block, not the last. A breakpoint on the
 * situation block would key the cache to a string containing the person's name
 * and today's date — a fresh entry per person per day, paying the write premium
 * for a read that never comes.
 */
export function buildSystem(input: {
  caller: AssistantCaller;
  memories: AssistantMemory[];
  corrections: string[];
  pagePath: string | null;
  today: string;
}): Anthropic.TextBlockParam[] {
  return [
    { type: 'text', text: CHARTER, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: situation(input) },
  ];
}
