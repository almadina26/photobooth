-- =====================================================================
--  עמדת צילום + Living Memories — סכמת בסיס
--  מריצים פעם אחת: Supabase → SQL Editor → New query → מדביקים → Run
--  בטוח להריץ שוב (idempotent).
--
--  workspaces / workspace_members / clients / events זהים למסמך האפיון של
--  Living Memories, כך שטבלאות ה-AR (memories, media, ar_targets, qr_codes,
--  processing_jobs) יתווספו בהמשך מעל אותו בסיס בלי לשנות דבר.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- סביבות עבודה ----------
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan text not null default 'personal',
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','admin','editor','viewer')),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

-- ---------- לקוחות ואירועים ----------
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  email text,
  phone text,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  title text not null,
  event_date date,
  location text,
  slug text unique not null default lower(substr(replace(gen_random_uuid()::text,'-',''),1,10)),
  status text not null default 'upcoming' check (status in ('upcoming','live','done','archived')),
  gallery_public boolean not null default true,
  settings jsonb not null default '{}'::jsonb,   -- כיתוב, פריים, תבניות, פילטרים, הדפסה...
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- תמונות ----------
-- id נוצר במכשיר העמדה, כך שהעלאה חוזרת אחרי נפילת אינטרנט לא יוצרת כפילות.
create table if not exists public.photos (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  session_id uuid,                       -- כל התמונות של אותו אורח/קבוצה
  source text not null default 'camera' check (source in ('camera','album','upload')),
  original_path text,                    -- bucket originals (פרטי) — המקור לא משתנה לעולם
  framed_path text,                      -- bucket photos — התמונה בפריים מהעמדה
  edited_path text,                      -- bucket photos — גרסה ערוכה מממשק הניהול
  filter text,                           -- הפילטר שהאורח בחר
  edit_settings jsonb,                   -- פרמטרי העריכה (לא הרסני)
  width int, height int,
  hidden boolean not null default false, -- הסתרה מהגלריה הציבורית
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- "שלחו לי אחר כך" ----------
create table if not exists public.share_requests (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  phone text not null,
  photo_ids uuid[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','sent')),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- סטטיסטיקות ----------
create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  event_id uuid references public.events(id) on delete cascade,
  photo_id uuid,
  type text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists events_ws_idx on public.events(workspace_id, event_date desc);
create index if not exists clients_ws_idx on public.clients(workspace_id);
create index if not exists photos_event_idx on public.photos(event_id, created_at);
create index if not exists req_event_idx on public.share_requests(event_id, status);
create index if not exists an_event_idx on public.analytics_events(event_id, type);

-- updated_at אוטומטי
create or replace function public.touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists events_touch on public.events;
create trigger events_touch before update on public.events for each row execute function public.touch();
drop trigger if exists photos_touch on public.photos;
create trigger photos_touch before update on public.photos for each row execute function public.touch();

-- =====================================================================
--  הרשאות (RLS)
-- =====================================================================
create or replace function public.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid());
$$;

-- אחרי התחברות ראשונה: יוצר סביבת עבודה ומחזיר את המזהה שלה
create or replace function public.ensure_workspace(p_name text default 'הסטודיו שלי') returns uuid
language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select workspace_id into ws from public.workspace_members where user_id = auth.uid() order by created_at limit 1;
  if ws is null then
    insert into public.workspaces(name) values (p_name) returning id into ws;
    insert into public.workspace_members(workspace_id, user_id, role) values (ws, auth.uid(), 'owner');
  end if;
  return ws;
end $$;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.clients enable row level security;
alter table public.events enable row level security;
alter table public.photos enable row level security;
alter table public.share_requests enable row level security;
alter table public.analytics_events enable row level security;

-- הרשאות API מפורשות (בפרויקטים שבהם "Grant API access to new tables" כבוי)
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.workspaces, public.workspace_members, public.clients, public.events,
  public.photos, public.share_requests, public.analytics_events to authenticated;
grant usage, select on all sequences in schema public to authenticated;

drop policy if exists ws_read on public.workspaces;
create policy ws_read on public.workspaces for select to authenticated using (public.is_member(id));
drop policy if exists ws_update on public.workspaces;
create policy ws_update on public.workspaces for update to authenticated using (public.is_member(id));
drop policy if exists wm_read on public.workspace_members;
create policy wm_read on public.workspace_members for select to authenticated using (user_id = auth.uid());

do $$ declare t text;
begin
  foreach t in array array['clients','events','photos','share_requests','analytics_events'] loop
    execute format('drop policy if exists member_all on public.%I', t);
    execute format('create policy member_all on public.%I for all to authenticated using (public.is_member(workspace_id)) with check (public.is_member(workspace_id))', t);
  end loop;
end $$;

-- =====================================================================
--  גישה ציבורית (אורחים) — רק דרך הפונקציות האלה, לא לטבלאות עצמן
-- =====================================================================
create or replace function public.get_gallery(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'event', jsonb_build_object('id', e.id, 'title', e.title, 'date', e.event_date,
             'caption', e.settings->>'title', 'sub', e.settings->>'sub', 'font', e.settings->>'font'),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', coalesce(p.edited_path, p.framed_path),
                 'w', p.width, 'h', p.height, 'at', p.created_at) order by p.created_at desc)
               from public.photos p where p.event_id = e.id and not p.hidden and p.framed_path is not null), '[]'::jsonb))
  from public.events e
  where e.slug = p_slug and e.gallery_public and e.status <> 'archived';
$$;

-- התמונות של אורח מסוים (ה-QR בעמדה מכיל את המזהים האקראיים שלהן)
drop function if exists public.get_photo(uuid);
create or replace function public.get_photos(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  with ph as (
    select p.*, e.title as ev_title, e.slug as ev_slug, e.gallery_public, e.settings as ev_settings
    from public.photos p join public.events e on e.id = p.event_id
    where p.id = any(p_ids[1:24]) and not p.hidden and e.status <> 'archived' and p.framed_path is not null)
  select case when count(*) = 0 then null else jsonb_build_object(
    'event', (select jsonb_build_object('title', ev_title, 'slug', case when gallery_public then ev_slug end,
              'caption', ev_settings->>'title', 'font', ev_settings->>'font') from ph limit 1),
    'photos', jsonb_agg(jsonb_build_object('id', id, 'path', coalesce(edited_path, framed_path), 'w', width, 'h', height, 'at', created_at) order by created_at))
  end from ph;
$$;

create or replace function public.log_public(p_slug text, p_photo uuid, p_type text) returns void
language plpgsql security definer set search_path = public as $$
declare ev record;
begin
  if p_type not in ('gallery_view','photo_view','download') then return; end if;
  if p_photo is not null then
    select e.id, e.workspace_id into ev from public.photos p join public.events e on e.id = p.event_id where p.id = p_photo;
  else
    select id, workspace_id into ev from public.events where slug = p_slug;
  end if;
  if ev.id is null then return; end if;
  insert into public.analytics_events(workspace_id, event_id, photo_id, type) values (ev.workspace_id, ev.id, p_photo, p_type);
end $$;

-- סיכום ל-Dashboard
create or replace function public.event_stats(p_ws uuid) returns table(
  event_id uuid, photos bigint, sessions bigint, airdrop bigint, qr bigint, prints bigint, print_pages bigint,
  requests bigint, pending bigint, views bigint, downloads bigint)
language sql stable security definer set search_path = public as $$
  select e.id,
    (select count(*) from photos p where p.event_id = e.id),
    (select count(distinct session_id) from photos p where p.event_id = e.id),
    (select count(*) from analytics_events a where a.event_id = e.id and a.type = 'share'),
    (select count(*) from analytics_events a where a.event_id = e.id and a.type = 'qr'),
    (select count(*) from analytics_events a where a.event_id = e.id and a.type = 'print'),
    (select coalesce(sum((a.meta->>'pages')::int),0) from analytics_events a where a.event_id = e.id and a.type = 'print'),
    (select count(*) from share_requests r where r.event_id = e.id),
    (select count(*) from share_requests r where r.event_id = e.id and r.status = 'pending'),
    (select count(*) from analytics_events a where a.event_id = e.id and a.type in ('gallery_view','photo_view')),
    (select count(*) from analytics_events a where a.event_id = e.id and a.type = 'download')
  from events e where e.workspace_id = p_ws and public.is_member(p_ws);
$$;

-- נפח אחסון לפי אירוע (למד האחסון בממשק הניהול)
create or replace function public.storage_usage(p_ws uuid) returns table(event_id text, bucket text, bytes bigint)
language sql stable security definer set search_path = public, storage as $$
  select split_part(o.name, '/', 2), o.bucket_id, coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
  from storage.objects o
  where public.is_member(p_ws) and o.bucket_id in ('photos','originals') and split_part(o.name, '/', 1) = p_ws::text
  group by 1, 2;
$$;
-- כל הקבצים של אירוע (לפינוי מקום ולמחיקה מלאה)
create or replace function public.event_objects(p_event uuid, p_bucket text default null) returns table(bucket text, name text)
language sql stable security definer set search_path = public, storage as $$
  select o.bucket_id, o.name from storage.objects o join public.events e on e.id = p_event
  where public.is_member(e.workspace_id) and o.bucket_id in ('photos','originals')
    and (p_bucket is null or o.bucket_id = p_bucket)
    and o.name like e.workspace_id::text || '/' || p_event::text || '/%';
$$;
grant execute on function public.storage_usage(uuid), public.event_objects(uuid, text) to authenticated;

grant execute on function public.get_gallery(text), public.get_photos(uuid[]), public.log_public(text,uuid,text) to anon, authenticated;
grant execute on function public.ensure_workspace(text), public.event_stats(uuid), public.is_member(uuid) to authenticated;

-- =====================================================================
--  אחסון קבצים
--  photos    — ציבורי לקריאה (תמונות בפריים לגלריה). הנתיבים מכילים מזהים אקראיים.
--  originals — פרטי, רק לבעל הסטודיו.
--  נתיב: <workspace_id>/<event_id>/<photo_id>/<file>.jpg
-- =====================================================================
insert into storage.buckets (id, name, public) values ('photos','photos', true) on conflict (id) do update set public = true;
insert into storage.buckets (id, name, public) values ('originals','originals', false) on conflict (id) do nothing;

drop policy if exists booth_rw on storage.objects;
create policy booth_rw on storage.objects for all to authenticated
  using (bucket_id in ('photos','originals') and public.is_member(((storage.foldername(name))[1])::uuid))
  with check (bucket_id in ('photos','originals') and public.is_member(((storage.foldername(name))[1])::uuid));

-- =====================================================================
--  שלב AR (Living Memories) — לא מופעל עדיין.
--  יתווספו כאן: memories, media, edit_versions, ar_targets, qr_codes,
--  processing_jobs, print_orders — לפי סעיף 5.3 במסמך האפיון, כולם
--  מפנים ל-workspaces / clients / events שכבר קיימים למעלה.
--  תמונה מהעמדה תוכל להפוך ל-Memory עם עמודה photos.id → media.
-- =====================================================================
