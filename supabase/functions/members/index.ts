// ניהול עובדים: רק בעלים/מנהל של הסטודיו. רץ בשרת של Supabase עם מפתח מנהל,
// כך שאפשר ליצור משתמשים גם כשההרשמה העצמית חסומה.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
// מפתח מנהל: קודם החדש (SUPABASE_SECRET_KEYS), ואם אין, הישן
const adminKey = () => {
  try { const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); const v = k.default || Object.values(k)[0]; if (v) return String(v); } catch (_) { /* */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const ROLES = ['owner', 'admin', 'editor', 'operator', 'viewer'];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, adminKey(), { auth: { persistSession: false } });
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u, error: ue } = await admin.auth.getUser(token);
    if (ue || !u?.user) return json({ error: 'צריך להתחבר מחדש' }, 401);
    const me = u.user;
    const body = await req.json();
    const ws = body.workspace_id;
    const { data: mine } = await admin.from('workspace_members').select('role,active').eq('workspace_id', ws).eq('user_id', me.id).maybeSingle();
    if (!mine?.active || !['owner', 'admin'].includes(mine.role)) return json({ error: 'אין לך הרשאה לנהל משתמשים' }, 403);
    const isOwner = mine.role === 'owner';

    const { data: members } = await admin.from('workspace_members').select('user_id,role,active,display_name,created_at').eq('workspace_id', ws);
    const owners = (members || []).filter((m) => m.role === 'owner' && m.active);
    const target = body.user_id ? (members || []).find((m) => m.user_id === body.user_id) : null;
    const guardTarget = () => {
      if (!target) return 'המשתמש לא נמצא';
      if (target.role === 'owner' && !isOwner) return 'רק בעלים יכול לשנות בעלים';
      return null;
    };

    switch (body.action) {
      case 'list': {
        const out = [];
        for (const m of members || []) {
          const { data } = await admin.auth.admin.getUserById(m.user_id);
          out.push({ ...m, email: data?.user?.email, last_sign_in_at: data?.user?.last_sign_in_at, me: m.user_id === me.id });
        }
        return json({ members: out });
      }
      case 'create': {
        const email = String(body.email || '').trim().toLowerCase(), password = String(body.password || ''), role = body.role, name = String(body.name || '').trim() || null;
        if (!/^\S+@\S+\.\S+$/.test(email)) return json({ error: 'אימייל לא תקין' }, 400);
        if (password.length < 8) return json({ error: 'הסיסמה צריכה להיות לפחות 8 תווים' }, 400);
        if (!ROLES.includes(role)) return json({ error: 'תפקיד לא תקין' }, 400);
        if (role === 'owner' && !isOwner) return json({ error: 'רק בעלים יכול למנות בעלים' }, 403);
        const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
        if (error) return json({ error: /already/i.test(error.message) ? 'כבר יש משתמש עם האימייל הזה' : error.message }, 400);
        const { error: e2 } = await admin.from('workspace_members').insert({ workspace_id: ws, user_id: data.user.id, role, display_name: name });
        if (e2) { await admin.auth.admin.deleteUser(data.user.id); return json({ error: e2.message }, 400); }
        return json({ ok: true });
      }
      case 'update': {
        const g = guardTarget(); if (g) return json({ error: g }, 403);
        const patch: Record<string, unknown> = {};
        if (body.role !== undefined) {
          if (!ROLES.includes(body.role)) return json({ error: 'תפקיד לא תקין' }, 400);
          if (body.role === 'owner' && !isOwner) return json({ error: 'רק בעלים יכול למנות בעלים' }, 403);
          if (target!.role === 'owner' && body.role !== 'owner' && owners.length <= 1) return json({ error: 'חייב להישאר לפחות בעלים אחד' }, 400);
          patch.role = body.role;
        }
        if (body.active !== undefined) {
          if (target!.user_id === me.id) return json({ error: 'אי אפשר לחסום את עצמך' }, 400);
          if (target!.role === 'owner' && !body.active && owners.length <= 1) return json({ error: 'חייב להישאר לפחות בעלים אחד' }, 400);
          patch.active = !!body.active;
          await admin.auth.admin.updateUserById(target!.user_id, { ban_duration: body.active ? 'none' : '876000h' });
        }
        if (body.name !== undefined) patch.display_name = String(body.name).trim() || null;
        const { error } = await admin.from('workspace_members').update(patch).eq('workspace_id', ws).eq('user_id', target!.user_id);
        return error ? json({ error: error.message }, 400) : json({ ok: true });
      }
      case 'password': {
        const g = guardTarget(); if (g) return json({ error: g }, 403);
        if (String(body.password || '').length < 8) return json({ error: 'הסיסמה צריכה להיות לפחות 8 תווים' }, 400);
        const { error } = await admin.auth.admin.updateUserById(target!.user_id, { password: body.password });
        return error ? json({ error: error.message }, 400) : json({ ok: true });
      }
      case 'remove': {
        const g = guardTarget(); if (g) return json({ error: g }, 403);
        if (target!.user_id === me.id) return json({ error: 'אי אפשר להסיר את עצמך' }, 400);
        if (target!.role === 'owner' && owners.length <= 1) return json({ error: 'חייב להישאר לפחות בעלים אחד' }, 400);
        await admin.from('workspace_members').delete().eq('workspace_id', ws).eq('user_id', target!.user_id);
        const { count } = await admin.from('workspace_members').select('*', { count: 'exact', head: true }).eq('user_id', target!.user_id);
        if (!count) await admin.auth.admin.deleteUser(target!.user_id);
        return json({ ok: true });
      }
    }
    return json({ error: 'פעולה לא מוכרת' }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
