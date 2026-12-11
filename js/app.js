// 準備画面と発表者画面（手元）のまとめ役
import { loadPdf, renderPage } from './slides.js';
import { MeiCompanion } from './mei-live2d.js';
import { BuddyBrain, MODELS, detectSigns } from './buddy-ai.js';
import { SessionRecorder, initReflection, showReflection } from './reflection.js';
import { profile, login, logout, resume, hasSavedLogin, isConfigured, validId, validPassword, setStatus } from './profile.js';
import { SURVEY_URL } from './config.js';

const $ = (id) => document.getElementById(id);
const DEFAULT_CHARA = 'img/mei-chan.png';
const DEFAULT_NAME = 'メイちゃん';
// 既定キャラ（メイちゃん）の表情。好きな画像にしたときは切り替えない
const MOODS = { normal: 'img/mei-chan.png', smile: 'img/mei-chan-smile.png', cheer: 'img/mei-chan-cheer.png' };
const OLD_DEFAULTS = { chara: 'img/a-chan.svg', name: 'Aちゃん' };
const CHECK_EVERY_MS = 5000;   // 何秒ごとに不安のサインを見るか（5秒）
const COOLDOWN_MS = 10000;     // 声かけの最短間隔（10秒）
const SPEAK_SCORE = 0.15;      // このスコア以上で声をかける（0.15）
const BUBBLE_MS = 10000;       // ふきだしを出しておく時間（10秒）

// ふきだしを大きく・キャラを大きく跳ねさせる（style.cssを触らずに上書き）
const boost = document.createElement('style');
boost.textContent = `
  .buddy .bubble { max-width: 320px; font-size: 24px; padding: 14px 20px; border-width: 4px; box-shadow: 6px 6px 0 var(--yellow); }
  .buddy img { width: 170px; max-height: 190px; }
  .buddy img.cheer { animation: bigHop .6s cubic-bezier(.3,1.6,.5,1) 3; }
  .presenter .buddy img.mei-wide { width: clamp(220px, 34vw, 500px); max-width: 60%; }
  .bubble.pop { animation: pop .45s ease-out; }
  @keyframes bigHop {
    0% { transform: translateY(0) scale(1); }
    35% { transform: translateY(-36px) scale(1.12); }
    70% { transform: translateY(0) scale(.96); }
    100% { transform: translateY(0) scale(1); }
  }
  @keyframes pop {
    0% { transform: scale(.6); }
    60% { transform: scale(1.12); }
    100% { transform: scale(1); }
  }
  @media (prefers-reduced-motion: reduce) { .buddy img.cheer, .bubble.pop { animation: none; } }
`;
document.head.append(boost);

const channel = new BroadcastChannel('hitorijanai');
const brain = new BuddyBrain();

// localStorageは使えないこともあるので、失敗しても動くようにする
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }
};

// 以前の既定（Aちゃん）のままの人は、メイちゃんに引っ越す
if (store.get('character', null) === OLD_DEFAULTS.chara) store.set('character', DEFAULT_CHARA);
if (store.get('charName', null) === OLD_DEFAULTS.name) store.set('charName', DEFAULT_NAME);

const state = {
  pdfBytes: null, pdf: null, pdfKey: '',
  order: [], hidden: new Set(), memos: {},
  character: store.get('character', DEFAULT_CHARA),
  charName: store.get('charName', DEFAULT_NAME),
  kind: store.get('matie-character-kind', 'live2d') // 'live2d' か 'image'
};
const recorder = new SessionRecorder();
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ===================== 画面の切り替え（ディゾルブ） =====================
// 出ていく画面をその場に固定して薄くしながら、入ってくる画面を濃くする
const DISSOLVE_MS = 600;
let dissolving = Promise.resolve();
function dissolve(from, to) {
  dissolving = dissolving.then(async () => {
    if (from === to || !to) return;
    if (!from || from.hidden || reduceMotion()) {
      if (from) from.hidden = true;
      to.hidden = false;
      syncMei(); // Live2Dのメイちゃんを、入ってきた画面に移す
      window.scrollTo({ top: 0 });
      return;
    }
    const y = window.scrollY;
    from.style.top = `${-y}px`;
    from.classList.add('leaving');
    to.classList.add('entering');
    to.hidden = false;
    syncMei(); // Live2Dのメイちゃんを、入ってきた画面に移す
    window.scrollTo({ top: 0 });
    void to.offsetWidth;
    from.classList.add('gone');
    to.classList.add('shown');
    await wait(DISSOLVE_MS);
    from.hidden = true;
    from.classList.remove('leaving', 'gone');
    from.style.top = '';
    to.classList.remove('entering', 'shown');
  });
  return dissolving;
}
const current = () => ['login', 'tutorial', 'setup', 'presenter', 'reflection', 'graduation']
  .map($).find((el) => !el.hidden && !el.classList.contains('leaving'));

// ===================== ログイン画面 =====================
// ログイン → チュートリアル → 準備画面。config.js に記録先がないときは「ログインせずに使う」だけ
function refreshLogin() {
  $('login-who').textContent = profile.loggedIn ? `学籍番号 ${profile.uid} でログイン中` : 'ログインせずに使っています';
  const n = profile.get('history', []).length;
  $('login-count').textContent = profile.loggedIn ? (n ? `（これまでの発表 ${n}回）` : '（はじめての記録）') : '（記録はこのブラウザだけ）';
  $('logout-btn').textContent = profile.loggedIn ? 'ログアウト' : 'ログイン画面へ';
  $('reflect-privacy').textContent = profile.loggedIn
    ? '記録は色の結果だけで、学籍番号ごとに授業用のスプレッドシートとこのブラウザに保存されます（音声・映像・話した言葉は送りません）。'
    : '記録は色の結果だけで、このブラウザの中にだけ保存されます（音声・映像・話した言葉は残しません）。';
  refreshSurvey();
  if (!isConfigured()) {
    $('login-msg').textContent = '記録先のスプレッドシートが設定されていないので、ログインせずに使えます';
    $('login-btn').disabled = true;
  }
}

const LOGIN_ERRORS = {
  bad_password: '学籍番号かパスワードがちがいます',
  bad_password_format: 'パスワードは4文字以上で入れてください',
  old_server: 'スプレッドシート側のスクリプトが古い版です。gas/Code.gs を貼りなおして、新しいバージョンでデプロイしてください'
};

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('login-msg');
  const id = $('student-id').value.trim();
  const pw = $('student-pw').value;
  if (!validId(id)) { msg.textContent = '学籍番号は英数字（4〜16文字）で入れてください'; $('student-id').focus(); return; }
  if (!validPassword(pw)) { msg.textContent = LOGIN_ERRORS.bad_password_format; $('student-pw').focus(); return; }
  if (!$('login-consent').checked) { msg.textContent = '記録への同意にチェックを入れてください。ログインせずに使うこともできます'; $('login-consent').focus(); return; }
  msg.textContent = 'つないでいます…';
  $('login-btn').disabled = true;
  try {
    await login(id, pw);
    msg.textContent = '';
    $('student-id').value = '';
    $('student-pw').value = '';
    $('login-consent').checked = false;
    afterLogin();
  } catch (err) {
    console.error(err);
    msg.textContent = LOGIN_ERRORS[err.message] || 'スプレッドシートにつながりませんでした。ネットワークを確かめるか、「ログインせずに使う」を選んでください';
    if (err.message === 'bad_password') { $('student-pw').select(); }
  } finally {
    $('login-btn').disabled = !isConfigured();
  }
});
$('student-id').addEventListener('input', () => { $('login-msg').textContent = ''; });
$('student-pw').addEventListener('input', () => { $('login-msg').textContent = ''; });
$('pw-toggle').onclick = () => {
  const show = $('student-pw').type === 'password';
  $('student-pw').type = show ? 'text' : 'password';
  $('pw-toggle').textContent = show ? 'かくす' : '表示';
  $('pw-toggle').setAttribute('aria-pressed', String(show));
};
$('login-skip').onclick = () => {
  try { localStorage.setItem('auth:guest', '1'); } catch { } // 次に開いたときも、ログインせずに使う
  afterLogin();
};
$('logout-btn').onclick = () => {
  logout();
  try { localStorage.removeItem('auth:guest'); } catch { }
  dissolve($('setup'), $('login'));
};

// ---- 不安についてのアンケート ----
// Googleフォームを画面の中に開く。回答は匿名のまま（学籍番号は渡さない）。
// フォームの送信はこちらからは見えないので、「回答しました」を押したことだけをこのブラウザに覚えておく
const surveyKey = () => `survey:answered:${profile.uid}`;
function refreshSurvey() {
  $('survey-row').hidden = !SURVEY_URL;
  if (!SURVEY_URL) return;
  const done = store.get(surveyKey(), false);
  $('survey-row').classList.toggle('done', done);
  $('survey-text').innerHTML = done
    ? 'アンケートへのご協力、ありがとうございました'
    : '発表の不安と声かけについてのアンケートにご協力ください<span class="muted">（約5分・匿名）</span>';
  $('survey-open').textContent = done ? 'もう一度ひらく' : 'アンケートに答える';
}
$('survey-open').onclick = () => {
  const embed = `${SURVEY_URL}${SURVEY_URL.includes('?') ? '&' : '?'}embedded=true`;
  if ($('survey-frame').src !== embed) $('survey-frame').src = embed;
  $('survey-tab').href = SURVEY_URL;
  $('survey-dialog').showModal();
};
$('survey-close').onclick = () => $('survey-dialog').close();
$('survey-done').onclick = () => {
  store.set(surveyKey(), true);
  $('survey-dialog').close();
  refreshSurvey();
};

// ログインのあとはチュートリアル（見たあとは準備画面）
// 同じ人（このブラウザで同じ学籍番号、またはログインなし）が前に見ていたら、チュートリアルはとばす
const tutorialKey = () => `tutorial:seen:${profile.uid}`;
function afterLogin() {
  if (store.get(tutorialKey(), false)) return backToSetup($('login'));
  openTutorial($('login'));
}

// ===================== メイちゃんの卒業と、呼びもどし =====================
// ふりかえりで「もう大丈夫？」に「はい」と答えると、メイちゃんは見守りにもどる（画面から消える）。
// 準備画面・発表中のボタン、または発表中に「不安」と言うと帰ってくる。
const away = () => profile.status() === 'graduated';
function applyAway() {
  const a = away();
  document.body.classList.toggle('mei-away', a);
  $('away-note').hidden = !a;
  $('call-back').hidden = !a;
  $('call-back').textContent = `${state.charName}をよぶ`;
  document.querySelectorAll('.away-name').forEach((el) => { el.textContent = state.charName; });
}
function callBack(how) {
  if (!away()) return;
  setStatus('with', how);
  const hello = 'ただいま！ また いっしょにがんばろう。';
  if (!$('presenter').hidden) showBubble(hello, 8000, { motion: 'hello' });
  else $('setup-bubble').textContent = hello;
}
// 発表中に聞こえた言葉で呼ぶ（「不安」またはキャラの名前）
function heard(text) {
  if (!away()) return;
  const name = state.charName.replace(/ちゃん$|くん$|さん$/, '');
  if (/不安|ふあん|フアン/.test(text) || (name.length >= 2 && text.includes(name))) callBack('声');
}
$('call-back-setup').onclick = () => callBack('ボタン（準備画面）');
$('call-back').onclick = () => callBack('ボタン（発表中）');

profile.onChange(() => { refreshLogin(); applyAway(); });
refreshLogin();
applyAway();

// ===================== 準備画面 =====================

// ---- キャラクター ----
// Live2Dのメイちゃん（matie-mei-live2d から移植）
// Live2Dのモデルは一つだけ。いま見えている画面の枠（ホスト）に移して使う。
// 読みこみ中・読みこめなかったときは、これまでの絵（線画のメイちゃん）を出しておく
let meiFailed = false;
const mei = new MeiCompanion((message, error) => {
  $('mei-status').textContent = message;
  $('mei-status').classList.toggle('error', error);
  if (error && !meiFailed) { meiFailed = true; syncMei(); }
});
const MEI_HOSTS = {
  login: 'mei-login-host', tutorial: 'mei-tut-host', setup: 'mei-setup-host',
  presenter: 'mei-presenter-host', reflection: 'mei-reflect-host', graduation: 'mei-grad-host'
};
function syncMei() {
  const want = state.kind === 'live2d' && !meiFailed;
  const live = want && !!mei.model; // 読みこめたら絵と入れかえる
  document.body.classList.toggle('mei-live', live);
  $('setup-chara').hidden = live;
  $('chara-preview').hidden = live;
  $('chara').hidden = live;
  $('mei-setup-host').hidden = !live;
  $('mei-presenter-host').hidden = !live;
  $('mei-status').hidden = state.kind !== 'live2d';
  $('mei-presenter-status').hidden = true;
  $('character-kind').value = state.kind;
  const screen = current();
  const host = $(MEI_HOSTS[screen?.id] || 'mei-setup-host');
  mei.setPresenting(!$('presenter').hidden);
  return mei.mount(host, want).then(() => {
    if (want && !live && mei.model && !meiFailed) return syncMei();
  });
}
$('character-kind').addEventListener('change', (e) => {
  state.kind = e.target.value;
  if (state.kind === 'live2d') meiFailed = false; // もう一度読みこんでみる
  store.set('matie-character-kind', state.kind);
  syncMei();
});

const isMei = () => state.character === DEFAULT_CHARA;
function applyCharacter() {
  $('chara-preview').src = state.character;
  $('setup-chara').src = state.character;
  $('chara').src = state.character;
  $('reflect-chara').src = isMei() ? MOODS.smile : state.character;
  $('ask-chara').src = isMei() ? MOODS.smile : state.character;
  $('chara-name').value = state.charName;
  syncMei();
}

// 表情を変える（メイちゃんのときだけ）
let moodTimer = 0;
function setMood(mood, ms = 0) {
  if (!isMei()) return;
  const img = $('chara');
  clearTimeout(moodTimer);
  img.src = MOODS[mood] || MOODS.normal;
  img.classList.toggle('mei-wide', mood === 'cheer');
  if (ms) moodTimer = setTimeout(() => setMood('normal'), ms);
}
applyCharacter();

$('chara-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    state.kind = 'image';
    store.set('matie-character-kind', state.kind);
    state.character = reader.result;
    if (!store.set('character', state.character)) {
      console.info('画像が大きいので保存はせず、今回だけ使います');
    }
    applyCharacter();
  };
  reader.readAsDataURL(file);
  e.target.value = '';
});

$('chara-reset').addEventListener('click', () => {
  state.kind = 'live2d';
  store.set('matie-character-kind', state.kind);
  state.character = DEFAULT_CHARA;
  state.charName = DEFAULT_NAME;
  store.set('character', DEFAULT_CHARA);
  store.set('charName', DEFAULT_NAME);
  applyCharacter();
});

$('chara-name').addEventListener('input', (e) => {
  state.charName = e.target.value.trim() || DEFAULT_NAME;
  store.set('charName', state.charName);
  applyAway();
});

// ---- スライドPDF ----
const rows = new Map(); // ページ番号 → 一覧の行

$('pdf-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  $('pdf-name').textContent = '読みこみ中…';
  try {
    state.pdfBytes = new Uint8Array(await file.arrayBuffer());
    state.pdf = await loadPdf(state.pdfBytes);
  } catch (err) {
    console.error(err);
    $('pdf-name').textContent = 'PDFを読みこめませんでした';
    return;
  }
  const n = state.pdf.numPages;
  state.pdfKey = `memos:${file.name}:${n}`;
  state.memos = store.get(state.pdfKey, {});
  state.order = Array.from({ length: n }, (_, i) => i + 1);
  state.hidden.clear();
  $('pdf-name').textContent = `${file.name}（${n}枚）`;
  buildList();
  $('start').disabled = false;
  e.target.value = '';
});

function buildList() {
  const list = $('slide-list');
  list.innerHTML = '';
  rows.clear();
  for (const p of state.order) {
    const li = document.createElement('li');
    li.className = 'slide-row';
    li.innerHTML = `
      <span class="no"></span>
      <canvas aria-label="スライド${p}"></canvas>
      <div class="ctrl">
        <button class="btn up" type="button" aria-label="上へ">↑</button>
        <button class="btn down" type="button" aria-label="下へ">↓</button>
        <label><input type="checkbox" class="hide-cb"> 非表示</label>
      </div>
      <textarea placeholder="自分だけに見える発表メモ（話すことのキーワードなど）"></textarea>`;
    li.querySelector('.up').onclick = () => move(p, -1);
    li.querySelector('.down').onclick = () => move(p, 1);
    const cb = li.querySelector('.hide-cb');
    cb.onchange = () => {
      cb.checked ? state.hidden.add(p) : state.hidden.delete(p);
      li.classList.toggle('off', cb.checked);
    };
    const ta = li.querySelector('textarea');
    ta.value = state.memos[p] || '';
    ta.oninput = () => { state.memos[p] = ta.value; store.set(state.pdfKey, state.memos); };
    rows.set(p, li);
    list.append(li);
    renderPage(state.pdf, p, li.querySelector('canvas'), 200, 150);
  }
  refreshNumbers();
}

function move(page, d) {
  const i = state.order.indexOf(page);
  const j = i + d;
  if (j < 0 || j >= state.order.length) return;
  [state.order[i], state.order[j]] = [state.order[j], state.order[i]];
  const list = $('slide-list');
  for (const p of state.order) list.append(rows.get(p));
  refreshNumbers();
  rows.get(page).querySelector(d < 0 ? '.up' : '.down').focus();
}

function refreshNumbers() {
  state.order.forEach((p, i) => {
    const li = rows.get(p);
    li.querySelector('.no').textContent = i + 1;
    li.querySelector('.up').disabled = i === 0;
    li.querySelector('.down').disabled = i === state.order.length - 1;
  });
}

// ---- AIの準備 ----
async function setupAI() {
  const status = $('ai-status');
  const bar = $('ai-progress');
  const loadBtn = $('ai-load');
  const select = $('ai-model');

  if (!(await BuddyBrain.gpuSupported())) {
    status.textContent = 'このブラウザではAIが動かないので、用意したことばで応援します。AIを使うにはパソコン版のChromeかEdgeで開いてください。';
    bar.parentElement.hidden = true;
    return;
  }

  for (const [key, m] of Object.entries(MODELS)) {
    select.add(new Option(m.label, key));
  }
  select.value = store.get('model', 'standard');
  $('model-field').hidden = false;

  const load = async () => {
    const model = MODELS[select.value];
    store.set('model', select.value);
    loadBtn.hidden = true;
    select.disabled = true;
    status.textContent = 'AIを準備しています…';
    try {
      await brain.load(model.id, (p, text) => {
        bar.style.width = `${Math.round(p * 100)}%`;
        status.textContent = `AIを準備しています… ${Math.round(p * 100)}%`;
        if (text) status.title = text;
      });
      bar.style.width = '100%';
      status.textContent = `${state.charName}の準備ができました。発表に合わせて、AIがその場で声かけを考えます。`;
    } catch (err) {
      console.error(err);
      status.textContent = 'AIの準備に失敗しました。用意したことばで応援します。（もう一度試すときはページを再読みこみ）';
      select.disabled = false;
    }
  };

  const showChoice = async () => {
    const cached = await brain.isCached(MODELS[select.value].id);
    if (cached) return load();
    status.textContent = 'AIを使うと、その場のようすに合わせた声かけになります。最初の一回だけダウンロードが必要です（次からはすぐ使えます）。AIなしでも、用意したことばで応援します。';
    loadBtn.textContent = `AIをダウンロード（${MODELS[select.value].label.match(/約[\d.]+GB/)?.[0] || ''}）`;
    loadBtn.hidden = false;
  };

  select.onchange = showChoice;
  loadBtn.onclick = load;
  await showChoice();
}
setupAI();

// ===================== 発表者画面 =====================
let deck = [];
let idx = 0;
let audienceWin = null;
let t0 = 0, timerId = 0, checkId = 0;
let voice = null, gaze = null;
let lastCheerAt = 0, lastLine = '', reachedLast = false;
// AIに渡す材料：サインが何回つづけて出ているか・出した声かけの記録・効いたかどうかの確認待ち
let streaks = {}, cheerLog = [], pending = null, quietCount = 0;
const lineStats = () => profile.get('lineStats', {});

$('start').addEventListener('click', () => {
  deck = state.order.filter((p) => !state.hidden.has(p));
  if (!deck.length) { alert('表示するスライドが1枚もありません'); return; }
  openAudience();
  enterPresenter();
});

function openAudience() {
  if (audienceWin && !audienceWin.closed) { audienceWin.focus(); return; }
  audienceWin = window.open('audience.html', 'hitorijanai-audience', 'popup,width=960,height=560,left=80,top=80');
  if (!audienceWin) {
    showBubble('ポップアップがブロックされたよ。アドレスバーの右で許可してね', 12000, { system: true });
  }
}

function sendDeck() {
  channel.postMessage({ type: 'deck', pdf: state.pdfBytes, order: deck, index: idx });
}

channel.onmessage = (e) => {
  const m = e.data;
  if ($('presenter').hidden) return;
  if (m.type === 'hello') sendDeck();
  if (m.type === 'key') handleKey(m.key);
};

let shownIdx = 0;
async function enterPresenter() {
  idx = 0;
  shownIdx = 0;
  recorder.start();
  streaks = {}; cheerLog = []; pending = null; quietCount = 0; lastCheerAt = 0; lastLine = '';
  reachedLast = deck.length === 1;
  $('setup').hidden = true;
  $('presenter').hidden = false;
  syncMei().then(() => { if (!$('presenter').hidden && !away()) mei.play('hello'); });
  startWarmBackground();
  document.title = '発表者ビュー｜ひとりじゃない発表';
  buildPresenterSlides();
  await show();

  t0 = Date.now();
  clearInterval(timerId);
  timerId = setInterval(updateTimer, 1000);
  updateTimer();

  showBubble(`${state.charName}がいっしょにいるよ！`, 6000, { motion: 'hello' });
  startSensors();
}

const presenterButtons = [];
function buildPresenterSlides() {
  const list = $('presenter-slides');
  list.replaceChildren();
  presenterButtons.length = 0;
  deck.forEach((page, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'presenter-slide';
    button.setAttribute('aria-label', `スライド ${i + 1}`);
    const number = document.createElement('span');
    number.className = 'no';
    number.textContent = i + 1;
    const thumbnail = document.createElement('canvas');
    thumbnail.setAttribute('aria-hidden', 'true');
    button.append(number, thumbnail);
    button.onclick = () => { idx = i; show(); };
    presenterButtons.push(button);
    list.append(button);
    renderPage(state.pdf, page, thumbnail, 200, 124).catch(console.error);
  });
}

async function show() {
  const p = deck[idx];
  if (idx < shownIdx) recorder.slideBack();
  shownIdx = idx;
  const stage = $('stage');
  renderPage(state.pdf, p, $('cur'), stage.clientWidth - 8, stage.clientHeight - 8);
  for (const [i, button] of presenterButtons.entries()) {
    const active = i === idx;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  // Keep the upcoming slide visible before it is selected.
  // Restore the current slide too when navigating back or jumping in the list.
  (presenterButtons[idx + 1] || presenterButtons[idx])?.scrollIntoView({ block: 'nearest' });
  presenterButtons[idx]?.scrollIntoView({ block: 'nearest' });
  $('memo').textContent = state.memos[p] || '';
  $('page-no').textContent = `${idx + 1} / ${deck.length}`;
  $('prev').disabled = idx === 0;
  $('go-next').disabled = idx === deck.length - 1;
  channel.postMessage({ type: 'goto', index: idx });

  if (idx === deck.length - 1 && !reachedLast) {
    reachedLast = true;
    setTimeout(() => showBubble('最後のスライドだよ、あと少し！'), 600);
  }
}

function go(d) {
  const j = idx + d;
  if (j < 0 || j >= deck.length) return;
  idx = j;
  show();
}

function handleKey(key) {
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(key)) go(1);
  if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(key)) go(-1);
}

addEventListener('keydown', (e) => {
  if ($('presenter').hidden) return;
  if (e.target.closest('textarea, input, select, [contenteditable="true"]')) return;
  const arrow = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key);
  if (!arrow && e.target.closest('button, summary')) return;
  if ([' ', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Backspace'].includes(e.key)) e.preventDefault();
  handleKey(e.key);
});
$('prev').onclick = () => go(-1);
$('go-next').onclick = () => go(1);
$('reopen').onclick = openAudience;
$('sensor-toggle').onclick = () => { $('sensor').hidden = !$('sensor').hidden; };
$('end').onclick = () => { if (confirm('発表をおわりますか？')) endPresentation(); };

let resizeTimer = 0;
addEventListener('resize', () => {
  if ($('presenter').hidden) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(show, 150);
});

function updateTimer() {
  const s = Math.floor((Date.now() - t0) / 1000);
  $('timer').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// ---- ふきだし ----
let bubbleTimer = 0;
function showBubble(text, ms = BUBBLE_MS, { system = false, motion = 'happy' } = {}) {
  // 卒業中は声かけしない（使えない機器のお知らせなどだけ、キャラなしで出す）
  if (away() && !system) return;
  $('buddy').classList.toggle('system', away());
  mei.setSpeaking(true); // ふきだし中はLive2Dが正面を見る
  const b = $('bubble');
  b.textContent = text;
  if (state.kind === 'live2d' && !away()) mei.play(motion);
  b.classList.remove('hide', 'pop');
  void b.offsetWidth;
  b.classList.add('pop');
  setMood('cheer', ms);
  const c = $('chara');
  c.classList.remove('cheer');
  void c.offsetWidth; // アニメーションをもう一度動かすため
  c.classList.add('cheer');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => {
    b.classList.add('hide');
    mei.setSpeaking(false);
  }, ms);
}

// ---- センサーと声かけ ----
async function startSensors() {
  const useMic = $('opt-mic').checked;
  const useSpeech = $('opt-speech').checked;
  const useCam = $('opt-cam').checked;
  const problems = [];

  if (useMic || useSpeech) {
    try {
      const { VoiceAnalyzer } = await import('./voice.js');
      voice = new VoiceAnalyzer({ useSpeech, onText: heard });
      await voice.start();
    } catch (e) { console.error(e); voice = null; problems.push('マイク'); }
  }
  if (useCam) {
    try {
      const { GazeAnalyzer } = await import('./gaze.js');
      gaze = new GazeAnalyzer($('cam'));
      await gaze.start();
    } catch (e) { console.error(e); gaze = null; problems.push('カメラ'); }
  }
  if (problems.length) {
    showBubble(`${problems.join('と')}が使えないみたい。アドレスバーの左で許可してね`, 12000, { system: true });
  }

  clearInterval(checkId);
  checkId = setInterval(check, CHECK_EVERY_MS);
}

async function check() {
  const metrics = { ...(voice?.collect() || {}), ...(gaze?.collect() || {}) };
  const { signs, score } = detectSigns(metrics);
  const present = new Set(signs.map((x) => x.key));
  for (const k of Object.keys(streaks)) if (!present.has(k)) delete streaks[k];
  for (const k of present) streaks[k] = (streaks[k] || 0) + 1;
  trackEffect(present);
  updateSensor(metrics, signs, score);
  recorder.add(idx, metrics); // ふりかえり用（数値だけ）
  if (away()) return;         // 卒業中は声をかけない（記録はつづける）

  const now = Date.now();
  if (score < SPEAK_SCORE) { quietCount = 0; return; }
  if (now - lastCheerAt < COOLDOWN_MS || brain.busy) return;
  const line = await brain.cheer({
    signs, score, streaks: { ...streaks }, slide: idx + 1, total: deck.length,
    elapsedSec: (now - t0) / 1000, last: lastLine,
    lastAgoSec: lastLine ? (now - lastCheerAt) / 1000 : null,
    lastHelped: cheerLog.at(-1)?.helped ?? null,
    stats: lineStats(), quietCount, name: state.charName
  });
  if ($('presenter').hidden) return;
  if (line === null) { quietCount++; return; } // AIが「今は見守る」を選んだ
  quietCount = 0;
  lastCheerAt = Date.now();
  lastLine = line;
  const entry = { line, key: signs[0]?.key || 'default', slide: idx, helped: null };
  cheerLog.push(entry);
  if (signs.length) pending = { entry, checks: 0 };
  showBubble(line);
}

// 声かけのあと、そのサインが次の2回（約10秒）のうちに消えたら「効いた」として、その人ごとに覚える
function trackEffect(present) {
  if (!pending) return;
  pending.checks++;
  if (!present.has(pending.entry.key)) settle(true);
  else if (pending.checks >= 2) settle(false);
}
function settle(helped) {
  const { entry } = pending;
  pending = null;
  entry.helped = helped;
  const stats = lineStats();
  const s = stats[entry.line] || { shown: 0, helped: 0 };
  s.shown++;
  if (helped) s.helped++;
  stats[entry.line] = s;
  profile.set('lineStats', stats);
}

function updateSensor(m, signs, score) {
  const fmt = (v, unit = '') => (v === undefined || v === null ? '—' : `${v}${unit}`);
  $('sensor').textContent = [
    `不安スコア   ${score.toFixed(2)}（${SPEAK_SCORE}以上で声かけ）`,
    `サイン       ${signs.map((s) => s.label).join('、') || 'なし'}`,
    `最長の沈黙   ${fmt(m.longestSilenceSec, '秒')}`,
    `話す速さ     ${fmt(m.charsPerMin, '字/分')}`,
    `フィラー     ${fmt(m.fillerCount, '回')}`,
    `声のゆれ     ${fmt(m.volumeVariation)}`,
    `下向き       ${fmt(m.lookDownRatio)}`,
    `目線の移動   ${fmt(m.gazeShiftsPerMin, '回/分')}`,
    `まばたき     ${fmt(m.blinksPerMin, '回/分')}`,
    `AI           ${brain.ready ? 'ブラウザ内AI' : '用意したことば'}${brain.lastDecision === 'quiet' ? '（さっきは見守りを選んだ）' : ''}`,
    `声かけ       ${cheerLog.length}回（そのあと落ちついた ${cheerLog.filter((c) => c.helped).length}回）`
  ].join('\n');
}

function endPresentation() {
  stopWarmBackground();
  clearInterval(timerId);
  clearInterval(checkId);
  // 最後の数秒ぶんも記録してから止める
  try { recorder.add(idx, { ...(voice?.collect() || {}), ...(gaze?.collect() || {}) }); } catch (e) { console.error(e); }
  voice?.stop(); gaze?.stop();
  voice = gaze = null;
  channel.postMessage({ type: 'end' });
  try { audienceWin?.close(); } catch { }
  audienceWin = null;
  $('bubble').classList.add('hide');
  clearTimeout(bubbleTimer);
  mei.setSpeaking(false);
  setMood('normal');
  $('presenter').hidden = true;
  startWarmBackground();
  document.title = 'ふりかえり｜ひとりじゃない発表';
  $('reflection').classList.toggle('away', away());
  pending = null; // 終わる直前の声かけは、効いたかどうか分からないので数えない
  showReflection({ recorder, deckLength: deck.length, charName: state.charName, cheers: cheerLog, durationSec: (Date.now() - t0) / 1000 });
  syncMei().then(() => { if (!$('reflection').hidden && !away()) mei.play('happy'); }); // ふりかえりの画面へ
}

function backToSetup(from) {
  $('setup-bubble').textContent = 'いっしょにがんばろう！';
  refreshLogin();
  document.title = 'ひとりじゃない発表';
  return dissolve(from, $('setup')).then(() => syncMei());
}

initReflection({
  onDone: () => backToSetup($('reflection')),
  onGraduate: (info) => startGraduation(info),
  // ふりかえりの「ひとこと」：AIがあれば書いてもらう（なければ reflection.js が用意した文）
  comment: (facts) => (brain.ready ? brain.reflect({ facts, name: state.charName }) : Promise.resolve(null))
});

// ===================== チュートリアル =====================
// ログインのあとに出る。ステップの切り替えもディゾルブ。「まえへ」でもどれる
const tutSteps = [...document.querySelectorAll('#tut-stage .tut-step')];
let tutIdx = 0;
for (let i = 0; i < tutSteps.length; i++) $('tut-dots').append(document.createElement('li'));
function showTutStep(i) {
  tutIdx = Math.max(0, Math.min(tutSteps.length - 1, i));
  tutSteps.forEach((el, k) => {
    el.classList.toggle('active', k === tutIdx);
    el.inert = k !== tutIdx;
  });
  [...$('tut-dots').children].forEach((d, k) => d.classList.toggle('on', k === tutIdx));
  $('tut-prev').disabled = tutIdx === 0;
  const last = tutIdx === tutSteps.length - 1;
  $('tut-next').textContent = last ? 'はじめる！' : 'つぎへ →';
  $('tut-skip').hidden = last;
  // Live2Dのメイちゃん：はじめの2枚はまんなか、説明のあいだは休み、さいごは右下で喜ぶ
  const pos = tutSteps[tutIdx].dataset.mei || 'none';
  $('mei-tut-host').dataset.pos = pos;
  if (pos === 'center' && tutIdx === 0) setTimeout(() => mei.play('hello'), 700);
  if (pos === 'flag') setTimeout(() => mei.play('happy'), 700);
}
function openTutorial(from) {
  showTutStep(0);
  document.title = 'チュートリアル｜ひとりじゃない発表';
  return dissolve(from, $('tutorial')).then(() => $('tut-next').focus());
}
function closeTutorial() {
  store.set(tutorialKey(), true);
  return backToSetup($('tutorial'));
}
$('tut-prev').onclick = () => showTutStep(tutIdx - 1);
$('tut-next').onclick = () => (tutIdx === tutSteps.length - 1 ? closeTutorial() : showTutStep(tutIdx + 1));
$('tut-skip').onclick = closeTutorial;
$('tutorial-open').onclick = () => openTutorial($('setup'));
addEventListener('keydown', (e) => {
  if ($('tutorial').hidden || e.target.closest('input, textarea, select')) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); $('tut-next').click(); }
  if (e.key === 'ArrowLeft' && tutIdx > 0) { e.preventDefault(); showTutStep(tutIdx - 1); }
});

// ===================== 卒業の画面 =====================
// ふりかえりの「もう大丈夫？」に「はい」と答えたときに出る
let grad = null;
function startGraduation({ charName, done }) {
  const lines = [
    'そっか。もう、大丈夫なんだね。',
    'ここまでいっしょに発表してきて、すごくうれしかった。',
    'これからは、すこしはなれたところから見守ってるね。',
    'また不安になったら、いつでも呼んでね。いってらっしゃい！'
  ];
  let settled = false;
  const once = () => { if (!settled) { settled = true; done?.(); } };
  grad = { lines, i: 0, charName, done: once, finished: false };
  $('grad-mei').src = isMei() ? 'img/mei-tutorial-flag.png' : state.character;
  $('mei-grad-host').classList.remove('farewell');
  $('grad-title').textContent = `${charName}からの卒業`;
  showGradStep(0);
  document.title = '卒業｜ひとりじゃない発表';
  dissolve($('reflection'), $('graduation')).then(() => $('grad-next').focus());
}
function showGradStep(i) {
  const g = grad;
  g.i = i;
  const end = i >= g.lines.length;
  const say = document.querySelector('#graduation .grad-say');
  say.classList.toggle('gone', end);
  if (!end) {
    $('grad-line').classList.remove('fade');
    void $('grad-line').offsetWidth;
    $('grad-line').textContent = g.lines[i];
    $('grad-line').classList.add('fade');
  }
  $('grad-mei').classList.toggle('farewell', end);
  $('mei-grad-host').classList.toggle('farewell', end);
  if (i === 0) setTimeout(() => mei.play('surprised'), 700);
  if (i === g.lines.length - 1) mei.play('happy');
  $('grad-after').hidden = !end;
  $('grad-prev').disabled = i === 0 || end;
  $('grad-next').textContent = end ? '準備画面へ' : 'つぎへ →';
  if (end && !g.finished) {
    g.finished = true;
    $('grad-note').textContent = `${g.charName}は見守りにもどりました。準備画面の「ちょっと不安になった」を押すか、発表中に「不安」と言うと帰ってきます。`;
    setTimeout(() => g.done?.(), reduceMotion() ? 0 : 3200); // 消えていくのを見とどけてから見守りへ
  }
}
$('grad-prev').onclick = () => { if (grad && grad.i > 0) showGradStep(grad.i - 1); };
$('grad-next').onclick = () => {
  if (!grad) return;
  if (grad.i < grad.lines.length) return showGradStep(grad.i + 1);
  if (!grad.finished) return;
  grad.done?.(); // まだ見守りになっていなければ、ここで確定（二回呼ばれても同じ状態）
  backToSetup($('graduation'));
};

// ===================== はじめに開いたとき =====================
// 同じタブで再読みこみしたとき（ログイン中・ログインせずに使っている）は準備画面から
(async () => {
  let guest = false;
  try { guest = localStorage.getItem('auth:guest') === '1'; } catch { }
  let resumed = null;
  try { if (hasSavedLogin()) { $('login-msg').textContent = 'ログインをつづけています…'; resumed = await resume(); } } catch { }
  $('login-msg').textContent = '';
  refreshLogin();
  if ((resumed || guest) && !$('login').hidden) {
    $('login').hidden = true;
    $('setup').hidden = false;
    syncMei();
    if (resumed?.offline) $('login-who').textContent += '（いまはオフライン・記録はあとで送ります）';
  }
})();

addEventListener('beforeunload', () => {
  if (!$('presenter').hidden) channel.postMessage({ type: 'end' });
});

// Freely moving circles with wall and circle collision handling.
let warmFrame = 0;
function stopWarmBackground() {
  cancelAnimationFrame(warmFrame);
  warmFrame = 0;
}
function startWarmBackground() {
  stopWarmBackground();
  const layer = document.querySelector('.warm-background');
  const orbs = [...layer.querySelectorAll('.warm-orb')];
  const w = layer.clientWidth, h = layer.clientHeight;
  const radius = Math.min(w, h) * .245;
  const diameter = radius * 2;
  const speed = Math.min(w, h) * .09;
  const balls = [];
  // Rejection sampling gives a new scattered starting arrangement each time.
  for (let i = 0; i < orbs.length; i++) {
    let point;
    for (let attempt = 0; attempt < 1000; attempt++) {
      const candidate = { x: radius + Math.random() * (w - diameter), y: radius + Math.random() * (h - diameter) };
      if (balls.every(b => Math.hypot(b.x - candidate.x, b.y - candidate.y) >= diameter + 2)) {
        point = candidate; break;
      }
    }
    if (!point) {
      // Retry the whole arrangement rather than reserving fixed territories.
      startWarmBackground(); return;
    }
    const angle = Math.random() * Math.PI * 2;
    const phase = Math.random() * Math.PI * 2;
    balls.push({ ...point, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      radius: radius * (.87 + .13 * Math.sin(phase)), phase,
      period: 22 + Math.random() * 24, turn: 1 + Math.random() * 3,
      blur: 28 + Math.random() * 24, blurFrom: 28, blurTarget: 35 + Math.random() * 105,
      blurElapsed: 0, blurDuration: 8 + Math.random() * 10 });
    balls[i].blurFrom = balls[i].blur;
    orbs[i].style.width = orbs[i].style.height = `${diameter}px`;
  }
  const paint = () => balls.forEach((b, i) => {
    orbs[i].style.width = orbs[i].style.height = `${b.radius * 2}px`;
    orbs[i].style.filter = `blur(${b.blur}px)`;
    orbs[i].style.transform = `translate(${b.x - b.radius}px, ${b.y - b.radius}px)`;
  });
  paint();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let previous = performance.now();
  let gentleProgress = 0;
  function step(dt) {
    const targetProgress = $('presenter').hidden ? 0 : (deck.length > 1 ? idx / (deck.length - 1) : 1);
    gentleProgress += (targetProgress - gentleProgress) * (1 - Math.exp(-dt / 10));
    if (Math.abs(targetProgress - gentleProgress) < .0001) gentleProgress = targetProgress;
    for (const b of balls) {
      b.blurElapsed += dt;
      const progress = Math.min(1, b.blurElapsed / b.blurDuration);
      const eased = progress * progress * (3 - 2 * progress);
      b.blur = b.blurFrom + (b.blurTarget - b.blurFrom) * eased;
      if (progress >= 1) {
        b.blurFrom = b.blur;
        b.blurTarget = 28 + Math.random() * 112;
        b.blurElapsed = 0;
        b.blurDuration = 8 + Math.random() * 10;
      }
      b.phase += dt * Math.PI * 2 / b.period;
      const minimumScale = .74 + 2.26 * gentleProgress;
      const wave = (Math.sin(b.phase) + 1) / 2;
      const targetRadius = radius * (minimumScale + (3 - minimumScale) * wave);
      b.radius += (targetRadius - b.radius) * (1 - Math.exp(-dt / 4));
      b.turn -= dt;
      if (b.turn <= 0) {
        const a = Math.atan2(b.vy, b.vx) + (Math.random() - .5) * 1.5;
        const v = speed * (.8 + Math.random() * .5);
        b.vx = Math.cos(a) * v; b.vy = Math.sin(a) * v;
        b.turn = 1.5 + Math.random() * 3;
      }
      b.x += b.vx * dt; b.y += b.vy * dt;
    }
    // Several passes handle simultaneous contacts without letting circles merge.
    for (let pass = 0; pass < 24; pass++) {
      for (const b of balls) {
        // Centers remain on screen, so even very large circles stay visible.
        if (b.x < 0) { b.x = 0; b.vx = Math.abs(b.vx); }
        if (b.x > w) { b.x = w; b.vx = -Math.abs(b.vx); }
        if (b.y < 0) { b.y = 0; b.vy = Math.abs(b.vy); }
        if (b.y > h) { b.y = h; b.vy = -Math.abs(b.vy); }
      }
      for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
        const a = balls[i], b = balls[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const distance = Math.hypot(dx, dy);
        // Partial overlap is allowed; prevent complete containment or stacking.
        const separation = Math.max(
          Math.abs(a.radius - b.radius) + Math.min(a.radius, b.radius) * .25,
          (a.radius + b.radius) * .4
        );
        if (distance >= separation) continue;
        const nx = distance ? dx / distance : 1, ny = distance ? dy / distance : 0;
        const push = (separation - distance) / 2;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const closing = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (closing < 0) {
          a.vx += closing * nx; a.vy += closing * ny;
          b.vx -= closing * nx; b.vy -= closing * ny;
        }
      }
    }
  }
  function frame(now) {
    let elapsed = Math.min((now - previous) / 1000, .05);
    previous = now;
    while (elapsed > 0) { const dt = Math.min(elapsed, 1 / 120); step(dt); elapsed -= dt; }
    paint();
    warmFrame = requestAnimationFrame(frame);
  }
  warmFrame = requestAnimationFrame(frame);
}
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => {
  startWarmBackground();
});
addEventListener('resize', () => {
  startWarmBackground();
});

// Start the shared background immediately on the preparation screen.
startWarmBackground();
