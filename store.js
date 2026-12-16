import { supabaseUrl, supabasePublishableKey } from './gym-config.js';

const configured = Boolean(supabaseUrl && supabasePublishableKey);
export const mode = configured ? 'supabase' : 'local';
const prefix = 'orbitaGym.demo.v1.';
const table = 'orbita_gym_layouts';
let clientPromise, publicClientPromise;
let sdkPromise;
function sdk() {
  return sdkPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/supabase/supabase.js', import.meta.url).href;
    script.onload = () => {
      if (typeof globalThis.supabase?.createClient === 'function') resolve(globalThis.supabase);
      else reject(new Error('Не удалось запустить библиотеку Supabase.'));
    };
    script.onerror = () => reject(new Error('Не удалось загрузить библиотеку Supabase.'));
    document.head.append(script);
  });
}
function client() {
  return clientPromise ??= sdk().then(({ createClient }) =>
    createClient(supabaseUrl, supabasePublishableKey, {
      auth: { storageKey: 'orbitaGym.supabase.auth' },
    })
  );
}
function publicClient() {
  return publicClientPromise ??= sdk().then(({ createClient }) =>
    createClient(supabaseUrl, supabasePublishableKey, {
      auth: { storageKey: 'orbitaGym.supabase.public', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  );
}
const row = ({ layout, updated_at }) => layout === null ? null : { layout, updatedAt: updated_at };
const localRead = stage => JSON.parse(localStorage.getItem(prefix + stage) || 'null');
function localWrite(stage, layout) {
  const value = { layout, updatedAt: new Date().toISOString() };
  localStorage.setItem(prefix + stage, JSON.stringify(value));
  return value;
}
function validate(layout) {
  if (!layout || typeof layout !== 'object' || Array.isArray(layout) || new TextEncoder().encode(JSON.stringify(layout)).length > 12000) {
    throw new Error('Некорректная расстановка.');
  }
  for (const [id, pose] of Object.entries(layout)) {
    if (!/^[a-zA-Z0-9_-]{1,60}$/.test(id) || !pose || Object.keys(pose).length !== 3 ||
        !['x','z','rotation'].every(key => Object.hasOwn(pose, key) && Number.isFinite(pose[key])) ||
        Math.abs(pose.x) > 200 || Math.abs(pose.z) > 200 || Math.abs(pose.rotation) > 360) {
      throw new Error('Некорректное положение объекта: ' + id);
    }
  }
}
async function load(stage, connection) {
  const db = await connection();
  const { data, error } = await db.from(table).select('layout,updated_at').eq('stage', stage).maybeSingle();
  if (error) throw error;
  return data ? row(data) : null;
}

export async function loadPublished() {
  return configured ? load('published', publicClient) : localRead('published');
}
export async function loadDraft() {
  return configured ? load('draft', client) : localRead('draft');
}
export async function saveDraft(layout) {
  validate(layout);
  if (!configured) return localWrite('draft', layout);
  const db = await client();
  const { data, error } = await db.from(table).update({ layout, updated_at: new Date().toISOString() })
    .eq('stage', 'draft').select('layout,updated_at').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Нет доступа к редактированию.');
  return row(data);
}
export async function publishDraft() {
  if (!configured) {
    const draft = localRead('draft');
    if (!draft) throw new Error('Сначала сохраните черновик.');
    return localWrite('published', draft.layout);
  }
  const db = await client();
  const { data, error } = await db.rpc('orbita_gym_publish').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Нет сохранённого черновика или прав на публикацию.');
  return row(data);
}

export async function getEditor() {
  if (!configured) return { email: 'Локальное демо' };
  const db = await client();
  const { data: sessionData, error: sessionError } = await db.auth.getSession();
  if (sessionError) throw sessionError;
  if (!sessionData.session) return null;
  const { data, error } = await db.auth.getUser();
  if (error) throw error;
  const { user } = data;
  if (!user) return null;
  const { data: access, error: accessError } = await db
    .from('orbita_gym_editors').select('user_id').eq('user_id', user.id).maybeSingle();
  if (accessError) throw accessError;
  return access ? { email: user.email ?? '', id: user.id } : null;
}
export async function signIn(email, password) {
  if (!configured) return getEditor();
  const db = await client();
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
  const editor = await getEditor();
  if (!editor) {
    await signOut();
    throw new Error('Этот аккаунт не добавлен в список администраторов.');
  }
  return editor;
}
export async function signOut() {
  if (!configured) return;
  const db = await client();
  const { error } = await db.auth.signOut({ scope: 'local' });
  if (error) throw error;
}
