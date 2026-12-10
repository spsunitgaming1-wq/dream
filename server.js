const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'change-this-secret-before-production';
const DEFAULT_ADMIN_USER = process.env.ADMIN_USER || 'admin';
const DEFAULT_ADMIN_PASS = process.env.ADMIN_PASS || 'DreamRise@2026';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// --- SQLite Database Setup ---
const db = new sqlite3.Database(path.join(__dirname, 'dreamrise.db'));

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

async function initDb() {
  await run(`
    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'staff',
      password_hash TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student TEXT NOT NULL,
      guardian TEXT DEFAULT '',
      phone TEXT NOT NULL,
      email TEXT DEFAULT '',
      grade TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'New',
      staff_notes TEXT DEFAULT '',
      updated_by TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const existingAdmin = await get('SELECT id FROM staff WHERE username = ?', [DEFAULT_ADMIN_USER]);
  if (!existingAdmin) {
    const hash = await bcrypt.hash(DEFAULT_ADMIN_PASS, 10);
    await run(
      'INSERT INTO staff (username, full_name, role, password_hash) VALUES (?, ?, ?, ?)',
      [DEFAULT_ADMIN_USER, 'Institute Administrator', 'admin', hash]
    );
    console.log(`Default admin created -> username: "${DEFAULT_ADMIN_USER}"`);
  }
}

// --- Signed Session Cookie Helpers ---
function signToken(payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.exp && Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  return header.split(';').reduce((acc, part) => {
    const idx = part.indexOf('=');
    if (idx > -1) {
      acc[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
    return acc;
  }, {});
}

function requireStaff(req, res, next) {
  const cookies = parseCookies(req);
  const session = verifyToken(cookies.dri_session);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized. Please log in.' });
  }
  req.staff = session;
  next();
}

function requireAdmin(req, res, next) {
  if (req.staff?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  next();
}

// --- Public Pages ---
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/staff', (req, res) => {
  res.sendFile(path.join(__dirname, 'staff.html'));
});

// --- Public Registration Endpoint ---
app.post('/api/registrations', async (req, res) => {
  try {
    const student = String(req.body.student || '').trim();
    const guardian = String(req.body.guardian || '').trim();
    const phone = String(req.body.phone || '').trim();
    const email = String(req.body.email || '').trim();
    const grade = String(req.body.grade || '').trim();
    const subject = String(req.body.subject || '').trim();
    const message = String(req.body.message || '').trim();

    if (!student || !phone || !grade || !subject) {
      return res.status(400).json({ error: 'Student name, phone, grade, and interested class are required.' });
    }
    if (phone.replace(/\D/g, '').length < 7) {
      return res.status(400).json({ error: 'Please enter a valid phone number.' });
    }

    const result = await run(
      `INSERT INTO registrations (student, guardian, phone, email, grade, subject, message)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [student, guardian, phone, email, grade, subject, message]
    );

    res.status(201).json({
      ok: true,
      id: result.lastID,
      message: 'Thank you! Your registration interest has been recorded. Our team will contact you shortly.'
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save registration. Please try again.' });
  }
});

// --- Staff Auth Endpoints ---
app.post('/api/staff/login', async (req, res) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    const user = await get('SELECT * FROM staff WHERE LOWER(username) = ?', [username]);
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const token = signToken({
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
      exp: Date.now() + 12 * 60 * 60 * 1000
    });

    res.setHeader(
      'Set-Cookie',
      `dri_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`
    );
    res.json({
      ok: true,
      user: { id: user.id, username: user.username, full_name: user.full_name, role: user.role }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed.' });
  }
});

app.post('/api/staff/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'dri_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/staff/me', requireStaff, (req, res) => {
  res.json({ user: req.staff });
});

// --- Protected Registration Management ---
const ALLOWED_STATUSES = ['New', 'Contacted', 'Admitted', 'Archived'];

app.get('/api/registrations', requireStaff, async (req, res) => {
  try {
    const { status, q } = req.query;
    const conditions = [];
    const params = [];

    if (status && status !== 'All' && ALLOWED_STATUSES.includes(status)) {
      conditions.push('status = ?');
      params.push(status);
    }
    if (q && String(q).trim()) {
      const term = `%${String(q).trim()}%`;
      conditions.push('(student LIKE ? OR guardian LIKE ? OR phone LIKE ? OR grade LIKE ? OR subject LIKE ?)');
      params.push(term, term, term, term, term);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await all(`SELECT * FROM registrations ${where} ORDER BY id DESC`, params);
    res.json({ registrations: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load registrations.' });
  }
});

app.patch('/api/registrations/:id', requireStaff, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = await get('SELECT * FROM registrations WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Registration not found.' });

    const nextStatus = req.body.status !== undefined ? String(req.body.status) : existing.status;
    if (!ALLOWED_STATUSES.includes(nextStatus)) {
      return res.status(400).json({ error: 'Invalid status value.' });
    }
    const nextNotes = req.body.staff_notes !== undefined ? String(req.body.staff_notes) : existing.staff_notes;

    await run(
      `UPDATE registrations
       SET status = ?, staff_notes = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [nextStatus, nextNotes, req.staff.full_name, id]
    );

    const updated = await get('SELECT * FROM registrations WHERE id = ?', [id]);
    res.json({ ok: true, registration: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update registration.' });
  }
});

app.delete('/api/registrations/:id', requireStaff, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    await run('DELETE FROM registrations WHERE id = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete registration.' });
  }
});

app.get('/api/registrations/export.csv', requireStaff, async (req, res) => {
  try {
    const rows = await all('SELECT * FROM registrations ORDER BY id DESC');
    const headers = ['ID', 'Student', 'Guardian', 'Phone', 'Email', 'Grade', 'Class', 'Message', 'Status', 'Staff Notes', 'Submitted At'];
    const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const lines = [
      headers.join(','),
      ...rows.map((r) =>
        [r.id, r.student, r.guardian, r.phone, r.email, r.grade, r.subject, r.message, r.status, r.staff_notes, r.created_at]
          .map(escapeCsv)
          .join(',')
      )
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="dream-rise-registrations.csv"');
    res.send(lines.join('\n'));
  } catch (err) {
    console.error(err);
    res.status(500).send('Failed to export CSV.');
  }
});

// --- Staff Account Management (Admin Only) ---
app.get('/api/staff/users', requireStaff, requireAdmin, async (req, res) => {
  const users = await all('SELECT id, username, full_name, role, created_at FROM staff ORDER BY id ASC');
  res.json({ users });
});

app.post('/api/staff/users', requireStaff, requireAdmin, async (req, res) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const full_name = String(req.body.full_name || '').trim();
    const role = req.body.role === 'admin' ? 'admin' : 'staff';
    const password = String(req.body.password || '');

    if (!username || !full_name || password.length < 6) {
      return res.status(400).json({ error: 'Username, full name, and password (min 6 chars) are required.' });
    }

    const hash = await bcrypt.hash(password, 10);
    await run(
      'INSERT INTO staff (username, full_name, role, password_hash) VALUES (?, ?, ?, ?)',
      [username, full_name, role, hash]
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'That username already exists.' });
    }
    res.status(500).json({ error: 'Could not create staff user.' });
  }
});

app.delete('/api/staff/users/:id', requireStaff, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.staff.id) {
    return res.status(400).json({ error: 'You cannot delete your own active account.' });
  }
  await run('DELETE FROM staff WHERE id = ?', [id]);
  res.json({ ok: true });
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Dream Rise Institute running at http://localhost:${PORT}`);
      console.log(`Staff Portal available at http://localhost:${PORT}/staff`);
    });
  })
  .catch((err) => {
    console.error('Database initialization failed:', err);
    process.exit(1);
  });
