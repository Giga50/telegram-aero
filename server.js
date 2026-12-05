const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { createClient } = require('@supabase/supabase-js');

const PORT = process.env.PORT || 3000;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Задайте SUPABASE_URL и SUPABASE_PUBLISHABLE_KEY');
  process.exit(1);
}

// Сервер НЕ использует service_role: каждый запрос к базе идёт с JWT самого пользователя,
// поэтому RLS действует и сервер физически не может читать/писать больше, чем пользователь.
const BASE = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const anon = createClient(SUPABASE_URL, SUPABASE_KEY, BASE);
function userClient(token) {
  return createClient(SUPABASE_URL, SUPABASE_KEY, Object.assign({}, BASE, { global: { headers: { Authorization: 'Bearer ' + token } } }));
}

const names = new Map();  // id -> username
const ids = new Map();    // username -> id
const online = new Map(); // username -> Set<ws>

/* ---------- статика ---------- */
const DIST = path.join(__dirname, 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = http.createServer(function (req, res) {
  var urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/healthz') { res.writeHead(200); return res.end('ok'); }
  var file = path.normalize(path.join(DIST, urlPath));
  if (file.indexOf(DIST) !== 0) { res.writeHead(403); return res.end(); }
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) file = path.join(DIST, 'index.html');
    fs.readFile(file, function (e, data) {
      if (e) { res.writeHead(500); return res.end('Сначала выполните: npm run build'); }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': file.indexOf('assets') >= 0 ? 'public,max-age=31536000,immutable' : 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(data);
    });
  });
});

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });

function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function presence() {
  var on = Array.from(online.keys());
  var all = Array.from(names.values());
  wss.clients.forEach(function (c) { if (c.user) send(c, { t: 'presence', online: on, users: all }); });
}
function toClient(r) {
  return {
    id: r.id,
    from: names.get(r.sender_id) || '?',
    to: r.recipient_id ? (names.get(r.recipient_id) || '?') : '*',
    text: r.body,
    ts: Date.parse(r.created_at),
    re: r.reply_from ? { from: r.reply_from, text: r.reply_text || '' } : null
  };
}
async function loadProfiles(db) {
  const res = await db.from('profiles').select('id,username');
  if (res.data) res.data.forEach(function (p) { names.set(p.id, p.username); ids.set(p.username, p.id); });
}

wss.on('connection', function (ws) {
  ws.isAlive = true;
  ws.on('pong', function () { ws.isAlive = true; });
  ws.hits = [];

  ws.on('message', async function (raw) {
    var m; try { m = JSON.parse(raw); } catch (e) { return; }

    /* вход по JWT из Supabase Auth / обновление токена */
    if (m.t === 'auth' || m.t === 'token') {
      var token = String(m.token || '');
      var got = await anon.auth.getUser(token);   // проверка подписи и сессии на стороне Supabase
      if (got.error || !got.data.user) return send(ws, { t: 'error', msg: 'Сессия недействительна, войдите снова', fatal: true });
      var uid = got.data.user.id;
      if (ws.uid && ws.uid !== uid) return;
      ws.db = userClient(token);
      if (m.t === 'token') return;

      ws.uid = uid;
      await loadProfiles(ws.db);
      var name = names.get(uid);
      if (!name) return send(ws, { t: 'error', msg: 'Профиль не найден', fatal: true });
      ws.user = name;
      (online.get(name) || online.set(name, new Set()).get(name)).add(ws);

      var hist = await ws.db.from('messages').select('*').order('created_at', { ascending: false }).limit(500);
      send(ws, { t: 'ready', me: name, history: (hist.data || []).reverse().map(toClient) });
      presence();
      return;
    }

    if (!ws.user || !ws.db) return;

    if (m.t === 'msg') {
      var now = Date.now();
      ws.hits = ws.hits.filter(function (t) { return now - t < 10000; });
      if (ws.hits.length >= 15) return send(ws, { t: 'error', msg: 'Слишком часто' });
      ws.hits.push(now);

      var text = String(m.text || '').trim().slice(0, 2000);
      var to = String(m.to || '*');
      if (!text) return;
      var rid = null;
      if (to !== '*') { rid = ids.get(to); if (!rid) return; }

      var row = { body: text, recipient_id: rid };
      if (m.re && typeof m.re === 'object') {
        row.reply_from = String(m.re.from || '').slice(0, 20);
        row.reply_text = String(m.re.text || '').slice(0, 120);
      }
      var ins = await ws.db.from('messages').insert(row).select().single();   // RLS проверяет sender_id = auth.uid()
      if (ins.error) return send(ws, { t: 'error', msg: 'Не удалось отправить сообщение' });

      var out = { t: 'msg', msg: toClient(ins.data) };
      var targets = to === '*'
        ? Array.from(wss.clients).filter(function (c) { return c.user; })
        : [].concat(Array.from(online.get(to) || []), Array.from(online.get(ws.user) || []));
      targets.forEach(function (c) { send(c, out); });
    }
  });

  ws.on('close', function () {
    if (ws.user && online.has(ws.user)) {
      online.get(ws.user).delete(ws);
      if (!online.get(ws.user).size) online.delete(ws.user);
      presence();
    }
  });
});

// ping каждые 30 с: держит соединение за прокси Render и убирает мёртвые сокеты
setInterval(function () {
  wss.clients.forEach(function (c) {
    if (!c.isAlive) return c.terminate();
    c.isAlive = false; c.ping();
  });
}, 30000);

server.listen(PORT, function () { console.log('Telegram Aero on :' + PORT); });
