const path = require('path');
const os = require('os');
const express = require('express');
const session = require('express-session');

require('./config/db'); // initializes DB + seed data on first run
const { startDailyBackupScheduler } = require('./config/backup');

const authRoutes = require('./routes/auth');
const materialsRoutes = require('./routes/materials');
const entriesRoutes = require('./routes/entries');
const exportRoutes = require('./routes/export');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
  secret: process.env.SESSION_SECRET || 'tgtransco-it-asset-register-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 8 * 60 * 60 * 1000, // 8 hours
    httpOnly: true,
    sameSite: 'lax'
  }
}));

app.use('/api/auth', authRoutes);
app.use('/api/materials', materialsRoutes);
app.use('/api/entries', entriesRoutes);
app.use('/api/export', exportRoutes);

app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

function getLanIp() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return '127.0.0.1';
}

app.listen(PORT, HOST, () => {
  const ip = getLanIp();
  console.log('========================================================');
  console.log('IT Asset Maintenance Register');
  console.log('========================================================');
  console.log(` Local:   http://localhost:${PORT}`);
  console.log(` Network: http://<Your Computer IP Address>:${PORT}   (share this with LAN users)`);
  console.log('========================================================');
  startDailyBackupScheduler();
});
