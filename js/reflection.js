// 発表のあとの「ふりかえり」画面
// 発表中の測定を記録し、終わったら色の場・ことば・しずくアルバムを見せる。点数は出さない。
// 記録は学籍番号ごとに分けて保存し、ログインしていればスプレッドシートにも送る
// （送るのは8方向の結果・えらんだ気持ち・その人の「いつも」と重みだけ。音声・映像・話した言葉は送らない）。
import {
  AXES, FEEL_WORDS, DEFAULT_BASELINE, DEFAULT_WEIGHTS,
  summarize, zScores, observe, updateBaseline, calibrateWeights,
  drawField, describe, describeGap, altText, axisColor, centroid
} from './emotion-color.js';
import { profile, saveSession, forgetSession, setStatus, markAsked } from './profile.js';
import { TEST_ALWAYS_ASK_GRADUATION } from './config.js';

const $ = (id) => document.getElementById(id);
const HISTORY_MAX = 60;

// ---------- 気持ちをえらぶボタン（8方向・2つまで） ----------
export function feelPicker(el, max = 2) {
  const chosen = [];
  el.replaceChildren();
  el.setAttribute('role', 'group');
  const buttons = AXES.map((a) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'feel-chip';
    b.dataset.key = a.key;
    b.setAttribute('aria-pressed', 'false');
    const dot = document.createElement('span');
    dot.className = 'feel-dot';
    dot.style.background = axisColor(a.key);
    dot.setAttribute('aria-hidden', 'true');
    const word = document.createElement('span');
    word.textContent = FEEL_WORDS[a.key];
    const sub = document.createElement('small');
    sub.textContent = a.ja;
    b.append(dot, word, sub);
    b.onclick = () => {
      const i = chosen.indexOf(a.key);
      if (i >= 0) chosen.splice(i, 1);
      else { chosen.push(a.key); if (chosen.length > max) chosen.shift(); }
      for (const x of buttons) x.setAttribute('aria-pressed', String(chosen.includes(x.dataset.key)));
    };
    el.append(b);
    return b;
  });
  return {
    get: () => Object.fromEntries(chosen.map((k) => [k, 1])),
    reset: () => { chosen.length = 0; for (const x of buttons) x.setAttribute('aria-pressed', 'false'); }
  };
}

// ---------- 発表中の記録 ----------
export class SessionRecorder {
  start() {
    this.windows = [];
    this.pendingBack = 0;
    this.lastT = Date.now();
  }
  // 5秒ごとの測定を、そのときのスライド番号といっしょに残す
  add(slideIndex, metrics) {
    const now = Date.now();
    const sec = Math.max(1, (now - this.lastT) / 1000);
    this.lastT = now;
    if (!metrics || !Object.keys(metrics).length) return;
    this.windows.push({ slide: slideIndex, sec, slideBack: this.pendingBack, metrics });
    this.pendingBack = 0;
  }
  // 前のスライドに戻った（話の流れが想定とちがった手がかり）
  slideBack() { this.pendingBack++; }
}

// ---------- 卒業の質問 ----------
// 点数ではなく「最近の発表で、こわさが前に出ず、あんしん・たのしさが続いているか」で決める。
// 5回以上発表していて、直近3回が条件にあい、前に聞いてから3回以上たっていたら聞く。
export function shouldAsk(history, askedAt) {
  const n = history.length;
  if (n < 5 || n - askedAt < 3) return false;
  const last = history.slice(-3);
  const calm = last.every((h) => (h.field?.fear || 0) < 0.45 && !((h.felt?.fear || 0) >= 1));
  const steady = last.filter((h) => ['trust', 'joy'].some((k) => (h.field?.[k] || 0) > 0.4 || (h.felt?.[k] || 0) >= 1)).length >= 2;
  return calm && steady;
}

// ---------- ふりかえり画面 ----------
let ctx = null;          // 今回のふりかえりの材料
let snapshot = null;     // 保存前の状態（「残さない」で戻すため）
let hooks = {};

export function initReflection(h) {
  hooks = h;
  $('reflect-done').onclick = () => hooks.onDone?.(); // 画面の切り替え（ディゾルブ）は app.js が行う
  $('reflect-forget').onclick = forget;
  $('ask-yes').onclick = graduate;
  $('ask-no').onclick = stay;
}

export function showReflection({ recorder, deckLength, charName, before }) {
  const away = profile.status() === 'graduated';
  ctx = {
    windows: recorder?.windows || [], deckLength, charName, before: before || {},
    sessionId: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    saved: false
  };
  snapshot = {
    baseline: profile.get('baseline', DEFAULT_BASELINE),
    weights: profile.get('weights', DEFAULT_WEIGHTS),
    history: profile.get('history', [])
  };
  for (const id of ['field-card', 'drops-card', 'ask-card', 'reflect-forget']) $(id).hidden = true;
  $('ask-answer').textContent = '';
  $('reflect-chara').classList.remove('farewell');
  $('reflect-bubble').textContent = away ? 'ひとりで発表できたね。' : `おつかれさま！ ${charName}もずっと見てたよ。`;
  $('drops-title').textContent = away ? 'あなたのしずく' : `${charName}のしずく`;
  $('reflection').hidden = false;
  window.scrollTo({ top: 0 });
  $('reflect-heading').focus({ preventScroll: true });
  render(); // 気持ちはえらばない。すぐに色を見せる
}

function render() {
  // 発表の前後に気持ちをえらぶのは負担になるのでやめた。色は測った様子だけで描く
  const felt = {};

  const { baseline, history } = snapshot;
  let { weights } = snapshot;
  const features = summarize(ctx.windows);
  const z = zScores(features, baseline);
  const { observed, cueKeys } = observe(z, felt, weights);
  const previous = history.at(-1)?.field || null;

  // 大きな色の場
  const big = $('emo-field');
  drawField(big, observed, { felt, labels: true, needle: true, size: big.clientWidth || 420 });
  big.setAttribute('aria-label', `発表のいろ：${altText(observed)}`);

  const words = describe(observed, previous);
  if (!ctx.windows.length) words.unshift('センサーがオフだったので、今回は色が見えなかったよ。');
  fillList($('emo-words'), words);
  fillList($('emo-gap'), Object.keys(felt).length ? describeGap(felt, observed, cueKeys) : []);

  // スライドごと
  const strip = $('emo-strip');
  strip.replaceChildren();
  for (let i = 0; i < ctx.deckLength; i++) {
    const ws = ctx.windows.filter((w) => w.slide === i);
    const li = document.createElement('li');
    const cv = document.createElement('canvas');
    cv.className = 'mini-field';
    cv.setAttribute('role', 'img');
    const label = document.createElement('span');
    label.textContent = i + 1;
    li.append(cv, label);
    strip.append(li);
    if (!ws.length) {
      li.classList.add('empty');
      cv.setAttribute('aria-label', `スライド${i + 1}：記録なし`);
      continue;
    }
    const s = observe(zScores(summarize(ws), baseline), {}, weights).observed;
    drawField(cv, s, { needle: true, size: 76 });
    const dir = centroid(s);
    cv.setAttribute('aria-label', `スライド${i + 1}：${dir.spread > 0.35 ? `「${dir.nearest.ja}」寄り` : 'おだやか'}`);
  }
  $('field-card').hidden = false;

  // 保存（何度押しても、保存前の状態から計算しなおし、同じ回として上書きする）
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 100) / 100]));
  const entry = { date: new Date().toISOString(), sessionId: ctx.sessionId, field: round(observed), felt };
  const nextHistory = [...history, entry].slice(-HISTORY_MAX);
  const nextBaseline = ctx.windows.length ? updateBaseline(baseline, features) : baseline;
  profile.set('history', nextHistory);
  profile.set('baseline', nextBaseline);
  profile.set('weights', weights);
  ctx.saved = true;
  saveSession({
    sessionId: ctx.sessionId, slides: ctx.deckLength, sensors: ctx.windows.length > 0,
    field: entry.field, felt, leaning: centroid(observed).nearest.key,
    baseline: nextBaseline, weights
  });

  renderDrops(nextHistory);
  $('reflect-forget').hidden = false;
  $('reflect-forget').disabled = false;
  $('reflect-forget').textContent = '今回の記録を残さない';

  // 卒業の質問
  // テスト中（config.js の TEST_ALWAYS_ASK_GRADUATION）は毎回聞く
  const ask = profile.status() === 'with' &&
    (TEST_ALWAYS_ASK_GRADUATION || shouldAsk(nextHistory, profile.get('askedAt', -99)));
  $('ask-card').hidden = !ask;
  if (ask) {
    $('ask-q').textContent = `もう、${ctx.charName}がいなくても大丈夫？`;
    $('ask-answer').textContent = '';
    $('ask-yes').disabled = $('ask-no').disabled = false;
  }
}

// しずくアルバム：発表の回数と、出会った色の方向の数で育つ（うまさでは育たない）
function renderDrops(history) {
  const seen = new Set();
  for (const h of history) {
    for (const a of AXES) {
      if ((h.field?.[a.key] || 0) > 0.35 || (h.felt?.[a.key] || 0) >= 0.6) seen.add(a.key);
    }
  }
  const who = profile.status() === 'graduated' ? 'あなたは' : `${ctx.charName}といっしょに、`;
  $('drops-text').textContent = `これまでのしずく：${history.length}こ。${who}8つの方向のうち${seen.size}つの色に出会ったよ。`;

  const palette = $('drops-palette');
  palette.replaceChildren();
  for (const a of AXES) {
    const li = document.createElement('li');
    li.className = seen.has(a.key) ? 'met' : '';
    const dot = document.createElement('span');
    dot.className = 'feel-dot';
    if (seen.has(a.key)) dot.style.background = axisColor(a.key);
    dot.setAttribute('aria-hidden', 'true');
    const t = document.createElement('span');
    t.textContent = seen.has(a.key) ? a.ja : `${a.ja}（まだ）`;
    li.append(dot, t);
    palette.append(li);
  }

  const album = $('drops');
  album.replaceChildren();
  for (const h of history.slice(-24)) {
    const li = document.createElement('li');
    const cv = document.createElement('canvas');
    cv.className = 'drop';
    const d = new Date(h.date);
    cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', `${d.getMonth() + 1}月${d.getDate()}日：${altText(h.field || {})}`);
    li.append(cv);
    album.append(li);
    drawField(cv, h.field || {}, { size: 56 });
  }
  $('drops-card').hidden = false;
}

function forget() {
  profile.set('baseline', snapshot.baseline);
  profile.set('weights', snapshot.weights);
  profile.set('history', snapshot.history);
  if (ctx.saved) forgetSession(ctx.sessionId, snapshot.baseline, snapshot.weights);
  ctx.saved = false;
  renderDrops(snapshot.history);
  $('ask-card').hidden = true;
  $('reflect-forget').textContent = '今回の記録は残しませんでした';
  $('reflect-forget').disabled = true;
}

// 「はい」→ 卒業の画面へ。メイちゃんはお別れして見守りにもどる。いつでも呼べば帰ってくる
function graduate() {
  $('ask-yes').disabled = $('ask-no').disabled = true;
  $('ask-answer').textContent = `${ctx.charName}は見守りにもどりました。準備画面の「ちょっと不安になった」を押すか、発表中に「不安」と言うと帰ってきます。`;
  hooks.onGraduate?.({ charName: ctx.charName, done: () => setStatus('graduated', 'もう大丈夫') });
}

// 「まだいてほしい」→ しばらくは聞かない
function stay() {
  $('ask-yes').disabled = $('ask-no').disabled = true;
  $('reflect-bubble').textContent = 'うん、まだいっしょにいるよ。';
  $('ask-answer').textContent = 'また何回か発表したら、そのときに聞くね。';
  markAsked(profile.get('history', []).length);
}

function fillList(ul, lines) {
  ul.replaceChildren(...lines.map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
  ul.hidden = !lines.length;
}
