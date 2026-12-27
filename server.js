const db = require("./db");
const bcrypt = require('bcryptjs');
require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY
});
const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');

const app = express();
app.use(express.json());
app.use(express.static(__dirname));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

let mCache = null;
let mTime = 0;

let users = [];
let tokens = {};
let balls = [];
let seq = db.prepare(
  "SELECT COALESCE(MAX(ball_number), 0) AS lastSeq FROM balls WHERE match_id = ?"
).get('demo').lastSeq;
let score = 0;
let wickets = 0;
let legal = 0;

// Restore score after server restart
const lastBallRow = db.prepare(`
  SELECT data
  FROM balls
  WHERE match_id = ?
  ORDER BY id DESC
  LIMIT 1
`).get('demo');

if (lastBallRow) {
  const lastBall = JSON.parse(lastBallRow.data);
  const lastLegal = (lastBall.over * 6) + lastBall.ball;

  if (lastBall.wickets >= 10 || lastLegal >= 120) {
    score = 0;
    wickets = 0;
    legal = 0;
  } else {
    score = lastBall.score;
    wickets = lastBall.wickets;
    legal = lastLegal;
  }
}

function demoMatches() {
  return {
    status: 'success',
    data: [
      {
        id: 'demo',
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
let preds = [];
let chats = [];
const batters = ['Rohit', 'Virat', 'Gill', 'Hardik', 'Rahul'];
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
  db.prepare(`
    INSERT INTO balls (match_id, ball_number, data)
    VALUES (?, ?, ?)
  `).run('demo', seq, JSON.stringify(b));
  balls.push(b);

  if (balls.length > 500) {
    balls.shift();
  }

  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.send(JSON.stringify(b));
    }
  });

  // Calculate prediction points at the end of each over
  if (ball === 6) {
    const total = balls
      .filter(x => x.over === over)
      .reduce((sum, x) => sum + x.runs, 0);

    const actualBucket =
      total <= 5 ? '0-5' :
      total <= 10 ? '6-10' : '11+';

    const pending = db.prepare(`
      SELECT id, prediction
      FROM predictions
      WHERE match_id = ? AND over_number = ? AND points = 0
    `).all('demo', over);

    const update = db.prepare(
      'UPDATE predictions SET points = ? WHERE id = ?'
    );

    pending.forEach(p => {
      update.run(
        p.prediction === actualBucket ? 10 : 3,
        p.id
      );
    });
  }

  // End of innings reset
  if (wickets >= 10 || legal >= 120) {
    score = 0;
    wickets = 0;
    legal = 0;
  }

  return b;
}

// Generate one ball every 3 seconds
// setInterval(makeBall, 3000);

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

  try {
    const existing = db.prepare(
      'SELECT id FROM users WHERE username = ?'
    ).get(email);

    if (existing) {
      return res.status(400).json({ error: 'exists' });
    }

    const hashedPassword = bcrypt.hashSync(password, 10);
    const role = email.startsWith('admin') ? 'admin' : 'fan';

    const result = db.prepare(`
      INSERT INTO users (username, password, name, role)
      VALUES (?, ?, ?, ?)
    `).run(email, hashedPassword, name || 'Fan', role);

    const user = {
      id: result.lastInsertRowid,
      email,
      name: name || 'Fan',
      role
    };

    const token = Math.random().toString(36).slice(2);
    tokens[token] = user;
    res.json({ token, user });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'signup failed' });
  }
});

// Login
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;

  const found = db.prepare(
    'SELECT * FROM users WHERE username = ?'
  ).get(email);

  if (!found || !bcrypt.compareSync(password, found.password)) {
    return res.status(401).json({ error: 'wrong login' });
  }

  const user = {
    id: found.id,
    email: found.username,
    name: found.name,
    role: found.role
  };

  const token = Math.random().toString(36).slice(2);
  tokens[token] = user;
  res.json({ token, user });
});

// Ball updates
app.get('/api/matches/:id/balls', (req, res) => {
  try {
    const since = Number(req.query.since || 0);

    const rows = db.prepare(`
      SELECT data
      FROM balls
      WHERE match_id = ? AND ball_number > ?
      ORDER BY ball_number ASC
    `).all(req.params.id, since);

    const savedBalls = rows.map(row => JSON.parse(row.data));

    res.json({ balls: savedBalls });

  } catch (error) {
    console.error('Ball history error:', error);
    res.status(500).json({ error: 'Could not load balls' });
  }
});
// Manual Ball Scoring
app.post('/api/matches/:id/balls', auth, (req, res) => {
  const runs = Number(req.body.runs);
  const wicket = req.body.wicket === true;

  if (!Number.isInteger(runs) || runs < 0 || runs > 6) {
    return res.status(400).json({ error: 'Invalid runs' });
  }

  seq++;
  legal++;

  if (wicket) {
    wickets++;
  } else {
    score += runs;
  }

  const over = Math.floor((legal - 1) / 6);
  const ball = (legal - 1) % 6 + 1;

  const b = {
    type: 'ball',
    seq,
    innings: 1,
    over,
    ball,
    runs: wicket ? 0 : runs,
    wicket,
    batter: batters[0],
    score,
    wickets,
    overs: over + '.' + ball,
    commentary: wicket ? 'Wicket!' : runs + ' run(s) taken.'
  };

  db.prepare(`
    INSERT INTO balls (match_id, ball_number, data)
    VALUES (?, ?, ?)
  `).run(req.params.id, seq, JSON.stringify(b));

  balls.push(b);

  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.send(JSON.stringify(b));
    }
  });

  res.json({ success: true, ball: b });
});
// Scorecard
app.get('/api/matches/:id/scorecard', (req, res) => {
  try {
    const card = {};

    balls.forEach(b => {
      if (!card[b.batter]) {
        card[b.batter] = {
          name: b.batter,
          runs: 0,
          balls: 0
        };
      }

      card[b.batter].runs += b.runs;
      card[b.batter].balls++;
    });

    res.json(Object.values(card));
  } catch (error) {
    console.error('Scorecard error:', error);
    res.status(500).json({ error: 'Could not load scorecard' });
  }
});
app.get('/api/matches/:id/leaderboard', (req, res) => {
  try {
    const board = db.prepare(`
      SELECT username AS name, SUM(points) AS points
      FROM predictions
      WHERE match_id = ?
      GROUP BY username
      ORDER BY points DESC
    `).all(req.params.id);

    res.json(board);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Leaderboard failed' });
  }
});

// Save prediction
app.post('/api/matches/:id/predictions', auth, (req, res) => {
  const { over, bucket } = req.body;

  if (!Number.isInteger(Number(over)) ||
      !['0-5', '6-10', '11+'].includes(bucket)) {
    return res.status(400).json({ error: 'Invalid prediction' });
  }

  try {
    const existing = db.prepare(`
      SELECT id FROM predictions
      WHERE username = ? AND match_id = ? AND over_number = ?
    `).get(req.user.name, req.params.id, Number(over));

    if (existing) {
      return res.status(400).json({ error: 'Already predicted for this over' });
    }

    db.prepare(`
      INSERT INTO predictions
      (username, match_id, over_number, prediction, points)
      VALUES (?, ?, ?, ?, 0)
    `).run(req.user.name, req.params.id, Number(over), bucket);

    res.json({ status: 'success', message: 'Prediction saved' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Prediction failed' });
  }
});

// Fan Chat
app.get('/api/matches/:id/chat', (req, res) => {
  const messages = db.prepare(`
    SELECT username AS name, message AS text
    FROM chat
    WHERE match_id = ?
    ORDER BY id DESC
    LIMIT 50
  `).all(req.params.id).reverse();

  res.json(messages);
});

// Basic Chat Moderation
function moderateMessage(message) {
  const blockedWords = ['idiot', 'stupid', 'moron'];
  const text = message.toLowerCase();

  const hasBadWord = blockedWords.some(word =>
    new RegExp(`\\b${word}\\b`, 'i').test(text)
  );

  if (hasBadWord) {
    return { allowed: false, reason: 'Inappropriate language detected' };
  }

  if (/(.)\1{9,}/i.test(text)) {
    return { allowed: false, reason: 'Spam message detected' };
  }

  return { allowed: true };
}

// Save Fan Chat
app.post('/api/matches/:id/chat', auth, (req, res) => {
  const message = String(req.body.text || '').trim();

  if (!message || message.length > 300) {
    return res.status(400).json({ error: 'Invalid message' });
  }

  const moderation = moderateMessage(message);

  if (!moderation.allowed) {
    return res.status(400).json({ error: moderation.reason });
  }

  try {
    db.prepare(`
      INSERT INTO chat (username, match_id, message)
      VALUES (?, ?, ?)
    `).run(req.user.name, req.params.id, message);

    res.json({ name: req.user.name, text: message });
  } catch (error) {
    console.error('Chat error:', error);
    res.status(500).json({ error: 'Chat failed' });
  }
});

// Ask the Match - Gemini AI
app.post('/api/matches/:id/ask', async (req, res) => {
  const question = String(req.body.question || '').trim();

  if (!question || question.length > 500) {
    return res.status(400).json({ error: 'Enter a valid question' });
  }

  const last = balls[balls.length - 1];

  const matchContext = last
    ? `Latest score: ${last.score}/${last.wickets}, Overs: ${last.overs}`
    : 'No match data available.';

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: `You are Krikbuzz AI, a cricket assistant.

${matchContext}

User question: ${question}

Answer briefly. Never invent live match statistics.`
    });

    res.json({
      answer: response.text || 'No response received.',
      latest: last || null
    });
  } catch (error) {
    console.error('Gemini API error:', error);
    res.status(502).json({
      error: 'AI service unavailable. Please try again.'
    });
  }
});

// Start server
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('Krikbuzz running on port ' + PORT);
});