begin;

create table public.journal_reminders (
  user_id uuid primary key references public.journal_owners on delete cascade,
  revision bigint not null default 0,
  first_used_at timestamptz not null default now(),
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object')
);

alter table public.journal_reminders enable row level security;
revoke all on public.journal_reminders from public, anon, authenticated;
grant select, update on public.journal_reminders to service_role;

insert into public.journal_reminders (user_id, first_used_at)
select o.id, coalesce(s.created_at, now())
from public.journal_owners o
left join public.app_settings s on s.user_id = o.id;

commit;
