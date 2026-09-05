const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'store.db');
const DATABASE_URL = process.env.DATABASE_URL || '';
const BLOB_ID = 'amanpharma-store.db';

let db = null;
let sql = null;
let pool = null;
let initPromise = null;
let uploadQueue = Promise.resolve();
let dirty = false;
let autosaveTimer = null;

function isRemote() {
  return !!DATABASE_URL;
}

function seedProducts(handle) {
  const rows = [
    ['Amoxicillin 500mg', 'pharma', '\uD83D\uDCE6', 'Broad-spectrum antibiotic', 450, 200],
    ['Paracetamol 500mg', 'pharma', '\uD83D\uDCE6', 'Fever & pain relief', 180, 500],
    ['Azithromycin 250mg', 'pharma', '\uD83D\uDCE6', 'Macrolide antibiotic', 320, 300],
    ['Insulin Injection (40IU)', 'pharma', '\uD83D\uDC89', 'Rapid-acting insulin, 10ml vial.', 850, 100],
    ['Surgical Blade Set #10', 'surgical', '\uD83D\uDCE6', 'Sterile carbon steel blades box of 100', 1200, 80],
    ['Scalpel Handle #3', 'surgical', '\uD83D\uDCE6', 'Reusable stainless steel standard size', 650, 60],
    ['Artery Forceps', 'surgical', '\uD83D\uDCE6', 'Straight Halsted mosquito forceps 5 inch', 890, 75],
    ['Surgical Gloves (Box)', 'surgical', '\uD83E\uDDE4', 'Latex powder-free sterile, 50 pairs.', 750, 150],
    ['Stethoscope', 'equipment', '\uD83D\uDCE6', 'Dual-head acoustic adult size', 2500, 40],
    ['Digital BP Monitor', 'equipment', '\uD83D\uDCE6', 'Automatic upper-arm monitor LCD display', 4200, 30],
    ['Pulse Oximeter', 'equipment', '\uD83D\uDCE6', 'Fingertip SpO2 & pulse rate monitor', 1800, 50],
    ['Examination Couch', 'equipment', '\uD83D\uDCE6', 'Adjustable vinyl-covered examination table', 15500, 15],
    ['Cotton Roll 500g', 'consumable', '\uD83D\uDCE6', 'Absorbent surgical cotton roll', 250, 400],
    ['Gauze Swabs (Pack)', 'consumable', '\uD83E\uDE79', 'Sterile 4x4 gauze, pack of 100.', 180, 600],
    ['Surgical Tape', 'consumable', '\uD83D\uDCE6', 'Hypoallergenic micropore tape 5cm x 5m', 120, 500],
    ['IV Cannula (24G)', 'consumable', '\uD83D\uDC89', 'Sterile IV cannula, box of 50.', 950, 200],
    ['Insulin Injection 40IU', 'pharma', '\uD83D\uDCE6', 'Rapid-acting insulin 10ml vial', 850, 100],
    ['Surgical Gloves Box', 'surgical', '\uD83D\uDCE6', 'Latex powder-free sterile 50 pairs', 750, 150],
    ['Gauze Swabs Pack', 'consumable', '\uD83D\uDCE6', 'Sterile 4x4 gauze pack of 100', 180, 600],
    ['IV Cannula 24G', 'consumable', '\uD83D\uDCE6', 'Sterile IV cannula box of 50', 950, 200],
  ];
  for (const p of rows) {
    handle.run(`INSERT INTO products (name, category, icon, description, batch_number, expire_date, price, stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [...p.slice(0, 5), '', '', ...p.slice(5)]);
  }
  console.log('Seeded ' + rows.length + ' default products');
}

async function initPg() {
  if (pool) return;
  const { Pool } = require('pg');
  const needsSsl = /(sslmode=require|sslmode=verify|ssl=true|sslmode=prefer)/i.test(DATABASE_URL);
  pool = new Pool({
    connectionString: DATABASE_URL,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    connectionTimeoutMillis: 10000,
  });
  await pool.query(`CREATE TABLE IF NOT EXISTS blob_store (
    id TEXT PRIMARY KEY,
    data BYTEA NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
  )`);
}

async function loadRemoteBlob() {
  if (!pool) return null;
  try {
    const res = await pool.query('SELECT data FROM blob_store WHERE id = $1', [BLOB_ID]);
    if (res.rows.length && res.rows[0].data) {
      const buf = res.rows[0].data;
      return Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    }
  } catch (err) {
    console.error('Failed to load DB blob from remote:', err.message);
  }
  return null;
}

async function remoteBlobExists() {
  if (!pool) return false;
  try {
    const res = await pool.query('SELECT EXISTS(SELECT 1 FROM blob_store WHERE id = $1) AS present', [BLOB_ID]);
    return !!res.rows[0] && !!res.rows[0].present;
  } catch (err) {
    console.error('Failed to check remote blob:', err.message);
    return false;
  }
}

function queueUpload(buffer) {
  uploadQueue = uploadQueue.then(async () => {
    if (!pool) return;
    try {
      await pool.query(
        `INSERT INTO blob_store (id, data, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [BLOB_ID, buffer]
      );
      dirty = false;
    } catch (err) {
      console.error('DB blob upload failed:', err.message);
      dirty = true;
    }
  });
}

function saveNow() {
  if (!db) return;
  let buffer;
  try {
    const data = db.export();
    buffer = Buffer.from(data);
  } catch (err) {
    console.error('DB export error:', err.message);
    return;
  }
  try {
    fs.writeFileSync(DB_PATH, buffer);
  } catch (err) {
    console.error('DB save error:', err.message);
  }
  if (isRemote() && pool) {
    dirty = true;
    queueUpload(buffer);
  }
}

async function doInit() {
  sql = await initSqlJs();

  let loadedFromRemote = false;

  if (isRemote()) {
    await initPg();
    const remote = await loadRemoteBlob();
    if (remote) {
      db = new sql.Database(remote);
      loadedFromRemote = true;
    } else if (fs.existsSync(DB_PATH)) {
      db = new sql.Database(fs.readFileSync(DB_PATH));
    } else {
      const exists = await remoteBlobExists();
      if (exists) {
        throw new Error('Remote DB blob exists but failed to load; aborting to avoid overwriting live data');
      }
      db = new sql.Database();
    }
  } else if (fs.existsSync(DB_PATH)) {
    db = new sql.Database(fs.readFileSync(DB_PATH));
  } else {
    db = new sql.Database();
  }

  db.run(`PRAGMA journal_mode=WAL`);
  db.run(`PRAGMA foreign_keys=ON`);

  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    phone TEXT NOT NULL,
    efda_license TEXT NOT NULL,
    role TEXT DEFAULT 'customer',
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    icon TEXT DEFAULT '📦',
    description TEXT,
    batch_number TEXT,
    expire_date TEXT,
    price REAL,
    ideal_price REAL,
    stock INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Migration: add batch_number column if missing (for existing databases)
  try {
    db.run(`ALTER TABLE products ADD COLUMN batch_number TEXT`);
  } catch (_) {} // column already exists
  // Migration: add expire_date column if missing (for existing databases)
  try {
    db.run(`ALTER TABLE products ADD COLUMN expire_date TEXT`);
  } catch (_) {} // column already exists
  // Migration: add ideal_price column if missing (for existing databases)
  try {
    db.run(`ALTER TABLE products ADD COLUMN ideal_price REAL`);
  } catch (_) {} // column already exists

  db.run(`CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ref TEXT UNIQUE NOT NULL,
    customer_name TEXT,
    customer_phone TEXT,
    items TEXT NOT NULL,
    total REAL NOT NULL,
    status TEXT DEFAULT 'pending',
    payment_method TEXT DEFAULT 'offline',
    payment_ref TEXT,
    account_number TEXT DEFAULT '',
    account_message TEXT DEFAULT '',
    customer_note TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Migration: add account_number / account_message columns if missing (for existing databases)
  try {
    db.run(`ALTER TABLE orders ADD COLUMN account_number TEXT DEFAULT ''`);
  } catch (_) {} // column already exists
  try {
    db.run(`ALTER TABLE orders ADD COLUMN account_message TEXT DEFAULT ''`);
  } catch (_) {} // column already exists
  try {
    db.run(`ALTER TABLE orders ADD COLUMN customer_note TEXT DEFAULT ''`);
  } catch (_) {} // column already exists

  db.run(`CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER,
    method TEXT NOT NULL,
    amount REAL NOT NULL,
    phone TEXT,
    ref TEXT UNIQUE,
    status TEXT DEFAULT 'pending',
    tb_transaction_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS commissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payment_ref TEXT NOT NULL,
    total_amount REAL NOT NULL,
    commission_rate REAL DEFAULT 0.01,
    commission_amount REAL NOT NULL,
    commission_phone TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS pending_products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT DEFAULT 'general',
    price REAL NOT NULL,
    stock INTEGER DEFAULT 0,
    description TEXT DEFAULT '',
    source_chat_id TEXT,
    source_message_id INTEGER,
    source_text TEXT,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS news (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT DEFAULT '',
    media TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  if (!loadedFromRemote) {
    saveNow();
  }

  if (isRemote() && !autosaveTimer) {
    autosaveTimer = setInterval(() => {
      if (dirty) saveNow();
    }, 30000);
    if (autosaveTimer.unref) autosaveTimer.unref();
  }

  return db;
}

async function getDb() {
  if (db) return db;
  if (!initPromise) {
    initPromise = doInit().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

function markDirty() {
  saveNow();
}

async function closeDb() {
  if (autosaveTimer) {
    clearInterval(autosaveTimer);
    autosaveTimer = null;
  }
  saveNow();
  await uploadQueue.catch(() => {});
  if (db) {
    try { db.close(); } catch (_) {}
    db = null;
  }
  if (pool) {
    try { await pool.end(); } catch (_) {}
    pool = null;
  }
}

module.exports = { getDb, markDirty, closeDb };
