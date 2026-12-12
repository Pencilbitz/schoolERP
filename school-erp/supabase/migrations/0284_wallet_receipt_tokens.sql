-- =============================================================================
-- 0284 — THE WALLET RECEIPT'S TOKENS, AND THE SEED THAT KEEPS MISSING THEM.
--
-- ── Part one: the tokens ───────────────────────────────────────────────────
-- 0283 gave the wallet deposit receipt a kind, a designer and a number. What a
-- bursar opening that designer actually needs is the Labels panel to offer the
-- three facts the paper is FOR:
--
--   {{wallet_no}}      the deposit receipt's own number
--   {{held_amount}}    what is being held — which on a deposit is the whole
--                      receipt, and on a payment that kept its change is not
--   {{wallet_balance}} what the family has on account after this
--
-- The last is the one that makes the paper worth printing. A parent leaving
-- ₹60,000 wants a document saying the school now holds ₹60,000 for them, and
-- until this token exists the best the design can say is what today's payment
-- was — which is what the fee receipt already said, wrongly.
--
-- Filed under Fee-Receipt-Details, on 0276's reasoning: the receipt, the note,
-- the voucher and this are laid out by one person in one sitting, and a
-- category holding three labels is a place to lose them.
--
-- ── Part two: a bug 0276 left, fixed here because it is the same list ──────
-- `template_merge_fields` is per school, so a token has to be seeded TWICE —
-- once across the schools that already exist, and once inside
-- `seed_school_defaults` so a school created tomorrow gets it too.
--
-- 0276 did the first and not the second. Every school created since then has a
-- designer whose Labels panel is missing `cancellation_no`, `refund_no`,
-- `reason`, `approved_by` and `decided_on` — the five tokens the two reversal
-- documents are built out of — and the failure is silent: the designer opens,
-- the panel simply does not list them, and a bursar concludes the product
-- cannot print an approver's name.
--
-- Fixed here rather than in a migration of its own because it is literally the
-- same statement: this one has to extend `seed_school_defaults` for the wallet
-- tokens, and adding three while leaving five broken beside them would be a
-- decision somebody has to justify later.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The schools that already exist                                          */
/*                                                                            */
/* A cross join and not a template, because the table is per school. `where    */
/* not exists` rather than `on conflict`, matching 0276 — a school that has    */
/* renamed one of these labels keeps its own name for it.                      */
/* -------------------------------------------------------------------------- */

insert into public.template_merge_fields
       (school_id, category, label, token, source_key, sort_order)
select s.id, 'Fee-Receipt-Details', f.label, f.token, f.token, f.sort_order
  from public.schools s
  cross join (values
    ('Wallet Receipt No',  'wallet_no',       310),
    ('Held on Account',    'held_amount',     311),
    ('Wallet Balance',     'wallet_balance',  312)
  ) as f(label, token, sort_order)
 where not exists (
   select 1 from public.template_merge_fields m
    where m.school_id = s.id and m.token = f.token
 );

/* And the five 0276 seeded for existing schools but never taught the seed. Any
   school created after 0276 is missing them; this reaches those. */
insert into public.template_merge_fields
       (school_id, category, label, token, source_key, sort_order)
select s.id, 'Fee-Receipt-Details', f.label, f.token, f.token, f.sort_order
  from public.schools s
  cross join (values
    ('Cancellation No',    'cancellation_no', 300),
    ('Refund Voucher No',  'refund_no',       301),
    ('Document No',        'document_no',     302),
    ('Receipt Date',       'receipt_date',    303),
    ('Amount',             'amount',          304),
    ('Reason',             'reason',          306),
    ('Approved By',        'approved_by',     307),
    ('Decided On',         'decided_on',      308)
  ) as f(label, token, sort_order)
 where not exists (
   select 1 from public.template_merge_fields m
    where m.school_id = s.id and m.token = f.token
 );


/* -------------------------------------------------------------------------- */
/* 2. And every school created from here on                                   */
/*                                                                            */
/* The function is restated whole — it is a `create or replace` and there is   */
/* no other way — so the body below was read back off the live database        */
/* immediately before it was written, rather than copied from whichever        */
/* migration last touched it. That is the discipline 0282 exists because       */
/* nobody kept, and 0283 restates for the same reason.                         */
/*                                                                            */
/* `on conflict do nothing` is the original's and is kept: this is called on a */
/* school that may already have been half-provisioned.                         */
/* -------------------------------------------------------------------------- */

create or replace function public.seed_school_defaults(p_school_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.template_merge_fields
         (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'Student-Personal-Details', 'Student Name',    'student_name',    'student_name', 1),
    (p_school_id, 'Student-Personal-Details', 'Admission No',    'admission_no',    'admission_no', 2),
    (p_school_id, 'Student-Personal-Details', 'Roll No',         'roll_no',         'roll_no', 3),
    (p_school_id, 'Student-Personal-Details', 'Class',           'class_name',      'class_name', 4),
    (p_school_id, 'Student-Personal-Details', 'Section',         'section',         'section', 5),
    (p_school_id, 'Student-Personal-Details', 'Date of Birth',   'dob',             'dob', 6),
    (p_school_id, 'Student-Personal-Details', 'Gender',          'gender',          'gender', 7),
    (p_school_id, 'Student-Personal-Details', 'Blood Group',     'blood_group',     'blood_group', 8),
    (p_school_id, 'Student-Personal-Details', 'Aadhaar No',      'aadhaar_no',      'aadhaar_no', 9),
    (p_school_id, 'Student-Personal-Details', 'Address',         'address',         'address', 10),
    (p_school_id, 'Student-Personal-Details', 'Admission Date',  'admission_date',  'admission_date', 11),
    (p_school_id, 'Parent-Contact-Details',   'Father Name',     'father_name',     'father_name', 20),
    (p_school_id, 'Parent-Contact-Details',   'Mother Name',     'mother_name',     'mother_name', 21),
    (p_school_id, 'Parent-Contact-Details',   'Guardian Name',   'guardian_name',   'guardian_name', 22),
    (p_school_id, 'Parent-Contact-Details',   'Mobile',          'mobile',          'mobile', 23),
    (p_school_id, 'Parent-Contact-Details',   'Email',           'email',           'email', 24),
    (p_school_id, 'Parent-Contact-Details',   'Father Mobile',   'father_mobile',   'father_mobile', 25),
    (p_school_id, 'Parent-Contact-Details',   'Occupation',      'occupation',      'occupation', 26),
    (p_school_id, 'Parent-Contact-Details',   'Annual Income',   'annual_income',   'annual_income', 27),
    (p_school_id, 'Previous-School-Details',  'Previous School', 'previous_school', 'previous_school', 30),
    (p_school_id, 'Previous-School-Details',  'Board',           'board',           'board', 31),
    (p_school_id, 'Previous-School-Details',  'Percentage %',    'percentage',      'percentage', 32),
    (p_school_id, 'School-Setup',             'School Name',     'school_name',     'school_name', 40),
    (p_school_id, 'School-Setup',             'School Address',  'school_address',  'school_address', 41),
    (p_school_id, 'School-Setup',             'School Phone',    'school_phone',    'school_phone', 42),
    (p_school_id, 'School-Setup',             'School Email',    'school_email',    'school_email', 43),
    (p_school_id, 'School-Setup',             'Board',           'school_board',    'school_board', 44),
    (p_school_id, 'School-Setup',             'Academic Year',   'academic_year',   'academic_year', 45),
    (p_school_id, 'School-Setup',             'Today''s Date',   'date',            'date', 46),
    (p_school_id, 'Fee-Receipt-Details',      'Receipt No',      'receipt_no',      'receipt_no', 50),
    (p_school_id, 'Fee-Receipt-Details',      'Amount',          'fee_amount',      'fee_amount', 51),
    (p_school_id, 'Fee-Receipt-Details',      'Amount in Words', 'amount_words',    'amount_words', 52),
    (p_school_id, 'Fee-Receipt-Details',      'Payment Mode',    'payment_mode',    'payment_mode', 53),
    (p_school_id, 'Fee-Receipt-Details',      'Payment Date',    'payment_date',    'payment_date', 54),
    -- 0276's five, which it seeded across existing schools and never added
    -- here. Every school created between 0276 and 0284 was missing them.
    (p_school_id, 'Fee-Receipt-Details',      'Cancellation No', 'cancellation_no', 'cancellation_no', 300),
    (p_school_id, 'Fee-Receipt-Details',      'Refund Voucher No', 'refund_no',     'refund_no', 301),
    (p_school_id, 'Fee-Receipt-Details',      'Document No',     'document_no',     'document_no', 302),
    (p_school_id, 'Fee-Receipt-Details',      'Receipt Date',    'receipt_date',    'receipt_date', 303),
    (p_school_id, 'Fee-Receipt-Details',      'Amount',          'amount',          'amount', 304),
    (p_school_id, 'Fee-Receipt-Details',      'Reason',          'reason',          'reason', 306),
    (p_school_id, 'Fee-Receipt-Details',      'Approved By',     'approved_by',     'approved_by', 307),
    (p_school_id, 'Fee-Receipt-Details',      'Decided On',      'decided_on',      'decided_on', 308),
    -- 0283's wallet deposit receipt.
    (p_school_id, 'Fee-Receipt-Details',      'Wallet Receipt No', 'wallet_no',     'wallet_no', 310),
    (p_school_id, 'Fee-Receipt-Details',      'Held on Account', 'held_amount',     'held_amount', 311),
    (p_school_id, 'Fee-Receipt-Details',      'Wallet Balance',  'wallet_balance',  'wallet_balance', 312)
  on conflict (school_id, token) do nothing;
end $$;


/* -------------------------------------------------------------------------- */
/* 3. Verification                                                            */
/*                                                                            */
/* The seed is EXERCISED on a probe school rather than read back out of        */
/* pg_proc, because "the function contains the word wallet_no" is exactly the  */
/* check that would have passed for the last eight years while 0276's tokens   */
/* were missing from it.                                                      */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_missing text;
begin
  insert into public.schools (name, code)
  values ('ZZ 0284 probe', 'ZZ0284') returning id into v_school;

  perform public.seed_school_defaults(v_school);

  select string_agg(t.token, ', ') into v_missing
    from (values
      ('wallet_no'), ('held_amount'), ('wallet_balance'),
      ('cancellation_no'), ('refund_no'), ('reason'), ('approved_by'), ('decided_on')
    ) as t(token)
   where not exists (
     select 1 from public.template_merge_fields m
      where m.school_id = v_school and m.token = t.token
   );

  if v_missing is not null then
    raise exception '0284: a newly seeded school is missing the tokens: %', v_missing;
  end if;

  perform public.purge_school(v_school);

  -- And every school that already existed has them too.
  if exists (
    select 1 from public.schools s
     where not exists (
       select 1 from public.template_merge_fields m
        where m.school_id = s.id and m.token = 'wallet_no'
     )
  ) then
    raise exception '0284: an existing school was left without the wallet tokens';
  end if;
end $$;

notify pgrst, 'reload schema';
