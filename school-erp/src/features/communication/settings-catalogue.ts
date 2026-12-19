import { Eye, Flag, Mail, MessagesSquare, type AppIcon } from '@/components/icons';
import type { PageKey } from '@/lib/auth/permissions';

export type CommunicationSettingKey =
  | 'mail'
  | 'chat'
  | 'chat-activity'
  | 'chat-monitors'
  | 'chat-reports';

export interface CommunicationSettingEntry {
  key: CommunicationSettingKey;
  title: string;
  description: string;
  icon: AppIcon;
  page: PageKey;
  tone: 'primary' | 'success' | 'warning' | 'info' | 'destructive' | 'neutral';
  href: string | null;
  badge?: string;
}

export interface CommunicationSettingSection {
  slug: string;
  title: string;
  description: string;
  entries: CommunicationSettingEntry[];
}

export const COMMUNICATION_SETTINGS: CommunicationSettingSection[] = [
  {
    slug: 'delivery',
    title: 'Delivery',
    description: 'The address this school sends email from',
    entries: [
      {
        key: 'mail',
        href: '/settings/mail-sender',
        title: 'Mail Sender',
        description: 'The address this school sends email from, and its verification',
        icon: Mail,
        page: 'settings',
        tone: 'primary',
      },
    ],
  },
  {
    slug: 'engagement',
    title: 'Chat & Moderation',
    description: 'Conversation permissions, supervisors and moderation',
    entries: [
      {
        key: 'chat',
        href: '/settings/chat-settings',
        title: 'Chat Permissions',
        description: 'Who may start a conversation with whom',
        icon: MessagesSquare,
        page: 'communication_chat',
        tone: 'neutral',
      },
      {
        key: 'chat-activity',
        href: '/settings/chat-activity',
        title: 'Chat History Log',
        description: 'Every message, reaction, group change and Smart Group sync — append-only',
        icon: MessagesSquare,
        page: 'audit_logs',
        tone: 'destructive',
      },
      {
        key: 'chat-monitors',
        href: '/settings/chat-monitors',
        title: 'Chat Supervisors',
        description: 'Staff who may silently view a class or department group’s conversation',
        icon: Eye,
        page: 'audit_logs',
        tone: 'destructive',
      },
      {
        key: 'chat-reports',
        href: '/settings/chat-reports',
        title: 'Chat Moderation',
        description: 'Flagged messages, blocked-word filters and reports awaiting review',
        icon: Flag,
        page: 'communication_chat',
        tone: 'destructive',
      },
    ],
  },
];
