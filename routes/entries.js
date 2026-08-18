const express = require('express');
const db = require('../config/db');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

// Recalculates the full stock chain for a specification after an entry is
// edited or deleted. This must account for BOTH the issue-entries timeline
// (entries table) AND any manual restocks/reductions made via the Reports
// tab (stock_adjustments table) — otherwise recalculating after an entry
// change would wipe out restocked quantity that isn't tied to any entry.
// The two event streams are merged chronologically (by created_at, with a
// stable id-based tiebreak) so the running stock always reflects everything
// that ever happened to this item, in the order it happened.
function recomputeSpecChain(specId) {
  const entries = db.prepare(
    'SELECT * FROM entries WHERE specification_id = ? ORDER BY seq ASC, id ASC'
  ).all(specId);
  const adjustments = db.prepare(
    'SELECT * FROM stock_adjustments WHERE specification_id = ? ORDER BY seq ASC, id ASC'
  ).all(specId);

  const events = [];
  entries.forEach(e => events.push({ kind: 'entry', seq: e.seq || 0, id: e.id, data: e }));
  adjustments.forEach(a => events.push({ kind: 'adjustment', seq: a.seq || 0, id: a.id, data: a }));

  events.sort((a, b) => (a.seq - b.seq) || (a.id - b.id));

  let runningStock = 0;
  const update = db.prepare(
    'UPDATE entries SET available_qty = ?, balance = ? WHERE id = ?'
  );

  const tx = db.transaction(() => {
    events.forEach(evt => {
      if (evt.kind === 'adjustment') {
        runningStock += evt.data.quantity_added; // positive = restock, negative = manual reduction
      } else {
        const e = evt.data;
        const available = runningStock + (e.stock_added || 0);
        const balance = available - e.issued_qty;
        update.run(available, balance, e.id);
        runningStock = balance;
      }
    });
    const initialized = (entries.length > 0 || adjustments.length > 0) ? 1 : 0;
    db.prepare('UPDATE specifications SET current_stock = ?, initialized = ? WHERE id = ?')
      .run(runningStock, initialized, specId);
  });
  tx();
}

router.get('/', (req, res) => {
  const { from, to, q } = req.query;
  let sql = `
    SELECT e.*, m.name AS material_name, s.name AS specification_name
    FROM entries e
    JOIN materials m ON m.id = e.material_id
    JOIN specifications s ON s.id = e.specification_id
    WHERE 1=1
  `;
  const params = [];
  if (from) { sql += ' AND e.date_of_issue >= ?'; params.push(from); }
  if (to) { sql += ' AND e.date_of_issue <= ?'; params.push(to); }
  if (q && q.trim()) {
    sql += ` AND (
      e.functional_head LIKE ? OR e.officer_details LIKE ? OR e.room_number LIKE ? OR
      e.extension LIKE ? OR m.name LIKE ? OR s.name LIKE ? OR e.remarks LIKE ?
    )`;
    const like = `%${q.trim()}%`;
    for (let i = 0; i < 7; i++) params.push(like);
  }
  sql += ' ORDER BY e.id DESC';
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.get('/stats', (req, res) => {
  const total = db.prepare('SELECT COUNT(*) AS c FROM entries').get().c;
  const thisMonth = db.prepare(
    `SELECT COUNT(*) AS c FROM entries WHERE strftime('%Y-%m', date_of_issue) = strftime('%Y-%m', 'now', 'localtime')`
  ).get().c;
  const computersCovered = db.prepare(
    `SELECT COUNT(DISTINCT room_number) AS c FROM entries WHERE room_number IS NOT NULL AND room_number <> ''`
  ).get().c;
  res.json({ total, thisMonth, computersCovered });
});

router.post('/', requireAdmin, (req, res) => {
  const {
    date_of_issue, functional_head, officer_details, room_number, extension,
    material_id, specification_id, opening_stock,issued_qty, remarks, device
  } = req.body || {};

  if (!date_of_issue || !functional_head || !officer_details || !material_id || !specification_id) {
    return res.status(400).json({ error: 'Date, Functional Head, Officer Details, Material and Specification are required.' });
  }
  const issued = parseInt(issued_qty, 10);
  if (isNaN(issued) || issued < 0) {
    return res.status(400).json({ error: 'Issued quantity must be a valid non-negative number.' });
  }

  const spec = db.prepare('SELECT * FROM specifications WHERE id = ? AND material_id = ?')
    .get(specification_id, material_id);
  if (!spec) return res.status(404).json({ error: 'Specification not found for the selected material.' });

  let stockAddedValue;
  let available;

  if (!spec.initialized) {
    const opening = parseInt(opening_stock, 10);
    if (isNaN(opening) || opening < 0) {
      return res.status(400).json({ error: 'This is the first entry for this item — please provide the opening stock quantity.' });
    }
    stockAddedValue = opening;
    available = opening;
  } else {
    stockAddedValue = 0;
    available = spec.current_stock ;
  }

  if (issued > available) {
    return res.status(400).json({ error: `Issued quantity (${issued}) cannot exceed available stock (${available}).` });
  }

  const balance = available - issued;

  const tx = db.transaction(() => {
    const seq = db.nextSeq();
    const info = db.prepare(`
      INSERT INTO entries (
        date_of_issue, functional_head, officer_details, room_number, extension,
        material_id, specification_id, stock_added, available_qty, issued_qty, balance, remarks, device, seq
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      date_of_issue, functional_head.trim(), officer_details.trim(), (room_number || '').trim(),
      (extension || '').trim(), material_id, specification_id, stockAddedValue, available, issued, balance,
      (remarks || '').trim(), (device || '').trim() || null, seq
    );
    db.prepare('UPDATE specifications SET current_stock = ?, initialized = 1 WHERE id = ?')
      .run(balance, specification_id);
    return info.lastInsertRowid;
  });

  const newId = tx();
  const row = db.prepare(`
    SELECT e.*, m.name AS material_name, s.name AS specification_name
    FROM entries e JOIN materials m ON m.id = e.material_id JOIN specifications s ON s.id = e.specification_id
    WHERE e.id = ?
  `).get(newId);
  res.status(201).json(row);
});

router.put('/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM entries WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Entry not found.' });

  const {
    date_of_issue, functional_head, officer_details, room_number, extension,
    issued_qty, remarks, device
  } = req.body || {};

  const issued = parseInt(issued_qty, 10);
  if (isNaN(issued) || issued < 0) {
    return res.status(400).json({ error: 'Issued quantity must be a valid non-negative number.' });
  }
  const added = existing.stock_added; 
  
  db.prepare(`
    UPDATE entries SET
      date_of_issue = ?, functional_head = ?, officer_details = ?, room_number = ?, extension = ?,
      stock_added = ?, issued_qty = ?, remarks = ?, device = ?, updated_at = datetime('now','localtime')
    WHERE id = ?
  `).run(
    date_of_issue || existing.date_of_issue,
    (functional_head || existing.functional_head).trim(),
    (officer_details || existing.officer_details).trim(),
    (room_number !== undefined ? room_number : existing.room_number || '').trim(),
    (extension !== undefined ? extension : existing.extension || '').trim(),
    added, issued, (remarks !== undefined ? remarks : existing.remarks || '').trim(),
    (device !== undefined ? device : existing.device || '').trim() || null,
    existing.id
  );

  recomputeSpecChain(existing.specification_id);

  const row = db.prepare(`
    SELECT e.*, m.name AS material_name, s.name AS specification_name
    FROM entries e JOIN materials m ON m.id = e.material_id JOIN specifications s ON s.id = e.specification_id
    WHERE e.id = ?
  `).get(existing.id);
  res.json(row);
});

router.delete('/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM entries WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Entry not found.' });

  db.prepare('DELETE FROM entries WHERE id = ?').run(existing.id);
  recomputeSpecChain(existing.specification_id);

  res.json({ success: true });
});

module.exports = router;