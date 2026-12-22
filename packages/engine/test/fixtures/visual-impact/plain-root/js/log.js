// The site's error log, loaded by every page: records what failed and sends it on, and shows a status line.
var queue = [];

function recordFailure(error, where) {
  queue.push({ message: String(error), where: where });
  return error;
}

function flush() {
  if (!queue.length) return;
  navigator.sendBeacon('/log', JSON.stringify(queue.splice(0)));
}

function statusText(count) {
  return count + ' items';
}

function showStatus(el, count) {
  el.textContent = statusText(count);
}

window.addEventListener('pagehide', flush);
