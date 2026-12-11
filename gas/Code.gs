/**
 * Matie（ひとりじゃない発表）記録係 — Google Apps Script
 *
 * このスクリプトは、記録したいスプレッドシートの「拡張機能 → Apps Script」に貼り付けて使います。
 * 「デプロイ → 新しいデプロイ → ウェブアプリ」で公開し、出てきたURLを js/config.js の SHEET_API に入れます。
 *
 * 記録するもの（学籍番号ごとの「その人らしさ」）
 *   users    : 学籍番号・発表回数・メイちゃんと一緒か卒業したか・その人の「いつも」(baseline)・重み(weights)
 *              ・パスワード（ハッシュにして保存）・ログイン中の合言葉（token）
 *   sessions : 発表ごとの8方向の結果（0〜1）・えらんだ気持ち・いちばんよっていた向き
 *   events   : ログイン・卒業・呼びもどし などの出来事
 * 音声・映像・話した言葉は受け取りません。
 */

const AXES = ['joy', 'trust', 'fear', 'surprise', 'sadness', 'disgust', 'anger', 'anticipation'];
const SHEETS = {
  users: ['studentId', 'createdAt', 'lastSeenAt', 'sessions', 'status', 'graduatedAt', 'returnedAt', 'askedAtSession', 'baseline', 'weights', 'password', 'tokens'],
  sessions: ['savedAt', 'studentId', 'sessionId', 'sessionNo', 'slides', 'sensors'].concat(AXES, ['leaning', 'felt']),
  events: ['at', 'studentId', 'type', 'detail']
};
const STATUS = ['with', 'graduated'];
const HISTORY_MAX = 60;
const TOKENS_MAX = 5; // 同時にログインしておける端末の数

// ---------- はじめに一度だけ ----------
// エディタ上部の関数メニューで「setup」を選んで「実行」すると、
// 承認の確認と、users / sessions / events の3つのシートづくりをまとめて行います。
// 「Cannot read properties of null」と出たら、スプレッドシートから開いたスクリプトではありません
// （スプレッドシートの「拡張機能 → Apps Script」から開き直して貼り付けてください）。
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(function (name) { sheet(name); });
  console.log('準備できました：' + ss.getName() + ' に users / sessions / events があります');
}

// ---------- 入口 ----------
function doGet() {
  return json({ ok: true, service: 'matie-record', time: new Date().toISOString() });
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, error: 'bad_json' }); }
  const id = normId(req.studentId);
  if (!id) return json({ ok: false, error: 'bad_student_id' });

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    if (req.action === 'login') return json(login(id, req.password));
    if (req.action === 'resume') return json(resume(id, req.token));
    // ここから先は、ログインで渡した合言葉（token）がないと読み書きできない
    if (!checkToken(findUser(id), req.token)) return json({ ok: false, error: 'bad_token' });
    switch (req.action) {
      case 'saveSession': return json(saveSession(id, req));
      case 'forgetSession': return json(forgetSession(id, req));
      case 'setStatus': return json(setStatus(id, req));
      default: return json({ ok: false, error: 'bad_action' });
    }
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: String(err && err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (e2) { }
  }
}

// ---------- 動き ----------
// 学籍番号＋パスワードでログイン
// - はじめての学籍番号：そのパスワードで登録する
// - password 列が空の人（前の版から使っている人）：はじめに入れたパスワードを登録する
// - password 列に先生が手で書いたパスワード（ハッシュでない文字）：それと同じならOK。OKのあとハッシュに置きかえる
function login(id, password) {
  const pw = String(password || '');
  if (pw.length < 4 || pw.length > 64) return { ok: false, error: 'bad_password_format' };
  let user = findUser(id);
  const hash = hashPassword(id, pw);
  if (!user) {
    const now = new Date();
    sheet('users').appendRow([id, now, now, 0, 'with', '', '', -99, '', '', hash, '']);
    logEvent(id, 'signup', '');
    user = findUser(id);
  } else {
    const stored = String(user.password || '');
    const ok = !stored || stored === hash || (!/^[0-9a-f]{64}$/.test(stored) && stored === pw);
    if (!ok) { logEvent(id, 'login_failed', ''); return { ok: false, error: 'bad_password' }; }
    if (stored !== hash) setCells('users', user.row, { password: hash });
    setCells('users', user.row, { lastSeenAt: new Date() });
    logEvent(id, 'login', '');
  }
  const token = Utilities.getUuid();
  const tokens = [token].concat(parse(user.tokens) || []).slice(0, TOKENS_MAX);
  setCells('users', user.row, { tokens: JSON.stringify(tokens) });
  return userData(findUser(id), token);
}

// 同じタブで再読みこみしたとき：合言葉（token）でログインをつづける
function resume(id, token) {
  const user = findUser(id);
  if (!checkToken(user, token)) return { ok: false, error: 'bad_token' };
  setCells('users', user.row, { lastSeenAt: new Date() });
  return userData(user, token);
}

function userData(user, token) {
  const id = String(user.studentId);
  return {
    ok: true,
    passwordChecked: true,
    token: token,
    studentId: id,
    status: user.status || 'with',
    sessions: Number(user.sessions) || 0,
    askedAtSession: Number(user.askedAtSession),
    baseline: parse(user.baseline),
    weights: parse(user.weights),
    history: readHistory(id)
  };
}

// 同じ sessionId なら上書き（えらびなおし・送りなおしで行が増えない）
function saveSession(id, req) {
  const user = findUser(id);
  if (!user) return { ok: false, error: 'no_user' };
  const sessionId = String(req.sessionId || '');
  if (!/^[A-Za-z0-9-]{8,64}$/.test(sessionId)) return { ok: false, error: 'bad_session_id' };

  const field = cleanAxes(req.field, false);
  const felt = cleanAxes(req.felt, true);
  const leaning = AXES.indexOf(req.leaning) >= 0 ? req.leaning : '';
  const slides = Math.max(0, Math.min(500, Math.round(Number(req.slides) || 0)));
  const sensors = req.sensors ? 'yes' : 'no';

  const sh = sheet('sessions');
  const existing = findSession(id, sessionId);
  let sessionNo;
  if (existing) {
    sessionNo = existing.sessionNo;
    sh.getRange(existing.row, 1, 1, SHEETS.sessions.length).setValues([sessionRow(new Date(), id, sessionId, sessionNo, slides, sensors, field, leaning, felt)]);
  } else {
    sessionNo = (Number(user.sessions) || 0) + 1;
    sh.appendRow(sessionRow(new Date(), id, sessionId, sessionNo, slides, sensors, field, leaning, felt));
    setCells('users', user.row, { sessions: sessionNo });
  }
  const patch = { lastSeenAt: new Date() };
  const baseline = cleanJson(req.baseline);
  const weights = cleanJson(req.weights);
  if (baseline !== null) patch.baseline = baseline;
  if (weights !== null) patch.weights = weights;
  setCells('users', user.row, patch);
  return { ok: true, sessionNo: sessionNo };
}

// 「今回の記録を残さない」：その回の行を消し、いつも・重みを発表前に戻す
function forgetSession(id, req) {
  const user = findUser(id);
  if (!user) return { ok: false, error: 'no_user' };
  const s = findSession(id, String(req.sessionId || ''));
  if (s) {
    sheet('sessions').deleteRow(s.row);
    setCells('users', user.row, { sessions: Math.max(0, (Number(user.sessions) || 0) - 1) });
  }
  const patch = {};
  const baseline = cleanJson(req.baseline);
  const weights = cleanJson(req.weights);
  patch.baseline = baseline === null ? '' : baseline;
  patch.weights = weights === null ? '' : weights;
  setCells('users', user.row, patch);
  logEvent(id, 'forget', String(req.sessionId || ''));
  return { ok: true };
}

// 卒業（graduated）・呼びもどし（with）・「まだいてほしい」（askedAtSession だけ更新）
function setStatus(id, req) {
  const user = findUser(id);
  if (!user) return { ok: false, error: 'no_user' };
  const patch = {};
  if (req.askedAtSession !== undefined) patch.askedAtSession = Math.round(Number(req.askedAtSession) || 0);
  if (req.status !== undefined) {
    if (STATUS.indexOf(req.status) < 0) return { ok: false, error: 'bad_status' };
    patch.status = req.status;
    if (req.status === 'graduated') patch.graduatedAt = new Date();
    if (req.status === 'with' && user.status === 'graduated') patch.returnedAt = new Date();
  }
  setCells('users', user.row, patch);
  const type = req.status === 'graduated' ? 'graduate' : req.status === 'with' ? 'return' : 'asked_stay';
  logEvent(id, type, String(req.reason || '').slice(0, 40));
  return { ok: true };
}

// ---------- パスワードと合言葉 ----------
function hashPassword(id, pw) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'matie:' + id + ':' + pw, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function checkToken(user, token) {
  if (!user || !token) return false;
  return (parse(user.tokens) || []).indexOf(String(token)) >= 0;
}

// ---------- シートの読み書き ----------
function sheet(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@'); // 学籍番号の先頭0が消えないように
    if (name === 'sessions') sh.getRange('B:C').setNumberFormat('@');
    if (name === 'events') sh.getRange('B:B').setNumberFormat('@');
    if (name === 'users') sh.getRange('K:K').setNumberFormat('@'); // 先生が書くパスワードの先頭0を守る
  } else if (sh.getLastColumn() < SHEETS[name].length) {
    // 前の版で作ったシートには、足りない見出し（password・tokens など）を書き足す
    sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold');
  }
  return sh;
}

function findUser(id) {
  const sh = sheet('users');
  const hit = sh.getRange('A:A').createTextFinder(id).matchEntireCell(true).findNext();
  if (!hit || hit.getRow() === 1) return null;
  const row = hit.getRow();
  const values = sh.getRange(row, 1, 1, SHEETS.users.length).getValues()[0];
  const user = { row: row };
  SHEETS.users.forEach(function (k, i) { user[k] = values[i]; });
  return user;
}

function findSession(id, sessionId) {
  if (!sessionId) return null;
  const sh = sheet('sessions');
  const hits = sh.getRange('C:C').createTextFinder(sessionId).matchEntireCell(true).findAll();
  for (let i = 0; i < hits.length; i++) {
    const row = hits[i].getRow();
    if (row === 1) continue;
    const v = sh.getRange(row, 1, 1, 4).getValues()[0];
    if (String(v[1]) === id) return { row: row, sessionNo: Number(v[3]) };
  }
  return null;
}

function readHistory(id) {
  const sh = sheet('sessions');
  const last = sh.getLastRow();
  if (last < 2) return [];
  const rows = sh.getRange(2, 1, last - 1, SHEETS.sessions.length).getValues();
  const col = function (name) { return SHEETS.sessions.indexOf(name); };
  return rows
    .filter(function (r) { return String(r[col('studentId')]) === id; })
    .slice(-HISTORY_MAX)
    .map(function (r) {
      const field = {};
      AXES.forEach(function (k) { field[k] = Number(r[col(k)]) || 0; });
      return {
        date: new Date(r[col('savedAt')]).toISOString(),
        sessionId: String(r[col('sessionId')]),
        sessionNo: Number(r[col('sessionNo')]),
        field: field,
        felt: parse(r[col('felt')]) || {}
      };
    });
}

function sessionRow(at, id, sessionId, sessionNo, slides, sensors, field, leaning, felt) {
  return [at, id, sessionId, sessionNo, slides, sensors]
    .concat(AXES.map(function (k) { return field[k]; }))
    .concat([leaning, JSON.stringify(felt)]);
}

function setCells(name, row, patch) {
  const sh = sheet(name);
  Object.keys(patch).forEach(function (k) {
    const c = SHEETS[name].indexOf(k);
    if (c >= 0) sh.getRange(row, c + 1).setValue(patch[k]);
  });
}

function logEvent(id, type, detail) {
  sheet('events').appendRow([new Date(), id, type, detail]);
}

// ---------- 入力のチェック ----------
// 学籍番号：英数字とハイフン、4〜16文字。大文字にそろえる
function normId(v) {
  const s = String(v || '').trim().toUpperCase();
  return /^[A-Z0-9-]{4,16}$/.test(s) ? s : '';
}

function cleanAxes(o, sparse) {
  const out = {};
  AXES.forEach(function (k) {
    const n = Number(o && o[k]);
    if (Number.isFinite(n)) out[k] = Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;
    else if (!sparse) out[k] = 0;
  });
  return out;
}

// baseline / weights は数値だけの小さなJSONに限る（式や長い文字列を入れさせない）
function cleanJson(o) {
  if (!o || typeof o !== 'object') return null;
  const s = JSON.stringify(o, function (k, v) {
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0;
    if (typeof v === 'string') return undefined;
    return v;
  });
  return s.length <= 6000 ? s : null;
}

function parse(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { return null; }
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
