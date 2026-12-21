import { createServer } from 'node:http';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import config from '../google-api-config.js';

const { firebaseConfig } = config;
const dir = join(homedir(), '.config', 'academical');
const file = join(dir, `${firebaseConfig.projectId}.json`);

async function save(session) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomUUID()}`;
  await writeFile(tmp, JSON.stringify(session), { mode: 0o600, flag: 'wx' });
  await rename(tmp, file);
}

export async function logout() {
  await rm(file, { force: true });
  return { signedOut: true };
}

async function refresh(refreshToken) {
  const response = await fetch(`https://securetoken.googleapis.com/v1/token?key=${firebaseConfig.apiKey}`, {
    method: 'POST', signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  });
  if (!response.ok) throw new Error(`Firebase authentication failed (${response.status}). Run academical login.`);
  const data = await response.json();
  if (!data.user_id || !data.id_token || !data.refresh_token) throw new Error('Invalid Firebase session');
  return { uid: data.user_id, token: data.id_token, refreshToken: data.refresh_token };
}

export async function authenticate() {
  const saved = JSON.parse(await readFile(file, 'utf8').catch(() => { throw new Error('Run academical login first.'); }));
  const { token, ...session } = await refresh(saved.refreshToken);
  if (session.uid !== saved.uid) throw new Error('Account changed. Run academical login again.');
  if (session.refreshToken !== saved.refreshToken) await save(session);
  return { token, uid: session.uid };
}

const html = `<!doctype html><meta charset="utf-8"><title>Academical CLI</title>
<h1>Academical CLI</h1><p>Only continue if you started this login in your terminal.</p>
<button>Sign in with Google</button><p id="status"></p>
<script src="https://www.gstatic.com/firebasejs/10.12.5/firebase-app-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.12.5/firebase-auth-compat.js"></script>
<script>
firebase.initializeApp(${JSON.stringify(firebaseConfig)});
const button = document.querySelector('button');
button.onclick = async () => {
  button.disabled = true;
  const status = document.getElementById('status');
  try {
    await firebase.auth().setPersistence(firebase.auth.Auth.Persistence.NONE);
    const {user} = await firebase.auth().signInWithPopup(new firebase.auth.GoogleAuthProvider());
    const result = await fetch(location.pathname, {method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({refreshToken:user.refreshToken})});
    if (!result.ok) throw new Error('Login failed. Check your terminal.');
    status.textContent = 'Signed in as ' + user.email + '. You can close this tab.';
  } catch (error) { status.textContent = error.message; button.disabled = false; }
};
</script>`;

export function login(port = 0) {
  return new Promise((resolve, reject) => {
    const path = '/' + randomUUID();
    let host, busy = false;
    const server = createServer(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Frame-Options', 'DENY');
      if (req.headers.host !== host || req.url !== path || busy) return res.writeHead(404).end();
      if (req.method === 'GET') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
      if (req.method !== 'POST' || req.headers.origin !== `http://${host}` || req.headers['content-type'] !== 'application/json') {
        return res.writeHead(403).end();
      }
      busy = true;
      try {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 16384) throw new Error('Invalid login response');
        }
        const credentials = await refresh(JSON.parse(body).refreshToken);
        const { uid, refreshToken } = credentials;
        await save({ uid, refreshToken });
        res.end('OK');
        resolve({ uid });
      } catch (error) {
        res.writeHead(400).end();
        reject(error);
      } finally { server.close(); }
    });
    const timer = setTimeout(() => {
      server.close(); server.closeAllConnections(); reject(new Error('Login timed out'));
    }, 180000);
    server.on('close', () => clearTimeout(timer));
    server.on('error', error => { clearTimeout(timer); reject(error); });
    server.listen(Number(port), '127.0.0.1', () => {
      host = `localhost:${server.address().port}`;
      console.error(`Open in your browser within 3 minutes: http://${host}${path}`);
    });
  });
}
