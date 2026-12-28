/**
 * Small Web Audio synth for game sounds and optional ambient music.
 * No audio files are needed, so everything works offline and in the PWA cache.
 */

type SfxName =
  | 'click'
  | 'dice'
  | 'move'
  | 'capture'
  | 'home'
  | 'win'
  | 'lose'
  | 'turn'
  | 'error'
  | 'pop'
  | 'start'
  | 'pass';

let ctx: AudioContext | null = null;
let soundEnabled = true;
let musicEnabled = false;
let musicTimer: number | null = null;
let musicStep = 0;
let musicMaster: GainNode | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(
  frequency: number,
  startOffset: number,
  duration: number,
  options: { type?: OscillatorType; volume?: number; slideTo?: number } = {},
): void {
  const c = getContext();
  if (!c) return;
  const { type = 'sine', volume = 0.06, slideTo } = options;
  const t0 = c.currentTime + startOffset;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + duration);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + Math.min(0.02, duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.03);
}

function noise(startOffset: number, duration: number, volume = 0.05, centerFreq = 1200): void {
  const c = getContext();
  if (!c) return;
  const frames = Math.floor(c.sampleRate * duration);
  const buffer = c.createBuffer(1, frames, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i += 1) data[i] = Math.random() * 2 - 1;
  const source = c.createBufferSource();
  source.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = centerFreq;
  filter.Q.value = 0.8;
  const gain = c.createGain();
  const t0 = c.currentTime + startOffset;
  gain.gain.setValueAtTime(volume, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  source.connect(filter).connect(gain).connect(c.destination);
  source.start(t0);
}

export function playSfx(name: SfxName): void {
  if (!soundEnabled) return;
  try {
    switch (name) {
      case 'click':
        tone(620, 0, 0.055, { type: 'triangle', volume: 0.045, slideTo: 760 });
        break;
      case 'dice':
        noise(0, 0.09, 0.05, 1800);
        noise(0.1, 0.07, 0.04, 1400);
        noise(0.19, 0.1, 0.045, 1100);
        tone(220, 0, 0.06, { type: 'square', volume: 0.025, slideTo: 160 });
        tone(180, 0.18, 0.07, { type: 'square', volume: 0.025, slideTo: 140 });
        tone(520, 0.3, 0.09, { type: 'triangle', volume: 0.05, slideTo: 680 });
        break;
      case 'move':
        tone(460, 0, 0.07, { type: 'sine', volume: 0.04, slideTo: 620 });
        break;
      case 'capture':
        noise(0, 0.22, 0.07, 600);
        tone(430, 0, 0.28, { type: 'sawtooth', volume: 0.055, slideTo: 110 });
        tone(160, 0.08, 0.2, { type: 'triangle', volume: 0.05, slideTo: 70 });
        break;
      case 'home':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.07, 0.16, { type: 'triangle', volume: 0.055 }));
        break;
      case 'win':
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
          tone(f, i * 0.11, 0.28, { type: 'triangle', volume: 0.075 });
          tone(f / 2, i * 0.11, 0.3, { type: 'sine', volume: 0.04 });
        });
        noise(0.55, 0.35, 0.03, 3200);
        break;
      case 'lose':
        [392, 349.23, 293.66, 246.94].forEach((f, i) => tone(f, i * 0.15, 0.3, { type: 'triangle', volume: 0.06, slideTo: f * 0.94 }));
        break;
      case 'turn':
        tone(523.25, 0, 0.1, { type: 'sine', volume: 0.04 });
        tone(659.25, 0.09, 0.13, { type: 'sine', volume: 0.04 });
        break;
      case 'error':
        tone(170, 0, 0.12, { type: 'square', volume: 0.035 });
        tone(140, 0.11, 0.15, { type: 'square', volume: 0.03 });
        break;
      case 'pop':
        tone(680, 0, 0.08, { type: 'sine', volume: 0.05, slideTo: 980 });
        break;
      case 'start':
        [392, 523.25, 659.25, 783.99].forEach((f, i) => tone(f, i * 0.08, 0.22, { type: 'triangle', volume: 0.065 }));
        break;
      case 'pass':
        tone(440, 0, 0.12, { type: 'sine', volume: 0.04, slideTo: 660 });
        tone(660, 0.1, 0.16, { type: 'sine', volume: 0.04, slideTo: 880 });
        break;
    }
  } catch {
    /* audio is an enhancement; never break gameplay */
  }
}

const CHORDS: number[][] = [
  [220, 261.63, 329.63, 392], // Am7
  [174.61, 220, 261.63, 329.63], // Fmaj7
  [130.81, 196, 261.63, 329.63], // Cmaj7/G
  [196, 246.94, 293.66, 369.99], // G6-ish
  [146.83, 220, 293.66, 349.23], // Dm7-ish
  [164.81, 246.94, 329.63, 392], // Em7
];

function scheduleChord(): void {
  const c = getContext();
  if (!c || !musicEnabled) return;
  if (!musicMaster) {
    musicMaster = c.createGain();
    musicMaster.gain.value = 0.55;
    musicMaster.connect(c.destination);
  }
  const chord = CHORDS[musicStep % CHORDS.length];
  musicStep += 1;
  const t0 = c.currentTime + 0.03;
  chord.forEach((freq, idx) => {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
    osc.frequency.value = freq;
    const peak = 0.026 - idx * 0.003;
    gain.gain.setValueAtTime(0.0001, t0 + idx * 0.06);
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.6 + idx * 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 3.3);
    osc.connect(gain).connect(musicMaster!);
    osc.start(t0);
    osc.stop(t0 + 3.5);
  });
  // A sparse melodic bell on alternate chords.
  if (musicStep % 2 === 0) {
    const melody = chord[(musicStep + 1) % chord.length] * 2;
    tone(melody, 0.85, 0.9, { type: 'sine', volume: 0.022, slideTo: melody * 0.995 });
  }
}

function startMusicTimer(): void {
  if (musicTimer !== null || !musicEnabled) return;
  if (!ctx) return;
  scheduleChord();
  musicTimer = window.setInterval(() => scheduleChord(), 3200);
}

function stopMusicTimer(): void {
  if (musicTimer !== null) {
    window.clearInterval(musicTimer);
    musicTimer = null;
  }
  if (musicMaster && ctx) {
    try {
      musicMaster.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
    } catch {
      /* ignore */
    }
  }
  musicMaster = null;
}

export function configureAudio(options: { sound: boolean; music: boolean }): void {
  soundEnabled = options.sound;
  const musicChanged = musicEnabled !== options.music;
  musicEnabled = options.music;
  if (!musicEnabled) {
    stopMusicTimer();
  } else if (ctx && (musicChanged || musicTimer === null)) {
    startMusicTimer();
  }
}

/** Call from a user gesture to allow browsers to start/resume audio. */
export function unlockAudio(): void {
  const c = getContext();
  if (c && musicEnabled && musicTimer === null) startMusicTimer();
}
