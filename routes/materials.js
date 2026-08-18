const express = require('express');
const db = require('../config/db');
const { requireAdmin, requireFullAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/materials - list all materials with their specifications (for dropdowns)
router.get('/', (req, res) => {
  const materials = db.prepare('SELECT id, name FROM materials ORDER BY sort_order, name').all();
  const specStmt = db.prepare('SELECT id, name, current_stock, initialized FROM specifications WHERE material_id = ? ORDER BY sort_order, name');
  const result = materials.map(m => ({
    id: m.id,
    name: m.name,
    specifications: specStmt.all(m.id)
  }));
  res.json(result);
});

// GET /api/materials/:materialId/specifications/:specId/stock - current available stock for a spec
router.get('/:materialId/specifications/:specId/stock', (req, res) => {
  const spec = db.prepare('SELECT * FROM specifications WHERE id = ? AND material_id = ?')
    .get(req.params.specId, req.params.materialId);
  if (!spec) return res.status(404).json({ error: 'Specification not found.' });
  res.json({
    id: spec.id,
    name: spec.name,
    current_stock: spec.current_stock,
    initialized: !!spec.initialized
  });
});

// POST /api/materials - add a new material category (admin only)
router.post('/', requireAdmin, (req, res) => {
  const { name } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: 'Material name is required.' });
  try {
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM materials').get().m;
    const info = db.prepare('INSERT INTO materials (name, sort_order) VALUES (?, ?)').run(name.trim(), maxOrder + 1);
    res.json({ id: info.lastInsertRowid, name: name.trim() });
  } catch (e) {
    res.status(400).json({ error: 'Material already exists or is invalid.' });
  }
});

// POST /api/materials/:materialId/specifications - add a new specification under a material (admin only)
router.post('/:materialId/specifications', requireAdmin, (req, res) => {
  const { name } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: 'Specification name is required.' });
  const material = db.prepare('SELECT * FROM materials WHERE id = ?').get(req.params.materialId);
  if (!material) return res.status(404).json({ error: 'Material not found.' });
  try {
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM specifications WHERE material_id = ?').get(material.id).m;
    const info = db.prepare('INSERT INTO specifications (material_id, name, sort_order) VALUES (?, ?, ?)')
      .run(material.id, name.trim(), maxOrder + 1);
    res.json({ id: info.lastInsertRowid, name: name.trim(), current_stock: 0, initialized: false });
  } catch (e) {
    res.status(400).json({ error: 'Specification already exists or is invalid.' });
  }
});

// POST /api/materials/:materialId/specifications/:specId/restock (full admin only)
// Adds stock directly to a specification, independent of the issue-entry
// flow. Logged to stock_adjustments for a full audit trail.
router.post('/:materialId/specifications/:specId/restock', requireFullAdmin, (req, res) => {
  const { quantity, note } = req.body || {};
  const qty = parseInt(quantity, 10);
  if (isNaN(qty) || qty <= 0) {
    return res.status(400).json({ error: 'Please enter a quantity greater than 0 to add.' });
  }

  const spec = db.prepare('SELECT * FROM specifications WHERE id = ? AND material_id = ?')
    .get(req.params.specId, req.params.materialId);
  if (!spec) return res.status(404).json({ error: 'Specification not found.' });

  const previousStock = spec.current_stock;
  const newStock = previousStock + qty;

  const tx = db.transaction(() => {
    const seq = db.nextSeq();
    db.prepare('UPDATE specifications SET current_stock = ?, initialized = 1 WHERE id = ?')
      .run(newStock, spec.id);
    db.prepare(`
      INSERT INTO stock_adjustments (material_id, specification_id, quantity_added, previous_stock, new_stock, note, added_by, seq)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(req.params.materialId, spec.id, qty, previousStock, newStock, (note || '').trim(), req.session.username || 'admin', seq);
  });
  tx();

  res.json({
    id: spec.id,
    name: spec.name,
    current_stock: newStock,
    initialized: true,
    quantity_added: qty,
    previous_stock: previousStock
  });
});

// GET /api/materials/:materialId/specifications/:specId/adjustments - restock history (admin only)
router.get('/:materialId/specifications/:specId/adjustments', requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM stock_adjustments WHERE specification_id = ? AND material_id = ? ORDER BY id DESC
  `).all(req.params.specId, req.params.materialId);
  res.json(rows);
});

// POST /api/materials/:materialId/specifications/:specId/reduce-stock (full admin only)
// Manually deducts stock from a specification (e.g. to correct a mistaken
// addition, write off damaged/lost items, etc.). Logged to stock_adjustments
// as a negative quantity_added for a full audit trail.
router.post('/:materialId/specifications/:specId/reduce-stock', requireFullAdmin, (req, res) => {
  const { quantity, note } = req.body || {};
  const qty = parseInt(quantity, 10);
  if (isNaN(qty) || qty <= 0) {
    return res.status(400).json({ error: 'Please enter a quantity greater than 0 to reduce.' });
  }

  const spec = db.prepare('SELECT * FROM specifications WHERE id = ? AND material_id = ?')
    .get(req.params.specId, req.params.materialId);
  if (!spec) return res.status(404).json({ error: 'Specification not found.' });

  const previousStock = spec.current_stock;
  if (qty > previousStock) {
    return res.status(400).json({ error: `Cannot reduce by ${qty} — only ${previousStock} currently in stock.` });
  }
  const newStock = previousStock - qty;

  const tx = db.transaction(() => {
    const seq = db.nextSeq();
    db.prepare('UPDATE specifications SET current_stock = ? WHERE id = ?')
      .run(newStock, spec.id);
    db.prepare(`
      INSERT INTO stock_adjustments (material_id, specification_id, quantity_added, previous_stock, new_stock, note, added_by, seq)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(req.params.materialId, spec.id, -qty, previousStock, newStock, (note || '').trim(), req.session.username || 'admin', seq);
  });
  tx();

  res.json({
    id: spec.id,
    name: spec.name,
    current_stock: newStock,
    initialized: true,
    quantity_reduced: qty,
    previous_stock: previousStock
  });
});

// DELETE /api/materials/:materialId/specifications/:specId (full admin only)
// Removes a specification entirely. Blocked if any register entries already
// reference it, so historical records and audit trails are never orphaned.
router.delete('/:materialId/specifications/:specId', requireFullAdmin, (req, res) => {
  const spec = db.prepare('SELECT * FROM specifications WHERE id = ? AND material_id = ?')
    .get(req.params.specId, req.params.materialId);
  if (!spec) return res.status(404).json({ error: 'Specification not found.' });

  const entryCount = db.prepare('SELECT COUNT(*) AS c FROM entries WHERE specification_id = ?').get(spec.id).c;
  if (entryCount > 0) {
    return res.status(400).json({ error: `Cannot delete — ${entryCount} register entr${entryCount === 1 ? 'y' : 'ies'} still reference this specification.` });
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM stock_adjustments WHERE specification_id = ?').run(spec.id);
    db.prepare('DELETE FROM specifications WHERE id = ?').run(spec.id);
  });
  tx();

  res.json({ success: true });
});

// DELETE /api/materials/:materialId (full admin only)
// Removes a material category and all its specifications. Blocked if any
// register entries reference the material or any of its specifications.
router.delete('/:materialId', requireFullAdmin, (req, res) => {
  const material = db.prepare('SELECT * FROM materials WHERE id = ?').get(req.params.materialId);
  if (!material) return res.status(404).json({ error: 'Material not found.' });

  const entryCount = db.prepare('SELECT COUNT(*) AS c FROM entries WHERE material_id = ?').get(material.id).c;
  if (entryCount > 0) {
    return res.status(400).json({ error: `Cannot delete — ${entryCount} register entr${entryCount === 1 ? 'y' : 'ies'} still reference this material.` });
  }

  const tx = db.transaction(() => {
    const specs = db.prepare('SELECT id FROM specifications WHERE material_id = ?').all(material.id);
    const delAdjustments = db.prepare('DELETE FROM stock_adjustments WHERE specification_id = ?');
    specs.forEach(s => delAdjustments.run(s.id));
    db.prepare('DELETE FROM specifications WHERE material_id = ?').run(material.id);
    db.prepare('DELETE FROM materials WHERE id = ?').run(material.id);
  });
  tx();

  res.json({ success: true });
});

module.exports = router;