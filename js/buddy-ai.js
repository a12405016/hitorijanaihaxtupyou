// 不安のサインを見つけて、用意したことばの中からAIが今に合う一言を選ぶ
// AIは文章を作らず「番号」を選ぶだけなので、変な日本語は出ない
const WEBLLM = 'https://esm.run/@mlc-ai/web-llm@0.2.87';

export const MODELS = {
  standard: { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', label: 'ふつう（約1GB・選び方がじょうず）' },
  light: { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', label: 'かるい（約0.3GB・古いパソコン向け）' }
};

// ---------- 不安のサイン ----------
// しきい値は仮の値。リハーサルで「センサー」を見ながら調整してください
const SIGNS = [
  { key: 'silence', weight: 0.25, label: 'ことばにつまって長く黙っている', test: (m) => m.longestSilenceSec > 4 },
  { key: 'fast', weight: 0.2, label: '早口になっている', test: (m) => m.charsPerMin != null && m.charsPerMin > 420 },
  { key: 'filler', weight: 0.15, label: '「えーと」「あの」が多い', test: (m) => m.fillerCount != null && m.fillerCount >= 2 },
  { key: 'shaky', weight: 0.1, label: '声の大きさがゆれている', test: (m) => m.speakingRatio > 0.2 && m.volumeVariation > 0.6 },
  { key: 'down', weight: 0.15, label: 'ずっと下を向いている', test: (m) => m.faceVisibleRatio > 0.5 && m.lookDownRatio > 0.6 },
  { key: 'gaze', weight: 0.1, label: '目線がきょろきょろ泳いでいる', test: (m) => m.gazeShiftsPerMin > 40 },
  { key: 'blink', weight: 0.05, label: 'まばたきが多い', test: (m) => m.blinksPerMin > 35 }
];

export function detectSigns(metrics) {
  const found = SIGNS.filter((s) => s.test(metrics));
  const score = Math.min(1, +found.reduce((a, s) => a + s.weight, 0).toFixed(2));
  return { signs: found, score };
}

// ---------- 用意したことば（約100個・自由に足してOK・短いほど読みやすい） ----------
const LINES = {
  silence: [ // 16
    'ゆっくりで大丈夫だよ', '思い出すまで待ってるよ', '一回、深呼吸しよう', '間があっても平気だよ',
    'メモを見てもいいよ', 'あわてなくていいよ', '次のひとことだけ考えよう', '止まっても大丈夫',
    'スライドを見てみよう', '沈黙も発表のうちだよ', 'みんな待っててくれるよ', '水を飲んでもいいよ',
    'キーワードを思い出そう', '言いたいことは一つでOK', 'ここまで話せてるよ', '落ち着いて、大丈夫'
  ],
  fast: [ // 14
    '少しゆっくり話そう', 'あわてなくて大丈夫', '一文ずつ、ていねいに', '時間はまだあるよ',
    '句読点で一息つこう', 'ゆっくりの方が伝わるよ', 'いったん深呼吸しよう', '半分の速さでいいよ',
    '大事なところはゆっくり', '聞く人のペースでね', '一つ話したら一息', '急がなくていいよ',
    'ゆったりいこう', '言葉をかみしめて'
  ],
  filler: [ // 14
    '一息ついてから話そう', '間があっても大丈夫', '黙ってもいいんだよ', '言葉を選べてえらいよ',
    'ゆっくり区切って話そう', '落ち着いてるよ、平気', 'キーワードだけでOK', '「えーと」は息に変えよう',
    '短い文で話そう', '結論から言ってみよう', '考えながらで大丈夫', '一呼吸おいてみよう',
    'ちゃんと伝わってるよ', '言い直しても大丈夫'
  ],
  shaky: [ // 12
    '深呼吸、すーはー', '声、ちゃんと届いてるよ', '肩の力をぬこう', 'お腹から声を出そう',
    'ちゃんと聞こえてるよ', 'その調子、いい声だよ', '足の裏に力を入れよう', 'ゆっくり息をはこう',
    '緊張はがんばってる証拠', 'ドキドキしても大丈夫', '背すじをのばしてみよう', '声がよく通ってるよ'
  ],
  down: [ // 13
    '顔を上げてみよう', 'みんな聞いてくれてるよ', '前を見ても大丈夫', '一人の顔を見てみよう',
    '目線をちょっと上に', '聞いてる人がいるよ', 'いちばん後ろを見てみよう', '笑顔で前を見よう',
    'メモは一瞬見るだけで', 'あごを少し上げよう', '会場を見わたしてみて', 'みんなの方を向こう',
    '顔を上げるとかっこいい'
  ],
  gaze: [ // 11
    '聞いてる人を一人見て', 'うなずいてる人を探そう', '一人に話しかけるように', 'やさしい顔の人を見よう',
    '目線は一か所でOK', '友だちを見つけてみよう', '一文ごとに一人を見よう', '正面を見てみよう',
    '目線をゆっくり動かそう', 'うなずく人は味方だよ', '一人ずつ話しかけよう'
  ],
  blink: [ // 8
    'ひと呼吸おこう', 'リラックスしていこう', '肩をストンと落とそう', 'ゆっくりまばたきしよう',
    '力をぬいていこう', '目をやすめてもいいよ', 'ほっと一息つこう', 'だいじょうぶ、だいじょうぶ'
  ],
  default: [ // 14
    'いい調子だよ', 'ひとりじゃないよ', 'ちゃんと伝わってるよ', 'そばにいるよ',
    'その調子！', '応援してるよ', 'がんばってるね', 'あなたらしくていいよ',
    'すてきな発表だよ', '練習の成果が出てるよ', 'ここまで来たね', 'うまくいってるよ',
    '自信もっていこう', 'わたしがついてるよ'
  ]
};

// ---------- アンケートの結果を入れる場所 ----------
// 「発表の不安と声かけについてのアンケート」で、その言葉がどう受け取られたかを -1〜+1 で入れる。
// 例：安心する=+1、少し落ち着く=+0.5、特に変わらない=0、気が散る=-0.5、焦る・プレッシャー=-1 の平均。
// -0.3 より低い言葉は候補から外し、高い言葉ほど先に並べる。空のあいだは全部 0 として扱う。
export const SURVEY_RATINGS = {
  // 'ゆっくりで大丈夫だよ': 0.8,
};

// ---------- 効いた言葉の記録 ----------
// stats: { 言葉: { shown: 出した回数, helped: そのあとサインが落ちついた回数 } }（その人ごと・このブラウザに保存）
// 落ちついたのは言葉のおかげとは限らないので、回数が少ないうちは強く信じない（(helped+1)/(shown+2)）
export function helpRate(line, stats = {}) {
  const s = stats[line] || { shown: 0, helped: 0 };
  return (s.helped + 1) / (s.shown + 2);
}
const WORKED = (line, stats) => (stats[line]?.shown || 0) >= 2 && helpRate(line, stats) >= 0.6;

function rank(lines, stats) {
  return lines
    .filter((t) => (SURVEY_RATINGS[t] ?? 0) > -0.3)
    .map((t) => ({ t, v: helpRate(t, stats) + 0.3 * (SURVEY_RATINGS[t] ?? 0) + Math.random() * 0.25 }))
    .sort((a, b) => b.v - a.v)
    .map((x) => x.t);
}

// 今のサインに合う候補を集める（直前と同じ言葉は外す）。効いた言葉・アンケートで好まれた言葉が先
function candidates(signs, last, stats = {}) {
  const keys = signs.length ? signs.map((s) => s.key) : ['default'];
  const pool = [];
  for (const k of keys) for (const t of rank(LINES[k] || [], stats)) if (!pool.includes(t)) pool.push(t);
  for (const t of rank(LINES.default, stats)) if (!pool.includes(t)) pool.push(t);
  return pool.filter((t) => t !== last);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// AIなしで選ぶとき：いちばん強いサインの言葉から。効いた言葉ほど選ばれやすい
export function fallbackLine(signs, last = '', recent = [], stats = {}) {
  const key = signs[0]?.key || 'default';
  let pool = rank(LINES[key] || LINES.default, stats).filter((t) => t !== last && !recent.includes(t));
  if (!pool.length) pool = LINES[key] || LINES.default;
  return pool[Math.floor(Math.random() * Math.min(3, pool.length))];
}

// ---------- AIに渡す「いまのようす」 ----------
const strength = (score) => (score >= 0.45 ? '強い' : score >= 0.25 ? 'やや強い' : '弱い');
const part = (slide, total) => (total <= 1 ? '' : slide / total <= 0.25 ? 'はじめのほう' : slide / total >= 0.8 ? 'おわりのほう' : 'なかほど');
const mmss = (sec) => `${Math.floor(sec / 60)}分${String(Math.round(sec % 60)).padStart(2, '0')}秒`;
export const CHECK_SEC = 5; // app.js がサインを見る間隔（秒）

export function describeSituation({ signs, score = 0, streaks = {}, slide, total, elapsedSec = 0, lastLine = '', lastAgoSec = null, lastHelped = null }) {
  const lines = [];
  if (signs.length) {
    const each = signs.map((s) => {
      const sec = (streaks[s.key] || 1) * CHECK_SEC;
      return `${s.label}（${sec <= CHECK_SEC ? 'いま出たばかり' : `${sec}秒つづいている`}）`;
    });
    lines.push(`ようす：${each.join('、')}`);
  } else lines.push('ようす：少し緊張している');
  lines.push(`強さ：${strength(score)}`);
  lines.push(`スライド：${slide} / ${total}（${part(slide, total) || '1枚だけ'}）・発表をはじめて ${mmss(elapsedSec)}`);
  if (lastLine && lastAgoSec != null) {
    const after = lastHelped === true ? 'そのあと落ちついた' : lastHelped === false ? 'そのあとも同じサインがつづいた' : '';
    lines.push(`前の声かけ：「${lastLine}」（${Math.round(lastAgoSec)}秒前${after ? `・${after}` : ''}）`);
  } else lines.push('前の声かけ：まだない');
  return lines.join('\n');
}

// ---------- ブラウザ内AI（選ぶ係） ----------
export class BuddyBrain {
  constructor() {
    this.engine = null;
    this.modelId = null;
    this.busy = false;
    this.recent = []; // 最近出した言葉（くり返しを減らす）
  }

  static async gpuSupported() {
    if (!('gpu' in navigator)) return false;
    try { return !!(await navigator.gpu.requestAdapter()); } catch { return false; }
  }

  async isCached(modelId) {
    try {
      const webllm = await import(WEBLLM);
      return await webllm.hasModelInCache(modelId);
    } catch { return false; }
  }

  async load(modelId, onProgress) {
    const webllm = await import(WEBLLM);
    const worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
    this.engine = await webllm.CreateWebWorkerMLCEngine(worker, modelId, {
      initProgressCallback: (r) => onProgress?.(r.progress ?? 0, r.text ?? '')
    });
    this.modelId = modelId;
  }

  get ready() { return !!this.engine; }

  remember(line) {
    this.recent.push(line);
    if (this.recent.length > 10) this.recent.shift();
    return line;
  }

  // 発表中の一言。AIは「いまのようす」を見て、候補から選ぶか、0（今は声をかけない）を選ぶ。
  // 戻り値：言葉（文字列）か null（見守る）。AIがないときは、いつも言葉を返す
  async cheer({ signs, score = 0, streaks = {}, slide, total, elapsedSec = 0, last = '', lastAgoSec = null, lastHelped = null, stats = {}, quietCount = 0, name = 'メイちゃん' }) {
    let pool = candidates(signs, last, stats).filter((t) => !this.recent.includes(t));
    if (pool.length < 3) pool = candidates(signs, last, stats);
    // 候補が多すぎると小さいAIが迷うので、8個までに絞る（サインに合う言葉・効いた言葉が先頭）
    const shown = pool.slice(0, 8);
    const fallback = () => this.remember(fallbackLine(signs, last, this.recent, stats));
    this.lastDecision = null;

    if (!this.engine || this.busy) return fallback();
    this.busy = true;
    try {
      // 見守りが3回つづいてもサインが残っているなら、もう「声をかけない」は選ばせない
      const allowQuiet = quietCount < 3 && score < 0.6;
      const list = [
        ...(allowQuiet ? ['0. 今は声をかけない（もう少し見守る）'] : []),
        ...shown.map((t, i) => `${i + 1}. ${t}${WORKED(t, stats) ? '（前に効いた）' : ''}`)
      ].join('\n');
      const messages = [
        {
          role: 'system',
          content: `あなたは発表者の手元の画面で応援するキャラクター「${name}」です。発表者のようすを見て、候補から一言を選ぶか、今は声をかけないかを決めます。` +
            '声をかけすぎると気が散ります。サインが出たばかりで弱いとき、前の声かけからまだ間もないときは 0 を選びます。' +
            'サインが長くつづいているとき、強いときは声をかけます。前の声かけのあとも同じサインがつづいたなら、ちがう種類の言葉を選びます。' +
            '答えは番号の数字だけを書きます。'
        },
        {
          role: 'user',
          content: `${describeSituation({ signs, score, streaks, slide, total, elapsedSec, lastLine: last, lastAgoSec, lastHelped })}\n\n候補：\n${list}\n\nいちばん合う番号を数字だけで答えてください。`
        }
      ];
      const reply = await withTimeout(
        this.engine.chat.completions.create({ messages, temperature: 0.5, max_tokens: 4 }),
        5000
      );
      const n = parseInt((reply?.choices?.[0]?.message?.content || '').match(/\d+/)?.[0], 10);
      if (n === 0 && allowQuiet) { this.lastDecision = 'quiet'; return null; }
      if (n >= 1 && n <= shown.length) { this.lastDecision = 'ai'; return this.remember(shown[n - 1]); }
      return fallback();
    } catch (e) {
      console.warn('AIの選択に失敗したので、用意したことばから選びます', e);
      return fallback();
    } finally {
      this.busy = false;
    }
  }

  // ふりかえりの「ひとこと」。facts はそのまま渡せる短い事実の行（点数は入れない）。
  // AIの文がルールに合わないとき・AIがないときは null（呼ぶ側が用意した文を使う）
  async reflect({ facts, name = 'メイちゃん' }) {
    if (!this.engine) return null;
    for (let wait = 0; this.busy && wait < 40; wait++) await new Promise((r) => setTimeout(r, 250));
    if (this.busy) return null;
    this.busy = true;
    try {
      const messages = [
        {
          role: 'system',
          content: `あなたは発表を見守っていたキャラクター「${name}」です。発表が終わった人に、やさしい話しことばで2文だけ感想を伝えます。` +
            '1文目は「よかったところ」を、2文目は「次に試せること」を、命令ではなく提案で伝えます。この2つ以外の内容や、事実にないことは足しません。' +
            '点数・順位・数字の評価、「失敗」「ダメ」「下手」などの否定的な言葉、事実にないことは書きません。全体で80文字以内、です・ます調ではなく、友だちに話すように書きます。'
        },
        { role: 'user', content: `今回の発表の事実：\n${facts}\n\n感想（2文・80文字以内）：` }
      ];
      const reply = await withTimeout(
        this.engine.chat.completions.create({ messages, temperature: 0.6, max_tokens: 120 }),
        20000
      );
      const text = cleanComment(reply?.choices?.[0]?.message?.content || '');
      // 事実に出てこない数字（スライド番号など）を言っていたら使わない
      if (text && (text.match(/\d+/g) || []).some((d) => !facts.includes(d))) return null;
      return text;
    } catch (e) {
      console.warn('ふりかえりのひとことを作れませんでした', e);
      return null;
    } finally {
      this.busy = false;
    }
  }
}

// AIの文を確かめる：長さ・ことばづかい・数字の評価がないか。合わなければ null
const NG = /点数|何点|\d+点|順位|ランク|失敗|ダメ|だめ|下手|へた|最悪|悪かった|残念|ミス|劣|ひどい|できていない|できなかった|%|％/;
export function cleanComment(text) {
  let t = String(text || '').replace(/^[\s「『"']+|[\s」』"']+$/g, '').replace(/\s+/g, '');
  t = t.replace(/^感想[:：]/, '');
  const sentences = t.match(/[^。！？!?]+[。！？!?]?/g) || [];
  t = sentences.slice(0, 2).join('');
  if (t.length < 12 || t.length > 100) return null;
  if (!/[\u3040-\u30ff]/.test(t)) return null; // 日本語でない
  if (NG.test(t)) return null;
  return t;
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}