'use strict';
const crypto = require('crypto');
const API = 'https://api.flutterwave.com/v3';
async function request(secret, path, options = {}) {
  if (!secret) throw new Error('Flutterwave is not configured. Add FLW_SECRET_KEY on Render.');
  const response = await fetch(API + path, { ...options, headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || 'Flutterwave request failed (' + response.status + ').');
  return data;
}
async function createCheckout({ secret, txRef, amount, currency='TZS', redirectUrl, customer, meta }) {
  const result = await request(secret, '/payments', { method:'POST', body:JSON.stringify({ tx_ref:txRef, amount:String(amount), currency, redirect_url:redirectUrl, customer, meta, customizations:{ title:'SokoAds', description:'SokoAds advertising package' } }) });
  if (!result.data || !result.data.link) throw new Error('Flutterwave did not return a checkout link.');
  return result.data.link;
}
async function verifyTransaction({ secret, transactionId }) {
  if (!/^\\d+$/.test(String(transactionId))) throw new Error('Invalid Flutterwave transaction ID.');
  const result = await request(secret, '/transactions/' + encodeURIComponent(transactionId) + '/verify');
  return result.data || {};
}
function matchesExpectedPayment(data, expected) {
  return String(data.status || '').toLowerCase() === 'successful' &&
    String(data.tx_ref || '') === expected.txRef &&
    String(data.currency || '').toUpperCase() === String(expected.currency || 'TZS').toUpperCase() &&
    Number(data.amount) >= Number(expected.amount);
}
function validWebhookSignature(received, expected) {
  if (!received || !expected) return false;
  const a=Buffer.from(String(received)), b=Buffer.from(String(expected));
  return a.length===b.length && crypto.timingSafeEqual(a,b);
}
module.exports = { createCheckout, verifyTransaction, matchesExpectedPayment, validWebhookSignature };
