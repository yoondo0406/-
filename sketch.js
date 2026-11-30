// ==========================================
// 1. 무료 실시간 동기화 설정 (Supabase Broadcast)
// ==========================================
const REALTIME_CONFIG = {
  enabled: true,
  supabaseUrl: "https://hxvxpkhlrxvushlvtrzy.supabase.co",
  supabaseAnonKey:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh4dnhwa2hscnh2dXNobHZ0cnp5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwMDQxNDAsImV4cCI6MjExMTU4MDE0MH0.QIfSoeZaD93kv8q-atg1uLfeLC8csfofIj82XveeDdI",
  sendIntervalMs: 140,
  heartbeatIntervalMs: 6000,
};

const DEFAULT_ROOM_ID = "our-night-room";
const LAMP_DURATION_MS = 3 * 60 * 1000;
const LAMP_FADE_OUT_MS = 2200;
const TRAIL_LIFETIME_MS = 5000;

const clientId =
  "user_" +
  Math.random().toString(36).slice(2, 8) +
  "_" +
  Date.now().toString(36);
const roomId = resolveRoomId();

let realtimeChannel = null;
let channelSubscribed = false;
let peerConnected = false;
let peerLampLit = false;
let lastPeerSeenTime = 0;
let lastBroadcastTime = 0;
let lastTrailBroadcastTime = 0;
let lastHeartbeatSentTime = 0;
let lastSentPoseSignature = "";

// ==========================================
// 2. 카메라 & 손 관절 상태 (조명 상태와 연동)
// ==========================================
let videoEl = null;
let cameraStream = null;
let handsModel = null;
let cameraEnabled = false;
let isProcessingFrame = false;
let rawLandmarks = null;
let smoothLandmarks = null;
let lastHandSeenTime = 0;

let shadowLayer;
let wallpaperTile;

let windowStars = [];
let shootingStar = null;
let lastShootingStarTime = 0;

let lampOn = false;
let lampSessionStartTime = 0;
let lampFadeStartTime = 0;
let isLampFadingOut = false;
let lampLightRatio = 0;

let appMode = "alone";
let savedTrail = [];
let friendTrail = [];
let fadingTrail = false;
let trailAlpha = 0;
let manualPointingActive = false;

let dustParticles = [];
let sandParticles = [];
let heartEffects = [];
let vStarEffects = [];
let lightRays = [];
let prevCenter = null;
let lastHeartSpawnTime = 0;
let lastVStarSpawnTime = 0;

let fistCharge = 0;
let wasFistClosed = false;
let manualFistHeld = false;
let warmthBridge = 0;
let friendWarmthGlow = 0;
let lastWarmthHandPos = null;

let friendHand = {
  x: 0,
  y: 0,
  targetX: 0,
  targetY: 0,
  wristX: 0,
  wristY: 0,
  targetWristX: 0,
  targetWristY: 0,
  indexX: 0,
  indexY: 0,
  targetIndexX: 0,
  targetIndexY: 0,
  tilt: Math.PI,
  targetTilt: Math.PI,
  scale: 1.42,
  targetScale: 1.42,
  t: 0,
  hasRemote: false,
  fistCharge: 0,
  isFistClosed: false,
  isPointing: false,
  isHalfHeart: false,
  isVSign: false,
};

let overlapPulse = 0;
let overlapHold = 0;
let wasOverlapping = false;
let lampHoverGlow = 0;
let peerPresenceGlow = 0;
let envelopeHoverGlow = 0;
let mailboxHoverGlow = 0;
let envelopeMenuOpen = false;
let mailboxDrawerOpen = false;

let healingAudio = null;

// ==========================================
// 3. 비동기 안부 녹화·우체통 아카이빙 & 재생
// ==========================================
const NOD_ARCHIVE_KEY = `shadow_nod_archive_${roomId}`;
const NOD_UNREAD_KEY = `shadow_nod_unread_${roomId}`;
const MAX_RECORD_FRAMES = 900;
const MAX_ARCHIVE_ITEMS = 24;

let isRecordingNod = false;
let isReplayingNod = false;
let nodArchive = [];
let activeReplayClip = [];
let draftClip = [];
let pendingNodEffects = [];
let replayIndex = 0;
let lastReplayFrameTime = 0;
let autoReplayedForPeer = false;
let hasUnreadNod = false;

// ==========================================
// 3-B. 뽀짝 부엉이 & 맑은 오르골 사운드 엔진
// ==========================================
class HealingAmbientAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.owlBusGain = null;
    this.initialized = false;
    this.owlTimer = null;
    this.melodyTimer = null;
    this.melodyStep = 0;
    this.active = false;
  }

  init() {
    if (this.initialized) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.0001;
    this.owlBusGain = this.ctx.createGain();
    this.owlBusGain.gain.value = 0.9;

    const padFilter = this.ctx.createBiquadFilter();
    padFilter.type = "lowpass";
    padFilter.frequency.value = 1150;

    const warmChord = [261.63, 392.0, 523.25, 659.25];
    warmChord.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const voiceGain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      osc.detune.value = (idx - 1.5) * 2.2;
      voiceGain.gain.value = 0.016 / (idx * 0.6 + 1);
      osc.connect(voiceGain);
      voiceGain.connect(padFilter);
      osc.start();
    });

    padFilter.connect(this.masterGain);
    this.owlBusGain.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);
    this.initialized = true;
  }

  playMusicBoxNote(freq, startTime, duration = 0.9, vol = 0.032) {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const bell = this.ctx.createOscillator();
    const noteGain = this.ctx.createGain();
    const bellGain = this.ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, startTime);

    bell.type = "sine";
    bell.frequency.setValueAtTime(freq * 2, startTime);
    bellGain.gain.setValueAtTime(0.18, startTime);
    bellGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.16);

    noteGain.gain.setValueAtTime(0.0001, startTime);
    noteGain.gain.linearRampToValueAtTime(vol, startTime + 0.02);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(noteGain);
    bell.connect(bellGain);
    bellGain.connect(noteGain);
    noteGain.connect(this.masterGain);

    osc.start(startTime);
    bell.start(startTime);
    osc.stop(startTime + duration + 0.04);
    bell.stop(startTime + duration + 0.04);
  }

  scheduleNextMelodyNote() {
    this.clearMelodyTimer();
    if (!this.active) return;
    const pattern = [
      523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880.0, 698.46, 523.25,
      659.25, 783.99, 987.77, 783.99, 659.25, 587.33, 523.25,
    ];
    this.melodyTimer = setTimeout(() => {
      if (this.active && this.ctx && this.ctx.state === "running") {
        const freq = pattern[this.melodyStep % pattern.length];
        this.playMusicBoxNote(freq, this.ctx.currentTime + 0.02, 1.05, 0.03);
        this.melodyStep++;
        this.scheduleNextMelodyNote();
      }
    }, 680);
  }

  triggerCuteOwlHoot(startTime, pitchHz, duration, volume = 0.068) {
    if (!this.ctx || !this.owlBusGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(pitchHz * 0.94, startTime);
    osc.frequency.linearRampToValueAtTime(
      pitchHz * 1.06,
      startTime + duration * 0.35,
    );
    osc.frequency.linearRampToValueAtTime(pitchHz * 0.98, startTime + duration);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(pitchHz * 2.2, startTime);

    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(volume, startTime + 0.045);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filter);
    filter.connect(g);
    g.connect(this.owlBusGain);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  playCuteOwlCall() {
    if (!this.active || !this.ctx || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime + 0.04;
    const base = random(560, 660);
    this.triggerCuteOwlHoot(now, base, 0.2, 0.062);
    this.triggerCuteOwlHoot(now + 0.25, base * 1.18, 0.24, 0.072);
  }

  scheduleNextOwlCall() {
    this.clearOwlTimer();
    if (!this.active) return;
    const delayMs = floor(random(3600, 6200));
    this.owlTimer = setTimeout(() => {
      if (this.active) {
        this.playCuteOwlCall();
        this.scheduleNextOwlCall();
      }
    }, delayMs);
  }

  clearOwlTimer() {
    if (this.owlTimer) {
      clearTimeout(this.owlTimer);
      this.owlTimer = null;
    }
  }

  clearMelodyTimer() {
    if (this.melodyTimer) {
      clearTimeout(this.melodyTimer);
      this.melodyTimer = null;
    }
  }

  fadeIn(durationSec = 1.6) {
    this.init();
    this.active = true;
    this.melodyStep = 0;
    if (!this.ctx || !this.masterGain) return;
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(
      Math.max(0.0001, this.masterGain.gain.value),
      now,
    );
    this.masterGain.gain.exponentialRampToValueAtTime(0.24, now + durationSec);
    this.playMusicBoxNote(523.25, now + 0.08, 1.1, 0.034);
    this.scheduleNextMelodyNote();
    this.clearOwlTimer();
    this.owlTimer = setTimeout(() => {
      if (this.active) {
        this.playCuteOwlCall();
        this.scheduleNextOwlCall();
      }
    }, 850);
  }

  fadeOut(durationSec = 2.2) {
    this.active = false;
    this.clearOwlTimer();
    this.clearMelodyTimer();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(
      Math.max(0.0001, this.masterGain.gain.value),
      now,
    );
    this.masterGain.gain.exponentialRampToValueAtTime(
      0.0001,
      now + durationSec,
    );
  }
}

function resolveRoomId() {
  const params = new URLSearchParams(window.location.search);
  let room = params.get("room");
  if (!room) {
    room = DEFAULT_ROOM_ID;
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("room", room);
    window.history.replaceState({}, "", nextUrl.toString());
  }
  return room;
}

// ==========================================
// 3-C. 작은 창문 & 바깥 밤하늘
// ==========================================
function initWindowStars() {
  windowStars = [];
  for (let i = 0; i < 16; i++) {
    windowStars.push({
      nx: random(0.14, 0.86),
      ny: random(0.16, 0.82),
      r: random(1.1, 2.5),
      phase: random(TWO_PI),
      speed: random(0.03, 0.08),
    });
  }
}

function getSmallWindowRect() {
  const w = constrain(min(width * 0.14, height * 0.21), 76, 128);
  const h = w * 1.18;
  const x = 28;
  const y = constrain(height * 0.25, 110, max(120, height - h - 150));
  return { x, y, w, h };
}

function drawSmallNightWindow(ratio) {
  const win = getSmallWindowRect();
  const now = millis();

  if (
    peerConnected &&
    !shootingStar &&
    now - lastShootingStarTime > 7500 &&
    random() < 0.008
  ) {
    lastShootingStarTime = now;
    shootingStar = {
      x: win.x + win.w * random(0.2, 0.55),
      y: win.y + win.h * random(0.16, 0.38),
      vx: random(1.8, 2.7),
      vy: random(0.9, 1.5),
      life: 1.0,
    };
  }

  push();
  const ctx = drawingContext;
  ctx.save();
  ctx.shadowColor = `rgba(4, 7, 14, ${lerp(0.6, 0.38, ratio)})`;
  ctx.shadowBlur = 16;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 6;

  const frameCol = lerpColor(
    color(64, 58, 55, 232),
    color(172, 146, 114, 248),
    ratio,
  );
  fill(frameCol);
  stroke(236, 220, 196, lerp(65, 145, ratio));
  strokeWeight(1.3);
  rect(win.x, win.y, win.w, win.h, win.w * 0.46, win.w * 0.46, 6, 6);
  ctx.restore();

  const pad = max(6, floor(win.w * 0.08));
  const ix = win.x + pad;
  const iy = win.y + pad;
  const iw = win.w - pad * 2;
  const ih = win.h - pad * 2;
  const rTop = iw * 0.44;

  const skyGrad = ctx.createLinearGradient(ix, iy, ix, iy + ih);
  skyGrad.addColorStop(0, "rgb(10, 17, 34)");
  skyGrad.addColorStop(0.65, "rgb(18, 29, 54)");
  skyGrad.addColorStop(1, "rgb(27, 39, 66)");
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(ix, iy, iw, ih, [rTop, rTop, 4, 4]);
  ctx.clip();

  ctx.fillStyle = skyGrad;
  ctx.fillRect(ix, iy, iw, ih);

  const moonX = ix + iw * 0.68;
  const moonY = iy + ih * 0.28;
  const moonR = max(7, iw * 0.11);
  const moonGlow = ctx.createRadialGradient(
    moonX,
    moonY,
    2,
    moonX,
    moonY,
    moonR * 2.8,
  );
  moonGlow.addColorStop(0, "rgba(232, 240, 255, 0.34)");
  moonGlow.addColorStop(1, "rgba(232, 240, 255, 0)");
  ctx.fillStyle = moonGlow;
  ctx.beginPath();
  ctx.arc(moonX, moonY, moonR * 2.8, 0, Math.PI * 2);
  ctx.fill();

  noStroke();
  fill(242, 246, 255, 225);
  circle(moonX, moonY, moonR * 2);

  for (const st of windowStars) {
    const tw = 0.45 + 0.55 * sin(frameCount * st.speed + st.phase);
    const sx = ix + st.nx * iw;
    const sy = iy + st.ny * ih;
    fill(232, 240, 255, 195 * tw);
    circle(sx, sy, st.r);
  }

  if (shootingStar) {
    shootingStar.x += shootingStar.vx;
    shootingStar.y += shootingStar.vy;
    shootingStar.life -= 0.025;
    stroke(255, 244, 214, shootingStar.life * 225);
    strokeWeight(1.5);
    line(
      shootingStar.x,
      shootingStar.y,
      shootingStar.x - shootingStar.vx * 8,
      shootingStar.y - shootingStar.vy * 8,
    );
    if (shootingStar.life <= 0) {
      shootingStar = null;
    }
  }

  stroke(frameCol);
  strokeWeight(max(2.5, win.w * 0.032));
  line(ix + iw * 0.5, iy, ix + iw * 0.5, iy + ih);
  line(ix, iy + ih * 0.54, ix + iw, iy + ih * 0.54);

  noStroke();
  fill(255, 248, 232, lerp(8, 22, ratio));
  triangle(ix, iy, ix + iw * 0.65, iy, ix, iy + ih * 0.55);

  ctx.restore();

  fill(frameCol);
  noStroke();
  rect(win.x - 4, win.y + win.h - 2, win.w + 8, 7, 3);

  pop();
}

function formatArchiveLabel(item, indexFromLatest) {
  const count = Array.isArray(item.frames) ? item.frames.length : 0;
  const sec = max(1, round(count / 30));
  let timeStr = "";
  if (item.createdAt) {
    const d = new Date(item.createdAt);
    if (!Number.isNaN(d.getTime())) {
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      timeStr = `${hh}:${mm} · `;
    }
  }
  return `#${indexFromLatest + 1} ${timeStr}${sec}초`;
}

function bindFastTap(btn, handler) {
  let handledByTouch = false;
  btn.addEventListener(
    "touchstart",
    (e) => {
      e.stopPropagation();
    },
    { passive: true },
  );
  btn.addEventListener(
    "touchend",
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      handledByTouch = true;
      handler();
      setTimeout(() => {
        handledByTouch = false;
      }, 350);
    },
    { passive: false },
  );
  btn.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
  });
  btn.addEventListener("mousedown", (e) => {
    e.stopPropagation();
  });
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (handledByTouch) return;
    handler();
  });
}

function syncEnvelopeAndStatusUi() {
  const hiddenTopLabels = [
    "혼자",
    "함께",
    "링크 복사",
    "안부 남기기",
    "안부 재생",
    "저장하기",
    "재생하기",
  ];
  const allEls = document.querySelectorAll("div, span, p, button, nav, header");
  allEls.forEach((el) => {
    if (
      el.id === "canvas-container" ||
      el.id === "envelope-nod-popover" ||
      el.id === "mailbox-archive-popover" ||
      el.closest("#envelope-nod-popover") ||
      el.closest("#mailbox-archive-popover")
    ) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const txt = (el.textContent || "").trim();
    if (
      el.children.length === 0 &&
      hiddenTopLabels.includes(txt) &&
      rect.top < 120
    ) {
      el.style.display = "none";
      return;
    }
    if (
      rect.top >= 0 &&
      rect.top < 110 &&
      rect.height > 0 &&
      rect.height < 95 &&
      el.children.length >= 2
    ) {
      const childTexts = Array.from(el.children).map((c) =>
        (c.textContent || "").trim(),
      );
      if (childTexts.some((t) => hiddenTopLabels.includes(t))) {
        el.style.display = "none";
      }
    }
    if (
      el.children.length === 0 &&
      (txt === "alone" || txt === "together") &&
      rect.top > window.innerHeight * 0.7
    ) {
      el.style.display = "none";
    }
  });

  let actionBar = document.getElementById("envelope-nod-popover");
  if (!actionBar) {
    actionBar = document.createElement("div");
    actionBar.id = "envelope-nod-popover";
    actionBar.style.position = "fixed";
    actionBar.style.top = "20px";
    actionBar.style.left = "50%";
    actionBar.style.transform = "translate(-50%, 0px)";
    actionBar.style.zIndex = "10000";
    actionBar.style.display = "none";
    actionBar.style.alignItems = "center";
    actionBar.style.gap = "8px";
    actionBar.style.padding = "7px 11px";
    actionBar.style.borderRadius = "999px";
    actionBar.style.background = "rgba(16, 22, 36, 0.9)";
    actionBar.style.backdropFilter = "blur(10px)";
    actionBar.style.border = "1px solid rgba(255, 232, 204, 0.26)";
    actionBar.style.boxShadow = "0 8px 24px rgba(0, 0, 0, 0.36)";
    actionBar.style.touchAction = "manipulation";

    const stopBubble = (e) => e.stopPropagation();
    actionBar.addEventListener("pointerdown", stopBubble);
    actionBar.addEventListener("touchstart", stopBubble, { passive: true });
    actionBar.addEventListener("mousedown", stopBubble);

    const makeBtn = (id, label, onClick) => {
      const btn = document.createElement("button");
      btn.id = id;
      btn.type = "button";
      btn.innerText = label;
      btn.style.cursor = "pointer";
      btn.style.border = "1px solid rgba(255, 236, 214, 0.24)";
      btn.style.background = "rgba(255, 244, 232, 0.12)";
      btn.style.color = "#fff5ea";
      btn.style.borderRadius = "999px";
      btn.style.padding = "7px 14px";
      btn.style.fontSize = "12px";
      btn.style.fontWeight = "500";
      btn.style.letterSpacing = "-0.01em";
      btn.style.lineHeight = "1";
      btn.style.whiteSpace = "nowrap";
      btn.style.touchAction = "manipulation";
      bindFastTap(btn, onClick);
      return btn;
    };

    actionBar.appendChild(
      makeBtn("btn-record", "안부 남기기", () => startRecordingNod()),
    );
    actionBar.appendChild(
      makeBtn("btn-save-nod", "우체통에 넣기", () => saveRecordedNod()),
    );
    document.body.appendChild(actionBar);
  }

  const showActionBar = Boolean(envelopeMenuOpen || isRecordingNod);
  actionBar.style.display = showActionBar ? "flex" : "none";
  actionBar.style.opacity = showActionBar ? "1" : "0";
  actionBar.style.pointerEvents = showActionBar ? "auto" : "none";

  const recEl = document.getElementById("btn-record");
  const saveEl = document.getElementById("btn-save-nod");
  if (recEl) {
    recEl.innerText = isRecordingNod ? "녹화 중" : "안부 남기기";
    recEl.style.background = isRecordingNod
      ? "rgba(255, 184, 152, 0.38)"
      : "rgba(255, 244, 232, 0.12)";
  }
  if (saveEl) {
    const canSave = isRecordingNod || draftClip.length > 0;
    saveEl.style.opacity = canSave ? "1" : "0.6";
    saveEl.style.background = canSave
      ? "rgba(255, 222, 168, 0.26)"
      : "rgba(255, 244, 232, 0.12)";
  }

  let mailboxPanel = document.getElementById("mailbox-archive-popover");
  if (!mailboxPanel) {
    mailboxPanel = document.createElement("div");
    mailboxPanel.id = "mailbox-archive-popover";
    mailboxPanel.style.position = "fixed";
    mailboxPanel.style.top = showActionBar ? "64px" : "20px";
    mailboxPanel.style.left = "50%";
    mailboxPanel.style.transform = "translate(-50%, 0px)";
    mailboxPanel.style.zIndex = "10001";
    mailboxPanel.style.display = "none";
    mailboxPanel.style.flexDirection = "column";
    mailboxPanel.style.gap = "6px";
    mailboxPanel.style.minWidth = "186px";
    mailboxPanel.style.maxWidth = "calc(100vw - 36px)";
    mailboxPanel.style.padding = "9px 11px";
    mailboxPanel.style.borderRadius = "16px";
    mailboxPanel.style.background = "rgba(16, 22, 36, 0.92)";
    mailboxPanel.style.backdropFilter = "blur(10px)";
    mailboxPanel.style.border = "1px solid rgba(255, 232, 204, 0.26)";
    mailboxPanel.style.boxShadow = "0 10px 28px rgba(0, 0, 0, 0.4)";
    mailboxPanel.style.touchAction = "manipulation";

    const stopBubble = (e) => e.stopPropagation();
    mailboxPanel.addEventListener("pointerdown", stopBubble);
    mailboxPanel.addEventListener("touchstart", stopBubble, { passive: true });
    mailboxPanel.addEventListener("mousedown", stopBubble);

    const listEl = document.createElement("div");
    listEl.id = "mailbox-archive-list";
    listEl.style.display = "flex";
    listEl.style.flexDirection = "column";
    listEl.style.gap = "5px";
    listEl.style.maxHeight = "156px";
    listEl.style.overflowY = "auto";
    mailboxPanel.appendChild(listEl);
    document.body.appendChild(mailboxPanel);
  }

  mailboxPanel.style.top = showActionBar ? "64px" : "20px";
  mailboxPanel.style.display = mailboxDrawerOpen ? "flex" : "none";
  mailboxPanel.style.opacity = mailboxDrawerOpen ? "1" : "0";
  mailboxPanel.style.pointerEvents = mailboxDrawerOpen ? "auto" : "none";

  const listEl = document.getElementById("mailbox-archive-list");
  if (listEl) {
    listEl.innerHTML = "";
    if (!nodArchive || nodArchive.length === 0) {
      const emptyMsg = document.createElement("div");
      emptyMsg.innerText = "우체통이 아직 비어 있어요";
      emptyMsg.style.fontSize = "11px";
      emptyMsg.style.color = "rgba(235, 224, 208, 0.65)";
      emptyMsg.style.textAlign = "center";
      emptyMsg.style.padding = "4px 6px";
      listEl.appendChild(emptyMsg);
    } else {
      nodArchive.forEach((entry, idx) => {
        const row = document.createElement("div");
        row.style.display = "flex";
        row.style.alignItems = "center";
        row.style.justifyContent = "space-between";
        row.style.gap = "6px";
        row.style.padding = "5px 8px";
        row.style.borderRadius = "11px";
        row.style.background = "rgba(255, 246, 236, 0.07)";
        row.style.border = "1px solid rgba(255, 236, 214, 0.14)";

        const playBtn = document.createElement("button");
        playBtn.type = "button";
        playBtn.innerText = `▶ ${formatArchiveLabel(entry, idx)}`;
        playBtn.style.flex = "1";
        playBtn.style.textAlign = "left";
        playBtn.style.cursor = "pointer";
        playBtn.style.border = "none";
        playBtn.style.background = "transparent";
        playBtn.style.color = "#fff5ea";
        playBtn.style.fontSize = "11.5px";
        playBtn.style.padding = "2px 4px";
        playBtn.style.touchAction = "manipulation";
        bindFastTap(playBtn, () => playArchivedNodById(entry.id));

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.innerText = "✕";
        delBtn.style.cursor = "pointer";
        delBtn.style.border = "none";
        delBtn.style.background = "transparent";
        delBtn.style.color = "rgba(255, 198, 184, 0.75)";
        delBtn.style.fontSize = "11px";
        delBtn.style.padding = "2px 5px";
        delBtn.style.touchAction = "manipulation";
        bindFastTap(delBtn, () => deleteArchivedNodById(entry.id));

        row.appendChild(playBtn);
        row.appendChild(delBtn);
        listEl.appendChild(row);
      });
    }
  }
}

function toggleEnvelopeMenu() {
  if (isRecordingNod) {
    envelopeMenuOpen = true;
    syncEnvelopeAndStatusUi();
    return;
  }
  envelopeMenuOpen = !envelopeMenuOpen;
  if (envelopeMenuOpen) {
    mailboxDrawerOpen = false;
  }
  syncEnvelopeAndStatusUi();
}

function toggleMailboxDrawer() {
  mailboxDrawerOpen = !mailboxDrawerOpen;
  if (mailboxDrawerOpen) {
    if (!isRecordingNod) {
      envelopeMenuOpen = false;
    }
    if (hasUnreadNod) {
      setUnreadNodState(false);
    }
  }
  syncEnvelopeAndStatusUi();
}

function buildPastelFabricTile() {
  const size = 220;
  const pg = createGraphics(size, size);
  pg.pixelDensity(1);
  pg.clear();

  const bands = [
    { pos: 18, w: 12, col: [154, 184, 168, 42] },
    { pos: 42, w: 6, col: [228, 162, 168, 44] },
    { pos: 66, w: 16, col: [224, 206, 172, 34] },
    { pos: 98, w: 5, col: [198, 118, 124, 48] },
    { pos: 124, w: 14, col: [232, 178, 182, 38] },
    { pos: 158, w: 10, col: [152, 180, 166, 38] },
    { pos: 188, w: 13, col: [222, 204, 174, 32] },
  ];

  pg.noStroke();
  for (const b of bands) {
    pg.fill(b.col[0], b.col[1], b.col[2], b.col[3]);
    pg.rect(0, b.pos, size, b.w);
    pg.rect(b.pos, 0, b.w, size);
  }

  pg.stroke(246, 236, 222, 16);
  pg.strokeWeight(1);
  for (let d = -size; d < size * 2; d += 5) {
    pg.line(d, 0, d + size * 0.45, size);
  }

  for (let i = 0; i < 420; i++) {
    const fx = (i * 53) % size;
    const fy = (i * 97) % size;
    pg.stroke(i % 2 === 0 ? 255 : 210, 235, 220, 14);
    pg.line(fx, fy, fx + (i % 3 === 0 ? 4 : 2), fy);
  }

  return pg;
}

function getMobileViewportSize() {
  const vv = window.visualViewport;
  const w = vv ? Math.round(vv.width) : window.innerWidth;
  const h = vv ? Math.round(vv.height) : window.innerHeight;
  return {
    w: Math.max(1, w || windowWidth),
    h: Math.max(1, Math.max(h || 0, window.innerHeight || 0)),
  };
}

function syncCanvasToViewport() {
  const vp = getMobileViewportSize();
  if (width !== vp.w || height !== vp.h) {
    resizeCanvas(vp.w, vp.h);
  }
  if (
    shadowLayer &&
    (shadowLayer.width !== vp.w || shadowLayer.height !== vp.h)
  ) {
    shadowLayer.resizeCanvas(vp.w, vp.h);
  }
  syncEnvelopeAndStatusUi();
}

function setup() {
  const vp = getMobileViewportSize();
  let cnv = createCanvas(vp.w, vp.h);
  cnv.parent("canvas-container");

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncCanvasToViewport);
  }

  healingAudio = new HealingAmbientAudio();
  wallpaperTile = buildPastelFabricTile();
  initWindowStars();

  nodArchive = loadNodArchiveFromStorage();
  hasUnreadNod = loadUnreadNodState();

  syncEnvelopeAndStatusUi();
  setTimeout(syncEnvelopeAndStatusUi, 180);

  cnv.elt.addEventListener("contextmenu", (e) => {
    e.preventDefault();
  });

  friendHand.x = width * 0.55;
  friendHand.y = height * 0.48;
  friendHand.targetX = friendHand.x;
  friendHand.targetY = friendHand.y;
  friendHand.wristX = friendHand.x;
  friendHand.wristY = friendHand.y + 42;
  friendHand.targetWristX = friendHand.wristX;
  friendHand.targetWristY = friendHand.wristY;
  friendHand.indexX = friendHand.x;
  friendHand.indexY = friendHand.y - 48;
  friendHand.targetIndexX = friendHand.indexX;
  friendHand.targetIndexY = friendHand.indexY;

  shadowLayer = createGraphics(vp.w, vp.h);
  shadowLayer.pixelDensity(pixelDensity());

  for (let i = 0; i < 65; i++) {
    dustParticles.push({
      x: random(width),
      y: random(height),
      r: random(0.8, 2.4),
      alpha: random(25, 95),
      driftX: random(-0.15, 0.15),
      driftY: random(-0.2, 0.05),
      twinkle: random(TWO_PI),
    });
  }

  initMediaPipeHands();
  initRealtimeRoom();

  lampOn = false;
  isLampFadingOut = false;
  lampLightRatio = 0;
  cameraEnabled = false;
}

function windowResized() {
  syncCanvasToViewport();
}

// ==========================================
// 4. 조명(3분 제한 & 스르르 소등) & 후면 카메라 연동
// ==========================================
function resetLampSessionTimer() {
  lampSessionStartTime = millis();
  isLampFadingOut = false;
  lampFadeStartTime = 0;
  lampLightRatio = 1;
}

function beginGentleLampFadeOut(
  fadeMs = LAMP_FADE_OUT_MS,
  reasonWhisper = "quiet night",
) {
  if (!lampOn || isLampFadingOut) return;
  isLampFadingOut = true;
  lampFadeStartTime = millis();
  if (healingAudio) {
    healingAudio.fadeOut(fadeMs / 1000);
  }
  setWhisper(reasonWhisper);
}

function completeLampOff() {
  lampOn = false;
  isLampFadingOut = false;
  lampLightRatio = 0;
  fistCharge = 0;
  wasFistClosed = false;
  warmthBridge = 0;
  friendWarmthGlow = 0;
  syncCameraWithLamp(false);
  if (savedTrail.length > 0 || friendTrail.length > 0) {
    fadingTrail = true;
    trailAlpha = 180;
  }
}

async function turnLampOn(options = { broadcast: true, enableCamera: true }) {
  lampOn = true;
  fadingTrail = false;
  savedTrail = [];
  friendTrail = [];
  resetLampSessionTimer();
  setWhisper("lit");
  if (healingAudio) {
    healingAudio.fadeIn(1.6);
  }
  if (options && options.enableCamera !== false) {
    await syncCameraWithLamp(true);
  }
  if (options && options.broadcast !== false) {
    broadcastLampLit();
  }
}

function turnLampOff(reasonWhisper = "quiet night") {
  if (!lampOn) return;
  beginGentleLampFadeOut(1400, reasonWhisper);
}

function updateLampThreeMinuteCycle() {
  if (!lampOn) {
    lampLightRatio = lerp(lampLightRatio, 0, 0.15);
    if (lampLightRatio < 0.005) lampLightRatio = 0;
    return lampLightRatio;
  }

  const now = millis();
  if (!isLampFadingOut && now - lampSessionStartTime >= LAMP_DURATION_MS) {
    beginGentleLampFadeOut(LAMP_FADE_OUT_MS, "3m faded");
  }

  if (isLampFadingOut) {
    const progress = constrain(
      (now - lampFadeStartTime) / LAMP_FADE_OUT_MS,
      0,
      1,
    );
    const eased =
      progress < 0.5
        ? 2 * progress * progress
        : 1 - pow(-2 * progress + 2, 2) / 2;
    lampLightRatio = 1 - eased;
    if (progress >= 1) {
      completeLampOff();
    }
  } else {
    lampLightRatio = lerp(lampLightRatio, 1, 0.14);
  }

  return lampLightRatio;
}

async function syncCameraWithLamp(shouldEnable) {
  if (shouldEnable) {
    if (!cameraEnabled) {
      cameraEnabled = true;
      await startRearCamera();
    }
  } else {
    cameraEnabled = false;
    stopCameraStream();
  }
}

function initMediaPipeHands() {
  videoEl = document.createElement("video");
  videoEl.setAttribute("playsinline", "");
  videoEl.setAttribute("autoplay", "");
  videoEl.muted = true;
  videoEl.style.display = "none";
  document.body.appendChild(videoEl);

  if (typeof Hands === "undefined") return;
  handsModel = new Hands({
    locateFile: (file) =>
      `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
  });
  handsModel.setOptions({
    maxNumHands: 1,
    modelComplexity: 1,
    minDetectionConfidence: 0.62,
    minTrackingConfidence: 0.62,
  });
  handsModel.onResults((results) => {
    if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
      rawLandmarks = results.multiHandLandmarks[0];
      lastHandSeenTime = millis();
    } else {
      rawLandmarks = null;
    }
  });

  requestAnimationFrame(processVideoFrame);
}

async function startRearCamera() {
  if (!cameraEnabled) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setWhisper("no camera touch fallback");
    return;
  }
  stopCameraStream();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    });
    if (!cameraEnabled) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    cameraStream = stream;
    videoEl.srcObject = stream;
    await videoEl.play();
    setWhisper(`rear cam ${roomId}`);
  } catch (err) {
    cameraEnabled = false;
    setWhisper("cam blocked touch/mouse");
  }
}

function stopCameraStream() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  if (videoEl && videoEl.srcObject) {
    videoEl.srcObject = null;
  }
  rawLandmarks = null;
  smoothLandmarks = null;
}

async function processVideoFrame() {
  if (
    lampOn &&
    cameraEnabled &&
    videoEl &&
    videoEl.readyState >= 2 &&
    handsModel &&
    !isProcessingFrame
  ) {
    isProcessingFrame = true;
    try {
      await handsModel.send({ image: videoEl });
    } catch (e) {}
    isProcessingFrame = false;
  }
  requestAnimationFrame(processVideoFrame);
}

// ==========================================
// 5. 무료 실시간 방 동기화 (Supabase Broadcast + 하트비트)
// ==========================================
function triggerPeerEntryReplayIfNeeded() {
  if (!autoReplayedForPeer) {
    autoReplayedForPeer = true;
    if (nodArchive.length > 0) {
      playArchivedNodById(nodArchive[0].id);
    }
  }
}

function estimateHandScale(hand) {
  if (!hand || !hand.points || hand.points.length < 10) return 1.42;
  const palmDist = dist(
    hand.points[0].x,
    hand.points[0].y,
    hand.points[9].x,
    hand.points[9].y,
  );
  return constrain(palmDist / 48, 1.15, 2.1);
}

function estimateHandTilt(hand) {
  if (!hand || !hand.points || !hand.points[0] || !hand.points[9]) return 0;
  const dx = hand.points[9].x - hand.points[0].x;
  const dy = hand.points[9].y - hand.points[0].y;
  return atan2(dy, dx) + HALF_PI;
}

function isHandFistClosed(hand) {
  if (!hand) return false;
  if (!hand.isWebcam) return Boolean(manualFistHeld);
  if (!hand.points || hand.points.length < 21) return false;
  const pts = hand.points;
  const wrist = pts[0];
  const palmSize = max(1, dist(wrist.x, wrist.y, pts[9].x, pts[9].y));
  const dIndex = dist(wrist.x, wrist.y, pts[8].x, pts[8].y) / palmSize;
  const dMiddle = dist(wrist.x, wrist.y, pts[12].x, pts[12].y) / palmSize;
  const dRing = dist(wrist.x, wrist.y, pts[16].x, pts[16].y) / palmSize;
  const dPinky = dist(wrist.x, wrist.y, pts[20].x, pts[20].y) / palmSize;
  return dIndex < 1.22 && dMiddle < 1.22 && dRing < 1.22 && dPinky < 1.28;
}

function isVSignPose(hand) {
  if (!hand || !hand.points || hand.points.length < 21 || !hand.isWebcam) {
    return false;
  }
  const pts = hand.points;
  const wrist = pts[0];
  const palmSize = max(1, dist(wrist.x, wrist.y, pts[9].x, pts[9].y));
  const dIndex = dist(wrist.x, wrist.y, pts[8].x, pts[8].y) / palmSize;
  const dMiddle = dist(wrist.x, wrist.y, pts[12].x, pts[12].y) / palmSize;
  const dRing = dist(wrist.x, wrist.y, pts[16].x, pts[16].y) / palmSize;
  const dPinky = dist(wrist.x, wrist.y, pts[20].x, pts[20].y) / palmSize;
  const tipSpread = dist(pts[8].x, pts[8].y, pts[12].x, pts[12].y) / palmSize;
  return (
    dIndex > 1.3 &&
    dMiddle > 1.3 &&
    dRing < 1.38 &&
    dPinky < 1.4 &&
    tipSpread > 0.24
  );
}

function isHalfHeartPose(hand) {
  if (!hand || !hand.points || hand.points.length < 21 || !hand.isWebcam) {
    return false;
  }
  const pts = hand.points;
  const wrist = pts[0];
  const palmSize = max(1, dist(wrist.x, wrist.y, pts[9].x, pts[9].y));
  const dIndex = dist(wrist.x, wrist.y, pts[8].x, pts[8].y) / palmSize;
  const dMiddle = dist(wrist.x, wrist.y, pts[12].x, pts[12].y) / palmSize;
  const dRing = dist(wrist.x, wrist.y, pts[16].x, pts[16].y) / palmSize;
  const dPinky = dist(wrist.x, wrist.y, pts[20].x, pts[20].y) / palmSize;
  const fingersCurvedArch =
    dIndex >= 0.65 &&
    dIndex <= 1.65 &&
    dMiddle >= 0.65 &&
    dMiddle <= 1.62 &&
    dRing >= 0.62 &&
    dRing <= 1.58 &&
    dPinky >= 0.6 &&
    dPinky <= 1.55;
  const tipDist = dist(pts[8].x, pts[8].y, pts[12].x, pts[12].y) / palmSize;
  return fingersCurvedArch && tipDist < 1.05;
}

function pruneExpiredTrail(trailArr, now = millis()) {
  if (!Array.isArray(trailArr)) return;
  while (
    trailArr.length > 0 &&
    now - (trailArr[0].createdAt ?? now) >= TRAIL_LIFETIME_MS
  ) {
    trailArr.shift();
  }
}

function applyRemoteEffect(effectType, ex, ey, count = 6, ratio = 1) {
  if (effectType === "sand") {
    spawnSandCluster(ex, ey, count, ratio);
  } else if (effectType === "heart") {
    spawnHeartEffect(ex, ey, ratio, random(0.85, 1.15));
  } else if (effectType === "vstar") {
    spawnVStarEffect(ex, ey, ratio, random(0.9, 1.2));
  } else if (effectType === "trail") {
    friendTrail.push({
      x: ex,
      y: ey,
      spread: random(3, 11),
      createdAt: millis(),
    });
    if (friendTrail.length > 140) friendTrail.shift();
  }
}

function sendPresenceHeartbeat(force = false) {
  if (!realtimeChannel || !channelSubscribed) return;
  const now = millis();
  if (
    !force &&
    now - lastHeartbeatSentTime < REALTIME_CONFIG.heartbeatIntervalMs
  ) {
    return;
  }
  lastHeartbeatSentTime = now;
  realtimeChannel.send({
    type: "broadcast",
    event: "presence_ping",
    payload: {
      sender: clientId,
      lampOn: lampOn && !isLampFadingOut,
      ts: Date.now(),
    },
  });
}

function initRealtimeRoom() {
  if (
    !REALTIME_CONFIG.enabled ||
    !REALTIME_CONFIG.supabaseUrl ||
    !REALTIME_CONFIG.supabaseAnonKey ||
    typeof supabase === "undefined"
  ) {
    console.warn("[shadow-nod] Supabase SDK 또는 설정이 준비되지 않았습니다.");
    return;
  }

  const sbClient = supabase.createClient(
    REALTIME_CONFIG.supabaseUrl,
    REALTIME_CONFIG.supabaseAnonKey,
  );

  realtimeChannel = sbClient.channel(`shadow-nod:${roomId}`, {
    config: { broadcast: { self: false } },
  });

  const markPeerActive = (remoteLampLit = null) => {
    const wasDisconnected = !peerConnected;
    peerConnected = true;
    appMode = "together";
    if (typeof remoteLampLit === "boolean") {
      peerLampLit = remoteLampLit;
    }
    lastPeerSeenTime = millis();
    if (wasDisconnected && lampOn) {
      resetLampSessionTimer();
    }
    if (wasDisconnected) {
      triggerPeerEntryReplayIfNeeded();
      sendPresenceHeartbeat(true);
    }
  };

  realtimeChannel
    .on("broadcast", { event: "presence_ping" }, ({ payload }) => {
      if (!payload || payload.sender === clientId) return;
      markPeerActive(Boolean(payload.lampOn));
    })
    .on("broadcast", { event: "hand_update" }, ({ payload }) => {
      if (!payload || payload.sender === clientId) return;
      markPeerActive(Boolean(payload.lampOn));

      if (typeof payload.nx === "number" && typeof payload.ny === "number") {
        friendHand.hasRemote = true;
        friendHand.targetX = constrain(payload.nx, 0, 1) * width;
        friendHand.targetY = constrain(payload.ny, 0, 1) * height;
      }
      if (typeof payload.wnx === "number" && typeof payload.wny === "number") {
        friendHand.targetWristX = constrain(payload.wnx, 0, 1) * width;
        friendHand.targetWristY = constrain(payload.wny, 0, 1) * height;
      } else {
        friendHand.targetWristX = friendHand.targetX;
        friendHand.targetWristY = friendHand.targetY + 42;
      }
      if (typeof payload.inx === "number" && typeof payload.iny === "number") {
        friendHand.targetIndexX = constrain(payload.inx, 0, 1) * width;
        friendHand.targetIndexY = constrain(payload.iny, 0, 1) * height;
      } else {
        friendHand.targetIndexX = friendHand.targetX;
        friendHand.targetIndexY = friendHand.targetY - 48;
      }
      if (typeof payload.tilt === "number") {
        friendHand.targetTilt = payload.tilt;
      }
      if (typeof payload.scale === "number") {
        friendHand.targetScale = constrain(payload.scale, 1.0, 2.2);
      }
      if (typeof payload.fistCharge === "number") {
        friendHand.fistCharge = constrain(payload.fistCharge, 0, 1);
        friendWarmthGlow = max(friendWarmthGlow, friendHand.fistCharge * 0.75);
      } else if (!payload.isFistClosed) {
        friendHand.fistCharge = 0;
      }

      friendHand.isFistClosed = Boolean(payload.isFistClosed);
      friendHand.isPointing = Boolean(payload.isPointing);
      friendHand.isHalfHeart = Boolean(payload.isHalfHeart);
      friendHand.isVSign = Boolean(payload.isVSign);

      const fx = friendHand.targetX;
      const fy = friendHand.targetY;
      const efRatio = max(0.35, lampLightRatio || 1);

      if (payload.gesture === "wave") {
        spawnSandCluster(fx, fy, 4, efRatio);
        setWhisper("friend waved");
      } else if (payload.gesture === "overlap") {
        overlapPulse = max(overlapPulse, 0.85);
        spawnHeartEffect(fx, fy - 12, efRatio, 1.05);
      } else if (payload.gesture === "fist_release") {
        spawnSandCluster(fx, fy, 8, efRatio);
        friendWarmthGlow = max(friendWarmthGlow, 0.8);
        setWhisper("friend opened palm");
      } else if (payload.gesture === "warmth_share") {
        friendWarmthGlow = 0.9;
        spawnSandCluster(fx, fy, 5, efRatio);
        setWhisper("warmth shared");
      }
    })
    .on("broadcast", { event: "effect_trigger" }, ({ payload }) => {
      if (!payload || payload.sender === clientId) return;
      markPeerActive();
      const ex = constrain(payload.nx ?? 0.5, 0, 1) * width;
      const ey = constrain(payload.ny ?? 0.5, 0, 1) * height;
      const efRatio = max(0.35, lampLightRatio || 1);
      applyRemoteEffect(
        payload.effectType,
        ex,
        ey,
        payload.count || 5,
        efRatio,
      );
    })
    .on("broadcast", { event: "lamp_sync" }, ({ payload }) => {
      if (!payload || payload.sender === clientId) return;
      markPeerActive(Boolean(payload.lampOn));
      if (payload.lampOn) {
        setWhisper("friend lit lamp");
      }
    })
    .on("broadcast", { event: "nod_saved" }, ({ payload }) => {
      if (!payload || payload.sender === clientId) return;
      markPeerActive();
      if (Array.isArray(payload.clip) && payload.clip.length > 0) {
        const incoming = {
          id:
            payload.entryId ||
            `nod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: payload.createdAt || Date.now(),
          frames: payload.clip.slice(0, MAX_RECORD_FRAMES),
        };
        addEntryToNodArchive(incoming);
        setUnreadNodState(true);
        autoReplayedForPeer = false;
        syncEnvelopeAndStatusUi();
        setWhisper("new nod in mailbox");
      }
    })
    .subscribe((status) => {
      channelSubscribed = status === "SUBSCRIBED";
      if (channelSubscribed) {
        setWhisper(`room ${roomId}`);
        sendPresenceHeartbeat(true);
      } else {
        console.warn("[shadow-nod] Realtime channel status:", status);
      }
    });
}

function broadcastHandState(hand, gestureName = null) {
  if (!realtimeChannel || !channelSubscribed || !hand || !hand.center) return;
  const wristPt = hand.points && hand.points[0] ? hand.points[0] : hand.center;
  const indexPt = hand.points && hand.points[8] ? hand.points[8] : hand.center;

  const fistClosed = isHandFistClosed(hand);
  const pointing = !fistClosed && isIndexPointing(hand);
  const vSign = !fistClosed && !pointing && isVSignPose(hand);
  const halfHeart = !fistClosed && !pointing && !vSign && isHalfHeartPose(hand);

  const poseSig = `${fistClosed ? 1 : 0}${pointing ? 1 : 0}${vSign ? 1 : 0}${
    halfHeart ? 1 : 0
  }`;
  const poseChanged = poseSig !== lastSentPoseSignature;

  const now = millis();
  if (
    !gestureName &&
    !poseChanged &&
    now - lastBroadcastTime < REALTIME_CONFIG.sendIntervalMs
  ) {
    return;
  }
  lastBroadcastTime = now;
  lastSentPoseSignature = poseSig;

  realtimeChannel.send({
    type: "broadcast",
    event: "hand_update",
    payload: {
      sender: clientId,
      nx: constrain(hand.center.x / max(1, width), 0, 1),
      ny: constrain(hand.center.y / max(1, height), 0, 1),
      wnx: constrain(wristPt.x / max(1, width), 0, 1),
      wny: constrain(wristPt.y / max(1, height), 0, 1),
      inx: constrain(indexPt.x / max(1, width), 0, 1),
      iny: constrain(indexPt.y / max(1, height), 0, 1),
      tilt: estimateHandTilt(hand),
      scale: estimateHandScale(hand),
      lampOn: lampOn && !isLampFadingOut,
      fistCharge: fistCharge,
      isFistClosed: fistClosed,
      isPointing: pointing,
      isHalfHeart: halfHeart,
      isVSign: vSign,
      gesture: gestureName,
    },
  });
}

function broadcastEffect(effectType, x, y, count = 5, throttleMs = 0) {
  if (!realtimeChannel || !channelSubscribed) return;
  const now = millis();
  if (throttleMs > 0 && now - lastTrailBroadcastTime < throttleMs) {
    return;
  }
  if (throttleMs > 0) {
    lastTrailBroadcastTime = now;
  }
  realtimeChannel.send({
    type: "broadcast",
    event: "effect_trigger",
    payload: {
      sender: clientId,
      effectType,
      nx: constrain(x / max(1, width), 0, 1),
      ny: constrain(y / max(1, height), 0, 1),
      count,
    },
  });
}

function broadcastLampLit() {
  if (!realtimeChannel || !channelSubscribed) return;
  realtimeChannel.send({
    type: "broadcast",
    event: "lamp_sync",
    payload: {
      sender: clientId,
      lampOn: true,
    },
  });
}

function broadcastNodSaved(entry) {
  if (
    !realtimeChannel ||
    !channelSubscribed ||
    !entry ||
    !Array.isArray(entry.frames)
  ) {
    return;
  }
  realtimeChannel.send({
    type: "broadcast",
    event: "nod_saved",
    payload: {
      sender: clientId,
      entryId: entry.id,
      createdAt: entry.createdAt,
      clip: entry.frames.slice(0, MAX_RECORD_FRAMES),
    },
  });
}

// ==========================================
// 6. 안부 녹화·우체통 아카이빙·재생 함수
// ==========================================
function loadNodArchiveFromStorage() {
  try {
    const raw = localStorage.getItem(NOD_ARCHIVE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && Array.isArray(item.frames));
  } catch (e) {
    return [];
  }
}

function saveNodArchiveToStorage(list) {
  try {
    localStorage.setItem(
      NOD_ARCHIVE_KEY,
      JSON.stringify(list.slice(0, MAX_ARCHIVE_ITEMS)),
    );
  } catch (e) {}
}

function addEntryToNodArchive(entry) {
  if (!entry || !Array.isArray(entry.frames) || entry.frames.length === 0) {
    return;
  }
  const filtered = nodArchive.filter((item) => item.id !== entry.id);
  nodArchive = [entry, ...filtered].slice(0, MAX_ARCHIVE_ITEMS);
  saveNodArchiveToStorage(nodArchive);
}

function deleteArchivedNodById(entryId) {
  nodArchive = nodArchive.filter((item) => item.id !== entryId);
  saveNodArchiveToStorage(nodArchive);
  syncEnvelopeAndStatusUi();
}

function loadUnreadNodState() {
  try {
    return localStorage.getItem(NOD_UNREAD_KEY) === "1";
  } catch (e) {
    return false;
  }
}

function setUnreadNodState(unread) {
  hasUnreadNod = Boolean(unread);
  try {
    localStorage.setItem(NOD_UNREAD_KEY, hasUnreadNod ? "1" : "0");
  } catch (e) {}
}

function recordNodEffect(effectType, x, y, count = 4) {
  if (!isRecordingNod) return;
  pendingNodEffects.push({
    type: effectType,
    nx: constrain(x / max(1, width), 0, 1),
    ny: constrain(y / max(1, height), 0, 1),
    count,
  });
}

function startRecordingNod() {
  envelopeMenuOpen = true;
  mailboxDrawerOpen = false;
  isRecordingNod = true;
  isReplayingNod = false;
  draftClip = [];
  pendingNodEffects = [];
  lampOn = true;
  isLampFadingOut = false;
  lampLightRatio = 1;
  resetLampSessionTimer();
  if (healingAudio && !healingAudio.active) {
    healingAudio.fadeIn(1.2);
  }
  syncEnvelopeAndStatusUi();
  setWhisper("recording...");
}

function saveRecordedNod() {
  if (draftClip.length > 0) {
    const newEntry = {
      id: `nod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      frames: draftClip.slice(),
    };
    addEntryToNodArchive(newEntry);
    draftClip = [];
    setUnreadNodState(true);
    broadcastNodSaved(newEntry);
    setWhisper("archived in mailbox");
  } else {
    setWhisper("nothing to save");
  }
  isRecordingNod = false;
  envelopeMenuOpen = false;
  syncEnvelopeAndStatusUi();
}

function captureNodFrame(hand, didWave) {
  if (!isRecordingNod) return;
  let nx = 0.5;
  let ny = 0.5;
  let tilt = 0;
  let handScale = 1.45;

  if (hand && hand.center) {
    nx = constrain(hand.center.x / max(1, width), 0, 1);
    ny = constrain(hand.center.y / max(1, height), 0, 1);
    tilt = estimateHandTilt(hand);
    handScale = estimateHandScale(hand);
  } else if (mouseX > 0 && mouseY > 0) {
    nx = constrain(mouseX / max(1, width), 0, 1);
    ny = constrain(mouseY / max(1, height), 0, 1);
  }

  const pointing = Boolean(hand && isIndexPointing(hand));
  const halfHeart = Boolean(hand && isHalfHeartPose(hand));
  const vSign = Boolean(hand && isVSignPose(hand));
  const trailPos = pointing ? getPointingTrailPos(hand) : null;
  const effectsSnapshot = pendingNodEffects.slice();
  pendingNodEffects = [];

  draftClip.push({
    nx,
    ny,
    tilt,
    scale: handScale,
    wave: Boolean(didWave),
    pointing,
    halfHeart,
    vSign,
    trailNx: trailPos ? constrain(trailPos.x / max(1, width), 0, 1) : nx,
    trailNy: trailPos ? constrain(trailPos.y / max(1, height), 0, 1) : ny,
    fistCharge: fistCharge,
    isFistClosed: isHandFistClosed(hand),
    effects: effectsSnapshot,
  });

  if (draftClip.length === 1 || draftClip.length % 10 === 0) {
    syncEnvelopeAndStatusUi();
  }
  if (draftClip.length >= MAX_RECORD_FRAMES) {
    saveRecordedNod();
  }
}

function playArchivedNodById(entryId) {
  const found = nodArchive.find((item) => item.id === entryId);
  if (!found || !Array.isArray(found.frames) || found.frames.length === 0) {
    setWhisper("no saved nod");
    return;
  }
  if (!lampOn) {
    lampOn = true;
    isLampFadingOut = false;
    lampLightRatio = 1;
    resetLampSessionTimer();
    if (healingAudio && !healingAudio.active) {
      healingAudio.fadeIn(1.2);
    }
  }
  activeReplayClip = found.frames.slice();
  isRecordingNod = false;
  isReplayingNod = true;
  mailboxDrawerOpen = false;
  setUnreadNodState(false);
  replayIndex = 0;
  lastReplayFrameTime = millis();
  syncEnvelopeAndStatusUi();
  setWhisper("replaying nod");
}

function triggerReplayFrameEffects(frame, px, py, ratio) {
  if (frame.wave) {
    spawnSandCluster(px, py, 4, ratio);
  }
  if (frame.halfHeart && frameCount % 8 === 0) {
    spawnHeartEffect(px, py - 14, ratio, 0.95);
  }
  if (frame.vSign && frameCount % 8 === 0) {
    spawnVStarEffect(px, py - 34, ratio, 1.0);
  }
  if (frame.pointing) {
    const tx = (frame.trailNx ?? frame.nx) * width;
    const ty = (frame.trailNy ?? frame.ny) * height;
    spawnSandCluster(tx, ty, 2, ratio);
  }
  if (Array.isArray(frame.effects)) {
    for (const ef of frame.effects) {
      const ex = ef.nx * width;
      const ey = ef.ny * height;
      applyRemoteEffect(ef.type, ex, ey, ef.count || 5, ratio);
    }
  }
}

function updateReplayNod(ratio) {
  if (!isReplayingNod) return;
  const playRatio = max(0.8, ratio);
  if (!activeReplayClip || activeReplayClip.length === 0) {
    isReplayingNod = false;
    return;
  }
  const frame = activeReplayClip[replayIndex];
  const px = frame.nx * width;
  const py = frame.ny * height;
  const clipScale = frame.scale || 1.45;
  const pts = buildPoseHand(
    px,
    py,
    frame.tilt || 0,
    {
      isFist: Boolean(frame.isFistClosed || (frame.fistCharge || 0) > 0.35),
      isPointing: Boolean(frame.pointing),
      isHalfHeart: Boolean(frame.halfHeart),
      isVSign: Boolean(frame.vSign),
    },
    clipScale,
  );
  const center = p5.Vector.lerp(pts[0], pts[9], 0.52);
  renderTrueHandShadow({ points: pts, center: center }, 0.85 * playRatio, true);

  if (frame.pointing && frameCount % 2 === 0) {
    const tx = (frame.trailNx ?? frame.nx) * width;
    const ty = (frame.trailNy ?? frame.ny) * height;
    savedTrail.push({
      x: tx,
      y: ty,
      spread: random(4, 14),
      createdAt: millis(),
    });
    if (savedTrail.length > 140) savedTrail.shift();
  }
  drawSandTrail(savedTrail, 195 * playRatio);

  if (millis() - lastReplayFrameTime >= 33) {
    lastReplayFrameTime = millis();
    triggerReplayFrameEffects(frame, px, py, playRatio);
    replayIndex++;
    if (replayIndex >= activeReplayClip.length) {
      isReplayingNod = false;
      setWhisper("nod ended");
    }
  }
}

// ==========================================
// 7. 메인 렌더링 루프
// ==========================================
function draw() {
  background(7, 11, 20);

  sendPresenceHeartbeat(false);

  if (peerConnected && millis() - lastPeerSeenTime > 18000) {
    peerConnected = false;
    peerLampLit = false;
    appMode = "alone";
    friendHand.fistCharge = 0;
    friendHand.isFistClosed = false;
    friendHand.isPointing = false;
    friendHand.isHalfHeart = false;
    friendHand.isVSign = false;
    friendHand.hasRemote = false;
  } else if (peerConnected) {
    appMode = "together";
    triggerPeerEntryReplayIfNeeded();
  } else {
    appMode = "alone";
  }

  const breath = 0.5 + 0.5 * sin(frameCount * 0.032);
  const targetPeerGlow = peerConnected
    ? (peerLampLit ? 1.0 : 0.65) * (0.76 + 0.24 * breath)
    : 0;
  peerPresenceGlow = lerp(peerPresenceGlow, targetPeerGlow, 0.08);
  friendWarmthGlow = max(friendHand.fistCharge * 0.7, friendWarmthGlow - 0.015);

  const ratio = updateLampThreeMinuteCycle();

  drawPastelWallpaper(ratio);
  drawAmbientSky(ratio);
  drawMoonlightGlow(ratio);
  drawSmallNightWindow(ratio);
  drawCornerLamp(ratio);
  drawTopRightStarGraphic();
  drawTopRightEnvelopeButton();
  drawTopRightMailboxLogo();

  let hand = getSmoothHandData();

  if (appMode === "together" && ratio > 0.01) {
    updateFriendShadow(ratio);
    if (hand) {
      lastWarmthHandPos = hand.center.copy();
      renderTrueHandShadow(hand, 0.85 * ratio, true);
      let didWave = runGestures(hand, ratio);
      captureNodFrame(hand, didWave);
      broadcastHandState(hand);
    } else {
      fistCharge = max(0, fistCharge - 0.05);
      warmthBridge = max(0, warmthBridge - 0.045);
      wasFistClosed = false;
      captureNodFrame(null, false);
    }
    drawWarmthBridge(ratio);
    drawEncounterGlow(ratio);
  } else if (appMode === "alone") {
    overlapHold = max(0, overlapHold - 0.04);
    warmthBridge = max(0, warmthBridge - 0.05);
    if (ratio > 0.01 && hand) {
      renderTrueHandShadow(hand, 0.85 * ratio, true);
      let didWave = runGestures(hand, ratio);
      captureNodFrame(hand, didWave);
      broadcastHandState(hand);
    } else {
      fistCharge = max(0, fistCharge - 0.05);
      wasFistClosed = false;
      captureNodFrame(null, false);
    }
  }

  const nowMs = millis();
  pruneExpiredTrail(savedTrail, nowMs);
  pruneExpiredTrail(friendTrail, nowMs);

  if (lampOn && hand && isIndexPointing(hand)) {
    let trailPos = getPointingTrailPos(hand);
    if (frameCount % 2 === 0) {
      savedTrail.push({
        x: trailPos.x,
        y: trailPos.y,
        spread: random(3, 11),
        createdAt: nowMs,
      });
      if (savedTrail.length > 140) savedTrail.shift();
      broadcastEffect("trail", trailPos.x, trailPos.y, 1, 160);
    }
  }

  if (lampOn && friendHand.hasRemote && friendHand.isPointing && ratio > 0.01) {
    if (frameCount % 2 === 0) {
      friendTrail.push({
        x: friendHand.indexX,
        y: friendHand.indexY,
        spread: random(3, 11),
        createdAt: nowMs,
      });
      if (friendTrail.length > 140) friendTrail.shift();
    }
  }

  if (lampOn && savedTrail.length > 0) {
    drawSandTrail(savedTrail, 210 * max(0.2, ratio), nowMs);
  } else if (!lampOn && fadingTrail) {
    trailAlpha -= 2.0;
    drawSandTrail(savedTrail, max(0, trailAlpha), nowMs);
    if (trailAlpha <= 0 || savedTrail.length === 0) {
      fadingTrail = false;
      savedTrail = [];
      setWhisper("faded");
    }
  }

  if (lampOn && friendTrail.length > 0) {
    drawSandTrail(friendTrail, 195 * max(0.2, ratio), nowMs);
  } else if (!lampOn && friendTrail.length > 0) {
    friendTrail = [];
  }

  updateReplayNod(ratio);
  updateHeartEffects();
  updateVStarEffects();
  updateLightRays();
  updateSandDust();
  drawBottomModeLabel(ratio);
}

function drawBottomModeLabel(ratio) {
  push();
  textAlign(CENTER, CENTER);
  textSize(12);
  noStroke();
  const alpha = lerp(105, 175, ratio);
  fill(218, 226, 242, alpha);
  text(appMode === "together" ? "together" : "alone", width * 0.5, height - 26);
  pop();
}

function isIndexPointing(hand) {
  if (!hand || !hand.points || hand.points.length < 21) {
    return manualPointingActive;
  }
  if (!hand.isWebcam) {
    return manualPointingActive;
  }
  let pts = hand.points;
  let wrist = pts[0];
  let palmSize = max(1, dist(wrist.x, wrist.y, pts[9].x, pts[9].y));
  let dIndex = dist(wrist.x, wrist.y, pts[8].x, pts[8].y) / palmSize;
  let dMiddle = dist(wrist.x, wrist.y, pts[12].x, pts[12].y) / palmSize;
  let dRing = dist(wrist.x, wrist.y, pts[16].x, pts[16].y) / palmSize;
  let dPinky = dist(wrist.x, wrist.y, pts[20].x, pts[20].y) / palmSize;
  return dIndex > 1.42 && dMiddle < 1.32 && dRing < 1.32 && dPinky < 1.38;
}

function getPointingTrailPos(hand) {
  if (hand && hand.points && hand.points[8]) {
    return hand.points[8];
  }
  if (hand && hand.center) {
    return hand.center;
  }
  return createVector(mouseX, mouseY);
}

function getPointerActivePos() {
  if (mouseX > 0 && mouseY > 0 && (mouseIsPressed || touches.length > 0)) {
    return createVector(mouseX, mouseY);
  }
  if (touches && touches.length > 0) {
    return createVector(touches[0].x, touches[0].y);
  }
  if (
    mouseX > 0 &&
    mouseY > 0 &&
    (!cameraEnabled || manualPointingActive || isRecordingNod)
  ) {
    return createVector(mouseX, mouseY);
  }
  return null;
}

function getSmoothHandData() {
  if (
    lampOn &&
    cameraEnabled &&
    rawLandmarks &&
    millis() - lastHandSeenTime < 250
  ) {
    let mapped = rawLandmarks.map((lm) => {
      let x = lm.x * width;
      let y = lm.y * height;
      return createVector(x, y);
    });
    if (!smoothLandmarks || smoothLandmarks.length !== mapped.length) {
      smoothLandmarks = mapped.map((v) => v.copy());
    } else {
      for (let i = 0; i < mapped.length; i++) {
        smoothLandmarks[i].lerp(mapped[i], 0.62);
      }
    }
    let center = p5.Vector.lerp(smoothLandmarks[0], smoothLandmarks[9], 0.52);
    return { points: smoothLandmarks, center: center, isWebcam: true };
  }

  smoothLandmarks = null;
  const ptr = getPointerActivePos();
  if (lampOn && ptr) {
    let vx = ptr.x - (prevCenter ? prevCenter.x : ptr.x);
    let vy = ptr.y - (prevCenter ? prevCenter.y : ptr.y);
    let tilt = constrain(vx * 0.012 + vy * 0.004, -0.35, 0.35);
    let pts = buildPoseHand(
      ptr.x,
      ptr.y,
      tilt,
      {
        isFist: manualFistHeld,
        isPointing: manualPointingActive,
        isHalfHeart: false,
        isVSign: false,
      },
      1.45,
    );
    let center = p5.Vector.lerp(pts[0], pts[9], 0.52);
    return { points: pts, center: center, isWebcam: false };
  }

  return null;
}

function buildPoseHand(cx, cy, tilt, pose = {}, handScale = 1.45) {
  let pts = new Array(21);
  const s = handScale;
  const isFist = Boolean(pose.isFist);
  const isPointing = Boolean(pose.isPointing && !isFist);
  const isVSign = Boolean(pose.isVSign && !isFist && !isPointing);
  const isHalfHeart = Boolean(
    pose.isHalfHeart && !isFist && !isPointing && !isVSign,
  );

  function rot(dx, dy) {
    const sx = dx * s;
    const sy = dy * s;
    let rx = sx * cos(tilt) - sy * sin(tilt);
    let ry = sx * sin(tilt) + sy * cos(tilt);
    return createVector(cx + rx, cy + ry);
  }

  pts[0] = rot(0, 48);
  pts[1] = rot(-24, 28);
  pts[2] = rot(-44, 10);
  pts[3] = rot(-52, -4);
  pts[4] = rot(isFist ? -32 : -68, isFist ? -16 : -22);

  let indexTip = { x: -30, y: -68 };
  let middleTip = { x: -8, y: -78 };
  let ringTip = { x: 14, y: -72 };
  let pinkyTip = { x: 34, y: -56 };

  if (isFist) {
    indexTip = { x: -20, y: -30 };
    middleTip = { x: -6, y: -34 };
    ringTip = { x: 10, y: -31 };
    pinkyTip = { x: 22, y: -26 };
  } else if (isPointing) {
    indexTip = { x: -22, y: -86 };
    middleTip = { x: -7, y: -34 };
    ringTip = { x: 10, y: -31 };
    pinkyTip = { x: 22, y: -26 };
  } else if (isVSign) {
    indexTip = { x: -34, y: -84 };
    middleTip = { x: 14, y: -84 };
    ringTip = { x: 10, y: -31 };
    pinkyTip = { x: 22, y: -26 };
  } else if (isHalfHeart) {
    indexTip = { x: -16, y: -62 };
    middleTip = { x: -12, y: -64 };
    ringTip = { x: 4, y: -58 };
    pinkyTip = { x: 18, y: -50 };
  }

  const fingers = [
    { s: 5, bx: -24, by: -14, tx: indexTip.x, ty: indexTip.y },
    { s: 9, bx: -8, by: -18, tx: middleTip.x, ty: middleTip.y },
    { s: 13, bx: 10, by: -16, tx: ringTip.x, ty: ringTip.y },
    { s: 17, bx: 25, by: -10, tx: pinkyTip.x, ty: pinkyTip.y },
  ];

  for (let f of fingers) {
    for (let k = 0; k < 4; k++) {
      let t = k / 3;
      pts[f.s + k] = rot(lerp(f.bx, f.tx, t), lerp(f.by, f.ty, t));
    }
  }
  return pts;
}

function renderTrueHandShadow(hand, alphaScale, withRimLight) {
  if (alphaScale <= 0) return;
  let pts = hand.points;
  let handScale = dist(pts[0].x, pts[0].y, pts[9].x, pts[9].y);
  handScale = constrain(handScale, 60, 260);

  shadowLayer.clear();
  shadowLayer.push();
  shadowLayer.fill(5, 8, 16, 255);
  shadowLayer.noStroke();

  let palmPoints = [pts[0], pts[1], pts[2], pts[5], pts[9], pts[13], pts[17]];
  let hull = computeConvexHull(palmPoints);
  if (hull.length >= 3) {
    shadowLayer.beginShape();
    for (let p of hull) {
      shadowLayer.vertex(p.x, p.y);
    }
    shadowLayer.endShape(CLOSE);
  }

  let palmMid = p5.Vector.lerp(pts[0], pts[9], 0.5);
  shadowLayer.ellipse(palmMid.x, palmMid.y, handScale * 0.72, handScale * 0.78);

  let wrist = pts[0];
  let armVec = p5.Vector.sub(wrist, palmMid).normalize();
  let forearmTip = p5.Vector.add(
    wrist,
    p5.Vector.mult(armVec, handScale * 0.65),
  );
  drawSmoothBone(
    shadowLayer,
    wrist,
    forearmTip,
    handScale * 0.44,
    handScale * 0.36,
  );

  let chains = [
    [0, 1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
    [17, 18, 19, 20],
  ];

  for (let cIdx = 0; cIdx < chains.length; cIdx++) {
    let chain = chains[cIdx];
    let rStart = cIdx === 0 ? handScale * 0.23 : handScale * 0.17;
    let rEnd = cIdx === 0 ? handScale * 0.13 : handScale * 0.095;
    for (let i = 0; i < chain.length - 1; i++) {
      let a = pts[chain[i]];
      let b = pts[chain[i + 1]];
      let w1 = map(i, 0, chain.length - 1, rStart, rEnd);
      let w2 = map(i + 1, 0, chain.length - 1, rStart, rEnd);
      drawSmoothBone(shadowLayer, a, b, w1, w2);
    }
  }

  shadowLayer.pop();

  let blurPx = withRimLight ? 15 : 20;
  push();
  if (withRimLight) {
    drawingContext.shadowColor = `rgba(246, 231, 193, ${0.22 * alphaScale})`;
    drawingContext.shadowBlur = 18;
  }
  drawingContext.filter = `blur(${blurPx}px)`;
  tint(255, (withRimLight ? 215 : 165) * alphaScale);
  image(shadowLayer, 0, 0);
  drawingContext.filter = "none";
  drawingContext.shadowBlur = 0;
  noTint();
  pop();
}

function drawSmoothBone(pg, p1, p2, w1, w2) {
  let d = dist(p1.x, p1.y, p2.x, p2.y);
  if (d < 0.5) return;
  let nx = -(p2.y - p1.y) / d;
  let ny = (p2.x - p1.x) / d;
  pg.noStroke();
  pg.quad(
    p1.x + nx * w1 * 0.5,
    p1.y + ny * w1 * 0.5,
    p2.x + nx * w2 * 0.5,
    p2.y + ny * w2 * 0.5,
    p2.x - nx * w2 * 0.5,
    p2.y - ny * w2 * 0.5,
    p1.x - nx * w1 * 0.5,
    p1.y - ny * w1 * 0.5,
  );
  pg.circle(p1.x, p1.y, w1);
  pg.circle(p2.x, p2.y, w2);
}

function computeConvexHull(points) {
  let pts = points
    .slice()
    .sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  if (pts.length <= 2) return pts;
  const cross = (o, a, b) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  let lower = [];
  for (let p of pts) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0
    ) {
      lower.pop();
    }
    lower.push(p);
  }
  let upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    let p = pts[i];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0
    ) {
      upper.pop();
    }
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function updateFriendShadow(ratio) {
  friendHand.t += 0.012;
  if (friendHand.hasRemote && millis() - lastPeerSeenTime < 18000) {
    friendHand.x = lerp(friendHand.x, friendHand.targetX, 0.36);
    friendHand.y = lerp(friendHand.y, friendHand.targetY, 0.36);
    friendHand.wristX = lerp(friendHand.wristX, friendHand.targetWristX, 0.36);
    friendHand.wristY = lerp(friendHand.wristY, friendHand.targetWristY, 0.36);
    friendHand.indexX = lerp(friendHand.indexX, friendHand.targetIndexX, 0.36);
    friendHand.indexY = lerp(friendHand.indexY, friendHand.targetIndexY, 0.36);
    friendHand.tilt = lerp(friendHand.tilt, friendHand.targetTilt, 0.32);
    friendHand.scale = lerp(friendHand.scale, friendHand.targetScale, 0.3);
  } else {
    friendHand.hasRemote = false;
    friendHand.x = width / 2 + cos(friendHand.t) * 60;
    friendHand.y = height / 2 + sin(friendHand.t * 0.85) * 42;
    friendHand.wristX = friendHand.x;
    friendHand.wristY = friendHand.y + 42;
    friendHand.indexX = friendHand.x;
    friendHand.indexY = friendHand.y - 48;
    friendHand.tilt = PI + sin(friendHand.t * 0.7) * 0.2;
    friendHand.scale = 1.45;
  }

  const remoteIsFist = Boolean(
    friendHand.isFistClosed || friendHand.fistCharge > 0.35,
  );
  const remoteIsPointing = Boolean(friendHand.isPointing && !remoteIsFist);
  const remoteIsVSign = Boolean(
    friendHand.isVSign && !remoteIsFist && !remoteIsPointing,
  );
  const remoteIsHalfHeart = Boolean(
    friendHand.isHalfHeart &&
    !remoteIsFist &&
    !remoteIsPointing &&
    !remoteIsVSign,
  );

  let fPts = buildPoseHand(
    friendHand.x,
    friendHand.y,
    friendHand.hasRemote ? friendHand.tilt : PI + sin(friendHand.t * 0.7) * 0.2,
    {
      isFist: remoteIsFist,
      isPointing: remoteIsPointing,
      isHalfHeart: remoteIsHalfHeart,
      isVSign: remoteIsVSign,
    },
    friendHand.scale,
  );
  let fCenter = p5.Vector.lerp(fPts[0], fPts[9], 0.5);
  renderTrueHandShadow({ points: fPts, center: fCenter }, 0.78 * ratio, true);

  if (friendHand.hasRemote && ratio > 0.01) {
    if (remoteIsHalfHeart && frameCount % 12 === 0) {
      spawnHeartEffect(friendHand.x, friendHand.y - 16, ratio, 0.92);
    }
    if (remoteIsVSign && frameCount % 12 === 0) {
      spawnVStarEffect(friendHand.x, friendHand.y - 36, ratio, 0.95);
    }
  }

  if (friendWarmthGlow > 0.02 && ratio > 0) {
    push();
    const ctx = drawingContext;
    const fgR = min(width, height) * (0.12 + 0.1 * friendWarmthGlow);
    const fGrad = ctx.createRadialGradient(
      friendHand.x,
      friendHand.y,
      3,
      friendHand.x,
      friendHand.y,
      fgR,
    );
    fGrad.addColorStop(
      0,
      `rgba(255, 244, 212, ${0.24 * friendWarmthGlow * ratio})`,
    );
    fGrad.addColorStop(
      0.48,
      `rgba(238, 204, 134, ${0.11 * friendWarmthGlow * ratio})`,
    );
    fGrad.addColorStop(1, "rgba(7, 11, 20, 0)");
    ctx.save();
    ctx.fillStyle = fGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    pop();
  }
}

function drawWarmthBridge(ratio) {
  if (ratio <= 0 || warmthBridge <= 0.02 || !lastWarmthHandPos) return;
  push();
  const ctx = drawingContext;
  const ax = lastWarmthHandPos.x;
  const ay = lastWarmthHandPos.y;
  const bx = friendHand.x;
  const by = friendHand.y;
  const mx = (ax + bx) * 0.5;
  const my = (ay + by) * 0.5;
  const span = max(40, dist(ax, ay, bx, by));
  const bridgeR = span * 0.65 + min(width, height) * 0.1;
  const grad = ctx.createRadialGradient(mx, my, 6, mx, my, bridgeR);
  grad.addColorStop(0, `rgba(255, 245, 214, ${0.25 * warmthBridge * ratio})`);
  grad.addColorStop(
    0.45,
    `rgba(240, 206, 134, ${0.13 * warmthBridge * ratio})`,
  );
  grad.addColorStop(1, "rgba(7, 11, 20, 0)");
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  noStroke();
  for (let i = 0; i < 5; i++) {
    let travel = (frameCount * 0.016 + i * 0.2) % 1;
    let px = lerp(ax, bx, travel);
    let py =
      lerp(ay, by, travel) + sin(travel * PI + frameCount * 0.05 + i) * 8;
    let pAlpha = sin(travel * PI) * 175 * warmthBridge * ratio;
    fill(255, 244, 210, pAlpha);
    circle(px, py, 2.2 + sin(travel * PI) * 1.6);
  }
  pop();
}

function drawEncounterGlow(ratio) {
  if (ratio <= 0) return;
  overlapPulse = max(0, overlapPulse - 0.025);
  const intensity = max(overlapHold * 0.75, overlapPulse);
  if (intensity <= 0.01) return;
  push();
  const ctx = drawingContext;
  const mx = (width * 0.5 + friendHand.x) * 0.5;
  const my = (height * 0.48 + friendHand.y) * 0.5;
  const radius = min(width, height) * (0.18 + 0.16 * intensity);
  const grad = ctx.createRadialGradient(mx, my, 4, mx, my, radius);
  grad.addColorStop(0, `rgba(255, 244, 212, ${0.22 * intensity * ratio})`);
  grad.addColorStop(0.45, `rgba(238, 206, 138, ${0.1 * intensity * ratio})`);
  grad.addColorStop(1, "rgba(7, 11, 20, 0)");
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
  pop();
}

function drawFistWarmth(center, palmSize, charge, ratio) {
  if (charge <= 0.01 || ratio <= 0) return;
  push();
  const ctx = drawingContext;
  const pulse = 0.86 + 0.14 * sin(frameCount * 0.08);
  const coreR = palmSize * (0.34 + 0.32 * charge) * pulse;
  const haloR = palmSize * (0.85 + 0.9 * charge);
  const grad = ctx.createRadialGradient(
    center.x,
    center.y,
    2,
    center.x,
    center.y,
    haloR,
  );
  grad.addColorStop(0, `rgba(255, 246, 218, ${0.34 * charge * ratio})`);
  grad.addColorStop(0.35, `rgba(244, 204, 128, ${0.18 * charge * ratio})`);
  grad.addColorStop(0.75, `rgba(180, 138, 78, ${0.06 * charge * ratio})`);
  grad.addColorStop(1, "rgba(7, 11, 20, 0)");
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  noStroke();
  for (let i = 0; i < 6; i++) {
    let ang = frameCount * 0.04 + (TWO_PI / 6) * i;
    let distFromCenter = (1 - charge * 0.65) * palmSize * 0.58;
    let px = center.x + cos(ang) * distFromCenter;
    let py = center.y + sin(ang) * distFromCenter;
    fill(255, 243, 205, 150 * charge * ratio);
    circle(px, py, 2.2 + charge * 1.4);
  }
  fill(255, 245, 214, 130 * charge * ratio);
  circle(center.x, center.y, coreR * 0.42);
  pop();
}

function drawHeartShape(x, y, size) {
  beginShape();
  vertex(x, y + size * 0.35);
  bezierVertex(
    x - size * 0.68,
    y - size * 0.12,
    x - size * 0.48,
    y - size * 0.78,
    x,
    y - size * 0.34,
  );
  bezierVertex(
    x + size * 0.48,
    y - size * 0.78,
    x + size * 0.68,
    y - size * 0.12,
    x,
    y + size * 0.35,
  );
  endShape(CLOSE);
}

function spawnHeartEffect(x, y, alphaScale = 1, scale = 1) {
  if (heartEffects.length >= 24) heartEffects.shift();
  heartEffects.push({
    x: x + random(-8, 8),
    y: y + random(-6, 6),
    vx: random(-0.35, 0.35),
    vy: random(-1.1, -0.55),
    size: random(13, 19) * scale,
    swayPhase: random(TWO_PI),
    alpha: 215 * max(0.25, alphaScale),
  });
}

function updateHeartEffects() {
  for (let i = heartEffects.length - 1; i >= 0; i--) {
    const h = heartEffects[i];
    h.x += h.vx + sin(frameCount * 0.05 + h.swayPhase) * 0.32;
    h.y += h.vy;
    h.alpha -= 3.1;
    if (h.alpha <= 0) {
      heartEffects.splice(i, 1);
      continue;
    }
    push();
    noStroke();
    fill(255, 178, 194, h.alpha);
    drawHeartShape(h.x, h.y, h.size);
    pop();
  }
}

function spawnVStarEffect(x, y, alphaScale = 1, scale = 1) {
  if (vStarEffects.length >= 24) vStarEffects.shift();
  vStarEffects.push({
    x: x + random(-10, 10),
    y: y + random(-10, 6),
    vx: random(-0.4, 0.4),
    vy: random(-1.05, -0.45),
    outerR: random(9, 13) * scale,
    innerR: random(4, 5.8) * scale,
    rot: random(-0.25, 0.25),
    vRot: random(-0.025, 0.025),
    alpha: 225 * max(0.25, alphaScale),
  });
}

function updateVStarEffects() {
  for (let i = vStarEffects.length - 1; i >= 0; i--) {
    const st = vStarEffects[i];
    st.x += st.vx;
    st.y += st.vy;
    st.rot += st.vRot;
    st.alpha -= 3.4;
    if (st.alpha <= 0) {
      vStarEffects.splice(i, 1);
      continue;
    }
    push();
    translate(st.x, st.y);
    rotate(st.rot);
    noStroke();
    fill(255, 228, 148, st.alpha);
    drawCuteStarShape(st.outerR, st.innerR, 5);
    fill(255, 250, 224, st.alpha * 0.85);
    circle(0, 0, st.innerR * 0.9);
    pop();
  }
}

function runGestures(hand, ratio) {
  let c = hand.center;
  let pts = hand.points;
  let didWave = false;
  let wrist = pts[0];
  let palmSize = max(1, dist(wrist.x, wrist.y, pts[9].x, pts[9].y));
  let isFistClosed = isHandFistClosed(hand);
  let pointing = !isFistClosed && isIndexPointing(hand);
  let vSign = !isFistClosed && !pointing && isVSignPose(hand);
  let halfHeart = !isFistClosed && !pointing && !vSign && isHalfHeartPose(hand);
  const nowMs = millis();

  if (hand.isWebcam && pointing) {
    if (frameCount % 3 === 0) {
      spawnSandCluster(pts[8].x, pts[8].y, 2, ratio);
      recordNodEffect("sand", pts[8].x, pts[8].y, 2);
      broadcastEffect("sand", pts[8].x, pts[8].y, 2, 180);
    }
    if (appMode !== "alone") {
      setWhisper("starlight");
    }
  }

  if (hand.isWebcam && vSign) {
    if (nowMs - lastVStarSpawnTime > 240) {
      lastVStarSpawnTime = nowMs;
      const vx = (pts[8].x + pts[12].x) * 0.5;
      const vy = (pts[8].y + pts[12].y) * 0.5 - 16;
      spawnVStarEffect(vx, vy, ratio, 1.05);
      recordNodEffect("vstar", vx, vy, 1);
      broadcastEffect("vstar", vx, vy, 1, 260);
      setWhisper("v star");
    }
  }

  if (hand.isWebcam && halfHeart) {
    if (nowMs - lastHeartSpawnTime > 260) {
      lastHeartSpawnTime = nowMs;
      const hx = c.x;
      const hy = c.y - palmSize * 0.35;
      spawnHeartEffect(hx, hy, ratio, 1.0);
      recordNodEffect("heart", hx, hy, 1);
      broadcastEffect("heart", hx, hy, 1, 280);
      setWhisper("heart");
    }
  }

  if (isFistClosed) {
    fistCharge = min(1.0, fistCharge + 0.055);
    wasFistClosed = true;
    drawFistWarmth(c, palmSize, fistCharge, ratio);
    setWhisper("holding warmth");
  } else {
    if (wasFistClosed && fistCharge > 0.28) {
      let burstCount = floor(8 + fistCharge * 10);
      spawnSandCluster(c.x, c.y, burstCount, ratio);
      recordNodEffect("sand", c.x, c.y, burstCount);
      overlapPulse = max(overlapPulse, fistCharge * 0.6);
      setWhisper("released");
      broadcastHandState(hand, "fist_release");
    }
    wasFistClosed = false;
    fistCharge = max(0, fistCharge - 0.045);
    if (fistCharge > 0.02) {
      drawFistWarmth(c, palmSize, fistCharge, ratio);
    }
  }

  let dToFriend = dist(c.x, c.y, friendHand.x, friendHand.y);
  if (fistCharge > 0.15 && dToFriend < 190) {
    let proximity = map(dToFriend, 190, 45, 0.15, 1.0, true);
    let targetBridge = min(1.0, fistCharge * proximity * 1.15);
    warmthBridge = lerp(warmthBridge, targetBridge, 0.16);
    friendWarmthGlow = max(friendWarmthGlow, warmthBridge * 0.85);
    if (frameCount % 4 === 0) {
      const mx = lerp(c.x, friendHand.x, 0.55);
      const my = lerp(c.y, friendHand.y, 0.55);
      spawnSandCluster(mx, my, 2, ratio * warmthBridge);
      recordNodEffect("sand", mx, my, 2);
      broadcastEffect("sand", mx, my, 2, 220);
    }
    if (dToFriend < 95 && fistCharge > 0.22) {
      let transfer = min(fistCharge * 0.04, 0.025);
      fistCharge = max(0.12, fistCharge - transfer);
      setWhisper("passing warmth");
      if (frameCount % 18 === 0) {
        broadcastHandState(hand, "warmth_share");
      }
    } else {
      setWhisper("warmth reaching");
    }
  } else {
    warmthBridge = max(0, warmthBridge - 0.045);
  }

  if (prevCenter) {
    let speed = dist(c.x, c.y, prevCenter.x, prevCenter.y);
    if (speed > 12) {
      didWave = true;
      spawnSandCluster(c.x, c.y, 2, ratio);
      recordNodEffect("sand", c.x, c.y, 2);
      if (
        !isFistClosed &&
        warmthBridge <= 0.1 &&
        !pointing &&
        !vSign &&
        !halfHeart
      ) {
        setWhisper("wave");
        broadcastHandState(hand, "wave");
      }
    }
  }
  prevCenter = c.copy();

  if (dToFriend < 88) {
    overlapHold = min(1.0, overlapHold + 0.08);
    overlapPulse = max(overlapPulse, 0.55);
    const ox = (c.x + friendHand.x) * 0.5;
    const oy = (c.y + friendHand.y) * 0.5;
    spawnSandCluster(ox, oy, 3, ratio);
    recordNodEffect("sand", ox, oy, 3);
    if (nowMs - lastHeartSpawnTime > 320) {
      lastHeartSpawnTime = nowMs;
      spawnHeartEffect(ox, oy - 12, ratio, 1.05);
      recordNodEffect("heart", ox, oy - 12, 1);
      broadcastEffect("heart", ox, oy - 12, 1, 320);
    }
    if (fistCharge <= 0.15) {
      setWhisper("overlap");
    }
    if (!wasOverlapping) {
      wasOverlapping = true;
      overlapPulse = 1.0;
      if (navigator.vibrate) navigator.vibrate(40);
      broadcastHandState(hand, "overlap");
    }
  } else {
    overlapHold = max(0, overlapHold - 0.05);
    wasOverlapping = false;
  }

  return didWave;
}

// ==========================================
// 8. 파스텔 패브릭 벽지·전등·우측 상단 별 / 편지 봉투 / 우체통 로고
// ==========================================
function getCornerLampCenter() {
  return { x: 68, y: height - 68, r: 22 };
}

function getTopRightStarCenter() {
  return { x: width - 56, y: 54, r: 22 };
}

function getTopRightEnvelopeCenter() {
  return { x: width - 56, y: 108, r: 24 };
}

function getTopRightMailboxCenter() {
  return { x: width - 56, y: 164, r: 25 };
}

function drawCuteStarShape(outerR, innerR, points = 5) {
  beginShape();
  for (let i = 0; i < points * 2; i++) {
    const ang = -HALF_PI + (PI / points) * i;
    const rad = i % 2 === 0 ? outerR : innerR;
    vertex(cos(ang) * rad, sin(ang) * rad);
  }
  endShape(CLOSE);
}

function drawTopRightStarGraphic() {
  const star = getTopRightStarCenter();
  const isActive = peerConnected && peerPresenceGlow > 0.02;
  push();
  translate(star.x, star.y);
  if (isActive) {
    const rotAngle = frameCount * 0.024;
    const twinkle = 0.8 + 0.2 * sin(frameCount * 0.12);
    const ctx = drawingContext;
    const glowGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, 34);
    glowGrad.addColorStop(0, `rgba(255, 224, 156, ${0.34 * peerPresenceGlow})`);
    glowGrad.addColorStop(1, "rgba(255, 224, 156, 0)");
    ctx.save();
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 34, 0, TWO_PI);
    ctx.fill();
    ctx.restore();

    rotate(rotAngle);
    scale(twinkle);
    noStroke();
    fill(255, 224, 152, 235 * peerPresenceGlow);
    drawCuteStarShape(14, 6.2, 5);
    fill(255, 248, 220, 210 * peerPresenceGlow);
    drawCuteStarShape(4.2, 1.4, 4);
  } else {
    noFill();
    stroke(108, 122, 148, 85);
    strokeWeight(1.4);
    drawCuteStarShape(13, 5.8, 5);
  }
  pop();
}

function drawTopRightEnvelopeButton() {
  const env = getTopRightEnvelopeCenter();
  const isHover = dist(mouseX, mouseY, env.x, env.y) <= env.r + 8;
  envelopeHoverGlow = lerp(
    envelopeHoverGlow,
    isHover || envelopeMenuOpen ? 1 : 0,
    0.16,
  );

  const wobble = isRecordingNod ? sin(frameCount * 0.35) * 0.08 : 0;
  const pulse = isRecordingNod
    ? 1 + 0.06 * sin(frameCount * 0.22)
    : 1 + envelopeHoverGlow * 0.06;

  push();
  translate(env.x, env.y);
  rotate(wobble);
  scale(pulse);

  if (isRecordingNod || envelopeMenuOpen || envelopeHoverGlow > 0.02) {
    const ctx = drawingContext;
    const a = isRecordingNod
      ? 0.28
      : envelopeMenuOpen
        ? 0.2
        : 0.14 * envelopeHoverGlow;
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 30);
    g.addColorStop(0, `rgba(255, 214, 178, ${a})`);
    g.addColorStop(1, "rgba(255, 214, 178, 0)");
    ctx.save();
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 30, 0, TWO_PI);
    ctx.fill();
    ctx.restore();
  }

  const w = 28;
  const h = 19;
  if (isRecordingNod) {
    fill(248, 206, 188, 235);
    stroke(255, 238, 226, 250);
  } else if (lampOn || envelopeMenuOpen) {
    fill(238, 224, 212, 195 + envelopeHoverGlow * 45);
    stroke(255, 244, 232, 225);
  } else {
    fill(112, 124, 148, 95 + envelopeHoverGlow * 70);
    stroke(155, 168, 192, 125 + envelopeHoverGlow * 65);
  }
  strokeWeight(1.5);
  rectMode(CENTER);
  rect(0, 0, w, h, 4);
  noFill();
  line(-w * 0.45, -h * 0.42, 0, h * 0.06);
  line(w * 0.45, -h * 0.42, 0, h * 0.06);

  if (isRecordingNod) {
    noStroke();
    fill(255, 168, 142, 235);
    circle(w * 0.42, -h * 0.45, 6.5);
  }

  pop();
}

function drawTopRightMailboxLogo() {
  const box = getTopRightMailboxCenter();
  const isHover = dist(mouseX, mouseY, box.x, box.y) <= box.r + 8;
  mailboxHoverGlow = lerp(
    mailboxHoverGlow,
    isHover || mailboxDrawerOpen ? 1 : 0,
    0.16,
  );

  const tilt = isHover || mailboxDrawerOpen ? sin(frameCount * 0.14) * 0.06 : 0;
  const pulse = hasUnreadNod
    ? 1 + 0.045 * sin(frameCount * 0.12)
    : 1 + mailboxHoverGlow * 0.07;

  push();
  translate(box.x, box.y);
  rotate(tilt);
  scale(pulse);

  if (mailboxDrawerOpen || mailboxHoverGlow > 0.02 || hasUnreadNod) {
    const ctx = drawingContext;
    const a = hasUnreadNod
      ? 0.24 + 0.06 * sin(frameCount * 0.12)
      : mailboxDrawerOpen
        ? 0.22
        : 0.15 * mailboxHoverGlow;
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 32);
    g.addColorStop(0, `rgba(255, 218, 174, ${a})`);
    g.addColorStop(1, "rgba(255, 218, 174, 0)");
    ctx.save();
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 32, 0, TWO_PI);
    ctx.fill();
    ctx.restore();
  }

  const isLit = lampOn || mailboxDrawerOpen || hasUnreadNod;
  const bodyFill = isLit
    ? color(242, 216, 198, 212 + mailboxHoverGlow * 35)
    : color(112, 124, 148, 95 + mailboxHoverGlow * 70);
  const strokeCol = isLit
    ? color(255, 245, 235, 235)
    : color(155, 168, 192, 125 + mailboxHoverGlow * 65);

  stroke(strokeCol);
  strokeWeight(1.6);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  line(0, 5, 0, 15.5);
  line(-5.5, 15.5, 5.5, 15.5);

  fill(bodyFill);
  const ctx = drawingContext;
  ctx.beginPath();
  ctx.roundRect(-12.5, -10.5, 25, 16, [12.5, 12.5, 5, 5]);
  ctx.fill();
  ctx.stroke();

  noFill();
  stroke(255, 250, 244, isLit ? 150 : 65);
  strokeWeight(1.2);
  arc(-4.5, -4.5, 7, 7, PI + 0.35, TWO_PI - 0.2);

  stroke(strokeCol);
  strokeWeight(1.5);
  line(-8, -1.5, 1, -1.5);

  const flagWag = hasUnreadNod ? sin(frameCount * 0.22) * 1.4 : 0;
  stroke(255, 166, 146, 235);
  strokeWeight(1.7);
  line(8.5, -4, 8.5, -12.5 + flagWag);
  fill(255, 166, 146, 240);
  noStroke();
  circle(11.2, -11.5 + flagWag, 4.6);

  if (hasUnreadNod) {
    const dotPulse = 1 + 0.16 * sin(frameCount * 0.14);
    const dx = 12.5;
    const dy = -12;
    const redGlow = ctx.createRadialGradient(dx, dy, 1, dx, dy, 11 * dotPulse);
    redGlow.addColorStop(0, "rgba(255, 92, 92, 0.55)");
    redGlow.addColorStop(1, "rgba(255, 92, 92, 0)");
    ctx.save();
    ctx.fillStyle = redGlow;
    ctx.beginPath();
    ctx.arc(dx, dy, 11 * dotPulse, 0, TWO_PI);
    ctx.fill();
    ctx.restore();

    noStroke();
    fill(255, 86, 86, 245);
    circle(dx, dy, 7.5 * dotPulse);
  }

  pop();
}

function drawPastelWallpaper(ratio) {
  if (!wallpaperTile) return;
  const tileW = wallpaperTile.width;
  const tileH = wallpaperTile.height;
  const tintAlpha = lerp(26, 118, ratio);
  push();
  tint(255, tintAlpha);
  for (let x = 0; x < width; x += tileW) {
    for (let y = 0; y < height; y += tileH) {
      image(wallpaperTile, x, y);
    }
  }
  noTint();

  const ctx = drawingContext;
  const outerR = max(width, height) * 0.72;
  const vig = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    min(width, height) * 0.15,
    width * 0.5,
    height * 0.5,
    outerR,
  );
  vig.addColorStop(0, `rgba(7, 11, 20, ${lerp(0.68, 0.34, ratio)})`);
  vig.addColorStop(1, `rgba(7, 11, 20, ${lerp(0.88, 0.72, ratio)})`);
  ctx.save();
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
  pop();
}

function drawAmbientSky(ratio) {
  push();
  noStroke();
  for (let p of dustParticles) {
    p.x += p.driftX;
    p.y += p.driftY;
    p.twinkle += 0.02;
    if (p.x < 0) p.x = width;
    if (p.x > width) p.x = 0;
    if (p.y < 0) p.y = height;
    if (p.y > height) p.y = 0;
    const tw = 0.65 + 0.35 * sin(p.twinkle);
    const boost = lerp(0.75, 1.35, ratio);
    fill(215, 226, 250, p.alpha * tw * boost);
    circle(p.x, p.y, p.r);
  }
  pop();
}

function drawMoonlightGlow(ratio) {
  push();
  const ctx = drawingContext;
  const mx = width * 0.18;
  const my = height * 0.16;
  const rad = max(width, height) * 0.42;
  const strength = lerp(0.06, 0.13, ratio);
  const grad = ctx.createRadialGradient(mx, my, 8, mx, my, rad);
  grad.addColorStop(0, `rgba(182, 206, 252, ${strength})`);
  grad.addColorStop(1, "rgba(7, 11, 20, 0)");
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
  pop();
}

function drawCornerLamp(ratio) {
  const lamp = getCornerLampCenter();
  const isHover = dist(mouseX, mouseY, lamp.x, lamp.y) <= lamp.r + 16;
  lampHoverGlow = lerp(lampHoverGlow, isHover ? 1 : 0, 0.15);

  push();
  const ctx = drawingContext;
  if (ratio > 0.005) {
    const glowR = 145 * ratio + lampHoverGlow * 18;
    const grad = ctx.createRadialGradient(
      lamp.x,
      lamp.y,
      4,
      lamp.x,
      lamp.y,
      glowR,
    );
    grad.addColorStop(0, `rgba(255, 228, 172, ${0.42 * ratio})`);
    grad.addColorStop(0.5, `rgba(242, 196, 118, ${0.14 * ratio})`);
    grad.addColorStop(1, "rgba(7, 11, 20, 0)");
    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  translate(lamp.x, lamp.y);
  noStroke();
  if (ratio > 0.01) {
    fill(255, 228, 172, 235 * ratio);
  } else {
    fill(105, 120, 150, 105 + lampHoverGlow * 75);
  }
  ellipse(0, -4, lamp.r * 1.45, lamp.r * 1.65);

  fill(
    ratio > 0.01
      ? lerpColor(color(75, 86, 110, 160), color(195, 175, 140, 230), ratio)
      : color(75, 86, 110, 160),
  );
  rectMode(CENTER);
  rect(0, lamp.r * 0.72, lamp.r * 0.85, lamp.r * 0.42, 4);
  pop();
}

function drawSandTrail(trailArr, maxAlpha, nowMs = millis()) {
  if (!trailArr || trailArr.length < 2 || maxAlpha <= 0) return;
  push();
  noFill();
  for (let i = 1; i < trailArr.length; i++) {
    const prev = trailArr[i - 1];
    const curr = trailArr[i];
    const age = max(0, nowMs - (curr.createdAt ?? nowMs));
    const remaining = max(0, 1 - age / TRAIL_LIFETIME_MS);
    if (remaining <= 0) continue;

    const fadeTail = constrain(remaining / 0.24, 0, 1);
    const strokeRatio = i / trailArr.length;
    const a = (maxAlpha / 255) * pow(fadeTail, 1.35) * 210;
    if (a <= 0.5) continue;

    stroke(248, 222, 134, a);
    strokeWeight(lerp(1.5, 5.2, strokeRatio) * lerp(0.55, 1, fadeTail));
    line(prev.x, prev.y, curr.x, curr.y);
  }
  pop();
}

function spawnSandCluster(x, y, count, alphaScale = 1) {
  for (let i = 0; i < count; i++) {
    sandParticles.push({
      x: x + random(-10, 10),
      y: y + random(-10, 10),
      vx: random(-0.7, 0.7),
      vy: random(-1.1, 0.2),
      r: random(1.4, 3.6),
      alpha: 190 * alphaScale,
    });
  }
}

function updateLightRays() {
  for (let i = lightRays.length - 1; i >= 0; i--) {
    const r = lightRays[i];
    r.x += r.vx;
    r.y += r.vy;
    r.alpha -= 4.5;
    if (r.alpha <= 0) {
      lightRays.splice(i, 1);
      continue;
    }
    push();
    stroke(250, 226, 152, r.alpha);
    strokeWeight(1.6);
    line(r.x, r.y, r.x - r.vx * 2.5, r.y - r.vy * 2.5);
    pop();
  }
}

function updateSandDust() {
  for (let i = sandParticles.length - 1; i >= 0; i--) {
    const s = sandParticles[i];
    s.x += s.vx;
    s.y += s.vy;
    s.alpha -= 3.2;
    if (s.alpha <= 0) {
      sandParticles.splice(i, 1);
      continue;
    }
    push();
    noStroke();
    fill(252, 228, 154, s.alpha);
    circle(s.x, s.y, s.r);
    pop();
  }
}

function setWhisper(msg) {
  if (
    typeof window.setWhisper === "function" &&
    window.setWhisper !== setWhisper
  ) {
    window.setWhisper(msg);
  }
}

function mousePressed() {
  const lamp = getCornerLampCenter();
  if (dist(mouseX, mouseY, lamp.x, lamp.y) <= lamp.r + 16) {
    if (lampOn) {
      turnLampOff("quiet night");
    } else {
      turnLampOn({ broadcast: true });
    }
    return;
  }

  const env = getTopRightEnvelopeCenter();
  if (dist(mouseX, mouseY, env.x, env.y) <= env.r + 10) {
    toggleEnvelopeMenu();
    return;
  }

  const box = getTopRightMailboxCenter();
  if (dist(mouseX, mouseY, box.x, box.y) <= box.r + 10) {
    toggleMailboxDrawer();
    return;
  }

  let uiChanged = false;
  if (envelopeMenuOpen && !isRecordingNod) {
    envelopeMenuOpen = false;
    uiChanged = true;
  }
  if (mailboxDrawerOpen) {
    mailboxDrawerOpen = false;
    uiChanged = true;
  }
  if (uiChanged || isRecordingNod) {
    syncEnvelopeAndStatusUi();
  }

  if (lampOn && mouseButton === RIGHT) {
    manualFistHeld = true;
  }
}

function mouseReleased() {
  if (mouseButton === RIGHT && manualFistHeld) {
    manualFistHeld = false;
    if (fistCharge > 0.25) {
      const burstCount = 10;
      spawnSandCluster(mouseX, mouseY, burstCount, 1);
      recordNodEffect("sand", mouseX, mouseY, burstCount);
      broadcastEffect("sand", mouseX, mouseY, burstCount, 0);
    }
  }
}

function keyPressed() {
  if (key === "1") {
    if (!lampOn) turnLampOn({ broadcast: true });
    const ex = width * 0.5;
    const ey = height * 0.5;
    spawnSandCluster(ex, ey, 12, 1);
    recordNodEffect("sand", ex, ey, 12);
    broadcastEffect("sand", ex, ey, 12, 0);
  } else if (key === "p" || key === "P") {
    manualPointingActive = !manualPointingActive;
  } else if (key === "m" || key === "M") {
    if (lampOn) turnLampOff("quiet night");
    else turnLampOn({ broadcast: true });
  } else if (key === "f" || key === "F") {
    fullscreen(!fullscreen());
  } else if (key === "r" || key === "R") {
    savedTrail = [];
    friendTrail = [];
    sandParticles = [];
    heartEffects = [];
    vStarEffects = [];
    lightRays = [];
  }
}
