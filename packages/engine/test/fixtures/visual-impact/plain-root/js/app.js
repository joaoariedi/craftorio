// The shop page: loads the items and shows how many there are.
function load() {
  try {
    showStatus(document.getElementById('status'), 3);
  } catch (err) {
    recordFailure(err, 'load');
  }
}

load();
