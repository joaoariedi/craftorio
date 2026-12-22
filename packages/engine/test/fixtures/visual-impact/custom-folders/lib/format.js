// Formatting shared by the screens and the server.
export function price(cents) {
  return (cents / 100).toFixed(2) + ' EUR';
}

export function slug(text) {
  return String(text).toLowerCase().replace(/\s+/g, '-');
}
