// Shared singleton AudioContext helper for kitchen & frontdesk alerts.
// Reusing one context avoids exhausting browser hardware audio-context limits during all-day shifts.
export type AudioUnlockState = "running" | "locked" | "unsupported";

type AudioUnlockListener = (state: AudioUnlockState) => void;
type WebAudioNote = {
  freq: number;
  offset: number;
  duration: number;
  gain?: number;
  type?: OscillatorType;
};

let sharedAudioContext: AudioContext | null = null;
let stateChangeListener: (() => void) | null = null;
let lastNotifiedState: AudioUnlockState | null = null;
const unlockListeners = new Set<AudioUnlockListener>();

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function isAudioContextLocked(state: AudioContextState | string): boolean {
  return (state as string) === "suspended" || (state as string) === "interrupted";
}

function notifyUnlockListeners(nextState: AudioUnlockState) {
  if (lastNotifiedState === nextState) return;
  lastNotifiedState = nextState;
  for (const listener of unlockListeners) {
    try {
      listener(nextState);
    } catch {
      // Isolate listener errors so alert playback never breaks.
    }
  }
}

function detachStateChangeListener(ctx: AudioContext | null) {
  if (ctx && stateChangeListener && typeof ctx.removeEventListener === "function") {
    ctx.removeEventListener("statechange", stateChangeListener);
  }
  stateChangeListener = null;
}

function getOrCreateAudioContext(): AudioContext | null {
  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) return null;
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    detachStateChangeListener(sharedAudioContext);
    sharedAudioContext = new AudioCtx();
    stateChangeListener = () => {
      notifyUnlockListeners(getAudioUnlockState());
    };
    if (typeof sharedAudioContext.addEventListener === "function") {
      sharedAudioContext.addEventListener("statechange", stateChangeListener);
    }
    notifyUnlockListeners(getAudioUnlockState());
  }
  return sharedAudioContext;
}

export function getAudioUnlockState(): AudioUnlockState {
  if (!getAudioContextCtor()) return "unsupported";
  if (!sharedAudioContext || sharedAudioContext.state === "closed") return "locked";
  if (isAudioContextLocked(sharedAudioContext.state)) return "locked";
  return sharedAudioContext.state === "running" ? "running" : "locked";
}

export function subscribeAudioUnlockState(cb: (state: AudioUnlockState) => void): () => void {
  unlockListeners.add(cb);
  return () => {
    unlockListeners.delete(cb);
  };
}

export async function unlockAudio(): Promise<AudioUnlockState> {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return "unsupported";
    if (isAudioContextLocked(ctx.state)) {
      await Promise.resolve(ctx.resume()).catch(() => {});
    }
    const state = getAudioUnlockState();
    notifyUnlockListeners(state);
    return state;
  } catch {
    const state = getAudioUnlockState();
    notifyUnlockListeners(state);
    return state;
  }
}

export function resetSharedAudioContextForTest() {
  detachStateChangeListener(sharedAudioContext);
  sharedAudioContext = null;
  lastNotifiedState = null;
  unlockListeners.clear();
}

function scheduleWebAudioNotes(ctx: AudioContext, notes: readonly WebAudioNote[]) {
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
}

export function playWebAudioNotes(notes: readonly WebAudioNote[]) {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    if (isAudioContextLocked(ctx.state)) {
      void Promise.resolve(ctx.resume())
        .then(() => {
          notifyUnlockListeners(getAudioUnlockState());
          if (ctx.state === "running") {
            scheduleWebAudioNotes(ctx, notes);
          }
        })
        .catch(() => {
          notifyUnlockListeners(getAudioUnlockState());
        });
      return;
    }
    if (ctx.state === "running") {
      scheduleWebAudioNotes(ctx, notes);
    }
  } catch {
    // Audio autoplay restricted before user interaction.
  }
}
