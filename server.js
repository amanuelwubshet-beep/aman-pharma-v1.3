const express = require('express');
const path = require('path');
const crypto = require('crypto');
const XLSX = require('xlsx');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'Wubshet';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'wubshetbezu@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// Excel files are sent as base64 inside JSON, so allow a larger body than the default.
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// In-memory data store
const store = {
  users: [
    { id: 1, name: ADMIN_USERNAME, email: ADMIN_EMAIL, password: hashPassword(ADMIN_PASSWORD), role: 'admin', joined: '2024-01-01' },
    { id: 2, name: 'Aman', email: 'aman@amanpharma.com', password: hashPassword('user123'), role: 'user', joined: '2024-06-15' },
    { id: 3, name: 'Selam Tesfaye', email: 'selam@gmail.com', password: hashPassword('user123'), role: 'user', joined: '2025-01-10' }
  ],
  products: [
    { id: 1, name: 'Amoxicillin 500mg', category: 'antibiotics', price: 250, originalPrice: 320, stock: 150, description: 'Broad-spectrum antibiotic for bacterial infections', badge: 'Popular', icon: '💊' },
    { id: 2, name: 'Paracetamol 650mg', category: 'pain-relief', price: 80, originalPrice: 100, stock: 500, description: 'Effective fever reducer and pain reliever', badge: 'Best Seller', icon: '💊' },
    { id: 3, name: 'Vitamin D3 1000IU', category: 'supplements', price: 350, originalPrice: 450, stock: 200, description: 'Essential vitamin for bone health and immunity', badge: 'New', icon: '🌿' },
    { id: 4, name: 'Cetirizine 10mg', category: 'allergy', price: 120, originalPrice: 150, stock: 300, description: '24-hour antihistamine for allergy relief', badge: '', icon: '🤧' },
    { id: 5, name: 'Omeprazole 20mg', category: 'gastro', price: 180, originalPrice: 220, stock: 180, description: 'Proton pump inhibitor for acid reflux', badge: '', icon: '🫁' },
    { id: 6, name: 'Metformin 500mg', category: 'diabetes', price: 150, originalPrice: 200, stock: 250, description: 'First-line medication for type 2 diabetes', badge: 'Essential', icon: '💉' },
    { id: 7, name: 'Multivitamin Complex', category: 'supplements', price: 450, originalPrice: 550, stock: 120, description: 'Complete daily nutrition with 25+ vitamins', badge: 'Premium', icon: '🌟' },
    { id: 8, name: 'Ibuprofen 400mg', category: 'pain-relief', price: 90, originalPrice: 120, stock: 400, description: 'Anti-inflammatory pain relief', badge: '', icon: '💊' },
    { id: 9, name: 'Azithromycin 250mg', category: 'antibiotics', price: 280, originalPrice: 350, stock: 100, description: 'Macrolide antibiotic for respiratory infections', badge: '', icon: '💊' },
    { id: 10, name: 'Calcium + Magnesium', category: 'supplements', price: 320, originalPrice: 400, stock: 170, description: 'Bone and muscle support formula', badge: '', icon: '🦴' },
    { id: 11, name: 'Cough Syrup AF', category: 'cold-flu', price: 140, originalPrice: 180, stock: 220, description: 'Fast-acting cough and cold relief', badge: 'Popular', icon: '🫗' },
    { id: 12, name: 'Pantoprazole 40mg', category: 'gastro', price: 200, originalPrice: 260, stock: 160, description: 'Gastric acid reducer for GERD treatment', badge: '', icon: '🫁' },
    { id: 13, name: 'Losartan 50mg', category: 'cardio', price: 190, originalPrice: 240, stock: 140, description: 'Blood pressure management medication', badge: 'Essential', icon: '❤️' },
    { id: 14, name: 'Atorvastatin 10mg', category: 'cardio', price: 220, originalPrice: 280, stock: 130, description: 'Cholesterol management tablet', badge: '', icon: '❤️' },
    { id: 15, name: 'Zinc 50mg', category: 'supplements', price: 180, originalPrice: 230, stock: 250, description: 'Immune system booster', badge: '', icon: '🛡️' },
    { id: 16, name: 'Panadol 650', category: 'pain-relief', price: 30, originalPrice: 40, stock: 1000, description: 'Ethiopia\'s trusted paracetamol brand', badge: 'Best Seller', icon: '💊' },
    { id: 17, name: 'ORS Sachets x20', category: 'cold-flu', price: 60, originalPrice: 80, stock: 500, description: 'Oral rehydration salts for dehydration', badge: '', icon: '🧂' },
    { id: 18, name: 'Insulin Glargine', category: 'diabetes', price: 850, originalPrice: 1100, stock: 50, description: 'Long-acting insulin for diabetes management', badge: 'Premium', icon: '💉' }
  ],
  orders: [
    { id: 1001, userId: 2, items: [{ productId: 1, qty: 2 }, { productId: 3, qty: 1 }], total: 850, status: 'delivered', date: '2025-12-01', address: 'Bole Road, Addis Ababa' },
    { id: 1002, userId: 3, items: [{ productId: 2, qty: 5 }], total: 400, status: 'shipped', date: '2026-01-15', address: 'Kazanchis, Addis Ababa' },
    { id: 1003, userId: 2, items: [{ productId: 7, qty: 1 }, { productId: 15, qty: 2 }], total: 810, status: 'processing', date: '2026-02-10', address: 'Bole Road, Addis Ababa' }
  ],
  messages: [
    { id: 1, name: 'Dawit Bekele', email: 'dawit@gmail.com', phone: '0912345678', subject: 'Bulk Order Inquiry', message: 'Looking to place a bulk order for our hospital.', date: '2026-01-20', read: false },
    { id: 2, name: 'Dr. Kebede', email: 'kebede@clinic.com', phone: '0911567890', subject: 'Partnership', message: 'Interested in becoming a distributor.', date: '2026-02-05', read: true }
  ],
  newsletters: [
    { email: 'sub1@gmail.com', date: '2026-01-01' },
    { email: 'sub2@yahoo.com', date: '2026-02-14' }
  ],
  news: [
    { id: 1, title: 'Delivery now reaching more cities across Ethiopia', category: 'Announcement', date: '2026-04-10', icon: '🚚', tone: 'blue', mediaUrl: '', mediaType: '', summary: 'We’ve expanded our delivery network so more communities can access genuine, EFDA-certified medicines right at their doorstep. Our team is working to bring fast, reliable service to even more locations.' },
    { id: 2, title: 'How to store your medicines safely at home', category: 'Health tip', date: '2026-03-28', icon: '🩺', tone: 'green', mediaUrl: '', mediaType: '', summary: 'Keep medicines in a cool, dry place away from direct sunlight. Always store them out of children’s reach, check expiry dates regularly, and keep medicines in their original packaging for safety.' },
    { id: 3, title: 'New wellness and supplement products now in stock', category: 'New arrivals', date: '2026-03-15', icon: '🌿', tone: 'warm', mediaUrl: '', mediaType: '', summary: 'Explore our latest range of vitamins and wellness essentials, carefully selected to support your everyday health. Visit our store to see what’s new and find the right supplements for you.' },
    { id: 4, title: 'Why completing your antibiotic course matters', category: 'Health tip', date: '2026-02-20', icon: '💊', tone: 'green', mediaUrl: '', mediaType: '', summary: 'Even when you start feeling better, finishing your prescribed antibiotic course helps fully treat the infection and prevents antibiotic resistance. Always follow your pharmacist’s or doctor’s advice.' },
    { id: 5, title: 'Supporting local clinics with reliable supply', category: 'Community', date: '2026-02-05', icon: '🤝', tone: 'blue', mediaUrl: '', mediaType: '', summary: 'Aman Pharma continues to partner with healthcare providers across Hawassa and beyond, ensuring clinics and pharmacies have access to quality medicines when they need them most.' },
    { id: 6, title: 'Easy ordering through our online store', category: 'Service update', date: '2026-01-18', icon: '📦', tone: 'warm', mediaUrl: '', mediaType: '', summary: 'You can now browse products, place orders, and get medicines delivered with ease. Use code WELCOME10 on your first order for 10% off.' }
  ],
  nextUserId: 4,
  nextOrderId: 1004,
  nextMsgId: 3,
  nextNewsId: 7
};

function hashPassword(pw) {
  return crypto.createHash('sha256').update(pw).digest('hex');
}

// Simple token store
const tokens = {};

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token || !tokens[token]) return res.status(401).json({ error: 'Unauthorized' });
  req.user = tokens[token];
  next();
}

function adminMiddleware(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  next();
}

// ============ AUTH ROUTES ============
app.post('/api/auth/register', (req, res) => {
  const { name, email, password, phone } = req.body;
  if (!name || !email || !password) return res.status(400).json({ error: 'All fields required' });
  if (store.users.find(u => u.email === email)) return res.status(400).json({ error: 'Email already registered' });
  const user = { id: store.nextUserId++, name, email, phone: phone || '', password: hashPassword(password), role: 'user', joined: new Date().toISOString().split('T')[0] };
  store.users.push(user);
  const token = generateToken();
  tokens[token] = { id: user.id, name: user.name, email: user.email, role: user.role };
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  const user = store.users.find(u => u.email === email && u.password === hashPassword(password));
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });
  const token = generateToken();
  tokens[token] = { id: user.id, name: user.name, email: user.email, role: user.role };
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});

app.get('/api/auth/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

app.post('/api/auth/logout', authMiddleware, (req, res) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  delete tokens[token];
  res.json({ message: 'Logged out' });
});

// ============ PRODUCT ROUTES ============
app.get('/api/products', (req, res) => {
  let products = [...store.products];
  const { category, search, sort } = req.query;
  if (category && category !== 'all') products = products.filter(p => p.category === category);
  if (search) {
    const q = search.toLowerCase();
    products = products.filter(p => p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q));
  }
  if (sort === 'price-low') products.sort((a, b) => a.price - b.price);
  if (sort === 'price-high') products.sort((a, b) => b.price - a.price);
  if (sort === 'name') products.sort((a, b) => a.name.localeCompare(b.name));
  res.json({ products });
});

app.get('/api/products/:id', (req, res) => {
  const product = store.products.find(p => p.id === parseInt(req.params.id));
  if (!product) return res.status(404).json({ error: 'Product not found' });
  res.json({ product });
});

// ============ CART ROUTES ============
app.get('/api/cart', authMiddleware, (req, res) => {
  const user = store.users.find(u => u.id === req.user.id);
  res.json({ cart: user.cart || [] });
});

app.post('/api/cart/add', authMiddleware, (req, res) => {
  const { productId, qty } = req.body;
  const user = store.users.find(u => u.id === req.user.id);
  if (!user.cart) user.cart = [];
  const existing = user.cart.find(c => c.productId === productId);
  if (existing) {
    existing.qty += qty || 1;
  } else {
    user.cart.push({ productId, qty: qty || 1 });
  }
  res.json({ cart: user.cart });
});

app.put('/api/cart/update', authMiddleware, (req, res) => {
  const { productId, qty } = req.body;
  const user = store.users.find(u => u.id === req.user.id);
  if (!user.cart) user.cart = [];
  if (qty <= 0) {
    user.cart = user.cart.filter(c => c.productId !== productId);
  } else {
    const item = user.cart.find(c => c.productId === productId);
    if (item) item.qty = qty;
  }
  res.json({ cart: user.cart });
});

app.delete('/api/cart/remove/:productId', authMiddleware, (req, res) => {
  const user = store.users.find(u => u.id === req.user.id);
  if (!user.cart) user.cart = [];
  user.cart = user.cart.filter(c => c.productId !== parseInt(req.params.productId));
  res.json({ cart: user.cart });
});

// ============ ORDER ROUTES ============
app.post('/api/orders', authMiddleware, (req, res) => {
  const { address, paymentMethod } = req.body;
  const user = store.users.find(u => u.id === req.user.id);
  if (!user.cart || user.cart.length === 0) return res.status(400).json({ error: 'Cart is empty' });
  let total = 0;
  user.cart.forEach(ci => {
    const prod = store.products.find(p => p.id === ci.productId);
    if (prod) total += prod.price * ci.qty;
  });
  const order = {
    id: store.nextOrderId++,
    userId: req.user.id,
    items: [...user.cart],
    total,
    status: 'processing',
    date: new Date().toISOString().split('T')[0],
    address: address || 'Not provided',
    paymentMethod: paymentMethod || 'cod'
  };
  store.orders.push(order);
  user.cart = [];
  res.json({ order });
});

app.get('/api/orders', authMiddleware, (req, res) => {
  let orders;
  if (req.user.role === 'admin') {
    orders = store.orders;
  } else {
    orders = store.orders.filter(o => o.userId === req.user.id);
  }
  res.json({ orders });
});

// ============ ADMIN ROUTES ============
app.get('/api/admin/stats', authMiddleware, adminMiddleware, (req, res) => {
  const totalRevenue = store.orders.reduce((s, o) => s + o.total, 0);
  res.json({
    totalUsers: store.users.filter(u => u.role === 'user').length,
    totalProducts: store.products.length,
    totalOrders: store.orders.length,
    totalRevenue,
    unreadMessages: store.messages.filter(m => !m.read).length,
    pendingOrders: store.orders.filter(o => o.status === 'processing').length
  });
});

app.get('/api/admin/users', authMiddleware, adminMiddleware, (req, res) => {
  const users = store.users.map(({ password, ...u }) => u);
  res.json({ users });
});

app.put('/api/admin/users/:id', authMiddleware, adminMiddleware, (req, res) => {
  const user = store.users.find(u => u.id === parseInt(req.params.id));
  if (!user) return res.status(404).json({ error: 'User not found' });
  const { name, email, role } = req.body;
  if (name) user.name = name;
  if (email) user.email = email;
  if (role) user.role = role;
  res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});

app.delete('/api/admin/users/:id', authMiddleware, adminMiddleware, (req, res) => {
  store.users = store.users.filter(u => u.id !== parseInt(req.params.id));
  res.json({ message: 'User deleted' });
});

function nextProductId() {
  return store.products.reduce((m, p) => Math.max(m, Number(p.id) || 0), 0) + 1;
}

app.post('/api/admin/products', authMiddleware, adminMiddleware, (req, res) => {
  const { name, category, price, originalPrice, stock, description, badge, icon } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
  if (!category || !PRODUCT_CATEGORIES.has(String(category).trim())) return res.status(400).json({ error: `unknown category "${category || ''}"` });
  const priceNum = Number(price);
  const stockNum = Number(stock);
  const hasOriginal = originalPrice !== undefined && originalPrice !== null && originalPrice !== '';
  const originalNum = hasOriginal ? Number(originalPrice) : priceNum;
  if (!Number.isFinite(priceNum) || priceNum < 0) return res.status(400).json({ error: 'price must be a number, 0 or more' });
  if (!Number.isInteger(stockNum) || stockNum < 0) return res.status(400).json({ error: 'stock must be a whole number, 0 or more' });
  if (hasOriginal && (!Number.isFinite(originalNum) || originalNum < 0)) return res.status(400).json({ error: 'original price must be a number, 0 or more' });
  const product = {
    id: nextProductId(),
    name: String(name).trim(),
    category: String(category).trim(),
    price: priceNum,
    originalPrice: originalNum,
    stock: stockNum,
    description: String(description ?? '').trim(),
    badge: String(badge ?? '').trim(),
    icon: String(icon ?? '').trim() || '💊'
  };
  store.products.push(product);
  res.json({ product });
});

const PRODUCT_CATEGORIES = new Set(['antibiotics', 'pain-relief', 'supplements', 'allergy', 'gastro', 'diabetes', 'cardio', 'cold-flu']);
const MAX_BULK = Infinity;

/**
 * Check each product row on its own and save the valid ones.
 * `rowNumbers[i]` is the row number shown to the user for items[i]
 * (the spreadsheet row for Excel, or the position for pasted lists).
 */
function addProductRows(items, rowNumbers) {
  let nextId = Math.max(0, ...store.products.map(p => p.id)) + 1;
  const created = [];
  const errors = [];

  items.forEach((raw, i) => {
    const row = rowNumbers[i];
    const name = String(raw?.name ?? '').trim();
    const category = String(raw?.category ?? '').trim();
    const price = Number(raw?.price);
    const stock = Number(raw?.stock);
    const hasOriginal = raw?.originalPrice !== undefined && raw?.originalPrice !== null && raw?.originalPrice !== '';
    const originalPrice = hasOriginal ? Number(raw.originalPrice) : price;

    const problems = [];
    if (!name) problems.push('name is required');
    if (!PRODUCT_CATEGORIES.has(category)) problems.push(`unknown category "${category}"`);
    if (raw?.price === undefined || raw?.price === '' || !Number.isFinite(price) || price < 0) problems.push('price must be a number, 0 or more');
    if (raw?.stock === undefined || raw?.stock === '' || !Number.isInteger(stock) || stock < 0) problems.push('stock must be a whole number, 0 or more');
    if (hasOriginal && (!Number.isFinite(originalPrice) || originalPrice < 0)) problems.push('original price must be a number, 0 or more');

    if (problems.length) {
      errors.push({ row, name, problems });
      return;
    }
    created.push({
      id: nextId++,
      name,
      category,
      price,
      originalPrice,
      stock,
      description: String(raw.description ?? '').trim(),
      badge: String(raw.badge ?? '').trim(),
      icon: String(raw.icon ?? '').trim() || '💊',
    });
  });

  store.products.push(...created);
  return { created: created.length, errors };
}

// Bulk add (pasted or typed list). Body: { products: [{ name, category, price, originalPrice?, stock, description?, badge?, icon? }, ...] }
app.post('/api/admin/products/bulk', authMiddleware, adminMiddleware, (req, res) => {
  const items = Array.isArray(req.body?.products) ? req.body.products : null;
  if (!items) return res.status(400).json({ error: 'Send { "products": [ ... ] }' });
  if (items.length === 0) return res.status(400).json({ error: 'No products to add' });
  if (items.length > MAX_BULK) return res.status(400).json({ error: `Add at most ${MAX_BULK} products at a time` });
  res.json(addProductRows(items, items.map((_, i) => i + 1)));
});

// Column headings are matched loosely: "Original Price", "original_price" and "originalprice" all work.
function normalizeExcelRow(row) {
  const pick = (...keys) => {
    for (const header of Object.keys(row)) {
      const k = header.toLowerCase().replace(/[\s_-]/g, '');
      if (keys.includes(k)) return row[header];
    }
    return undefined;
  };
  return {
    name: pick('name', 'productname'),
    category: pick('category'),
    price: pick('price'),
    originalPrice: pick('originalprice'),
    stock: pick('stock', 'quantity'),
    badge: pick('badge'),
    description: pick('description'),
    icon: pick('icon'),
  };
}

// Excel import. Body: { file: "<base64 of an .xlsx file>" }. The first sheet's first row holds the headings.
app.post('/api/admin/products/import-xlsx', authMiddleware, adminMiddleware, (req, res) => {
  const b64 = req.body?.file;
  if (typeof b64 !== 'string' || b64.length === 0) return res.status(400).json({ error: 'No Excel file was received.' });

  let rows;
  try {
    const workbook = XLSX.read(Buffer.from(b64, 'base64'), { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet) return res.status(400).json({ error: 'The workbook has no sheets.' });
    rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: true });
  } catch {
    return res.status(400).json({ error: 'That file could not be read. Save it as .xlsx and try again.' });
  }

  // Skip blank lines, but keep each row's spreadsheet number (row 1 is the heading row).
  const filled = rows
    .map((row, i) => ({ row, number: i + 2 }))
    .filter(({ row }) => Object.values(row).some(v => String(v).trim() !== ''));

  if (filled.length === 0) return res.status(400).json({ error: 'The first sheet has no product rows under the headings.' });
  if (filled.length > MAX_BULK) return res.status(400).json({ error: `Import at most ${MAX_BULK} products at a time` });

  res.json(addProductRows(
    filled.map(({ row }) => normalizeExcelRow(row)),
    filled.map(({ number }) => number),
  ));
});

// Blank template to fill in, with a sheet listing the allowed categories.
app.get('/api/admin/products/template', authMiddleware, adminMiddleware, (req, res) => {
  const headings = ['name', 'category', 'price', 'original price', 'stock', 'badge', 'description'];
  const example = ['Amoxicillin 250mg', 'antibiotics', 210, 250, 100, 'Popular', 'Broad-spectrum antibiotic'];

  const products = XLSX.utils.aoa_to_sheet([headings, example]);
  products['!cols'] = headings.map(h => ({ wch: Math.max(14, h.length + 4) }));

  const categories = XLSX.utils.aoa_to_sheet([['category'], ...[...PRODUCT_CATEGORIES].map(c => [c])]);
  categories['!cols'] = [{ wch: 16 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, products, 'Products');
  XLSX.utils.book_append_sheet(workbook, categories, 'Categories');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="aman-pharma-products-template.xlsx"');
  res.send(buffer);
});

// Bulk delete. Body: { ids: [1, 2, 3] }
app.post('/api/admin/products/bulk-delete', authMiddleware, adminMiddleware, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : null;
  if (!ids) return res.status(400).json({ error: 'Send { "ids": [ ... ] }' });
  const drop = new Set(ids);
  const before = store.products.length;
  store.products = store.products.filter(p => !drop.has(p.id));
  res.json({ deleted: before - store.products.length });
});

app.put('/api/admin/products/:id', authMiddleware, adminMiddleware, (req, res) => {
  const product = store.products.find(p => p.id === parseInt(req.params.id));
  if (!product) return res.status(404).json({ error: 'Product not found' });
  Object.assign(product, req.body);
  res.json({ product });
});

app.delete('/api/admin/products/:id', authMiddleware, adminMiddleware, (req, res) => {
  store.products = store.products.filter(p => p.id !== parseInt(req.params.id));
  res.json({ message: 'Product deleted' });
});

app.put('/api/admin/orders/:id', authMiddleware, adminMiddleware, (req, res) => {
  const order = store.orders.find(o => o.id === parseInt(req.params.id));
  if (!order) return res.status(404).json({ error: 'Order not found' });
  order.status = req.body.status || order.status;
  res.json({ order });
});

app.get('/api/admin/messages', authMiddleware, adminMiddleware, (req, res) => {
  res.json({ messages: store.messages });
});

app.put('/api/admin/messages/:id/read', authMiddleware, adminMiddleware, (req, res) => {
  const msg = store.messages.find(m => m.id === parseInt(req.params.id));
  if (msg) msg.read = true;
  res.json({ message: 'Marked as read' });
});

app.delete('/api/admin/messages/:id', authMiddleware, adminMiddleware, (req, res) => {
  store.messages = store.messages.filter(m => m.id !== parseInt(req.params.id));
  res.json({ message: 'Deleted' });
});

// ============ CONTACT / NEWSLETTER ============
app.post('/api/contact', (req, res) => {
  const { name, email, phone, subject, message } = req.body;
  if (!name || !email || !message) return res.status(400).json({ error: 'Name, email and message required' });
  store.messages.push({ id: store.nextMsgId++, name, email, phone: phone || '', subject: subject || '', message, date: new Date().toISOString().split('T')[0], read: false });
  res.json({ message: 'Message sent successfully' });
});

app.post('/api/newsletter', (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: 'Email required' });
  if (store.newsletters.find(n => n.email === email)) return res.status(400).json({ error: 'Already subscribed' });
  store.newsletters.push({ email, date: new Date().toISOString().split('T')[0] });
  res.json({ message: 'Subscribed successfully' });
});

// ============ NEWS ROUTES ============
app.get('/api/news', (req, res) => {
  const news = [...store.news].sort((a, b) => new Date(b.date) - new Date(a.date));
  const limit = Math.max(0, parseInt(req.query.limit, 10) || 0);
  res.json({ news: limit ? news.slice(0, limit) : news });
});

app.post('/api/admin/news', authMiddleware, adminMiddleware, (req, res) => {
  const { title, category, date, icon, tone, summary, mediaUrl, mediaType } = req.body;
  if (!title || !summary) return res.status(400).json({ error: 'Title and summary are required' });
  const safeMediaType = ['image', 'video', ''].includes(mediaType) ? mediaType : '';
  const item = {
    id: store.nextNewsId++,
    title: String(title).trim(),
    category: String(category || 'Announcement').trim(),
    date: String(date || new Date().toISOString().split('T')[0]).trim(),
    icon: String(icon || '📰').trim(),
    tone: ['green', 'blue', 'warm'].includes(tone) ? tone : 'blue',
    summary: String(summary).trim(),
    mediaUrl: String(mediaUrl || '').trim(),
    mediaType: safeMediaType
  };
  store.news.push(item);
  res.json({ news: item });
});

app.put('/api/admin/news/:id', authMiddleware, adminMiddleware, (req, res) => {
  const item = store.news.find(n => n.id === parseInt(req.params.id, 10));
  if (!item) return res.status(404).json({ error: 'News not found' });
  const { title, category, date, icon, tone, summary, mediaUrl, mediaType } = req.body;
  if (title !== undefined) item.title = String(title).trim();
  if (category !== undefined) item.category = String(category).trim();
  if (date !== undefined) item.date = String(date).trim();
  if (icon !== undefined) item.icon = String(icon).trim();
  if (tone !== undefined && ['green', 'blue', 'warm'].includes(tone)) item.tone = tone;
  if (summary !== undefined) item.summary = String(summary).trim();
  if (mediaUrl !== undefined) item.mediaUrl = String(mediaUrl).trim();
  if (mediaType !== undefined && ['image', 'video', ''].includes(mediaType)) item.mediaType = mediaType;
  res.json({ news: item });
});

app.delete('/api/admin/news/:id', authMiddleware, adminMiddleware, (req, res) => {
  const idx = store.news.findIndex(n => n.id === parseInt(req.params.id, 10));
  if (idx === -1) return res.status(404).json({ error: 'News not found' });
  store.news.splice(idx, 1);
  res.json({ message: 'News deleted' });
});

// ============ PAGE ROUTES ============
const pages = ['index', 'about', 'products', 'contact', 'store', 'cart', 'auth', 'admin', 'news'];
const routes = { '/': 'index.html', '/about': 'about.html', '/products': 'products.html', '/contact': 'contact.html', '/store': 'store.html', '/cart': 'cart.html', '/auth': 'auth.html', '/admin': 'admin.html', '/news': 'news.html' };

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok', service: 'aman-pharma-v1.4', uptime: Math.floor(process.uptime()) });
});

Object.entries(routes).forEach(([route, file]) => {
  app.get(route, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', file));
  });
});

// SPA/static fallback: unknown non-API GETs serve index.html; unknown API routes 404 JSON.
app.use((req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'Not found' });
  }
  if (req.method === 'GET') {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  return res.status(404).json({ error: 'Not found' });
});

// Centralized error handler (bad JSON, thrown errors, etc.) — keep deploys alive and return JSON.
app.use((err, req, res, _next) => {
  console.error('Unhandled error:', err && err.stack ? err.stack : err);
  if (res.headersSent) return;
  const status = Number(err && err.status) || Number(err && err.statusCode) || 500;
  const safeStatus = status >= 400 && status < 600 ? status : 500;
  res.status(safeStatus).json({ error: safeStatus === 500 ? 'Internal server error' : (err.message || 'Error') });
});

const server = app.listen(PORT, () => {
  console.log(`Aman Pharma v1.4 running on http://localhost:${PORT}`);
});

// Fail fast with a clear message instead of an unhandled 'error' event (e.g. EADDRINUSE).
server.on('error', (err) => {
  console.error(`Server failed to start on port ${PORT}:`, err && err.message ? err.message : err);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});
