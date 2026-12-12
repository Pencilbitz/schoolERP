import {
  BookOpen,
  CalendarDays,
  TrendingUp,
  Users,
} from '@/components/icons';
import type { Metadata } from 'next';
import { Noto_Sans } from 'next/font/google';
import Image from 'next/image';

import { brandingForHost } from '@/features/auth/branding';
import { listSavedAccounts } from '@/lib/auth/account-vault';
import { isMasterCode } from '@/lib/auth/master-code';

import { SignInForm } from './signin-form';
import styles from './signin.module.css';

const sans = Noto_Sans({ subsets: ['latin'], display: 'swap' });

const PRODUCT = 'School ERP';

export async function generateMetadata(): Promise<Metadata> {
  const school = await brandingForHost();
  const own = school && !isMasterCode(school.code) ? school : null;

  return {
    title: { absolute: `Sign in · ${own?.name ?? PRODUCT}` },
    ...(own?.logo_url && { icons: { icon: own.logo_url, apple: own.logo_url } }),
  };
}

/**
 * Where to go AFTER signing in, when the request that bounced here said.
 *
 * Only a path, never a URL: `next=https://elsewhere/` would be an open redirect
 * on the school's own domain, and `//evil.example` is a protocol-relative URL
 * that starts with a slash, which is why the second test is there.
 */
function safeNext(value: string | string[] | undefined): string | null {
  const next = typeof value === 'string' ? value.trim() : null;
  if (!next || !next.startsWith('/') || next.startsWith('//')) return null;
  return next;
}

const FEATURES = [
  { label: 'Track Attendance', Icon: CalendarDays },
  { label: 'Manage Academics', Icon: BookOpen },
  { label: 'Connect with Teachers & Parents', Icon: Users },
  { label: 'Monitor Progress', Icon: TrendingUp },
];

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string | string[] }>;
}) {
  const [params, accounts, hostSchool] = await Promise.all([
    searchParams,
    listSavedAccounts(),
    brandingForHost(),
  ]);
  // On a school's own address the school's name and logo replace the product's.
  const own = hostSchool && !isMasterCode(hostSchool.code) ? hostSchool : null;

  return (
    <div className={`${styles.root} ${sans.className}`}>
      <div aria-hidden className={styles.blob} />
      <svg aria-hidden className={styles.wave} viewBox="0 0 1821 290" preserveAspectRatio="none">
        <path
          fill="#a47dab"
          fillOpacity="0.18"
          d="M0 0C90 70 200 140 420 150S800 215 960 170S1300 20 1500 60S1760 120 1821 40V290H0Z"
        />
        <path
          fill="#a47dab"
          fillOpacity="0.3"
          d="M0 40C120 160 320 215 560 200S940 250 1150 165S1520 110 1650 150S1780 140 1821 110V290H0Z"
        />
      </svg>

      <header className={styles.header}>
        <div className={styles.brand}>
          <Image
            src={own?.logo_url ?? '/brand/school-erp-logo.webp'}
            alt=""
            width={108}
            height={80}
            priority
            unoptimized={Boolean(own?.logo_url)}
            className={styles.logo}
          />
          <span aria-hidden className={styles.rule} />
          <h1 className={styles.name}>
            {own ? (
              own.name
            ) : (
              <>
                School <span>ERP</span>
              </>
            )}
          </h1>
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.hero}>
          <Image
            src="/brand/school-erp-students.webp"
            alt=""
            width={1333}
            height={1180}
            priority
            className={styles.students}
          />

          <div className={styles.intro}>
            <p className={styles.welcome}>Welcome to</p>
            <p className={styles.big}>
              School <em>ERP</em>
            </p>
            <p className={styles.lead}>A smarter way to manage your school activities.</p>
            <ul className={styles.features}>
              {FEATURES.map(({ label, Icon }) => (
                <li key={label}>
                  <span>
                    <Icon aria-hidden />
                  </span>
                  {label}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className={styles.card}>
          <SignInForm accounts={accounts} initialError={params.error} next={safeNext(params.next)} />
        </section>
      </main>
    </div>
  );
}
