// The control channel as an outside session reaches it (#336, #1010), shared by its tests:
// request(url, { method, headers, body }) → { status, json, text } (a loopback JSON request, 10 s timeout);
// openChannel(t, service) turns the controlChannel setting on, opens the endpoint (stopped by t.after) and returns
// { control, status, file, endpoint, call(channel, arg, headers) }; readCalls(service) reads control/calls.jsonl.
// The control module is required at the call, so a test file that loads this helper loads before it exists.
const fs = require('fs');
const path = require('path');
const http = require('http');

function request(url, { method = 'POST', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, json, text: data });
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('timeout')));
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

// Turns the switch on and opens the endpoint; returns what an outside session reads.
async function openChannel(t, service) {
  const { createControlChannel } = require('../../control');
  const control = createControlChannel({ service });
  t.after(() => control.stop());
  service.api['settings:set']({ controlChannel: true });
  const status = await control.update();
  const file = path.join(service.workspace().root, 'control', 'endpoint.json');
  const endpoint = JSON.parse(fs.readFileSync(file, 'utf8'));
  const call = (channel, arg, headers = {}) => request(`${endpoint.url}/api/${channel}`, {
    headers: { authorization: `Bearer ${endpoint.token}`, ...headers },
    body: arg === undefined ? {} : { arg },
  });
  return { control, status, file, endpoint, call };
}

// the calls the control channel logged, oldest first; `root`: the workspace folder (default: the service's)
function readCalls(service, root = service.workspace().root) {
  const file = path.join(root, 'control', 'calls.jsonl');
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

module.exports = { openChannel, readCalls, request };
