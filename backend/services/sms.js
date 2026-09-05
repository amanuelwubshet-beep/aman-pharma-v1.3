const https = require('https');
const { isValidEthiopianPhone } = require('../lib/validate');

const CONFIG = {
  provider: process.env.SMS_PROVIDER || 'mock',
  africasTalking: {
    username: process.env.AT_USERNAME || '',
    apiKey: process.env.AT_API_KEY || '',
    from: process.env.AT_FROM || 'AMANPHARMA'
  },
  whatsapp: {
    token: process.env.WHATSAPP_TOKEN || '',
    phoneId: process.env.WHATSAPP_PHONE_ID || '',
    from: process.env.WHATSAPP_FROM || 'Aman Pharma'
  },
  notifyPhone: process.env.SMS_NOTIFY_PHONE || '+251911309608'
};

function isConfigured() {
  if (CONFIG.provider === 'africastalking') {
    return Boolean(CONFIG.africasTalking.username && CONFIG.africasTalking.apiKey);
  }
  if (CONFIG.provider === 'whatsapp') {
    return Boolean(CONFIG.whatsapp.token && CONFIG.whatsapp.phoneId);
  }
  return false;
}

function sendViaAfricasTalking(to, message) {
  return new Promise((resolve, reject) => {
    const data = new URLSearchParams({
      username: CONFIG.africasTalking.username,
      to: to.replace(/[^0-9]/g, ''),
      message: message,
      from: CONFIG.africasTalking.from
    }).toString();

    const options = {
      hostname: 'api.africastalking.com',
      path: '/version1/messaging',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(data),
        'apiKey': CONFIG.africasTalking.apiKey,
        'Accept': 'application/json'
      }
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({ success: true, raw: JSON.parse(body) });
        } catch {
          resolve({ success: true, raw: body });
        }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function sendViaWhatsApp(to, message) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: to.replace(/[^0-9]/g, ''),
      type: 'text',
      text: { body: message }
    });

    const options = {
      hostname: 'graph.facebook.com',
      path: '/v19.0/' + CONFIG.whatsapp.phoneId + '/messages',
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + CONFIG.whatsapp.token,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          if (res.statusCode && res.statusCode >= 400) {
            return reject(new Error(JSON.stringify(parsed.error || parsed)));
          }
          resolve({ success: true, raw: parsed });
        } catch {
          resolve({ success: true, raw: body });
        }
      });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function sendSms(to, message) {
  try {
    if (CONFIG.provider === 'whatsapp' && CONFIG.whatsapp.token && CONFIG.whatsapp.phoneId) {
      return { success: true, provider: 'whatsapp', raw: (await sendViaWhatsApp(to, message)).raw };
    }
    if (CONFIG.provider === 'africastalking' && isConfigured()) {
      return { success: true, provider: 'africastalking', raw: (await sendViaAfricasTalking(to, message)).raw };
    }
    return { success: true, provider: 'mock' };
  } catch (err) {
    return { success: false, provider: CONFIG.provider, error: err.message };
  }
}

function parseItems(items) {
  if (!Array.isArray(items)) {
    try { items = JSON.parse(items); } catch { items = []; }
  }
  return (items || []).filter(i => i && typeof i.name === 'string');
}

async function notifyNewOrder(order) {
  const items = parseItems(order.items)
    .map(i => i.name + ' x' + i.qty + ' = ETB ' + (i.price * i.qty))
    .join('\n');

  const message = 'NEW ORDER - Ref: ' + order.ref + '\n'
    + 'Customer: ' + order.customer_name + '\n'
    + 'Phone: ' + order.customer_phone + '\n'
    + '---\n' + items + '\n---\n'
    + 'Total: ETB ' + order.total + '\n'
    + 'Payment: ' + order.payment_method + ' (' + (order.status || 'pending') + ')';

  return sendSms(CONFIG.notifyPhone, message);
}

async function sendCustomerReceipt(order) {
  const phone = order.customer_phone || '';
  if (!phone || !isValidEthiopianPhone(phone)) {
    return { success: false, error: 'Valid Ethiopian customer phone required' };
  }
  const items = parseItems(order.items)
    .map(i => i.name + ' x' + i.qty + ' = ETB ' + (i.price * i.qty))
    .join('\n');

  const message = 'Aman Pharma - Payment Confirmed!\n'
    + 'Ref: ' + order.ref + '\n'
    + '---\n' + items + '\n---\n'
    + 'Total: ETB ' + order.total + '\n'
    + 'Amount Paid: ETB ' + order.total + '\n\n'
    + 'Thank you for your purchase!\n'
    + 'Aman Pharma - Hawassa, Ethiopia';

  return sendSms(phone, message);
}

async function sendOrderConfirmation(order) {
  const phone = order.customer_phone || '';
  if (!phone || !isValidEthiopianPhone(phone)) {
    return { success: false, error: 'Valid Ethiopian customer phone required' };
  }
  const items = parseItems(order.items)
    .map(i => i.name + ' x' + i.qty + ' = ETB ' + (i.price * i.qty))
    .join('\n');

  const message = 'Aman Pharma - Order Received!\n'
    + 'Ref: ' + order.ref + '\n'
    + '---\n' + items + '\n---\n'
    + 'Total: ETB ' + order.total + '\n\n'
    + 'Your order has been received and accepted. We will contact you with the payment details soon.\n'
    + 'Thank you!\n'
    + 'Aman Pharma - Hawassa, Ethiopia';

  return sendSms(phone, message);
}

async function sendAccountDetails(order) {
  const phone = order.customer_phone || '';
  if (!phone || !isValidEthiopianPhone(phone)) {
    return { success: false, error: 'Valid Ethiopian customer phone required' };
  }
  const message = 'Aman Pharma - Order ' + order.ref + ' CONFIRMED!\n'
    + 'Total to pay: ETB ' + order.total + '\n\n'
    + 'Please send the payment to:\n'
    + 'Account: ' + (order.account_number || '') + '\n'
    + 'Instructions: ' + (order.account_message || 'No instructions') + '\n\n'
    + 'Reply or call us once the money is sent.\n'
    + 'Aman Pharma - Hawassa, Ethiopia';

  return sendSms(phone, message);
}

module.exports = { sendSms, notifyNewOrder, sendCustomerReceipt, sendOrderConfirmation, sendAccountDetails, isConfigured };
