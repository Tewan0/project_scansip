// Shared singleton AudioContext helper for kitchen & frontdesk alerts.
// Reusing one context avoids exhausting browser hardware audio-context limits during all-day shifts.
let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new AudioCtx();
  }
  if (sharedAudioContext.state === "suspended") {
    void sharedAudioContext.resume().catch(() => {});
  }
  return sharedAudioContext;
}

export function resetSharedAudioContextForTest() {
  sharedAudioContext = null;
}

export function playWebAudioNotes(
  notes: readonly { freq: number; offset: number; duration: number; gain?: number; type?: OscillatorType }[]
) {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = note.type ?? "sine";
      osc.frequency.setValueAtTime(note.freq, now + note.offset);
      gain.gain.setValueAtTime(note.gain ?? 0.25, now + note.offset);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.offset + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.offset);
      osc.stop(now + note.offset + note.duration);
    }
  } catch {
    // Audio autoplay restricted before user interaction.
  }
}
