const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { createClient } = require('@supabase/supabase-js');

const PORT = Number(process.env.PORT || 3000);
const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_PUBLISHABLE_KEY;

if (!URL || !KEY) {
  console.error('Missing Supabase environment variables');
  process.exit(1);
}

const supabase = createClient(URL, KEY, {
  auth: { persistSession: false }
});

function userClient(token) {
  return createClient(URL, KEY, {
    auth: { persistSession: false },
    global: {
      headers: { Authorization: `Bearer ${token}` }
    }
  });
}

const profiles = new Map();
const online = new Map();
const dist = path.join(__dirname, 'dist');

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(
    (req.url || '/').split('?')[0]
  );

  if (pathname === '/health' || pathname === '/healthz') {
    res.writeHead(200);
    return res.end('ok');
  }

  let file = path.resolve(
    dist,
    `.${pathname === '/' ? '/index.html' : pathname}`
  );

  if (!file.startsWith(dist + path.sep) &&
      file !== path.join(dist, 'index.html')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) {
      file = path.join(dist, 'index.html');
    }

    fs.readFile(file, (readError, data) => {
      if (readError) {
        res.writeHead(500);
        return res.end('Build output missing');
      }

      const types = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png'
      };

      res.writeHead(200, {
        'Content-Type':
          types[path.extname(file)] || 'application/octet-stream'
      });

      res.end(data);
    });
  });
});

const wss = new WebSocketServer({
  server,
  maxPayload: 16 * 1024
});

function send(ws, data) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(data));
  }
}

function presence() {
  const users = [...profiles.values()];
  const active = [...online.keys()];

  for (const ws of wss.clients) {
    if (ws.user) {
      send(ws, {
        t: 'presence',
        users,
        online: active
      });
    }
  }
}

async function loadProfiles(db) {
  const { data, error } = await db
    .from('profiles')
    .select('id, username');

  if (error) throw error;

  for (const item of data) {
    profiles.set(item.id, item.username);
  }
}

function format(row) {
  return {
    id: row.id,
    from: profiles.get(row.sender_id) || 'unknown',
    to: row.recipient_id
      ? profiles.get(row.recipient_id) || 'unknown'
      : '*',
    text: row.body,
    ts: Date.parse(row.created_at)
  };
}

wss.on('connection', ws => {
  ws.on('message', async raw => {
    let data;

    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (data.t === 'auth') {
      const { data: result, error } =
        await supabase.auth.getUser(data.token);

      if (error || !result.user) {
        return send(ws, {
          t: 'error',
          msg: 'Сессия недействительна.',
          fatal: true
        });
      }

      ws.uid = result.user.id;
      ws.db = userClient(data.token);

      try {
        await loadProfiles(ws.db);
      } catch (e) {
        console.error(e.message);
        return send(ws, {
          t: 'error',
          msg: 'Ошибка загрузки профилей.',
          fatal: true
        });
      }

      ws.user = profiles.get(ws.uid);

      if (!ws.user) {
        return send(ws, {
          t: 'error',
          msg: 'Профиль не найден.',
          fatal: true
        });
      }

      if (!online.has(ws.user)) {
        online.set(ws.user, new Set());
      }

      online.get(ws.user).add(ws);

      const { data: history, error: historyError } =
        await ws.db.from('messages')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(300);

      if (historyError) {
        console.error(historyError.message);
      }

      send(ws, {
        t: 'ready',
        me: ws.user,
        history: (history || []).reverse().map(format)
      });

      presence();
      return;
    }

    if (!ws.user || !ws.db || data.t !== 'msg') return;

    const body = String(data.text || '').trim();

    if (!body || body.length > 2000) return;

    const recipientName = String(data.to || '*');
    const recipientId = recipientName === '*'
      ? null
      : [...profiles.entries()]
          .find(([, name]) => name === recipientName)?.[0];

    if (recipientName !== '*' &&
        (!recipientId || recipientId === ws.uid)) {
      return;
    }

    const { data: inserted, error } =
      await ws.db.from('messages')
        .insert({
          body,
          recipient_id: recipientId
        })
        .select('*')
        .single();

    if (error) {
      console.error(error.message);
      return send(ws, {
        t: 'error',
        msg: 'Не удалось отправить сообщение.'
      });
    }

    const outgoing = {
      t: 'msg',
      msg: format(inserted)
    };

    let recipients = [];

    if (!recipientId) {
      recipients = [...wss.clients].filter(client => client.user);
    } else {
      recipients = [
        ...(online.get(recipientName) || []),
        ...(online.get(ws.user) || [])
      ];
    }

    for (const client of new Set(recipients)) {
      send(client, outgoing);
    }
  });

  ws.on('close', () => {
    if (!ws.user || !online.has(ws.user)) return;

    online.get(ws.user).delete(ws);

    if (!online.get(ws.user).size) {
      online.delete(ws.user);
    }

    presence();
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Telegram Aero listening on ${PORT}`);
});
    
