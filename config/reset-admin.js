/**
 * Create or update an admin account directly against the database.
 * Useful for first-time setup, forgotten passwords, changing a username,
 * or creating additional admin accounts with a specific access level.
 *
 * Usage (run from the project folder):
 *
 *   node config/reset-admin.js <username> <password> [role]
 *
 * role is optional:
 *   full   - can add/edit/delete entries AND add stock via the Reports tab (default)
 *   entry  - can add/edit/delete entries only, cannot add stock via Reports
 *
 * Examples:
 *   node config/reset-admin.js admin MyNewSecret123
 *   node config/reset-admin.js admin2 MySecret456 entry
 *   node config/reset-admin.js itdesk TGTransco@2026 full
 *
 * If the username already exists, its password (and role, if given) are
 * updated. If it doesn't exist, a new account is created.
 */

const bcrypt = require('bcryptjs');
const db = require('./db'); // reuses the same connection as the server — runs migrations automatically

const [, , username, password, roleArg] = process.argv;

if (!username || !password) {
  console.log('Usage: node config/reset-admin.js <username> <password> [full|entry]');
  process.exit(1);
}

if (password.length < 6) {
  console.log('Password must be at least 6 characters.');
  process.exit(1);
}

const role = (roleArg || 'full').trim().toLowerCase();
if (!['full', 'entry'].includes(role)) {
  console.log('Role must be either "full" or "entry".');
  process.exit(1);
}

const existing = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username);
const passwordHash = bcrypt.hashSync(password, 10);

if (!existing) {
  db.prepare('INSERT INTO admin_users (username, password_hash, role) VALUES (?, ?, ?)').run(username, passwordHash, role);
  console.log(`Created new admin account: username="${username}" role="${role}"`);
} else {
  db.prepare('UPDATE admin_users SET password_hash = ?, role = ? WHERE id = ?')
    .run(passwordHash, role, existing.id);
  console.log(`Updated admin account: username="${username}" role="${role}"`);
}

console.log('Done — sign in with these credentials right away. Anyone currently signed in as this user will need to sign in again.');
