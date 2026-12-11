import { MiliGaze } from './mili-gaze.js';
const MODEL = new URL('../assets/mei/mei.model3.json', import.meta.url).href;
let runtime;
function script(src) {
  return new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    const timer = setTimeout(() => { tag.remove(); reject(new Error('Live2Dの読み込みがタイムアウトしました')); }, 25000);
    tag.src = src;
    tag.onload = () => { clearTimeout(timer); resolve(); };
    tag.onerror = () => { clearTimeout(timer); reject(new Error('Live2Dの再生ライブラリを読み込めませんでした。ネット接続を確認してください')); };
    document.head.append(tag);
  });
}
async function loadRuntime() {
  if (!runtime) runtime = (async () => {
    if (!window.Live2DCubismCore) await script('https://cubism.live2d.com/sdk-web/core/05/live2dcubismcore.min.js');
    if (!window.PIXI) await script('https://cdn.jsdelivr.net/npm/pixi.js@6.5.10/dist/browser/pixi.min.js');
    if (!window.PIXI.live2d) await script('https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js');
  })().catch(e => { runtime = null; throw e; });
  return runtime;
}

// Blink timing and eye movements are independent of presentation sensors.
export class NaturalEyes {
  constructor(random = Math.random) {
    this.random = random; this.time = 0;
    this.nextBlink = 1.5 + random() * 3; this.blinkStart = -10;
    this.blinkDuration = .20; this.nextGlance = 4 + random() * 5;
    this.gaze = new MiliGaze(random);
  }
  update(dt, reduceMotion = false, focusFront = false, fixed = null) {
    this.time += dt;
    if (this.time >= this.nextBlink) {
      this.blinkStart = this.time; this.blinkDuration = .17 + this.random() * .09;
      this.nextBlink = this.time + 2.6 + this.random() * 4.8;
    }
    const phase = (this.time - this.blinkStart) / this.blinkDuration;
    const openness = phase >= 0 && phase < 1 ? 1 - Math.sin(phase * Math.PI) ** 2 : 1;
    const gaze = this.gaze.update(dt, reduceMotion || focusFront, fixed);
    return { openness, x: gaze.x, y: gaze.y };
  }
}

export class MeiCompanion {
  constructor(onStatus) {
    this.onStatus = onStatus; this.model = null; this.app = null;
    this.enabled = false; this.activeUntil = 0; this.playSerial = 0;
    this.motionState = 'idle'; this.neutral = new Map();
    this.presenting = false; this.speaking = false;
    this.hookedPhysics = new WeakSet();
    this.touchReadyAt = 0; this.drag = null;
    this.bindInteraction();
    this.eyes = new NaturalEyes();
    this.observer = new ResizeObserver(() => this.fit());
    document.addEventListener('visibilitychange', () => {
      if (!this.app) return;
      if (document.hidden || !this.enabled) this.app.stop(); else this.app.start();
    });
  }
  setPresenting(value) {
    this.presenting = Boolean(value);
    this.endDrag();
    this.speaking = false;
  }
  setSpeaking(value) { this.speaking = Boolean(value); }
  async mount(host, enabled) {
    this.enabled = enabled;
    if (this.host !== host) {
      this.observer.disconnect(); this.host = host; this.observer.observe(host);
    }
    if (!enabled) { this.cancelMotion(); this.app?.stop(); return; }
    if (this.app) host.append(this.app.view);
    try {
      if (!this.model) {
        if (!this.loading) this.loading = this.load().finally(() => { this.loading = null; });
        await this.loading;
      }
      if (!this.enabled) return;
      this.host.append(this.app.view); this.fit();
      if (!document.hidden) this.app.start();
      this.onStatus('メイちゃんの準備ができました。自動で瞬きし、ときどき視線を動かします。', false);
    } catch (e) {
      console.error(e);
      this.app?.destroy(true); this.app = null; this.model = null;
      this.onStatus(e.message || 'メイちゃんの読み込みに失敗しました', true);
    }
  }
  async load() {
    this.onStatus('メイちゃんを読み込んでいます…', false);
    await loadRuntime();
    const settingsResponse = await fetch(MODEL);
    if (!settingsResponse.ok) throw new Error(`モデル設定を取得できません（HTTP ${settingsResponse.status}）`);
    const settings = await settingsResponse.json();
    const mocResponse = await fetch(new URL(settings.FileReferences.Moc, MODEL));
    if (!mocResponse.ok) throw new Error(`モデル本体を取得できません（HTTP ${mocResponse.status}）`);
    const mocBytes = new Uint8Array(await mocResponse.arrayBuffer());
    if (mocBytes[4] > 5) throw new Error('このモデルはCubism 5.3形式です。Web用にCubism 5.0形式で書き出したモデルが必要です。');
    const PIXI = window.PIXI;
    this.app = new PIXI.Application({ width: 300, height: 350, backgroundAlpha: 0,
      antialias: true, autoDensity: true, resolution: Math.min(devicePixelRatio || 1, 2) });
    const gl = this.app.renderer.gl;
    if (gl && gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096) throw new Error('この端末では4096pxのテクスチャを表示できません。PCのChromeまたはEdgeで開いてください。');
    let model;
    try {
      model = await PIXI.live2d.Live2DModel.from(MODEL, { autoInteract: false, motionPreload: 'ALL' });
    } catch (e) {
      const detail = e?.message || String(e);
      throw new Error(`Live2Dモデルの生成に失敗しました（MOC形式 ${mocBytes[4]}）：${detail}`);
    }
    this.model = model;
    this.app.stage.addChild(model);
    model.anchor.set(.5, .5);
    const size = model.internalModel;
    this.naturalWidth = size.width; this.naturalHeight = size.height;
    const internal = model.internalModel;
    const updateInternal = internal.update.bind(internal);
    internal.update = (...args) => {
      if (this.enabled) this.advanceEyes();
      this.hookPhysics();
      return updateInternal(...args);
    };
    const coreModel = model.internalModel.coreModel;
    this.hookPhysics();
    // Last parameter owner before vertex evaluation: SDK idle/focus updates
    // cannot overwrite the selected eyes or head direction afterwards.
    const originalCoreUpdate = coreModel.update.bind(coreModel);
    coreModel.update = (...args) => {
      const e = this.currentEyes || { openness: 1, x: 0, y: 0 };
      coreModel.setParameterValueById('ParamEyeLOpen', e.openness);
      coreModel.setParameterValueById('ParamEyeROpen', e.openness);
      coreModel.setParameterValueById('ParamEyeBallX', e.x);
      coreModel.setParameterValueById('ParamEyeBallY', e.y);
      coreModel.setParameterValueById('ParamAngleX', e.x * 15);
      coreModel.setParameterValueById('ParamAngleY', e.y * 15);
      return originalCoreUpdate(...args);
    };
    for (const id of ['Param5', 'Param6', 'Param7', 'Param8', 'Param9', 'Param10', 'ParamAngleZ']) {
      this.neutral.set(id, coreModel.getParameterValueById(id));
    }
    model.internalModel.motionManager.on('motionFinish', () => {
      if (this.motionState === 'playing') this.beginReturn();
    });
    model.internalModel.on('beforeModelUpdate', () => {
      if (!this.enabled) return;
      this.hookPhysics();
      const dt = Math.min(this.app.ticker.deltaMS / 1000, .05);
      const eyes = this.currentEyes || { openness: 1, x: 0, y: 0 };
      const core = model.internalModel.coreModel;
      if (this.motionState === 'playing') {
        this.motionRemaining -= dt;
        if (this.motionRemaining <= 0) this.beginReturn();
      }
      if (this.motionState === 'returning') {
        this.returnElapsed += dt;
        const t = Math.min(1, this.returnElapsed / .45);
        const ease = t * t * (3 - 2 * t);
        for (const [id, neutral] of this.neutral) {
          const from = this.returnValues.get(id);
          core.setParameterValueById(id, from + (neutral - from) * ease);
        }
        core.saveParameters();
        if (t >= 1) {
          this.motionState = 'idle';
          if (this.touchReadyAt === Infinity) this.touchReadyAt = performance.now() + 2000;
        }
      } else if (this.motionState === 'idle' || this.motionState === 'loading') {
        for (const [id, neutral] of this.neutral) core.setParameterValueById(id, neutral);
        core.saveParameters();
      }
      core.setParameterValueById('ParamEyeLOpen', eyes.openness);
      core.setParameterValueById('ParamEyeROpen', eyes.openness);
      core.setParameterValueById('ParamEyeBallX', eyes.x);
      core.setParameterValueById('ParamEyeBallY', eyes.y);
    });
  }
  advanceEyes() {
    const dt = Math.min(this.app.ticker.deltaMS / 1000, .05);
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.currentEyes = this.eyes.update(dt, false, this.speaking,
      this.presenting && !this.speaking ? { x: -.60, y: .40 } :
      this.drag?.moved ? this.drag.gaze : reduceMotion ? { x: 0, y: 0 } : null);
  }
  characterRect() {
    if (!this.enabled || !this.model || !this.app?.view?.isConnected) return null;
    const canvas = this.app.view.getBoundingClientRect();
    const b = this.model.getBounds();
    const sx = canvas.width / this.app.screen.width;
    const sy = canvas.height / this.app.screen.height;
    return { left: canvas.left + b.x * sx, top: canvas.top + b.y * sy,
      width: b.width * sx, height: b.height * sy };
  }
  endDrag() {
    const tracked = this.drag?.moved && !this.presenting;
    this.drag = null;
    document.documentElement.classList.remove('mei-dragging');
    if (tracked) {
      // Resume the usual front-facing dwell, rather than an old glance.
      const gaze = this.eyes.gaze;
      gaze.state = 0; gaze.timer = 0;
      gaze.dwell = 1200 + Math.floor(gaze.random() * 1200);
      gaze.targetX = gaze.targetY = gaze.microX = gaze.microY = 0;
    }
  }
  bindInteraction() {
    const blocked = event => event.target.closest?.('button, input, label, select, textarea, a, .bubble');
    document.addEventListener('pointerdown', event => {
      if (event.button !== 0 || blocked(event) || this.drag) return;
      const r = this.characterRect();
      if (!r || r.width <= 0 || r.height <= 0) return;
      const x = event.clientX, y = event.clientY;
      const near = x >= r.left - 100 && x <= r.left + r.width + 100 &&
        y >= r.top - 100 && y <= r.top + r.height + 100;
      const hit = ((x - r.left - r.width / 2) / (r.width / 2)) ** 2 +
        ((y - r.top - r.height / 2) / (r.height / 2)) ** 2 <= 1;
      if (!hit && (this.presenting || !near)) return;
      event.preventDefault();
      document.documentElement.classList.add('mei-dragging');
      this.drag = { id: event.pointerId, x, y, hit, moved: false, gaze: { x: 0, y: 0 } };
    });
    document.addEventListener('pointermove', event => {
      const d = this.drag;
      if (!d || d.id !== event.pointerId) return;
      event.preventDefault();
      if (Math.hypot(event.clientX - d.x, event.clientY - d.y) > 8) d.moved = true;
      if (this.presenting || !d.moved) return;
      const r = this.characterRect();
      if (!r) return;
      const clamp = v => Math.max(-1, Math.min(1, v));
      d.gaze = { x: clamp((event.clientX - r.left - r.width / 2) / (r.width * .6)),
        y: clamp((r.top + r.height * .3 - event.clientY) / (r.height * .6)) };
    });
    const release = event => {
      const d = this.drag;
      if (!d || d.id !== event.pointerId) return;
      this.endDrag();
      if (event.type === 'pointerup' && d.hit && !d.moved) this.reactToTouch();
    };
    document.addEventListener('pointerup', release);
    document.addEventListener('pointercancel', release);
    window.addEventListener('blur', () => this.endDrag());
    document.addEventListener('selectstart', event => { if (this.drag) event.preventDefault(); });
    document.addEventListener('dragstart', event => { if (this.drag) event.preventDefault(); });
  }
  async reactToTouch() {
    if (!this.enabled || !this.model || this.motionState !== 'idle' || performance.now() < this.touchReadyAt) return false;
    // Reserve cooldown before asynchronous motion loading; never queue taps.
    this.touchReadyAt = Infinity;
    const names = ['hello', 'happy', 'surprised'];
    const started = await this.play(names[Math.floor(Math.random() * names.length)]);
    if (!started) this.touchReadyAt = performance.now() + 1000;
    return started;
  }
  hookPhysics() {
    const physics = this.model?.internalModel.physics;
    if (!physics || typeof physics.evaluate !== 'function' || this.hookedPhysics.has(physics)) return;
    const evaluate = physics.evaluate.bind(physics);
    const companion = this;
    physics.evaluate = function(core, ...args) {
      // This rig uses eyelid openness as the input for highlight physics.
      // Supply the latest blink before physics reads its inputs, rather than
      // only at the final draw stage. Never overwrite physics output channels.
      const e = companion.currentEyes || { openness: 1, x: 0, y: 0 };
      core.setParameterValueById('ParamEyeLOpen', e.openness);
      core.setParameterValueById('ParamEyeROpen', e.openness);
      core.setParameterValueById('ParamEyeBallX', e.x);
      core.setParameterValueById('ParamEyeBallY', e.y);
      core.setParameterValueById('ParamAngleX', e.x * 15);
      core.setParameterValueById('ParamAngleY', e.y * 15);
      return evaluate(core, ...args);
    };
    this.hookedPhysics.add(physics);
  }
  fit() {
    if (!this.app || !this.model || !this.host) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.app.renderer.resize(w * 3, h * 3);
    const scale = Math.min(w / this.naturalWidth, h / this.naturalHeight) * .92 * 3 * .7;
    this.model.scale.set(scale);
    this.model.position.set(w * 1.5, h * 1.65);
  }
  beginReturn() {
    if (!this.model || this.motionState === 'returning' || this.motionState === 'idle') return;
    this.motionState = 'returning';
    const core = this.model.internalModel.coreModel;
    this.returnValues = new Map([...this.neutral].map(([id]) => [id, core.getParameterValueById(id)]));
    this.returnElapsed = 0;
    this.model.internalModel.motionManager.stopAllMotions();
  }
  cancelMotion() {
    this.playSerial++;
    this.endDrag(); this.touchReadyAt = performance.now() + 2000;
    this.motionState = 'idle';
    if (!this.model) return;
    this.model.internalModel.motionManager.stopAllMotions();
    const core = this.model.internalModel.coreModel;
    for (const [id, neutral] of this.neutral) core.setParameterValueById(id, neutral);
    core.saveParameters();
  }
  async play(name) {
    if (!this.model || !this.enabled || this.motionState !== 'idle') return false;
    if (!['hello', 'happy', 'surprised'].includes(name)) return false;
    // Lock before the asynchronous load begins, including double clicks.
    this.motionState = 'loading';
    this.currentMotion = name;
    const serial = ++this.playSerial;
    try {
      this.model.internalModel.motionManager.stopAllMotions();
      const started = await this.model.motion(name, 0, 2);
      if (serial !== this.playSerial) { this.model.internalModel.motionManager.stopAllMotions(); return false; }
      if (!started) { this.motionState = 'idle'; return false; }
      this.motionState = 'playing';
      this.motionRemaining = 3.25;
      return true;
    } catch (e) {
      if (serial === this.playSerial) this.beginReturn();
      console.warn('Motion playback failed', e); return false;
    }
  }
}
