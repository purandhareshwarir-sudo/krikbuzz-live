
const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');

const app = express();
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

let mCache = null;
let mTime = 0;

let users = [];
let tokens = {};
let balls = [];
let seq = 0;
let score = 0;
let wickets = 0;
let legal = 0;
let preds = [];
let chats = [];

const batters = ['Rohit', 'Virat', 'Gill', 'Hardik', 'Rahul'];

function demoMatches() {
  return {
    status: 'success',
    data: [
      {
        id: 'demo1',
        name: 'IND vs AUS',
        status: 'Live - Demo Match',
        teams: ['IND', 'AUS'],
        score: []
      },
      {
        id: 'demo2',
        name: 'CSK vs MI',
        status: 'Upcoming - Demo Match',
        teams: ['CSK', 'MI'],
        score: []
      }
    ]
  };
}

// Real matches with demo fallback
app.get('/api/matches', async (req, res) => {
  if (mCache && Date.now() - mTime < 300000) {
    return res.json(mCache);
  }

  try {
    const apiKey = process.env.CRICKET_API_KEY;

    if (!apiKey) {
      return res.json(demoMatches());
    }

    const response = await fetch(
      `https://api.cricapi.com/v1/currentMatches?apikey=${apiKey}&offset=0`
    );

    const data = await response.json();

    if (data.status !== 'success' || !data.data?.length) {
      return res.json(demoMatches());
    }

    delete data.apikey;

    mCache = data;
    mTime = Date.now();

    return res.json(data);

  } catch (error) {
    console.error('Cricket API error:', error.message);
    return res.json(demoMatches());
  }
});

// Generate demo ball
function makeBall() {
  seq++;

  const r = [0, 1, 1, 2, 4, 6, 0, 1][
    Math.floor(Math.random() * 8)
  ];

  const w = Math.random() < 0.05;

  legal++;

  if (w) {
    wickets++;
  } else {
    score += r;
  }

  const over = Math.floor((legal - 1) / 6);
  const ball = (legal - 1) % 6 + 1;

  const b = {
    type: 'ball',
    seq,
    innings: 1,
    over,
    ball,
    runs: w ? 0 : r,
    wicket: w,
    batter: batters[Math.floor(Math.random() * batters.length)],
    score,
    wickets,
    overs: over + '.' + ball,
    commentary: w
      ? 'Wicket! Big moment!'
      : r === 4
      ? 'Four! Beautiful shot!'
      : r === 6
      ? 'Six! Huge hit!'
      : r + ' run(s) taken.'
  };

  balls.push(b);

  if (balls.length > 500) {
    balls.shift();
  }

  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.send(JSON.stringify(b));
    }
  });

  if (ball === 6) {
    const total = balls
      .filter(x => x.over === over)
      .reduce((sum, x) => sum + x.runs, 0);

    preds
      .filter(p => p.over === over && !p.done)
      .forEach(p => {
        const bucket =
          total <= 5 ? '0-5' :
          total <= 10 ? '6-10' : '11+';

        p.done = 1;
        p.points = p.bucket === bucket ? 10 : 3;
      });
  }

  if (wickets >= 10 || legal >= 120) {
    score = 0;
    wickets = 0;
    legal = 0;
  }

  return b;
}

setInterval(makeBall, 3000);

// Authentication middleware
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  const user = tokens[token];

  if (!user) {
    return res.status(401).json({ error: 'login needed' });
  }

  req.user = user;
  next();
}

// Health
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Signup
app.post('/api/auth/signup', (req, res) => {
  const { email, password, name } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'email and password required' });
  }

  if (users.find(u => u.email === email)) {
    return res.status(400).json({ error: 'exists' });
  }

  const user = {
    id: Date.now(),
    email,
    name: name || 'Fan',
    role: email.startsWith('admin') ? 'admin' : 'fan'
  };

  users.push({ ...user, password });

  const token = Math.random().toString(36).slice(2);
  tokens[token] = user;

  res.json({ token, user });
});

// Login
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;

  const found = users.find(
    u => u.email === email && u.password === password
  );

  if (!found) {
    return res.status(401).json({ error: 'wrong login' });
  }

  const user = {
    id: found.id,
    email: found.email,
    name: found.name,
    role: found.role
  };

  const token = Math.random().toString(36).slice(2);
  tokens[token] = user;

  res.json({ token, user });
});

// Demo balls
app.get('/api/matches/:id/balls', (req, res) => {
  res.json({
    balls: balls.filter(
      b => b.seq > (+req.query.since || 0)
    )
  });
});

// Predictions
app.post('/api/matches/:id/predictions', auth, (req, res) => {
  const { innings, over, bucket } = req.body;

  if (!['0-5', '6-10', '11+'].includes(bucket)) {
    return res.status(400).json({ error: 'invalid prediction' });
  }

  if (preds.find(
    p => p.userId === req.user.id && p.over === over
  )) {
    return res.status(400).json({ error: 'already predicted' });
  }

  const prediction = {
    userId: req.user.id,
    name: req.user.name,
    innings,
    over,
    bucket,
    points: 0
  };

  preds.push(prediction);
  res.json(prediction);
});

// Leaderboard
app.get('/api/matches/:id/leaderboard', (req, res) => {
  const totals = {};

  preds.forEach(p => {
    totals[p.name] = (totals[p.name] || 0) + p.points;
  });

  res.json(
    Object.entries(totals)
      .map(([name, points]) => ({ name, points }))
      .sort((a, b) => b.points - a.points)
  );
});

// Fan chat
app.post('/api/matches/:id/chat', auth, (req, res) => {
  const text = req.body.text || '';

  if (/abuse|stupid|hate/i.test(text)) {
    return res.status(422).json({
      error: 'blocked by moderation'
    });
  }

  const now = Date.now();
  chats = chats.filter(c => now - c.time < 10000);

  if (chats.filter(c => c.userId === req.user.id).length >= 5) {
    return res.status(429).json({ error: 'slow down' });
  }

  const chat = {
    userId: req.user.id,
    name: req.user.name,
    text,
    time: now
  };

  chats.push(chat);

  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.send(JSON.stringify({
        type: 'chat',
        ...chat
      }));
    }
  });

  res.json(chat);
});

// Scorecard
app.get('/api/matches/:id/scorecard', (req, res) => {
  const totals = {};

  balls.forEach(b => {
    totals[b.batter] = totals[b.batter] || {
      name: b.batter,
      runs: 0,
      balls: 0
    };

    totals[b.batter].runs += b.runs;
    totals[b.batter].balls++;
  });

  res.json(
    Object.values(totals).sort((a, b) => b.runs - a.runs)
  );
});

// Ask the match
app.post('/api/matches/:id/ask', (req, res) => {
  const q = (req.body.question || '').toLowerCase();

  if (
    q.includes('top') ||
    q.includes('highest') ||
    q.includes('most runs')
  ) {
    const totals = {};

    balls.forEach(b => {
      totals[b.batter] = (totals[b.batter] || 0) + b.runs;
    });

    const top = Object.entries(totals)
      .sort((a, b) => b[1] - a[1])[0];

    return res.json({
      answer: top
        ? top[0] + ' is top scorer with ' + top[1] + ' runs.'
        : 'No data yet.'
    });
  }

  if (q.includes('score')) {
    return res.json({
      answer: 'Score is ' + score + '/' + wickets
    });
  }

  res.json({
    answer: 'I cannot answer that from match data.'
  });
});

// Admin simulation
app.post('/api/matches/:id/simulate', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'admin only' });
  }

  res.json(makeBall());
});

// WebSocket connection
wss.on('connection', (ws, req) => {
  const since =
    +new URL(req.url, 'http://localhost').searchParams.get('since') || 0;

  balls
    .filter(b => b.seq > since)
    .forEach(b => ws.send(JSON.stringify(b)));
});

// Home page
app.get('/', (req, res) => {
  res.sendFile(__dirname + '/index.html');
});

// Start server
server.listen(process.env.PORT || 3000, () => {
  console.log('Krikbuzz running on port ' + (process.env.PORT || 3000));
});
