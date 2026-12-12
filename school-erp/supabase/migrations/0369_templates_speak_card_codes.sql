/*
 * 0369 — one spelling, everywhere.
 *
 * ── What this changes ───────────────────────────────────────────────────────
 * Every stored design is rewritten from `{{token}}` to `$!{token}`. Nothing
 * about what prints moves: `renderTemplate` has resolved both spellings from
 * the same value map since the Card Codes landed, so this is the same
 * placeholder written the other way round.
 *
 * ── Why bother, if both already work ────────────────────────────────────────
 * Because a school reads its designs, and reading two spellings of the same
 * thing is a tax on every person who opens the editor. The designs these
 * schools arrive with — their own holistic cards, brought across from the ERP
 * whose vocabulary this product adopted — are written in Card Codes
 * throughout. Meeting them in that spelling means one thing to learn instead
 * of two, and the editor now inserts Card Codes, so without this migration a
 * design edited tomorrow would carry both.
 *
 * ── Why the BRACED form ─────────────────────────────────────────────────────
 * `$!{student_name}` and not `$!student_name`. A keyword dropped in the middle
 * of a sentence runs straight into the next word, and `$!student_nameand` is a
 * token nobody has — the braces are how Velocity ends a reference, and they are
 * exactly what the braces being replaced were already doing.
 *
 * ── The one behaviour that DOES change ──────────────────────────────────────
 * An unresolved `{{token}}` prints itself; an unresolved `$!` prints nothing.
 * So a token with nothing behind it stops being visible on the page and starts
 * being a silent blank. That is the compensating reason `checkTemplate` exists
 * and is run in the editor and again on save — and it is why the rewrite is
 * deliberately narrow: only `{{ }}` around a WELL-FORMED token is touched, so
 * anything brace-shaped that is not a token is left exactly as the school
 * typed it.
 *
 * Verified against all 133 stored designs before being written: 92 change, and
 * nothing brace-shaped falls outside the pattern.
 */

/** `{{ token }}` → `$!{token}`. Narrow on purpose — see above. */
create or replace function public.card_code_spelling(p_html text)
returns text language sql immutable as $$
  select regexp_replace(
           coalesce(p_html, ''),
           '\{\{\s*([a-z][a-z0-9_]*)\s*\}\}',
           '$!{\1}',
           'gi'
         );
$$;

update public.document_templates
   set html = public.card_code_spelling(html)
 where html ~* '\{\{\s*[a-z][a-z0-9_]*\s*\}\}';

update public.document_templates
   set draft_html = public.card_code_spelling(draft_html)
 where draft_html ~* '\{\{\s*[a-z][a-z0-9_]*\s*\}\}';

/*
 * History too. A version restored from before this migration would otherwise
 * put braces back into a design the editor now writes in Card Codes — and the
 * whole point is that a school never meets two spellings.
 */
update public.document_template_versions
   set html = public.card_code_spelling(html)
 where html ~* '\{\{\s*[a-z][a-z0-9_]*\s*\}\}';

update public.template_library
   set html = public.card_code_spelling(html)
 where html ~* '\{\{\s*[a-z][a-z0-9_]*\s*\}\}';

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_left int;
begin
  select count(*) into v_left
    from (
      select html from public.document_templates
      union all select draft_html from public.document_templates
      union all select html from public.document_template_versions
      union all select html from public.template_library
    ) as every(html)
   where every.html ~* '\{\{\s*[a-z][a-z0-9_]*\s*\}\}';

  if v_left > 0 then
    raise exception '0369: % design(s) still carry the braced spelling', v_left;
  end if;

  -- And the rewrite must have produced something readable rather than mush.
  if public.card_code_spelling('<td>{{ student_name }}</td>') <> '<td>$!{student_name}</td>' then
    raise exception '0369: the rewrite does not produce a Card Code';
  end if;

  -- Anything that is not a well-formed token is left alone.
  if public.card_code_spelling('<p>{{not a token}}</p>') <> '<p>{{not a token}}</p>' then
    raise exception '0369: the rewrite touched something that is not a token';
  end if;
end $$;
