import type { ReactNode } from 'react';

import styles from './communication-layout.module.css';

export default function CommunicationLayout({ children }: { children: ReactNode }) {
  return <div className={styles.workspace}>{children}</div>;
}
