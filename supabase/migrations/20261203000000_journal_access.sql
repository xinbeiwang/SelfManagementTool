begin;

-- Keep the existing single-owner journal and image data in place.
create table public.journal_access_attempts (
  singleton boolean primary key default true check (singleton),
  failures smallint not null default 0 check (failures between 0 and 5),
  window_ends_at timestamptz not null default '-infinity'
);
insert into public.journal_access_attempts default values;

create table public.journal_access_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
create index journal_access_sessions_expiry_idx on public.journal_access_sessions (expires_at);

alter table public.journal_access_attempts enable row level security;
alter table public.journal_access_sessions enable row level security;
revoke all on public.journal_access_attempts, public.journal_access_sessions from public, anon, authenticated;
grant select, update on public.journal_access_attempts to service_role;
grant select, insert, delete on public.journal_access_sessions to service_role;

-- Serialize PIN attempts across all Function instances. The PIN never reaches
-- PostgreSQL. Only the server's verification result and a session digest do.
create function public.journal_access_unlock(matches boolean, session_hash text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  attempt public.journal_access_attempts%rowtype;
  now_at timestamptz;
  expires timestamptz;
begin
  select * into strict attempt from public.journal_access_attempts where singleton for update;
  now_at := clock_timestamp();
  if attempt.window_ends_at <= now_at then
    attempt.failures := 0;
    attempt.window_ends_at := now_at + interval '15 minutes';
  end if;
  if attempt.failures >= 5 then
    return jsonb_build_object('status', 'limited',
      'retryAfter', greatest(1, ceil(extract(epoch from attempt.window_ends_at - now_at))::integer));
  end if;

  if matches is not true then
    update public.journal_access_attempts
      set failures = attempt.failures + 1, window_ends_at = attempt.window_ends_at where singleton;
    return jsonb_build_object('status', 'invalid');
  end if;

  expires := now_at + interval '12 hours';
  update public.journal_access_attempts set failures = 0, window_ends_at = '-infinity' where singleton;
  delete from public.journal_access_sessions where expires_at <= now_at;
  insert into public.journal_access_sessions (token_hash, expires_at) values (session_hash, expires);
  return jsonb_build_object('status', 'unlocked',
    'expiresAt', floor(extract(epoch from expires) * 1000)::bigint);
end;
$$;

create function public.journal_access_check(session_hash text) returns bigint
language sql stable set search_path = '' as $$
  select floor(extract(epoch from expires_at) * 1000)::bigint
  from public.journal_access_sessions where token_hash = session_hash and expires_at > statement_timestamp();
$$;

create function public.journal_access_lock(session_hash text) returns void
language sql set search_path = '' as $$
  delete from public.journal_access_sessions where token_hash = session_hash;
$$;

revoke execute on function public.journal_access_unlock(boolean,text), public.journal_access_check(text),
  public.journal_access_lock(text) from public, anon, authenticated;
grant execute on function public.journal_access_unlock(boolean,text), public.journal_access_check(text),
  public.journal_access_lock(text) to service_role;

notify pgrst, 'reload schema';
commit;
