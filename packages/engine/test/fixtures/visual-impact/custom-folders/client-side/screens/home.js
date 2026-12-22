// The home screen: shows a price, remembers what was seen.
import { price, slug } from '../../lib/format.js';

const seen = new Map();

function keyOf(name) {
  return slug(name);
}

export function remember(name, value) {
  seen.set(keyOf(name), value);
}

export function renderPrice(el, cents) {
  el.textContent = price(cents);
}
