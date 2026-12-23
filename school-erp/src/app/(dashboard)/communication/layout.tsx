import type { ReactNode } from 'react';

import styles from './communication-layout.module.css';

export default function CommunicationLayout({ children }: { children: ReactNode }) {
  // `space-y-5`, the same as the shell's own column: this wrapper makes every
  // page's header and sections its children, so without it they sat flush
  // against each other with no gap at all.
  return <div className={`${styles.workspace} space-y-5`}>{children}</div>;
}
