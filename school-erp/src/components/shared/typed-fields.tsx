'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** A line a design asks for that nothing in the record answers. */
export interface TypedField {
  token: string;
  label: string;
  value: string;
}

/**
 * The lines a document asks for that no table holds.
 *
 * Conduct on a transfer certificate is the case this exists for: it has been on
 * the paper forever and has never had a column behind it, so it printed blank
 * and left the clerk with a pen. Every certificate has one or two of these —
 * the purpose a bonafide is for, the class a child was promoted to, a remark a
 * head wants on this one and not the next.
 *
 * ── Why nothing here is required ───────────────────────────────────────────
 * A school that leaves conduct blank on purpose — the head signs it by hand,
 * the child left mid-term and nobody will vouch — has to be able to print. A
 * required box would be this product deciding what a school's own certificate
 * must say.
 *
 * ── Why it is shared rather than copied ────────────────────────────────────
 * Letters, transfer certificates and identity cards all ask the same question
 * of whoever issues them, and three copies of this form would be three places
 * for "what did we type last time" to be answered differently.
 */
export function TypedFields({
  questions,
  onChange,
  disabled,
}: {
  questions: TypedField[];
  onChange: (token: string, value: string) => void;
  disabled?: boolean;
}) {
  if (questions.length === 0) return null;

  return (
    <div className="space-y-3 rounded-lg border border-border bg-surface/60 p-3">
      <p className="text-xs text-muted-foreground">
        This design asks for {questions.length === 1 ? 'a line' : `${questions.length} lines`} the
        record cannot answer. What you type is kept with the certificate, so a reprint says the same
        thing.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {questions.map((question) => (
          <div key={question.token} className="space-y-1.5">
            <Label htmlFor={`field-${question.token}`}>{question.label}</Label>
            <Input
              id={`field-${question.token}`}
              defaultValue={question.value}
              disabled={disabled}
              onChange={(event) => onChange(question.token, event.target.value)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
