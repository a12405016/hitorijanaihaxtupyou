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
import { detectSigns } from './buddy-ai.js';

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

export function showReflection({ recorder, deckLength, charName, cheers = [], durationSec = 0 }) {
  const away = profile.status() === 'graduated';
  ctx = {
    windows: recorder?.windows || [], deckLength, charName, cheers, durationSec,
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
  showComment(observed, previous);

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

// ---------- キャラからの「ひとこと」 ----------
// 事実（どのスライドで落ちついていたか・多かったサイン・声かけのあと）を短くまとめ、
// AIがあればそれをもとに2文の感想を書いてもらう。AIがない・AIの文がルールに合わないときは、用意した文を出す
const TIPS = {
  silence: '次は、つまったらメモを見て、ひと呼吸おいてみない？',
  fast: '次は、大事なところだけ少しゆっくり話してみない？',
  filler: '次は「えーと」のかわりに、ひと呼吸おいてみない？',
  shaky: '次は、話しはじめる前に一回ゆっくり息をはいてみない？',
  down: '次は、一文ごとに一人の顔を見てみない？',
  gaze: '次は、うなずいてくれる人を一人見つけてみない？',
  blink: '次は、はじめる前に肩の力をぬいてみない？',
  none: '次も、この調子でいっしょにがんばろう。'
};
// AIに渡す「次に試せること」（AIはこの中身だけを、ことばを変えて伝える）
const TIP_FACTS = {
  silence: 'つまったらメモを見て、ひと呼吸おく',
  fast: '大事なところだけ少しゆっくり話す',
  filler: '「えーと」のかわりに、ひと呼吸おく',
  shaky: '話しはじめる前に、一回ゆっくり息をはく',
  down: '一文ごとに、聞いている人の顔を一人見る',
  gaze: 'うなずいてくれる人を一人見つける',
  blink: 'はじめる前に肩の力をぬく',
  none: '次もこの調子で発表する'
};
const mmss = (sec) => `${Math.floor(sec / 60)}分${String(Math.round(sec % 60)).padStart(2, '0')}秒`;
const listSlides = (a) => a.slice(0, 3).map((i) => i + 1).join('・');

function sessionFacts(observed, previous) {
  const facts = [`スライド${ctx.deckLength}枚・発表時間${mmss(ctx.durationSec)}`];
  const w = ctx.windows;
  if (!w.length) {
    facts.push('センサーはオフだったので、話し方や目線は見ていない');
    facts.push('よかったところ（これをほめる）：最後まで発表できた', `次に試せること（これを提案する）：${TIP_FACTS.none}`);
    return { facts, praise: '最後まで発表できたね。', tip: TIPS.none };
  }
  const per = Array.from({ length: ctx.deckLength }, () => ({ n: 0, hits: 0 }));
  const count = {}, label = {};
  for (const x of w) {
    const { signs } = detectSigns(x.metrics);
    const p = per[x.slide];
    if (p) { p.n++; p.hits += signs.length; }
    for (const sg of signs) { count[sg.key] = (count[sg.key] || 0) + 1; label[sg.key] = sg.label; }
  }
  const seen = per.map((p, i) => ({ ...p, i })).filter((p) => p.n);
  const calm = seen.filter((p) => p.hits === 0).map((p) => p.i);
  const tense = seen.filter((p) => p.hits > 0).sort((a, b) => b.hits / b.n - a.hits / a.n)[0];
  const top = Object.entries(count).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const half = Math.ceil(seen.length / 2);
  const rate = (arr) => arr.reduce((a, p) => a + p.hits, 0) / Math.max(1, arr.reduce((a, p) => a + p.n, 0));
  const early = rate(seen.slice(0, half)), late = rate(seen.slice(half));

  if (calm.length) facts.push(`落ちついていたスライド：${listSlides(calm)}`);
  if (tense) facts.push(`緊張のサインがいちばん多かったスライド：${tense.i + 1}`);
  if (top.length) facts.push(`多かったサイン：${top.slice(0, 2).map((k) => label[k]).join('、')}`);
  else facts.push('緊張のサインはほとんど出なかった');
  if (seen.length >= 2 && Math.abs(early - late) > 0.15) facts.push(late < early ? '後半のほうが落ちついていた' : '前半のほうが落ちついていた');
  const helped = ctx.cheers.filter((c) => c.helped).length;
  if (ctx.cheers.length) facts.push(`声かけ${ctx.cheers.length}回・そのうち${helped}回はそのあとサインが消えた`);
  if (previous && (previous.fear || 0) - (observed.fear || 0) > 0.1) facts.push('前回より、恐れの色がうすかった');

  // ほめること・提案することはルールで決める（AIが事実とちがうことを言わないように）
  const good = calm.length ? [`スライド${listSlides(calm)}のところは、落ちついて話せてたね。`, `スライド${listSlides(calm)}は落ちついて話せていた`]
    : late < early - 0.15 ? ['後半になるにつれて、落ちついてきてたね。', '後半になるにつれて落ちついてきた']
    : helped ? ['声をかけたあと、ちゃんと立て直せてたね。', '声かけのあと、立て直せた']
    : ['最後まで、自分のことばで発表できたね。', '最後まで自分のことばで発表できた'];
  const tipKey = TIPS[top[0]] ? top[0] : 'none';
  facts.push(`よかったところ（これをほめる）：${good[1]}`, `次に試せること（これを提案する）：${TIP_FACTS[tipKey]}`);
  return { facts, praise: good[0], tip: TIPS[tipKey] };
}

let commentSerial = 0;
async function showComment(observed, previous) {
  const box = $('mei-comment');
  const away = profile.status() === 'graduated';
  box.hidden = away; // 見守り中は、キャラからのひとことは出さない
  if (away) return;
  const serial = ++commentSerial;
  const { facts, praise, tip } = sessionFacts(observed, previous);
  $('mei-comment-who').textContent = `${ctx.charName}のひとこと`;
  $('mei-comment-text').textContent = `${praise}${tip}`;
  $('mei-comment-by').textContent = '';
  if (!hooks.comment) return;
  $('mei-comment-by').textContent = '（AIが考えています…）';
  let text = null;
  try { text = await hooks.comment(facts.join('\n')); } catch (e) { console.warn(e); }
  if (serial !== commentSerial) return; // 別のふりかえりに変わった
  if (text) $('mei-comment-text').textContent = text;
  $('mei-comment-by').textContent = text ? '（ブラウザの中のAIが書きました）' : '';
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
