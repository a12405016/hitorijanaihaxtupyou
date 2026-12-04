// 発表の「様子」を、8方向の感情の色の場に変える計算（ふりかえり用）
// 点数は外に出さない：出すのは「色の広がり」「方向」「ことば」だけ。
//
// 根拠（詳しくは README と設計ドキュメント）
//  - 8方向・隣どうしの混ざり : Plutchik (1980; 2001 American Scientist)
//  - 明るさ・鮮やかさ        : Valdez & Mehrabian (1994) P=.69B+.22S, A=-.31B+.60S, D=-.76B+.32S を逆算
//  - 色合い                  : Plutchik の輪 + Jonauskaite et al. (2020) 30か国の色と感情の結びつき
//  - 声の手がかり            : Juslin & Laukka (2003), Johnstone & Scherer (2000)
//  - 目線の手がかり          : 発表中の聴衆への視線回避と不安の研究（Rubin et al. 2020 ほか）
//  - 色覚の多様性            : Okabe & Ito (2008)「色だけで伝えない」

// ---------- 8つの方向（上=0°から時計回り。プルチックの輪と同じ並び） ----------
// L/C/h は OKLCH。隣どうしの明るさが交互に離れるよう調整済み（色覚シミュレーションで確認）。
export const AXES = [
  { key: 'joy', ja: '喜び', angle: 0, L: 0.87, C: 0.190, h: 95 },
  { key: 'trust', ja: '信頼', angle: 45, L: 0.74, C: 0.131, h: 130 },
  { key: 'fear', ja: '恐れ', angle: 90, L: 0.58, C: 0.120, h: 155 },
  { key: 'surprise', ja: '驚き', angle: 135, L: 0.73, C: 0.169, h: 220 },
  { key: 'sadness', ja: '悲しみ', angle: 180, L: 0.66, C: 0.054, h: 262 },
  { key: 'disgust', ja: '嫌悪', angle: 225, L: 0.49, C: 0.110, h: 315 },
  { key: 'anger', ja: '怒り', angle: 270, L: 0.54, C: 0.150, h: 22 },
  { key: 'anticipation', ja: '期待', angle: 315, L: 0.70, C: 0.166, h: 55 }
];
// 発表の前後に気持ちを選ぶときの、やさしい言いかえ
export const FEEL_WORDS = {
  joy: 'たのしい', trust: 'あんしん', fear: 'こわい・きんちょう', surprise: 'びっくり',
  sadness: 'しょんぼり', disgust: 'いやだな', anger: 'もやもや・いらいら', anticipation: 'わくわく'
};
// 隣どうしの混ざり（Plutchik の primary dyads）
const DYADS = ['あたたかさ', '身をゆだねる感じ', 'はっとする感じ', 'がっかり', '自分を責める気持ち', 'ひややかさ', '前のめり', '楽観'];

// ---------- Matie が測っている数値と、本人の「いつも」 ----------
// 初回だけ使う仮の基準。発表を重ねると、その人の「いつも」に置きかわっていく。
export const DEFAULT_BASELINE = {
  lookDownRatio: { m: 0.35, s: 0.2 },
  gazeShiftsPerMin: { m: 20, s: 12 },
  blinksPerMin: { m: 20, s: 8 },
  fillerPerMin: { m: 6, s: 5 },
  charsPerMin: { m: 330, s: 60 },
  longestSilenceSec: { m: 1.5, s: 1.2 },
  volumeVariation: { m: 0.45, s: 0.15 },
  speakingRatio: { m: 0.55, s: 0.2 },
  volumeDb: { m: -30, s: 6 },
  slideBackPerMin: { m: 0.1, s: 0.3 }
};

// 重みは文献の向き（+/-）に沿った初期値。発表後の気持ちの申告で、少しずつその人に合わせる。
// 嫌悪・期待は声や目線から読む根拠が弱いので、申告だけで決める。
export const DEFAULT_WEIGHTS = {
  joy: { volumeDb: 0.4, speakingRatio: 0.3, charsPerMin: 0.2, lookDownRatio: -0.3, volumeVariation: -0.2 },
  trust: { lookDownRatio: -0.5, gazeShiftsPerMin: -0.3, fillerPerMin: -0.3, volumeVariation: -0.2 },
  fear: { lookDownRatio: 0.35, gazeShiftsPerMin: 0.35, fillerPerMin: 0.35, volumeVariation: 0.35, blinksPerMin: 0.25, charsPerMin: 0.15 },
  surprise: { longestSilenceSec: 0.5, slideBackPerMin: 0.4 },
  sadness: { charsPerMin: -0.3, volumeDb: -0.4, speakingRatio: -0.3 },
  disgust: {},
  anger: { volumeDb: 0.2, charsPerMin: 0.1 },
  anticipation: {}
};
const BIAS = -1.2; // 何も出ていないときは、うすく（約0.23）

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * 5秒ごとの測定（windows）を、ひとまとまりの特徴にする。
 * windows: [{ sec, slideBack, metrics: { lookDownRatio, ... } }]
 */
export function summarize(windows) {
  const pick = (fn) => mean(windows.map(fn).filter((v) => v !== null && v !== undefined && Number.isFinite(v)));
  const face = (w) => (w.metrics.faceVisibleRatio > 0.5 ? w : null);
  const voiced = (w) => (w.metrics.speakingRatio > 0.2 ? w : null);
  const totalMin = windows.reduce((a, w) => a + w.sec, 0) / 60;
  return {
    lookDownRatio: pick((w) => face(w)?.metrics.lookDownRatio),
    gazeShiftsPerMin: pick((w) => face(w)?.metrics.gazeShiftsPerMin),
    blinksPerMin: pick((w) => face(w)?.metrics.blinksPerMin),
    fillerPerMin: pick((w) => (w.metrics.fillerCount == null ? null : (w.metrics.fillerCount * 60) / w.sec)),
    charsPerMin: pick((w) => w.metrics.charsPerMin),
    longestSilenceSec: pick((w) => w.metrics.longestSilenceSec),
    volumeVariation: pick((w) => voiced(w)?.metrics.volumeVariation),
    speakingRatio: pick((w) => w.metrics.speakingRatio),
    volumeDb: pick((w) => voiced(w)?.metrics.volumeDb),
    slideBackPerMin: totalMin > 0 ? windows.reduce((a, w) => a + (w.slideBack || 0), 0) / totalMin : null
  };
}

/** その人の「いつも」と比べた z 値。測れていない特徴は入れない。 */
export function zScores(features, baseline = DEFAULT_BASELINE) {
  const z = {};
  for (const [k, b] of Object.entries(baseline)) {
    const v = features[k];
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    z[k] = Math.max(-3, Math.min(3, (v - b.m) / (b.s || 1)));
  }
  return z;
}

/** 発表のたびに「いつも」を少しずつ更新する（指数移動平均） */
export function updateBaseline(baseline, features, alpha = 0.2) {
  const next = structuredClone(baseline);
  for (const k of Object.keys(next)) {
    const v = features[k];
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    const d = v - next[k].m;
    next[k].m += alpha * d;
    next[k].s = Math.max(next[k].s * 0.5, Math.sqrt((1 - alpha) * (next[k].s ** 2 + alpha * d * d)));
  }
  return next;
}

/**
 * 外から見えていた様子（0..1）。測れた手がかりが一つもない方向は、本人の申告（felt）を使う。
 * @returns {{ observed: Record<string,number>, cueKeys: string[] }}
 */
export function observe(z, felt = {}, weights = DEFAULT_WEIGHTS) {
  const observed = {};
  const cueKeys = [];
  for (const ax of AXES) {
    const used = Object.entries(weights[ax.key] || {}).filter(([f]) => f in z);
    if (!used.length) { observed[ax.key] = felt[ax.key] || 0; continue; }
    cueKeys.push(ax.key);
    observed[ax.key] = sigmoid(BIAS + used.reduce((a, [f, w]) => a + w * z[f], 0));
  }
  return { observed, cueKeys };
}

/** 申告とのずれを小さくする向きに、重みを少しだけ動かす（その人の声や目線のクセに合わせる） */
export function calibrateWeights(weights, z, felt, lr = 0.05) {
  const next = structuredClone(weights);
  for (const ax of AXES) {
    if (felt[ax.key] === undefined) continue;
    const w = next[ax.key];
    const used = Object.keys(w).filter((f) => f in z);
    if (!used.length) continue;
    const o = sigmoid(BIAS + used.reduce((a, f) => a + w[f] * z[f], 0));
    const err = felt[ax.key] - o;
    for (const f of used) w[f] = Math.max(-1, Math.min(1, w[f] + lr * err * z[f]));
  }
  return next;
}

// ---------- 色の場を描く ----------
// 方向：軸から離れるほどうすい（κ=3.6 → 隣45°で約0.35、90°で約0.03、正反対はほぼ0）
// 距離：根もと（中心）が濃く、現れ方に比例した長さで外へうすれていく
// 混色：OKLab で平均（知覚的にむらのないグラデーション）
const KAPPA = 3.6;
const DEG = Math.PI / 180;
const LAB = AXES.map((a) => [a.L, a.C * Math.cos(a.h * DEG), a.C * Math.sin(a.h * DEG)]);

function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ].map((x) => {
    x = Math.max(0, Math.min(1, x));
    return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
  });
}
export const axisColor = (key) => {
  const i = AXES.findIndex((a) => a.key === key);
  const [r, g, b] = oklabToRgb(LAB[i]);
  return `rgb(${r} ${g} ${b})`;
};

const reach = (e) => 0.12 + 0.88 * e;

/** 1点の色（r: 0..1 中心→外、phi: 上=0°時計回り） */
export function fieldColor(ev, r, phi) {
  let w = 0, L = 0, A = 0, B = 0, keep = 1;
  for (let i = 0; i < AXES.length; i++) {
    const e = ev[AXES[i].key] || 0;
    if (e <= 0) continue;
    const R = reach(e);
    if (r >= R) continue;
    const m = Math.exp(KAPPA * (Math.cos((phi - AXES[i].angle) * DEG) - 1)) * Math.pow(1 - r / R, 1.4) * Math.min(1, 0.35 + e);
    L += m * LAB[i][0]; A += m * LAB[i][1]; B += m * LAB[i][2];
    w += m;
    keep *= 1 - Math.min(0.95, m);
  }
  if (!w) return [0, 0, 0, 0];
  return [...oklabToRgb([L / w, A / w, B / w]), Math.round(255 * (1 - keep))];
}

/**
 * Canvas に描く。opts: { felt, labels, needle, size(CSS px) }
 * - 塗り：外から見えていた様子
 * - 点線：自分で感じた気持ち（felt）
 * - 針　：全体の重心の向き（色が見分けにくくても向きで読める）
 */
export function drawField(canvas, ev, opts = {}) {
  const size = opts.size || canvas.clientWidth || 360;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const c = size / 2;
  const R = opts.labels ? size * 0.34 : size * 0.46;
  // 見た目のための引きのばし：「いつも」くらい（約0.2）はほぼ消え、はっきり出た方向ほど長く濃く
  const shown = Object.fromEntries(AXES.map((a) => [a.key, Math.max(0, Math.min(1, ((ev[a.key] || 0) - 0.15) / 0.6))]));
  const ink = 'rgba(26, 26, 26, ';

  // 色の場（画素ごとに計算して、別のキャンバスから貼る）
  const N = Math.max(8, Math.round(2 * R * dpr));
  const off = document.createElement('canvas');
  off.width = off.height = N;
  const octx = off.getContext('2d');
  const img = octx.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = x - N / 2, dy = y - N / 2;
      const r = Math.hypot(dx, dy) / (N / 2);
      if (r > 1) continue;
      const phi = (Math.atan2(dx, -dy) / DEG + 360) % 360;
      const px = fieldColor(shown, r, phi);
      const o = 4 * (y * N + x);
      img.data[o] = px[0]; img.data[o + 1] = px[1]; img.data[o + 2] = px[2]; img.data[o + 3] = px[3];
    }
  }
  octx.putImageData(img, 0, 0);

  // 八角形の目もり
  const point = (angle, rr) => [c + rr * Math.sin(angle * DEG), c - rr * Math.cos(angle * DEG)];
  ctx.lineWidth = 1;
  ctx.strokeStyle = `${ink}.16)`;
  for (const k of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    AXES.forEach((a, i) => { const [x, y] = point(a.angle, R * k); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath(); ctx.stroke();
  }
  for (const a of AXES) { const [x, y] = point(a.angle, R); ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(x, y); ctx.stroke(); }

  ctx.drawImage(off, c - R, c - R, 2 * R, 2 * R);

  // 自分で感じた気持ち（点線）
  if (opts.felt && Object.values(opts.felt).some((v) => v > 0)) {
    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = `${ink}.85)`;
    ctx.beginPath();
    AXES.forEach((a, i) => { const [x, y] = point(a.angle, R * reach(opts.felt[a.key] || 0)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath(); ctx.stroke();
    ctx.restore();
  }

  // 重心の向き
  if (opts.needle) {
    const d = centroid(shown);
    if (d.spread > 0.05) {
      const [x, y] = point(d.angle, R * 0.62);
      ctx.save();
      ctx.lineWidth = Math.max(1.5, size / 110);
      ctx.lineCap = 'round';
      ctx.strokeStyle = `${ink}.8)`;
      ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(x, y); ctx.stroke();
      ctx.fillStyle = `${ink}.8)`;
      ctx.beginPath(); ctx.arc(c, c, Math.max(2, size / 70), 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  // ことばのラベル
  if (opts.labels) {
    ctx.fillStyle = '#1a1a1a';
    ctx.font = `700 ${Math.round(size / 26)}px 'Zen Maru Gothic', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const a of AXES) {
      const [x, y] = point(a.angle, R + size * 0.085);
      ctx.fillText(a.ja, x, y);
    }
  }
}

// ---------- ことば ----------
/**
 * いちばんよっていた向き。いちばん強い方向を基準に、強いほうの隣へ少しかたむける。
 * （全方向の平均だと、反対どうしが打ち消しあって色のない向きを指してしまうため）
 * spread はその方向の強さ（画面には数値で出さない）
 */
export function centroid(ev) {
  let i = 0;
  AXES.forEach((a, k) => { if ((ev[a.key] || 0) > (ev[AXES[i].key] || 0)) i = k; });
  const top = ev[AXES[i].key] || 0;
  const n = AXES.length;
  const left = ev[AXES[(i + n - 1) % n].key] || 0, right = ev[AXES[(i + 1) % n].key] || 0;
  const tilt = top > 0 ? 22.5 * (Math.max(left, right) / top) * (right >= left ? 1 : -1) : 0;
  return { angle: (AXES[i].angle + tilt + 360) % 360, nearest: AXES[i], spread: top };
}

const reachWord = (e) => (e > 0.7 ? '大きく広がっていた' : e > 0.5 ? 'しっかり出ていた' : e > 0.35 ? 'うっすら見えていた' : null);

export function describe(ev, previous = null) {
  const lines = [];
  const sorted = AXES.map((a) => ({ a, e: ev[a.key] || 0 })).sort((p, q) => q.e - p.e);
  for (const { a, e } of sorted.slice(0, 3)) {
    const w = reachWord(e);
    if (w) lines.push(`「${a.ja}」の方向に、${w}よ。`);
  }
  AXES.forEach((a, i) => {
    const b = AXES[(i + 1) % AXES.length];
    if ((ev[a.key] || 0) > 0.45 && (ev[b.key] || 0) > 0.45) {
      lines.push(`「${a.ja}」と「${b.ja}」のあいだがまざって、${DYADS[i]}の色になっていたよ。`);
    }
  });
  if (previous) {
    const now = centroid(ev), before = centroid(previous);
    if (now.spread > 0.35 && before.spread > 0.35 && now.nearest.key !== before.nearest.key) {
      lines.push(`前回より「${now.nearest.ja}」の方へよっていたよ。`);
    }
  }
  if (!lines.length) lines.push('今回はどの方向にも、まだ色がうすいみたい。おだやかな発表だったのかも。');
  return lines;
}

/** 感じた気持ちと、見えていた様子のずれ（手がかりのある方向だけ） */
export function describeGap(felt, observed, cueKeys) {
  const out = [];
  for (const a of AXES) {
    if (!cueKeys.includes(a.key) || felt[a.key] === undefined) continue;
    const s = felt[a.key], o = observed[a.key] || 0;
    if (s - o > 0.4) out.push(`自分では「${a.ja}」を強く感じていたけど、外からはそこまで見えていなかったよ。`);
    else if (o - s > 0.4) out.push(`「${a.ja}」は、自分で思っていたより外に出ていたみたい。`);
  }
  return out;
}

/** スクリーンリーダー向けの短い説明 */
export function altText(ev) {
  const top = AXES.map((a) => ({ a, e: ev[a.key] || 0 })).filter((x) => x.e > 0.35).sort((p, q) => q.e - p.e);
  if (!top.length) return 'どの方向も色がうすい';
  return `${top.slice(0, 3).map((x) => x.a.ja).join('、')}の方向に色が広がっている`;
}
