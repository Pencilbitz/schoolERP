'use client';

import { AgeCriteriaEditor } from './age-criteria-editor';
import { DocumentsManager } from './documents-manager';
import { EntryStagesCard } from './entry-stages-card';
import { EvaluationSetup } from './evaluation-setup';
import { OptionsCard } from './options-card';
import { PortalCard } from './portal-card';
import type { SetupTabKey } from './readiness';
import { ScopeCard } from './scope-card';
import { admissionSessionOf, type AdmissionSetupData } from './setup-data';
import { StagesCard } from './stages-card';
import { ValidationsCard } from './validations-card';

/**
 * One step's cards — the only place that says what a step is made of.
 *
 * The tabbed workspace and the guided setup both render this and nothing else,
 * so a card added to a step appears on both the same day. That is the whole
 * reason it is a component rather than a `switch` inside each screen: those two
 * switches drifted the moment one of them was edited, and a wizard that
 * configures less than the tab it claims to walk is worse than no wizard.
 *
 * Every card here saves itself, against its own server action, exactly as it
 * did when each of these was a page of its own. Neither surface owns a draft.
 */

/** The sentence above a step's cards — what it decides, and why it is here. */
export const STEP_INTROS: Record<SetupTabKey, string> = {
  steps:
    'How an admission travels through your school, from the first phone call to a student record. Set this first — it decides what the rest of this page is configuring.',
  scope:
    'Which year you are admitting into, and which classes still have seats. Nothing can be applied for until a session and at least one of its classes are open.',
  age: 'The youngest and oldest a child may be for each class. Ranges are stored whether or not the check is switched on, and applied only when it is.',
  documents:
    'The checklist a clerk works through when an applicant arrives at the counter. A document with no class scope is collected for every class.',
  exam: 'The papers each class sits and what a candidate has to score to pass. Marks entered on a candidate’s Entrance exam tab are scored against this.',
  rules:
    'What has to be done before a record is allowed to move to the next step. Turn these on and the system holds the line instead of the person at the desk.',
  form: 'The form on your website that parents fill in themselves, and the link you give them.',
};

export function SetupStep({ step, data }: { step: SetupTabKey; data: AdmissionSetupData }) {
  const { canEdit } = data;

  switch (step) {
    case 'steps':
      return (
        <div className="space-y-5">
          <StagesCard skipped={data.skipped} canEdit={canEdit} />
          <EntryStagesCard
            skipped={data.skipped}
            directEntry={data.directEntry}
            canEdit={canEdit}
          />
        </div>
      );

    case 'scope':
      return (
        <ScopeCard
          sessions={data.sessions}
          classes={data.classes}
          boards={data.boards}
          canEdit={canEdit}
        />
      );

    case 'age':
      return (
        <AgeCriteriaEditor
          classes={data.ageCriteria.classes}
          initial={data.ageCriteria.initial}
          mode={data.ageCriteria.mode}
          reference={data.ageCriteria.reference}
          referenceDate={data.ageCriteria.referenceDate}
          today={data.ageCriteria.today}
          enforced={data.options.age_criteria === true}
          canEdit={canEdit}
        />
      );

    case 'documents':
      return (
        <DocumentsManager
          documents={data.documents}
          classNames={data.documentClassNames}
          canEdit={canEdit}
        />
      );

    case 'exam':
      return (
        <div className="@container min-w-0">
          <EvaluationSetup
            subjects={data.examSubjects}
            rules={data.examRules}
            classNames={data.examClassNames}
            canEdit={canEdit}
          />
        </div>
      );

    case 'rules':
      return <ValidationsCard validations={data.validations} canEdit={canEdit} />;

    case 'form':
      return (
        <div className="space-y-5">
          <PortalCard
            settings={data.settings}
            schoolCode={data.schoolCode}
            subdomain={data.subdomain}
            admissionSessionName={admissionSessionOf(data)?.name ?? null}
            canEdit={canEdit}
          />
          <OptionsCard options={data.options} canEdit={canEdit} />
        </div>
      );
  }
}
