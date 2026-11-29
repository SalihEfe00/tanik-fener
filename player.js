(() => {
  'use strict';

  const DEFAULT_CHOICE_SECONDS = 8;
  const ERROR_HOLD_MS = 3000;
  const MEDIA_TIMEOUT_MS = 12000;
  const MUSIC_FADE_MS = 1500;
  const MUSIC_MAX_VOLUME = 0.7;
  const VISUAL_FADE_MS = 340;
  const HUD_IDLE_MS = 3500;
  const SPEED_TOAST_MS = 800;
  const TOUCH_HOLD_MS = 500;
  const STORAGE_KEY = 'tanik_bulunan_finaller_v1';
  const SPEED_KEY = 'tanik_hiz_v1';
  const ELAPSED_KEY = 'tanik_sayac_v1';
  const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2];
  const SILENT_WAV_URI =
    'data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';

  const dom = {
    hudHeader: document.getElementById('hud-header') || document.querySelector('.hud-header'),
    elapsedBtn: document.getElementById('elapsed-btn'),
    speedGroup: document.getElementById('speed-group'),
    speedDownBtn: document.getElementById('speed-down-btn'),
    speedBtn: document.getElementById('speed-btn'),
    speedUpBtn: document.getElementById('speed-up-btn'),
    muteBtn: document.getElementById('mute-btn'),
    speedToast: document.getElementById('speed-toast'),
    stage: document.getElementById('stage'),
    visualStage: document.getElementById('visual-stage'),
    videoA: document.getElementById('video-a'),
    videoB: document.getElementById('video-b'),
    kareA: document.getElementById('kare-a'),
    kareB: document.getElementById('kare-b'),
    sceneAudio: document.getElementById('scene-audio'),
    musicA: document.getElementById('music-a'),
    musicB: document.getElementById('music-b'),
    startScreen: document.getElementById('start-screen'),
    storyTitle: document.getElementById('story-title'),
    storyWarning: document.getElementById('story-warning'),
    loadStatus: document.getElementById('load-status'),
    startBtn: document.getElementById('start-btn'),
    retryStoryBtn: document.getElementById('retry-story-btn'),
    choiceScreen: document.getElementById('choice-screen'),
    choiceOptions: document.getElementById('choice-options'),
    choiceTimerTrack: document.getElementById('choice-timer-track'),
    choiceTimerFill: document.getElementById('choice-timer-fill'),
    finalScreen: document.getElementById('final-screen'),
    finalTitle: document.getElementById('final-title'),
    finalSummary: document.getElementById('final-summary'),
    finalCounter: document.getElementById('final-counter'),
    finalDuration: document.getElementById('final-duration'),
    restartBtn: document.getElementById('restart-btn'),
    errorScreen: document.getElementById('error-screen'),
    errorTitle: document.getElementById('error-title'),
    errorDetail: document.getElementById('error-detail'),
    errorRestartBtn: document.getElementById('error-restart-btn'),
    unlockScreen: document.getElementById('unlock-screen'),
    unlockBtn: document.getElementById('unlock-btn'),
    srAnnouncer: document.getElementById('sr-announcer'),
    speedPicker: document.getElementById('speed-picker')
  };

  const state = {
    story: null,
    nodesById: new Map(),
    knownScoreKeys: new Set(),
    puanlar: {},
    secim_gecmisi: {},
    discoveredFinals: new Set(),
    playbackToken: 0,
    audioQueueToken: 0,
    currentVisualEl: null,
    cleanupTimerId: null,
    activeChoice: null,
    isMuted: false,
    speed: 1,
    filmStarted: false,
    isScenePlaying: false,
    storyElapsedMs: 0,
    realElapsedMs: 0,
    lastClockTickAt: null,
    elapsedIntervalId: null,
    lastRenderedElapsedSec: -1,
    elapsedConcealed: false,
    usedNonDefaultSpeed: false,
    tempSpeedPrev: null,
    tempSpeedSource: null,
    touchHoldPointerId: null,
    touchHoldTimerId: null,
    speedToastTimerId: null,
    speedToastHideTimerId: null,
    hudIdleTimerId: null,
    mediaUnlocked: false,
    pendingUnlockResolve: null,
    pendingUnlockPromise: null
  };

  /* -------------------------------------------------------------------------- */
  /* Utilities                                                                  */
  /* -------------------------------------------------------------------------- */

  function normalizeUrl(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return '';
    try {
      return new URL(rawPath, document.baseURI).href;
    } catch {
      return rawPath;
    }
  }

  function announce(text) {
    if (!dom.srAnnouncer) return;
    dom.srAnnouncer.textContent = '';
    requestAnimationFrame(() => {
      dom.srAnnouncer.textContent = text;
    });
  }

  function formatTurkishFinalsLine(foundCount, totalCount) {
    const abs = Math.abs(Math.trunc(foundCount));
    const lastDigit = abs % 10;
    const lastTwo = abs % 100;
    let suffix = "'ini";

    if (lastDigit === 1 || lastDigit === 5 || lastDigit === 8) {
      suffix = "'ini";
    } else if (lastDigit === 2 || lastDigit === 7) {
      suffix = "'sini";
    } else if (lastDigit === 3 || lastDigit === 4) {
      suffix = "'ünü";
    } else if (lastDigit === 6) {
      suffix = "'sını";
    } else if (lastDigit === 9) {
      suffix = "'unu";
    } else {
      // Multiples of 10 (0, 10, 20, ...)
      if (lastTwo === 0) suffix = "'ını";
      else if (lastTwo === 10 || lastTwo === 30) suffix = "'unu";
      else if (lastTwo === 20 || lastTwo === 50) suffix = "'sini";
      else if (lastTwo === 40 || lastTwo === 60 || lastTwo === 90) suffix = "'ını";
      else if (lastTwo === 70 || lastTwo === 80) suffix = "'ini";
    }

    return `${totalCount} finalden ${foundCount}${suffix} buldun`;
  }

  function formatDuration(ms) {
    const totalSec = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function waitWithToken(ms, token) {
    return new Promise((resolve) => {
      const id = window.setTimeout(() => {
        resolve(token === state.playbackToken);
      }, ms);
      // Periodically irrelevant if cancelled; token check handles invalidation.
      void id;
    });
  }

  const activeMediaWaiters = new Set();

  function cancelInvalidMediaWaiters() {
    for (const waiter of Array.from(activeMediaWaiters)) {
      if (waiter.token !== state.playbackToken) {
        waiter.abort();
      }
    }
  }

  function rescheduleMediaWaiters(oldSpeed, newSpeed) {
    const now = performance.now();
    for (const waiter of Array.from(activeMediaWaiters)) {
      waiter.onSpeedChange(now, oldSpeed, newSpeed);
    }
  }

  function waitMediaTime(mediaMs, token) {
    if (token !== state.playbackToken) {
      return Promise.resolve(false);
    }
    if (!Number.isFinite(mediaMs) || mediaMs <= 0) {
      return Promise.resolve(true);
    }

    return new Promise((resolve) => {
      let settled = false;
      let timerId = null;
      let remainingMediaMs = mediaMs;
      let lastTickAt = performance.now();

      const cleanup = () => {
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
        activeMediaWaiters.delete(waiter);
      };

      const finish = (ok) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(ok);
      };

      const advance = (now, rate) => {
        const elapsedReal = Math.max(0, now - lastTickAt);
        lastTickAt = now;
        remainingMediaMs = Math.max(0, remainingMediaMs - elapsedReal * rate);
      };

      const scheduleNext = (rate) => {
        if (settled) return;
        if (token !== state.playbackToken) {
          finish(false);
          return;
        }
        if (remainingMediaMs <= 0.5) {
          finish(true);
          return;
        }
        if (timerId !== null) {
          window.clearTimeout(timerId);
        }
        const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
        const waitRealMs = Math.max(1, Math.ceil(remainingMediaMs / safeRate));
        timerId = window.setTimeout(() => {
          timerId = null;
          if (settled) return;
          if (token !== state.playbackToken) {
            finish(false);
            return;
          }
          advance(performance.now(), state.speed);
          if (remainingMediaMs <= 0.5) {
            finish(true);
          } else {
            scheduleNext(state.speed);
          }
        }, waitRealMs);
      };

      const waiter = {
        token,
        onSpeedChange(now, oldSpeed, newSpeed) {
          if (settled) return;
          if (token !== state.playbackToken) {
            finish(false);
            return;
          }
          advance(now, oldSpeed);
          if (remainingMediaMs <= 0.5) {
            finish(true);
          } else {
            scheduleNext(newSpeed);
          }
        },
        abort() {
          finish(false);
        }
      };

      activeMediaWaiters.add(waiter);
      scheduleNext(state.speed);
    });
  }

  /* -------------------------------------------------------------------------- */
  /* Izleme hizi (yalniz video ve konusma sesi; arka plan muzigi hizlanmaz)     */
  /* -------------------------------------------------------------------------- */

  function findNearestSpeed(v) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return 1;
    let best = SPEED_OPTIONS[0];
    let bestDist = Math.abs(best - v);
    for (let i = 1; i < SPEED_OPTIONS.length; i += 1) {
      const dist = Math.abs(SPEED_OPTIONS[i] - v);
      if (dist < bestDist) {
        bestDist = dist;
        best = SPEED_OPTIONS[i];
      }
    }
    return best;
  }

  function findSpeedIndex(v) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < SPEED_OPTIONS.length; i += 1) {
      const dist = Math.abs(SPEED_OPTIONS[i] - v);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function loadSavedSpeed() {
    try {
      const raw = window.localStorage.getItem(SPEED_KEY);
      if (raw === null || raw === '') return 1;
      const v = Number(raw);
      if (SPEED_OPTIONS.includes(v)) return v;
    } catch {
      // localStorage erisilemez; sessizce 1x
    }
    return 1;
  }

  function saveSpeed(v) {
    try {
      window.localStorage.setItem(SPEED_KEY, String(v));
    } catch {
      // Kayit basarisiz olabilir; onemli degil
    }
  }

  function applyRate(el) {
    if (!el) return;
    try {
      el.preservesPitch = true;
      el.webkitPreservesPitch = true;
      el.mozPreservesPitch = true;
    } catch {
      // Eski tarayici
    }
    try {
      if (el.playbackRate !== state.speed) el.playbackRate = state.speed;
    } catch {
      // Gecersiz hiz reddedilirse yok say
    }
  }

  function applyKarePlaybackRate(imgEl, targetAnim = null) {
    if (!imgEl) return;
    if (targetAnim) {
      try {
        if (targetAnim.playbackRate !== state.speed) {
          targetAnim.playbackRate = state.speed;
        }
      } catch {
        // Ignore unsupported playbackRate update
      }
      return;
    }
    if (typeof imgEl.getAnimations !== 'function') return;
    void imgEl.offsetWidth;
    for (const anim of imgEl.getAnimations()) {
      const isKbAnim = 'animationName' in anim
        ? typeof anim.animationName === 'string' && anim.animationName.startsWith('kb-')
        : !('transitionProperty' in anim);
      if (isKbAnim) {
        try {
          if (anim.playbackRate !== state.speed) {
            anim.playbackRate = state.speed;
          }
        } catch {
          // Ignore unsupported playbackRate update
        }
      }
    }
  }

  // Medya zamanindan gercek sureyi (ms) hesaplar
  function realMs(mediaMs) {
    return mediaMs / state.speed;
  }

  /* -------------------------------------------------------------------------- */
  /* Sure sayaci, hiz bildirimi ve HUD hareketsizlik yonetimi                   */
  /* -------------------------------------------------------------------------- */

  function loadSavedElapsedConcealed() {
    try {
      const raw = window.localStorage.getItem(ELAPSED_KEY);
      return raw === '1' || raw === 'true' || raw === 'gizli';
    } catch {
      return false;
    }
  }

  function saveElapsedConcealed(concealed) {
    try {
      window.localStorage.setItem(ELAPSED_KEY, concealed ? '1' : '0');
    } catch {
      // Ignore storage failure silently
    }
  }

  function renderElapsedButton(force = false) {
    if (!dom.elapsedBtn) return;
    const totalSec = Math.floor(Math.max(0, state.storyElapsedMs) / 1000);
    if (!force && totalSec === state.lastRenderedElapsedSec) {
      return;
    }
    state.lastRenderedElapsedSec = totalSec;

    const formatted = formatDuration(state.storyElapsedMs);
    dom.elapsedBtn.classList.toggle('is-concealed', state.elapsedConcealed);
    dom.elapsedBtn.setAttribute('aria-pressed', String(state.elapsedConcealed));

    if (state.elapsedConcealed) {
      dom.elapsedBtn.textContent = '••:••';
      dom.elapsedBtn.setAttribute('aria-label', 'Süre sayacı gizli, göstermek için bas');
    } else {
      dom.elapsedBtn.textContent = formatted;
      dom.elapsedBtn.setAttribute(
        'aria-label',
        `İzleme süresi ${formatted}, gizlemek için bas`
      );
    }
  }

  function toggleElapsedConcealed() {
    state.elapsedConcealed = !state.elapsedConcealed;
    saveElapsedConcealed(state.elapsedConcealed);
    renderElapsedButton(true);
  }

  function isOverlayOpen(el) {
    return Boolean(el && !el.hidden && !el.inert);
  }

  function isBlockingOverlayOpen() {
    if (state.activeChoice) return true;
    return (
      isOverlayOpen(dom.startScreen) ||
      isOverlayOpen(dom.choiceScreen) ||
      isOverlayOpen(dom.finalScreen) ||
      isOverlayOpen(dom.errorScreen) ||
      isOverlayOpen(dom.unlockScreen)
    );
  }

  function isEndOrErrorOverlayOpen() {
    return (
      isOverlayOpen(dom.startScreen) ||
      isOverlayOpen(dom.finalScreen) ||
      isOverlayOpen(dom.errorScreen) ||
      isOverlayOpen(dom.unlockScreen)
    );
  }

  function isActivelyPlayingScene() {
    return state.filmStarted && state.isScenePlaying && !isBlockingOverlayOpen();
  }

  function syncElapsedClock(now = performance.now()) {
    if (!isActivelyPlayingScene()) {
      state.lastClockTickAt = null;
      return;
    }
    if (state.lastClockTickAt === null) {
      state.lastClockTickAt = now;
      return;
    }
    const deltaReal = Math.max(0, now - state.lastClockTickAt);
    state.lastClockTickAt = now;
    // Ignore extreme OS sleep/suspend spikes (> 60s between 200ms ticks)
    const safeDelta = deltaReal > 60000 ? 0 : deltaReal;
    if (safeDelta > 0) {
      state.realElapsedMs += safeDelta;
      state.storyElapsedMs += safeDelta * state.speed;
      renderElapsedButton();
    }
  }

  function setScenePlaying(playing, token = state.playbackToken) {
    if (token !== state.playbackToken) return;
    if (state.isScenePlaying === playing) return;
    if (!playing) {
      syncElapsedClock(performance.now());
      state.isScenePlaying = false;
      state.lastClockTickAt = null;
    } else {
      state.isScenePlaying = true;
      syncElapsedClock(performance.now());
    }
  }

  function startElapsedTicker() {
    if (state.elapsedIntervalId !== null) return;
    state.elapsedIntervalId = window.setInterval(() => {
      syncElapsedClock();
    }, 200);
  }

  function showSpeedToast(v) {
    if (!dom.speedToast) return;
    if (state.speedToastTimerId !== null) {
      window.clearTimeout(state.speedToastTimerId);
      state.speedToastTimerId = null;
    }
    if (state.speedToastHideTimerId !== null) {
      window.clearTimeout(state.speedToastHideTimerId);
      state.speedToastHideTimerId = null;
    }

    dom.speedToast.textContent = formatSpeed(v);
    dom.speedToast.hidden = false;
    void dom.speedToast.offsetWidth;
    dom.speedToast.classList.add('is-visible');

    state.speedToastTimerId = window.setTimeout(() => {
      state.speedToastTimerId = null;
      if (!dom.speedToast) return;
      dom.speedToast.classList.remove('is-visible');

      const finishHide = () => {
        state.speedToastHideTimerId = null;
        if (dom.speedToast && !dom.speedToast.classList.contains('is-visible')) {
          dom.speedToast.hidden = true;
        }
      };

      const anims = typeof dom.speedToast.getAnimations === 'function'
        ? dom.speedToast.getAnimations()
        : [];
      if (anims.length === 0) {
        finishHide();
      } else {
        state.speedToastHideTimerId = window.setTimeout(finishHide, 220);
      }
    }, SPEED_TOAST_MS);
  }

  function wakeHud() {
    if (!dom.hudHeader) return;
    dom.hudHeader.classList.remove('is-idle');
    if (state.hudIdleTimerId !== null) {
      window.clearTimeout(state.hudIdleTimerId);
      state.hudIdleTimerId = null;
    }
    if (!state.filmStarted || isBlockingOverlayOpen()) {
      return;
    }
    state.hudIdleTimerId = window.setTimeout(() => {
      state.hudIdleTimerId = null;
      if (!dom.hudHeader || !state.filmStarted || isBlockingOverlayOpen()) return;
      if (dom.hudHeader.contains(document.activeElement)) {
        wakeHud();
        return;
      }
      dom.hudHeader.classList.add('is-idle');
    }, HUD_IDLE_MS);
  }

  function normalizeAudioList(sesField) {
    if (typeof sesField === 'string' && sesField.trim()) {
      return [sesField.trim()];
    }
    if (Array.isArray(sesField)) {
      return sesField
        .filter((item) => typeof item === 'string' && item.trim())
        .map((item) => item.trim());
    }
    return [];
  }

  function getAudioCandidates(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return [];
    const list = [rawPath];
    if (/\.mp3(\?.*)?$/i.test(rawPath)) {
      list.push(rawPath.replace(/\.mp3(\?.*)?$/i, '.wav$1'));
    } else if (/\.wav(\?.*)?$/i.test(rawPath)) {
      list.push(rawPath.replace(/\.wav(\?.*)?$/i, '.mp3$1'));
    }
    return list;
  }

  /* -------------------------------------------------------------------------- */
  /* Persistent Storage (localStorage with in-memory Set fallback)              */
  /* -------------------------------------------------------------------------- */

  function loadDiscoveredFinals() {
    const set = new Set();
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string' && item.trim()) {
              set.add(item);
            }
          }
        }
      }
    } catch {
      // localStorage blocked or unavailable; fallback cleanly to in-memory Set.
    }
    return set;
  }

  function recordDiscoveredFinal(finalId) {
    if (!finalId) return;
    state.discoveredFinals.add(finalId);
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(Array.from(state.discoveredFinals))
      );
    } catch {
      // Ignore storage failure silently; in-memory Set keeps tracking.
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Overlay Visibility & Focus Helpers                                         */
  /* -------------------------------------------------------------------------- */

  function showOverlay(overlayEl, focusTarget = null) {
    if (!overlayEl) return;
    overlayEl.hidden = false;
    overlayEl.inert = false;
    requestAnimationFrame(() => {
      overlayEl.classList.add('is-visible');
      if (focusTarget) {
        try {
          focusTarget.focus({ preventScroll: true });
        } catch {
          focusTarget.focus();
        }
      }
    });
  }

  function hideOverlay(overlayEl) {
    if (!overlayEl) return;
    overlayEl.inert = true;
    overlayEl.classList.remove('is-visible');

    const finishHide = () => {
      if (!overlayEl.classList.contains('is-visible')) {
        overlayEl.hidden = true;
      }
    };

    const anims = typeof overlayEl.getAnimations === 'function'
      ? overlayEl.getAnimations()
      : [];
    if (anims.length === 0) {
      finishHide();
    } else {
      window.setTimeout(finishHide, 380);
    }
  }

  function hideAllOverlays() {
    hideOverlay(dom.startScreen);
    hideOverlay(dom.choiceScreen);
    hideOverlay(dom.finalScreen);
    hideOverlay(dom.errorScreen);
    hideOverlay(dom.unlockScreen);
    dom.stage.classList.remove('is-dimmed');
  }

  /* -------------------------------------------------------------------------- */
  /* Safe Non-eval Condition Evaluator                                          */
  /* -------------------------------------------------------------------------- */

  function tokenizeCondition(expr) {
    const tokens = [];
    let i = 0;
    const len = expr.length;

    while (i < len) {
      const ch = expr[i];

      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }

      const two = expr.slice(i, i + 2);
      if (two === '&&' || two === '||' || two === '>=' || two === '<=' || two === '==' || two === '!=') {
        tokens.push({ type: 'OP', value: two });
        i += 2;
        continue;
      }

      if (ch === '>' || ch === '<' || ch === '!') {
        tokens.push({ type: 'OP', value: ch });
        i += 1;
        continue;
      }

      if (ch === '(' || ch === ')') {
        tokens.push({ type: 'PAREN', value: ch });
        i += 1;
        continue;
      }

      if (ch === '"' || ch === "'") {
        const quote = ch;
        i += 1;
        let str = '';
        while (i < len && expr[i] !== quote) {
          if (expr[i] === '\\' && i + 1 < len) {
            i += 1;
          }
          str += expr[i];
          i += 1;
        }
        i += 1; // skip closing quote
        tokens.push({ type: 'STRING', value: str });
        continue;
      }

      // Number (including optional leading '-' when not following an ident/number/')')
      const prev = tokens[tokens.length - 1];
      const canBeUnaryMinus =
        ch === '-' &&
        i + 1 < len &&
        /\d/.test(expr[i + 1]) &&
        (!prev || prev.type === 'OP' || (prev.type === 'PAREN' && prev.value === '('));

      if (/\d/.test(ch) || canBeUnaryMinus) {
        let numStr = ch;
        i += 1;
        while (i < len && /[\d.]/.test(expr[i])) {
          numStr += expr[i];
          i += 1;
        }
        const parsed = Number(numStr);
        if (!Number.isFinite(parsed)) {
          throw new Error(`Invalid number literal: ${numStr}`);
        }
        tokens.push({ type: 'NUMBER', value: parsed });
        continue;
      }

      // Identifier (supports Turkish chars, underscores, dots, and optional bracket key)
      if (/[A-Za-z_ğüşıöçĞÜŞİÖÇ]/.test(ch)) {
        let ident = ch;
        i += 1;
        while (i < len && /[A-Za-z0-9_ğüşıöçĞÜŞİÖÇ.]/.test(expr[i])) {
          ident += expr[i];
          i += 1;
        }
        // Optional bracket notation like secim_gecmisi["C1"] or secim_gecmisi['C1']
        if (i < len && expr[i] === '[') {
          const closeIdx = expr.indexOf(']', i);
          if (closeIdx !== -1) {
            const inner = expr.slice(i + 1, closeIdx).trim().replace(/^['"]|['"]$/g, '');
            ident = `${ident}.${inner}`;
            i = closeIdx + 1;
          }
        }
        tokens.push({ type: 'IDENT', value: ident });
        continue;
      }

      throw new Error(`Unexpected character "${ch}" in condition`);
    }

    return tokens;
  }

  function resolveConditionVar(name) {
    if (name === 'true') return true;
    if (name === 'false') return false;

    if (name.startsWith('puanlar.')) {
      const key = name.slice('puanlar.'.length);
      if (Object.hasOwn(state.puanlar, key)) return state.puanlar[key];
      if (state.knownScoreKeys.has(key)) return 0;
      return undefined;
    }

    if (name.startsWith('secim_gecmisi.')) {
      const key = name.slice('secim_gecmisi.'.length);
      return Object.hasOwn(state.secim_gecmisi, key)
        ? state.secim_gecmisi[key]
        : undefined;
    }

    if (Object.hasOwn(state.puanlar, name)) {
      return state.puanlar[name];
    }
    if (Object.hasOwn(state.secim_gecmisi, name)) {
      return state.secim_gecmisi[name];
    }
    if (state.knownScoreKeys.has(name)) {
      return 0;
    }
    return undefined;
  }

  function compareValues(left, op, right) {
    if (left === undefined || right === undefined) {
      if (op === '==') return left === right;
      if (op === '!=') return left !== right;
      return false;
    }

    const leftNum = typeof left === 'number' ? left : Number(left);
    const rightNum = typeof right === 'number' ? right : Number(right);
    const bothNumeric =
      left !== '' &&
      right !== '' &&
      typeof left !== 'boolean' &&
      typeof right !== 'boolean' &&
      Number.isFinite(leftNum) &&
      Number.isFinite(rightNum);

    if (bothNumeric) {
      switch (op) {
        case '>=': return leftNum >= rightNum;
        case '<=': return leftNum <= rightNum;
        case '>': return leftNum > rightNum;
        case '<': return leftNum < rightNum;
        case '==': return leftNum === rightNum;
        case '!=': return leftNum !== rightNum;
        default: return false;
      }
    }

    switch (op) {
      case '==': return left === right;
      case '!=': return left !== right;
      case '>=': return String(left) >= String(right);
      case '<=': return String(left) <= String(right);
      case '>': return String(left) > String(right);
      case '<': return String(left) < String(right);
      default: return false;
    }
  }

  function evaluateCondition(rawCondition) {
    if (typeof rawCondition !== 'string') return false;
    const trimmed = rawCondition.trim();
    if (!trimmed) return false;

    const normalizedKeyword = trimmed.toLowerCase();
    if (
      normalizedKeyword === 'varsayilan' ||
      normalizedKeyword === 'varsayılan' ||
      normalizedKeyword === 'default'
    ) {
      return true;
    }

    try {
      const tokens = tokenizeCondition(trimmed);
      if (tokens.length === 0) return false;
      let pos = 0;

      const peek = () => tokens[pos];
      const consume = () => tokens[pos++];

      const parsePrimary = () => {
        const tok = peek();
        if (!tok) throw new Error('Unexpected end of condition');

        if (tok.type === 'PAREN' && tok.value === '(') {
          consume();
          const val = parseOr();
          const close = consume();
          if (!close || close.type !== 'PAREN' || close.value !== ')') {
            throw new Error('Missing closing parenthesis');
          }
          return val;
        }

        if (tok.type === 'NUMBER' || tok.type === 'STRING') {
          consume();
          return tok.value;
        }

        if (tok.type === 'IDENT') {
          consume();
          return resolveConditionVar(tok.value);
        }

        throw new Error(`Unexpected token in primary: ${tok.value}`);
      };

      const parseUnary = () => {
        const tok = peek();
        if (tok && tok.type === 'OP' && tok.value === '!') {
          consume();
          return !Boolean(parseUnary());
        }
        return parsePrimary();
      };

      const parseComparison = () => {
        let left = parseUnary();
        while (
          peek() &&
          peek().type === 'OP' &&
          ['>=', '<=', '==', '!=', '>', '<'].includes(peek().value)
        ) {
          const op = consume().value;
          const right = parseUnary();
          left = compareValues(left, op, right);
        }
        return left;
      };

      const parseAnd = () => {
        let left = Boolean(parseComparison());
        while (peek() && peek().type === 'OP' && peek().value === '&&') {
          consume();
          const right = Boolean(parseComparison());
          left = left && right;
        }
        return left;
      };

      const parseOr = () => {
        let left = parseAnd();
        while (peek() && peek().type === 'OP' && peek().value === '||') {
          consume();
          const right = parseAnd();
          left = left || right;
        }
        return left;
      };

      const result = Boolean(parseOr());
      return result;
    } catch (err) {
      console.warn('Koşul değerlendirme hatası:', rawCondition, err);
      return false;
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Dual-Audio Crossfading Music Engine                                        */
  /* -------------------------------------------------------------------------- */

  const musicEngine = (() => {
    let volumeMutable = null;
    let audioCtx = null;
    let rafId = null;

    const slots = [
      {
        el: dom.musicA,
        gainNode: null,
        trackKey: null,
        rawPath: '',
        vol: 0,
        startVol: 0,
        targetVol: 0,
        fadeStart: 0,
        fadeDuration: MUSIC_FADE_MS,
        stopOnZero: false
      },
      {
        el: dom.musicB,
        gainNode: null,
        trackKey: null,
        rawPath: '',
        vol: 0,
        startVol: 0,
        targetVol: 0,
        fadeStart: 0,
        fadeDuration: MUSIC_FADE_MS,
        stopOnZero: false
      }
    ];

    function checkVolumeMutability() {
      if (volumeMutable !== null) return volumeMutable;
      try {
        const probe = document.createElement('audio');
        probe.volume = 0.4;
        volumeMutable = Math.abs(probe.volume - 0.4) < 0.05;
      } catch {
        volumeMutable = false;
      }
      return volumeMutable;
    }

    function ensureWebAudioFallback() {
      if (checkVolumeMutability() || audioCtx) return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        audioCtx = new AudioCtx();
        for (const slot of slots) {
          const source = audioCtx.createMediaElementSource(slot.el);
          const gain = audioCtx.createGain();
          gain.gain.value = slot.vol;
          source.connect(gain);
          gain.connect(audioCtx.destination);
          slot.gainNode = gain;
        }
      } catch {
        audioCtx = null;
      }
    }

    function applySlotVolume(slot, value) {
      const clamped = Math.max(0, Math.min(1, value));
      slot.vol = clamped;
      if (slot.gainNode) {
        slot.gainNode.gain.value = clamped;
      } else if (checkVolumeMutability()) {
        slot.el.volume = clamped;
      }
    }

    function initSlotListeners(slot) {
      slot.el.addEventListener('error', () => {
        // Missing/broken background music must never freeze the film.
        if (!slot.trackKey) return;
        const cands = getAudioCandidates(slot.rawPath);
        if (!slot.triedAltExt && cands.length > 1) {
          slot.triedAltExt = true;
          slot.el.src = cands[1];
          slot.el.play().catch(() => {});
          return;
        }
        console.warn('Müzik dosyası yüklenemedi:', slot.rawPath);
        slot.trackKey = null;
        slot.rawPath = '';
        slot.triedAltExt = false;
        slot.vol = 0;
        slot.targetVol = 0;
        slot.stopOnZero = false;
      });
    }

    initSlotListeners(slots[0]);
    initSlotListeners(slots[1]);

    function tickMixer(now) {
      let needsAnotherFrame = false;

      for (const slot of slots) {
        if (Math.abs(slot.vol - slot.targetVol) > 0.001) {
          const elapsed = now - slot.fadeStart;
          const t = slot.fadeDuration > 0
            ? Math.max(0, Math.min(1, elapsed / slot.fadeDuration))
            : 1;

          // Equal-power-like smooth curve
          const eased = slot.targetVol > slot.startVol
            ? Math.sin((t * Math.PI) / 2)
            : 1 - Math.cos((t * Math.PI) / 2);

          const nextVol = slot.startVol + (slot.targetVol - slot.startVol) * eased;
          applySlotVolume(slot, nextVol);

          if (t < 1) {
            needsAnotherFrame = true;
          } else {
            applySlotVolume(slot, slot.targetVol);
          }
        }

        if (slot.stopOnZero && slot.vol <= 0.001 && slot.targetVol === 0) {
          slot.stopOnZero = false;
          slot.trackKey = null;
          slot.rawPath = '';
          slot.el.pause();
        }
      }

      if (needsAnotherFrame) {
        rafId = window.requestAnimationFrame(tickMixer);
      } else {
        rafId = null;
      }
    }

    function kickMixer() {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tickMixer);
      }
    }

    function setFade(slot, targetVol, duration, stopOnZero) {
      slot.startVol = slot.vol;
      slot.targetVol = targetVol;
      slot.fadeStart = performance.now();
      slot.fadeDuration = duration;
      slot.stopOnZero = stopOnZero;
      kickMixer();
    }

    function findTrackForNode(nodeId) {
      if (!state.story || !Array.isArray(state.story.muzik)) return null;
      for (const entry of state.story.muzik) {
        if (
          entry &&
          typeof entry.dosya === 'string' &&
          Array.isArray(entry.dugumler) &&
          entry.dugumler.includes(nodeId)
        ) {
          return entry.dosya;
        }
      }
      return null;
    }

    function unlockFromGesture(firstNodeId = null) {
      ensureWebAudioFallback();
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const immediateTrack = firstNodeId ? findTrackForNode(firstNodeId) : null;
      const immediateKey = immediateTrack ? normalizeUrl(immediateTrack) : null;

      for (let i = 0; i < slots.length; i += 1) {
        const slot = slots[i];
        slot.el.muted = state.isMuted;
        if (i === 0 && immediateTrack) {
          slot.trackKey = immediateKey;
          slot.rawPath = immediateTrack;
          slot.triedAltExt = false;
          slot.el.dataset.hasRealSrc = '1';
          slot.el.src = immediateTrack;
          slot.el.loop = true;
          applySlotVolume(slot, 0);
          slot.el.play().catch(() => {});
          setFade(slot, MUSIC_MAX_VOLUME, 1000, false);
        } else if (!slot.el.dataset.hasRealSrc) {
          slot.el.src = SILENT_WAV_URI;
          applySlotVolume(slot, 0);
          const p = slot.el.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              if (!slot.el.dataset.hasRealSrc) {
                slot.el.pause();
              }
            }).catch(() => {});
          }
        }
      }
    }

    function updateForNode(nodeId) {
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const targetPath = findTrackForNode(nodeId);
      const targetKey = targetPath ? normalizeUrl(targetPath) : null;

      if (!targetKey) {
        for (const slot of slots) {
          if (slot.trackKey) {
            setFade(slot, 0, MUSIC_FADE_MS, true);
          }
        }
        return;
      }

      const matchingSlot = slots.find((s) => s.trackKey === targetKey);
      if (matchingSlot) {
        // Keep playing seamlessly without restarting; restore volume if fading out.
        matchingSlot.el.muted = state.isMuted;
        if (matchingSlot.el.paused) {
          matchingSlot.el.play().catch(() => {});
        }
        setFade(matchingSlot, MUSIC_MAX_VOLUME, MUSIC_FADE_MS, false);
        for (const other of slots) {
          if (other !== matchingSlot && other.trackKey) {
            setFade(other, 0, MUSIC_FADE_MS, true);
          }
        }
        return;
      }

      // Switch to new track on the standby/quieter slot
      const activeSlot = slots.find((s) => s.trackKey && s.targetVol > 0) || null;
      const targetSlot = slots.find((s) => s !== activeSlot) || slots[0];

      if (activeSlot) {
        setFade(activeSlot, 0, MUSIC_FADE_MS, true);
      }

      targetSlot.trackKey = targetKey;
      targetSlot.rawPath = targetPath;
      targetSlot.triedAltExt = false;
      targetSlot.el.dataset.hasRealSrc = '1';
      targetSlot.el.src = targetPath;
      targetSlot.el.loop = true;
      targetSlot.el.muted = state.isMuted;
      targetSlot.el.currentTime = 0;
      applySlotVolume(targetSlot, 0);
      targetSlot.el.play().catch(() => {});
      setFade(targetSlot, MUSIC_MAX_VOLUME, MUSIC_FADE_MS, false);
    }

    function setMuted(muted) {
      for (const slot of slots) {
        slot.el.muted = muted;
      }
    }

    function stopAll() {
      for (const slot of slots) {
        setFade(slot, 0, 500, true);
      }
    }

    return {
      findTrackForNode,
      unlockFromGesture,
      updateForNode,
      setMuted,
      stopAll
    };
  })();

  /* -------------------------------------------------------------------------- */
  /* Smart Next-Step Preloader (never preloads whole film)                      */
  /* -------------------------------------------------------------------------- */

  const preloader = (() => {
    const preloadedImages = new Map();
    const preloadedAudios = new Map();
    const offscreenVideos = new Map();

    function getPossibleNextNodeIds(node) {
      const ids = new Set();
      if (!node) return ids;

      if (typeof node.sonraki === 'string' && node.sonraki) {
        ids.add(node.sonraki);
      }
      if (node.secim) {
        if (Array.isArray(node.secim.secenekler)) {
          for (const opt of node.secim.secenekler) {
            if (opt && typeof opt.git === 'string' && opt.git) {
              ids.add(opt.git);
            }
          }
        }
        if (
          node.secim.zaman_asimi &&
          typeof node.secim.zaman_asimi === 'object' &&
          typeof node.secim.zaman_asimi.git === 'string' &&
          node.secim.zaman_asimi.git
        ) {
          ids.add(node.secim.zaman_asimi.git);
        }
      }
      if (Array.isArray(node.yonlendir)) {
        for (const rule of node.yonlendir) {
          if (rule && typeof rule.git === 'string' && rule.git) {
            ids.add(rule.git);
          }
        }
      }
      return ids;
    }

    function expandCandidateNodeIds(node) {
      const result = new Set();
      const visitedDecisions = new Set();
      const queue = Array.from(getPossibleNextNodeIds(node));

      while (queue.length > 0) {
        const id = queue.shift();
        if (!id || result.has(id)) continue;
        result.add(id);

        const targetNode = state.nodesById.get(id);
        if (targetNode && targetNode.tur === 'karar' && !visitedDecisions.has(id)) {
          visitedDecisions.add(id);
          for (const subId of getPossibleNextNodeIds(targetNode)) {
            if (!result.has(subId)) {
              queue.push(subId);
            }
          }
        }
      }
      return result;
    }

    function clearUnused(neededImageUrls, neededAudioUrls, neededVideoUrls) {
      for (const [key] of preloadedImages) {
        if (!neededImageUrls.has(key)) {
          preloadedImages.delete(key);
        }
      }
      for (const [key, audio] of preloadedAudios) {
        if (!neededAudioUrls.has(key)) {
          audio.removeAttribute('src');
          audio.load();
          preloadedAudios.delete(key);
        }
      }
      for (const [key, video] of offscreenVideos) {
        if (!neededVideoUrls.has(key)) {
          video.removeAttribute('src');
          video.load();
          video.remove();
          offscreenVideos.delete(key);
        }
      }
    }

    function preloadImage(rawPath) {
      const key = normalizeUrl(rawPath);
      if (!key || preloadedImages.has(key)) return;
      const img = new Image();
      img.decoding = 'async';
      img.src = rawPath;
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {});
      }
      preloadedImages.set(key, img);
    }

    function preloadAudio(rawPath) {
      const key = normalizeUrl(rawPath);
      if (!key || preloadedAudios.has(key)) return;
      const audio = new Audio();
      audio.preload = 'auto';
      let triedAlt = false;
      audio.addEventListener('error', () => {
        if (triedAlt) return;
        triedAlt = true;
        const cands = getAudioCandidates(rawPath);
        if (cands.length > 1) {
          audio.src = cands[1];
          audio.load();
        }
      });
      applyRate(audio);
      audio.src = rawPath;
      audio.load();
      preloadedAudios.set(key, audio);
    }

    function preloadForNode(node) {
      const candidateIds = expandCandidateNodeIds(node);
      const neededImages = new Set();
      const neededAudios = new Set();
      const neededVideos = new Set();
      const videoCandidates = [];

      for (const id of candidateIds) {
        const nextNode = state.nodesById.get(id);
        if (!nextNode) continue;

        if (typeof nextNode.dosya === 'string' && nextNode.dosya) {
          const key = normalizeUrl(nextNode.dosya);
          neededVideos.add(key);
          videoCandidates.push({ path: nextNode.dosya, key });
        }

        if (typeof nextNode.yedek_kare === 'string' && nextNode.yedek_kare) {
          neededImages.add(normalizeUrl(nextNode.yedek_kare));
          preloadImage(nextNode.yedek_kare);
        }

        if (Array.isArray(nextNode.kareler)) {
          for (const frame of nextNode.kareler) {
            if (frame && typeof frame.resim === 'string' && frame.resim) {
              neededImages.add(normalizeUrl(frame.resim));
              preloadImage(frame.resim);
            }
          }
        }

        const audioPaths = [
          ...normalizeAudioList(nextNode.ses),
          ...normalizeAudioList(nextNode.video_ses),
          ...normalizeAudioList(nextNode.kare_ses)
        ];
        for (const audioPath of audioPaths) {
          neededAudios.add(normalizeUrl(audioPath));
          preloadAudio(audioPath);
        }

        const nextMusic = musicEngine.findTrackForNode(nextNode.id);
        if (nextMusic) {
          const musicKey = normalizeUrl(nextMusic);
          const alreadyActive =
            normalizeUrl(dom.musicA.getAttribute('src')) === musicKey ||
            normalizeUrl(dom.musicB.getAttribute('src')) === musicKey;
          if (!alreadyActive) {
            neededAudios.add(musicKey);
            preloadAudio(nextMusic);
          }
        }
      }

      clearUnused(neededImages, neededAudios, neededVideos);

      // Prime standby <video> with the first candidate video if standby is idle
      const standbyVideo =
        state.currentVisualEl === dom.videoA ? dom.videoB : dom.videoA;
      const isStandbyVisible =
        standbyVideo === state.currentVisualEl ||
        standbyVideo.classList.contains('is-active');

      let standbyAssignedKey = '';
      if (videoCandidates.length > 0 && !isStandbyVisible) {
        const primary = videoCandidates[0];
        standbyAssignedKey = primary.key;
        if (standbyVideo.dataset.rawKey !== primary.key) {
          standbyVideo.dataset.rawKey = primary.key;
          standbyVideo.src = primary.path;
          applyRate(standbyVideo);
          standbyVideo.preload = 'auto';
          standbyVideo.load();
        }
      }

      // Up to 2 additional candidate videos buffered offscreen
      let offscreenCount = 0;
      for (const cand of videoCandidates) {
        if (cand.key === standbyAssignedKey) continue;
        if (offscreenVideos.has(cand.key) || offscreenCount >= 2) continue;
        offscreenCount += 1;
        const hiddenVid = document.createElement('video');
        hiddenVid.muted = true;
        hiddenVid.playsInline = true;
        hiddenVid.preload = 'auto';
        hiddenVid.setAttribute('aria-hidden', 'true');
        applyRate(hiddenVid);
        hiddenVid.style.cssText =
          'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
        hiddenVid.src = cand.path;
        hiddenVid.load();
        document.body.appendChild(hiddenVid);
        offscreenVideos.set(cand.key, hiddenVid);
      }
    }

    return {
      preloadForNode,
      preloadImage,
      applySpeedToCached() {
        for (const v of offscreenVideos.values()) applyRate(v);
        for (const a of preloadedAudios.values()) applyRate(a);
      },
      getCachedImage: (rawPath) => preloadedImages.get(normalizeUrl(rawPath)) || null
    };
  })();

  /* -------------------------------------------------------------------------- */
  /* Unified 4-Layer Visual Stage                                               */
  /* -------------------------------------------------------------------------- */

  function cleanupOtherVisualLayers(activeEl) {
    const layers = [dom.videoA, dom.videoB, dom.kareA, dom.kareB];
    for (const el of layers) {
      if (el === activeEl) {
        el.classList.remove('is-incoming');
        el.classList.add('is-active');
      } else {
        el.classList.remove('is-active', 'is-incoming', 'is-animating');
        if (el.tagName === 'VIDEO' && !el.paused) {
          el.pause();
        }
      }
    }
  }

  function revealVisualLayer(nextEl, token) {
    if (token !== state.playbackToken) return;
    if (state.cleanupTimerId !== null) {
      window.clearTimeout(state.cleanupTimerId);
      state.cleanupTimerId = null;
    }

    const previousEl = state.currentVisualEl;
    state.currentVisualEl = nextEl;

    if (previousEl && previousEl !== nextEl) {
      previousEl.classList.remove('is-incoming');
      previousEl.classList.add('is-active');
    }

    nextEl.classList.remove('is-active');
    nextEl.classList.add('is-incoming');
    // Force layout flush so opacity transitions cleanly from 0 -> 1
    void nextEl.offsetWidth;
    nextEl.classList.add('is-active');

    state.cleanupTimerId = window.setTimeout(() => {
      state.cleanupTimerId = null;
      if (token !== state.playbackToken) return;
      cleanupOtherVisualLayers(state.currentVisualEl);
    }, realMs(VISUAL_FADE_MS) + 30);
  }

  function clearStageToBlack() {
    setScenePlaying(false, state.playbackToken);
    if (state.cleanupTimerId !== null) {
      window.clearTimeout(state.cleanupTimerId);
      state.cleanupTimerId = null;
    }
    state.currentVisualEl = null;
    cleanupOtherVisualLayers(null);
    stopSceneAudio();
  }

  function stopSceneAudio() {
    state.audioQueueToken += 1;
    if (dom.sceneAudio.dataset.hasRealSrc !== '1') return;
    delete dom.sceneAudio.dataset.hasRealSrc;
    dom.sceneAudio.pause();
    dom.sceneAudio.removeAttribute('src');
    dom.sceneAudio.load();
  }

  /* -------------------------------------------------------------------------- */
  /* Media Loaders & Playback Runners                                           */
  /* -------------------------------------------------------------------------- */

  function promptUserUnlockIfBlocked() {
    if (state.pendingUnlockPromise) return state.pendingUnlockPromise;
    syncElapsedClock(performance.now());
    state.lastClockTickAt = null;
    releaseTempSpeed(false);
    state.pendingUnlockPromise = new Promise((resolve) => {
      state.pendingUnlockResolve = () => {
        state.pendingUnlockPromise = null;
        state.pendingUnlockResolve = null;
        resolve();
      };
      showOverlay(dom.unlockScreen, dom.unlockBtn);
      wakeHud();
    });
    return state.pendingUnlockPromise;
  }

  async function safePlayMedia(mediaEl) {
    applyRate(mediaEl);
    try {
      await mediaEl.play();
    } catch (err) {
      if (err && err.name === 'NotAllowedError') {
        await promptUserUnlockIfBlocked();
        await mediaEl.play();
      } else {
        throw err;
      }
    }
  }

  function waitForVideoReady(videoEl, rawPath, token) {
    return new Promise((resolve, reject) => {
      const targetKey = normalizeUrl(rawPath);
      const sameSource = videoEl.dataset.rawKey === targetKey;

      if (sameSource && videoEl.error === null && videoEl.readyState >= 2) {
        resolve();
        return;
      }

      let settled = false;
      const cleanup = () => {
        videoEl.removeEventListener('loadeddata', onReady);
        videoEl.removeEventListener('canplay', onReady);
        videoEl.removeEventListener('error', onError);
        window.clearTimeout(timerId);
      };

      const onReady = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (token !== state.playbackToken) {
          reject(new Error('CANCELLED'));
        } else {
          resolve();
        }
      };

      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Video yüklenemedi: ${rawPath}`));
      };

      const timerId = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Video zaman aşımı: ${rawPath}`));
      }, MEDIA_TIMEOUT_MS);

      videoEl.addEventListener('loadeddata', onReady);
      videoEl.addEventListener('canplay', onReady);
      videoEl.addEventListener('error', onError);

      if (!sameSource || videoEl.error !== null) {
        videoEl.dataset.rawKey = targetKey;
        videoEl.src = rawPath;
        videoEl.preload = 'auto';
        videoEl.load();
      }
      applyRate(videoEl);
    });
  }

  function waitForVideoEnd(targetVideo, rawPath, token) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const checkCancelId = window.setInterval(() => {
        if (token !== state.playbackToken && !settled) {
          settled = true;
          cleanup();
          targetVideo.pause();
          resolve();
        }
      }, 200);

      const cleanup = () => {
        targetVideo.removeEventListener('ended', onEnded);
        targetVideo.removeEventListener('error', onError);
        window.clearInterval(checkCancelId);
      };

      const onEnded = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Video oynatma hatası: ${rawPath}`));
      };

      targetVideo.addEventListener('ended', onEnded);
      targetVideo.addEventListener('error', onError);
    });
  }

  async function playVideoNodeMedia(node, speechField, token, onReadyCallback = null) {
    const audioList = normalizeAudioList(speechField);
    const fallbackSure = Math.max(0.5, Number(node.sure) || 6);

    if (!node.dosya) {
      if (node.yedek_kare) {
        await playKareMedia(
          [{ resim: node.yedek_kare, sure: fallbackSure, hareket: 'yakinlas' }],
          audioList,
          token,
          onReadyCallback
        );
        return;
      }
      if (node.tur === 'video') {
        throw new Error('Video dosyası belirtilmedi');
      }
      return;
    }

    const targetVideo =
      state.currentVisualEl === dom.videoA ? dom.videoB : dom.videoA;
    targetVideo.muted = state.isMuted;

    try {
      const videoPrep = waitForVideoReady(targetVideo, node.dosya, token);
      const audioPrep =
        audioList.length > 0
          ? prepareAudioQueue(audioList, token).catch((err) => {
              if (err && err.message === 'CANCELLED') throw err;
              console.warn('Video konuşma sesi yüklenemedi:', audioList, err);
              return null;
            })
          : Promise.resolve(null);

      const [, audioPrepared] = await Promise.all([videoPrep, audioPrep]);
      if (token !== state.playbackToken) return;

      try {
        if (targetVideo.currentTime > 0.05) {
          targetVideo.currentTime = 0;
        }
      } catch {
        // Ignore seek restriction on unseekable stream
      }

      const hasSpeech = Boolean(audioPrepared && audioPrepared.items.length > 0);
      targetVideo.volume = hasSpeech ? 0.6 : 1;
      targetVideo.muted = state.isMuted;

      await safePlayMedia(targetVideo);
      if (token !== state.playbackToken) {
        targetVideo.pause();
        return;
      }

      revealVisualLayer(targetVideo, token);
      setScenePlaying(true, token);
      if (typeof onReadyCallback === 'function') {
        onReadyCallback();
      }

      const videoDone = waitForVideoEnd(targetVideo, node.dosya, token);
      const audioDone = hasSpeech
        ? playPreparedAudioQueue(audioPrepared, token)
        : Promise.resolve();
      await Promise.all([videoDone, audioDone]);
    } catch (err) {
      setScenePlaying(false, token);
      if (err && err.message === 'CANCELLED') throw err;
      if (token !== state.playbackToken) return;
      if (node.yedek_kare) {
        console.warn('Video yüklenemedi, yedek kareye geçiliyor:', node.dosya, err);
        stopSceneAudio();
        await playKareMedia(
          [{ resim: node.yedek_kare, sure: fallbackSure, hareket: 'yakinlas' }],
          audioList,
          token,
          onReadyCallback
        );
        return;
      }
      throw err;
    } finally {
      setScenePlaying(false, token);
    }
  }

  function loadImageFrame(rawPath, token) {
    return new Promise((resolve, reject) => {
      if (!rawPath) {
        reject(new Error('Kare görseli belirtilmedi'));
        return;
      }

      const cached = preloader.getCachedImage(rawPath);
      if (cached && cached.complete && cached.naturalWidth > 0) {
        if (token !== state.playbackToken) {
          reject(new Error('CANCELLED'));
        } else {
          resolve(rawPath);
        }
        return;
      }

      let settled = false;
      const probe = new Image();
      probe.decoding = 'async';

      const cleanup = () => {
        probe.onload = null;
        probe.onerror = null;
        window.clearTimeout(timerId);
      };

      const finishOk = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (token !== state.playbackToken) {
          reject(new Error('CANCELLED'));
        } else {
          resolve(rawPath);
        }
      };

      const finishErr = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Görsel yüklenemedi: ${rawPath}`));
      };

      const timerId = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Görsel zaman aşımı: ${rawPath}`));
      }, MEDIA_TIMEOUT_MS);

      probe.onload = () => {
        if (typeof probe.decode === 'function') {
          probe.decode().then(finishOk, finishOk);
        } else {
          finishOk();
        }
      };
      probe.onerror = finishErr;
      probe.src = rawPath;

      if (probe.complete && probe.naturalWidth > 0) {
        finishOk();
      }
    });
  }

  function loadAudioCandidate(audio, candidatePath, token, queueTokenSnapshot) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        audio.removeEventListener('loadedmetadata', onMeta);
        audio.removeEventListener('canplay', onMeta);
        audio.removeEventListener('error', onError);
        window.clearTimeout(timerId);
      };

      const isCancelled = () =>
        token !== state.playbackToken ||
        (queueTokenSnapshot !== null && queueTokenSnapshot !== state.audioQueueToken);

      const onMeta = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (isCancelled()) {
          reject(new Error('CANCELLED'));
        } else {
          resolve({ src: candidatePath, duration: audio.duration });
        }
      };

      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (isCancelled()) {
          reject(new Error('CANCELLED'));
        } else {
          reject(new Error(`Ses yüklenemedi: ${candidatePath}`));
        }
      };

      const timerId = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        if (isCancelled()) {
          reject(new Error('CANCELLED'));
        } else {
          reject(new Error(`Ses zaman aşımı: ${candidatePath}`));
        }
      }, MEDIA_TIMEOUT_MS);

      audio.addEventListener('loadedmetadata', onMeta);
      audio.addEventListener('canplay', onMeta);
      audio.addEventListener('error', onError);

      audio.src = candidatePath;
      audio.currentTime = 0;
      audio.load();
    });
  }

  async function loadAudioIntoElement(audio, rawPath, token, queueTokenSnapshot = null) {
    const candidates = getAudioCandidates(rawPath);
    let lastError = new Error(`Ses yüklenemedi: ${rawPath}`);

    for (const candidate of candidates) {
      try {
        return await loadAudioCandidate(audio, candidate, token, queueTokenSnapshot);
      } catch (err) {
        if (err && err.message === 'CANCELLED') {
          throw err;
        }
        lastError = err;
      }
    }
    throw lastError;
  }

  async function probeAudioMetadata(rawPath, token, queueTokenSnapshot) {
    const probe = new Audio();
    probe.preload = 'auto';
    try {
      return await loadAudioIntoElement(probe, rawPath, token, queueTokenSnapshot);
    } finally {
      probe.removeAttribute('src');
      probe.load();
    }
  }

  async function prepareAudioQueue(sesField, token) {
    const paths = normalizeAudioList(sesField);
    if (paths.length === 0) {
      return { items: [], totalDuration: 0 };
    }

    const queueTokenSnapshot = state.audioQueueToken;
    const audio = dom.sceneAudio;
    audio.dataset.hasRealSrc = '1';
    audio.muted = state.isMuted;
    audio.volume = 1;
    applyRate(audio);

    const firstMeta = await loadAudioIntoElement(audio, paths[0], token, queueTokenSnapshot);
    if (token !== state.playbackToken || queueTokenSnapshot !== state.audioQueueToken) {
      throw new Error('CANCELLED');
    }

    const restMetas =
      paths.length > 1
        ? await Promise.all(
            paths.slice(1).map((p) => probeAudioMetadata(p, token, queueTokenSnapshot))
          )
        : [];

    if (token !== state.playbackToken || queueTokenSnapshot !== state.audioQueueToken) {
      throw new Error('CANCELLED');
    }

    const items = [firstMeta, ...restMetas];
    const allKnown = items.every(
      (item) => Number.isFinite(item.duration) && item.duration > 0
    );
    const totalDuration = allKnown
      ? items.reduce((sum, item) => sum + item.duration, 0)
      : NaN;

    return { items, totalDuration };
  }

  async function playPreparedAudioQueue(prepared, token, onProgress = null) {
    const items = prepared && Array.isArray(prepared.items) ? prepared.items : [];
    if (items.length === 0) return;

    const queueToken = ++state.audioQueueToken;
    const audio = dom.sceneAudio;
    audio.dataset.hasRealSrc = '1';
    audio.volume = 1;
    audio.muted = state.isMuted;
    // Ses kesilmez; yalniz kullanicinin sectigi izleme hizi uygulanir (pitch korunur).
    applyRate(audio);

    await safePlayMedia(audio);
    if (token !== state.playbackToken || queueToken !== state.audioQueueToken) {
      stopSceneAudio();
      return;
    }

    await new Promise((resolve, reject) => {
      let settled = false;
      let trackIdx = 0;
      let completedDuration = 0;
      let loadingNext = false;
      let rafId = null;
      let fallbackTimerId = null;

      const isAborted = () =>
        token !== state.playbackToken || queueToken !== state.audioQueueToken;

      const cleanup = () => {
        audio.removeEventListener('ended', onAudioEnded);
        audio.removeEventListener('error', onAudioError);
        audio.removeEventListener('timeupdate', checkSync);
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        if (fallbackTimerId !== null) window.clearTimeout(fallbackTimerId);
      };

      const finishOk = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const finishErr = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const scheduleFallbackTimer = () => {
        if (fallbackTimerId !== null) {
          window.clearTimeout(fallbackTimerId);
          fallbackTimerId = null;
        }
        const curDur = items[trackIdx] ? items[trackIdx].duration : NaN;
        if (Number.isFinite(curDur) && curDur > 0) {
          const expectedTrackIdx = trackIdx;
          const remainingTrackMedia = Math.max(0.5, curDur - (audio.currentTime || 0));
          fallbackTimerId = window.setTimeout(() => {
            if (settled || loadingNext || trackIdx !== expectedTrackIdx) return;
            if (audio.ended || audio.paused) {
              onAudioEnded();
            } else {
              scheduleFallbackTimer();
            }
          }, realMs((remainingTrackMedia + 4) * 1000));
        }
      };

      const checkSync = () => {
        if (settled) return;
        if (isAborted()) {
          stopSceneAudio();
          finishOk();
          return;
        }

        if (typeof onProgress === 'function' && !loadingNext) {
          const elapsed = completedDuration + (audio.currentTime || 0);
          try {
            onProgress(elapsed);
          } catch (err) {
            if (err && err.message === 'CANCELLED') {
              finishOk();
            } else {
              stopSceneAudio();
              finishErr(err);
            }
            return;
          }
        }

        if (!settled) {
          rafId = window.requestAnimationFrame(checkSync);
        }
      };

      const onAudioEnded = async () => {
        if (settled || loadingNext) return;
        if (isAborted()) {
          finishOk();
          return;
        }

        const trackDur =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : items[trackIdx]?.duration || 0;
        completedDuration += trackDur;

        if (trackIdx + 1 < items.length) {
          loadingNext = true;
          if (fallbackTimerId !== null) {
            window.clearTimeout(fallbackTimerId);
            fallbackTimerId = null;
          }
          trackIdx += 1;
          try {
            await loadAudioIntoElement(audio, items[trackIdx].src, token, queueToken);
            if (settled || isAborted()) {
              finishOk();
              return;
            }
            applyRate(audio);
            audio.volume = 1;
            audio.muted = state.isMuted;
            await safePlayMedia(audio);
            if (settled || isAborted()) {
              stopSceneAudio();
              finishOk();
              return;
            }
            loadingNext = false;
            scheduleFallbackTimer();
          } catch (err) {
            if (err && err.message === 'CANCELLED') {
              finishOk();
            } else {
              stopSceneAudio();
              finishErr(err);
            }
          }
          return;
        }

        if (typeof onProgress === 'function') {
          try {
            onProgress(completedDuration);
          } catch {
            // Audio already finished; ignore final frame hook errors
          }
        }
        finishOk();
      };

      const onAudioError = () => {
        if (loadingNext || settled) return;
        const failedSrc = items[trackIdx] ? items[trackIdx].src : '';
        finishErr(new Error(`Ses oynatma hatası: ${failedSrc}`));
      };

      audio.addEventListener('ended', onAudioEnded);
      audio.addEventListener('error', onAudioError);
      audio.addEventListener('timeupdate', checkSync);

      scheduleFallbackTimer();
      rafId = window.requestAnimationFrame(checkSync);
    });
  }

  function showKareFrame(rawPath, motion, durationSec, token) {
    const nextImg =
      state.currentVisualEl === dom.kareA ? dom.kareB : dom.kareA;
    const validMotion = ['yakinlas', 'uzaklas', 'sola', 'saga', 'sabit'].includes(motion)
      ? motion
      : 'sabit';

    nextImg.classList.remove('is-animating');
    nextImg.src = rawPath;
    nextImg.dataset.motion = validMotion;
    nextImg.style.setProperty('--kb-duration', `${Math.max(0.5, durationSec)}s`);
    // Trigger clean CSS keyframe restart
    void nextImg.offsetWidth;
    nextImg.classList.add('is-animating');
    applyKarePlaybackRate(nextImg);

    revealVisualLayer(nextImg, token);
  }

  async function playKareMedia(kareler, sesField, token, onStartedCallback = null) {
    const frames = Array.isArray(kareler) ? kareler : [];
    const audioPaths = normalizeAudioList(sesField);
    const hasAudio = audioPaths.length > 0;

    if (frames.length === 0 && !hasAudio) {
      if (typeof onStartedCallback === 'function') onStartedCallback();
      return;
    }

    const prepTasks = [];
    if (frames.length > 0) {
      prepTasks.push(loadImageFrame(frames[0].resim, token));
    } else {
      prepTasks.push(Promise.resolve(null));
    }

    if (hasAudio) {
      prepTasks.push(prepareAudioQueue(audioPaths, token));
    } else {
      prepTasks.push(Promise.resolve(null));
    }

    const [, preparedAudio] = await Promise.all(prepTasks);
    if (token !== state.playbackToken) return;

    const totalAudioDuration = preparedAudio ? preparedAudio.totalDuration : 0;
    const rawDurations = frames.map((k) => Math.max(0.5, Number(k.sure) || 3));
    const rawTotal = rawDurations.reduce((sum, d) => sum + d, 0);

    let durations = rawDurations;
    if (
      hasAudio &&
      Number.isFinite(totalAudioDuration) &&
      totalAudioDuration > 0 &&
      rawTotal > 0
    ) {
      const scale = totalAudioDuration / rawTotal;
      durations = rawDurations.map((d) => Math.max(0.25, d * scale));
    }

    const cumulativeEnds = [];
    let acc = 0;
    for (const dur of durations) {
      acc += dur;
      cumulativeEnds.push(acc);
    }

    if (frames.length > 0) {
      showKareFrame(frames[0].resim, frames[0].hareket, durations[0], token);
      // Warm remaining frames inside this node right away
      for (let i = 1; i < frames.length; i += 1) {
        if (frames[i] && frames[i].resim) {
          preloader.preloadImage(frames[i].resim);
        }
      }
    }

    setScenePlaying(true, token);
    if (typeof onStartedCallback === 'function') {
      onStartedCallback();
    }

    try {
      if (hasAudio && preparedAudio && preparedAudio.items.length > 0) {
        let activeFrameIdx = 0;
        let switchingFrame = false;

        await playPreparedAudioQueue(preparedAudio, token, (elapsedSec) => {
          if (
            frames.length > 0 &&
            !switchingFrame &&
            activeFrameIdx < frames.length - 1
          ) {
            const lead = Math.min(0.15, durations[activeFrameIdx] * 0.2);
            if (elapsedSec >= cumulativeEnds[activeFrameIdx] - lead) {
              const nextIdx = activeFrameIdx + 1;
              switchingFrame = true;
              loadImageFrame(frames[nextIdx].resim, token)
                .then(() => {
                  if (token !== state.playbackToken) return;
                  activeFrameIdx = nextIdx;
                  showKareFrame(
                    frames[nextIdx].resim,
                    frames[nextIdx].hareket,
                    durations[nextIdx],
                    token
                  );
                  switchingFrame = false;
                })
                .catch((err) => {
                  switchingFrame = false;
                  if (err && err.message !== 'CANCELLED') {
                    console.warn('Kare geçiş görseli yüklenemedi:', err);
                  }
                });
            }
          }
        });
        return;
      }

      // No voiceover audio: advance frames sequentially by duration
      for (let i = 0; i < frames.length; i += 1) {
        if (i > 0) {
          await loadImageFrame(frames[i].resim, token);
          if (token !== state.playbackToken) return;
          showKareFrame(frames[i].resim, frames[i].hareket, durations[i], token);
        }
        const stillActive = await waitMediaTime(durations[i] * 1000, token);
        if (!stillActive) return;
      }
    } finally {
      setScenePlaying(false, token);
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Transition & Branching Resolution                                          */
  /* -------------------------------------------------------------------------- */

  function clampScore(value) {
    const sinir = state.story?.sinir;
    if (Array.isArray(sinir) && sinir.length >= 2) {
      const min = Number(sinir[0]);
      const max = Number(sinir[1]);
      if (Number.isFinite(min) && Number.isFinite(max)) {
        return Math.min(max, Math.max(min, value));
      }
    }
    return value;
  }

  function applyScoreEffects(etki) {
    if (!etki || typeof etki !== 'object') return;
    for (const [key, delta] of Object.entries(etki)) {
      const add = Number(delta);
      if (!Number.isFinite(add)) continue;
      const base = Number(state.puanlar[key] ?? 0);
      state.puanlar[key] = clampScore(base + add);
    }
    for (const key of Object.keys(state.puanlar)) {
      state.puanlar[key] = clampScore(Number(state.puanlar[key] ?? 0));
    }
  }

  function resolveNextNodeId(node, chosenOption = null) {
    if (chosenOption && typeof chosenOption.git === 'string' && chosenOption.git) {
      return chosenOption.git;
    }

    if (Array.isArray(node.yonlendir)) {
      for (const rule of node.yonlendir) {
        if (!rule || typeof rule.git !== 'string' || !rule.git) continue;
        if (evaluateCondition(rule.kosul)) {
          return rule.git;
        }
      }
    }

    if (typeof node.sonraki === 'string' && node.sonraki) {
      return node.sonraki;
    }

    return null;
  }

  function showChoiceOverlay(node, token) {
    setScenePlaying(false, token);
    syncElapsedClock(performance.now());
    state.lastClockTickAt = null;
    releaseTempSpeed(true);

    const secim = node.secim;
    const options = Array.isArray(secim.secenekler) ? secim.secenekler : [];
    if (options.length === 0) {
      const nextId = resolveNextNodeId(node, null);
      if (nextId) {
        goToNode(nextId);
      } else {
        showDeadEndFallback(node.id);
      }
      return;
    }

    const rawSure = Number(secim.sure);
    const durationSec = Number.isFinite(rawSure) && rawSure > 0
      ? rawSure
      : DEFAULT_CHOICE_SECONDS;
    const durationMs = durationSec * 1000;

    const timeoutConfig = secim.zaman_asimi;
    const isTimeoutObject =
      timeoutConfig !== null &&
      typeof timeoutConfig === 'object' &&
      !Array.isArray(timeoutConfig);

    let timeoutIndex = isTimeoutObject ? -1 : Number(timeoutConfig ?? 0);
    if (
      !isTimeoutObject &&
      (!Number.isInteger(timeoutIndex) || timeoutIndex < 0 || timeoutIndex >= options.length)
    ) {
      timeoutIndex = 0;
    }

    dom.choiceOptions.textContent = '';
    const optionButtons = [];

    options.forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'choice-btn';

      const keyBadge = document.createElement('span');
      keyBadge.className = 'choice-key';
      keyBadge.setAttribute('aria-hidden', 'true');
      keyBadge.textContent = String(idx + 1);

      const labelSpan = document.createElement('span');
      labelSpan.className = 'choice-label';
      labelSpan.textContent = opt && typeof opt.metin === 'string' ? opt.metin : '';

      btn.appendChild(keyBadge);
      btn.appendChild(labelSpan);

      btn.addEventListener('click', () => {
        resolveChoice(idx);
      });

      dom.choiceOptions.appendChild(btn);
      optionButtons.push(btn);
    });

    dom.choiceTimerFill.style.transform = 'scaleX(1)';
    dom.choiceTimerTrack.setAttribute('aria-valuenow', '100');

    let resolved = false;
    let rafId = null;
    let backupTimeoutId = null;
    let lastAnnouncedBucket = 100;
    const startedAt = performance.now();

    const cleanupChoice = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (backupTimeoutId !== null) {
        window.clearTimeout(backupTimeoutId);
        backupTimeoutId = null;
      }
      state.activeChoice = null;
    };

    const finishChoiceTransition = (nextId) => {
      hideOverlay(dom.choiceScreen);
      dom.stage.classList.remove('is-dimmed');

      if (nextId) {
        goToNode(nextId);
      } else {
        showDeadEndFallback(node.id);
      }
    };

    const resolveChoice = (chosenIdx) => {
      if (resolved || token !== state.playbackToken) return;
      resolved = true;
      cleanupChoice();

      for (const b of optionButtons) {
        b.disabled = true;
      }

      const chosen = options[chosenIdx];
      if (chosen && chosen.etki) {
        applyScoreEffects(chosen.etki);
      }
      state.secim_gecmisi[node.id] = chosenIdx;

      const nextId = resolveNextNodeId(node, chosen);
      finishChoiceTransition(nextId);
    };

    const resolveTimeout = () => {
      if (!isTimeoutObject) {
        resolveChoice(timeoutIndex);
        return;
      }
      if (resolved || token !== state.playbackToken) return;
      resolved = true;
      cleanupChoice();

      for (const b of optionButtons) {
        b.disabled = true;
      }

      if (timeoutConfig.etki) {
        applyScoreEffects(timeoutConfig.etki);
      }
      state.secim_gecmisi[node.id] = timeoutConfig.deger ?? -1;

      const nextId =
        typeof timeoutConfig.git === 'string' && timeoutConfig.git
          ? timeoutConfig.git
          : resolveNextNodeId(node, null);
      finishChoiceTransition(nextId);
    };

    state.activeChoice = {
      token,
      optionCount: options.length,
      select: resolveChoice
    };

    const updateBar = (now) => {
      if (resolved || token !== state.playbackToken) {
        cleanupChoice();
        return;
      }
      const elapsed = now - startedAt;
      const ratio = Math.max(0, 1 - elapsed / durationMs);
      dom.choiceTimerFill.style.transform = `scaleX(${ratio})`;

      const pct = Math.ceil(ratio * 100);
      const bucket = Math.floor(pct / 10) * 10;
      if (bucket !== lastAnnouncedBucket) {
        lastAnnouncedBucket = bucket;
        dom.choiceTimerTrack.setAttribute('aria-valuenow', String(pct));
      }

      if (elapsed >= durationMs) {
        resolveTimeout();
      } else {
        rafId = window.requestAnimationFrame(updateBar);
      }
    };

    backupTimeoutId = window.setTimeout(() => {
      resolveTimeout();
    }, durationMs + 50);

    dom.stage.classList.add('is-dimmed');
    showOverlay(dom.choiceScreen, dom.choiceScreen);
    wakeHud();
    announce('Karar anı. Bir seçenek belirleyin.');
    rafId = window.requestAnimationFrame(updateBar);
  }

  function showFinalOverlay(node) {
    setScenePlaying(false, state.playbackToken);
    syncElapsedClock(performance.now());
    state.lastClockTickAt = null;
    releaseTempSpeed(false);

    const totalFinals = Number(state.story?.toplam_final) || 8;
    recordDiscoveredFinal(node.id);

    dom.finalTitle.textContent = node.baslik || 'Son';
    dom.finalSummary.textContent = node.ozet || '';
    dom.finalCounter.textContent = formatTurkishFinalsLine(
      state.discoveredFinals.size,
      totalFinals
    );

    let durationAnnouncement = '';
    if (dom.finalDuration) {
      const storyStr = formatDuration(state.storyElapsedMs);
      let durationText = `İzleme süresi: ${storyStr}`;
      if (state.usedNonDefaultSpeed) {
        durationText += ` (gerçek: ${formatDuration(state.realElapsedMs)})`;
      }
      dom.finalDuration.textContent = durationText;
      dom.finalDuration.hidden = false;
      durationAnnouncement = `. ${durationText}`;
    }

    dom.stage.classList.add('is-dimmed');
    showOverlay(dom.finalScreen, dom.finalScreen);
    wakeHud();
    announce(`${dom.finalTitle.textContent}. ${dom.finalCounter.textContent}${durationAnnouncement}`);
  }

  function showDeadEndFallback(nodeId) {
    releaseTempSpeed(false);
    clearStageToBlack();
    dom.errorTitle.textContent = `Düğüm bulunamadı: ${nodeId}`;
    dom.errorDetail.textContent = 'Bu sahneden devam edilecek bir sonraki düğüm tanımlı değil.';
    dom.errorRestartBtn.hidden = false;
    showOverlay(dom.errorScreen, dom.errorRestartBtn);
    wakeHud();
  }

  async function handleNodeFailure(nodeId, node, detailMessage, token) {
    if (token !== state.playbackToken) return;

    releaseTempSpeed(false);
    clearStageToBlack();
    dom.errorTitle.textContent = `Düğüm bulunamadı: ${nodeId}`;
    dom.errorDetail.textContent = detailMessage;
    dom.errorRestartBtn.hidden = true;
    showOverlay(dom.errorScreen);
    wakeHud();

    const stillActive = await waitWithToken(ERROR_HOLD_MS, token);
    if (!stillActive) return;

    hideOverlay(dom.errorScreen);

    if (!node) {
      if (state.story?.baslangic && state.nodesById.has(state.story.baslangic)) {
        dom.errorDetail.textContent = 'Akış başlangıca dönemiyor; yeniden başlatın.';
        dom.errorRestartBtn.hidden = false;
        showOverlay(dom.errorScreen, dom.errorRestartBtn);
        wakeHud();
      }
      return;
    }

    if (node.tur === 'final') {
      showFinalOverlay(node);
      return;
    }

    if (node.secim && Array.isArray(node.secim.secenekler) && node.secim.secenekler.length > 0) {
      showChoiceOverlay(node, token);
      return;
    }

    const nextId = resolveNextNodeId(node, null);
    if (nextId) {
      goToNode(nextId);
    } else {
      showDeadEndFallback(nodeId);
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Core Node Runner                                                           */
  /* -------------------------------------------------------------------------- */

  async function goToNode(nodeId) {
    setScenePlaying(false, state.playbackToken);
    const token = ++state.playbackToken;
    cancelInvalidMediaWaiters();
    state.activeChoice = null;

    hideOverlay(dom.choiceScreen);
    hideOverlay(dom.finalScreen);
    hideOverlay(dom.errorScreen);
    dom.stage.classList.remove('is-dimmed');
    stopSceneAudio();
    wakeHud();

    const node = state.nodesById.get(nodeId);
    if (!node) {
      await handleNodeFailure(
        nodeId,
        null,
        'Sahne kaydı bulunamadı. Oynatma durduruldu.',
        token
      );
      return;
    }

    musicEngine.updateForNode(node.id);

    const schedulePreload = () => {
      window.setTimeout(() => {
        if (token === state.playbackToken) {
          preloader.preloadForNode(node);
        }
      }, realMs(VISUAL_FADE_MS) + 60);
    };

    try {
      if (node.tur === 'video') {
        await playVideoNodeMedia(node, node.video_ses || node.ses, token, schedulePreload);
        if (token !== state.playbackToken) return;
      } else if (node.tur === 'kare') {
        await playKareMedia(node.kareler, node.ses, token, schedulePreload);
        if (token !== state.playbackToken) return;
      } else if (node.tur === 'karar') {
        preloader.preloadForNode(node);
      } else if (node.tur === 'final') {
        recordDiscoveredFinal(node.id);
        const finalVideoSpeech = node.video_ses ?? node.ses ?? null;
        if (node.dosya || node.yedek_kare) {
          await playVideoNodeMedia(node, finalVideoSpeech, token, schedulePreload);
          if (token !== state.playbackToken) return;
          stopSceneAudio();
        }
        if (Array.isArray(node.kareler) && node.kareler.length > 0) {
          const finalKareSpeech =
            node.kare_ses ?? (node.dosya || node.yedek_kare ? null : node.ses) ?? null;
          await playKareMedia(node.kareler, finalKareSpeech, token);
          if (token !== state.playbackToken) return;
          stopSceneAudio();
        } else if (!node.dosya && !node.yedek_kare && node.ses) {
          // Final without visuals: play optional final audio under final summary card
          const prepared = await prepareAudioQueue(node.ses, token).catch(() => null);
          if (prepared && token === state.playbackToken) {
            playPreparedAudioQueue(prepared, token).catch(() => {});
          }
        }
        showFinalOverlay(node);
        return;
      } else {
        throw new Error(`Bilinmeyen düğüm türü: ${node.tur}`);
      }
    } catch (err) {
      if (err && err.message === 'CANCELLED') return;
      if (token !== state.playbackToken) return;
      console.warn(`Düğüm hatası (${node.id}):`, err);
      await handleNodeFailure(
        node.id,
        node,
        'Sahne dosyası yüklenemedi, sonraki adıma geçiliyor.',
        token
      );
      return;
    }

    if (token !== state.playbackToken) return;

    if (node.secim && Array.isArray(node.secim.secenekler) && node.secim.secenekler.length > 0) {
      showChoiceOverlay(node, token);
      return;
    }

    const nextId = resolveNextNodeId(node, null);
    if (nextId) {
      goToNode(nextId);
    } else {
      showDeadEndFallback(node.id);
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Session Start / Reset / Unlock / Keyboard                                  */
  /* -------------------------------------------------------------------------- */

  function resetPlaythroughState() {
    setScenePlaying(false, state.playbackToken);
    state.playbackToken += 1;
    cancelInvalidMediaWaiters();
    state.audioQueueToken += 1;
    state.activeChoice = null;
    state.secim_gecmisi = {};
    state.puanlar = {};
    state.storyElapsedMs = 0;
    state.realElapsedMs = 0;
    state.lastClockTickAt = null;
    state.lastRenderedElapsedSec = -1;
    state.usedNonDefaultSpeed = state.speed !== 1;
    renderElapsedButton(true);
    if (dom.finalDuration) {
      dom.finalDuration.textContent = '';
      dom.finalDuration.hidden = true;
    }

    if (state.story && state.story.puanlar && typeof state.story.puanlar === 'object') {
      for (const [k, v] of Object.entries(state.story.puanlar)) {
        state.puanlar[k] = clampScore(Number(v) || 0);
      }
    }
  }

  function unlockMediaElementsOnClick() {
    if (state.mediaUnlocked) return;
    state.mediaUnlocked = true;

    // Prime sceneAudio with verified silent WAV inside the user gesture
    if (!dom.sceneAudio.dataset.hasRealSrc) {
      dom.sceneAudio.src = SILENT_WAV_URI;
      dom.sceneAudio.muted = state.isMuted;
      const p = dom.sceneAudio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (!dom.sceneAudio.dataset.hasRealSrc) {
            dom.sceneAudio.pause();
          }
        }).catch(() => {});
      }
    }
    const startId = state.story ? state.story.baslangic : null;
    musicEngine.unlockFromGesture(startId);
  }

  function startFilm() {
    if (!state.story || !state.story.baslangic) return;
    releaseTempSpeed(false);
    state.filmStarted = true;
    if (dom.muteBtn) dom.muteBtn.hidden = false;
    if (dom.elapsedBtn) dom.elapsedBtn.hidden = false;
    if (dom.speedGroup) dom.speedGroup.hidden = false;
    if (dom.speedDownBtn) dom.speedDownBtn.hidden = false;
    if (dom.speedBtn) dom.speedBtn.hidden = false;
    if (dom.speedUpBtn) dom.speedUpBtn.hidden = false;

    resetPlaythroughState();
    hideAllOverlays();
    clearStageToBlack();
    unlockMediaElementsOnClick();
    startElapsedTicker();
    wakeHud();

    goToNode(state.story.baslangic);
  }

  function formatSpeed(v) {
    return String(v) + 'x';
  }

  function setSpeed(v, persist = true, showToast = false) {
    const parsed = typeof v === 'number'
      ? v
      : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
    const nextSpeed = findNearestSpeed(parsed);
    if (nextSpeed !== state.speed) {
      const prevSpeed = state.speed;
      syncElapsedClock(performance.now());
      rescheduleMediaWaiters(prevSpeed, nextSpeed);
    }
    state.speed = nextSpeed;
    document.documentElement.style.setProperty('--hiz', String(nextSpeed));

    // Video, konusma/ic ses, onyuklenenler ve aktif kare animasyonlari aninda yeni hizi alir;
    // arka plan muzigi (musicA/musicB) asla hizlanmaz.
    applyRate(dom.videoA);
    applyRate(dom.videoB);
    applyRate(dom.sceneAudio);
    preloader.applySpeedToCached();
    applyKarePlaybackRate(dom.kareA);
    applyKarePlaybackRate(dom.kareB);

    if (state.filmStarted && state.speed !== 1) {
      state.usedNonDefaultSpeed = true;
    }

    if (dom.speedBtn) {
      dom.speedBtn.textContent = formatSpeed(nextSpeed);
      dom.speedBtn.setAttribute(
        'aria-label',
        `İzleme hızı ${formatSpeed(nextSpeed)}, 1x hızına dönmek için bas`
      );
    }
    if (dom.speedDownBtn) {
      dom.speedDownBtn.disabled = nextSpeed <= SPEED_OPTIONS[0];
    }
    if (dom.speedUpBtn) {
      dom.speedUpBtn.disabled = nextSpeed >= SPEED_OPTIONS[SPEED_OPTIONS.length - 1];
    }
    if (dom.speedPicker) {
      for (const b of dom.speedPicker.querySelectorAll('button[data-speed]')) {
        const on = Number(b.dataset.speed) === nextSpeed;
        b.setAttribute('aria-checked', String(on));
        b.classList.toggle('is-selected', on);
      }
    }
    if (persist) saveSpeed(nextSpeed);
    if (showToast && state.filmStarted) {
      showSpeedToast(nextSpeed);
    }
  }

  function clearTouchHoldTracking() {
    if (state.touchHoldTimerId !== null) {
      window.clearTimeout(state.touchHoldTimerId);
      state.touchHoldTimerId = null;
    }
    state.touchHoldPointerId = null;
  }

  function cancelTempSpeedState() {
    clearTouchHoldTracking();
    state.tempSpeedPrev = null;
    state.tempSpeedSource = null;
  }

  function activateTempSpeed(source) {
    if (state.tempSpeedPrev !== null) return;
    state.tempSpeedPrev = state.speed;
    state.tempSpeedSource = source;
    setSpeed(2, false, true);
  }

  function releaseTempSpeed(showToast = true, expectedSource = null) {
    if (!expectedSource || expectedSource === 'touch') {
      clearTouchHoldTracking();
    }
    if (state.tempSpeedPrev === null) return;
    if (expectedSource && state.tempSpeedSource !== expectedSource) return;
    const prev = state.tempSpeedPrev;
    cancelTempSpeedState();
    setSpeed(prev, false, showToast);
  }

  function commitManualSpeed(v) {
    cancelTempSpeedState();
    setSpeed(v, true, true);
  }

  function stepSpeed(delta) {
    const idx = findSpeedIndex(state.speed);
    const nextIdx = Math.max(0, Math.min(SPEED_OPTIONS.length - 1, idx + delta));
    commitManualSpeed(SPEED_OPTIONS[nextIdx]);
  }

  function isEditableTarget(target) {
    if (!(target instanceof Element)) return false;
    if (target.closest('input, textarea, select')) return true;
    return target instanceof HTMLElement && target.isContentEditable;
  }

  function toggleMute() {
    state.isMuted = !state.isMuted;
    dom.videoA.muted = state.isMuted;
    dom.videoB.muted = state.isMuted;
    dom.sceneAudio.muted = state.isMuted;
    musicEngine.setMuted(state.isMuted);

    if (dom.muteBtn) {
      dom.muteBtn.setAttribute('aria-pressed', String(state.isMuted));
      dom.muteBtn.setAttribute('aria-label', state.isMuted ? 'Sesi aç' : 'Sesi kapat');

      const iconOn = dom.muteBtn.querySelector('.icon-sound-on');
      const iconOff = dom.muteBtn.querySelector('.icon-sound-off');
      if (iconOn && iconOff) {
        iconOn.hidden = state.isMuted;
        iconOff.hidden = !state.isMuted;
      }
    }
  }

  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (
      state.activeChoice &&
      state.activeChoice.token === state.playbackToken &&
      /^[1-9]$/.test(event.key)
    ) {
      const idx = Number(event.key) - 1;
      if (idx >= 0 && idx < state.activeChoice.optionCount) {
        event.preventDefault();
        state.activeChoice.select(idx);
      }
      return;
    }

    if (event.key === 'ArrowRight') {
      if (
        !event.repeat &&
        state.filmStarted &&
        !isBlockingOverlayOpen() &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault();
        activateTempSpeed('keyboard');
      }
      return;
    }

    if (!state.filmStarted || isEditableTarget(event.target)) return;

    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      toggleMute();
      return;
    }

    if (isEndOrErrorOverlayOpen()) return;

    if (event.key === '-' || event.key === ',') {
      event.preventDefault();
      stepSpeed(-1);
    } else if (event.key === '+' || event.key === '=' || event.key === '.') {
      event.preventDefault();
      stepSpeed(1);
    } else if (event.key === '0') {
      event.preventDefault();
      commitManualSpeed(1);
    }
  });

  document.addEventListener('keyup', (event) => {
    if (event.key === 'ArrowRight') {
      releaseTempSpeed(true, 'keyboard');
    }
  });

  window.addEventListener('blur', () => {
    syncElapsedClock(performance.now());
    releaseTempSpeed(true);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      syncElapsedClock(performance.now());
      releaseTempSpeed(false);
    } else {
      syncElapsedClock(performance.now());
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch') return;
    if (state.touchHoldPointerId !== null) return;
    if (event.clientX < window.innerWidth / 2) return;
    const targetEl = event.target instanceof Element ? event.target : null;
    if (
      targetEl &&
      targetEl.closest('#hud-header, .hud-header, button, a, [role="button"], input, select, textarea')
    ) {
      return;
    }
    if (!isActivelyPlayingScene()) return;

    const pointerId = event.pointerId;
    state.touchHoldPointerId = pointerId;
    state.touchHoldTimerId = window.setTimeout(() => {
      state.touchHoldTimerId = null;
      if (state.touchHoldPointerId !== pointerId || !isActivelyPlayingScene()) {
        clearTouchHoldTracking();
        return;
      }
      activateTempSpeed('touch');
    }, TOUCH_HOLD_MS);
  });

  const handleTouchHoldRelease = (event) => {
    if (state.touchHoldPointerId === null) return;
    if (event.pointerId !== undefined && event.pointerId !== state.touchHoldPointerId) {
      return;
    }
    releaseTempSpeed(true, 'touch');
  };

  window.addEventListener('pointerup', handleTouchHoldRelease);
  window.addEventListener('pointercancel', handleTouchHoldRelease);
  document.documentElement.addEventListener('pointerleave', (event) => {
    if (event.target === document.documentElement) {
      handleTouchHoldRelease(event);
    }
  });
  if (dom.stage) {
    dom.stage.addEventListener('pointerleave', (event) => {
      if (event.target === dom.stage) {
        handleTouchHoldRelease(event);
      }
    });
  }

  for (const evtName of ['pointermove', 'pointerdown', 'keydown', 'touchstart']) {
    document.addEventListener(evtName, wakeHud, { passive: true, capture: true });
  }
  if (dom.hudHeader) {
    dom.hudHeader.addEventListener('focusin', wakeHud);
    dom.hudHeader.addEventListener('focusout', wakeHud);
  }

  dom.startBtn.addEventListener('click', startFilm);
  dom.restartBtn.addEventListener('click', startFilm);
  dom.errorRestartBtn.addEventListener('click', startFilm);
  if (dom.muteBtn) dom.muteBtn.addEventListener('click', toggleMute);
  if (dom.elapsedBtn) dom.elapsedBtn.addEventListener('click', toggleElapsedConcealed);
  if (dom.speedDownBtn) dom.speedDownBtn.addEventListener('click', () => stepSpeed(-1));
  if (dom.speedBtn) dom.speedBtn.addEventListener('click', () => commitManualSpeed(1));
  if (dom.speedUpBtn) dom.speedUpBtn.addEventListener('click', () => stepSpeed(1));
  if (dom.speedPicker) {
    dom.speedPicker.addEventListener('click', (event) => {
      const b = event.target.closest ? event.target.closest('button[data-speed]') : null;
      if (b) setSpeed(Number(b.dataset.speed), true, false);
    });
  }
  // Tarayici src degisince hizi sifirlayabilir; yukleme olaylarinda yeniden uygula
  for (const el of [dom.videoA, dom.videoB, dom.sceneAudio]) {
    if (!el) continue;
    for (const evt of ['loadstart', 'loadedmetadata', 'canplay', 'play']) {
      el.addEventListener(evt, () => applyRate(el));
    }
  }
  for (const imgEl of [dom.kareA, dom.kareB]) {
    if (!imgEl) continue;
    imgEl.addEventListener('animationstart', (event) => {
      const anim = 'animation' in event ? event.animation : null;
      applyKarePlaybackRate(imgEl, anim);
    });
  }

  dom.unlockBtn.addEventListener('click', () => {
    hideOverlay(dom.unlockScreen);
    syncElapsedClock(performance.now());
    wakeHud();
    if (typeof state.pendingUnlockResolve === 'function') {
      const resolve = state.pendingUnlockResolve;
      state.pendingUnlockResolve = null;
      resolve();
    }
  });

  dom.retryStoryBtn.addEventListener('click', () => {
    loadStory();
  });

  /* -------------------------------------------------------------------------- */
  /* Bootstrap & Story Loading                                                  */
  /* -------------------------------------------------------------------------- */

  function indexStory(story) {
    state.story = story;
    state.nodesById.clear();
    state.knownScoreKeys.clear();

    if (story.puanlar && typeof story.puanlar === 'object') {
      for (const key of Object.keys(story.puanlar)) {
        state.knownScoreKeys.add(key);
      }
    }

    const nodes = Array.isArray(story.dugumler) ? story.dugumler : [];
    for (const node of nodes) {
      if (!node || typeof node.id !== 'string' || !node.id) continue;
      state.nodesById.set(node.id, node);

      if (node.secim && Array.isArray(node.secim.secenekler)) {
        for (const opt of node.secim.secenekler) {
          if (opt && opt.etki && typeof opt.etki === 'object') {
            for (const key of Object.keys(opt.etki)) {
              state.knownScoreKeys.add(key);
            }
          }
        }
      }
    }

    const title = typeof story.baslik === 'string' && story.baslik.trim()
      ? story.baslik.trim()
      : 'TANIK';
    const warning = typeof story.uyari === 'string' && story.uyari.trim()
      ? story.uyari.trim()
      : 'Kulaklıkla izleyin. Seçimlerin geri alınamaz.';

    document.title = title;
    dom.storyTitle.textContent = title;
    dom.storyWarning.textContent = warning;

    resetPlaythroughState();
  }

  async function loadStory() {
    dom.startBtn.disabled = true;
    dom.startBtn.hidden = false;
    dom.retryStoryBtn.hidden = true;
    dom.loadStatus.hidden = true;
    dom.loadStatus.textContent = '';

    try {
      const response = await fetch('./story.json', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const story = await response.json();
      if (!story || !Array.isArray(story.dugumler) || !story.baslangic) {
        throw new Error('Geçersiz hikaye şeması');
      }

      indexStory(story);
      dom.startBtn.disabled = false;
    } catch (err) {
      console.error('story.json yüklenemedi:', err);
      dom.loadStatus.textContent = 'Hikaye dosyası (story.json) yüklenemedi.';
      dom.loadStatus.hidden = false;
      dom.startBtn.hidden = true;
      dom.retryStoryBtn.hidden = false;
    }
  }

  state.discoveredFinals = loadDiscoveredFinals();
  state.elapsedConcealed = loadSavedElapsedConcealed();
  renderElapsedButton(true);
  setSpeed(loadSavedSpeed(), false, false);
  loadStory();
})();
