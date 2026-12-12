import { redirect } from 'next/navigation';

/** Folded into Admission setup. See the note on `age-criteria/page.tsx`. */
export default function EvaluationSetupPage() {
  redirect('/settings/admission-setup?tab=exam');
}
