// だれのデータか（学籍番号）と、スプレッドシートへの記録
// ログインしていないときは 'local'（このブラウザの中だけ）として扱う。
import { SHEET_API, STUDENT_ID_PATTERN } from './config.js';

const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { } }
};
// ログインの状態（学籍番号と合言葉token）。ブラウザを閉じても残す（ログアウトで消える）。パスワードは保存しない
const auth = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { } }
};

let uid = 'local';
let token = '';
const listeners = new Set();

// 以前の版（学籍番号なし）の記録を 'local' に引っ越す
for (const k of ['baseline', 'weights', 'history']) {
  const old = ls.get(`emo:${k}`, null);
  if (old !== null && ls.get(`emo:local:${k}`, null) === null) ls.set(`emo:local:${k}`, old);
  if (old !== null) ls.del(`emo:${k}`);
}

export const profile = {
  get uid() { return uid; },
  get loggedIn() { return uid !== 'local'; },
  get(k, d) { return ls.get(`emo:${uid}:${k}`, d); },
  set(k, v) { return ls.set(`emo:${uid}:${k}`, v); },
  del(k) { ls.del(`emo:${uid}:${k}`); },
  status() { return this.get('status', 'with'); },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
};
const changed = () => listeners.forEach((fn) => { try { fn(profile); } catch (e) { console.error(e); } });

export const isConfigured = () => !!SHEET_API;
export const validId = (v) => STUDENT_ID_PATTERN.test(String(v || '').trim());

// ---------- スプレッドシートとのやりとり ----------
async function call(action, body = {}) {
  if (!SHEET_API) throw new Error('not_configured');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    // text/plain にすると、Apps Script でも事前確認（CORSのpreflight）なしで送れる
    const res = await fetch(SHEET_API, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, studentId: uid, token, ...body }),
      redirect: 'follow',
      signal: ctrl.signal
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'failed');
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// 送れなかったものは、ためておいて次に送る（同じ発表は上書きなので二重にならない）
const PENDING = 'sync:pending';
function queue(item) {
  const list = ls.get(PENDING, []).filter((x) => !(x.uid === item.uid && x.key === item.key));
  list.push(item);
  ls.set(PENDING, list.slice(-50));
}
async function flush() {
  if (!profile.loggedIn) return;
  const list = ls.get(PENDING, []);
  const keep = [];
  for (const item of list) {
    if (item.uid !== uid) { keep.push(item); continue; }
    try { await call(item.action, item.body); } catch { keep.push(item); }
  }
  ls.set(PENDING, keep);
}
async function send(action, body, key) {
  if (!profile.loggedIn) return false;
  try { await call(action, body); flush(); return true; }
  catch (e) { console.warn('記録を送れませんでした。あとでもう一度送ります', e); queue({ uid, key, action, body }); return false; }
}

// ---------- ログイン ----------
// 学籍番号＋パスワード。はじめての学籍番号なら、そのパスワードで登録される（スプレッドシート側で判定）
export const validPassword = (v) => String(v || '').length >= 4 && String(v || '').length <= 64;

export async function login(studentId, password) {
  const id = String(studentId || '').trim().toUpperCase();
  if (!validId(id)) throw new Error('bad_student_id');
  if (!validPassword(password)) throw new Error('bad_password_format');
  return enter(id, 'login', { password: String(password) });
}

async function enter(id, action, body) {
  const prevUid = uid, prevToken = token;
  uid = id;
  try {
    const data = await call(action, body);
    // 古いApps Script（パスワードを確かめない版）のままなら、ログインさせない
    if (!data.passwordChecked || !data.token) throw new Error('old_server');
    token = data.token;
    // スプレッドシートの記録を正として、このブラウザに写す
    data.baseline ? profile.set('baseline', data.baseline) : profile.del('baseline');
    data.weights ? profile.set('weights', data.weights) : profile.del('weights');
    profile.set('history', data.history || []);
    profile.set('status', data.status || 'with');
    profile.set('askedAt', Number.isFinite(data.askedAtSession) ? data.askedAtSession : -99);
    auth.set('auth:uid', id);
    auth.set('auth:token', token);
    await flush();
    changed();
    return data;
  } catch (e) {
    uid = prevUid; token = prevToken;
    throw e;
  }
}

export function logout() {
  uid = 'local';
  token = '';
  auth.set('auth:uid', null);
  auth.set('auth:token', null);
  changed();
}

export const hasSavedLogin = () => !!(auth.get('auth:uid') && auth.get('auth:token'));

// 前にログインしていたら、そのままつづける（パスワードは保存せず、合言葉tokenで）
// 合言葉が古くなっていたらログイン画面へ。ネットにつながらないだけなら、ログインしたまま（記録はあとで送る）
export async function resume() {
  const id = auth.get('auth:uid'), t = auth.get('auth:token');
  if (!id || !t || !isConfigured()) return null;
  token = t;
  try { return await enter(id, 'resume', {}); }
  catch (e) {
    if (e.message === 'bad_token' || e.message === 'old_server' || e.message === 'no_user') {
      uid = 'local'; token = ''; auth.set('auth:uid', null); auth.set('auth:token', null);
      return null;
    }
    uid = id; token = t; // つながらないだけ：このブラウザの記録でつづける
    changed();
    return { offline: true };
  }
}

// ---------- 記録 ----------
export function saveSession(record) {
  return send('saveSession', record, `s:${record.sessionId}`);
}
export function forgetSession(sessionId, baseline, weights) {
  return send('forgetSession', { sessionId, baseline, weights }, `s:${sessionId}`);
}

// 卒業（'graduated'）・呼びもどし（'with'）
export function setStatus(status, reason = '') {
  profile.set('status', status);
  changed();
  return send('setStatus', { status, reason }, `status:${Date.now()}`);
}
export function markAsked(atSession) {
  profile.set('askedAt', atSession);
  return send('setStatus', { askedAtSession: atSession, reason: 'まだいてほしい' }, `asked:${atSession}`);
}
