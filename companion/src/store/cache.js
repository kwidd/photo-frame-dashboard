// Eviction-tolerant localStorage cache. iOS drops localStorage after disuse and private windows
// or quota errors make it throw, so every access has its own try/catch and a failure is a miss.
// Never throws. No network.

export function read(key) {
  let raw;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return null;
  }
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || typeof parsed.savedAt !== 'number' || !('value' in parsed)) {
      return null;
    }
    return { value: parsed.value, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

export function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify({ value, savedAt: Date.now() }));
    return true;
  } catch {
    return false;
  }
}
