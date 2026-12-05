import React, { useEffect, useRef, useState } from 'react';
import { supabase, emailOf } from './supabase.js';
import { Avatar, Badge, Button, Cell, Input, List, Placeholder, Section, Tabbar, TabsList, Title, Caption } from '@telegram-apps/telegram-ui';

const COLORS = ['#e5484d', '#f5a524', '#3ecf8e', '#4da3ff', '#b583ff', '#ff7ab6', '#2dd4bf', '#ff8a4c'];
function col(n) { var h = 0; for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) | 0; return COLORS[Math.abs(h) % COLORS.length]; }
function hm(ts) { var d = new Date(ts); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
const I = (p) => <svg className="i" viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: p }} />;
const ICONS = {
  chats: '<path d="M4 5h16v11H9l-5 4z"/>',
  contacts: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  profile: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="3"/><path d="M6.5 18c1-3 3-4 5.5-4s4.5 1 5.5 4"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', send: '<path d="M4 12l16-8-6 16-3-7z" fill="currentColor"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01"/>',
  clip: '<path d="M20 12l-8 8a5 5 0 01-7-7l9-9a3.5 3.5 0 015 5l-9 9a2 2 0 01-3-3l8-8"/>'
};
const Av = ({ n, size = 48 }) => n === '*'
  ? <Avatar size={size} acronym="#" style={{ background: '#c4161f', color: '#fff' }} />
  : <Avatar size={size} acronym={n.charAt(0).toUpperCase()} style={{ background: col(n), color: '#fff' }} />;

export default function App() {
  const ws = useRef(null), meRef = useRef(null), aliveRef = useRef(false);
  const [me, setMe] = useState(null);
  const [users, setUsers] = useState([]);
  const [online, setOnline] = useState([]);
  const [msgs, setMsgs] = useState([]);
  const [unread, setUnread] = useState({});
  const [page, setPage] = useState('chats');
  const [tab, setTab] = useState('all');
  const [cur, setCur] = useState(null);
  const [replyTo, setReplyTo] = useState(null);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const curRef = useRef(null);
  curRef.current = cur;
  const logRef = useRef(null);

  async function openSocket() {
    const { data } = await supabase.auth.getSession();
    const token = data.session && data.session.access_token;
    if (!token) return;
    const sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    ws.current = sock;
    sock.onopen = () => sock.send(JSON.stringify({ t: 'auth', token }));
    sock.onmessage = (e) => {
      const d = JSON.parse(e.data);
      if (d.t === 'error') { setErr(d.msg); if (d.fatal) logout(); }
      if (d.t === 'ready') { meRef.current = d.me; setMe(d.me); setMsgs(d.history); }
      if (d.t === 'presence') { setUsers(d.users); setOnline(d.online); }
      if (d.t === 'msg') {
        setMsgs((p) => p.concat(d.msg));
        const key = d.msg.to === '*' ? '*' : (d.msg.from === meRef.current ? d.msg.to : d.msg.from);
        if (d.msg.from !== meRef.current && key !== curRef.current) setUnread((u) => ({ ...u, [key]: (u[key] || 0) + 1 }));
      }
    };
    sock.onclose = () => { if (aliveRef.current) setTimeout(openSocket, 2000); };
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { if (data.session) { aliveRef.current = true; openSocket(); } });
    const { data: sub } = supabase.auth.onAuthStateChange((ev, session) => {
      if (ev === 'TOKEN_REFRESHED' && session && ws.current && ws.current.readyState === 1)
        ws.current.send(JSON.stringify({ t: 'token', token: session.access_token }));
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function go(reg) {
    setErr('');
    const u = name.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(u)) return setErr('Ник: 3–20 символов, латиница, цифры и _');
    if (pass.length < 8) return setErr('Пароль: минимум 8 символов');
    const res = reg
      ? await supabase.auth.signUp({ email: emailOf(u), password: pass, options: { data: { username: u } } })
      : await supabase.auth.signInWithPassword({ email: emailOf(u), password: pass });
    if (res.error) return setErr(reg ? 'Не удалось зарегистрироваться: ' + res.error.message : 'Неверный ник или пароль');
    if (!res.data.session) return setErr('В Supabase отключите подтверждение почты (Auth → Providers → Email)');
    aliveRef.current = true; openSocket();
  }

  async function logout() {
    aliveRef.current = false; meRef.current = null;
    try { ws.current.close(); } catch (e) { /* ignore */ }
    await supabase.auth.signOut();
    setMe(null); setMsgs([]); setUsers([]); setOnline([]); setUnread({}); setCur(null); setPage('chats'); setPass('');
  }

  const inChat = (m, k) => k === '*' ? m.to === '*' : (m.from === k && m.to === me) || (m.from === me && m.to === k);
  const last = (k) => { const r = msgs.filter((m) => inChat(m, k)); return r.length ? r[r.length - 1] : null; };
  const total = Object.values(unread).reduce((a, b) => a + b, 0);
  const isOn = (n) => online.indexOf(n) >= 0;
  const others = users.filter((n) => n !== me);

  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [msgs, cur]);

  function openChat(k) { setCur(k); setUnread((u) => ({ ...u, [k]: 0 })); setReplyTo(null); }
  function sendMsg() {
    const t = text.trim(); if (!t || cur === null) return;
    const o = { t: 'msg', to: cur, text: t };
    if (replyTo) o.re = { from: replyTo.from, text: replyTo.text };
    ws.current.send(JSON.stringify(o)); setText(''); setReplyTo(null);
  }

  if (!me) {
    return (
      <div className="auth">
        <h1>Telegram Aero</h1>
        <Input placeholder="Ник (латиница, цифры, _)" autoCapitalize="none" value={name} onChange={(e) => setName(e.target.value)} />
        <Input placeholder="Пароль" type="password" value={pass} onChange={(e) => setPass(e.target.value)} />
        <Button size="l" stretched onClick={() => go(false)}>Войти</Button>
        <Button size="l" stretched mode="gray" onClick={() => go(true)}>Зарегистрироваться</Button>
        <div className="err">{err}</div>
      </div>
    );
  }

  const keys = ['*'].concat(others)
    .filter((k) => page === 'contacts' ? k !== '*' : (tab === 'all' || (tab === 'channels' ? k === '*' : k !== '*')))
    .sort((a, b) => ((last(b) || {}).ts || 0) - ((last(a) || {}).ts || 0));

  const SET = [['#e5484d', '★', 'Настройки клиента'], ['#8b5cf6', '♪', 'Аккаунт'], ['#f59e0b', '☰', 'Настройки чатов'], ['#10b981', '🔒', 'Конфиденциальность'], ['#ef4444', '🔔', 'Уведомления'], ['#3b82f6', '◔', 'Данные и память'], ['#06b6d4', '▤', 'Папки с чатами'], ['#f97316', '▭', 'Устройства'], ['#6366f1', 'A', 'Язык']];

  return (
    <>
      {(page === 'chats' || page === 'contacts') && (
        <div className="page">
          <div className="top"><h1>{page === 'contacts' ? 'Контакты' : 'Чаты'}</h1></div>
          {page === 'chats' && (
            <div className="tabsbar">
              <TabsList>
                {[['all', 'Все'], ['contacts', 'Контакты'], ['channels', 'Каналы']].map(([id, t]) => (
                  <TabsList.Item key={id} selected={tab === id} onClick={() => setTab(id)}>
                    {t}{id === 'all' && total ? ' ' + total : ''}
                  </TabsList.Item>
                ))}
              </TabsList>
            </div>
          )}
          <List>
            {keys.map((k) => {
              const l = last(k);
              const pv = l ? <span className="pv">{l.from === me ? <em>Вы: </em> : (k === '*' ? <em>{l.from}: </em> : null)}{l.text}</span> : (page === 'contacts' ? (isOn(k) ? 'в сети' : 'не в сети') : 'Нет сообщений');
              return (
                <Cell key={k} before={<Av n={k} />} subtitle={pv} onClick={() => openChat(k)}
                  after={<div className="rt"><span className="tm">{l ? hm(l.ts) : ''}</span>{unread[k] ? <Badge type="number" mode="critical">{unread[k]}</Badge> : (k !== '*' && isOn(k) ? <Badge type="dot" mode="primary" /> : null)}</div>}>
                  {k === '*' ? 'Общий чат' : k}
                </Cell>
              );
            })}
          </List>
        </div>
      )}

      {page === 'profile' && (
        <div className="page">
          <div className="top"><h1>Профиль</h1></div>
          <div className="prof">
            <Av n={me} size={96} />
            <Title level="2" weight="2">{me}</Title>
            <Caption className="u">@{me.toLowerCase()}</Caption>
          </div>
          <List>
            <Section>
              <Cell subtitle="Имя пользователя">@{me.toLowerCase()}</Cell>
              <Cell subtitle="Сообщения">{total ? total + ' непрочитанных' : 'Всё прочитано'}</Cell>
              <Cell subtitle="Пользователей на сервере">{users.length}</Cell>
            </Section>
          </List>
        </div>
      )}

      {page === 'settings' && (
        <div className="page">
          <div className="top"><h1>Настройки</h1></div>
          <List>
            <Section>
              {SET.map(([c, ic, t]) => <Cell key={t} before={<div className="si" style={{ background: c }}>{ic}</div>}>{t}</Cell>)}
              <Cell before={<div className="si" style={{ background: '#444' }}>⎋</div>} onClick={logout}><span style={{ color: '#ff2d3b' }}>Выйти</span></Cell>
            </Section>
          </List>
        </div>
      )}

      <div className="navwrap">
        <Tabbar>
          {[['chats', 'Чаты'], ['contacts', 'Контакты'], ['settings', 'Настройки'], ['profile', 'Профиль']].map(([id, t]) => (
            <Tabbar.Item key={id} text={id === 'chats' && total ? t + ' ' + total : t} selected={page === id} onClick={() => setPage(id)}>{I(ICONS[id])}</Tabbar.Item>
          ))}
        </Tabbar>
      </div>

      {cur !== null && (
        <div className="chat">
          <div className="chead">
            <button className="bk" onClick={() => setCur(null)}>{I(ICONS.back)}</button>
            <Av n={cur} size={40} />
            <div>
              <div className="nm">{cur === '*' ? 'Общий чат' : cur}</div>
              <small className={cur === '*' || isOn(cur) ? 'on' : ''}>{cur === '*' ? online.length + ' в сети' : (isOn(cur) ? 'в сети' : 'не в сети')}</small>
            </div>
          </div>
          <div className="log" ref={logRef}>
            {msgs.filter((m) => inChat(m, cur)).map((m) => {
              const mine = m.from === me;
              return (
                <div key={m.id} className={'m ' + (mine ? 'me' : '')}>
                  {cur === '*' && !mine && <Av n={m.from} size={40} />}
                  <div className="bub" onClick={() => setReplyTo(m)}>
                    {cur === '*' && !mine && <span className="n" style={{ color: col(m.from) }}>{m.from}</span>}
                    {m.re && <div className="q"><b>{m.re.from}</b>{m.re.text}</div>}
                    {m.text}<time>{hm(m.ts)}</time>
                  </div>
                </div>
              );
            })}
          </div>
          {replyTo && (
            <div className="rep"><div><b>{replyTo.from}</b>{replyTo.text}</div><button className="bk" onClick={() => setReplyTo(null)}>{I(ICONS.x)}</button></div>
          )}
          <div className="bar">
            <div className="box">
              {I(ICONS.smile)}
              <input placeholder="Сообщение" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendMsg()} />
              {I(ICONS.clip)}
            </div>
            <button className="send" onClick={sendMsg}>{I(ICONS.send)}</button>
          </div>
        </div>
      )}
    </>
  );
}
