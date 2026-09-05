const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { getDb, markDirty } = require('../db');
const { adminRequired } = require('./auth');
const smsService = require('../services/sms');

const router = express.Router();

const orderLimiter = rateLimit({
  windowMs: 60 * 1000, max: 10,
  message: { error: 'Too many orders. Try again later.' },
});

router.get('/', adminRequired, async (req, res) => {
  try {
    const db = await getDb();
    const result = db.exec(`SELECT id, ref, customer_name, customer_phone, items, total, status, payment_method, payment_ref, account_number, account_message, customer_note, created_at FROM orders ORDER BY created_at DESC`, []);
    const cols = ['id','ref','customer_name','customer_phone','items','total','status','payment_method','payment_ref','account_number','account_message','customer_note','created_at'];
    const orders = result[0] ? result[0].values.map(r => {
      const obj = {};
      r.forEach((v, i) => obj[cols[i]] = v);
      obj.items = JSON.parse(obj.items);
      return obj;
    }) : [];
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/', orderLimiter, async (req, res) => {
  try {
    const { customer_name, customer_phone, items, total, payment_method, customer_note } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Items must be a non-empty array' });
    }
    for (const item of items) {
      if (!item.id || typeof item.id !== 'number' || item.id < 1) {
        return res.status(400).json({ error: 'Each item must have a valid numeric id' });
      }
      if (!item.qty || typeof item.qty !== 'number' || item.qty < 1 || !Number.isInteger(item.qty)) {
        return res.status(400).json({ error: 'Each item must have a valid positive integer qty' });
      }
      if (item.price == null || typeof item.price !== 'number' || item.price < 0) {
        return res.status(400).json({ error: 'Each item must have a valid non-negative price' });
      }
    }
    const computedTotal = items.reduce((s, i) => s + i.price * i.qty, 0);
    const db = await getDb();
    const ref = 'OFFER-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(8).toString('hex').toUpperCase();
    db.run(`INSERT INTO orders (ref, customer_name, customer_phone, items, total, payment_method, status, customer_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [ref, customer_name || '', customer_phone || '', JSON.stringify(items), total || computedTotal, payment_method || 'offline', 'pending', customer_note || '']);

    markDirty();

    const order = {
      ref,
      customer_name: customer_name || '',
      customer_phone: customer_phone || '',
      items,
      total: total || computedTotal,
      payment_method: payment_method || 'offline',
      status: 'pending'
    };
    smsService.notifyNewOrder(order).catch(() => {});
    smsService.sendOrderConfirmation(order).catch(() => {});

    res.json({ message: 'Offer request submitted', ref });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

const VALID_STATUSES = ['pending', 'approved', 'rejected', 'paid', 'credit', 'shipped', 'delivered', 'cancelled'];

function reserveStock(db, orderId) {
  const orderRes = db.exec(`SELECT items FROM orders WHERE id=?`, [orderId]);
  if (!orderRes[0] || !orderRes[0].values[0]) return;
  const items = JSON.parse(orderRes[0].values[0][0]);
  for (const item of items) {
    db.run(`UPDATE products SET stock = MAX(0, stock - ?) WHERE id = ? AND stock >= ?`, [item.qty, item.id, item.qty]);
  }
}

router.delete('/:id', adminRequired, async (req, res) => {
  try {
    const db = await getDb();
    db.run(`DELETE FROM orders WHERE id=?`, [req.params.id]);
    if (db.getRowsModified() === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }
    markDirty();
    res.json({ message: 'Order deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/', adminRequired, async (_req, res) => {
  try {
    const db = await getDb();
    db.run(`DELETE FROM orders`);
    markDirty();
    res.json({ message: 'All orders deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Customer order tracking (no auth) - shows status + payment account once confirmed
router.get('/track/:ref', async (req, res) => {
  try {
    const db = await getDb();
    const stmt = db.prepare(`SELECT id, ref, customer_name, customer_phone, total, status, payment_method, account_number, account_message, customer_note, created_at FROM orders WHERE ref=?`);
    stmt.bind([req.params.ref]);
    if (!stmt.step()) {
      return res.status(404).json({ error: 'Order not found' });
    }
    const order = stmt.getAsObject();
    const statusRes = db.exec(`SELECT items FROM orders WHERE ref=?`, [req.params.ref]);
    if (statusRes[0] && statusRes[0].values[0]) {
      order.items = JSON.parse(statusRes[0].values[0][0]);
    } else {
      order.items = [];
    }
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Admin approves an order and sends the customer the account number to pay into
router.post('/:id/account', adminRequired, async (req, res) => {
  try {
    const { account_number, account_message } = req.body;
    if (!account_number || !String(account_number).trim()) {
      return res.status(400).json({ error: 'Account number is required' });
    }
    const db = await getDb();
    const orderRes = db.exec(`SELECT id, ref, customer_name, customer_phone, items, total, status, payment_method, payment_ref, account_number, account_message, customer_note, created_at FROM orders WHERE id=?`, [req.params.id]);
    if (!orderRes[0] || !orderRes[0].values[0]) {
      return res.status(404).json({ error: 'Order not found' });
    }
    const row = orderRes[0].values[0];
    const cols = ['id','ref','customer_name','customer_phone','items','total','status','payment_method','payment_ref','account_number','account_message','customer_note','created_at'];
    const orderObj = {};
    row.forEach((v, i) => orderObj[cols[i]] = v);

    db.run(`UPDATE orders SET status='approved', account_number=?, account_message=? WHERE id=?`,
      [String(account_number).trim(), String(account_message || '').trim(), req.params.id]);
    reserveStock(db, req.params.id);
    markDirty();

    smsService.sendAccountDetails({
      ref: orderObj.ref,
      customer_name: orderObj.customer_name,
      customer_phone: orderObj.customer_phone,
      total: orderObj.total,
      account_number,
      account_message: account_message || ''
    }).catch(() => {});

    res.json({ message: 'Order approved and account details sent' });
  } catch (err) {
    console.error('Order account error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/:id/status', adminRequired, async (req, res) => {
  try {
    const { status } = req.body;
    if (!status || !VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid status. Must be one of: ' + VALID_STATUSES.join(', ') });
    }
    const db = await getDb();
    db.run(`UPDATE orders SET status=? WHERE id=?`, [status, req.params.id]);
    if (db.getRowsModified() === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }
    if (status === 'approved') {
      reserveStock(db, req.params.id);
    }
    markDirty();
    res.json({ message: 'Status updated' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
