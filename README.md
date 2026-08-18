# TGTRANSCO — IT Asset Maintenance Register

A LAN-accessible web application for logging IT material issues (RAM, hard
disks, pendrives, toner cartridges, etc.), with automatic running-stock
calculations, PDF/Excel export, and role-based access (Public / Entry Admin /
Full Admin).

Built with **Node.js + Express** and **SQLite** (permanent file-based storage
via Node's built-in `node:sqlite` — no native build tools or separate
database server needed).

---

## 1. Requirements

- Node.js **v24.18.0** or later
- npm **v11.16.0** or later

```bash
node -v
npm -v
```

## 2. Install

```bash
npm install
```

## 3. Run

```bash
npm start
```

You'll see:
```
 Local:   http://localhost:3000
 Network: http://192.168.x.x:3000   (share this with LAN users)
```

- Open the **Local** link on the same machine.
- Anyone on the same office network can open the **Network** link from their
  own browser (phone, laptop, another PC) — no install needed on their end.
- To change the port: `PORT=8080 npm start`.

## 4. Accounts & Roles

Two accounts are created automatically on first run:

| Username | Password | Role | Can do |
|---|---|---|---|
| `admin` | `admin123` | **Full** | Add/edit/delete entries, add stock via Reports tab, export everything |
| `User` | `user123` | **Entry** | Add/edit/delete entries only — cannot add stock via Reports |

**Public (not signed in):** view, search, filter, and export the register
only. No add/edit/delete access, no stock exports.

**Change both passwords immediately** after first login (sidebar → "Change
Password" while signed in), or use the command-line tool below.

### Managing accounts from the command line

```bash
# Change a password or role for an existing username, or create a new one
node config/reset-admin.js <username> <password> [full|entry]

# Examples
node config/reset-admin.js admin NewSecurePass123 full
node config/reset-admin.js User NewSecurePass456 entry
node config/reset-admin.js itdesk TGTransco@2026 full   # creates a 3rd account
```

Sign-in requires username + password + a CAPTCHA image, refreshed on every
attempt.

## 5. How stock tracking works

- Each **Material + Specification** combination keeps its own running stock
  balance. For **RAM** and **Hard Disk**, the Device (Laptop / PC) is part of
  that combination too — e.g. "Laptop – 8GB DDR4" and "PC – 8GB DDR4" track
  completely independent stock.
- **Adding stock** happens only in one place: the **Reports tab**, via the
  "+ Add Stock" button on each item's card (Full-access admins only). Every
  addition is logged with who added it, when, how much, and an optional note
  — a full audit trail.
- **Issuing stock** happens via **Add New Entry** in the Dashboard/Register.
  The first time an item is issued, its Reports-tab stock must already be
  initialized (added at least once), or you can set an opening stock
  directly on that first entry.
- **Balance = Available Quantity − Issued Quantity**, calculated
  automatically and carried forward to every future entry.
- Editing or deleting a historical entry automatically recalculates the
  entire stock chain for that item, so balances always stay correct.
- Restocking is **not** possible through the entry form — it only happens
  through the Reports tab, keeping "issue" and "restock" as clearly separate,
  auditable actions.

## 6. Material categories

- **RAM**: 4GB DDR3, 8GB DDR3, 4GB DDR4, 8GB DDR4 — each available for both
  **Laptop** and **PC** (8 tracked combinations)
- **Hard Disk**: Device (Laptop/PC) → Type (Internal/External) → Storage
  (HDD/SSD) → Capacity, e.g. "PC – External Hard Disk – SSD – 1 TB" (22
  tracked combinations)
- **Pendrive**: 4GB, 8GB, 16GB, 32GB, 64GB, 128GB
- **Toner Cartridge**: 88A, 12A, 78A, 110A, 166A, 77A, 152A, Brother TN-B021
- **HP Colour Toner Cartridge**: 416A, 054H, 201A, 130A, 507A, 202A

The **Device** field only appears when Material is RAM or Hard Disk, and is
recorded with the entry but not shown as a column in the Dashboard, Register,
PDF, or Excel views (kept internal to stock-tracking).

## 7. Functional Head

A fixed dropdown of TGTRANSCO designations (CMD/TGTRANSCO, Director/Projects,
CE/Civil, CE/Information Technology, FA&CCA/TGPCC, etc.) — see
`public/index.html` for the full list.

## 8. Exports

| Export | Where | Access |
|---|---|---|
| Register PDF / Excel | Dashboard & Register tabs (respects date filter) | Public + all admins |
| Stock Summary PDF / Excel | Reports tab | **Admins only** (both Full and Entry) |

## 9. Data storage & backup

All data lives in `data/register.db` (SQLite file), created automatically on
first run — this **is** your permanent database. Back it up by copying this
file regularly; never delete it unless you intend to reset all records.

## 10. Project structure

```
├── server.js                # Express app entry point (binds to 0.0.0.0)
├── config/
│   ├── db.js                 # Schema, migrations, seed data, default accounts
│   └── reset-admin.js        # CLI tool to create/update/rename admin accounts
├── middleware/auth.js        # requireAdmin / requireFullAdmin guards
├── routes/
│   ├── auth.js                # Login / logout / CAPTCHA / change password
│   ├── materials.js           # Material & spec dropdown data + restock
│   ├── entries.js             # Register CRUD + stock calculation logic
│   └── export.js              # Register & Stock Summary PDF/Excel export
├── public/                   # Frontend (vanilla HTML/CSS/JS, no build step)
│   ├── index.html
│   ├── css/style.css
│   ├── js/app.js
│   └── img/logo.png
└── data/                     # Created on first run — SQLite database files
```

## 11. Troubleshooting

- **"ReferenceError: X is not defined"** on startup — usually a missing
  `require(...)` at the top of the file the error points to. Check that file
  against the reference copy.
- **Blank/frozen page that never loads data** — almost always a JavaScript
  syntax error in `public/js/app.js` (e.g. a stray extra `}`), which silently
  breaks the entire script. Run `node --check public/js/app.js` to catch it.
- **"no such column" SQLite errors** after an update — make sure any script
  touching the database goes through `config/db.js` (`require('./db')`)
  rather than opening its own raw connection, so migrations run first.
