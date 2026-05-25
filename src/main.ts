import { FilesetResolver, FaceLandmarker } from "@mediapipe/tasks-vision";

// ─── DOM Elements ───
const canvas = document.getElementById("gameCanvas") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const webcam = document.getElementById("webcam") as HTMLVideoElement;
const scoreEl = document.getElementById("score") as HTMLElement;
const livesEl = document.getElementById("lives") as HTMLElement;
const mouthStateEl = document.getElementById("mouthState") as HTMLElement;
const startOverlay = document.getElementById("startOverlay") as HTMLElement;
const gameOverOverlay = document.getElementById("gameOverOverlay") as HTMLElement;
const finalScoreEl = document.getElementById("finalScore") as HTMLElement;
const timerEl = document.getElementById("timer") as HTMLElement;
const startBtn = document.getElementById("startBtn") as HTMLButtonElement;
const restartBtn = document.getElementById("restartBtn") as HTMLButtonElement;

// ─── Game State ───
interface FallingItem {
  x: number; y: number;
  radius: number;
  speed: number;
  emoji: string; color: string;
  isBomb: boolean;
}

let faceLandmarker: FaceLandmarker | null = null;
let stream: MediaStream | null = null;
let gameActive = false;
let score = 0;
let lives = 3;
let mouthOpen = false;
let mouthX = 0.5; // normalized 0-1 (already flipped), for catcher horizontal
let mouthY = 0.5; // normalized 0-1, for catcher vertical
let items: FallingItem[] = [];
let spawnTimer = 0;
let spawnInterval = 55;
let animationId = 0;
let frameCount = 0;
let gameTimeLeft = 120; // 2 minutes
let countdownActive = false;
let countdownLeft = 0;
let countdownStart = 0;
let catcherX = 0;
let catcherY = 0;
const CATCHER_RADIUS_OPEN = 55;
const CATCHER_RADIUS_CLOSED = 25;

const FRUITS = [
  { emoji: "🍎", color: "#ff3b30", points: 10 },
  { emoji: "🍊", color: "#ff9500", points: 10 },
  { emoji: "🍇", color: "#af52de", points: 15 },
  { emoji: "🍌", color: "#ffcc00", points: 10 },
  { emoji: "🍉", color: "#34c759", points: 20 },
  { emoji: "🍑", color: "#ff6b8a", points: 10 },
  { emoji: "🍒", color: "#ff2d55", points: 15 },
  { emoji: "🥝", color: "#a0d84e", points: 15 },
];

const MOUTH_THRESHOLD = 0.025;

// ─── Helpers ───
function rem(a: number, b: number, c: number, d: number, val: number) {
  return c + ((val - a) / (b - a)) * (d - c);
}

// ─── Floating texts ───
let floatingTexts: { x: number; y: number; text: string; color: string; life: number }[] = [];
let shakeAmount = 0;
let lastTime = 0;

// ─── Canvas ───
function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  catcherY = canvas.height * 0.82;
}
resizeCanvas();
window.addEventListener("resize", resizeCanvas);

// ─── MediaPipe ───
async function initFaceLandmarker() {
  mouthStateEl.textContent = "⏳ Đang tải...";
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );
  faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numFaces: 1,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false,
  });
}

// ─── Camera ───
async function startCamera() {
  stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });
  webcam.srcObject = stream;
  await webcam.play();
}

// ─── Mouth Detection ───
function detectMouth() {
  if (!faceLandmarker || webcam.readyState < 2) {
    mouthOpen = false;
    return;
  }
  const ts = performance.now();
  const result = faceLandmarker.detectForVideo(webcam, ts);
  if (!result.faceLandmarks || result.faceLandmarks.length === 0) {
    mouthOpen = false;
    return;
  }
  const lm = result.faceLandmarks[0];
  const upperLip = lm[13];
  const lowerLip = lm[14];
  const mouthHeight = Math.abs(upperLip.y - lowerLip.y);
  mouthOpen = mouthHeight > MOUTH_THRESHOLD;
  // Flip X because webcam is mirrored (scaleX(-1))
  mouthX = 1 - (upperLip.x + lowerLip.x) / 2;
  // Map mouth Y to screen: face landmarks are ~0.2-0.8 range, map to 0.3-0.85 on screen
  const rawY = (upperLip.y + lowerLip.y) / 2;
  mouthY = rem(0.25, 0.75, 0.15, 0.85, rawY);
}

// ─── Spawn ───
function spawnItem() {
  const isBomb = Math.random() < 0.2 + frameCount * 0.0003;
  const margin = 80;
  if (isBomb) {
    items.push({
      x: Math.random() * (canvas.width - margin * 2) + margin,
      y: -50,
      radius: 40,
      speed: 1.8 + Math.random() * 2 + frameCount * 0.004,
      emoji: "💣",
      color: "#4a4a4a",
      isBomb: true,
    });
  } else {
    const f = FRUITS[Math.floor(Math.random() * FRUITS.length)];
    items.push({
      x: Math.random() * (canvas.width - margin * 2) + margin,
      y: -50,
      radius: 42,
      speed: 1.8 + Math.random() * 2 + frameCount * 0.004,
      emoji: f.emoji,
      color: f.color,
      isBomb: false,
    });
  }
}

// ─── Collision ───
function catcherRadius() {
  return mouthOpen ? CATCHER_RADIUS_OPEN : CATCHER_RADIUS_CLOSED;
}

// ─── UI ───
function updateUI() {
  scoreEl.textContent = `🍎 ${score}`;
  livesEl.textContent = "❤️".repeat(lives) + "🖤".repeat(Math.max(0, 3 - lives));
  const mins = Math.floor(gameTimeLeft / 60);
  const secs = gameTimeLeft % 60;
  timerEl.textContent = `⏱ ${mins}:${secs.toString().padStart(2, "0")}`;
  if (gameTimeLeft <= 30) timerEl.style.color = "#ff6b6b";
  else timerEl.style.color = "#8cd5ff";
  if (mouthOpen) {
    mouthStateEl.textContent = "😮 ĐANG HÁ MIỆNG!";
    mouthStateEl.className = "open";
  } else {
    mouthStateEl.textContent = "😐 Ngậm miệng";
    mouthStateEl.className = "closed";
  }
}

// ─── Game Loop ───
function gameLoop(now: number) {
  if (!gameActive) return;

  // 3-second countdown before game starts
  if (countdownActive) {
    const elapsed = (now - countdownStart) / 1000;
    countdownLeft = Math.max(0, 3 - elapsed);
    if (countdownLeft <= 0) {
      countdownActive = false;
      lastTime = now;
    }
    // Draw countdown overlay
    ctx.fillStyle = "#0a0f1a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#ffd966";
    ctx.font = `bold ${clamp(60, 18, 100)}px Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (countdownLeft > 0) {
      ctx.fillText(Math.ceil(countdownLeft).toString(), canvas.width / 2, canvas.height / 2);
    } else {
      ctx.fillText("GO!", canvas.width / 2, canvas.height / 2);
    }
    animationId = requestAnimationFrame(gameLoop);
    return;
  }

  // Update timer (1 second steps)
  const dt = now - lastTime;
  if (dt >= 1000) {
    lastTime = now;
    gameTimeLeft--;
    if (gameTimeLeft <= 0) {
      gameOver();
      return;
    }
  }

  frameCount++;

  detectMouth();
  updateUI();

  // Smooth catcher position (both X and Y)
  const targetX = mouthX * canvas.width;
  const targetY = mouthY * canvas.height;
  catcherX += (targetX - catcherX) * 0.25;
  catcherY += (targetY - catcherY) * 0.25;

  // Spawn
  spawnTimer++;
  const interval = Math.max(14, spawnInterval - frameCount * 0.12);
  if (spawnTimer >= interval) {
    spawnTimer = 0;
    spawnItem();
  }

  // Background
  ctx.fillStyle = "#0a0f1a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Stars
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  for (let i = 0; i < 36; i++) {
    const sx = (i * 97 + frameCount * 0.06) % canvas.width;
    const sy = (i * 137) % canvas.height;
    ctx.fillRect(sx, sy, 1.5, 1.5);
  }

  // ─── Draw catcher (mouth) ───
  const cr = catcherRadius();
  const catcherColor = mouthOpen ? "rgba(255,180,30,0.45)" : "rgba(100,100,100,0.2)";
  const catcherBorder = mouthOpen ? "#ffb830" : "#555";

  // Glow when mouth open
  if (mouthOpen) {
    const glow = ctx.createRadialGradient(catcherX, catcherY, cr * 0.5, catcherX, catcherY, cr * 2.2);
    glow.addColorStop(0, "rgba(255,200,0,0.25)");
    glow.addColorStop(0.5, "rgba(255,150,0,0.1)");
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(catcherX, catcherY, cr * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Catcher circle
  ctx.fillStyle = catcherColor;
  ctx.beginPath();
  ctx.arc(catcherX, catcherY, cr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = catcherBorder;
  ctx.lineWidth = mouthOpen ? 3 : 1.5;
  ctx.stroke();

  // Mouth emoji on catcher
  ctx.font = `${cr * 1.1}px serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(mouthOpen ? "😮" : "😐", catcherX, catcherY);

  // ─── Update & draw items ───
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    item.y += item.speed;

    // Shadow
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.beginPath();
    ctx.arc(item.x + 3, item.y + 3, item.radius, 0, Math.PI * 2);
    ctx.fill();

    // Glow
    const glowCol = item.isBomb ? "rgba(255,40,40,0.18)" : `${item.color}44`;
    const glowGrad = ctx.createRadialGradient(item.x, item.y, item.radius * 0.5, item.x, item.y, item.radius * 2);
    glowGrad.addColorStop(0, glowCol);
    glowGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(item.x, item.y, item.radius * 2, 0, Math.PI * 2);
    ctx.fill();

    // Circle bg
    ctx.fillStyle = item.isBomb ? "#1f1212" : "#13182a";
    ctx.beginPath();
    ctx.arc(item.x, item.y, item.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // EMOJI - big and clear
    ctx.font = `${item.radius * 1.4}px serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(item.emoji, item.x, item.y + 1);

    // ─── Collision check ───
    const dist = Math.hypot(item.x - catcherX, item.y - catcherY);
    const hitDist = item.radius + cr * 0.8;

    if (dist < hitDist) {
      if (mouthOpen) {
        if (item.isBomb) {
          lives--;
          shakeAmount = 22;
          floatingTexts.push({ x: item.x, y: item.y, text: "💥 -1 MẠNG!", color: "#ff3333", life: 55 });
          if (lives <= 0) { gameOver(); return; }
        } else {
          const f = FRUITS.find(fr => fr.emoji === item.emoji) || FRUITS[0];
          score += f.points;
          floatingTexts.push({ x: item.x, y: item.y, text: `+${f.points}`, color: "#ffd966", life: 40 });
        }
        items.splice(i, 1);
        continue;
      }
    }

    // Off screen
    if (item.y > canvas.height + 60) {
      if (!item.isBomb) {
        floatingTexts.push({ x: item.x, y: canvas.height - 20, text: "😢", color: "#888", life: 30 });
      }
      items.splice(i, 1);
    }
  }

  // Floating texts
  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    const ft = floatingTexts[i];
    ft.y -= 1.8;
    ft.life--;
    if (ft.life <= 0) { floatingTexts.splice(i, 1); continue; }
    const a = ft.life / 55;
    ctx.fillStyle = ft.color.startsWith("rgba")
      ? ft.color.replace(/[\d.]+\)$/, `${a.toFixed(2)})`)
      : `rgba(${ft.color.slice(1)},${a.toFixed(2)})`.replace("#", "");
    // Simplify: just use the color with alpha overlay
    ctx.globalAlpha = Math.max(0, a);
    ctx.fillStyle = ft.color;
    ctx.font = `bold 26px Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(ft.text, ft.x, ft.y);
    ctx.globalAlpha = 1;
  }

  // Shake
  if (shakeAmount > 0) shakeAmount *= 0.84;

  animationId = requestAnimationFrame(gameLoop);
}

// ─── Start / Game Over ───
async function startGame() {
  score = 0;
  lives = 3;
  items = [];
  floatingTexts = [];
  spawnTimer = 0;
  frameCount = 0;
  shakeAmount = 0;
  gameTimeLeft = 120;
  countdownActive = true;
  countdownLeft = 3;
  countdownStart = performance.now();
  lastTime = 0;
  mouthX = 0.5;
  mouthY = 0.5;
  catcherX = canvas.width / 2;
  catcherY = canvas.height * 0.5;
  resizeCanvas();
  gameActive = true;
  updateUI();
  startOverlay.classList.add("hidden");
  gameOverOverlay.classList.add("hidden");
  animationId = requestAnimationFrame(gameLoop);
}

function gameOver() {
  gameActive = false;
  cancelAnimationFrame(animationId);
  finalScoreEl.textContent = `🍎 ${score} điểm`;
  gameOverOverlay.classList.remove("hidden");
}

startBtn.addEventListener("click", startGame);
restartBtn.addEventListener("click", startGame);

// ─── Boot ───
(async function boot() {
  try {
    await initFaceLandmarker();
    await startCamera();
    mouthStateEl.textContent = "😐 Sẵn sàng!";
    mouthStateEl.className = "closed";
  } catch (err) {
    console.error(err);
    mouthStateEl.textContent = "❌ Lỗi";
  }
})();
