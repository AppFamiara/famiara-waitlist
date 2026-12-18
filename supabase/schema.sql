-- Famiara waitlist — Supabase setup script.
-- Paste this whole file into Supabase Dashboard → SQL Editor → New query → Run.
-- Safe to run more than once.
--
-- Access model: the website talks to Supabase only from its Node server, using
-- the secret key (SUPABASE_SECRET_KEY). Every table has RLS enabled with no
-- public policies, and the helper functions are executable only by service_role,
-- so the browser-facing publishable key cannot read or change anything.

create table if not exists public.members (
  id bigint generated always as identity primary key,
  email text not null unique check (email = lower(email)),
  status text not null default 'pending' check (status in ('pending', 'confirmed')),
  notify_on_launch boolean not null default true,
  unsubscribe_token text not null unique,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  launch_notified_at timestamptz,
  unsubscribed_at timestamptz
);

create table if not exists public.verification_tokens (
  id bigint generated always as identity primary key,
  member_id bigint not null references public.members(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists verification_tokens_member_idx
  on public.verification_tokens (member_id);

create table if not exists public.sessions (
  id bigint generated always as identity primary key,
  member_id bigint not null references public.members(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists sessions_member_idx
  on public.sessions (member_id);

create table if not exists public.suggestions (
  id bigint generated always as identity primary key,
  member_id bigint references public.members(id) on delete set null,
  author_name text not null,
  is_team boolean not null default false,
  title text not null check (char_length(title) between 4 and 80),
  details text not null check (char_length(details) between 10 and 500),
  created_at timestamptz not null default now()
);

create table if not exists public.suggestion_votes (
  suggestion_id bigint not null references public.suggestions(id) on delete cascade,
  member_id bigint not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (suggestion_id, member_id)
);

create index if not exists suggestion_votes_suggestion_idx
  on public.suggestion_votes (suggestion_id);

-- One star rating (1 to 5) per confirmed member for the preview meter.
create table if not exists public.preview_ratings (
  member_id bigint primary key references public.members(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Upgrade an earlier four-score preview_ratings table in place (folds the four
-- scores into one rounded star rating, then removes the old columns).
do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'preview_ratings'
      and column_name = 'idea'
  ) then
    alter table public.preview_ratings add column if not exists rating smallint;
    update public.preview_ratings
       set rating = greatest(1, least(5, round((idea + experience + expectation + excitement) / 4.0)::int))
     where rating is null;
    alter table public.preview_ratings alter column rating set not null;
    alter table public.preview_ratings drop column idea;
    alter table public.preview_ratings drop column experience;
    alter table public.preview_ratings drop column expectation;
    alter table public.preview_ratings drop column excitement;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'preview_ratings_rating_check'
      and conrelid = 'public.preview_ratings'::regclass
  ) then
    alter table public.preview_ratings
      add constraint preview_ratings_rating_check check (rating between 1 and 5);
  end if;
end $$;

-- Ranked ideas: most votes first, oldest idea wins ties.
create or replace view public.suggestion_ranking
with (security_invoker = true) as
select
  s.id,
  s.title,
  s.details,
  s.author_name,
  s.is_team,
  s.created_at,
  count(v.member_id)::int as votes
from public.suggestions s
left join public.suggestion_votes v on v.suggestion_id = s.id
group by s.id
order by votes desc, s.created_at asc, s.id asc;

-- Atomically marks a confirmation token as used, confirms the member, and
-- returns the confirmed member row (or nothing if the token is invalid,
-- already used, or expired).
create or replace function public.consume_verification_token(p_token_hash text, p_now timestamptz)
returns setof public.members
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member_id bigint;
begin
  update public.verification_tokens
     set used_at = p_now
   where token_hash = p_token_hash
     and used_at is null
     and expires_at > p_now
  returning member_id into v_member_id;

  if v_member_id is null then
    return;
  end if;

  update public.verification_tokens
     set used_at = p_now
   where member_id = v_member_id
     and used_at is null;

  update public.members
     set status = 'confirmed',
         confirmed_at = coalesce(confirmed_at, p_now)
   where id = v_member_id;

  return query select * from public.members where id = v_member_id;
end;
$$;

-- Atomically toggles one member's vote on an idea and returns the updated idea.
create or replace function public.toggle_suggestion_vote(
  p_suggestion_id bigint,
  p_member_id bigint,
  p_now timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
  v_result jsonb;
begin
  if not exists (select 1 from public.suggestions where id = p_suggestion_id) then
    return null;
  end if;

  delete from public.suggestion_votes
   where suggestion_id = p_suggestion_id
     and member_id = p_member_id;
  get diagnostics v_deleted = row_count;

  if v_deleted = 0 then
    insert into public.suggestion_votes (suggestion_id, member_id, created_at)
    values (p_suggestion_id, p_member_id, p_now)
    on conflict (suggestion_id, member_id) do nothing;
  end if;

  select jsonb_build_object(
    'id', s.id,
    'title', s.title,
    'details', s.details,
    'authorName', s.author_name,
    'isTeam', s.is_team,
    'createdAt', s.created_at,
    'votes', (select count(*)::int from public.suggestion_votes v where v.suggestion_id = s.id),
    'hasVoted', exists (
      select 1 from public.suggestion_votes v
      where v.suggestion_id = s.id and v.member_id = p_member_id
    )
  )
  into v_result
  from public.suggestions s
  where s.id = p_suggestion_id;

  return v_result;
end;
$$;

create or replace function public.waitlist_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'confirmedCount', (select count(*)::int from public.members where status = 'confirmed'),
    'suggestionCount', (select count(*)::int from public.suggestions),
    'voteCount', (select count(*)::int from public.suggestion_votes)
  );
$$;

alter table public.members enable row level security;
alter table public.verification_tokens enable row level security;
alter table public.sessions enable row level security;
alter table public.suggestions enable row level security;
alter table public.suggestion_votes enable row level security;
alter table public.preview_ratings enable row level security;

revoke all on public.members, public.verification_tokens, public.sessions,
  public.suggestions, public.suggestion_votes, public.preview_ratings, public.suggestion_ranking
  from anon, authenticated;

grant select, insert, update, delete on
  public.members, public.verification_tokens, public.sessions,
  public.suggestions, public.suggestion_votes, public.preview_ratings
  to service_role;
grant select on public.suggestion_ranking to service_role;
grant usage, select on all sequences in schema public to service_role;

revoke all on function public.consume_verification_token(text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.toggle_suggestion_vote(bigint, bigint, timestamptz)
  from public, anon, authenticated;
revoke all on function public.waitlist_stats()
  from public, anon, authenticated;

grant execute on function public.consume_verification_token(text, timestamptz) to service_role;
grant execute on function public.toggle_suggestion_vote(bigint, bigint, timestamptz) to service_role;
grant execute on function public.waitlist_stats() to service_role;

-- Team starter ideas, only inserted when there are no team ideas yet.
insert into public.suggestions (author_name, is_team, title, details, created_at)
select
  'Famiara team',
  true,
  v.title,
  v.details,
  now() - v.age
from (
  values
    (
      'A shared family calendar everyone actually checks',
      'One calm view of practices, appointments, school days and who is picking up whom.',
      interval '4 minutes'
    ),
    (
      'Kid-friendly routine checklists',
      'Morning and bedtime steps kids can tick off themselves, with fewer reminders from you.',
      interval '3 minutes'
    ),
    (
      'Meals and groceries in one place',
      'Plan the week''s dinners, turn them into a shopping list, and stop answering ''what''s for dinner?''',
      interval '2 minutes'
    ),
    (
      'A private family message board',
      'Leave notes, wins and reminders for the whole household without another noisy group chat.',
      interval '1 minute'
    )
) as v(title, details, age)
where not exists (select 1 from public.suggestions where is_team = true);

-- Ask the API layer to pick up the new tables and functions immediately.
notify pgrst, 'reload schema';
