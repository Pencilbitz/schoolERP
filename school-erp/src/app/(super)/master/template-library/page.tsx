import type { Metadata } from 'next';

import { ConsolePageHeader } from '@/components/console/console-page';
import { can } from '@/features/platform/permissions';
import {
  countAdoptions,
  listLibraryTemplates,
} from '@/features/platform/template-library/queries';
import { requireModule } from '@/lib/platform/auth';

import { LibraryManager } from './library-manager';

export const metadata: Metadata = { title: 'Template library · Console' };
export const dynamic = 'force-dynamic';

/**
 * The designs every school can start from.
 *
 * ── Why the platform keeps a library at all ────────────────────────────────
 * A new school opens its template gallery and finds an empty page. There are a
 * few starter designs in the product, but they are HTML written into the
 * application source: invisible to support, unchangeable without a release, and
 * present for three of the twelve kinds. Every other kind asks a school to lay
 * out a transfer certificate from nothing.
 *
 * Curating them here means a margin that prints wrong on one school's printer
 * can be fixed on a Tuesday afternoon rather than in the next release, and the
 * other nine kinds can be filled in without touching application code.
 *
 * ── What a school gets ─────────────────────────────────────────────────────
 * A copy, never a link. See `adoptLibraryTemplate` for why: the school owns the
 * design from the moment it takes it, and an edit made here tomorrow cannot
 * change what a school prints tonight.
 */
export default async function TemplateLibraryPage() {
  const operator = await requireModule('template_library', 'view');
  const access = { role: operator.role };

  const [templates, adoptions] = await Promise.all([listLibraryTemplates(), countAdoptions()]);

  return (
    <>
      <ConsolePageHeader
        module="template_library"
        title="Template library"
        description="Schools can preview and copy these document designs. Changes here apply to the original design. Each school controls its own copy."
      />

      <LibraryManager
        templates={templates}
        adoptions={adoptions}
        canCreate={can(access, 'template_library', 'create')}
        canEdit={can(access, 'template_library', 'edit')}
        canDelete={can(access, 'template_library', 'delete')}
      />
    </>
  );
}
