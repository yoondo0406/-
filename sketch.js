// ==========================================
// 1. 무료 실시간 동기화 설정 (Supabase Broadcast)
// ==========================================
const REALTIME_CONFIG = {
  enabled: true,
  supabaseUrl: "https://hxvxpkhlrxvushlvtrzy.supabase.co",
  supabaseAnonKey: "sb_publishable_E6m0WuH1V5XjfOKAhjhMQ_PZZZT_io",
  sendIntervalMs: 50, // 약 20fps 전송 (동시 그림자 반응성 향상)
};

// 매번 초대 링크를 보내지 않고 함께 머무는 고정 방 기본값
const DEFAULT_ROOM_ID = "our-night-room";

// 조명 제한 시간: 3분 (타이머 UI 미표시, 만료 시 불빛 & 음악 스르르 소등)
const LAMP_DURATION_MS = 3 * 60 * 1000;
const LAMP_FADE_OUT_MS = 2200;

const clientId =
  "user_" +
  Math.random().toString(36).slice(2, 8) +
  "_" +
  Date.now().toString(36);
const roomId = resolveRoomId();

let realtimeChannel = null;
let peerConnected = false;
let peerLampLit = false;
let lastPeerSeenTime = 0;
let lastBroadcastTime = 0;
let lastTrailBroadcastTime = 0;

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

// 오프스크린 단일 그림자 레이어 & 파스텔 패브릭 벽지 타일
let shadowLayer;
let wallpaperTile;

// 벽면 정사각형 액자 3개 상태 & 저장 키
const WALL_FRAMES_STORAGE_KEY = `shadow_room_frames_${roomId}`;
const NUM_WALL_FRAMES = 3;
let wallFrames = [
  { dataUrl: null, img: null, hoverGlow: 0 },
  { dataUrl: null, img: null, hoverGlow: 0 },
  { dataUrl: null, img: null, hoverGlow: 0 },
];
let frameFileInput = null;
let activeFramePickIndex = -1;

// 작은 창문 & 바깥 밤하늘 상태
let windowStars = [];
let shootingStar = null;
let lastShootingStarTime = 0;

// 조명 상태 & 3분 세션 타이머 (숫자 타이머는 화면에 표시하지 않음)
let lampOn = false;
let lampSessionStartTime = 0;
let lampFadeStartTime = 0;
let isLampFadingOut = false;
let lampLightRatio = 0;

// 모드 상태: 상대방 신호가 오면 함께 머무는 흐름으로 전환
let appMode = "alone";
let savedTrail = [];
let friendTrail = [];
let fadingTrail = false;
let trailAlpha = 0;
let manualPointingActive = false;

// 무드보드 감성 입자 & 친구 손 상태
let dustParticles = [];
let sandParticles = [];
let lightRays = [];
let prevCenter = null;

// 주먹 쥐기 & 온기 전달 인터랙션 상태
let fistCharge = 0;
let wasFistClosed = false;
let manualFistHeld = false;
let warmthBridge = 0;
let friendWarmthGlow = 0;
let lastWarmthHandPos = null;

// 상대방 손(원격 수신 시 부드럽게 lerp, 미접속 시 은은한 부유)
let friendHand = {
  x: 0,
  y: 0,
  targetX: 0,
  targetY: 0,
  tilt: Math.PI,
  targetTilt: Math.PI,
  scale: 1.42,
  targetScale: 1.42,
  t: 0,
  hasRemote: false,
  fistCharge: 0,
  isPointing: false,
};

let overlapPulse = 0;
let overlapHold = 0;
let wasOverlapping = false;
let lampHoverGlow = 0;
let peerPresenceGlow = 0;
let envelopeHoverGlow = 0;
let envelopeMenuOpen = false;

// 추가 기능 상태: 뽀짝 부엉이 & 오르골 사운드 / 합작 빛 효과(하트·새) / 이스터 에그(스파크)
let healingAudio = null;
let jointLightEffects = [];
let sparkParticles = [];
let prevWingSpanY = null;
let lastHeartEffectTime = 0;
let lastBirdEffectTime = 0;
let lastMiddleFingerTime = 0;
let middleFingerFlickerUntil = 0;

// ==========================================
// 3. 비동기 안부 녹화·저장 & 재생
// ==========================================
const NOD_STORAGE_KEY = `shadow_nod_clip_${roomId}`;
const NOD_UNREAD_KEY = `shadow_nod_unread_${roomId}`;
const MAX_RECORD_FRAMES = 300; // 약 10초 분량(30fps 기준)

let isRecordingNod = false;
let isReplayingNod = false;
let recordedClip = [];
let draftClip = [];
let pendingNodEffects = [];
let replayIndex = 0;
let lastReplayFrameTime = 0;
let autoReplayedForPeer = false;
let hasUnreadNod = false;

// ==========================================
// 3-B. 뽀짝 부엉이 & 맑은 오르골 사운드 엔진 (조명 연동)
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
    const delayMs = 680;
    this.melodyTimer = setTimeout(() => {
      if (this.active && this.ctx && this.ctx.state === "running") {
        const freq = pattern[this.melodyStep % pattern.length];
        this.playMusicBoxNote(freq, this.ctx.currentTime + 0.02, 1.05, 0.03);
        this.melodyStep++;
        this.scheduleNextMelodyNote();
      }
    }, delayMs);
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
// 3-C. 벽면 정사각형 액자 3개(사진 넣기·교체·저장)
// ==========================================
function initWallFramePicker() {
  if (frameFileInput) return;
  frameFileInput = document.createElement("input");
  frameFileInput.type = "file";
  frameFileInput.accept = "image/*";
  frameFileInput.style.display = "none";

  frameFileInput.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    const targetIdx = activeFramePickIndex;
    frameFileInput.value = "";
    activeFramePickIndex = -1;

    if (!file || targetIdx < 0 || targetIdx >= NUM_WALL_FRAMES) return;

    const reader = new FileReader();
    reader.onload = () => {
      const imgEl = new Image();
      imgEl.onload = () => {
        const resizedDataUrl = resizeImageToSquareDataUrl(imgEl, 420, 0.82);
        wallFrames[targetIdx].dataUrl = resizedDataUrl;
        wallFrames[targetIdx].img = loadImage(resizedDataUrl);
        saveWallFramesToStorage();
        setWhisper("frame updated");
      };
      imgEl.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  document.body.appendChild(frameFileInput);
}

function resizeImageToSquareDataUrl(imgEl, maxSize = 420, quality = 0.82) {
  const canvas = document.createElement("canvas");
  canvas.width = maxSize;
  canvas.height = maxSize;
  const ctx = canvas.getContext("2d");

  const sw = imgEl.naturalWidth || imgEl.width || maxSize;
  const sh = imgEl.naturalHeight || imgEl.height || maxSize;
  const side = Math.min(sw, sh);
  const sx = (sw - side) * 0.5;
  const sy = (sh - side) * 0.5;

  ctx.drawImage(imgEl, sx, sy, side, side, 0, 0, maxSize, maxSize);
  try {
    return canvas.toDataURL("image/jpeg", quality);
  } catch (e) {
    return canvas.toDataURL("image/png");
  }
}

function loadWallFramesFromStorage() {
  try {
    const raw = localStorage.getItem(WALL_FRAMES_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;

    for (let i = 0; i < NUM_WALL_FRAMES; i++) {
      const item = parsed[i];
      if (item && typeof item.dataUrl === "string" && item.dataUrl.length > 0) {
        wallFrames[i].dataUrl = item.dataUrl;
        wallFrames[i].img = loadImage(item.dataUrl);
      }
    }
  } catch (e) {}
}

function saveWallFramesToStorage() {
  try {
    const payload = wallFrames.map((f) => ({ dataUrl: f.dataUrl || null }));
    localStorage.setItem(WALL_FRAMES_STORAGE_KEY, JSON.stringify(payload));
  } catch (e) {
    setWhisper("storage full");
  }
}

function openFramePhotoPicker(index) {
  initWallFramePicker();
  activeFramePickIndex = index;
  frameFileInput.click();
}

function getWallFrameRects() {
  const maxSpan = min(width - 190, 420);
  const gap = max(14, min(26, maxSpan * 0.065));
  const size = constrain(floor((maxSpan - gap * 2) / 3), 58, 96);
  const totalW = size * 3 + gap * 2;
  const startX = (width - totalW) * 0.5;
  const topY = 30;

  const rects = [];
  for (let i = 0; i < NUM_WALL_FRAMES; i++) {
    rects.push({
      index: i,
      x: startX + i * (size + gap),
      y: topY,
      size,
    });
  }
  return rects;
}

function drawWallFrames(ratio) {
  const rects = getWallFrameRects();
  const lightBoost = lerp(0.32, 1.0, ratio);

  for (const r of rects) {
    const frame = wallFrames[r.index];
    const isHover =
      mouseX >= r.x &&
      mouseX <= r.x + r.size &&
      mouseY >= r.y &&
      mouseY <= r.y + r.size;
    frame.hoverGlow = lerp(frame.hoverGlow, isHover ? 1 : 0, 0.16);

    push();
    const lift = -frame.hoverGlow * 2.5;
    translate(r.x, r.y + lift);

    const ctx = drawingContext;
    ctx.save();
    ctx.shadowColor = `rgba(4, 7, 14, ${lerp(0.55, 0.36, ratio)})`;
    ctx.shadowBlur = 14 + frame.hoverGlow * 5;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 5;

    const borderCol = lerpColor(
      color(68, 62, 58, 225),
      color(178, 152, 118, 245),
      ratio,
    );
    fill(borderCol);
    stroke(235, 218, 192, (75 + frame.hoverGlow * 95) * lightBoost);
    strokeWeight(1.2);
    rect(0, 0, r.size, r.size, 4);
    ctx.restore();

    const pad = max(5, floor(r.size * 0.085));
    const innerSize = r.size - pad * 2;

    fill(lerpColor(color(24, 29, 42), color(236, 228, 214), ratio));
    noStroke();
    rect(pad, pad, innerSize, innerSize, 2);

    const picPad = max(2, floor(innerSize * 0.06));
    const picSize = innerSize - picPad * 2;
    const picX = pad + picPad;
    const picY = pad + picPad;

    if (frame.img) {
      push();
      const tintAlpha = lerp(115, 250, ratio);
      tint(255, tintAlpha);
      image(frame.img, picX, picY, picSize, picSize);
      noTint();

      if (ratio < 0.85) {
        fill(9, 14, 26, (1 - ratio) * 110);
        rect(picX, picY, picSize, picSize);
      }

      fill(255, 248, 232, (10 + frame.hoverGlow * 14) * lightBoost);
      triangle(
        picX,
        picY,
        picX + picSize * 0.62,
        picY,
        picX,
        picY + picSize * 0.62,
      );
      pop();
    } else {
      stroke(155, 168, 192, (85 + frame.hoverGlow * 95) * lightBoost);
      strokeWeight(1.2);
      const cx = picX + picSize * 0.5;
      const cy = picY + picSize * 0.5;
      const plusLen = max(5, picSize * 0.14);
      line(cx - plusLen, cy, cx + plusLen, cy);
      line(cx, cy - plusLen, cx, cy + plusLen);
    }

    pop();
  }
}

// ==========================================
// 3-D. 작은 창문 & 바깥 밤하늘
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
  const w = constrain(min(width * 0.14, height * 0.21), 84, 132);
  const h = w * 1.18;
  const x = 34;
  const y = constrain(height * 0.27, 135, max(145, height - h - 155));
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

  // 아치형 나무 창틀 외곽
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

  // 바깥 밤하늘 그라데이션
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

  // 창밖 둥근 달과 달빛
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

  // 창밖 반짝이는 별들
  for (const st of windowStars) {
    const tw = 0.45 + 0.55 * sin(frameCount * st.speed + st.phase);
    const sx = ix + st.nx * iw;
    const sy = iy + st.ny * ih;
    fill(232, 240, 255, 195 * tw);
    circle(sx, sy, st.r);
  }

  // 친구 접속 시 창밖 별똥별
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

  // 창살 십자 프레임
  stroke(frameCol);
  strokeWeight(max(2.5, win.w * 0.032));
  line(ix + iw * 0.5, iy, ix + iw * 0.5, iy + ih);
  line(ix, iy + ih * 0.54, ix + iw, iy + ih * 0.54);

  // 유리 위 은은한 빛 반사
  noStroke();
  fill(255, 248, 232, lerp(8, 22, ratio));
  triangle(ix, iy, ix + iw * 0.65, iy, ix, iy + ih * 0.55);

  ctx.restore();

  // 창문 아래 얇은 창턱
  fill(frameCol);
  noStroke();
  rect(win.x - 4, win.y + win.h - 2, win.w + 8, 7, 3);

  pop();
}

// 기존 상단 상시 바는 숨기고, 편지 봉투 클릭 시에만 [안부 남기기/저장하기/재생하기] 표시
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
      el.closest("#envelope-nod-popover")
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

  let bar = document.getElementById("envelope-nod-popover");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "envelope-nod-popover";
    bar.style.position = "fixed";
    bar.style.top = "22px";
    bar.style.left = "50%";
    bar.style.transform = "translate(-50%, 0px)";
    bar.style.zIndex = "9999";
    bar.style.display = "none";
    bar.style.alignItems = "center";
    bar.style.gap = "8px";
    bar.style.padding = "6px 10px";
    bar.style.borderRadius = "999px";
    bar.style.background = "rgba(16, 22, 36, 0.86)";
    bar.style.backdropFilter = "blur(10px)";
    bar.style.border = "1px solid rgba(255, 232, 204, 0.24)";
    bar.style.boxShadow = "0 8px 24px rgba(0, 0, 0, 0.35)";

    const makeBtn = (id, label, onClick) => {
      const btn = document.createElement("button");
      btn.id = id;
      btn.type = "button";
      btn.innerText = label;
      btn.style.cursor = "pointer";
      btn.style.border = "1px solid rgba(255, 236, 214, 0.24)";
      btn.style.background = "rgba(255, 244, 232, 0.1)";
      btn.style.color = "#fff5ea";
      btn.style.borderRadius = "999px";
      btn.style.padding = "6px 13px";
      btn.style.fontSize = "12px";
      btn.style.fontWeight = "500";
      btn.style.letterSpacing = "-0.01em";
      btn.style.lineHeight = "1";
      btn.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
      });
      btn.addEventListener("mousedown", (e) => {
        e.stopPropagation();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      return btn;
    };

    const recBtn = makeBtn("btn-record", "안부 남기기", () => {
      startRecordingNod();
    });
    const saveBtn = makeBtn("btn-save-nod", "저장하기", () => {
      saveRecordedNod();
    });
    const replayBtn = makeBtn("btn-replay", "재생하기", () => {
      playSavedNod();
    });

    bar.appendChild(recBtn);
    bar.appendChild(saveBtn);
    bar.appendChild(replayBtn);
    document.body.appendChild(bar);
  }

  const shouldShow = Boolean(envelopeMenuOpen || isRecordingNod);
  bar.style.display = shouldShow ? "flex" : "none";
  bar.style.opacity = shouldShow ? "1" : "0";
  bar.style.pointerEvents = shouldShow ? "auto" : "none";

  const recEl = document.getElementById("btn-record");
  const saveEl = document.getElementById("btn-save-nod");
  const replayEl = document.getElementById("btn-replay");

  if (recEl) {
    recEl.innerText = isRecordingNod ? "녹화 중" : "안부 남기기";
    recEl.style.background = isRecordingNod
      ? "rgba(255, 184, 152, 0.36)"
      : "rgba(255, 244, 232, 0.1)";
  }
  if (saveEl) {
    saveEl.style.opacity = isRecordingNod ? "1" : "0.55";
    saveEl.style.background = isRecordingNod
      ? "rgba(255, 222, 168, 0.26)"
      : "rgba(255, 244, 232, 0.1)";
  }
  if (replayEl) {
    const hasClip = recordedClip.length > 0 || loadSavedNodClip().length > 0;
    replayEl.style.opacity = hasClip ? "1" : "0.55";
  }
}

function toggleEnvelopeMenu() {
  if (isRecordingNod) {
    envelopeMenuOpen = true;
    syncEnvelopeAndStatusUi();
    return;
  }
  envelopeMenuOpen = !envelopeMenuOpen;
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

function setup() {
  let cnv = createCanvas(windowWidth, windowHeight);
  cnv.parent("canvas-container");

  healingAudio = new HealingAmbientAudio();
  wallpaperTile = buildPastelFabricTile();
  initWindowStars();
  initWallFramePicker();
  loadWallFramesFromStorage();

  syncEnvelopeAndStatusUi();
  setTimeout(syncEnvelopeAndStatusUi, 180);

  cnv.elt.addEventListener("contextmenu", (e) => {
    e.preventDefault();
  });

  friendHand.x = width * 0.55;
  friendHand.y = height * 0.48;
  friendHand.targetX = friendHand.x;
  friendHand.targetY = friendHand.y;

  recordedClip = loadSavedNodClip();
  hasUnreadNod = loadUnreadNodState();

  shadowLayer = createGraphics(windowWidth, windowHeight);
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
  resizeCanvas(windowWidth, windowHeight);
  if (shadowLayer) {
    shadowLayer.resizeCanvas(windowWidth, windowHeight);
  }
  syncEnvelopeAndStatusUi();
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
  if (!lampOn) return;
  if (isLampFadingOut) return;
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

async function turnLampOn(options = { broadcast: true }) {
  lampOn = true;
  fadingTrail = false;
  savedTrail = [];
  friendTrail = [];
  resetLampSessionTimer();
  setWhisper("lit");
  if (healingAudio) {
    healingAudio.fadeIn(1.6);
  }
  await syncCameraWithLamp(true);
  if (options && options.broadcast) {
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
    minDetectionConfidence: 0.58,
    minTrackingConfidence: 0.58,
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
// 5. 무료 실시간 방 동기화 (Supabase Broadcast)
// ==========================================
function triggerPeerEntryReplayIfNeeded() {
  if (!autoReplayedForPeer) {
    autoReplayedForPeer = true;
    playSavedNod();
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

function applyRemoteEffect(effectType, ex, ey, count = 6, ratio = 1) {
  if (effectType === "sand") {
    spawnSandCluster(ex, ey, count, ratio);
  } else if (effectType === "heart") {
    spawnHeartLightEffect(ex, ey, ratio);
  } else if (effectType === "bird") {
    spawnBirdLightEffect(ex, ey, ratio);
  } else if (effectType === "spark") {
    middleFingerFlickerUntil = millis() + 500;
    spawnMiddleFingerSparks(ex, ey);
  } else if (effectType === "trail") {
    friendTrail.push({
      x: ex,
      y: ey,
      spread: random(3, 11),
    });
    if (friendTrail.length > 95) friendTrail.shift();
  }
}

function initRealtimeRoom() {
  if (
    !REALTIME_CONFIG.enabled ||
    !REALTIME_CONFIG.supabaseUrl ||
    !REALTIME_CONFIG.supabaseAnonKey ||
    typeof supabase === "undefined"
  ) {
    return;
  }

  const sbClient = supabase.createClient(
    REALTIME_CONFIG.supabaseUrl,
    REALTIME_CONFIG.supabaseAnonKey,
  );

  realtimeChannel = sbClient.channel(`shadow-nod:${roomId}`, {
    config: { broadcast: { self: false } },
  });

  realtimeChannel
    .on("broadcast", { event: "hand_update" }, ({ payload }) => {
      if (!payload || payload.sender === clientId) return;
      const wasDisconnected = !peerConnected;
      peerConnected = true;
      appMode = "together";
      peerLampLit = Boolean(payload.lampOn);
      lastPeerSeenTime = millis();

      if (wasDisconnected && lampOn) {
        resetLampSessionTimer();
      }

      if (typeof payload.nx === "number" && typeof payload.ny === "number") {
        friendHand.hasRemote = true;
        friendHand.targetX = constrain(payload.nx, 0, 1) * width;
        friendHand.targetY = constrain(payload.ny, 0, 1) * height;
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
      }
      friendHand.isPointing = Boolean(payload.isPointing);

      const fx = friendHand.targetX;
      const fy = friendHand.targetY;
      const efRatio = max(0.35, lampLightRatio || 1);

      if (payload.gesture === "wave") {
        spawnSandCluster(fx, fy, 5, efRatio);
        setWhisper("friend waved");
      } else if (payload.gesture === "overlap") {
        overlapPulse = max(overlapPulse, 0.9);
      } else if (payload.gesture === "fist_release") {
        spawnSandCluster(fx, fy, 10, efRatio);
        friendWarmthGlow = max(friendWarmthGlow, 0.85);
        overlapPulse = max(overlapPulse, 0.65);
        setWhisper("friend opened palm");
      } else if (payload.gesture === "warmth_share") {
        friendWarmthGlow = 1.0;
        spawnSandCluster(fx, fy, 6, efRatio);
        setWhisper("warmth shared");
      } else if (payload.gesture === "joint_heart") {
        spawnHeartLightEffect(fx, fy, efRatio);
        setWhisper("heart shadow");
      } else if (payload.gesture === "joint_bird") {
        spawnBirdLightEffect(fx, fy, efRatio);
        setWhisper("wing shadow");
      } else if (payload.gesture === "middle_spark") {
        middleFingerFlickerUntil = millis() + 500;
        spawnMiddleFingerSparks(fx, fy);
      }

      if (wasDisconnected) {
        triggerPeerEntryReplayIfNeeded();
      }
    })
    .on("broadcast", { event: "effect_trigger" }, ({ payload }) => {
      if (!payload || payload.sender === clientId) return;
      peerConnected = true;
      appMode = "together";
      lastPeerSeenTime = millis();
      const ex = constrain(payload.nx ?? 0.5, 0, 1) * width;
      const ey = constrain(payload.ny ?? 0.5, 0, 1) * height;
      const efRatio = max(0.35, lampLightRatio || 1);
      applyRemoteEffect(
        payload.effectType,
        ex,
        ey,
        payload.count || 6,
        efRatio,
      );
    })
    .on("broadcast", { event: "lamp_sync" }, ({ payload }) => {
      if (!payload || payload.sender === clientId) return;
      const wasDisconnected = !peerConnected;
      peerConnected = true;
      appMode = "together";
      peerLampLit = Boolean(payload.lampOn);
      lastPeerSeenTime = millis();

      if (lampOn && (wasDisconnected || payload.lampOn)) {
        resetLampSessionTimer();
      }
      if (wasDisconnected) {
        triggerPeerEntryReplayIfNeeded();
      }
      if (payload.lampOn) {
        setWhisper("friend lit lamp");
      }
    })
    .on("broadcast", { event: "nod_saved" }, ({ payload }) => {
      if (!payload || payload.sender === clientId) return;
      if (Array.isArray(payload.clip) && payload.clip.length > 0) {
        recordedClip = payload.clip;
        saveNodClipToStorage(recordedClip);
        setUnreadNodState(true);
        autoReplayedForPeer = false;
        setWhisper("new nod arrived");
      }
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        setWhisper(`room ${roomId}`);
      }
    });
}

function broadcastHandState(hand, gestureName = null) {
  if (!realtimeChannel || !hand || !hand.center) return;
  const now = millis();
  if (
    !gestureName &&
    now - lastBroadcastTime < REALTIME_CONFIG.sendIntervalMs
  ) {
    return;
  }
  lastBroadcastTime = now;

  realtimeChannel.send({
    type: "broadcast",
    event: "hand_update",
    payload: {
      sender: clientId,
      nx: constrain(hand.center.x / max(1, width), 0, 1),
      ny: constrain(hand.center.y / max(1, height), 0, 1),
      tilt: estimateHandTilt(hand),
      scale: estimateHandScale(hand),
      lampOn: lampOn && !isLampFadingOut,
      fistCharge: fistCharge,
      isPointing: isIndexPointing(hand),
      gesture: gestureName,
    },
  });
}

function broadcastEffect(effectType, x, y, count = 6, throttleMs = 0) {
  if (!realtimeChannel) return;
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
  if (!realtimeChannel) return;
  realtimeChannel.send({
    type: "broadcast",
    event: "lamp_sync",
    payload: {
      sender: clientId,
      lampOn: true,
    },
  });
}

function broadcastNodSaved(clip) {
  if (!realtimeChannel) return;
  realtimeChannel.send({
    type: "broadcast",
    event: "nod_saved",
    payload: {
      sender: clientId,
      clip: clip.slice(0, MAX_RECORD_FRAMES),
    },
  });
}

// ==========================================
// 6. 안부 녹화·저장·재생 함수
// ==========================================
function loadSavedNodClip() {
  try {
    const raw = localStorage.getItem(NOD_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveNodClipToStorage(clip) {
  try {
    localStorage.setItem(NOD_STORAGE_KEY, JSON.stringify(clip));
  } catch (e) {}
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

// [안부 남기기] 버튼: 녹화 시작 (버튼 바는 계속 유지)
function startRecordingNod() {
  if (!lampOn) {
    turnLampOn({ broadcast: true });
  }
  envelopeMenuOpen = true;
  isRecordingNod = true;
  isReplayingNod = false;
  draftClip = [];
  pendingNodEffects = [];
  syncEnvelopeAndStatusUi();
  setWhisper("recording...");
}

// [저장하기] 버튼: 현재 녹화된 클립 저장 & 편지 위 빨간 점 알림 표시
function saveRecordedNod() {
  if (draftClip.length > 0) {
    recordedClip = draftClip.slice();
    saveNodClipToStorage(recordedClip);
    setUnreadNodState(true);
    broadcastNodSaved(recordedClip);
    setWhisper("saved");
  } else {
    setWhisper("nothing to save");
  }
  isRecordingNod = false;
  envelopeMenuOpen = true;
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
    trailNx: trailPos ? constrain(trailPos.x / max(1, width), 0, 1) : nx,
    trailNy: trailPos ? constrain(trailPos.y / max(1, height), 0, 1) : ny,
    fistCharge: fistCharge,
    effects: effectsSnapshot,
  });

  if (draftClip.length === 1 || draftClip.length % 10 === 0) {
    syncEnvelopeAndStatusUi();
  }
  if (draftClip.length >= MAX_RECORD_FRAMES) {
    saveRecordedNod();
  }
}

// [재생하기] 버튼: 저장된 안부 재생 & 빨간 점 해제
function playSavedNod() {
  const clip = recordedClip.length > 0 ? recordedClip : loadSavedNodClip();
  if (!clip || clip.length === 0) {
    setWhisper("no saved nod");
    return;
  }
  if (!lampOn) {
    turnLampOn({ broadcast: true });
  }
  recordedClip = clip;
  isRecordingNod = false;
  isReplayingNod = true;
  envelopeMenuOpen = true;
  setUnreadNodState(false);
  replayIndex = 0;
  lastReplayFrameTime = millis();
  syncEnvelopeAndStatusUi();
  setWhisper("replaying nod");
}

function triggerReplayFrameEffects(frame, px, py, ratio) {
  if (frame.wave) {
    spawnSandCluster(px, py, 5, ratio);
  }
  if (frame.pointing) {
    const tx = (frame.trailNx ?? frame.nx) * width;
    const ty = (frame.trailNy ?? frame.ny) * height;
    spawnSandCluster(tx, ty, 3, ratio);
  }
  if (Array.isArray(frame.effects)) {
    for (const ef of frame.effects) {
      const ex = ef.nx * width;
      const ey = ef.ny * height;
      applyRemoteEffect(ef.type, ex, ey, ef.count || 6, ratio);
    }
  }
}

function updateReplayNod(ratio) {
  if (!isReplayingNod) return;
  const playRatio = max(0.8, ratio);
  if (!recordedClip || recordedClip.length === 0) {
    isReplayingNod = false;
    return;
  }
  const frame = recordedClip[replayIndex];
  const px = frame.nx * width;
  const py = frame.ny * height;
  const clipScale = frame.scale || 1.45;
  const pts = buildFallbackHand(
    px,
    py,
    frame.tilt || 0,
    (frame.fistCharge || 0) > 0.35,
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
    });
    if (savedTrail.length > 70) savedTrail.shift();
  }
  drawSandTrail(savedTrail, 195 * playRatio);

  if (millis() - lastReplayFrameTime >= 33) {
    lastReplayFrameTime = millis();
    triggerReplayFrameEffects(frame, px, py, playRatio);
    replayIndex++;
    if (replayIndex >= recordedClip.length) {
      isReplayingNod = false;
      setWhisper("nod ended");
    }
  }
}

// ==========================================
// 6-B. 제스처 판별 & 빛 효과 (검지 궤적 / 합작 하트·새 / 스파크)
// ==========================================
function isMiddleFingerEasterEgg(hand) {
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
  return dMiddle > 1.52 && dIndex < 1.24 && dRing < 1.24 && dPinky < 1.28;
}

function spawnHeartLightEffect(x, y, ratio) {
  const heartNodes = [];
  for (let i = 0; i < 34; i++) {
    const t = map(i, 0, 34, 0, TWO_PI);
    const hx = 16 * pow(sin(t), 3);
    const hy = -(13 * cos(t) - 5 * cos(2 * t) - 2 * cos(3 * t) - cos(4 * t));
    heartNodes.push({
      ox: hx * 3.8,
      oy: hy * 3.8,
      phase: random(TWO_PI),
    });
  }
  jointLightEffects.push({
    kind: "heart",
    x,
    y,
    life: 1.0,
    ratio: max(0.35, ratio),
    heartNodes,
  });
}

function spawnBirdLightEffect(x, y, ratio) {
  const feathers = [];
  for (let i = 0; i < 20; i++) {
    const dir = i % 2 === 0 ? -1 : 1;
    feathers.push({
      x: x + dir * random(10, 75),
      y: y + random(-16, 16),
      vx: dir * random(0.5, 1.8) + random(-0.25, 0.25),
      vy: random(-2.0, -0.6),
      len: random(9, 18),
      ang: dir * random(0.2, 0.6),
    });
  }
  jointLightEffects.push({
    kind: "bird",
    x,
    y,
    life: 1.0,
    ratio: max(0.35, ratio),
    feathers,
  });
}

function spawnMiddleFingerSparks(x, y) {
  for (let i = 0; i < 28; i++) {
    const ang = random(-PI * 0.92, -PI * 0.08);
    const spd = random(2.2, 6.5);
    sparkParticles.push({
      x,
      y,
      vx: cos(ang) * spd,
      vy: sin(ang) * spd,
      life: 1.0,
    });
  }
}

function updateJointAndEasterEffects(hand, ratio) {
  if (lampOn && hand && hand.points && hand.points[12]) {
    if (
      isMiddleFingerEasterEgg(hand) &&
      millis() - lastMiddleFingerTime > 2200
    ) {
      lastMiddleFingerTime = millis();
      middleFingerFlickerUntil = millis() + 500;
      spawnMiddleFingerSparks(hand.points[12].x, hand.points[12].y);
      recordNodEffect("spark", hand.points[12].x, hand.points[12].y, 28);
      broadcastHandState(hand, "middle_spark");
    }
  }

  // 상대방이 실제로 접속해 함께 있을 때만 합작 하트·새 이펙트 발생
  const canTriggerJointEffect =
    lampOn &&
    ratio > 0 &&
    appMode === "together" &&
    peerConnected &&
    friendHand.hasRemote &&
    hand &&
    hand.center;

  if (canTriggerJointEffect) {
    const threshold = min(width, height) * 0.16;
    const dHands = dist(
      hand.center.x,
      hand.center.y,
      friendHand.x,
      friendHand.y,
    );
    const mx = (hand.center.x + friendHand.x) * 0.5;
    const my = (hand.center.y + friendHand.y) * 0.5;

    if (dHands < threshold * 0.9 && millis() - lastHeartEffectTime > 2800) {
      lastHeartEffectTime = millis();
      spawnHeartLightEffect(mx, my, ratio);
      recordNodEffect("heart", mx, my, 1);
      broadcastHandState(hand, "joint_heart");
    }

    if (dHands < threshold * 1.35) {
      const spanY = abs(hand.center.y - friendHand.y);
      if (
        prevWingSpanY !== null &&
        abs(spanY - prevWingSpanY) > 14 &&
        millis() - lastBirdEffectTime > 1800
      ) {
        lastBirdEffectTime = millis();
        spawnBirdLightEffect(mx, my, ratio);
        recordNodEffect("bird", mx, my, 1);
        broadcastHandState(hand, "joint_bird");
      }
      prevWingSpanY = spanY;
    } else {
      prevWingSpanY = null;
    }
  } else {
    prevWingSpanY = null;
  }

  for (let i = jointLightEffects.length - 1; i >= 0; i--) {
    const ef = jointLightEffects[i];
    ef.life -= ef.kind === "heart" ? 0.009 : 0.011;
    if (ef.life <= 0) {
      jointLightEffects.splice(i, 1);
      continue;
    }
    push();
    if (ef.kind === "heart") {
      const pulse = 1 + 0.07 * sin(frameCount * 0.22);
      noFill();
      stroke(255, 190, 142, ef.life * 155 * ef.ratio);
      strokeWeight(1.8);
      const r = (1 - ef.life) * 165 + 18;
      ellipse(ef.x, ef.y, r, r);
      noStroke();
      for (let hn of ef.heartNodes) {
        const tw = 0.65 + 0.35 * sin(frameCount * 0.14 + hn.phase);
        fill(255, 190, 142, ef.life * 215 * tw * ef.ratio);
        ellipse(ef.x + hn.ox * pulse, ef.y + hn.oy * pulse, 4.5, 4.5);
      }
    } else if (ef.kind === "bird") {
      const flap = sin(frameCount * 0.32) * 14;
      noStroke();
      fill(228, 238, 255, ef.life * 45 * ef.ratio);
      ellipse(ef.x - 45, ef.y + flap * 0.35, 95, 28);
      ellipse(ef.x + 45, ef.y + flap * 0.35, 95, 28);
      stroke(228, 238, 255, ef.life * 200 * ef.ratio);
      strokeWeight(1.8);
      for (let f of ef.feathers) {
        f.x += f.vx;
        f.y += f.vy;
        f.vy += 0.02;
        line(f.x, f.y, f.x + cos(f.ang) * f.len, f.y + sin(f.ang) * f.len);
      }
    }
    pop();
  }

  for (let i = sparkParticles.length - 1; i >= 0; i--) {
    const sp = sparkParticles[i];
    sp.x += sp.vx;
    sp.y += sp.vy;
    sp.vy += 0.17;
    sp.life -= 0.032;
    if (sp.life <= 0) {
      sparkParticles.splice(i, 1);
      continue;
    }
    push();
    stroke(255, 215, 95, sp.life * 255);
    strokeWeight(2.2);
    line(sp.x, sp.y, sp.x - sp.vx * 1.5, sp.y - sp.vy * 1.5);
    pop();
  }
}

// ==========================================
// 7. 메인 렌더링 루프 (3분 자동 소등·타이머 미표시 하단 alone/together)
// ==========================================
function draw() {
  background(7, 11, 20);

  if (peerConnected && millis() - lastPeerSeenTime > 12000) {
    peerConnected = false;
    peerLampLit = false;
    appMode = "alone";
    friendHand.fistCharge = 0;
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
  const flickerFactor =
    millis() < middleFingerFlickerUntil ? random(0.35, 1.2) : 1.0;

  drawPastelWallpaper(ratio);
  drawAmbientSky(ratio);
  drawMoonlightGlow(ratio);
  drawSmallNightWindow(ratio);
  drawWallFrames(ratio);
  drawCornerLamp(ratio * flickerFactor);
  drawTopRightStarGraphic();
  drawTopRightEnvelopeButton();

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

  if (lampOn && hand && isIndexPointing(hand)) {
    let trailPos = getPointingTrailPos(hand);
    if (frameCount % 2 === 0) {
      savedTrail.push({
        x: trailPos.x,
        y: trailPos.y,
        spread: random(3, 11),
      });
      if (savedTrail.length > 95) savedTrail.shift();
      broadcastEffect("trail", trailPos.x, trailPos.y, 1, 70);
    }
  }

  if (lampOn && savedTrail.length > 0) {
    drawSandTrail(savedTrail, 210 * max(0.2, ratio));
  } else if (!lampOn && fadingTrail) {
    trailAlpha -= 2.0;
    drawSandTrail(savedTrail, max(0, trailAlpha));
    if (trailAlpha <= 0) {
      fadingTrail = false;
      savedTrail = [];
      setWhisper("faded");
    }
  }

  if (lampOn && friendTrail.length > 0) {
    drawSandTrail(friendTrail, 195 * max(0.2, ratio));
    if (frameCount % 3 === 0) friendTrail.shift();
  } else if (!lampOn && friendTrail.length > 0) {
    friendTrail = [];
  }

  updateJointAndEasterEffects(hand, ratio);
  updateReplayNod(ratio);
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
  return dIndex > 1.48 && dMiddle < 1.28 && dRing < 1.28 && dPinky < 1.32;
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
        smoothLandmarks[i].lerp(mapped[i], 0.55);
      }
    }
    let center = p5.Vector.lerp(smoothLandmarks[0], smoothLandmarks[9], 0.52);
    return { points: smoothLandmarks, center: center, isWebcam: true };
  }

  smoothLandmarks = null;
  if (
    lampOn &&
    mouseX > 0 &&
    mouseY > 0 &&
    (mouseIsPressed ||
      touches.length > 0 ||
      !cameraEnabled ||
      manualPointingActive ||
      isRecordingNod)
  ) {
    let vx = mouseX - (prevCenter ? prevCenter.x : mouseX);
    let vy = mouseY - (prevCenter ? prevCenter.y : mouseY);
    let tilt = constrain(vx * 0.012 + vy * 0.004, -0.35, 0.35);
    let pts = buildFallbackHand(mouseX, mouseY, tilt, manualFistHeld, 1.45);
    let center = p5.Vector.lerp(pts[0], pts[9], 0.52);
    return { points: pts, center: center, isWebcam: false };
  }

  return null;
}

function buildFallbackHand(cx, cy, tilt, isFist = false, handScale = 1.45) {
  let pts = new Array(21);
  const s = handScale;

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

  let fingers = isFist
    ? [
        { s: 5, bx: -22, by: -12, tx: -20, ty: -30 },
        { s: 9, bx: -7, by: -15, tx: -6, ty: -34 },
        { s: 13, bx: 9, by: -13, tx: 10, ty: -31 },
        { s: 17, bx: 23, by: -9, tx: 22, ty: -26 },
      ]
    : [
        { s: 5, bx: -24, by: -14, tx: -30, ty: -68 },
        { s: 9, bx: -8, by: -18, tx: -8, ty: -78 },
        { s: 13, bx: 10, by: -16, tx: 14, ty: -72 },
        { s: 17, bx: 25, by: -10, tx: 34, ty: -56 },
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
  if (friendHand.hasRemote && millis() - lastPeerSeenTime < 12000) {
    friendHand.x = lerp(friendHand.x, friendHand.targetX, 0.28);
    friendHand.y = lerp(friendHand.y, friendHand.targetY, 0.28);
    friendHand.tilt = lerp(friendHand.tilt, friendHand.targetTilt, 0.25);
    friendHand.scale = lerp(friendHand.scale, friendHand.targetScale, 0.2);
  } else {
    friendHand.hasRemote = false;
    friendHand.x = width / 2 + cos(friendHand.t) * 60;
    friendHand.y = height / 2 + sin(friendHand.t * 0.85) * 42;
    friendHand.tilt = PI + sin(friendHand.t * 0.7) * 0.2;
    friendHand.scale = 1.45;
  }

  let fPts = buildFallbackHand(
    friendHand.x,
    friendHand.y,
    friendHand.hasRemote ? friendHand.tilt : PI + sin(friendHand.t * 0.7) * 0.2,
    friendHand.fistCharge > 0.35,
    friendHand.scale,
  );
  let fCenter = p5.Vector.lerp(fPts[0], fPts[9], 0.5);
  renderTrueHandShadow({ points: fPts, center: fCenter }, 0.78 * ratio, true);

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

function runGestures(hand, ratio) {
  let c = hand.center;
  let pts = hand.points;
  let didWave = false;
  let wrist = pts[0];
  let palmSize = max(1, dist(wrist.x, wrist.y, pts[9].x, pts[9].y));
  let isFistClosed = false;

  if (hand.isWebcam) {
    let dIndex = dist(wrist.x, wrist.y, pts[8].x, pts[8].y) / palmSize;
    let dMiddle = dist(wrist.x, wrist.y, pts[12].x, pts[12].y) / palmSize;
    let dRing = dist(wrist.x, wrist.y, pts[16].x, pts[16].y) / palmSize;
    let dPinky = dist(wrist.x, wrist.y, pts[20].x, pts[20].y) / palmSize;
    isFistClosed =
      dIndex < 1.15 && dMiddle < 1.15 && dRing < 1.15 && dPinky < 1.22;

    if (!isFistClosed && isIndexPointing(hand)) {
      if (frameCount % 3 === 0) {
        spawnSandCluster(pts[8].x, pts[8].y, 2, ratio);
        recordNodEffect("sand", pts[8].x, pts[8].y, 2);
        broadcastEffect("sand", pts[8].x, pts[8].y, 2, 80);
      }
      if (appMode !== "alone") {
        setWhisper("starlight");
      }
    }
  } else {
    isFistClosed = manualFistHeld;
  }

  if (isFistClosed) {
    fistCharge = min(1.0, fistCharge + 0.055);
    wasFistClosed = true;
    drawFistWarmth(c, palmSize, fistCharge, ratio);
    setWhisper("holding warmth");
  } else {
    if (wasFistClosed && fistCharge > 0.28) {
      let burstCount = floor(8 + fistCharge * 12);
      spawnSandCluster(c.x, c.y, burstCount, ratio);
      recordNodEffect("sand", c.x, c.y, burstCount);
      for (let i = 0; i < 6; i++) {
        let ang = (TWO_PI / 6) * i + random(-0.25, 0.25);
        lightRays.push({
          x: c.x,
          y: c.y,
          vx: cos(ang) * random(1.1, 2.6) * (0.6 + fistCharge),
          vy: sin(ang) * random(1.1, 2.6) * (0.6 + fistCharge),
          len: random(14, 30),
          alpha: 165 * ratio * fistCharge,
        });
      }
      overlapPulse = max(overlapPulse, fistCharge * 0.65);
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
      broadcastEffect("sand", mx, my, 2, 120);
    }
    if (dToFriend < 95 && fistCharge > 0.22) {
      let transfer = min(fistCharge * 0.04, 0.025);
      fistCharge = max(0.12, fistCharge - transfer);
      setWhisper("passing warmth");
      if (frameCount % 12 === 0) {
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
    if (speed > 7) {
      didWave = true;
      let angle =
        atan2(c.y - prevCenter.y, c.x - prevCenter.x) + random(-0.4, 0.4);
      lightRays.push({
        x: c.x,
        y: c.y,
        vx: cos(angle) * random(1.2, 3.2),
        vy: sin(angle) * random(1.2, 3.2),
        len: random(16, 42),
        alpha: 170 * ratio,
      });
      spawnSandCluster(c.x, c.y, 3, ratio);
      recordNodEffect("sand", c.x, c.y, 3);
      if (!isFistClosed && warmthBridge <= 0.1 && !isIndexPointing(hand)) {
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
    spawnSandCluster(ox, oy, 4, ratio);
    recordNodEffect("sand", ox, oy, 4);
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
// 8. 파스텔 패브릭 벽지·전등·우측 상단 별 & 편지 봉투 그래픽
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

function drawCuteStarShape(outerR, innerR, points = 5) {
  beginShape();
  for (let i = 0; i < points * 2; i++) {
    const ang = -HALF_PI + (PI / points) * i;
    const rad = i % 2 === 0 ? outerR : innerR;
    vertex(cos(ang) * rad, sin(ang) * rad);
  }
  endShape(CLOSE);
}

// 오른쪽 상단 별 그래픽: 상대방이 들어와 있을 때만 회전하며 반짝이고, 미접속 시엔 가만히 꺼진 상태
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

// 오른쪽 상단 별 아래 편지 봉투 그래픽 버튼 (저장된 새 안부가 있을 때 빨간 점 표시)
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
    : hasUnreadNod
      ? 1 + 0.04 * sin(frameCount * 0.12)
      : 1 + envelopeHoverGlow * 0.06;

  push();
  translate(env.x, env.y);
  rotate(wobble);
  scale(pulse);

  if (
    isRecordingNod ||
    envelopeMenuOpen ||
    envelopeHoverGlow > 0.02 ||
    hasUnreadNod
  ) {
    const ctx = drawingContext;
    const a = isRecordingNod
      ? 0.28
      : hasUnreadNod
        ? 0.22 + 0.06 * sin(frameCount * 0.12)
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
  } else if (lampOn || envelopeMenuOpen || hasUnreadNod) {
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

  if (hasUnreadNod && !isRecordingNod) {
    const dotPulse = 1 + 0.16 * sin(frameCount * 0.14);
    const dx = w * 0.44;
    const dy = -h * 0.46;
    const ctx = drawingContext;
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
  } else if (isRecordingNod) {
    noStroke();
    fill(255, 168, 142, 235);
    circle(w * 0.42, -h * 0.45, 6.5);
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

function drawSandTrail(trailArr, maxAlpha) {
  if (!trailArr || trailArr.length < 2 || maxAlpha <= 0) return;
  push();
  noFill();
  for (let i = 1; i < trailArr.length; i++) {
    const prev = trailArr[i - 1];
    const curr = trailArr[i];
    const t = i / trailArr.length;
    const a = (maxAlpha / 255) * pow(t, 0.85) * 210;
    stroke(248, 222, 134, a);
    strokeWeight(lerp(1.5, 5.5, t));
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
  if (dist(mouseX, mouseY, env.x, env.y) <= env.r + 8) {
    toggleEnvelopeMenu();
    return;
  }

  const frameRects = getWallFrameRects();
  for (const r of frameRects) {
    if (
      mouseX >= r.x &&
      mouseX <= r.x + r.size &&
      mouseY >= r.y &&
      mouseY <= r.y + r.size
    ) {
      openFramePhotoPicker(r.index);
      return;
    }
  }

  if (envelopeMenuOpen && !isRecordingNod) {
    envelopeMenuOpen = false;
    syncEnvelopeAndStatusUi();
  } else if (isRecordingNod) {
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
      const burstCount = 12;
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
    spawnSandCluster(ex, ey, 14, 1);
    recordNodEffect("sand", ex, ey, 14);
    broadcastEffect("sand", ex, ey, 14, 0);
  } else if (key === "2") {
    if (!lampOn) turnLampOn({ broadcast: true });
    const ex = width * 0.5;
    const ey = height * 0.48;
    spawnHeartLightEffect(ex, ey, 1);
    recordNodEffect("heart", ex, ey, 1);
    broadcastEffect("heart", ex, ey, 1, 0);
  } else if (key === "3") {
    if (!lampOn) turnLampOn({ broadcast: true });
    const ex = width * 0.5;
    const ey = height * 0.45;
    spawnBirdLightEffect(ex, ey, 1);
    recordNodEffect("bird", ex, ey, 1);
    broadcastEffect("bird", ex, ey, 1, 0);
  } else if (key === "4") {
    if (!lampOn) turnLampOn({ broadcast: true });
    const ex = width * 0.5;
    const ey = height * 0.42;
    middleFingerFlickerUntil = millis() + 500;
    spawnMiddleFingerSparks(ex, ey);
    recordNodEffect("spark", ex, ey, 28);
    broadcastEffect("spark", ex, ey, 28, 0);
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
    lightRays = [];
    jointLightEffects = [];
    sparkParticles = [];
  }
}
