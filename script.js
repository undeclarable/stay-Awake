let isMonitoring = false;
let eyeClosedStart = null;
let threshold = 3.0;
let earThreshold = 0.25;
let alarmCount = 0;
let sessionStartTime = null;
let sessionTimer = null;
let alarmPlaying = false;
let audioCtx = null;
let faceMeshReady = false;
let faceMesh = null;
let videoStream = null;

const video = document.getElementById('video');
const canvas = document.getElementById('overlay-canvas');
const ctx = canvas.getContext('2d');

// UI

const permScreen    = document.getElementById('permScreen');
const statusPill    = document.getElementById('statusPill');
const statusText    = document.getElementById('statusText');
const timerDisplay  = document.getElementById('timerDisplay');
const thresholdLabel= document.getElementById('thresholdLabel');
const sliderVal     = document.getElementById('sliderVal');
const thresholdSlider = document.getElementById('thresholdSlider');
const eyeBarFill    = document.getElementById('eyeBarFill');
const earText       = document.getElementById('earText');
const sleepOverlay  = document.getElementById('sleepOverlay');
const cameraPanel   = document.getElementById('cameraPanel');
const alarmFlash    = document.getElementById('alarmFlash');
const mainBtn       = document.getElementById('mainBtn');
const alarmCountEl  = document.getElementById('alarmCount');
const sessionTimeEl = document.getElementById('sessionTime');
const noFaceWarn    = document.getElementById('noFaceWarn');
const modelStatus   = document.getElementById('modelStatus');
const loadingFill   = document.getElementById('loadingFill');

// Load MediaPipe 

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = rej;
    document.head.appendChild(s);
  });
}

let loadProgress = 0;
function updateLoad(pct, msg) {
  loadProgress = pct;
  loadingFill.style.width = pct + '%';
  if (msg) modelStatus.textContent = msg;
}

async function initMediaPipe() {
  const MAX_RETRIES = 3;
  let attempt = 0;

  async function tryLoad() {
    attempt++;
    try {
      updateLoad(10, attempt > 1 ? `Retrying... (${attempt}/${MAX_RETRIES})` : 'Loading MediaPipe...');
      await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619/face_mesh.js');
      updateLoad(60, 'Initializing model...');

      faceMesh = new FaceMesh({
        locateFile: (file) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619/${file}`
      });

      faceMesh.setOptions({
        maxNumFaces: 1,
        refineLandmarks: true,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5
      });

      faceMesh.onResults(onResults);
      await faceMesh.initialize();

      updateLoad(100, 'Ready To Go ✓');
      faceMeshReady = true;
      document.getElementById('startCameraBtn').disabled = false;
      document.getElementById('startCameraBtn').textContent = 'Enable Camera';

    } catch(e) {
      console.warn(`Load attempt ${attempt} failed:`, e);
      if (attempt < MAX_RETRIES) {
        updateLoad(0, `Attempt ${attempt} failed. Retrying in 2s...`);
        await new Promise(r => setTimeout(r, 2000));
        return tryLoad();
      } else {
        document.getElementById('netAttempts').textContent = `Failed after ${MAX_RETRIES} attempts`;
        document.getElementById('netOverlay').classList.add('show');
        updateLoad(0, 'Connection failed.');
      }
    }
  }

  tryLoad();
}

document.getElementById('netRetryBtn').addEventListener('click', () => {
  document.getElementById('netOverlay').classList.remove('show');
  faceMesh = null;
  faceMeshReady = false;
  document.getElementById('startCameraBtn').disabled = true;
  document.getElementById('startCameraBtn').textContent = 'Loading...';
  initMediaPipe();
});

document.getElementById('startCameraBtn').disabled = true;
document.getElementById('startCameraBtn').textContent = 'Loading...';
initMediaPipe();

// EAR (Eye Aspect Ratio) 

function dist(a, b, W, H) {
  const dx = (a.x - b.x) * W;
  const dy = (a.y - b.y) * H;
  return Math.sqrt(dx*dx + dy*dy);
}

function computeEAR(landmarks, indices, W, H) {
  const [p1,p2,p3,p4,p5,p6] = indices.map(i => landmarks[i]);
  const ver1 = dist(p2, p6, W, H);
  const ver2 = dist(p3, p5, W, H);
  const hor  = dist(p1, p4, W, H);
  return (ver1 + ver2) / (2.0 * hor);
}

const LEFT_EYE  = [33, 160, 158, 133, 153, 144];
const RIGHT_EYE = [362, 385, 387, 263, 373, 380];

// Process results 

function onResults(results) {
  canvas.width  = video.videoWidth  || canvas.offsetWidth;
  canvas.height = video.videoHeight || canvas.offsetHeight;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (!results.multiFaceLandmarks || results.multiFaceLandmarks.length === 0) {
    noFaceWarn.style.display = 'block';
    updateEyeUI(null);
    return;
  }

  noFaceWarn.style.display = 'none';
  const landmarks = results.multiFaceLandmarks[0];
  const W = canvas.width, H = canvas.height;

  const earL = computeEAR(landmarks, LEFT_EYE, W, H);
  const earR = computeEAR(landmarks, RIGHT_EYE, W, H);
  const ear  = (earL + earR) / 2;
  const eyeOpen = ear > earThreshold;
  const color = eyeOpen ? '#00ffe0' : '#ff3e6c';

  const drawEyePoints = (indices) => {
    ctx.fillStyle = color;
    for (const i of indices) {
      const lm = landmarks[i];
      ctx.beginPath();
      ctx.arc(lm.x * W, lm.y * H, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const drawEyeContour = (indices) => {
    ctx.strokeStyle = color + '88';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    indices.forEach((i, idx) => {
      const lm = landmarks[i];
      if (idx === 0) ctx.moveTo(lm.x * W, lm.y * H);
      else ctx.lineTo(lm.x * W, lm.y * H);
    });
    ctx.closePath();
    ctx.stroke();
  };

  drawEyePoints(LEFT_EYE);
  drawEyePoints(RIGHT_EYE);
  drawEyeContour(LEFT_EYE);
  drawEyeContour(RIGHT_EYE);

  updateEyeUI(ear, eyeOpen);

  if (!isMonitoring) return;

  if (!eyeOpen) {
    if (!eyeClosedStart) eyeClosedStart = Date.now();
    const elapsed = (Date.now() - eyeClosedStart) / 1000;
    updateTimer(elapsed);
    if (elapsed >= threshold && !alarmPlaying) triggerAlarm();
  } else {
    if (eyeClosedStart) eyeClosedStart = null;
    updateTimer(0);
    if (alarmPlaying) stopAlarm();
  }
}

function updateEyeUI(ear, eyeOpen) {
  if (ear === null) {
    eyeBarFill.style.width = '0%';
    eyeBarFill.style.background = 'var(--muted)';
    earText.textContent = 'EAR: —';
    sleepOverlay.classList.remove('show');
    cameraPanel.classList.remove('alerting');
    return;
  }
  const pct = Math.min(100, Math.max(0, (ear / 0.45) * 100));
  eyeBarFill.style.width = pct + '%';
  eyeBarFill.style.background = eyeOpen ? 'var(--accent)' : 'var(--accent2)';
  earText.textContent = `EAR: ${ear.toFixed(3)}`;
  sleepOverlay.classList.toggle('show', !eyeOpen && isMonitoring);
}

function updateTimer(sec) {
  timerDisplay.textContent = sec.toFixed(1) + 's';
  timerDisplay.classList.toggle('danger', sec >= threshold * 0.7);
}

// Alarm 

function triggerAlarm() {
  alarmPlaying = true;
  alarmCount++;
  alarmCountEl.textContent = alarmCount;

  alarmFlash.classList.remove('show');
  void alarmFlash.offsetWidth;
  alarmFlash.classList.add('show');
  cameraPanel.classList.add('alerting');

  statusPill.className = 'status-pill danger';
  statusText.textContent = 'ALARM!';

  playAlarmSound();
}

function playAlarmSound() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();

    const beepPattern = [800, 1000, 800, 1200];
    let time = audioCtx.currentTime;
    beepPattern.forEach((freq) => {
      const osc  = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, time);
      gain.gain.setValueAtTime(0.3, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
      osc.start(time);
      osc.stop(time + 0.2);
      time += 0.25;
    });

    if (alarmPlaying) {
      setTimeout(() => { if (alarmPlaying) playAlarmSound(); }, 1200);
    }
  } catch(e) { console.warn('Audio error:', e); }
}

function stopAlarm() {
  alarmPlaying = false;
  cameraPanel.classList.remove('alerting');
  alarmFlash.classList.remove('show');
  statusPill.className = 'status-pill active';
  statusText.textContent = 'MONITORING';
}

// Camera

async function startCamera() {
  try {
    videoStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
    });
    video.srcObject = videoStream;
    await video.play();
    permScreen.classList.add('hidden');

    let processing = false;
    setInterval(async () => {
      if (processing) return;
      if (faceMesh && video.readyState >= 2) {
        processing = true;
        try { await faceMesh.send({ image: video }); } catch(e) {}
        processing = false;
      }
    }, 100);

  } catch(e) {
    modelStatus.textContent = 'Camera access denied. Please allow camera.';
    console.error(e);
  }
}

document.getElementById('startCameraBtn').addEventListener('click', () => {
  if (faceMeshReady) startCamera();
});


// ─── Controls ───


thresholdSlider.addEventListener('input', () => {
  threshold = parseFloat(thresholdSlider.value);
  sliderVal.textContent = threshold + 's';
  thresholdLabel.textContent = threshold.toFixed(1) + 's';
});

document.querySelectorAll('.sens-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.sens-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    earThreshold = parseFloat(btn.dataset.val);
  });
});

mainBtn.addEventListener('click', () => {
  if (!isMonitoring) {
    isMonitoring = true;
    eyeClosedStart = null;
    sessionStartTime = Date.now();
    mainBtn.className = 'main-btn stop';
    mainBtn.textContent = '■ Stop Monitoring';
    statusPill.className = 'status-pill active';
    statusText.textContent = 'MONITORING';
    sessionTimer = setInterval(updateSession, 1000);
  } else {
    isMonitoring = false;
    eyeClosedStart = null;
    alarmPlaying = false;
    cameraPanel.classList.remove('alerting');
    alarmFlash.classList.remove('show');
    clearInterval(sessionTimer);
    mainBtn.className = 'main-btn start';
    mainBtn.textContent = '▶ Start Monitoring';
    statusPill.className = 'status-pill';
    statusText.textContent = 'STANDBY';
    updateTimer(0);
    sleepOverlay.classList.remove('show');
  }
});

function updateSession() {
  const elapsed = Math.floor((Date.now() - sessionStartTime) / 1000);
  const m = Math.floor(elapsed / 60);
  const s = elapsed % 60;
  sessionTimeEl.textContent = `${m}:${s.toString().padStart(2, '0')}`;
}
