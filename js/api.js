/* =====================================================================
   api.js — כל הדיבור עם Supabase עובר מכאן.
   כולל תור העלאות (outbox) שעובד גם כשהאינטרנט נופל באירוע.
   ===================================================================== */
(function () {
const cfg = window.BOOTH_CONFIG || {};
const A = {};
A.configured = !!cfg.SUPABASE_URL && !/YOUR-PROJECT/.test(cfg.SUPABASE_URL) && !!cfg.SUPABASE_ANON_KEY && !/YOUR-ANON/.test(cfg.SUPABASE_ANON_KEY);
const sb = A.configured && window.supabase ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } }) : null;
A.sb = sb;
const ok = ({ data, error }) => { if (error) throw new Error(error.message || String(error)); return data; };

/* ---------- התחברות ---------- */
A.session = async () => sb ? (await sb.auth.getSession()).data.session : null;
A.signIn = async (email, password) => ok(await sb.auth.signInWithPassword({ email, password }));
A.signUp = async (email, password) => ok(await sb.auth.signUp({ email, password }));
A.signOut = async () => { await sb.auth.signOut(); A.ws = null; };
A.ws = null;
// התפקיד שלי בסטודיו (owner/admin/editor/operator/viewer)
A.me = async () => { const s = await A.session(); if (!s) return null; await A.ensureWs();
  return ok(await sb.from('workspace_members').select('workspace_id,role,active,display_name').eq('user_id', s.user.id).eq('workspace_id', A.ws).maybeSingle()); };
// ניהול עובדים דרך פונקציית השרת members
A.members = async (action, payload = {}) => {
  const { data, error } = await sb.functions.invoke('members', { body: { action, workspace_id: await A.ensureWs(), ...payload } });
  if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch (e) { } throw new Error(msg); }
  if (data?.error) throw new Error(data.error); return data;
};
A.ensureWs = async () => A.ws || (A.ws = ok(await sb.rpc('ensure_workspace', {})));

/* ---------- לקוחות ---------- */
A.clients = async () => ok(await sb.from('clients').select('*').order('name', { ascending: true }));
// עדכון חלקי חייב update (ב-upsert חסרות עמודות חובה)
const save = async (t, row) => { const { id, ...rest } = row;
  return id ? ok(await sb.from(t).update(rest).eq('id', id).select().single())
            : ok(await sb.from(t).insert({ ...rest, workspace_id: await A.ensureWs() }).select().single()); };
A.saveClient = row => save('clients', row);
A.deleteClient = async id => ok(await sb.from('clients').delete().eq('id', id));

/* ---------- אירועים ---------- */
A.events = async () => ok(await sb.from('events').select('*').order('event_date', { ascending: false }));
A.event = async id => ok(await sb.from('events').select('*').eq('id', id).single());
A.saveEvent = row => save('events', row);
A.deleteEvent = async id => ok(await sb.from('events').delete().eq('id', id));
A.uploadOverlay = async (ev, file) => {
  const path = `${ev.workspace_id}/${ev.id}/overlay-${Date.now()}.png`;
  ok(await sb.storage.from('photos').upload(path, file, { upsert: true, contentType: 'image/png' })); return path;
};
A.publicUrl = path => path ? sb.storage.from('photos').getPublicUrl(path).data.publicUrl : '';
A.originalUrl = async path => ok(await sb.storage.from('originals').createSignedUrl(path, 3600)).signedUrl;

/* ---------- תמונות ---------- */
A.photos = async eventId => ok(await sb.from('photos').select('*').eq('event_id', eventId).order('created_at', { ascending: false }));
A.updatePhoto = async (id, patch) => ok(await sb.from('photos').update(patch).eq('id', id).select().single());
A.deletePhoto = async p => {
  const pub = [p.framed_path, p.edited_path, p.framed_path && p.framed_path.replace(/framed\.jpg$/, 'screen.jpg')].filter(Boolean); if (pub.length) await sb.storage.from('photos').remove(pub);
  if (p.original_path) await sb.storage.from('originals').remove([p.original_path]);
  ok(await sb.from('photos').delete().eq('id', p.id));
};
A.saveEdit = async (p, blob, settings) => {
  const path = `${p.workspace_id}/${p.event_id}/${p.id}/edited-${Date.now()}.jpg`;
  ok(await sb.storage.from('photos').upload(path, blob, { upsert: true, contentType: 'image/jpeg' }));
  const old = p.edited_path; const row = await A.updatePhoto(p.id, { edited_path: path, edit_settings: settings });
  if (old) sb.storage.from('photos').remove([old]); return row;
};
A.resetEdit = async p => { const old = p.edited_path; const row = await A.updatePhoto(p.id, { edited_path: null, edit_settings: null });
  if (old) sb.storage.from('photos').remove([old]); return row; };

A.photosByIds = async ids => ids.length ? ok(await sb.from('photos').select('*').in('id', ids)) : [];

/* ---------- תור הדפסה ---------- */
A.printJobs = async (eventId, status) => { let q = sb.from('print_jobs').select('*').eq('event_id', eventId); if (status) q = q.eq('status', status); return ok(await q.order('created_at', { ascending: true })); };
A.updatePrintJob = async (id, patch) => ok(await sb.from('print_jobs').update(patch).eq('id', id));

/* ---------- העלאת אורחים (בלי התחברות) ---------- */
A.publicEvent = async slug => ok(await sb.rpc('public_event', { p_slug: slug }));
A.guestUpload = async (slug, blob, name, w, h) => {
  const fd = new FormData(); fd.append('slug', slug); fd.append('name', name || ''); fd.append('w', w || ''); fd.append('h', h || ''); fd.append('file', blob, 'photo.jpg');
  const r = await fetch(cfg.SUPABASE_URL + '/functions/v1/guest-upload', { method: 'POST', headers: { apikey: cfg.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + cfg.SUPABASE_ANON_KEY }, body: fd });
  let j = {}; try { j = await r.json(); } catch (e) { } if (!r.ok || j.error) throw new Error(j.error || ('שגיאה ' + r.status)); return j;
};

/* ---------- בקשות שליחה ---------- */
A.requests = async eventId => ok(await sb.from('share_requests').select('*').eq('event_id', eventId).order('created_at', { ascending: false }));
A.updateRequest = async (id, patch) => ok(await sb.from('share_requests').update(patch).eq('id', id));

/* ---------- סטטיסטיקות ---------- */
/* ---------- אחסון ---------- */
A.storageUsage = async () => ok(await sb.rpc('storage_usage', { p_ws: await A.ensureWs() }));
A.eventObjects = async (eventId, bucket = null) => ok(await sb.rpc('event_objects', { p_event: eventId, p_bucket: bucket }));
A.removeObjects = async (bucket, names, onProgress) => {
  for (let i = 0; i < names.length; i += 100) { ok(await sb.storage.from(bucket).remove(names.slice(i, i + 100))); onProgress && onProgress(Math.min(i + 100, names.length), names.length); }
};
// פינוי מקום: מוחק את קבצי המקור של אירוע, משאיר את התמונות בפריים
A.purgeOriginals = async (ev, onProgress) => {
  const objs = await A.eventObjects(ev.id, 'originals');
  await A.removeObjects('originals', objs.map(o => o.name), onProgress);
  ok(await sb.from('photos').update({ original_path: null }).eq('event_id', ev.id));
  return A.saveEvent({ id: ev.id, settings: { ...(ev.settings || {}), originals_purged: true } });
};
// פינוי הפוך: משאיר רק את המקורות (התמונות בפריים והערוכות נמחקות; הקובץ של הפריים המעוצב נשאר)
A.purgeFramed = async (ev, onProgress) => {
  const objs = (await A.eventObjects(ev.id, 'photos')).filter(o => o.name.split('/').length >= 4);
  await A.removeObjects('photos', objs.map(o => o.name), onProgress);
  ok(await sb.from('photos').update({ framed_path: null, edited_path: null }).eq('event_id', ev.id));
  return A.saveEvent({ id: ev.id, settings: { ...(ev.settings || {}), framed_purged: true } });
};
A.saveFramed = async (p, blob) => { const path = `${p.workspace_id}/${p.event_id}/${p.id}/framed.jpg`;
  ok(await sb.storage.from('photos').upload(path, blob, { upsert: true, contentType: 'image/jpeg' })); return A.updatePhoto(p.id, { framed_path: path }); };
A.originalUrls = async paths => { const out = {};
  for (let i = 0; i < paths.length; i += 100) ok(await sb.storage.from('originals').createSignedUrls(paths.slice(i, i + 100), 3600)).forEach(r => { if (r.signedUrl) out[r.path] = r.signedUrl; });
  return out; };
// מחיקה מלאה: כל הקבצים, ואז האירוע (התמונות, הבקשות והנתונים נמחקים איתו)
A.deleteEventFull = async (ev, onProgress) => {
  const objs = await A.eventObjects(ev.id);
  for (const b of ['originals', 'photos']) await A.removeObjects(b, objs.filter(o => o.bucket === b).map(o => o.name), onProgress);
  await A.deleteEvent(ev.id);
};
A.analytics = async eventId => ok(await sb.from('analytics_events').select('type,meta,photo_id,created_at').eq('event_id', eventId).order('created_at', { ascending: true }));
A.stats = async () => ok(await sb.rpc('event_stats', { p_ws: await A.ensureWs() }));
A.log = async (eventId, type, meta = {}, photoId = null) => ok(await sb.from('analytics_events').insert({ workspace_id: await A.ensureWs(), event_id: eventId, type, meta, photo_id: photoId }));

/* ---------- ציבורי (גלריה) ---------- */
A.gallery = async slug => ok(await sb.rpc('get_gallery', { p_slug: slug }));
A.publicPhotos = async ids => ok(await sb.rpc('get_photos', { p_ids: ids }));
// הדפסה מהגלריה של האורחים (רק אם בעל האירוע הדליק)
A.printInfo = async photoId => { try { return ok(await sb.rpc('print_info', { p_photo: photoId })); } catch (e) { return null; } };
A.guestPrint = async (ids, tpl, copies, name) => ok(await sb.rpc('guest_print', { p_ids: ids, p_tpl: tpl, p_copies: copies, p_name: name || '' }));
// הדפסה מממשק הניהול / מההיסטוריה בעמדה: עבודה בתור של העמדה עם המדפסת
A.queuePrint = async (ev, ids, tpl, copies, name, station) => ok(await sb.from('print_jobs').insert({ id: crypto.randomUUID(), workspace_id: ev.workspace_id, event_id: ev.id, photo_ids: ids, tpl: tpl || 'single', copies: copies || 1, guest_name: name || null, station: station || 'admin', status: 'queued' }));
A.logPublic = (slug, photo, type) => sb.rpc('log_public', { p_slug: slug || null, p_photo: photo || null, p_type: type }).then(() => {}, () => {});

/* =====================================================================
   OUTBOX — כל מה שהעמדה יוצרת נשמר קודם במכשיר ורק אז עולה.
   ===================================================================== */
const OB = A.outbox = { listeners: new Set(), uploaded: new Set(), busy: false, db: null, pending: 0, lastError: '' };
const idb = () => OB.db || (OB.db = new Promise(r => { try { const q = indexedDB.open('booth-outbox', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('items', { keyPath: 'id' }); q.onsuccess = () => r(q.result); q.onerror = () => r(null); } catch (e) { r(null); } }));
const mem = new Map();
const tx = async (mode, fn) => { const d = await idb(); if (!d) return fn(null);
  return new Promise((res, rej) => { const t = d.transaction('items', mode), s = t.objectStore('items'), q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
OB.all = async () => { const d = await idb(); const items = d ? await tx('readonly', s => s.getAll()) : [...mem.values()]; return (items || []).sort((a, b) => a.ts - b.ts); };
let seq = 0;
OB.put = async item => { item.ts = Date.now() + (seq++ % 1000) / 1000; const d = await idb(); if (d) await tx('readwrite', s => s.put(item)); else mem.set(item.id, item); OB.kick(); };
// מוחק רק אם הפריט לא הוחלף בינתיים (למשל אורח שינה פילטר בזמן ההעלאה)
OB.del = async (id, ts) => { const d = await idb();
  if (!d) { if (mem.get(id)?.ts === ts) mem.delete(id); return; }
  await new Promise(res => { const t = d.transaction('items', 'readwrite'), s = t.objectStore('items'), g = s.get(id);
    g.onsuccess = () => { if (g.result && g.result.ts === ts) s.delete(id); }; t.oncomplete = res; t.onerror = res; }); };
OB.emit = () => OB.listeners.forEach(f => f(OB));
OB.addPhoto = (ws, ev, photo, original, framed, screen) => OB.put({ id: 'p:' + photo.id, kind: 'photo', ws, ev, photo, original, framed, screen: screen || null });
OB.addRequest = row => OB.put({ id: 'r:' + row.id, kind: 'request', row });
OB.addPrintJob = row => OB.put({ id: 'j:' + row.id, kind: 'print_job', row });
OB.addLog = (ws, ev, type, meta = {}, photoId = null) => OB.put({ id: 'l:' + Core.uuid(), kind: 'log', row: { workspace_id: ws, event_id: ev, type, meta, photo_id: photoId } });
async function send(it) {
  if (it.kind === 'photo') {
    const base = `${it.ws}/${it.ev}/${it.photo.id}`, orig = base + '/original.jpg', fr = base + '/framed.jpg';
    if (it.original) ok(await sb.storage.from('originals').upload(orig, it.original, { upsert: true, contentType: 'image/jpeg' }));
    ok(await sb.storage.from('photos').upload(fr, it.framed, { upsert: true, contentType: 'image/jpeg' }));
    if (it.screen) ok(await sb.storage.from('photos').upload(base + '/screen.jpg', it.screen, { upsert: true, contentType: 'image/jpeg' }));
    ok(await sb.from('photos').upsert({ ...it.photo, workspace_id: it.ws, event_id: it.ev, ...(it.original ? { original_path: orig } : {}), framed_path: fr }));
    OB.uploaded.add(it.photo.id);
  } else if (it.kind === 'request') ok(await sb.from('share_requests').upsert(it.row));
  else if (it.kind === 'log') ok(await sb.from('analytics_events').insert(it.row));
  else if (it.kind === 'print_job') ok(await sb.from('print_jobs').upsert(it.row));
}
let timer = null, backoff = 2000;
OB.kick = () => { clearTimeout(timer); timer = setTimeout(OB.flush, 50); };
OB.flush = async () => {
  if (OB.busy) return; OB.busy = true;
  try {
    let items = await OB.all(); OB.pending = items.length; OB.emit();
    if (!items.length) { backoff = 2000; return; }
    if (!sb || !navigator.onLine || !(await A.session())) throw new Error(navigator.onLine ? 'not signed in' : 'offline');
    for (const it of items) {
      try { await send(it); }
      catch (e) { // אירוע שנמחק בינתיים: אין לאן להעלות, משליכים כדי לא לתקוע את התור
        if (!/foreign key|violates|not present in table/i.test(e.message)) throw e; }
      await OB.del(it.id, it.ts); OB.pending--; OB.emit(); }
    OB.lastError = ''; backoff = 2000;
  } catch (e) { OB.lastError = e.message; backoff = Math.min(backoff * 2, 60000); clearTimeout(timer); timer = setTimeout(OB.flush, backoff); }
  finally { OB.busy = false; OB.pending = (await OB.all()).length; OB.emit(); }
};
window.addEventListener('online', OB.kick);
setInterval(() => { if (OB.pending && !OB.busy) OB.flush(); }, 30000);

window.Api = A;
})();
