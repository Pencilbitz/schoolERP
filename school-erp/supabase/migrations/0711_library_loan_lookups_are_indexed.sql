-- vw_library_loans sums a loan's charges, payments and approved waivers with
-- three LATERAL subqueries keyed on loan_id, and neither table had an index on
-- it. Every loan in the view therefore scanned the whole of
-- library_transactions twice, and the hourly library notifications sweep
-- (fine_outstanding > 0 across every school) hit the statement timeout each
-- time it ran.

create index if not exists idx_library_transactions_loan
  on public.library_transactions (loan_id, transaction_type);

create index if not exists idx_library_fine_waivers_loan
  on public.library_fine_waivers (loan_id, status);
