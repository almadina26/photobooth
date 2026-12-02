// העלאת תמונות של אורחים (בלי התחברות) לאירוע שבו האפשרות פתוחה.
// הדפדפן מקטין את התמונה לפני ההעלאה; כאן בודקים סוג, גודל ושהאירוע פתוח.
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
const MAX = 6 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, adminKey(), { auth: { persistSession: false } });
    const form = await req.formData();
    const slug = String(form.get('slug') || '');
    const name = String(form.get('name') || '').trim().slice(0, 60) || null;
    const file = form.get('file');
    if (!(file instanceof File)) return json({ error: 'לא נבחרה תמונה' }, 400);
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return json({ error: 'אפשר להעלות רק תמונות' }, 400);
    if (file.size > MAX) return json({ error: 'התמונה גדולה מדי' }, 400);

    const { data: ev } = await admin.from('events').select('id,workspace_id,status,settings').eq('slug', slug).maybeSingle();
    if (!ev || !['upcoming', 'live'].includes(ev.status) || !ev.settings?.guest_uploads) return json({ error: 'ההעלאה לאירוע הזה סגורה' }, 403);

    // הגבלה פשוטה נגד הצפה: עד 400 העלאות של אורחים ב-10 דקות לאירוע
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count } = await admin.from('photos').select('*', { count: 'exact', head: true }).eq('event_id', ev.id).eq('source', 'guest').gte('created_at', since);
    if ((count || 0) > 400) return json({ error: 'יותר מדי העלאות כרגע, נסו שוב בעוד כמה דקות' }, 429);

    const id = crypto.randomUUID();
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = ev.workspace_id + '/' + ev.id + '/' + id + '/guest.' + ext;
    const { error: se } = await admin.storage.from('photos').upload(path, file, { contentType: file.type });
    if (se) return json({ error: se.message }, 500);
    const w = Number(form.get('w')) || null, h = Number(form.get('h')) || null;
    const { error: ie } = await admin.from('photos').insert({
      id, workspace_id: ev.workspace_id, event_id: ev.id, source: 'guest', station: 'guest', framed_path: path,
      guest_name: name, pending: !!ev.settings?.moderate, width: w, height: h,
    });
    if (ie) { await admin.storage.from('photos').remove([path]); return json({ error: ie.message }, 500); }
    return json({ ok: true, id, pending: !!ev.settings?.moderate });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
