import type { ReactNode } from 'react';

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <div className="settings-workspace min-w-0 space-y-4">{children}</div>;
}
