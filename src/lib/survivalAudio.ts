/**
 * Zero-Signal Survival Audio Engine
 * Berjalan 100% luring (offline) menggunakan Web Speech API (id-ID) & Web Audio API.
 */

let activeAudioCtx: AudioContext | null = null;
let activePulseTimer: number | null = null;

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    'SpeechSynthesisUtterance' in window
  );
}

export function stopVoiceGuidance(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Abaikan error pembatalan speech engine
  }
}

function waitForVoices(timeoutMs = 700): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    if (!isSpeechSynthesisSupported()) {
      resolve([]);
      return;
    }
    const existing = window.speechSynthesis.getVoices();
    if (existing.length > 0) {
      resolve(existing);
      return;
    }

    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener('voiceschanged', onVoicesChanged);
      resolve(window.speechSynthesis.getVoices());
    };
    const onVoicesChanged = () => done();

    window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged);
    window.setTimeout(done, timeoutMs);
  });
}

function pickIndonesianVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const exactId = voices.find((v) => /^id[-_]ID$/i.test(v.lang));
  if (exactId) return exactId;

  const idPrefix = voices.find((v) => /^id\b/i.test(v.lang));
  if (idPrefix) return idPrefix;

  const byName = voices.find((v) =>
    /indonesia|damayanti|ardi/i.test(`${v.name} ${v.lang}`),
  );
  return byName ?? null;
}

/** Normalisasi teks agar ejaan angka desimal & istilah Indonesia terdengar natural di TTS. */
export function prepareIndonesianSpeechText(raw: string): string {
  return raw
    .replace(/(\d+),(\d+)/g, '$1 koma $2')
    .replace(/\b(\d+)\.(\d+)\b/g, '$1 koma $2')
    .replace(/\bkm\b/gi, 'kilometer')
    .replace(/\bmdpl\b/gi, 'meter di atas permukaan laut')
    .replace(/\bWIB\b/g, 'Waktu Indonesia Barat')
    .replace(/\bPVMBG\b/g, 'P V M B G')
    .replace(/\bVONA\b/g, 'V O N A')
    .replace(/\bKRB\b/gi, 'Kawasan Rawan Bencana')
    .replace(/\bSAR\b/g, 'S A R')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function speakVoiceGuidance(
  text: string,
  callbacks?: {
    onEnd?: () => void;
    onError?: () => void;
    onNoIndonesianVoice?: () => void;
  },
): Promise<boolean> {
  if (!isSpeechSynthesisSupported()) {
    callbacks?.onError?.();
    return false;
  }

  try {
    window.speechSynthesis.cancel();
    const voices = await waitForVoices();
    const idVoice = pickIndonesianVoice(voices);
    if (!idVoice && voices.length > 0) {
      callbacks?.onNoIndonesianVoice?.();
    }

    const spokenText = prepareIndonesianSpeechText(text);
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.lang = 'id-ID';
    utterance.rate = 0.92;
    utterance.pitch = 1.0;

    if (idVoice) {
      utterance.voice = idVoice;
    }

    utterance.onend = () => callbacks?.onEnd?.();
    utterance.onerror = () => callbacks?.onError?.();

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    callbacks?.onError?.();
    return false;
  }
}

export function stopRescueWhistle(): void {
  if (activePulseTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(activePulseTimer);
    activePulseTimer = null;
  }
  if (activeAudioCtx) {
    try {
      void activeAudioCtx.close();
    } catch {
      // Abaikan error saat menutup AudioContext
    }
    activeAudioCtx = null;
  }
}

/**
 * Menghasilkan sinyal peluit SAR frekuensi tinggi (~3.100 Hz) dengan pola pulsa darurat.
 */
export function startRescueWhistle(): boolean {
  if (typeof window === 'undefined') return false;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return false;

  stopRescueWhistle();

  try {
    const ctx = new AudioCtx();
    activeAudioCtx = ctx;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const triggerBurst = () => {
      if (!activeAudioCtx || activeAudioCtx.state === 'closed') return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(3080, now);
      osc.frequency.exponentialRampToValueAtTime(3220, now + 0.18);
      osc.frequency.exponentialRampToValueAtTime(3050, now + 0.55);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.85, now + 0.03);
      gain.gain.setValueAtTime(0.85, now + 0.48);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.6);
    };

    triggerBurst();
    activePulseTimer = window.setInterval(triggerBurst, 950);
    return true;
  } catch {
    stopRescueWhistle();
    return false;
  }
}
