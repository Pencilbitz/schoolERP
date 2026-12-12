'use client';

import { useState } from 'react';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EnquiryForm } from '@/features/admission/enquiry-form';
import { ConfirmAdmissionDialog } from '@/features/admission/workspace/confirm-admission-dialog';
import { DocumentsTab } from '@/features/admission/workspace/documents-tab';
import { EvaluationTab } from '@/features/admission/workspace/evaluation-tab';
import { FeesTab } from '@/features/admission/workspace/fees-tab';
import { FollowupsTab } from '@/features/admission/workspace/followups-tab';
import { HistoryTab } from '@/features/admission/workspace/history-tab';
import { MessagesTab } from '@/features/admission/workspace/messages-tab';
import { SiblingsPanel } from '@/features/admission/workspace/siblings-panel';
import { StageRail } from '@/features/admission/workspace/stage-rail';
import { isEnquiryLocked, stageIndex } from '@/features/admission/constants';
import type { EnquiryFormOptions, EnquiryWorkspaceData } from '@/features/admission/queries';
import type { SeatOptions } from '@/features/admission/seat-data';
import type { EnquiryTabKey } from '@/features/admission/workspace/tabs';
import type { AdmissionStage } from '@/types/database';

/**
 * The enquiry workspace: pipeline header plus one tab per aspect of the record.
 * The record itself stays editable until the admission is confirmed, after which
 * everything becomes read-only.
 *
 * ── Why the tab is state, seeded from the URL ──────────────────────────────
 * The same arrangement Admission setup uses, and for the same two reasons.
 *
 * It has to be seedable: `/admission/<id>?tab=fees` was accepted by the address
 * bar and ignored by the screen, so "look at what he has paid" could not be
 * sent to anybody, a reload always came back on Record, and no other screen
 * could send a clerk to the tab that answers its question.
 *
 * And it has to stay state after that. Every tab here is already rendered from
 * one server payload, so switching is instant; pushing a query parameter per
 * click would put a round trip and a history entry behind each one, and the
 * back button would then walk the seven tabs instead of leaving the record.
 */
export function EnquiryWorkspace({
  data,
  options,
  seat,
  initialTab = 'record',
  openConfirm = false,
  activeStages,
  canEdit,
  canCollectFees,
  canCompose,
}: {
  data: EnquiryWorkspaceData;
  options: EnquiryFormOptions;
  /** The price lists, optional heads and stops this class is offered (0499). */
  seat: SeatOptions;
  /** The tab named by `?tab=`, already checked against `ENQUIRY_TABS`. */
  initialTab?: EnquiryTabKey;
  /**
   * Open the confirmation dialog on arrival.
   *
   * Set by `?confirm=1`, which is how the admission list's own Confirm reaches
   * it: the dialog needs this record's sessions, sections and price lists, and
   * loading all three for every row of a 400-row list to power a menu item
   * would be a page load spent on a dialog nobody has opened yet. So the list
   * links here and the record opens it.
   */
  openConfirm?: boolean;
  /** The stages this school runs. Straight through to the rail — see its note. */
  activeStages: readonly AdmissionStage[];
  canEdit: boolean;
  canCollectFees: boolean;
  /**
   * Whether this user may write in the communication module — a third desk
   * beside admissions and admission fees, and asked separately for the same
   * reason those two are.
   */
  canCompose: boolean;
}) {
  const [confirming, setConfirming] = useState(openConfirm);
  const [tab, setTab] = useState<EnquiryTabKey>(initialTab);
  const { enquiry } = data;

  const locked = isEnquiryLocked(enquiry);
  const editable = canEdit && !locked;

  const sessionName =
    options.sessions.find((s) => s.id === enquiry.academic_session_id)?.name ?? null;
  const sections = enquiry.class_applied
    ? (options.sectionsByClass[enquiry.class_applied] ?? [])
    : [];

  return (
    <div className="space-y-6">
      <StageRail
        enquiry={enquiry}
        activeStages={activeStages}
        canEdit={canEdit}
        onConfirm={() => setConfirming(true)}
      />

      {/* Above the tabs, because a sibling already in the school changes how
          every tab is handled — the concession on Fees, the documents already
          on file, the number to ring on Follow-ups. */}
      <SiblingsPanel enquiryId={enquiry.id} siblings={data.siblings} canEdit={canEdit} />

      <Tabs value={tab} onValueChange={(value) => setTab(value as EnquiryTabKey)}>
        <div className="overflow-x-auto">
          <TabsList>
            <TabsTrigger value="record">Record</TabsTrigger>
            <TabsTrigger value="documents">
              Documents
              {data.enquiryDocuments.length > 0 && (
                <span className="ml-1.5 tabular-nums opacity-70">
                  {data.enquiryDocuments.filter((d) => d.status === 'collected').length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="fees">
              Fees
              {data.receipts.filter((r) => !r.deleted_at).length > 0 && (
                <span className="ml-1.5 tabular-nums opacity-70">
                  {data.receipts.filter((r) => !r.deleted_at).length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="evaluation">Entrance exam</TabsTrigger>
            <TabsTrigger value="followups">
              Follow-ups
              {data.followups.length > 0 && (
                <span className="ml-1.5 tabular-nums opacity-70">{data.followups.length}</span>
              )}
            </TabsTrigger>
            <TabsTrigger value="messages">
              Messages
              {data.messages.length > 0 && (
                <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[0.65rem] font-medium text-muted-foreground tabular-nums">
                  {data.messages.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="record">
          <EnquiryForm
            enquiry={enquiry}
            options={options}
            customFields={options.customFields}
            layout={options.layout}
            canEdit={editable}
            /*
             * Fees and transport are a section of the form, from the evaluation
             * step onward.
             *
             * Not earlier: an enquiry is a conversation, and asking which price
             * list a child will be billed on before anybody has decided to
             * offer them a seat is a question with no answer. From Evaluation
             * it is exactly the right question — the family is in the building
             * and the seat is about to be offered, and it is the last moment at
             * which the answer costs one conversation rather than three phone
             * calls.
             */
            seat={
              stageIndex(enquiry.status) >= stageIndex('evaluation') ? seat : null
            }
          />
        </TabsContent>

        <TabsContent value="documents">
          <DocumentsTab
            enquiry={enquiry}
            documentMaster={data.documentMaster}
            enquiryDocuments={data.enquiryDocuments}
            canEdit={editable}
          />
        </TabsContent>

        <TabsContent value="fees">
          <FeesTab
            enquiry={enquiry}
            receipts={data.receipts}
            applicationFees={data.applicationFees}
            actorNames={data.actorNames}
            sessionName={sessionName}
            canEdit={canCollectFees && !locked}
          />
        </TabsContent>

        <TabsContent value="evaluation">
          <EvaluationTab
            enquiry={enquiry}
            examSubjects={data.examSubjects}
            examMarks={data.examMarks}
            examRule={data.examRule}
            canEdit={editable}
            onConfirm={() => setConfirming(true)}
          />
        </TabsContent>

        <TabsContent value="followups">
          <FollowupsTab enquiry={enquiry} followups={data.followups} canEdit={canEdit} />
        </TabsContent>

        <TabsContent value="messages">
          <MessagesTab
            messages={data.messages}
            enquiryId={enquiry.id}
            canCompose={canCompose}
          />
        </TabsContent>

        <TabsContent value="history">
          <HistoryTab history={data.history} actorNames={data.actorNames} />
        </TabsContent>
      </Tabs>

      <ConfirmAdmissionDialog
        open={confirming}
        enquiry={enquiry}
        sessions={options.sessions}
        sections={sections}
        classes={options.classes}
        sectionsByClass={options.sectionsByClass}
        seat={seat}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}
