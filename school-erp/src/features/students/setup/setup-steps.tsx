'use client';

import Link from 'next/link';
import {
  ClipboardList,
  FileText,
  IdCard,
  Layers,
  LogOut,
  Mail,
  ShieldAlert,
} from '@/components/icon-set';

import { Callout } from '@/components/shared/setup/shell';
import { Button } from '@/components/ui/button';
import { DisciplineSettingsForm } from '@/features/discipline/settings-form';
import { StudentDocumentsManager } from '@/features/students/documents-checklist';
import { ExitApprovalCard } from '@/features/students/exit-approval-card';

import { readinessFor, type StudentSetupData } from './setup-data';
import type { StudentSetupKey } from './readiness';
import { StepPanel } from '@/components/shared/setup/step-panel';

/**
 * One step's cards — the only place that says what a student step is made of.
 *
 * The workspace at Settings → Students and the guided walk both render this and
 * nothing else, so a card added to a step appears on both the same day. That is
 * the whole reason it is a component rather than a `switch` inside each screen:
 * those two switches drifted the moment one of them was edited on the admission
 * side, and a guide that configures less than the screen it claims to walk is
 * worse than no guide.
 *
 * Every card here saves itself, against its own server action, exactly as it
 * does on the screen it came from. Neither surface owns a draft.
 */

/** The sentence above a step's cards — what it decides, and why it is here. */
export const STEP_INTROS: Record<StudentSetupKey, string> = {
  roll: 'Where a child is filed. A student record names a class and a section, so both have to exist before anybody can be enrolled — this is the one step that is not really about students at all.',
  record:
    'What the record asks. Fields you never fill in are fields somebody has to skip past on every admission, and a field you need but never made mandatory is the one that turns up empty three months later.',
  documents:
    'The paperwork an enrolled child’s file is expected to hold — separate from the admission checklist, which is what an applicant hands over at the counter. A document with no class scope is collected for every class.',
  identity:
    'The card a child carries. It is chosen by the child’s class, so a design that is not mapped to one can never be picked, however finished it looks.',
  letters:
    'What you hand a family on paper. Letters are picked by name when you issue them; the transfer certificate is chosen by class, and it is the one document a child cannot enrol elsewhere without.',
  exits: 'How a child leaves, and whether that takes one person or two. The rule here is read every time an exit is raised.',
  conduct:
    'How an incident is filed and when a run of them stops being the class teacher’s problem. Nothing here reports anything on its own — it decides what the report form offers and what it does next.',
};

export function StudentSetupStep({
  step,
  data,
}: {
  step: StudentSetupKey;
  data: StudentSetupData;
}) {
  const { canEdit } = data;
  // The same seven verdicts the checklist and the rail read, so a panel can
  // never disagree with the row that opened it.
  const status = Object.fromEntries(
    readinessFor(data).map((entry) => [entry.key, entry.status]),
  ) as Record<StudentSetupKey, ReturnType<typeof readinessFor>[number]['status']>;

  switch (step) {
    case 'roll':
      return (
        <StepPanel
          icon={Layers}
          title="Classes and sections"
          description="The classes this school runs and the sections inside them. A student record names both."
          tone="info"
          status={status.roll}
          canEdit={canEdit}
          facts={[
            {
              label: 'Classes',
              value: data.classCount === 0 ? 'None yet' : String(data.classCount),
              warn: data.classCount === 0,
            },
            {
              label: 'Sections',
              value: data.sectionCount === 0 ? 'None yet' : String(data.sectionCount),
              warn: data.sectionCount === 0,
            },
            {
              label: 'On the roll',
              value:
                data.studentCount === 0
                  ? 'Nobody enrolled'
                  : data.studentCount.toLocaleString(),
            },
          ]}
          href="/settings/classes"
          linkLabel="Open Classes & sections"
          secondary={[
            { href: '/settings/academic-sessions', label: 'Academic sessions' },
            { href: '/settings/houses', label: 'Houses' },
          ]}
          note="Classes belong to an academic session, so a new year needs its classes opened before its roll can be filled."
        />
      );

    case 'record':
      return (
        <StepPanel
          icon={ClipboardList}
          title="The student record form"
          description="Which fields appear, under which headings, in what order, and which of them are mandatory."
          tone="primary"
          status={status.record}
          canEdit={canEdit}
          facts={[
            {
              label: 'Arrangement',
              value: data.layoutCustomised ? 'Arranged for this school' : 'As shipped',
              warn: !data.layoutCustomised,
            },
            {
              label: 'Your own questions',
              value:
                data.customFieldCount === 0 ? 'None added' : String(data.customFieldCount),
            },
          ]}
          href="/settings/form-fields/student"
          linkLabel="Arrange the student form"
          secondary={[{ href: '/settings/custom-fields', label: 'Custom fields' }]}
          note="Default fields and your own custom fields sit together on the same screen. A question you add there appears here."
        />
      );

    case 'documents':
      return (
        <StudentDocumentsManager
          documents={data.documents}
          classNames={data.classNames}
          canEdit={canEdit}
        />
      );

    case 'identity':
      return (
        <StepPanel
          icon={IdCard}
          title="Identity card"
          description="One card at 54 by 86mm. When you print, a full sheet of cards is produced. The design is chosen by the child's class."
          tone="info"
          status={status.identity}
          canEdit={canEdit}
          facts={[
            {
              label: 'Card designs',
              value: data.idCards.total === 0 ? 'None' : String(data.idCards.total),
              warn: data.idCards.total === 0,
            },
            {
              label: 'With something drawn',
              value: `${data.idCards.drawn} of ${data.idCards.total}`,
              warn: data.idCards.total > 0 && data.idCards.drawn === 0,
            },
            {
              label: 'Mapped to a class',
              value: `${data.idCards.mapped} of ${data.idCards.drawn}`,
              warn: data.idCards.drawn > 0 && data.idCards.mapped === 0,
            },
          ]}
          href="/settings/id-card"
          linkLabel="Open the card designer"
          secondary={[{ href: '/students/id-cards', label: 'Print cards' }]}
          note="A design with nothing on it still shows in every picker, but every print path refuses it. That is why an empty one counts as a gap here, not as a card."
        />
      );

    case 'letters':
      return (
        <StepPanel
          icon={Mail}
          title="Letters and the transfer certificate"
          description="Bonafide and other letters, and the certificate a child cannot enrol elsewhere without."
          tone="warning"
          status={status.letters}
          canEdit={canEdit}
          facts={[
            {
              label: 'Letter designs',
              value: data.letters.drawn === 0 ? 'None drawn' : String(data.letters.drawn),
            },
            {
              label: 'Transfer certificate',
              value:
                data.transferCertificates.drawn === 0
                  ? data.transferCertificates.total > 0
                    ? 'Blank design'
                    : 'None'
                  : `${data.transferCertificates.drawn} drawn`,
              warn: data.transferCertificates.drawn === 0,
            },
            {
              label: 'TC mapped to a class',
              value: `${data.transferCertificates.mapped} of ${data.transferCertificates.drawn}`,
              warn:
                data.transferCertificates.drawn > 0 && data.transferCertificates.mapped === 0,
            },
          ]}
          href="/settings/letter-templates"
          linkLabel="Open letter designs"
          secondary={[
            { href: '/settings/transfer-certificate', label: 'Transfer certificate' },
            { href: '/students/letters', label: 'Issue a letter' },
          ]}
          note="Letters are chosen by name at the moment you issue one, so they need no class mapping. The transfer certificate is chosen by class, exactly as the identity card is."
        />
      );

    case 'exits':
      return (
        <div className="space-y-5">
          <ExitApprovalCard
            required={data.exitApprovalRequired}
            named={data.exitRoute.named}
            candidates={data.exitRoute.candidates}
            stranded={data.exitRoute.stranded}
            canEdit={canEdit}
            canEditRoute={data.canEditExitRoute}
          />

          <Callout icon={LogOut} tone="muted">
            <p>
              Some lines a certificate asks for are held in no table — conduct above all.
              These are typed when the certificate is issued and kept with it.
              They come from your own transfer certificate design, so adding a
              line to the design adds a box to the dialog.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline">
                <Link href="/settings/approvals#student_exit">Who approves an exit</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/students/exits">Exits &amp; TC desk</Link>
              </Button>
            </div>
          </Callout>
        </div>
      );

    case 'conduct':
      return (
        <div className="space-y-5">
          <DisciplineSettingsForm
            settings={data.discipline}
            roles={data.roles}
            canEdit={canEdit}
          />

          <Callout
            icon={ShieldAlert}
            tone={data.activeIncidentTypeCount === 0 ? 'warning' : 'muted'}
          >
            <p>
              {data.activeIncidentTypeCount === 0
                ? 'No incident type is in use, so the report form has nothing to file an incident under. The rules above cannot fire until at least one exists.'
                : `${data.activeIncidentTypeCount} incident ${data.activeIncidentTypeCount === 1 ? 'type is' : 'types are'} in use. Retiring one keeps it on past incidents and takes it off the report form.`}
            </p>
            <div className="mt-2">
              <Button asChild size="sm" variant="outline">
                <Link href="/settings/discipline/incident-types">Incident types</Link>
              </Button>
            </div>
          </Callout>
        </div>
      );
  }
}

/** The icon each step wears on the workspace's tabs. */
export const STEP_ICONS: Record<StudentSetupKey, typeof Layers> = {
  roll: Layers,
  record: ClipboardList,
  documents: FileText,
  identity: IdCard,
  letters: Mail,
  exits: LogOut,
  conduct: ShieldAlert,
};
