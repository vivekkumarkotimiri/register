const express = require('express');
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');
const db = require('../config/db');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

function fetchEntries(from, to) {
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
  sql += ' ORDER BY e.id ASC';
  return db.prepare(sql).all(...params);
}

const COLS = [
  { header: 'Sl.No', key: 'sl', width: 6 },
  { header: 'Date of Issue', key: 'date_of_issue', width: 12 },
  { header: 'Functional Head', key: 'functional_head', width: 18 },
  { header: 'Officer Details / Designation', key: 'officer_details', width: 22 },
  { header: 'Room No.', key: 'room_number', width: 9 },
  { header: 'Extension', key: 'extension', width: 9 },
  { header: 'Material', key: 'material_name', width: 14 },
  { header: 'Material Type / Spec', key: 'specification_name', width: 18 },
  { header: 'Available Qty', key: 'available_qty', width: 10 },
  { header: 'Issued', key: 'issued_qty', width: 8 },
  { header: 'Balance', key: 'balance', width: 8 },
  { header: 'Remarks', key: 'remarks', width: 18 }
];

router.get('/excel', async (req, res) => {
  const { from, to } = req.query;
  const rows = fetchEntries(from, to);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'TGTRANSCO IT Asset Register';
  const sheet = workbook.addWorksheet('Material Issue Register');

  sheet.columns = COLS;
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2A2E' } };
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };

  rows.forEach((r, idx) => {
    sheet.addRow({
      sl: idx + 1,
      date_of_issue: r.date_of_issue,
      functional_head: r.functional_head,
      officer_details: r.officer_details,
      room_number: r.room_number,
      extension: r.extension,
      material_name: r.material_name,
      specification_name: r.specification_name,
      available_qty: r.available_qty,
      issued_qty: r.issued_qty,
      balance: r.balance,
      remarks: r.remarks
    });
  });

  sheet.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        left: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        bottom: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        right: { style: 'thin', color: { argb: 'FFCCCCCC' } }
      };
    });
  });

  const filename = `IT_Asset_Register_${from || 'all'}_to_${to || 'all'}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  await workbook.xlsx.write(res);
  res.end();
});

router.get('/pdf', (req, res) => {
  const { from, to } = req.query;
  const rows = fetchEntries(from, to);

  const filename = `IT_Asset_Register_${from || 'all'}_to_${to || 'all'}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

  const doc = new PDFDocument({ margin: 24, size: 'A4', layout: 'landscape' });
  doc.pipe(res);

  doc.fontSize(16).fillColor('#0f2a2e').text('TGTRANSCO — IT Asset Maintenance Register', { align: 'center' });
  doc.fontSize(10).fillColor('#555').text('Part Replacement Log · Office IT Desk', { align: 'center' });
  doc.moveDown(0.3);
  doc.fontSize(9).fillColor('#555').text(
    `Range: ${from || 'All'} to ${to || 'All'}   |   Generated: ${new Date().toLocaleString('en-IN')}`,
    { align: 'center' }
  );
  doc.moveDown(0.8);

  const headers = ['Sl', 'Date', 'Func. Head', 'Officer / Desig.', 'Room', 'Ext.', 'Material','Type/Spec', 'Avail.', 'Issued', 'Bal.', 'Remarks'];
  const widths = [22, 55, 80, 100, 40, 35, 65, 85, 40, 40, 40, 90];
  const startX = doc.page.margins.left;
  let y = doc.y;

  function drawRow(cells, opts = {}) {
    const { bold = false, fill = null } = opts;
    let x = startX;
    const rowHeight = 16;
    if (fill) {
      doc.rect(startX, y, widths.reduce((a, b) => a + b, 0), rowHeight).fill(fill);
      doc.fillColor(bold ? '#ffffff' : '#000000');
    } else {
      doc.fillColor('#000000');
    }
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
    cells.forEach((cell, i) => {
      doc.text(String(cell ?? ''), x + 2, y + 4, { width: widths[i] - 4, height: rowHeight - 4, ellipsis: true });
      x += widths[i];
    });
    y += rowHeight;
    if (y > doc.page.height - doc.page.margins.bottom - 20) {
      doc.addPage();
      y = doc.page.margins.top;
    }
  }

  drawRow(headers, { bold: true, fill: '#0f2a2e' });

  rows.forEach((r, idx) => {
    drawRow([
      idx + 1, r.date_of_issue, r.functional_head, r.officer_details, r.room_number,
      r.extension, r.material_name, r.specification_name, r.available_qty, r.issued_qty,
      r.balance, r.remarks
    ]);
  });

  if (rows.length === 0) {
    doc.fontSize(10).fillColor('#777').text('No entries found for the selected date range.', startX, y + 10);
  }

  doc.end();
});
function fetchStockSummary() {
  return db.prepare(`
    SELECT m.name AS material_name, s.name AS specification_name, s.current_stock, s.initialized
    FROM specifications s
    JOIN materials m ON m.id = s.material_id
    ORDER BY m.sort_order, m.name, s.sort_order, s.name
  `).all();
}

// GET /api/export/stock-excel - current stock summary (Reports tab)
router.get('/stock-excel', requireAdmin, async (req, res) => {
  const rows = fetchStockSummary();

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'TGTRANSCO IT Asset Register';
  const sheet = workbook.addWorksheet('Stock Summary');

  sheet.columns = [
    { header: 'Sl.No', key: 'sl', width: 6 },
    { header: 'Material', key: 'material_name', width: 22 },
    { header: 'Specification', key: 'specification_name', width: 34 },
    { header: 'Current Stock', key: 'current_stock', width: 14 },
    { header: 'Status', key: 'status', width: 16 }
  ];
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2A2E' } };
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };

  rows.forEach((r, idx) => {
    sheet.addRow({
      sl: idx + 1,
      material_name: r.material_name,
      specification_name: r.specification_name,
      current_stock: r.initialized ? r.current_stock : '—',
      status: !r.initialized ? 'Not yet initialized' : (r.current_stock <= 2 ? 'Low stock' : 'In stock')
    });
  });

  sheet.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        left: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        bottom: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        right: { style: 'thin', color: { argb: 'FFCCCCCC' } }
      };
    });
  });

  const filename = `IT_Asset_Stock_Summary_${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  await workbook.xlsx.write(res);
  res.end();
});

// GET /api/export/stock-pdf - current stock summary (Reports tab)
router.get('/stock-pdf',requireAdmin, (req, res) => {
  const rows = fetchStockSummary();

  const filename = `IT_Asset_Stock_Summary_${new Date().toISOString().slice(0, 10)}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

  const doc = new PDFDocument({ margin: 30, size: 'A4' });
  doc.pipe(res);

  doc.fontSize(16).fillColor('#0f2a2e').text('TGTRANSCO — Current Stock Summary', { align: 'center' });
  doc.fontSize(10).fillColor('#555').text('IT Asset Maintenance Register', { align: 'center' });
  doc.moveDown(0.3);
  doc.fontSize(9).fillColor('#555').text(
    `Generated: ${new Date().toLocaleString('en-IN')}`,
    { align: 'center' }
  );
  doc.moveDown(0.8);

  const headers = ['Sl', 'Material', 'Specification', 'Current Stock', 'Status'];
  const widths = [30, 110, 220, 80, 90];
  const startX = doc.page.margins.left;
  let y = doc.y;

  function drawRow(cells, opts = {}) {
    const { bold = false, fill = null, textColor = null } = opts;
    let x = startX;
    const rowHeight = 18;
    if (fill) {
      doc.rect(startX, y, widths.reduce((a, b) => a + b, 0), rowHeight).fill(fill);
      doc.fillColor(bold ? '#ffffff' : '#000000');
    } else {
      doc.fillColor(textColor || '#000000');
    }
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    cells.forEach((cell, i) => {
      doc.text(String(cell ?? ''), x + 3, y + 5, { width: widths[i] - 6, height: rowHeight - 6, ellipsis: true });
      x += widths[i];
    });
    y += rowHeight;
    if (y > doc.page.height - doc.page.margins.bottom - 20) {
      doc.addPage();
      y = doc.page.margins.top;
    }
  }

  drawRow(headers, { bold: true, fill: '#0f2a2e' });

  rows.forEach((r, idx) => {
    const status = !r.initialized ? 'Not yet initialized' : (r.current_stock <= 2 ? 'Low stock' : 'In stock');
    const textColor = status === 'Low stock' ? '#c0392b' : '#000000';
    drawRow([
      idx + 1, r.material_name, r.specification_name,
      r.initialized ? r.current_stock : '—', status
    ], { textColor });
  });

  if (rows.length === 0) {
    doc.fontSize(10).fillColor('#777').text('No materials configured.', startX, y + 10);
  }

  doc.end();
});
module.exports = router;