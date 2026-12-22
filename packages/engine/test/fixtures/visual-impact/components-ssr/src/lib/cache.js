const entries = new Map();

export function remember(key, value) {
  entries.set(key, value);
}

export function recall(key) {
  return entries.get(key);
}
