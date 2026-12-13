/**
 * Zero-Signal Survival Audio Engine
 * Berjalan 100% luring (offline) menggunakan Web Speech API & Web Audio API bawaan browser.
 */

let activeAudioCtx: AudioContext | null = null;
let activePulseTimer: number | null = null;

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

export function stopVoiceGuidance(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Abaikan error pembatalan speech engine
  }
}

export function speakVoiceGuidance(
  text: string,
  callbacks?: { onEnd?: () => void; onError?: () => void },
): boolean {
  if (!isSpeechSynthesisSupported()) {
    callbacks?.onError?.();
    return false;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'id-ID';
    utterance.rate = 0.96;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const indonesianVoice = voices.find((v) => /id[-_]ID/i.test(v.lang));
    if (indonesianVoice) {
      utterance.voice = indonesianVoice;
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
 * Menghasilkan sinyal peluit SAR frekuensi tinggi (~3.100 Hz) dengan pola pulsa darurat
 * untuk membantu tim penyelamat menemukan posisi korban saat sinyal seluler mati.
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

      // Frekuensi resonansi standar peluit darurat SAR (3.050 - 3.200 Hz)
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
