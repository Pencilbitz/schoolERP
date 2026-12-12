import { Eye, Flag, Mail, MessagesSquare, Send, Wallet, type LucideIcon } from '@/components/icons';
import type { PageKey } from '@/lib/auth/permissions';

export type CommunicationSettingKey =
  | 'mail'
  | 'gateways'
  | 'routing'
  | 'chat'
  | 'chat-activity'
  | 'chat-monitors'
  | 'chat-reports';

export interface CommunicationSettingEntry {
  key: CommunicationSettingKey;
  title: string;
  description: string;
  icon: LucideIcon;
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
    description: 'Sender addresses, gateways and channel policy',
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
      {
        key: 'gateways',
        href: null,
        title: 'SMS & Email Gateways',
        description: 'The platform team manages the provider, sender ID and credentials.',
        icon: Send,
        page: 'communication',
        tone: 'info',
        badge: 'Platform-managed',
      },
      {
        key: 'routing',
        href: '/settings/message-routing',
        title: 'Channel Policy',
        description: 'Choose which channel is used when more than one is available.',
        icon: Wallet,
        page: 'settings',
        tone: 'success',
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
