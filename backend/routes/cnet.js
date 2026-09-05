const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const rateLimit = require('express-rate-limit');
const { parse } = require('csv-parse/sync');
const { getDb, markDirty } = require('../db');
const cnetService = require('../services/cnet');
const XLSX = require('xlsx');

const CSV_TEMP_DIR = path.join(os.tmpdir(), 'aman-pharma-csv');
if (!fs.existsSync(CSV_TEMP_DIR)) fs.mkdirSync(CSV_TEMP_DIR, { recursive: true });

function cleanupFile(filePath) {
  try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
}

const upload = multer({
  dest: CSV_TEMP_DIR,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.csv' && ext !== '.xlsx') return cb(new Error('Only .csv or .xlsx files are allowed'));
    if (file.mimetype && file.mimetype !== 'text/csv' && file.mimetype !== 'application/vnd.ms-excel' && file.mimetype !== 'application/octet-stream' && file.mimetype !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
      return cb(new Error('Invalid file type. Please upload a CSV or Excel file'));
    }
    cb(null, true);
  }
});
const router = express.Router();

const cnetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many import/sync requests' },
});

router.post('/sync', cnetLimiter, async (req, res) => {
  try {
    if (!cnetService.isConfigured()) {
      return res.status(400).json({ error: 'CNET not configured. Set CNET_API_URL, CNET_USERNAME, CNET_PASSWORD in .env' });
    }
    const db = await getDb();
    const result = await cnetService.syncToStore(db, markDirty);
    res.json({ success: true, message: `Imported ${result.imported}/${result.total} products from CNET`, ...result });
  } catch (err) {
    res.status(502).json({ error: 'CNET sync failed' });
  }
});

router.get('/status', async (req, res) => {
  res.json({ configured: cnetService.isConfigured() });
});

router.get('/settings', (req, res) => {
  const s = cnetService.getSettings();
  res.json({
    configured: cnetService.isConfigured(),
    apiUrl: s.apiUrl,
    username: s.username,
    companyId: s.companyId || '',
    hasPassword: !!s.password
  });
});

router.post('/settings', (req, res) => {
  try {
    const { apiUrl, username, password, companyId } = req.body || {};
    if (!apiUrl || !username) {
      return res.status(400).json({ error: 'API URL and username are required' });
    }
    if (typeof apiUrl !== 'string' || typeof username !== 'string' || (password != null && typeof password !== 'string')) {
      return res.status(400).json({ error: 'Invalid input' });
    }
    let parsedUrl;
    try { parsedUrl = new URL(apiUrl); }
    catch (e) { return res.status(400).json({ error: 'Invalid API URL' }); }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return res.status(400).json({ error: 'API URL must use http or https' });
    }
    cnetService.saveSettings({
      apiUrl: apiUrl.trim().replace(/\/+$/, ''),
      username: username.trim(),
      password: password ? password.trim() : '',
      companyId: companyId ? String(companyId).trim() : ''
    });
    res.json({ success: true, configured: cnetService.isConfigured() });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save CNET settings' });
  }
});

router.post('/test', async (req, res) => {
  try {
    if (!cnetService.isConfigured()) {
      return res.status(400).json({ error: 'CNET not configured. Save your API keys first.' });
    }
    const ok = await cnetService.authenticate();
    res.json({
      success: ok,
      message: ok ? 'Connected to CNET successfully' : 'Connection failed. Check your API URL and credentials.'
    });
  } catch (err) {
    res.status(502).json({ error: 'CNET connection test failed' });
  }
});

router.post('/import-csv', cnetLimiter, (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      cleanupFile(req.file && req.file.path);
      const msg = err.code === 'LIMIT_FILE_SIZE'
        ? 'File too large. Maximum size is 5 MB'
        : err.message || 'File upload failed';
      return res.status(400).json({ error: msg });
    }
    if (!req.file) return res.status(400).json({ error: 'No file uploaded. Please select a CSV or Excel file' });
    next();
  });
}, async (req, res) => {
  let tempPath = req.file && req.file.path;
  try {
    const ext = typeof req.file.originalname === 'string'
      ? path.extname(req.file.originalname).toLowerCase()
      : '.csv';

    let records;
    if (ext === '.xlsx') {
      const workbook = XLSX.readFile(tempPath, { cellDates: false });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) return res.status(400).json({ error: 'Excel file contains no sheets' });
      records = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    } else {
      let csvText = fs.readFileSync(tempPath, 'utf-8');
      csvText = csvText.replace(/^\uFEFF/, '');
      if (!csvText.trim()) return res.status(400).json({ error: 'CSV file is empty' });
      records = parse(csvText, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true
      });
    }
    cleanupFile(tempPath);
    tempPath = null;

    if (!records.length) {
      return res.status(400).json({ error: 'File contains no data rows' });
    }

    const db = await getDb();
    let imported = 0;
    let skipped = 0;
    const skipReasons = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const CATEGORY_MAP = {
      'pharmaceutical': 'pharma', 'pharmaceuticals': 'pharma', 'medicine': 'pharma', 'medicines': 'pharma',
      'drug': 'pharma', 'drugs': 'pharma', 'tablet': 'pharma', 'tablets': 'pharma', 'capsule': 'pharma',
      'capsules': 'pharma', 'injection': 'pharma', 'injections': 'pharma', 'syrup': 'pharma', 'syrups': 'pharma',
      'ointment': 'pharma', 'ointments': 'pharma', 'pharma': 'pharma',
      'surgical': 'surgical', 'surgery': 'surgical', 'instrument': 'surgical', 'instruments': 'surgical',
      'glove': 'surgical', 'gloves': 'surgical', 'mask': 'surgical', 'masks': 'surgical', 'suture': 'surgical',
      'sutures': 'surgical', 'scalpel': 'surgical', 'forceps': 'surgical',
      'equipment': 'equipment', 'device': 'equipment', 'devices': 'equipment', 'machine': 'equipment',
      'machines': 'equipment', 'monitor': 'equipment', 'monitors': 'equipment', 'ecg': 'equipment',
      'diagnostic': 'equipment', 'apparatus': 'equipment',
      'consumable': 'consumable', 'consumables': 'consumable', 'disposable': 'consumable',
      'disposables': 'consumable', 'syringe': 'consumable', 'syringes': 'consumable', 'bandage': 'consumable',
      'bandages': 'consumable', 'cotton': 'consumable', 'dressing': 'consumable', 'dressings': 'consumable',
    };

    function getCol(row, ...keys) {
      for (const key of keys) {
        if (row[key] !== undefined && row[key] !== '') return String(row[key]).trim();
      }
      const lowerKeys = keys.map(k => k.toLowerCase());
      for (const [col, val] of Object.entries(row)) {
        if (val !== '' && val !== undefined && lowerKeys.includes(col.toLowerCase())) return String(val).trim();
      }
      return '';
    }

    // Convert any expiry value into a comparable Date, or null if none/unparsable.
    function parseExpiry(val) {
      if (val === null || val === undefined) return null;
      const s = String(val).trim();
      if (!s) return null;
      // Pure number -> try Excel serial date
      if (/^\d+(\.\d+)?$/.test(s)) {
        const n = Number(s);
        if (n > 1000 && n < 60000) {
          const serial = XLSX.SSF ? XLSX.SSF.parse_date_code(n) : null;
          if (serial && serial.y) return new Date(serial.y, serial.m - 1, serial.d);
        }
      }
      // "Nov 2026", "Nov-2026"
      let m = s.match(/^([A-Za-z]{3,})[\s/-]+(\d{4})$/);
      if (m) {
        const month = new Date(Date.parse(m[1] + ' 1, 2000')).getMonth();
        if (!isNaN(month)) return new Date(Number(m[2]), month, 1);
      }
      // RFC / ISO date strings
      let d = new Date(s);
      if (!isNaN(d.getTime())) return d;
      // "MM/YYYY"
      m = s.match(/^(\d{1,2})[\s/-]+(\d{4})$/);
      if (m) {
        const month = Number(m[1]) - 1;
        if (month >= 0 && month <= 11) return new Date(Number(m[2]), month, 1);
      }
      return null;
    }

    for (const row of records) {
      const name = getCol(row, 'name', 'Name', 'product_name', 'ProductName', 'Product Name', 'Item Name');
      let category = (getCol(row, 'category', 'Category', 'type', 'Type') || 'general').toLowerCase();
      const icon = getCol(row, 'icon', 'Icon', 'image', 'Image', 'Image URL') || '\uD83D\uDCE6';
      const description = getCol(row, 'description', 'Description', 'desc', 'Short Description', 'Long Description');
      const batch_number = getCol(row, 'batch_number', 'Batch Number', 'batch', 'Batch', 'Lot Number');
      const expire_date = getCol(row, 'expire_date', 'Expire Date', 'Expiry Date', 'expiry', 'Expiration', 'exp_date');
      const price = parseFloat(getCol(row, 'price', 'Price', 'unit_price', 'UnitPrice', 'Unit Price') || '0');
      const stockRaw = getCol(row, 'stock', 'Stock', 'quantity', 'Quantity', 'Current Stock');
      const stock = parseInt(stockRaw || '0', 10);

      category = CATEGORY_MAP[category] || category;

      if (!name) { skipped++; skipReasons.push('missing name'); continue; }
      if (isNaN(price) || price < 0 || !isFinite(price)) { skipped++; skipReasons.push(`invalid price for "${name}"`); continue; }
      if (!stockRaw || stockRaw.trim() === '' || isNaN(stock) || stock <= 0) {
        skipped++; skipReasons.push(`no/zero stock for "${name}"`); continue;
      }
      if (!batch_number || batch_number === '') {
        skipped++; skipReasons.push(`missing batch number for "${name}"`); continue;
      }
      const expiryDate = parseExpiry(expire_date);
      if (expire_date && expiryDate && expiryDate.getTime() < today.getTime()) {
        skipped++; skipReasons.push(`expired (${expire_date}) for "${name}"`); continue;
      }

      const checkStmt = db.prepare(`SELECT id FROM products WHERE name=?`);
      checkStmt.bind([name]);
      const exists = checkStmt.step();
      checkStmt.free();
      if (exists) {
        db.run(`UPDATE products SET price=?, stock=?, category=?, description=?, batch_number=?, expire_date=?, icon=? WHERE name=?`,
          [price, stock, category, description, batch_number, expire_date, icon, name]);
      } else {
        db.run(`INSERT INTO products (name, category, icon, description, batch_number, expire_date, price, stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [name, category, icon, description, batch_number, expire_date, price, stock]);
      }
      imported++;
    }
    markDirty();
    const msg = `Imported ${imported} product${imported !== 1 ? 's' : ''} from ${ext === '.xlsx' ? 'Excel' : 'CSV'}` + (skipped ? ` (${skipped} row${skipped !== 1 ? 's' : ''} skipped)` : '');
    res.json({ success: true, message: msg, imported, skipped, skipReasons: skipped ? skipReasons.slice(0, 10) : undefined });
  } catch (err) {
    cleanupFile(tempPath);
    console.error('CSV import error:', err);
    const msg = err.message && err.message.includes('columns')
      ? 'CSV format error: rows have inconsistent columns. Ensure all rows have the same number of fields'
      : err.message || 'Import failed';
    res.status(400).json({ error: msg });
  }
});

module.exports = router;
