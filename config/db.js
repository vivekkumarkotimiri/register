const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'register.db');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.transaction = function transaction(fn) {
  return function (...args) {
    db.exec('BEGIN');
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };
};

// Returns the next value in a global, strictly-increasing sequence shared by
// the entries and stock_adjustments tables. Used to determine the true
// chronological order of every stock-affecting event (issues, restocks,
// reductions) when recalculating a specification's stock chain — this is
// more reliable than comparing created_at timestamps, which only have
// second-level resolution and can tie when actions happen in quick succession.
db.nextSeq = function nextSeq() {
  db.prepare('UPDATE event_counter SET value = value + 1 WHERE id = 1').run();
  return db.prepare('SELECT value FROM event_counter WHERE id = 1').get().value;
};

db.exec(`
CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'full',
  created_at TEXT DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS specifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  current_stock INTEGER NOT NULL DEFAULT 0,
  initialized INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER DEFAULT 0,
  UNIQUE(material_id, name)
);

CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_of_issue TEXT NOT NULL,
  functional_head TEXT NOT NULL,
  officer_details TEXT NOT NULL,
  room_number TEXT,
  extension TEXT,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  specification_id INTEGER NOT NULL REFERENCES specifications(id),
  stock_added INTEGER NOT NULL DEFAULT 0,
  available_qty INTEGER NOT NULL,
  issued_qty INTEGER NOT NULL,
  balance INTEGER NOT NULL,
  remarks TEXT,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS stock_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  specification_id INTEGER NOT NULL REFERENCES specifications(id),
  quantity_added INTEGER NOT NULL,
  previous_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL,
  note TEXT,
  added_by TEXT,
  created_at TEXT DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS event_counter (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  value INTEGER NOT NULL DEFAULT 0
);
`);
db.exec('INSERT OR IGNORE INTO event_counter (id, value) VALUES (1, 0)');

// Migration: add a "device" column for entries created against RAM / Hard
// Disk materials (Laptop or PC). Safe to re-run — ignored if it already exists.
try { db.exec("ALTER TABLE entries ADD COLUMN device TEXT"); } catch (e) { /* column already exists */ }

// Migration: add a "seq" column to entries and stock_adjustments — a shared,
// strictly-increasing event sequence used to recalculate stock chains in
// true chronological order (see db.nextSeq above). Safe to re-run.
try { db.exec('ALTER TABLE entries ADD COLUMN seq INTEGER'); } catch (e) { /* column already exists */ }
try { db.exec('ALTER TABLE stock_adjustments ADD COLUMN seq INTEGER'); } catch (e) { /* column already exists */ }

// Backfill: assign seq values to any historical entries/stock_adjustments
// rows that predate the seq column, ordered by their original created_at
// timestamp (falling back to id for same-second ties). Only touches rows
// where seq is still NULL, so this is a no-op after the first run.
{
  const pending = db.prepare(`
    SELECT 'entry' AS kind, id, created_at FROM entries WHERE seq IS NULL
    UNION ALL
    SELECT 'adjustment' AS kind, id, created_at FROM stock_adjustments WHERE seq IS NULL
    ORDER BY created_at ASC, kind ASC, id ASC
  `).all();
  if (pending.length > 0) {
    let counter = db.prepare('SELECT value FROM event_counter WHERE id = 1').get().value;
    const updEntry = db.prepare('UPDATE entries SET seq = ? WHERE id = ?');
    const updAdj = db.prepare('UPDATE stock_adjustments SET seq = ? WHERE id = ?');
    const tx = db.transaction(() => {
      pending.forEach(row => {
        counter += 1;
        if (row.kind === 'entry') updEntry.run(counter, row.id);
        else updAdj.run(counter, row.id);
      });
      db.prepare('UPDATE event_counter SET value = ? WHERE id = 1').run(counter);
    });
    tx();
    console.log(`>> Backfilled sequence numbers for ${pending.length} historical stock event(s).`);
  }
}

// Migration: add a "role" column for admin_users ('full' = entries + restock
// via Reports; 'entry' = entries only, no restock). Safe to re-run.
try { db.exec("ALTER TABLE admin_users ADD COLUMN role TEXT NOT NULL DEFAULT 'full'"); } catch (e) { /* column already exists */ }

// Migration: rename the old default "admin2" account to "User" (one-time —
// only runs if "admin2" still exists and "User" doesn't already exist).
{
  const oldAdmin2 = db.prepare('SELECT id FROM admin_users WHERE username = ?').get('admin2');
  const userTaken = db.prepare('SELECT id FROM admin_users WHERE username = ?').get('user');
  if (oldAdmin2 && !userTaken) {
    db.prepare('UPDATE admin_users SET username = ? WHERE id = ?').run('user', oldAdmin2.id);
    console.log('>> Renamed existing "admin2" account to "user" (password and role unchanged).');
  }
}
// Migration: rename "Hard Disk" material to "Internal Hard Disk", and drop
// the Internal/External Hard Disk Type distinction entirely — specs go from
// "Device - Internal Hard Disk - StorageType - Capacity" to just
// "Device - StorageType - Capacity". Any spec still in use (has entries or
// nonzero stock) is preserved rather than risking data loss, even if it's
// an old "External Hard Disk" one that no longer fits the new scheme;
// unused placeholders are cleaned up outright. Safe to re-run — a no-op
// once everything has already been simplified.
{
  const oldMaterial = db.prepare("SELECT id FROM materials WHERE name = 'Hard Disk'").get();
  const internalExists = db.prepare("SELECT id FROM materials WHERE name = 'Internal Hard Disk'").get();
  let hdMaterialId = null;

  if (oldMaterial && !internalExists) {
    db.prepare("UPDATE materials SET name = 'Internal Hard Disk' WHERE id = ?").run(oldMaterial.id);
    hdMaterialId = oldMaterial.id;
    console.log('>> Renamed material "Hard Disk" to "Internal Hard Disk".');
  } else if (internalExists) {
    hdMaterialId = internalExists.id;
  }

  if (hdMaterialId) {
    const specs = db.prepare('SELECT * FROM specifications WHERE material_id = ?').all(hdMaterialId);
    const getEntryCount = db.prepare('SELECT COUNT(*) AS c FROM entries WHERE specification_id = ?');
    const findSpecByName = db.prepare('SELECT * FROM specifications WHERE material_id = ? AND name = ?');
    const renameSpec = db.prepare('UPDATE specifications SET name = ? WHERE id = ?');
    const deleteAdjustments = db.prepare('DELETE FROM stock_adjustments WHERE specification_id = ?');
    const deleteSpec = db.prepare('DELETE FROM specifications WHERE id = ?');
    const reassignEntries = db.prepare('UPDATE entries SET specification_id = ? WHERE specification_id = ?');
    const bumpStock = db.prepare('UPDATE specifications SET current_stock = current_stock + ?, initialized = 1 WHERE id = ?');
    let changed = 0;

    specs.forEach(spec => {
      const parts = spec.name.split(' - ');
      if (parts.length !== 4) return; // already simplified (3-part), or some other shape — leave alone
      const [device, hddType, storageType, capacity] = parts;
      const entryCount = getEntryCount.get(spec.id).c;
      const inUse = entryCount > 0 || spec.current_stock > 0;

      if (hddType === 'External Hard Disk') {
        if (!inUse) { deleteAdjustments.run(spec.id); deleteSpec.run(spec.id); changed++; }
        return; // in-use External specs are left untouched to preserve history
      }

      // hddType === 'Internal Hard Disk' -> simplify the name.
      const newName = `${device} - ${storageType} - ${capacity}`;
      const existingTarget = findSpecByName.get(hdMaterialId, newName);

      if (!existingTarget) {
        renameSpec.run(newName, spec.id);
      } else if (existingTarget.id !== spec.id) {
        // A spec with the simplified name already exists — merge into it.
        reassignEntries.run(existingTarget.id, spec.id);
        if (spec.current_stock > 0) bumpStock.run(spec.current_stock, existingTarget.id);
        deleteAdjustments.run(spec.id);
        deleteSpec.run(spec.id);
      }
      changed++;
    });
    if (changed > 0) console.log(`>> Simplified ${changed} Internal Hard Disk specification(s) (dropped Hard Disk Type distinction).`);
  }
}
// ---------- Device-aware specification generation ----------
// ---------- Device-aware specification generation ----------
// RAM and Hard Disk specifications are generated per Device (Laptop / PC) so
// that each Device + Type combination tracks its own independent stock.
const DEVICES = ['Laptop', 'PC'];
const RAM_TYPES = ['4GB DDR3', '8GB DDR3', '4GB DDR4', '8GB DDR4'];
const HARD_DISK_CAPACITIES = { HDD: ['500 GB', '1 TB', '2 TB'], SSD: ['250 GB', '500 GB', '1 TB', '2 TB'] };

function buildRamSpecs() {
  const list = [];
  DEVICES.forEach(device => RAM_TYPES.forEach(type => list.push(`${device} - ${type}`)));
  return list;
}

function buildHardDiskSpecs() {
  const list = [];
  DEVICES.forEach(device => {
    Object.entries(HARD_DISK_CAPACITIES).forEach(([storageType, capacities]) => {
      capacities.forEach(capacity => list.push(`${device} - ${storageType} - ${capacity}`));
    });
  });
  return list;
}

// ---------- Seed default materials / specifications ----------
const DEFAULT_MATERIALS = {
  'RAM': buildRamSpecs(),
  'Internal Hard Disk': buildHardDiskSpecs(),
  'Pendrive': ['4GB', '8GB', '16GB', '32GB', '64GB', '128GB'],
  'Toner Cartridge': ['88A', '12A', '78A', '110A', '166A', '77A', '152A', 'Brother TN-B021'],
  'HP Colour Toner Cartridge': ['416A', '054H', '201A', '130A', '507A', '202A']
};

const insertMaterial = db.prepare('INSERT OR IGNORE INTO materials (name, sort_order) VALUES (?, ?)');
const getMaterial = db.prepare('SELECT id FROM materials WHERE name = ?');
const insertSpec = db.prepare('INSERT OR IGNORE INTO specifications (material_id, name, sort_order) VALUES (?, ?, ?)');

let mOrder = 0;
for (const [materialName, specs] of Object.entries(DEFAULT_MATERIALS)) {
  insertMaterial.run(materialName, mOrder++);
  const material = getMaterial.get(materialName);
  let sOrder = 0;
  for (const specName of specs) {
    insertSpec.run(material.id, specName, sOrder++);
  }
}

// ---------- Seed default admin user (username: admin / password: admin123) ----------
// ---------- Seed default admin accounts ----------
const adminCount = db.prepare('SELECT COUNT(*) AS c FROM admin_users').get().c;
if (adminCount === 0) {
  const hash1 = bcrypt.hashSync('admin123', 10);
  db.prepare('INSERT INTO admin_users (username, password_hash, role) VALUES (?, ?, ?)').run('admin', hash1, 'full');
  console.log('>> Default admin account created: username="admin" password="admin123" (role: full)');
}
const admin2Exists = db.prepare('SELECT id FROM admin_users WHERE username = ?').get('admin2');
if (!admin2Exists) {
  const hash2 = bcrypt.hashSync('admin2123', 10);
  db.prepare('INSERT INTO admin_users (username, password_hash, role) VALUES (?, ?, ?)').run('admin2', hash2, 'entry');
 
}

module.exports = db;