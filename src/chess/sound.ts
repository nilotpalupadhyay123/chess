// Web Audio API procedural Chess.com-style sounds (no external audio files needed)

let audioCtx: AudioContext | null = null;
let muted = false;

export function setSoundMuted(value: boolean) {
  muted = value;
  try {
    localStorage.setItem('wca_muted', value ? '1' : '0');
  } catch {
    // ignore
  }
}

export function isSoundMuted(): boolean {
  try {
    const saved = localStorage.getItem('wca_muted');
    if (saved === '1') muted = true;
  } catch {
    // ignore
  }
  return muted;
}

function getCtx(): AudioContext | null {
  if (muted) return null;
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(
  freqStart: number,
  freqEnd: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = 'triangle',
  delay = 0
) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

function playWoodNoise(duration: number, filterFreq: number, gainPeak: number, delay = 0) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const bufferSize = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.28));
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(filterFreq, now);
  filter.Q.setValueAtTime(1.8, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(gainPeak, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
}

export function playMoveSound() {
  playWoodNoise(0.065, 920, 0.32);
  playTone(210, 120, 0.055, 0.16, 'triangle');
}

export function playCaptureSound() {
  playWoodNoise(0.095, 680, 0.55);
  playTone(170, 72, 0.08, 0.28, 'sine');
}

export function playCheckSound() {
  playWoodNoise(0.07, 1100, 0.35);
  playTone(620, 440, 0.14, 0.16, 'triangle');
  playTone(880, 660, 0.16, 0.1, 'sine', 0.06);
}

export function playCastleSound() {
  playWoodNoise(0.06, 860, 0.28, 0);
  playTone(190, 115, 0.05, 0.14, 'triangle', 0);
  playWoodNoise(0.06, 980, 0.32, 0.09);
  playTone(230, 130, 0.05, 0.15, 'triangle', 0.09);
}

export function playPromoteSound() {
  playTone(523.25, 523.25, 0.12, 0.16, 'triangle', 0);
  playTone(659.25, 659.25, 0.14, 0.16, 'triangle', 0.07);
  playTone(783.99, 783.99, 0.22, 0.18, 'triangle', 0.14);
}

export function playPremoveSound() {
  playTone(340, 260, 0.04, 0.08, 'sine');
}

export function playGameStartSound() {
  playTone(392.0, 392.0, 0.14, 0.16, 'triangle', 0);
  playTone(523.25, 523.25, 0.26, 0.18, 'triangle', 0.11);
}

export function playGameEndSound() {
  playTone(523.25, 523.25, 0.18, 0.16, 'triangle', 0);
  playTone(659.25, 659.25, 0.18, 0.15, 'triangle', 0.11);
  playTone(783.99, 783.99, 0.36, 0.18, 'triangle', 0.22);
}

export function playLowTimeSound() {
  playTone(880, 740, 0.07, 0.09, 'sine');
}

export function playAlertSound() {
  playTone(540, 540, 0.12, 0.2, 'sawtooth', 0);
  playTone(420, 420, 0.18, 0.18, 'sawtooth', 0.14);
}
