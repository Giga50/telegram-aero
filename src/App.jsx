import React, { useEffect, useRef, useState } from 'react';
import { supabase, emailOf } from './supabase.js';

export default function App() {
  const [session, setSession] = useState(null);
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [me, setMe] = useState('');
  const [users, setUsers] = useState([]);
  const [online, setOnline] = useState([]);
  const [messages, setMessages] = useState([]);
  const [selected, setSelected] = useState('*');
  const [draft, setDraft] = useState('');
  const [connected, setConnected] = useState(false);

  const socket = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
    });

    const { data } = supabase.auth.onAuthStateChange(
      (_event, session) => setSession(session)
    );

    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session?.access_token) {
      socket.current?.close();
      setConnected(false);
      return;
    }

    let stopped = false;
    let retry;

    function connect() {
      if (stopped) return;

      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${location.host}`);

      socket.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({
          t: 'auth',
          token: session.access_token
        }));
      };

      ws.onmessage = event => {
        let data;

        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }

        if (data.t === 'ready') {
          setMe(data.me);
          setMessages(data.history || []);
          setConnected(true);
        }

        if (data.t === 'presence') {
          setUsers(data.users || []);
          setOnline(data.online || []);
        }

        if (data.t === 'msg') {
          setMessages(old =>
            old.some(m => m.id === data.msg.id)
              ? old
              : [...old, data.msg]
          );
        }

        if (data.t === 'error') {
          setError(data.msg);
          if (data.fatal) supabase.auth.signOut();
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!stopped) retry = setTimeout(connect, 2500);
      };

      ws.onerror = () => ws.close();
    }

    connect();

    return () => {
      stopped = true;
      clearTimeout(retry);
      socket.current?.close();
    };
  }, [session?.access_token]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages]);

  async function authenticate(event) {
    event.preventDefault();
    setError('');

    const nick = username.trim().toLowerCase();

    if (!/^[a-z0-9_]{3,20}$/.test(nick)) {
      setError('Ник должен содержать 3–20 символов.');
      return;
    }

    if (password.length < 8) {
      setError('Пароль должен содержать минимум 8 символов.');
      return;
    }

    const email = emailOf(nick);

    const result = mode === 'register'
      ? await supabase.auth.signUp({
          email,
          password,
          options: { data: { username: nick } }
        })
      : await supabase.auth.signInWithPassword({
          email,
          password
        });

    if (result.error) {
      setError(result.error.message);
      return;
    }

    if (mode === 'register' && !result.data.session) {
      setError('Отключи Confirm email в настройках Supabase Auth.');
    }
  }

  function sendMessage(event) {
    event.preventDefault();

    const text = draft.trim();

    if (
      !text ||
      !socket.current ||
      socket.current.readyState !== WebSocket.OPEN
    ) return;

    socket.current.send(JSON.stringify({
      t: 'msg',
      to: selected,
      text
    }));

    setDraft('');
  }

  async function logout() {
    await supabase.auth.signOut();
    setSession(null);
    setMessages([]);
    setSelected('*');
  }

  if (!session) {
    return (
      <main className="auth-screen">
        <form className="auth-card" onSubmit={authenticate}>
          <div className="logo">A</div>
          <h1>Telegram Aero</h1>
          <p>Веб-мессенджер</p>

          <input
            placeholder="Имя пользователя"
            value={username}
            onChange={e => setUsername(e.target.value)}
          />

          <input
            type="password"
            placeholder="Пароль"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />

          {error && <div className="error">{error}</div>}

          <button type="submit">
            {mode === 'login' ? 'Войти' : 'Зарегистрироваться'}
          </button>

          <button
            type="button"
            className="switch"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError('');
            }}
          >
            {mode === 'login'
              ? 'Создать аккаунт'
              : 'Уже есть аккаунт? Войти'}
          </button>
        </form>
      </main>
    );
  }

  const contacts = users.filter(user => user !== me);

  const visible = messages.filter(message =>
    selected === '*'
      ? message.to === '*'
      : (
          (message.from === me && message.to === selected) ||
          (message.from === selected && message.to === me)
        )
  );

  return (
    <main className="app">
      <aside className="sidebar">
        <header>
          <b>Telegram Aero</b>
          <small>{connected ? 'В сети' : 'Подключение...'}</small>
        </header>

        <button
          className={selected === '*' ? 'active' : ''}
          onClick={() => setSelected('*')}
        >
          # Общий чат
        </button>

        <h3>Контакты</h3>

        {contacts.map(user => (
          <button
            key={user}
            className={selected === user ? 'active' : ''}
            onClick={() => setSelected(user)}
          >
            {user}
            <small>
              {online.includes(user) ? 'В сети' : 'Не в сети'}
            </small>
          </button>
        ))}

        <footer>
          <b>{me}</b>
          <button onClick={logout}>Выйти</button>
        </footer>
      </aside>

      <section className="chat">
        <header>
          {selected === '*' ? 'Общий чат' : selected}
        </header>

        <div className="messages" ref={listRef}>
          {visible.map(message => (
            <div
              key={message.id}
              className={
                message.from === me ? 'message mine' : 'message'
              }
            >
              {selected === '*' && <b>{message.from}</b>}
              <div>{message.text}</div>
              <small>
                {new Date(message.ts).toLocaleTimeString('ru-RU', {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </small>
            </div>
          ))}
        </div>

        <form className="composer" onSubmit={sendMessage}>
          <input
            value={draft}
            onChange={e => setDraft(e.target.value)}
            placeholder="Сообщение..."
            maxLength={2000}
          />
          <button disabled={!connected || !draft.trim()}>
            Отправить
          </button>
        </form>
      </section>
    </main>
  );
    }
