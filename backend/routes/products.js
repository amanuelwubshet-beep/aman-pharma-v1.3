const express = require('express');
const multer = require('multer');
const path = require('path');
const { getDb, markDirty } = require('../db');
const { adminRequired } = require('./auth');
const storage = require('../storage');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
const productStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, 'product-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + ext);
  }
});
const productUpload = multer({
  storage: productStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('Only JPG, PNG, GIF, and WebP images are allowed'));
  }
});

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const db = await getDb();
    const result = db.exec(`SELECT id, name, category, icon, description, price, ideal_price, stock, batch_number, expire_date, created_at FROM products ORDER BY id`);
    const cols = ['id','name','category','icon','description','price','ideal_price','stock','batch_number','expire_date','created_at'];
    const products = result[0] ? result[0].values.map(r => {
      const obj = {};
      r.forEach((v, i) => obj[cols[i]] = v);
      return obj;
    }) : [];
    for (const p of products) {
      if (storage.isStorageKey(p.icon)) {
        p.icon = await storage.resolveUrl(p.icon);
      }
    }
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/', adminRequired, productUpload.single('image'), async (req, res) => {
  try {
    const { name, category, description, batch_number, expire_date } = req.body;
    const price = req.body.price != null ? parseFloat(req.body.price) : null;
    const ideal_price = req.body.ideal_price != null ? parseFloat(req.body.ideal_price) : null;
    const stock = parseInt(req.body.stock) || 0;
    if (!name || typeof name !== 'string' || name.length > 200) {
      return res.status(400).json({ error: 'Name must be a string with max 200 characters' });
    }
    if (description && description.length > 2000) {
      return res.status(400).json({ error: 'Description max 2000 characters' });
    }
    if (price != null && (isNaN(price) || price < 0 || !isFinite(price))) {
      return res.status(400).json({ error: 'Price must be a non-negative number' });
    }
    if (ideal_price != null && (isNaN(ideal_price) || ideal_price < 0 || !isFinite(ideal_price))) {
      return res.status(400).json({ error: 'Ideal price must be a non-negative number' });
    }
    const icon = req.file ? await storage.uploadFromDisk(req.file) : '📦';
    const cleanName = name.trim();
    const db = await getDb();
    const dup = db.exec(`SELECT id FROM products WHERE LOWER(name) = ? LIMIT 1`, [cleanName.toLowerCase()]);
    if (dup[0] && dup[0].values.length) {
      return res.status(400).json({ error: 'A product with this name already exists' });
    }
    db.run(`INSERT INTO products (name, category, icon, description, batch_number, expire_date, price, ideal_price, stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [cleanName, category, icon, description || '', batch_number || '', expire_date || '', price, ideal_price, stock]);
    markDirty();
    const idResult = db.exec(`SELECT MAX(id) FROM products`);
    const id = idResult[0] && idResult[0].values[0] ? idResult[0].values[0][0] : 0;
    res.json({ message: 'Product created', id, icon });
  } catch (err) {
    console.error('Create product error:', err);
    if (err.message && err.message.includes('Only')) {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/:id', adminRequired, productUpload.single('image'), async (req, res) => {
  try {
    const { name, category, description, batch_number, expire_date } = req.body;
    const price = req.body.price != null ? parseFloat(req.body.price) : null;
    const ideal_price = req.body.ideal_price != null ? parseFloat(req.body.ideal_price) : null;
    const stock = req.body.stock != null ? parseInt(req.body.stock) : null;
    if (name && (typeof name !== 'string' || name.length > 200)) {
      return res.status(400).json({ error: 'Name must be a string with max 200 characters' });
    }
    if (description && description.length > 2000) {
      return res.status(400).json({ error: 'Description max 2000 characters' });
    }
    if (price != null && (isNaN(price) || price < 0 || !isFinite(price))) {
      return res.status(400).json({ error: 'Price must be a non-negative number' });
    }
    if (ideal_price != null && (isNaN(ideal_price) || ideal_price < 0 || !isFinite(ideal_price))) {
      return res.status(400).json({ error: 'Ideal price must be a non-negative number' });
    }
    const icon = req.file ? await storage.uploadFromDisk(req.file) : undefined;
    const db = await getDb();
    if (name && name.trim()) {
      const cleanName = name.trim();
      const dup = db.exec(`SELECT id FROM products WHERE LOWER(name) = ? AND id != ? LIMIT 1`, [cleanName.toLowerCase(), req.params.id]);
      if (dup[0] && dup[0].values.length) {
        return res.status(400).json({ error: 'A product with this name already exists' });
      }
    }
    if (icon) {
      db.run(`UPDATE products SET name=?, category=?, icon=?, description=?, batch_number=?, expire_date=?, price=?, ideal_price=?, stock=? WHERE id=?`,
        [name, category, icon, description, batch_number, expire_date, price, ideal_price, stock, req.params.id]);
    } else {
      db.run(`UPDATE products SET name=?, category=?, description=?, batch_number=?, expire_date=?, price=?, ideal_price=?, stock=? WHERE id=?`,
        [name, category, description, batch_number, expire_date, price, ideal_price, stock, req.params.id]);
    }
    markDirty();
    res.json({ message: 'Product updated' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/:id', adminRequired, async (req, res) => {
  try {
    const db = await getDb();
    db.run(`DELETE FROM products WHERE id=?`, [req.params.id]);
    markDirty();
    res.json({ message: 'Product deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/', adminRequired, async (_req, res) => {
  try {
    const db = await getDb();
    db.run(`DELETE FROM products`);
    markDirty();
    res.json({ message: 'All products deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
