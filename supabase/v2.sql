-- =====================================================================
--  v2: משתמשים והרשאות, כמה עמדות לאירוע, תור הדפסה, העלאות של אורחים
--  בטוח להריץ שוב.
-- =====================================================================

-- ---------- חברי צוות ----------
alter table public.workspace_members add column if not exists active boolean not null default true;
alter table public.workspace_members add column if not exists display_name text;
alter table public.workspace_members drop constraint if exists workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check check (role in ('owner','admin','editor','operator','viewer'));

create or replace function public.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid() and m.active);
$$;
create or replace function public.has_role(ws uuid, roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid() and m.active and m.role = any(roles));
$$;
grant execute on function public.has_role(uuid, text[]) to authenticated;

-- ---------- תמונות: עמדה, העלאות אורחים, אישור ----------
alter table public.photos add column if not exists station text;
alter table public.photos add column if not exists guest_name text;
alter table public.photos add column if not exists pending boolean not null default false;
alter table public.photos drop constraint if exists photos_source_check;
alter table public.photos add constraint photos_source_check check (source in ('camera','album','upload','guest'));

-- ---------- תור הדפסה (עמדה ניידת שולחת, עמדת המדפסת מדפיסה) ----------
create table if not exists public.print_jobs (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  photo_ids uuid[] not null default '{}',
  tpl text not null default 'single',
  copies int not null default 1,
  guest_name text,
  station text,
  status text not null default 'queued' check (status in ('queued','printed','cancelled')),
  created_at timestamptz not null default now(),
  printed_at timestamptz
);
create index if not exists print_jobs_event_idx on public.print_jobs(event_id, status);
alter table public.print_jobs enable row level security;
grant select, insert, update, delete on public.print_jobs to authenticated;

-- ---------- הרשאות לפי תפקיד ----------
-- owner/admin: הכל. editor: אירועים, לקוחות, תמונות. operator: עמדת צילום בלבד. viewer: צפייה.
do $$ declare t text;
begin
  foreach t in array array['clients','events','photos','share_requests','analytics_events','print_jobs'] loop
    execute format('drop policy if exists member_all on public.%I', t);
    execute format('drop policy if exists r_select on public.%I', t);
    execute format('drop policy if exists r_insert on public.%I', t);
    execute format('drop policy if exists r_update on public.%I', t);
    execute format('drop policy if exists r_delete on public.%I', t);
    execute format('create policy r_select on public.%I for select to authenticated using (public.is_member(workspace_id))', t);
  end loop;
  -- ניהול תוכן: עורך ומעלה
  foreach t in array array['clients','events'] loop
    execute format($f$create policy r_insert on public.%I for insert to authenticated with check (public.has_role(workspace_id, array['owner','admin','editor']))$f$, t);
    execute format($f$create policy r_update on public.%I for update to authenticated using (public.has_role(workspace_id, array['owner','admin','editor']))$f$, t);
    execute format($f$create policy r_delete on public.%I for delete to authenticated using (public.has_role(workspace_id, array['owner','admin','editor']))$f$, t);
  end loop;
  -- מה שהעמדה כותבת: כל מי שאינו צופה
  foreach t in array array['photos','share_requests','analytics_events','print_jobs'] loop
    execute format($f$create policy r_insert on public.%I for insert to authenticated with check (public.has_role(workspace_id, array['owner','admin','editor','operator']))$f$, t);
    execute format($f$create policy r_update on public.%I for update to authenticated using (public.has_role(workspace_id, array['owner','admin','editor','operator']))$f$, t);
    execute format($f$create policy r_delete on public.%I for delete to authenticated using (public.has_role(workspace_id, array['owner','admin','editor']))$f$, t);
  end loop;
end $$;
drop policy if exists ws_update on public.workspaces;
create policy ws_update on public.workspaces for update to authenticated using (public.has_role(id, array['owner','admin']));
-- כל חבר רואה את השורה שלו; מנהלים רואים את כל הצוות
drop policy if exists wm_read on public.workspace_members;
create policy wm_read on public.workspace_members for select to authenticated
  using (user_id = auth.uid() or public.has_role(workspace_id, array['owner','admin']));

-- ---------- אחסון לפי תפקיד ----------
drop policy if exists booth_rw on storage.objects;
drop policy if exists st_select on storage.objects;
drop policy if exists st_insert on storage.objects;
drop policy if exists st_update on storage.objects;
drop policy if exists st_delete on storage.objects;
create policy st_select on storage.objects for select to authenticated
  using (bucket_id in ('photos','originals') and public.is_member(((storage.foldername(name))[1])::uuid));
create policy st_insert on storage.objects for insert to authenticated
  with check (bucket_id in ('photos','originals') and public.has_role(((storage.foldername(name))[1])::uuid, array['owner','admin','editor','operator']));
create policy st_update on storage.objects for update to authenticated
  using (bucket_id in ('photos','originals') and public.has_role(((storage.foldername(name))[1])::uuid, array['owner','admin','editor','operator']));
create policy st_delete on storage.objects for delete to authenticated
  using (bucket_id in ('photos','originals') and public.has_role(((storage.foldername(name))[1])::uuid, array['owner','admin','editor']));

-- ---------- ציבורי: גלריה ומסך לא מציגים תמונות שמחכות לאישור ----------
create or replace function public.get_gallery(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'event', jsonb_build_object('id', e.id, 'title', e.title, 'date', e.event_date,
             'caption', e.settings->>'title', 'sub', e.settings->>'sub', 'font', e.settings->>'font',
             'uploads', coalesce((e.settings->>'guest_uploads')::boolean, false), 'screen', e.settings->'screen'),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', coalesce(p.edited_path, p.framed_path),
                 'w', p.width, 'h', p.height, 'at', p.created_at, 'src', p.source, 'name', p.guest_name) order by p.created_at desc)
               from public.photos p where p.event_id = e.id and not p.hidden and not p.pending and p.framed_path is not null), '[]'::jsonb))
  from public.events e
  where e.slug = p_slug and e.gallery_public and e.status <> 'archived';
$$;
create or replace function public.get_photos(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  with ph as (
    select p.*, e.title as ev_title, e.slug as ev_slug, e.gallery_public, e.settings as ev_settings
    from public.photos p join public.events e on e.id = p.event_id
    where p.id = any(p_ids[1:24]) and not p.hidden and not p.pending and e.status <> 'archived' and p.framed_path is not null)
  select case when count(*) = 0 then null else jsonb_build_object(
    'event', (select jsonb_build_object('title', ev_title, 'slug', case when gallery_public then ev_slug end,
              'caption', ev_settings->>'title', 'font', ev_settings->>'font') from ph limit 1),
    'photos', jsonb_agg(jsonb_build_object('id', id, 'path', coalesce(edited_path, framed_path), 'w', width, 'h', height, 'at', created_at) order by created_at))
  end from ph;
$$;
-- דף ההעלאה של האורחים צריך רק שם ועיצוב
create or replace function public.public_event(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', e.title, 'caption', e.settings->>'title', 'sub', e.settings->>'sub', 'font', e.settings->>'font',
    'uploads', coalesce((e.settings->>'guest_uploads')::boolean, false) and e.status in ('upcoming','live'),
    'gallery', e.gallery_public)
  from public.events e where e.slug = p_slug and e.status <> 'archived';
$$;
grant execute on function public.public_event(text) to anon, authenticated;

-- פונקציות השרת (members, guest-upload) רצות כ-service_role; בפרויקט שבו
-- "Grant API access to new tables" כבוי צריך לתת לו גישה במפורש.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
