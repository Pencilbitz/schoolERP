import type { ReactNode } from 'react';

import styles from './examinations.module.css';

export default function ExaminationsLayout({ children }: { children: ReactNode }) {
  return <div className={styles.workspace}>{children}</div>;
}
