import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getChatSettings } from '@/features/chat/settings';
import { listChatTemplates } from '@/features/chat/queries';
import {
  deleteChatTemplate,
  noteTemplateUsed,
  saveChatTemplate,
  listChatTemplates as listChatTemplatesAction,
} from '@/features/chat/actions';
import { TemplatePicker } from '@/features/chat/template-picker';
import { ChatSettingsForm } from './chat-settings-form';

export const metadata: Metadata = { title: 'Chat settings' };

/**
 * Who may START a conversation, by relationship (0296).
 *
 * ── The one control, not one of two ────────────────────────────────────────
 * This screen's description used to send the reader to "Chat permissions" for
 * the half about roles. 0297 retired that matrix — `chat_roles_may_interact`
 * now delegates here, and the matrix page is gone — so the sentence pointed at
 * a screen that no longer exists and split one policy into two in the reader's
 * head. These switches are the whole answer.
 *
 * What they express that a role grid could not: "may THIS teacher talk to THIS
 * parent" — class teacher of their child, subject teacher of their section, and
 * whether the assistant and additional teachers count as either.
 */
export default async function ChatSettingsPage() {
  const session = await requirePage('communication_chat');
  const supabase = await createClient();
  const [settings, templates] = await Promise.all([
    getChatSettings(supabase, session.schoolId),
    listChatTemplates(supabase),
  ]);

  return (
    <>
      <PageHeader
        title="Chat settings"
        description="Who may start a conversation with whom. A class teacher and a parent in their own section, a subject teacher and a parent of a section they teach, and staff among themselves. Administrators can always reach anyone, and so can office staff who do not teach a child."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Chat settings' }]}
      />
      <ChatSettingsForm
        initial={settings}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'communication_chat')}
      />

      {/*
        The saved replies live here as well as in the composer's own popover —
        same component, same list. Settings is where somebody goes to tidy the
        school's standard answers; the composer is where they notice they need
        one. Neither is the "real" place, so neither sends you to the other.
      */}
      <section className="mt-6 rounded-none border border-border/80 bg-card shadow-xs">
        <div className="border-b border-border/80 px-4 py-3">
          <h2 className="text-sm font-extrabold">Saved replies</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            The sentences your office writes every week. Give one a shortcut and typing{' '}
            <span className="rounded bg-muted px-1 font-mono text-[10px]">/name</span> in the composer becomes the
            whole message. Shared replies are usable by everyone and editable only with the chat edit grant.
          </p>
        </div>
        <TemplatePicker
          variant="settings"
          initialTemplates={templates}
          actions={{
            listChatTemplates: listChatTemplatesAction,
            saveChatTemplate,
            deleteChatTemplate,
            noteTemplateUsed,
          }}
        />
      </section>
    </>
  );
}
