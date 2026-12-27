const { Cashfree, CFEnvironment } = require('cashfree-pg');

const CASHFREE_CREATE_TIMEOUT_MS = 6500;
const CASHFREE_FETCH_TIMEOUT_MS = 5000;

let cachedClient = null;
let cachedClientKey = null;

function withTimeout(promise, ms, label) {
  let timer;
  Promise.resolve(promise).catch(() => {});
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

/**
 * Cashfree Payment Gateway Service (Singleton Client)
 * Handles order creation, payment status polling, refunds, and webhook verification.
 */
function getCashfreeClient() {
  const appId = (process.env.CASHFREE_APP_ID || '').trim();
  const secretKey = (process.env.CASHFREE_SECRET_KEY || '').trim();
  const envName = (process.env.CASHFREE_ENVIRONMENT || 'PRODUCTION').toUpperCase();
  const isProduction = envName === 'PRODUCTION';
  const environment = isProduction ? CFEnvironment.PRODUCTION : CFEnvironment.SANDBOX;

  if (!appId || !secretKey) {
    return null;
  }

  const key = `${envName}:${appId}:${secretKey}`;
  if (cachedClient && cachedClientKey === key) {
    return cachedClient;
  }

  cachedClient = new Cashfree(environment, appId, secretKey);
  cachedClientKey = key;
  return cachedClient;
}

function isConfigured() {
  return Boolean((process.env.CASHFREE_APP_ID || '').trim() && (process.env.CASHFREE_SECRET_KEY || '').trim());
}

/**
 * Create a new payment order with Cashfree PG
 */
async function createPaymentOrder({
  orderId,
  orderAmount,
  amount,
  customerId,
  customerName,
  customerEmail,
  customerPhone,
  returnUrl,
  notifyUrl,
  orderNote
}) {
  const client = getCashfreeClient();
  if (!client) {
    throw new Error('Cashfree credentials are not configured in environment');
  }

  const resolvedAmount = Number(orderAmount ?? amount);
  if (!Number.isFinite(resolvedAmount) || resolvedAmount <= 0) {
    const err = new Error('Order amount must be a positive number greater than 0.');
    err.statusCode = 400;
    throw err;
  }

  // Format phone: remove any spaces, dashes, +91 if present
  let cleanPhone = (customerPhone || '9999999999').replace(/[^0-9]/g, '');
  if (cleanPhone.length > 10 && cleanPhone.startsWith('91')) {
    cleanPhone = cleanPhone.slice(2);
  }
  if (cleanPhone.length !== 10) {
    cleanPhone = '9999999999';
  }

  const cleanEmail =
    customerEmail && customerEmail.includes('@') ? customerEmail.trim() : 'care@unfoldinn.com';

  const orderMeta = {
    return_url:
      returnUrl || `${process.env.FRONTEND_URL || 'https://www.unfoldinn.com'}/book/status?order_id={order_id}`,
    payment_methods: 'cc,dc,upi,nb,app'
  };

  const isProduction = (process.env.CASHFREE_ENVIRONMENT || 'PRODUCTION').toUpperCase() === 'PRODUCTION';
  let resolvedNotify = notifyUrl;
  if (!resolvedNotify && process.env.BACKEND_URL && process.env.BACKEND_URL.startsWith('https://')) {
    resolvedNotify = `${process.env.BACKEND_URL.replace(/\/+$/, '')}/api/payment/webhook`;
  } else if (!resolvedNotify && isProduction) {
    throw new Error('BACKEND_URL (https) must be configured in production for Cashfree webhook delivery.');
  }

  if (resolvedNotify && resolvedNotify.startsWith('https://')) {
    orderMeta.notify_url = resolvedNotify;
  }

  const orderRequest = {
    order_id: String(orderId),
    order_amount: resolvedAmount,
    order_currency: 'INR',
    customer_details: {
      customer_id: String(customerId || `CUST_${Date.now()}`),
      customer_name: (customerName || 'Unfoldinn Guest').trim(),
      customer_email: cleanEmail,
      customer_phone: cleanPhone
    },
    order_meta: orderMeta,
    order_note: orderNote || 'Unfoldinn Mentoring Session'
  };

  try {
    const response = await withTimeout(
      client.PGCreateOrder(orderRequest),
      CASHFREE_CREATE_TIMEOUT_MS,
      'Cashfree PGCreateOrder'
    );
    return response.data;
  } catch (error) {
    const errorDetails = error.response ? error.response.data : error.message;
    console.error('Cashfree PGCreateOrder Error:', errorDetails);
    throw new Error(errorDetails?.message || error.message || 'Failed to create Cashfree order');
  }
}

/**
 * Fetch status of an order from Cashfree
 */
async function getOrderDetails(orderId) {
  const client = getCashfreeClient();
  if (!client) throw new Error('Cashfree not configured');

  try {
    const response = await withTimeout(
      client.PGFetchOrder(orderId),
      CASHFREE_FETCH_TIMEOUT_MS,
      'Cashfree PGFetchOrder'
    );
    return response.data;
  } catch (error) {
    const errorDetails = error.response ? error.response.data : error.message;
    console.error('Cashfree PGFetchOrder Error:', errorDetails);
    throw new Error(errorDetails?.message || 'Failed to fetch order details');
  }
}

/**
 * Fetch payments for an order from Cashfree
 */
async function getOrderPayments(orderId) {
  const client = getCashfreeClient();
  if (!client) throw new Error('Cashfree not configured');

  try {
    const response = await withTimeout(
      client.PGOrderFetchPayments(orderId),
      CASHFREE_FETCH_TIMEOUT_MS,
      'Cashfree PGOrderFetchPayments'
    );
    return response.data;
  } catch (error) {
    const errorDetails = error.response ? error.response.data : error.message;
    console.error('Cashfree PGOrderFetchPayments Error:', errorDetails);
    throw new Error(errorDetails?.message || 'Failed to fetch order payments');
  }
}

/**
 * Initiate a real refund via Cashfree PGOrderCreateRefund API
 */
async function createRefund({ orderId, refundAmount, refundId, refundNote = 'Admin initiated refund' }) {
  const client = getCashfreeClient();
  if (!client) {
    const err = new Error('Cashfree credentials are not configured in environment');
    err.statusCode = 503;
    throw err;
  }

  const resolvedAmount = Number(refundAmount);
  if (!Number.isFinite(resolvedAmount) || resolvedAmount <= 0) {
    const err = new Error('Refund amount must be a positive number.');
    err.statusCode = 400;
    throw err;
  }

  const request = {
    refund_amount: resolvedAmount,
    refund_id: String(refundId),
    refund_note: String(refundNote || 'Admin initiated refund').slice(0, 100)
  };

  try {
    const response = await withTimeout(
      client.PGOrderCreateRefund(String(orderId), request),
      CASHFREE_CREATE_TIMEOUT_MS,
      'Cashfree PGOrderCreateRefund'
    );
    return response.data;
  } catch (error) {
    const errorDetails = error.response ? error.response.data : error.message;
    console.error('Cashfree PGOrderCreateRefund Error:', errorDetails);
    const err = new Error(errorDetails?.message || error.message || 'Failed to initiate Cashfree refund');
    err.statusCode = error.response?.status >= 400 && error.response?.status < 500 ? 400 : 502;
    throw err;
  }
}

/**
 * Verify Cashfree Webhook Signature (strict boolean return)
 */
function verifyWebhookSignature(signature, rawBody, timestamp) {
  const client = getCashfreeClient();
  if (!client) return false;
  if (!signature || !rawBody || !timestamp) return false;

  try {
    return Boolean(client.PGVerifyWebhookSignature(signature, rawBody, timestamp));
  } catch (error) {
    console.error('Cashfree webhook signature verification failed:', error.message);
    return false;
  }
}

module.exports = {
  isConfigured,
  createPaymentOrder,
  createCashfreeOrder: createPaymentOrder,
  getOrderDetails,
  fetchCashfreeOrder: getOrderDetails,
  getOrderPayments,
  fetchCashfreeOrderPayments: getOrderPayments,
  createRefund,
  verifyWebhookSignature
};
