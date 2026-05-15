const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { Pool } = require('pg');
const app = express();
app.use(cors());
app.use(express.json());

const pool = new Pool({
  host: 'db.glhkkdshwvahapwtporo.supabase.co',
  port: 5432,
  user: 'postgres',
  password: 'Toteto07@++',
  database: 'postgres',
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
  family: 4
});

// Проверка подключения
pool.connect()
  .then(() => console.log('✅ DB connected'))
  .catch(err => console.error('❌ DB error:', err.message));

// ========== ИНИЦИАЛИЗАЦИЯ ТАБЛИЦ ==========
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id BIGINT PRIMARY KEY,
        username TEXT,
        nick TEXT,
        balance INTEGER DEFAULT 0,
        total_bets INTEGER DEFAULT 0,
        total_wagered INTEGER DEFAULT 0,
        total_deposit INTEGER DEFAULT 0,
        avatar_color TEXT DEFAULT '#b8a9ff',
        data JSONB DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS transactions (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        type TEXT,
        amount INTEGER,
        method TEXT,
        wallet TEXT,
        fee INTEGER DEFAULT 0,
        status TEXT DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS bets (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        room_id TEXT,
        amount INTEGER,
        win BOOLEAN,
        ticket INTEGER,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS promos (
        code TEXT PRIMARY KEY,
        multiplier REAL DEFAULT 1,
        max_uses INTEGER DEFAULT 100,
        used_count INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        username TEXT,
        text TEXT,
        reply_to INTEGER,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS bot_configs (
        id SERIAL PRIMARY KEY,
        name TEXT,
        color TEXT,
        avatar TEXT,
        min_bet INTEGER,
        max_bet INTEGER,
        chance REAL DEFAULT 1.0,
        rooms TEXT[]
      );
      INSERT INTO promos (code, multiplier) VALUES ('WELCOME', 1) ON CONFLICT DO NOTHING;
    `);
    console.log('✅ Tables ready');

    const { rows } = await pool.query('SELECT COUNT(*) FROM bot_configs');
    if (parseInt(rows[0].count) === 0) {
      await pool.query(`
        INSERT INTO bot_configs (name, color, avatar, min_bet, max_bet, chance, rooms) VALUES
        ('Crypto', '#f87171', '', 1, 10, 0.8, ARRAY['bomj','classic']),
        ('TapMon', '#fb923c', '', 5, 50, 0.9, ARRAY['classic','major']),
        ('Lucky', '#fbbf24', '', 100, 500, 0.7, ARRAY['major','hyena']),
        ('TonRi', '#a3e635', '', 250, 1000, 0.6, ARRAY['classic','major','hyena']),
        ('MegaT', '#34d399', '', 1000, 5000, 0.5, ARRAY['major','hyena']),
        ('GoldD', '#22d3ee', '', 500, 2500, 0.75, ARRAY['classic','major']),
        ('BigWi', '#60a5fa', '', 100, 2500, 0.65, ARRAY['classic','major','hyena']),
        ('FastC', '#a78bfa', '', 1, 25, 0.9, ARRAY['bomj','classic']),
        ('CoinH', '#f472b6', '', 10, 100, 0.85, ARRAY['bomj','classic','major']);
      `);
      console.log('✅ Bots inserted');
    }
  } catch(e) {
    console.error('❌ Init error:', e.message);
  }
})();

// ========== КОМНАТЫ ==========
const rooms = {};
const ROOM_CONFIGS = {
  bomj: { min: 1, max: 50 },
  classic: { min: 10, max: 500 },
  major: { min: 250, max: 5000 },
  hyena: { min: 5000, max: 25000 }
};
const TICKETS_PER_COIN = 10;
const HOUSE_FEE = 0.10;

let botConfigs = [];

async function loadBotConfigs() {
  try {
    const { rows } = await pool.query('SELECT * FROM bot_configs');
    botConfigs = rows;
  } catch(e) {}
}

async function genBots(roomId) {
  const room = rooms[roomId];
  room.bank = 0;
  room.players = room.players.filter(p => !p.isBot);
  const candidates = botConfigs.filter(b => b.rooms && b.rooms.includes(roomId));
  if (candidates.length === 0) return;
  const count = 5 + Math.floor(Math.random() * 7);
  for (let i = 0; i < count; i++) {
    const cfg = candidates[Math.floor(Math.random() * candidates.length)];
    const bet = Math.floor(cfg.min_bet + Math.random() * (cfg.max_bet - cfg.min_bet + 1));
    if (Math.random() > cfg.chance) continue;
    room.players.push({
      name: cfg.name,
      color: cfg.color,
      avatar: cfg.avatar || null,
      bet,
      tickets: bet * TICKETS_PER_COIN,
      isBot: true
    });
    room.bank += bet;
  }
}

for (const id of Object.keys(ROOM_CONFIGS)) {
  rooms[id] = {
    ...ROOM_CONFIGS[id],
    bank: 0,
    players: [],
    timer: 30,
    maxTimer: 30,
    userBets: {},
    lastWinner: null
  };
}

(async () => {
  await loadBotConfigs();
  for (const id of Object.keys(rooms)) {
    await genBots(id);
  }
})();

// ========== ТАЙМЕР И РОЗЫГРЫШ ==========
setInterval(() => {
  for (const roomId in rooms) {
    const room = rooms[roomId];
    if (room.timer > 0) {
      room.timer--;
      if (room.timer <= 0) resolveRound(roomId);
    }
  }
}, 1000);

function resolveRound(roomId) {
  const room = rooms[roomId];
  const allPlayers = [...room.players];
  for (const [userId, bet] of Object.entries(room.userBets)) {
    allPlayers.push({
      userId,
      name: 'Player',
      color: '#b8a9ff',
      bet,
      tickets: bet * TICKETS_PER_COIN,
      isBot: false
    });
  }

  if (allPlayers.length === 0) {
    room.timer = room.maxTimer;
    genBots(roomId);
    return;
  }

  const totalBank = room.bank + Object.values(room.userBets).reduce((a,b)=>a+b,0);
  const totalTickets = allPlayers.reduce((s, p) => s + p.tickets, 0);
  const winningTicket = Math.floor(Math.random() * totalTickets);
  let cum = 0, winner = allPlayers[0];
  for (const p of allPlayers) {
    cum += p.tickets;
    if (winningTicket < cum) { winner = p; break; }
  }

  const fee = Math.floor(totalBank * HOUSE_FEE);
  const winAmount = totalBank - fee;

  room.lastWinner = {
    name: winner.name,
    color: winner.color,
    avatar: winner.avatar || null,
    amount: winAmount,
    userId: winner.userId || null,
    isBot: winner.isBot,
    ticket: winningTicket
  };

  if (!winner.isBot && winner.userId) {
    pool.query('UPDATE users SET balance = balance + $1 WHERE id = $2', [winAmount, winner.userId]).catch(()=>{});
    pool.query('INSERT INTO bets (user_id, room_id, amount, win, ticket) VALUES ($1,$2,$3,true,$4)',
      [winner.userId, roomId, room.userBets[winner.userId] || 0, winningTicket]).catch(()=>{});
  }

  for (const [userId, bet] of Object.entries(room.userBets)) {
    if (userId !== winner.userId) {
      pool.query('INSERT INTO bets (user_id, room_id, amount, win, ticket) VALUES ($1,$2,$3,false,$4)',
        [userId, roomId, bet, winningTicket]).catch(()=>{});
    }
  }

  room.bank = 0;
  room.userBets = {};
  room.players = room.players.filter(p => !p.isBot);
  room.timer = room.maxTimer;
  genBots(roomId);
}

// ========== API ==========

app.post('/api/init', async (req, res) => {
  try {
    const { userId, username } = req.body;
    if (!userId) return res.json({ error: 'No userId' });
    await pool.query(
      'INSERT INTO users (id, username, nick) VALUES ($1,$2,$2) ON CONFLICT (id) DO UPDATE SET username=$2',
      [userId, username || 'Player']
    );
    const { rows } = await pool.query('SELECT * FROM users WHERE id=$1', [userId]);
    const roomsState = {};
    for (const [id, room] of Object.entries(rooms)) {
      roomsState[id] = {
        bank: room.bank + Object.values(room.userBets).reduce((a,b)=>a+b,0),
        timer: room.timer,
        maxTimer: room.maxTimer,
        players: room.players,
        lastWinner: room.lastWinner
      };
    }
    res.json({ user: rows[0], rooms: roomsState });
  } catch(e) {
    res.json({ error: e.message });
  }
});

app.post('/api/bet', async (req, res) => {
  try {
    const { userId, roomId, amount } = req.body;
    const room = rooms[roomId];
    if (!room) return res.json({ error: 'Комната не найдена' });
    if (amount < room.min || amount > room.max) return res.json({ error: 'Недопустимая ставка' });
    if ((room.userBets[userId] || 0) + amount > room.max) return res.json({ error: 'Превышен лимит на раунд' });

    const { rows } = await pool.query('SELECT balance FROM users WHERE id=$1', [userId]);
    if (!rows[0] || rows[0].balance < amount) return res.json({ error: 'Недостаточно средств' });

    await pool.query(
      'UPDATE users SET balance = balance - $1, total_bets = total_bets + 1, total_wagered = total_wagered + $1 WHERE id=$2',
      [amount, userId]
    );

    room.userBets[userId] = (room.userBets[userId] || 0) + amount;
    res.json({ success: true });
  } catch(e) {
    res.json({ error: e.message });
  }
});

app.get('/api/rooms', (req, res) => {
  const state = {};
  for (const id in rooms) {
    const room = rooms[id];
    state[id] = {
      bank: room.bank + Object.values(room.userBets).reduce((a,b)=>a+b,0),
      timer: room.timer,
      maxTimer: room.maxTimer,
      players: room.players,
      lastWinner: room.lastWinner
    };
  }
  res.json(state);
});

app.post('/api/chat/send', async (req, res) => {
  const { userId, username, text, replyTo } = req.body;
  if (!userId || !text || text.length > 200) return res.json({ error: 'Неверные данные' });
  await pool.query(
    'INSERT INTO chat_messages (user_id, username, text, reply_to) VALUES ($1,$2,$3,$4)',
    [userId, username, text, replyTo || null]
  ).catch(()=>{});
  res.json({ success: true });
});

app.get('/api/chat/messages', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM chat_messages ORDER BY id DESC LIMIT 100').catch(()=>({rows:[]}));
  res.json(rows.reverse());
});

app.post('/api/promo', async (req, res) => {
  try {
    const { userId, code } = req.body;
    const { rows: promoRows } = await pool.query('SELECT * FROM promos WHERE code=$1', [code.toUpperCase()]);
    if (!promoRows[0]) return res.json({ error: 'Промокод не найден' });
    if (promoRows[0].used_count >= promoRows[0].max_uses) return res.json({ error: 'Промокод исчерпан' });

    const { rows: userRows } = await pool.query('SELECT data FROM users WHERE id=$1', [userId]);
    const userData = userRows[0]?.data || {};
    if (userData.usedPromos && userData.usedPromos.includes(code)) {
      return res.json({ error: 'Вы уже использовали этот промокод' });
    }

    const bonus = Math.floor(promoRows[0].multiplier * 10);
    await pool.query(
      'UPDATE users SET balance = balance + $1, data = jsonb_set(COALESCE(data,\'{}\'),\'{usedPromos}\',COALESCE(data->\'usedPromos\',\'[]\')::jsonb || $2) WHERE id=$3',
      [bonus, JSON.stringify([code]), userId]
    );
    await pool.query('UPDATE promos SET used_count = used_count + 1 WHERE code=$1', [code.toUpperCase()]);
    await pool.query(
      'INSERT INTO transactions (user_id, type, amount, status) VALUES ($1,$2,$3,$4)',
      [userId, 'Промокод', bonus, 'success']
    );

    res.json({ success: true, bonus });
  } catch(e) {
    res.json({ error: e.message });
  }
});

app.post('/api/deposit', async (req, res) => {
  const { userId, method, amount, wallet } = req.body;
  if (!userId || !method || !amount || amount <= 0) return res.json({ error: 'Неверные данные' });
  await pool.query(
    'INSERT INTO transactions (user_id, type, amount, method, wallet, status) VALUES ($1,$2,$3,$4,$5,$6)',
    [userId, 'Пополнение', amount, method, wallet, 'pending']
  ).catch(()=>{});
  res.json({ success: true });
});

app.post('/api/withdraw', async (req, res) => {
  const { userId, method, amount, wallet } = req.body;
  if (!userId || !method || !amount || amount < 1500) return res.json({ error: 'Минимум 1500' });

  const { rows } = await pool.query('SELECT balance FROM users WHERE id=$1', [userId]);
  if (!rows[0] || rows[0].balance < amount) return res.json({ error: 'Недостаточно средств' });

  let fee = 0;
  if (method === 'usdt') fee = Math.round(amount * 0.05 + 350);
  else if (method === 'ton') fee = 5;
  if (amount - fee <= 0) return res.json({ error: 'Сумма меньше комиссии' });

  await pool.query('UPDATE users SET balance = balance - $1 WHERE id=$2', [amount, userId]);
  await pool.query(
    'INSERT INTO transactions (user_id, type, amount, method, wallet, fee, status) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [userId, 'Вывод', amount, method, wallet, fee, 'processing']
  ).catch(()=>{});

  res.json({ success: true, fee, total: amount - fee });
});

app.get('/api/leaderboard', async (req, res) => {
  const { rows } = await pool.query('SELECT username, balance FROM users ORDER BY balance DESC LIMIT 10').catch(()=>({rows:[]}));
  res.json(rows);
});

app.get('/api/transactions/:userId', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM transactions WHERE user_id=$1 ORDER BY id DESC LIMIT 50',
    [req.params.userId]
  ).catch(()=>({rows:[]}));
  res.json(rows);
});

app.get('/api/bets/:userId', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM bets WHERE user_id=$1 ORDER BY id DESC LIMIT 50',
    [req.params.userId]
  ).catch(()=>({rows:[]}));
  res.json(rows);
});

// ========== АДМИНКА ==========
app.get('/api/admin/bots', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM bot_configs ORDER BY id').catch(()=>({rows:[]}));
  res.json(rows);
});

app.post('/api/admin/bots', async (req, res) => {
  const { name, color, avatar, min_bet, max_bet, chance, rooms } = req.body;
  await pool.query(
    'INSERT INTO bot_configs (name, color, avatar, min_bet, max_bet, chance, rooms) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [name, color, avatar, min_bet, max_bet, chance, rooms]
  ).catch(()=>{});
  await loadBotConfigs();
  res.json({ success: true });
});

app.put('/api/admin/bots/:id', async (req, res) => {
  const { name, color, avatar, min_bet, max_bet, chance, rooms } = req.body;
  await pool.query(
    'UPDATE bot_configs SET name=$1, color=$2, avatar=$3, min_bet=$4, max_bet=$5, chance=$6, rooms=$7 WHERE id=$8',
    [name, color, avatar, min_bet, max_bet, chance, rooms, req.params.id]
  ).catch(()=>{});
  await loadBotConfigs();
  res.json({ success: true });
});

app.delete('/api/admin/bots/:id', async (req, res) => {
  await pool.query('DELETE FROM bot_configs WHERE id=$1', [req.params.id]).catch(()=>{});
  await loadBotConfigs();
  res.json({ success: true });
});

app.get('/api/admin/transactions', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM transactions ORDER BY id DESC LIMIT 100').catch(()=>({rows:[]}));
  res.json(rows);
});

app.put('/api/admin/requests/:id', async (req, res) => {
  const { status } = req.body;
  const { rows } = await pool.query('SELECT * FROM transactions WHERE id=$1', [req.params.id]).catch(()=>({rows:[]}));
  if (!rows[0]) return res.json({ error: 'Транзакция не найдена' });

  await pool.query('UPDATE transactions SET status=$1 WHERE id=$2', [status, req.params.id]).catch(()=>{});

  if (status === 'success' && rows[0].type === 'Пополнение') {
    await pool.query('UPDATE users SET balance = balance + $1 WHERE id=$2', [rows[0].amount, rows[0].user_id]).catch(()=>{});
    await pool.query('UPDATE users SET total_deposit = total_deposit + $1 WHERE id=$2', [rows[0].amount, rows[0].user_id]).catch(()=>{});
  }

  res.json({ success: true });
});

// ========== ЗАПУСК ==========
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('SJ CASINO Server on port ' + PORT));
