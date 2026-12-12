import { NextResponse } from 'next/server';

import {
  previewAdmissionDocument,
  renderAdmissionDocument,
} from '@/features/admission/print-actions';
import { renderAdmissionReceipt } from '@/features/admission/receipt-actions';
import { canPrint } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * Admission printing for the phone: the school's OWN designs, rendered by the
 * same functions the web's print dialog calls.
 *
 * The app cannot render a template itself — the merge, the sanitiser, the
 * fill rules and the receipt layout all live here, and a second renderer in
 * Dart would print something the school did not design. So the phone asks for
 * the finished HTML and turns it into a PDF on the device, to print or share.
 *
 * `runAsMobileCaller` makes `requirePage` and `createClient` answer as the
 * bearer of the token, so every grant the web checks (`admissions:print`,
 * `admission_fees:print`) is checked here by the very same lines.
 *
 * One route, four acts, chosen by `action`:
 *  - `list`      the admission forms this record may be printed on
 *  - `questions` what a form asks that the record does not answer
 *  - `document`  one form, filled, as HTML
 *  - `receipt`   one application-fee receipt, as HTML
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  const action = typeof body.action === 'string' ? body.action : '';

  return asMobileCaller(request, 'You are not allowed to print admission records.', async () => {
    switch (action) {
      case 'list': {
        const session = await requirePage('admissions');
        const ctx = { role: session.role, permissions: session.permissions };
        const supabase = await createClient();
        const { data: templates } = await supabase
          .from('document_templates')
          .select('id, name, stage, page_size')
          .eq('kind', 'admission')
          .eq('is_active', true)
          .order('name');
        return {
          ok: true,
          canPrintForms: canPrint(ctx, 'admissions'),
          canPrintReceipts: canPrint(ctx, 'admission_fees'),
          templates: canPrint(ctx, 'admissions') ? (templates ?? []) : [],
        };
      }

      case 'questions': {
        const enquiryId = uuidOf(body, 'enquiryId');
        const templateId = uuidOf(body, 'templateId');
        if (!enquiryId || !templateId) return { ok: false, message: 'Name the record and the form.' };
        const result = await previewAdmissionDocument({ enquiryId, templateId });
        if (!result.ok) return { ok: false, message: result.error };
        const doc = result.data.documents[0];
        return {
          ok: true,
          templateName: result.data.templateName,
          questions: (doc?.questions ?? []).map((q) => ({
            token: q.token,
            label: q.label,
            value: q.value,
            type: q.type ?? null,
            options: q.options ?? null,
          })),
        };
      }

      case 'document': {
        const enquiryId = uuidOf(body, 'enquiryId');
        const templateId = uuidOf(body, 'templateId');
        if (!enquiryId || !templateId) return { ok: false, message: 'Name the record and the form.' };
        const fields =
          body.fields && typeof body.fields === 'object' && !Array.isArray(body.fields)
            ? (body.fields as Record<string, string>)
            : {};
        const result = await renderAdmissionDocument({
          enquiryId,
          templateId,
          fields,
          force: body.force === true,
        });
        if (!result.ok) {
          return { ok: false, message: result.error, notReady: Boolean(result.fieldErrors) };
        }
        return {
          ok: true,
          html: result.data.html,
          pageSize: result.data.pageSize,
          title: result.data.templateName,
          unresolved: result.data.unresolved,
        };
      }

      case 'receipt': {
        const receiptId = uuidOf(body, 'receiptId');
        if (!receiptId) return { ok: false, message: 'Name the receipt.' };
        const result = await renderAdmissionReceipt({ receiptId, mode: 'download' });
        if (!result.ok) return { ok: false, message: result.error };
        const r = result.data;
        if (r.status === 'not_configured') {
          return {
            ok: false,
            message:
              `No admission fee receipt has been designed for ${r.className ?? 'this class'}` +
              `${r.feeName ? ` and “${r.feeName}”` : ''}. Design one under Settings → Admission fee receipts.`,
          };
        }
        if (r.status === 'incomplete_record') {
          return { ok: false, message: `This record is missing ${r.missing.join(', ')}.` };
        }
        return { ok: true, html: r.html, title: r.title, filename: r.filename };
      }

      default:
        return { ok: false, message: 'Unknown print action.' };
    }
  });
}
