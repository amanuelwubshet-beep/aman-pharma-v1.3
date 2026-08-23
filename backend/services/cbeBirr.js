const crypto = require('crypto');
const https = require('https');
const path = require('path');
const fs = require('fs');

function loadPrivateKey() {
  const keyPath = process.env.CBE_PRIVATE_KEY_PATH;
  if (keyPath && fs.existsSync(path.resolve(__dirname, keyPath))) {
    return fs.readFileSync(path.resolve(__dirname, keyPath), 'utf8');
  }
  return (process.env.CBE_PRIVATE_KEY_PEM || '').replace(/\\n/g, '\n');
}

const CONFIG = {
  clientId: process.env.CBE_CLIENT_ID || '',
  clientSecret: process.env.CBE_CLIENT_SECRET || '',
  merchantId: process.env.CBE_MERCHANT_ID || '',
  merchantName: process.env.CBE_MERCHANT_NAME || 'Aman Pharma',
  privateKeyPEM: loadPrivateKey(),
  publicKey: (process.env.CBE_PUBLIC_KEY || '').replace(/\\n/g, '\n'),
  baseUrl: process.env.CBE_BASE_URL || 'https://cbe-gateway.cbe.com.et',
  notifyUrl: process.env.CBE_NOTIFY_URL || 'http://localhost:3001/api/payments/cbe-birr/callback',
  returnUrl: process.env.CBE_RETURN_URL || 'http://localhost:3001/store.html?payment=done'
};

function isConfigured() {
  return !!(CONFIG.clientId && CONFIG.clientSecret && CONFIG.merchantId && CONFIG.privateKeyPEM);
}

function httpsPost(url, headers, body) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const data = JSON.stringify(body);
    const options = {
      hostname: urlObj.hostname,
      port: 443,
      path: urlObj.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
        ...headers
      },
      rejectUnauthorized: true
    };
    const req = https.request(options, (res) => {
      let responseData = '';
      res.on('data', chunk => responseData += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(responseData) });
        } catch (e) {
          resolve({ status: res.statusCode, data: responseData });
        }
      });
    });
    req.setTimeout(10000, () => { req.destroy(); reject(new Error('CBE Birr API timeout')); });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function signWithRsaPss(data) {
  if (!CONFIG.privateKeyPEM) return '';
  const key = crypto.createPrivateKey(CONFIG.privateKeyPEM);
  const signature = crypto.sign('sha256', Buffer.from(data), {
    key,
    padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
    saltLength: 32
  });
  return signature.toString('base64');
}

function signPayload(payload) {
  const fields = Object.keys(payload).filter(k => payload[k] != null && k !== 'sign').sort();
  const canonical = fields.map(k => k + '=' + payload[k]).join('&');
  return signWithRsaPss(canonical);
}

async function getAccessToken() {
  const formBody = Object.entries({
    grant_type: 'client_credentials',
    client_id: CONFIG.clientId,
    client_secret: CONFIG.clientSecret
  }).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
  const urlObj = new URL(CONFIG.baseUrl);
  const data = formBody;
  return new Promise((resolve, reject) => {
    const options = {
      hostname: urlObj.hostname,
      port: 443,
      path: '/api/v1/oauth/token',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(data)
      },
      rejectUnauthorized: true
    };
    const req = https.request(options, (res) => {
      let responseData = '';
      res.on('data', chunk => responseData += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(responseData);
          if (parsed.access_token) resolve(parsed.access_token);
          else reject(new Error('CBE Birr token request failed'));
        } catch (e) {
          reject(new Error('CBE Birr token request failed'));
        }
      });
    });
    req.setTimeout(10000, () => { req.destroy(); reject(new Error('CBE Birr API timeout')); });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function createCheckoutSession({ amount, customerName }) {
  const accessToken = await getAccessToken();
  const payload = {
    merchant_id: CONFIG.merchantId,
    merchant_name: CONFIG.merchantName,
    amount: String(Math.round(amount * 100) / 100),
    currency: 'ETB',
    customer_name: customerName || 'Store Customer',
    notify_url: CONFIG.notifyUrl,
    return_url: CONFIG.returnUrl,
    nonce: crypto.randomBytes(16).toString('hex'),
    timestamp: String(Math.floor(Date.now() / 1000))
  };
  payload.sign = signPayload(payload);
  const res = await httpsPost(CONFIG.baseUrl + '/api/v1/tokenized/checkout', {
    'Authorization': 'Bearer ' + accessToken
  }, payload);
  if (res.status !== 200 || !res.data.checkout_url) {
    throw new Error('CBE Birr checkout request failed');
  }
  return res.data;
}

function verifyNotification(notificationData) {
  try {
    const sign = notificationData.sign;
    if (!sign) return false;
    const verifyObj = { ...notificationData };
    delete verifyObj.sign;
    const fields = Object.keys(verifyObj).filter(k => verifyObj[k] != null).sort();
    const canonical = fields.map(k => k + '=' + verifyObj[k]).join('&');
    const signature = Buffer.from(sign, 'base64');
    const key = crypto.createPublicKey(CONFIG.publicKey);
    return crypto.verify('sha256', Buffer.from(canonical), {
      key,
      padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
      saltLength: 32
    }, signature);
  } catch (err) {
    return false;
  }
}

function generateRef() {
  return 'CB-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(8).toString('hex').toUpperCase();
}

async function initiatePayment({ orderRef, amount, phone, customerName }) {
  if (!isConfigured()) {
    return {
      success: true,
      ref: orderRef || generateRef(),
      toPayUrl: null,
      mode: 'mock',
      message: 'Payment request sent. Check your phone to confirm via CBE Birr PIN.'
    };
  }

  try {
    const checkout = await createCheckoutSession({ amount, customerName });
    return {
      success: true,
      ref: orderRef || generateRef(),
      toPayUrl: checkout.checkout_url,
      mode: 'live',
      message: 'Redirecting to CBE Birr...'
    };
  } catch (err) {
    return {
      success: false,
      error: err.message || 'CBE Birr API error'
    };
  }
}

async function checkPaymentStatus(ref, db) {
  if (!isConfigured()) {
    const stmt = db.prepare(`SELECT status, tb_transaction_id, amount FROM payments WHERE ref=?`);
    stmt.bind([ref]);
    if (!stmt.step()) return null;
    return stmt.getAsObject();
  }
  try {
    const stmt = db.prepare(`SELECT * FROM payments WHERE ref=?`);
    stmt.bind([ref]);
    if (!stmt.step()) return null;
    return stmt.getAsObject();
  } catch (err) {
    return null;
  }
}

module.exports = {
  isConfigured,
  initiatePayment,
  checkPaymentStatus,
  verifyNotification,
  generateRef,
  getAccessToken,
  signPayload
};
