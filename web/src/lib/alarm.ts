// The stop ticket page reads the vault while it stays open. When a withdrawal
// is asked for, it rings and shows a notification of the system, if the
// person turned that on. Nothing leaves this browser: no server is told, and
// a closed page warns nobody.

const PREFERENCE_KEY = "rootlatch/v1/ticket-alerts";

export type NotificationAccess = "granted" | "denied" | "default" | "unsupported";

/** Whether this browser may show notifications for the site. */
export function notificationAccess(): NotificationAccess {
  if (typeof window === "undefined" || typeof window.Notification === "undefined") return "unsupported";
  return window.Notification.permission;
}

/** Whether the person turned alerts on, on this device. */
export function alertsWanted(): boolean {
  try {
    return window.localStorage.getItem(PREFERENCE_KEY) === "on";
  } catch {
    return false;
  }
}

export function setAlertsWanted(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(PREFERENCE_KEY, "on");
    else window.localStorage.removeItem(PREFERENCE_KEY);
  } catch {
    // Kept for this visit only.
  }
}

/** Asks the browser for notifications, once the person pressed a button for it. */
export async function askNotifications(): Promise<NotificationAccess> {
  if (notificationAccess() === "unsupported") return "unsupported";
  try {
    return await window.Notification.requestPermission();
  } catch {
    return notificationAccess();
  }
}

let audio: AudioContext | null = null;
const soundListeners = new Set<() => void>();

function announce(): void {
  for (const listener of [...soundListeners]) listener();
}

function context(): AudioContext | null {
  if (audio !== null) return audio;
  try {
    audio = new AudioContext();
  } catch {
    return null;
  }
  audio.addEventListener("statechange", announce);
  return audio;
}

/** Whether the page can make sound now. After a load, it cannot until the person does something on it. */
export function soundReady(): boolean {
  return audio !== null && audio.state === "running";
}

/** Calls listener whenever the page gains or loses the right to make sound. Returns what stops it. */
export function onSoundChange(listener: () => void): () => void {
  soundListeners.add(listener);
  return () => {
    soundListeners.delete(listener);
  };
}

/**
 * Browsers let a page make sound only once the person did something on it.
 * Called from a press, this readies the sound for later. Resolves with
 * whether the page can make sound, within timeoutMs.
 */
export function armSound(timeoutMs = 1000): Promise<boolean> {
  const sound = context();
  if (sound === null) return Promise.resolve(false);
  // A sound made within a press may start at once, without a change of state to tell.
  if (sound.state === "running") {
    announce();
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    // A browser that does not let the page start yet keeps resume() waiting.
    const timer = setTimeout(() => resolve(soundReady()), timeoutMs);
    sound.resume().then(
      () => {
        clearTimeout(timer);
        announce();
        resolve(soundReady());
      },
      () => {
        clearTimeout(timer);
        resolve(false);
      },
    );
  });
}

/** Three short double tones. Returns false, silent, when the browser has not let the page make sound yet. */
export function ring(): boolean {
  if (audio === null || audio.state !== "running") return false;
  const start = audio.currentTime + 0.05;
  for (let round = 0; round < 3; round++) {
    for (const [offset, frequency] of [
      [0, 880],
      [0.2, 660],
    ] as const) {
      const at = start + round * 0.7 + offset;
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.type = "sine";
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
      tone.connect(gain).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.2);
    }
  }
  return true;
}

/**
 * Shows a notification of the system, which brings the page forward when
 * clicked. One that stays waits until the person closes it. Returns whether
 * the browser took it.
 */
export function notify(title: string, body: string, tag: string, stays = true): boolean {
  if (notificationAccess() !== "granted") return false;
  try {
    const note = new window.Notification(title, { body, tag, requireInteraction: stays });
    note.onclick = () => {
      window.focus();
      note.close();
    };
    return true;
  } catch {
    // Some browsers show notifications only from a service worker: the page still rings.
    return false;
  }
}
