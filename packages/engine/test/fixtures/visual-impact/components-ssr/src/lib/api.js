import { recall, remember } from './cache.js';

export async function fetchItems() {
  const cached = recall('items');
  if (cached) return cached;
  const items = await fetch('/items').then((r) => r.json());
  remember('items', items);
  return items;
}
