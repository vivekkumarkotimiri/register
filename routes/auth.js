const express = require('express');
const bcrypt = require('bcryptjs');
const svgCaptcha = require('svg-captcha');
const db = require('../config/db');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/auth/captcha - generates a captcha image, stores the text in session
router.get('/captcha', (req, res) => {
  const captcha = svgCaptcha.create({
    size: 5,
    noise: 0,
    color: true,
    background: '#5b7745',
    ignoreChars: '0oO1ilI'
  });
  req.session.captchaText = captcha.text.toLowerCase();
  res.type('svg');
  res.status(200).send(captcha.data);
});

// POST /api/auth/login
router.post('/login', (req, res) => {
  const { username, password, captcha } = req.body || {};

  if (!username || !password || !captcha) {
    return res.status(400).json({ error: 'Username, password and CAPTCHA are all required.' });
  }

  const expected = req.session.captchaText;
  req.session.captchaText = null; // one-time use

  if (!expected || String(captcha).toLowerCase() !== expected) {
    return res.status(400).json({ error: 'Incorrect CAPTCHA. Please try again.' });
  }

  const user = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username.trim());
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  req.session.isAdmin = true;
  req.session.username = user.username;
  req.session.role = user.role || 'full';
  res.json({ success: true, username: user.username, role: req.session.role });
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ success: true });
  });
});

// GET /api/auth/session - check current session state
router.get('/session', (req, res) => {
  res.json({
    isAdmin: !!(req.session && req.session.isAdmin),
    username: (req.session && req.session.username) || null,
    role: (req.session && req.session.role) || null
  });
});

// POST /api/auth/change-password (admin only)
router.post('/change-password', requireAdmin, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: 'Current password and a new password (min 6 chars) are required.' });
  }
  const user = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(req.session.username);
  if (!user || !bcrypt.compareSync(currentPassword, user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }
  const newHash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE admin_users SET password_hash = ? WHERE id = ?').run(newHash, user.id);
  res.json({ success: true });
});

module.exports = router;
