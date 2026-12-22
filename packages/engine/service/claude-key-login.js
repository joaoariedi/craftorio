// @ts-check
// Dedicated PTY only. Never pass a key in argv, a shell command, environment or terminal output.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Accept a single key copied from the Console or a single shell assignment, never a script.
function parseKey(raw) {
  const key = raw.trim().replace(/^(?:export\s+)?ANTHROPIC_API_KEY\s*=\s*/, '').replace(/^(['"])(.*)\1$/, '$2').trim();
  if (!key) throw Error('empty');
  if (/^sk-ant-(?:oat|admin)/i.test(key)) throw Error('kind');
  if (!/^sk-ant-[\x21-\x7e]{20,}$/.test(key) || /['"<>*]|\.\.\./.test(key)) throw Error('format');
  if (key.indexOf('sk-ant-', 1) !== -1) throw Error('duplicate');
  return key;
}

function reason(error) {
  switch (error.message) {
    case 'empty': return 'Nenhuma chave recebida. Cole e aguarde os pontos antes de pressionar Enter.';
    case 'format': return 'Formato não reconhecido. Copie a chave completa do Claude Console. Nada foi enviado.';
    case 'duplicate': return 'Mais de uma chave na entrada. Cole uma única vez. Nada foi enviado.';
    case 'kind': return 'Use uma chave de API do Claude Console, não um token de sessão ou de administração. Nada foi enviado.';
    case 'profile': return 'Perfil em uso. Cancele e crie outra conta.';
    case 'invalid': return 'A Anthropic recusou a chave (HTTP 401). Confira se a chave está ativa e completa.';
    case 'forbidden': return 'A Anthropic negou acesso à lista de modelos (HTTP 403). Verifique as permissões da chave.';
    case 'limited': return 'A Anthropic limitou as consultas (HTTP 429). Aguarde e tente de novo.';
    case 'unverified': return 'A Anthropic não confirmou o acesso. Tente novamente mais tarde.';
    case 'network': return 'Falha de conexão com a Anthropic. A chave não foi validada.';
    default: return 'Não foi possível salvar a chave no perfil local.';
  }
}

async function connect(dir, raw, request = fetch) {
  const key = parseKey(raw);
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || fs.existsSync(path.join(dir, '.credentials.json'))) throw Error('profile');
  const file = path.join(dir, '.claude.json');
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const config = previous === null ? {} : JSON.parse(previous);
  if (!config || typeof config !== 'object' || Array.isArray(config) || config.oauthAccount) throw Error('profile');
  const response = await request('https://api.anthropic.com/v1/models?limit=1', {
    redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
  }).catch(() => { throw Error('network'); });
  await response.body?.cancel();
  if (response.status === 403) throw Error('forbidden');
  if (response.status === 429) throw Error('limited');
  if (!response.ok) throw Error(response.status === 401 ? 'invalid' : 'unverified');
  const temp = path.join(dir, '.login-' + randomUUID());
  try {
    fs.writeFileSync(temp, JSON.stringify({ ...config, primaryApiKey: key }), { flag: 'wx', mode: 0o600 });
    if (previous !== (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)) throw Error('changed');
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function promptKey() {
  const input = process.stdin;
  if (!input.isTTY || !process.env.CLAUDE_CONFIG_DIR) process.exit(1);
  input.setRawMode(true);
  input.setEncoding('utf8');
  process.stdout.write('Claude API key · Ctrl+V / Cmd+V · Enter para validar · Ctrl+C para cancelar\r\n> ');
  let value = '';
  input.on('data', async chunk => {
    for (const c of chunk) {
      if (c === '\x03' || c === '\x04' || value.length > 512) process.exit(1);
      if (c === '\r' || c === '\n') {
        input.pause();
        process.stdout.write('\r\nValidando…\r\n');
        try {
          await connect(process.env.CLAUDE_CONFIG_DIR, value.trim());
          console.log('Chave validada. API key verified.');
          process.exit(0);
        } catch (err) {
          value = '';
          console.log(reason(err));
          process.stdout.write('Tente novamente / Retry · Ctrl+C para cancelar\r\n> ');
          input.resume();
          return;
        }
      }
      if (c === '\x15') value = '';
      else if (c === '\x7f' || c === '\b') value = value.slice(0, -1);
      else if (c >= ' ') value += c;
    }
    process.stdout.write('\r\x1b[2K> ' + (value ? '••••••••  Entrada recebida · Enter para validar' : ''));
  });
}

if (require.main === module) promptKey();
module.exports = { connect, parseKey, reason };
