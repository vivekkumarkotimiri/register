const path = require('path');
const fs = require('fs');
const db = require('./db');

const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

function todayStamp() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Creates one backup per calendar day. If a backup for today already exists
// (e.g. the server was restarted), it's skipped — this is a daily backup,
// not a per-restart one.
//
// Uses SQLite's "VACUUM INTO" to write a single, fully self-contained,
// consistent snapshot file. This is safer than copying register.db directly,
// because the live database runs in WAL mode — a plain file copy could catch
// it mid-write or miss data still sitting in the -wal file. VACUUM INTO
// always produces a clean, complete copy regardless of WAL state.
function runBackup() {
  const stamp = todayStamp();
  const filename = `register-backup-${stamp}.db`;
  const backupPath = path.join(BACKUP_DIR, filename);

  if (fs.existsSync(backupPath)) return; // already backed up today

  try {
    db.prepare('VACUUM INTO ?').run(backupPath);
    console.log(`>> Daily backup created: data/backups/${filename}`);
  } catch (err) {
    console.error('>> Backup failed:', err.message);
  }
}

// Runs a backup immediately on startup (covers days the server wasn't
// running at any particular scheduled time), then again every 24 hours for
// as long as the process keeps running. Backups are kept forever — nothing
// is ever automatically deleted.
function startDailyBackupScheduler() {
  runBackup();
  setInterval(runBackup, 24 * 60 * 60 * 1000);
}

module.exports = { runBackup, startDailyBackupScheduler, BACKUP_DIR };
