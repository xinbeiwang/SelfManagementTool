begin;

create table public.journal_owners (
  id uuid primary key,
  revision bigint not null default 0
);
insert into public.journal_owners (id) values ('00000000-0000-4000-8000-000000000001');

create table public.daily_pages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.journal_owners on delete cascade,
  entry_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, entry_date)
);
create table public.journal_entries (
  id uuid primary key,
  daily_page_id uuid not null references public.daily_pages on delete cascade,
  section_type text not null check (section_type in ('sleep','food','reading','gratitude','life','reflection','quick_note','body')),
  content text not null check (length(content) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, daily_page_id)
);
create table public.journal_images (
  id uuid primary key,
  daily_page_id uuid not null references public.daily_pages on delete cascade,
  journal_entry_id uuid not null,
  storage_path text not null unique check (storage_path ~ '^originals/[a-f0-9-]{36}$'),
  file_name text not null check (length(file_name) <= 255),
  caption text,
  ocr_text text,
  position integer not null check (position between 0 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (journal_entry_id, daily_page_id) references public.journal_entries (id, daily_page_id) on update cascade on delete cascade
);
create table public.menstrual_cycles (
  id uuid primary key,
  user_id uuid not null references public.journal_owners on delete cascade,
  period_start_date date not null,
  period_end_date date check (period_end_date >= period_start_date),
  cycle_length integer check (cycle_length between 1 and 365),
  period_length integer generated always as (period_end_date - period_start_date + 1) stored,
  flow_pattern text,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, period_start_date) deferrable initially deferred
);
create table public.body_observations (
  id uuid primary key,
  daily_page_id uuid not null references public.daily_pages on delete cascade unique,
  cycle_id uuid references public.menstrual_cycles on delete set null,
  sleep_quality integer check (sleep_quality between 1 and 5),
  sleep_issue boolean not null default false,
  mood_score integer check (mood_score between 1 and 5),
  energy_score integer check (energy_score between 1 and 5),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.symptom_events (
  id uuid primary key,
  body_observation_id uuid not null references public.body_observations on delete cascade,
  symptom_type text not null check (symptom_type in ('insomnia','breast_tenderness','ovulation_pain','abdominal_pain','headache','mood_swings','fatigue')),
  intensity integer check (intensity between 1 and 10),
  side text not null default 'unknown' check (side in ('left','right','both','unknown')),
  duration_hours numeric check (duration_hours between 0 and 744),
  note text not null default '',
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.app_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.journal_owners on delete cascade unique,
  average_cycle_length integer not null default 28 check (average_cycle_length between 15 and 365),
  average_period_length integer not null default 5 check (average_period_length between 1 and 30),
  usual_ovulation_side text not null default 'unknown' check (usual_ovulation_side in ('left','right','both','unknown')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.app_settings (user_id) values ('00000000-0000-4000-8000-000000000001');

create table public.journal_storage_cleanup (
  storage_path text primary key,
  user_id uuid not null references public.journal_owners on delete cascade
);
create index journal_entries_page_idx on public.journal_entries (daily_page_id);
create index journal_images_entry_idx on public.journal_images (journal_entry_id);
create index symptom_events_observation_idx on public.symptom_events (body_observation_id);

alter table public.journal_owners enable row level security;
alter table public.daily_pages enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_images enable row level security;
alter table public.menstrual_cycles enable row level security;
alter table public.body_observations enable row level security;
alter table public.symptom_events enable row level security;
alter table public.app_settings enable row level security;
alter table public.journal_storage_cleanup enable row level security;

revoke all on public.journal_owners, public.daily_pages, public.journal_entries, public.journal_images,
  public.menstrual_cycles, public.body_observations, public.symptom_events, public.app_settings,
  public.journal_storage_cleanup from public, anon, authenticated;
grant select, insert, update, delete on public.journal_owners, public.daily_pages, public.journal_entries,
  public.journal_images, public.menstrual_cycles, public.body_observations, public.symptom_events,
  public.app_settings, public.journal_storage_cleanup to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('journal-images', 'journal-images', false, 8388608,
  array['image/jpeg','image/png','image/webp','image/gif','image/avif']);

-- Keep this private bucket server-only even if the project grants broad
-- object access to browser roles through other Storage policies.
-- Supabase service_role bypasses RLS and can use the Storage API.
create policy "Journal images are server-only"
  on storage.objects
  as restrictive
  for all
  to anon, authenticated
  using (bucket_id <> 'journal-images')
  with check (bucket_id <> 'journal-images');

create function public.journal_read() returns jsonb
language sql stable set search_path = '' as $$
  with owner as (select id, revision from public.journal_owners where id = '00000000-0000-4000-8000-000000000001'),
    pages as (select p.* from public.daily_pages p join owner o on o.id = p.user_id),
    observations as (select b.*, p.entry_date from public.body_observations b join pages p on p.id = b.daily_page_id)
  select jsonb_build_object(
    'revision', o.revision,
    'settings', (select to_jsonb(s) from public.app_settings s where s.user_id = o.id),
    'entries', (select coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object('entry_date', p.entry_date) order by e.created_at desc), '[]')
      from public.journal_entries e join pages p on p.id = e.daily_page_id),
    'images', (select coalesce(jsonb_agg(i order by i.position), '[]')
      from public.journal_images i join pages p on p.id = i.daily_page_id),
    'cycles', (select coalesce(jsonb_agg(c order by c.period_start_date desc), '[]')
      from public.menstrual_cycles c where c.user_id = o.id),
    'observations', (select coalesce(jsonb_agg(b order by b.entry_date desc), '[]') from observations b),
    'events', (select coalesce(jsonb_agg(e order by e.position), '[]')
      from public.symptom_events e join observations b on b.id = e.body_observation_id)
  ) from owner o;
$$;

create function public.journal_write(payload jsonb, expected_revision bigint) returns jsonb
language plpgsql set search_path = '' as $$
declare
  owner_id constant uuid := '00000000-0000-4000-8000-000000000001';
  next_revision bigint;
begin
  update public.journal_owners set revision = revision + 1
    where id = owner_id and revision = expected_revision returning revision into next_revision;
  if not found then
    raise exception 'Journal revision conflict' using errcode = '40001';
  end if;

  insert into public.journal_storage_cleanup (storage_path, user_id)
    select i.storage_path, owner_id from public.journal_images i
    join public.daily_pages p on p.id = i.daily_page_id
    where p.user_id = owner_id and not exists (
      select 1 from jsonb_to_recordset(payload->'images') as v(id uuid, storage_path text)
      where v.id = i.id and v.storage_path = i.storage_path)
    on conflict do nothing;

  delete from public.symptom_events e using public.body_observations b, public.daily_pages p
    where e.body_observation_id = b.id and b.daily_page_id = p.id and p.user_id = owner_id
    and not exists (select 1 from jsonb_to_recordset(payload->'events') v(id uuid) where v.id = e.id);
  delete from public.journal_images i using public.daily_pages p where i.daily_page_id = p.id and p.user_id = owner_id
    and not exists (select 1 from jsonb_to_recordset(payload->'images') v(id uuid) where v.id = i.id);
  delete from public.journal_entries e using public.daily_pages p where e.daily_page_id = p.id and p.user_id = owner_id
    and not exists (select 1 from jsonb_to_recordset(payload->'entries') v(id uuid) where v.id = e.id);
  delete from public.body_observations b using public.daily_pages p where b.daily_page_id = p.id and p.user_id = owner_id
    and not exists (select 1 from jsonb_to_recordset(payload->'observations') v(id uuid) where v.id = b.id);
  delete from public.menstrual_cycles c where c.user_id = owner_id
    and not exists (select 1 from jsonb_to_recordset(payload->'cycles') v(id uuid) where v.id = c.id);

  insert into public.daily_pages (user_id, entry_date, updated_at)
    select owner_id, entry_date, max(updated_at)
    from (
      select * from jsonb_to_recordset(payload->'entries') v(entry_date date, updated_at timestamptz)
      union all
      select * from jsonb_to_recordset(payload->'observations') v(entry_date date, updated_at timestamptz)
    ) as dates group by entry_date
    on conflict (user_id, entry_date) do update set updated_at = excluded.updated_at;

  insert into public.journal_entries (id, daily_page_id, section_type, content, created_at, updated_at)
    select v.id, p.id, v.section_type, v.content, v.created_at, v.updated_at
    from jsonb_to_recordset(payload->'entries') v(id uuid, entry_date date, section_type text, content text, created_at timestamptz, updated_at timestamptz)
    join public.daily_pages p on p.user_id = owner_id and p.entry_date = v.entry_date
    on conflict (id) do update set daily_page_id = excluded.daily_page_id,
      section_type = excluded.section_type, content = excluded.content,
      created_at = excluded.created_at, updated_at = excluded.updated_at;

  insert into public.journal_images (id, daily_page_id, journal_entry_id, storage_path, file_name, position)
    select v.id, e.daily_page_id, v.journal_entry_id, v.storage_path, v.file_name, v.position
    from jsonb_to_recordset(payload->'images') v(id uuid, journal_entry_id uuid, storage_path text, file_name text, position integer)
    join public.journal_entries e on e.id = v.journal_entry_id
    on conflict (id) do update set daily_page_id = excluded.daily_page_id, journal_entry_id = excluded.journal_entry_id,
      storage_path = excluded.storage_path, file_name = excluded.file_name, position = excluded.position, updated_at = now()
    where (journal_images.daily_page_id, journal_images.journal_entry_id, journal_images.storage_path, journal_images.file_name, journal_images.position)
      is distinct from (excluded.daily_page_id, excluded.journal_entry_id, excluded.storage_path, excluded.file_name, excluded.position);

  insert into public.menstrual_cycles (id, user_id, period_start_date, period_end_date, cycle_length, notes, updated_at)
    select v.id, owner_id, v.period_start_date, v.period_end_date, v.cycle_length, v.notes, v.updated_at
    from jsonb_to_recordset(payload->'cycles') v(id uuid, period_start_date date, period_end_date date, cycle_length integer, notes text, updated_at timestamptz)
    on conflict (id) do update set period_start_date = excluded.period_start_date, period_end_date = excluded.period_end_date,
      cycle_length = excluded.cycle_length, notes = excluded.notes, updated_at = excluded.updated_at;

  insert into public.body_observations (id, daily_page_id, cycle_id, sleep_quality, sleep_issue, mood_score, energy_score, note, updated_at)
    select v.id, p.id, c.id, v.sleep_quality, v.sleep_issue, v.mood_score, v.energy_score, v.note, v.updated_at
    from jsonb_to_recordset(payload->'observations') v(id uuid, entry_date date, sleep_quality integer, sleep_issue boolean,
      mood_score integer, energy_score integer, note text, updated_at timestamptz)
    join public.daily_pages p on p.user_id = owner_id and p.entry_date = v.entry_date
    left join lateral (select id from public.menstrual_cycles where user_id = owner_id and period_start_date <= v.entry_date
      order by period_start_date desc limit 1) c on true
    on conflict (id) do update set daily_page_id = excluded.daily_page_id, cycle_id = excluded.cycle_id,
      sleep_quality = excluded.sleep_quality, sleep_issue = excluded.sleep_issue, mood_score = excluded.mood_score,
      energy_score = excluded.energy_score, note = excluded.note, updated_at = excluded.updated_at;

  insert into public.symptom_events (id, body_observation_id, symptom_type, intensity, side, duration_hours, note, position)
    select id, body_observation_id, symptom_type, intensity, side, duration_hours, note, position
    from jsonb_populate_recordset(null::public.symptom_events, payload->'events')
    on conflict (id) do update set body_observation_id = excluded.body_observation_id, symptom_type = excluded.symptom_type,
      intensity = excluded.intensity, side = excluded.side, duration_hours = excluded.duration_hours,
      note = excluded.note, position = excluded.position, updated_at = now()
    where (symptom_events.body_observation_id, symptom_events.symptom_type, symptom_events.intensity,
      symptom_events.side, symptom_events.duration_hours, symptom_events.note, symptom_events.position) is distinct from
      (excluded.body_observation_id, excluded.symptom_type, excluded.intensity,
      excluded.side, excluded.duration_hours, excluded.note, excluded.position);

  delete from public.daily_pages p where p.user_id = owner_id
    and not exists (select 1 from public.journal_entries e where e.daily_page_id = p.id)
    and not exists (select 1 from public.body_observations b where b.daily_page_id = p.id);

  update public.app_settings s set average_cycle_length = v.average_cycle_length, average_period_length = v.average_period_length,
    usual_ovulation_side = v.usual_ovulation_side, updated_at = now()
    from jsonb_to_record(payload->'settings') v(average_cycle_length integer, average_period_length integer, usual_ovulation_side text)
    where s.user_id = owner_id and (s.average_cycle_length, s.average_period_length, s.usual_ovulation_side)
      is distinct from (v.average_cycle_length, v.average_period_length, v.usual_ovulation_side);

  return public.journal_read() || jsonb_build_object('pending_cleanup',
    (select coalesce(jsonb_agg(storage_path order by storage_path), '[]')
      from public.journal_storage_cleanup where user_id = owner_id));
end;
$$;

create function public.journal_ack_storage_cleanup(paths text[]) returns void
language sql set search_path = '' as $$
  delete from public.journal_storage_cleanup
  where user_id = '00000000-0000-4000-8000-000000000001' and storage_path = any(paths);
$$;

revoke execute on function public.journal_read(), public.journal_write(jsonb,bigint), public.journal_ack_storage_cleanup(text[])
  from public, anon, authenticated;
grant execute on function public.journal_read(), public.journal_write(jsonb,bigint), public.journal_ack_storage_cleanup(text[])
  to service_role;
commit;
