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
let items: FallingItem[] = [];
let spawnTimer = 0;
let spawnInterval = 50; // frames between spawns, decreases over time
let baseSpeed = 1.8;
let animationId = 0;
let frameCount = 0;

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
const BOMB = { emoji: "💣", color: "#333" };

const MOUTH_THRESHOLD = 0.025;
const CATCHER_HEIGHT = 160; // height of catch zone at bottom
function clamp(min: number, vw: number, max: number) {
  const v = Math.min(window.innerWidth, window.innerHeight);
  return Math.max(min, Math.min(max, v * vw / 100));
}

// ─── Animation Helpers ───
let floatingTexts: { x: number; y: number; text: string; color: string; life: number }[] = [];
let shakeAmount = 0;

// ─── Canvas Setup ───
function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
resizeCanvas();
window.addEventListener("resize", resizeCanvas);

// ─── MediaPipe Init ───
async function initFaceLandmarker() {
  mouthStateEl.textContent = "⏳ Đang tải model...";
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
  mouthStateEl.textContent = "😐 Ngậm miệng";
  mouthStateEl.className = "closed";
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

function stopCamera() {
  if (stream) {
    stream.getTracks().forEach(t => t.stop());
    stream = null;
  }
}

// ─── Mouth Detection ───
function detectMouth(): { open: boolean; x: number; y: number } {
  if (!faceLandmarker || webcam.readyState < 2) return { open: false, x: 0.5, y: 0.5 };

  const ts = performance.now();
  const result = faceLandmarker.detectForVideo(webcam, ts);

  if (!result.faceLandmarks || result.faceLandmarks.length === 0) {
    return { open: false, x: 0.5, y: 0.5 };
  }

  const lm = result.faceLandmarks[0];
  // Landmarks: 13=upper lip, 14=lower lip
  const upperLip = lm[13];
  const lowerLip = lm[14];

  const mouthHeight = Math.abs(upperLip.y - lowerLip.y);
  return {
    open: mouthHeight > MOUTH_THRESHOLD,
    x: (upperLip.x + lowerLip.x) / 2,
    y: (upperLip.y + lowerLip.y) / 2,
  };
}

// ─── Spawn Items ───
function spawnItem() {
  const isBomb = Math.random() < 0.25 + frameCount * 0.0003; // more bombs over time
  if (isBomb) {
    items.push({
      x: Math.random() * (canvas.width - 120) + 60,
      y: -60,
      radius: 35,
      speed: baseSpeed + Math.random() * 1.5 + frameCount * 0.003,
      emoji: BOMB.emoji,
      color: BOMB.color,
      isBomb: true,
    });
  } else {
    const fruit = FRUITS[Math.floor(Math.random() * FRUITS.length)];
    items.push({
      x: Math.random() * (canvas.width - 120) + 60,
      y: -60,
      radius: 38,
      speed: baseSpeed + Math.random() * 1.5 + frameCount * 0.003,
      emoji: fruit.emoji,
      color: fruit.color,
      isBomb: false,
    });
  }
}

// ─── Collision Check ───
function checkCollision(item: FallingItem): boolean {
  if (!mouthOpen) return false;
  const catcherY = canvas.height - CATCHER_HEIGHT;
  // Item reaches bottom catch zone
  return item.y + item.radius >= catcherY && item.y - item.radius <= canvas.height;
}

// ─── Update UI ───
function updateUI() {
  scoreEl.textContent = `🍎 ${score}`;
  livesEl.textContent = "❤️".repeat(lives) + "🖤".repeat(Math.max(0, 3 - lives));
  if (mouthOpen) {
    mouthStateEl.textContent = "😮 Há miệng - SẴN SÀNG ĐỚP!";
    mouthStateEl.className = "open";
  } else {
    mouthStateEl.textContent = "😐 Ngậm miệng - NÉ BOM";
    mouthStateEl.className = "closed";
  }
}

// ─── Game Loop ───
function gameLoop() {
  if (!gameActive) return;

  frameCount++;
  updateUI();

  // Detect mouth
  const mouth = detectMouth();
  mouthOpen = mouth.open;

  // Spawn timer
  spawnTimer++;
  const interval = Math.max(12, spawnInterval - frameCount * 0.15);
  if (spawnTimer >= interval) {
    spawnTimer = 0;
    spawnItem();
  }

  // Draw background
  ctx.fillStyle = "#0a0f1a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Draw stars for fun
  ctx.fillStyle = "rgba(255,255,255,0.15)";
  for (let i = 0; i < 40; i++) {
    const sx = (i * 97 + frameCount * 0.1) % canvas.width;
    const sy = (i * 137) % canvas.height;
    ctx.fillRect(sx, sy, 2, 2);
  }

  // Draw catch zone at bottom
  const catcherY = canvas.height - CATCHER_HEIGHT;
  const catcherAlpha = mouthOpen ? 0.25 : 0.05;
  const catcherColors = mouthOpen
    ? ["rgba(255,200,0,0.1)", "rgba(255,150,0,0.15)"]
    : ["rgba(100,100,100,0.05)", "rgba(80,80,80,0.08)"];
  const grad = ctx.createLinearGradient(0, catcherY, 0, canvas.height);
  grad.addColorStop(0, catcherColors[0]);
  grad.addColorStop(1, catcherColors[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, catcherY, canvas.width, CATCHER_HEIGHT);

  // Draw catch zone border
  ctx.strokeStyle = mouthOpen ? "rgba(255,180,0,0.6)" : "rgba(255,255,255,0.08)";
  ctx.lineWidth = mouthOpen ? 4 : 1;
  ctx.setLineDash(mouthOpen ? [10, 6] : [20, 20]);
  ctx.beginPath();
  ctx.moveTo(0, catcherY);
  ctx.lineTo(canvas.width, catcherY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Mouth open indicator text
  if (mouthOpen) {
    ctx.fillStyle = "rgba(255,200,0,0.5)";
    ctx.font = `bold ${clamp(16, 4, 24)}px Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("HÁ MIỆNG ĐỚP NGAY!", canvas.width / 2, catcherY - 10);
  }

  // Update & draw items
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    item.y += item.speed;

    // Draw item shadow
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath();
    ctx.arc(item.x + 3, item.y + 3, item.radius, 0, Math.PI * 2);
    ctx.fill();

    // Draw item glow
    const glowColor = item.isBomb ? "rgba(255,50,50,0.2)" : `${item.color}33`;
    const glowGrad = ctx.createRadialGradient(item.x, item.y, item.radius * 0.5, item.x, item.y, item.radius * 1.8);
    glowGrad.addColorStop(0, glowColor);
    glowGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(item.x, item.y, item.radius * 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Draw item circle
    ctx.fillStyle = item.isBomb ? "#2a1a1a" : "#1a1a2e";
    ctx.beginPath();
    ctx.arc(item.x, item.y, item.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Draw emoji BIG & CLEAR
    ctx.font = `${item.radius * 1.3}px serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(item.emoji, item.x, item.y + 1);

    // Check collision
    if (item.y + item.radius >= canvas.height) {
      if (mouthOpen) {
        if (item.isBomb) {
          // Bomb caught!
          lives--;
          shakeAmount = 20;
          floatingTexts.push({ x: item.x, y: item.y, text: "💥 -1 MẠNG!", color: "#ff3333", life: 50 });
          if (lives <= 0) {
            gameOver();
            return;
          }
        } else {
          // Fruit caught!
          const fruit = FRUITS.find(f => f.emoji === item.emoji) || FRUITS[0];
          score += fruit.points;
          floatingTexts.push({ x: item.x, y: item.y, text: `+${fruit.points}`, color: "#ffd966", life: 40 });
        }
      } else {
        // Mouth closed, item passes safely
        if (!item.isBomb) {
          floatingTexts.push({ x: item.x, y: item.y, text: "😐", color: "#888888", life: 30 });
        }
      }
      items.splice(i, 1);
    }
  }

  // Draw floating texts
  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    const ft = floatingTexts[i];
    ft.y -= 1.5;
    ft.life--;
    const alpha = Math.max(0, ft.life / 50);
    ctx.fillStyle = ft.color.startsWith("rgba")
      ? ft.color.replace(/[\d.]+\)$/, `${alpha.toFixed(2)})`)
      : ft.color.replace(")", `,${alpha.toFixed(2)})`).replace("rgb", "rgba");
    ctx.font = `bold ${clamp(18, 5, 28)}px Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(ft.text, ft.x, ft.y);
    if (ft.life <= 0) floatingTexts.splice(i, 1);
  }

  // Shake effect
  if (shakeAmount > 0) shakeAmount *= 0.85;

  animationId = requestAnimationFrame(gameLoop);
}

// ─── Start / Restart ───
async function startGame() {
  score = 0;
  lives = 3;
  items = [];
  floatingTexts = [];
  spawnTimer = 0;
  frameCount = 0;
  shakeAmount = 0;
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

// ─── Event Listeners ───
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
    mouthStateEl.textContent = "❌ Lỗi camera/model";
  }
})();
