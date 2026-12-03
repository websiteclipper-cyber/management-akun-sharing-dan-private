begin;

set local lock_timeout = '5s';

alter table public.account_assignments
  add column credential_override jsonb;

comment on column public.account_assignments.credential_override is
  'Credential changes for one assignment. Missing fields inherit stock values. Password and 2FA values are encrypted. An explicit null 2FA value disables it for this assignment.';

notify pgrst, 'reload schema';

commit;
