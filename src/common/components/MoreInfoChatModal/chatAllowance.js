export const MAX_QUESTIONS = 5;
export const COOLDOWN_MS = 30 * 60 * 1000;

export function allowanceKey(data, viewer) {
  const id = data?.requestId || data?.req_id || data?.id;
  if (!id || !viewer) return null;
  return `moreInfoAllowance_${encodeURIComponent(viewer)}:${encodeURIComponent(id)}`;
}

const fresh = () => ({ remaining: MAX_QUESTIONS, expiresAt: null });
// If storage is disabled, keep progress while the page stays open.
const memory = new Map();

function read(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function remove(key) {
  memory.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

export function loadAllowance(key) {
  if (!key) return fresh();
  const state = read(key);
  if (!state) return fresh();
  const { remaining, expiresAt } = state;
  if (remaining === 0 && Number.isFinite(expiresAt) && expiresAt > Date.now()) {
    return { remaining, expiresAt };
  }
  if (
    Number.isInteger(remaining) &&
    remaining > 0 &&
    remaining < MAX_QUESTIONS &&
    expiresAt === null
  ) {
    return { remaining, expiresAt };
  }
  remove(key);
  return fresh();
}

// Existing cooldown-only records predate viewer-specific balances. Honor
// them until their original expiry without starting or extending a timer.
export function isCoolingDown(data, viewer) {
  const id = data?.requestId || data?.req_id || data?.id;
  if (!id) return false;
  const legacyKey = `moreInfoCooldown_${id}`;
  const legacy = read(legacyKey);
  if (legacy) {
    if (Number.isFinite(legacy.expiresAt) && legacy.expiresAt > Date.now()) {
      return true;
    }
    remove(legacyKey);
  }
  return loadAllowance(allowanceKey(data, viewer)).remaining === 0;
}

export function countReply(key, current) {
  const state = key ? loadAllowance(key) : current;
  if (state.remaining === 0) return state;
  const remaining = state.remaining - 1;
  const next = {
    remaining,
    expiresAt: remaining === 0 ? Date.now() + COOLDOWN_MS : null,
  };
  if (key) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      memory.delete(key);
    } catch {
      memory.set(key, next);
    }
  }
  return next;
}

// Serialize a follow-up from the balance check through the successful write.
// A second tab keeps its draft instead of sending it later without warning.
export async function withQuestionLock(key, signal, send) {
  if (!key || !navigator.locks?.request) return send(true);
  let started = false;
  try {
    return await navigator.locks.request(key, { ifAvailable: true }, (lock) => {
      started = true;
      if (signal.aborted) return;
      if (!lock) return send(false);
      // Closing the dialog releases the lock even if the network is stalled.
      const closed = new Promise((resolve) =>
        signal.addEventListener("abort", resolve, { once: true }),
      );
      return Promise.race([closed, send(true)]);
    });
  } catch (error) {
    // Some private contexts expose the API but deny access. Never replay a
    // request if its callback already started.
    if (!started && error.name === "SecurityError") return send(true);
    throw error;
  }
}
