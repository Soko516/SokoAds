const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { Pool } = require('pg');
const dotenv = require('dotenv');
dotenv.config();
const ai = require('./ai');
const havana = require('./havana-ai');
const { mountGrowth } = require('./growth-engine');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
const ADS_FILE = path.join(DATA_DIR, 'ads.json');
const DATABASE_URL = String(process.env.DATABASE_URL || '');
const pool = DATABASE_URL ? new Pool({ connectionString: DATABASE_URL, ssl: process.env.PGSSL === 'true' || /neon\.tech|supabase\.co/i.test(DATABASE_URL) ? { rejectUnauthorized: false } : undefined, max: 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000 }) : null;
let databaseReady = false;
let databaseInit = null;
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '');
const PESAPAL_ENV = String(process.env.PESAPAL_ENV || 'SANDBOX').toUpperCase();
const PUBLIC_BASE_URL = String(process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const CLOUDINARY_CLOUD_NAME = String(process.env.CLOUDINARY_CLOUD_NAME || '');
const CLOUDINARY_API_KEY = String(process.env.CLOUDINARY_API_KEY || '');
const CLOUDINARY_API_SECRET = String(process.env.CLOUDINARY_API_SECRET || '');
const cloudinaryAnyConfigured = Boolean(CLOUDINARY_CLOUD_NAME || CLOUDINARY_API_KEY || CLOUDINARY_API_SECRET);
const cloudinaryConfigured = Boolean(CLOUDINARY_CLOUD_NAME && CLOUDINARY_API_KEY && CLOUDINARY_API_SECRET);

if (!['SANDBOX', 'LIVE'].includes(PESAPAL_ENV)) throw new Error('PESAPAL_ENV must be SANDBOX or LIVE.');
if (PESAPAL_ENV === 'LIVE' && ADMIN_PASSWORD.length < 12) {
  throw new Error('Set ADMIN_PASSWORD to at least 12 characters before running LIVE.');
}

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(ADS_FILE)) fs.writeFileSync(ADS_FILE, '[]\n', 'utf8');
}

function readAdsFromFile() {
  ensureDataFile();
  try {
    const value = JSON.parse(fs.readFileSync(ADS_FILE, 'utf8') || '[]');
    return Array.isArray(value) ? value : [];
  } catch (error) {
    console.error('Could not read ads database:', error.message);
    return [];
  }
}

function writeAdsToFile(ads) {
  ensureDataFile();
  const temp = `${ADS_FILE}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(ads, null, 2) + '\n', 'utf8');
  fs.renameSync(temp, ADS_FILE);
}

async function ensureDatabase() {
  if (!pool || databaseReady) return;
  if (databaseInit) return databaseInit;
  databaseInit = (async () => {
    await pool.query('CREATE TABLE IF NOT EXISTS sokoads_ads (id TEXT PRIMARY KEY, payload JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
    const count = await pool.query('SELECT COUNT(*)::int AS count FROM sokoads_ads');
    if (count.rows[0].count === 0 && fs.existsSync(ADS_FILE)) {
      const legacy = readAdsFromFile();
      if (legacy.length) await writeAdsToDatabase(legacy);
    }
    databaseReady = true;
  })();
  try { await databaseInit; } catch (error) { databaseInit = null; throw error; }
}

async function readAds() {
  if (!pool) return readAdsFromFile();
  await ensureDatabase();
  const result = await pool.query('SELECT payload FROM sokoads_ads ORDER BY created_at DESC');
  return result.rows.map(row => row.payload);
}

async function writeAdsToDatabase(ads) {
  if (!ads.length) return;
  const sql = "INSERT INTO sokoads_ads (id, payload, created_at) SELECT item->>'id', item, COALESCE(NULLIF(item->>'createdAt','')::timestamptz, NOW()) FROM jsonb_array_elements($1::jsonb) AS item ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, created_at = EXCLUDED.created_at";
  await pool.query(sql, [JSON.stringify(ads)]);
}

async function writeAds(ads) {
  if (!pool) return writeAdsToFile(ads);
  await ensureDatabase();
  await writeAdsToDatabase(ads);
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

// Conservative first-pass marketplace screening. Clear listings are auto-approved;
// risky or ambiguous content is held for the owner instead of being published.
function moderateListing(ad) {
  const content = [ad.name, ad.category, ad.desc].join(' ').toLowerCase();
  const blocked = [
    /\b(firearms?|guns?|ammunition|bullets?|explosives?|grenades?|bombs?)\b/i,
    /\b(cocaine|heroin|meth(?:amphetamine)?|marijuana|cannabis|weed|fentanyl|narcotics?)\b/i,
    /\b(counterfeit|fake branded|replica branded|stolen goods?)\b/i,
    /\b(escort services?|sexual services?|prostitut(?:ion|e)|pornograph(?:y|ic))\b/i,
    /\b(human trafficking|child exploitation)\b/i,
    /\b(bangi|dawa za kulevya|silaha|risasi|milipuko|bidhaa za wizi)\b/i
  ];
  const reasons = [];
  if (blocked.some(pattern => pattern.test(content))) reasons.push('Potentially prohibited or unsafe item/service');
  if (!ad.name || !ad.category || !Number.isFinite(Number(ad.price)) || Number(ad.price) <= 0) reasons.push('Incomplete listing information');
  if (ad.name.length > 100 || ad.desc.length > 1500) reasons.push('Listing needs manual content review');
  return { status: reasons.length ? 'review' : 'approved', reasons, checkedAt: new Date().toISOString(), method: 'automated-rules' };
}

function text(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function baseUrl() {
  return PESAPAL_ENV === 'LIVE' ? 'https://pay.pesapal.com/v3' : 'https://cybqa.pesapal.com/pesapalv3';
}

function adminOnly(req, res, next) {
  const supplied = Buffer.from(String(req.get('x-admin-password') || ''));
  const expected = Buffer.from(ADMIN_PASSWORD);
  const valid = expected.length >= 12 && supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
  if (!valid) return res.status(401).json({ error: 'Invalid admin password.' });
  next();
}

const rateBuckets = new Map();
function rateLimit({ windowMs = 60000, max = 20, message = 'Too many requests. Tafadhali jaribu tena baadae.' } = {}) {
  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.ip || req.socket.remoteAddress || 'unknown'}:${req.path}`;
    let bucket = rateBuckets.get(key);
    if (!bucket || now >= bucket.resetAt) bucket = { count: 0, resetAt: now + windowMs };
    bucket.count += 1;
    rateBuckets.set(key, bucket);
    if (rateBuckets.size > 5000) {
      for (const [id, value] of rateBuckets) if (now >= value.resetAt) rateBuckets.delete(id);
    }
    res.set('RateLimit-Limit', String(max));
    res.set('RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    if (bucket.count > max) return res.status(429).json({ error: message });
    next();
  };
}

function validBase64(value) {
  return typeof value === 'string' && value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function imageSignature(buffer, ext) {
  if (ext === 'jpg' || ext === 'jpeg') return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (ext === 'png') return buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  if (ext === 'webp') return buffer.length > 12 && buffer.toString('ascii',0,4) === 'RIFF' && buffer.toString('ascii',8,12) === 'WEBP';
  return false;
}

function videoSignature(buffer, ext) {
  if (ext === 'mp4') return buffer.length > 12 && buffer.toString('ascii',4,8) === 'ftyp';
  if (ext === 'webm') return buffer.length > 4 && buffer.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
  return false;
}

async function storeMedia(buffer, filename, resourceType, mimeType) {
  const anyCloudinary = CLOUDINARY_CLOUD_NAME || CLOUDINARY_API_KEY || CLOUDINARY_API_SECRET;
  if (anyCloudinary && !cloudinaryConfigured) throw new Error('Cloudinary configuration is incomplete. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.');
  if (cloudinaryConfigured) {
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = 'sokoads';
    const signature = crypto.createHash('sha1').update(`folder=${folder}&timestamp=${timestamp}${CLOUDINARY_API_SECRET}`).digest('hex');
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mimeType }), filename);
    form.append('api_key', CLOUDINARY_API_KEY);
    form.append('timestamp', String(timestamp));
    form.append('folder', folder);
    form.append('signature', signature);
    const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}/${resourceType}/upload`, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.secure_url) throw new Error(result.error?.message || 'Cloud media upload failed.');
    return { url: result.secure_url, storage: 'cloudinary' };
  }
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
  return { url: `/uploads/${filename}`, storage: 'local' };
}

function safeMediaUrl(value) {
  if (!value || value.startsWith('/uploads/') || /^https:\/\/res\.cloudinary\.com\/[a-zA-Z0-9_-]+\//.test(value)) return true;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const privateHost = host === 'localhost' || host === '::1' || host === '0.0.0.0' || /^(127|10|192\.168)\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host);
    return url.protocol === 'https:' && !url.username && !url.password && !privateHost;
  } catch { return false; }
}

async function pesapalRequest(endpoint, options = {}) {
  const response = await fetch(`${baseUrl()}${endpoint}`, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `PesaPal request failed (${response.status}).`);
  return data;
}

async function token() {
  const key = process.env.PESAPAL_CONSUMER_KEY;
  const secret = process.env.PESAPAL_CONSUMER_SECRET;
  if (!key || !secret) throw new Error('PesaPal credentials are not configured.');
  const data = await pesapalRequest('/api/Auth/RequestToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consumer_key: key, consumer_secret: secret })
  });
  const value = data.token || data.access_token || data.Token;
  if (!value) throw new Error('PesaPal did not return an access token.');
  return value;
}

function authorized(endpoint, accessToken, options = {}) {
  return pesapalRequest(endpoint, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  });
}

async function transactionStatus(orderTrackingId) {
  return authorized(
    `/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(orderTrackingId)}`,
    await token()
  );
}

function paymentStatus(data) {
  const code = Number(data.status_code ?? data.statusCode);
  const value = String(data.payment_status_description || data.paymentStatusDescription || data.status || '').toLowerCase();
  if (code === 1 || ['completed', 'paid', 'success', 'successful'].includes(value)) return 'Paid';
  if (code === 2 || code === 3 || ['failed', 'reversed', 'cancelled', 'canceled'].includes(value)) return 'Failed';
  return 'Pending';
}

async function verifyAndSave(trackingId, reference) {
  const result = await transactionStatus(trackingId);
  const status = paymentStatus(result);
  const ads = await readAds();
  const index = ads.findIndex((ad) => ad.orderReference === reference);
  if (index < 0) throw new Error('Payment reference was not found.');
  const previous = ads[index];
  const effectiveStatus = previous.status === 'Paid' ? 'Paid' : status;
  const paidAt = effectiveStatus === 'Paid' ? (previous.paidAt || new Date().toISOString()) : previous.paidAt;
  const paidUntil = effectiveStatus === 'Paid' ? (previous.paidUntil || new Date(new Date(paidAt).getTime() + Math.max(1, Number(previous.packageDurationDays || 1)) * 86400000).toISOString()) : previous.paidUntil;
  ads[index] = { ...previous, status: effectiveStatus, orderTrackingId: trackingId, paymentStatus: result, paidAt, paidUntil, featured: effectiveStatus === 'Paid' && previous.moderationStatus !== 'review' && ['Featured', 'Business', 'Video Boost'].includes(previous.packageType) };
  await writeAds(ads);
  return { status, ...result };
}

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.json({ limit: '14mb', strict: true }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1d', immutable: true, acceptRanges: true }));

const growth = mountGrowth(app, { pool, rateLimit, adminOnly });

app.get('/havana', (req, res) => res.sendFile(path.join(__dirname, 'havana-ai.html')));

// Private admin entry point; admin data APIs remain protected by adminOnly.
app.get('/owner', (req, res) => { res.set('X-Robots-Tag', 'noindex, nofollow'); res.set('Cache-Control', 'no-store'); res.sendFile(path.join(__dirname, 'owner.html')); });
app.get('/seller', (req, res) => { res.set('X-Robots-Tag', 'noindex, nofollow'); res.set('Cache-Control', 'no-store'); res.sendFile(path.join(__dirname, 'seller.html')); });

app.post('/api/havana/search', rateLimit({ windowMs: 600000, max: 10 }), async (req, res) => {
  try {
    if (req.body?.adultConfirmed !== true) return res.status(403).json({ error: '18+ confirmation is required.' });
    const query = text(req.body?.query);
    if (!query) return res.status(400).json({ error: 'Query is required.' });
    const answer = await havana.search(query);
    res.json({ ok: true, answer });
  } catch (error) {
    res.status(error.status || 500).json({ ok: false, error: error.message });
  }
});

app.get('/health', (req, res) => res.json({
  ok: true,
  status: 'healthy',
  env: PESAPAL_ENV,
  paymentConfigured: Boolean(process.env.PESAPAL_CONSUMER_KEY && process.env.PESAPAL_CONSUMER_SECRET),
  ipnConfigured: Boolean(process.env.PESAPAL_IPN_ID),
  aiConfigured: Boolean(process.env.OPENAI_API_KEY),
  autonomousModeration: true,
  adminPasswordConfigured: ADMIN_PASSWORD.length >= 12,
  mediaStorage: cloudinaryConfigured ? 'cloudinary' : cloudinaryAnyConfigured ? 'cloudinary-misconfigured' : 'local-ephemeral',
  durableMediaStorage: cloudinaryConfigured,
  databaseStorage: pool ? 'postgres' : 'local-ephemeral',
  durableDatabase: Boolean(pool)
}));

app.post('/api/ai/chat', rateLimit({ windowMs: 600000, max: 20 }), async (req, res) => {
  try {
    const message = text(req.body?.message);
    if (!message) return res.status(400).json({ error: 'Message is required.' });
    const language = req.body?.language === 'en' ? 'en' : 'sw';
    const answer = await ai.chat(message, await readAds(), language);
    res.json({ ok:true, answer });
  } catch (error) {
    res.status(error.status || 500).json({ ok:false, error:error.message });
  }
});

function decodeProductText(value) {
  return String(value || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
function isPublicAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const p = address.split('.').map(Number);
    return !(p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127));
  }
  if (version === 6) {
    const a = address.toLowerCase();
    return !(a === '::' || a === '::1' || a.startsWith('fc') || a.startsWith('fd') ||
      a.startsWith('fe8') || a.startsWith('fe9') || a.startsWith('fea') ||
      a.startsWith('feb') || a.startsWith('::ffff:'));
  }
  return false;
}
function productMetadata(html, pageUrl) {
  const meta = (key) => {
    const tags = html.match(/<meta\b[^>]*>/gi) || [];
    const tag = tags.find(t => {
      const property = t.match(/\b(?:property|name)=["']([^"']+)["']/i);
      return property && property[1].toLowerCase() === key.toLowerCase();
    });
    const match = tag && tag.match(/\bcontent=["']([^"']*)["']/i);
    return match ? decodeProductText(match[1]) : '';
  };
  let product = {};
  const scripts = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];
  const walk = (v) => {
    if (!v || typeof v !== 'object' || product.name) return;
    if (Array.isArray(v)) return v.forEach(walk);
    const types = [].concat(v['@type'] || []).map(String);
    if (types.includes('Product')) product = v;
    if (v['@graph']) walk(v['@graph']);
    if (!product.name) Object.values(v).forEach(x => { if (x && typeof x === 'object') walk(x); });
  };
  for (const script of scripts) {
    try {
      const json = script.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '');
      walk(JSON.parse(json));
    } catch {}
    if (product.name) break;
  }
  const offers = Array.isArray(product.offers) ? product.offers[0] : (product.offers || {});
  const imageValue = Array.isArray(product.image) ? product.image[0] : (product.image || '');
  const name = decodeProductText(product.name || meta('og:title') || meta('twitter:title') || '');
  const description = decodeProductText(product.description || meta('og:description') || meta('description') || '');
  const image = typeof imageValue === 'string' ? imageValue : (imageValue.url || imageValue.contentUrl || '');
  const price = Number(offers.price || offers.lowPrice || meta('product:price:amount') || meta('og:price:amount') || '');
  const currency = String(offers.priceCurrency || meta('product:price:currency') || meta('og:price:currency') || 'TZS').toUpperCase();
  const imageUrl = image || meta('og:image');
  return {
    name, description,
    image: imageUrl ? new URL(imageUrl, pageUrl).href : '',
    price: Number.isFinite(price) && price > 0 ? price : null,
    currency, sourceUrl: pageUrl
  };
}
app.post('/api/product-preview', rateLimit({ windowMs: 600000, max: 12 }), async (req, res) => {
  try {
    const raw = text(req.body?.url);
    let target;
    try { target = new URL(raw); } catch { return res.status(400).json({ error: 'Weka link sahihi ya bidhaa.' }); }
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password || target.hostname === 'localhost' || /^127\\.|^10\\.|^192\\.168\\.|^169\\.254\\.|^172\\.(1[6-9]|2\\d|3[01])\\./.test(target.hostname)) {
      return res.status(400).json({ error: 'Link hii hairuhusiwi.' });
    }
    const resolved = await dns.lookup(target.hostname, { all: true, verbatim: true });
    if (!resolved.length || resolved.some(item => !isPublicAddress(item.address))) return res.status(400).json({ error: 'Anwani ya tovuti hii hairuhusiwi.' });
    const response = await fetch(target.href, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SokoAdsProductPreview/1.0)', Accept: 'text/html,application/xhtml+xml' }, redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error('Tovuti haikuruhusu kusoma taarifa za bidhaa (' + response.status + ').');
    const type = response.headers.get('content-type') || '';
    if (!type.includes('text/html')) throw new Error('Link hii haionyeshi ukurasa wa bidhaa unaosomeka.');
    const html = (await response.text()).slice(0, 1500000);
    const data = productMetadata(html, target.href);
    if (!data.name || !data.price) return res.status(422).json({ error: 'Sijaweza kupata jina na bei kutoka link hii. Tovuti inaweza kuficha bei au kuzuia usomaji wa taarifa.' });
    return res.json({ ok: true, product: data });
  } catch (error) {
    return res.status(502).json({ error: error.name === 'TimeoutError' ? 'Tovuti imechelewa kujibu. Jaribu tena.' : (error.message || 'Imeshindikana kusoma link.') });
  }
});

app.post('/api/ai/write-ad', rateLimit({ windowMs: 600000, max: 12 }), async (req, res) => {
  try {
    const result = await ai.writeAd(req.body || {});
    res.json({ ok:true, result });
  } catch (error) {
    res.status(error.status || 500).json({ ok:false, error:error.message });
  }
});

app.get('/api/ads', asyncRoute(async (req, res) => {
  // Only verified, paid listings are public.
  res.set('Cache-Control', 'no-store');
  const ads = await readAds();
  res.json(ads.filter(ad => ad.status === 'Paid' && ad.moderationStatus !== 'review' && ad.moderationStatus !== 'rejected' && (!ad.paidUntil || new Date(ad.paidUntil).getTime() > Date.now())).map(({ paymentStatus: _, sellerTokenHash: __, moderation: ___, ...ad }) => ad));
}));


app.post('/api/upload-image', rateLimit({ windowMs: 600000, max: 20 }), async (req, res) => {
  try {
    const dataUrl = text(req.body?.dataUrl);
    if (!dataUrl || !/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(dataUrl)) {
      return res.status(400).json({ error: 'Tuma picha ya JPG, PNG au WebP.' });
    }
    const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!match || !validBase64(match[2])) return res.status(400).json({ error: 'Picha haijasomeka. Jaribu tena.' });
    const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) return res.status(413).json({ error: 'Picha ni kubwa sana. Tumia picha chini ya 2MB.' });
    if (!imageSignature(buffer, ext)) return res.status(400).json({ error: 'Muundo wa picha haujathibitishwa.' });
    const filename = `product-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const stored = await storeMedia(buffer, filename, 'image', ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
    return res.status(201).json({ ok: true, url: stored.url, storage: stored.storage });
  } catch (error) {
    console.error('Image upload failed:', error.message);
    return res.status(502).json({ error: 'Imeshindikana kuhifadhi picha. ' + (cloudinaryConfigured ? 'Cloud storage haipatikani kwa sasa.' : '') });
  }
});

app.post('/api/upload-video', rateLimit({ windowMs: 600000, max: 8 }), async (req, res) => {
  try {
    const dataUrl = text(req.body?.dataUrl);
    const match = dataUrl.match(/^data:video\/(mp4|webm);base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!match || !validBase64(match[2])) return res.status(400).json({ error: 'Tuma video halali ya MP4 au WebM.' });
    const ext = match[1].toLowerCase();
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > 10 * 1024 * 1024) return res.status(413).json({ error: 'Video iwe chini ya 10MB kwa sasa.' });
    if (!videoSignature(buffer, ext)) return res.status(400).json({ error: 'Video file haijathibitishwa. Tumia MP4 au WebM halisi.' });
    const filename = `video-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const stored = await storeMedia(buffer, filename, 'video', ext === 'mp4' ? 'video/mp4' : 'video/webm');
    return res.status(201).json({ ok: true, url: stored.url, sizeBytes: buffer.length, storage: stored.storage });
  } catch (error) {
    console.error('Video upload failed:', error.message);
    return res.status(500).json({ error: 'Imeshindikana kuhifadhi video.' });
  }
});

app.post('/api/ads', rateLimit({ windowMs: 600000, max: 10 }), asyncRoute(async (req, res) => {
  const body = req.body || {};
  const sellerToken = crypto.randomBytes(32).toString('hex');
  const sellerTokenHash = crypto.createHash('sha256').update(sellerToken).digest('hex');
  const ad = {
    id: `ad-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: text(body.name),
    price: Number(body.price),
    category: text(body.category, 'General'),
    phone: text(body.phone),
    desc: text(body.desc, ''),
    image: text(body.image, ''),
    video: text(body.video, ''),
    sellerTokenHash,
    views: 0,
    clicks: 0,
    featured: false,
    status: 'Pending',
    createdAt: new Date().toISOString()
  };
  const digits = ad.phone.replace(/\D/g, '');
  if (!ad.name || ad.name.length > 120 || !/^\+?[0-9()\s-]{8,20}$/.test(ad.phone) || digits.length < 8 || digits.length > 15 || !Number.isFinite(ad.price) || ad.price <= 0 || ad.price > 1000000000000) {
    return res.status(400).json({ error: 'Weka jina halali, namba ya simu sahihi na bei inayokubalika.' });
  }
  if (ad.desc.length > 2000 || ad.category.length > 60 || !safeMediaUrl(ad.image) || !safeMediaUrl(ad.video)) {
    return res.status(400).json({ error: 'Maelezo ni marefu sana au media URL si salama.' });
  }
  ad.moderation = moderateListing(ad);
  ad.moderationStatus = ad.moderation.status;
  ad.moderationReason = ad.moderation.reasons.join('; ');
  const freeAd = pool ? await growth.applyWelcomeAd(req, ad) : false;
  const ads = await readAds();
  ads.unshift(ad);
  await writeAds(ads);
  const { sellerTokenHash: _sellerTokenHash, ...sellerVisibleAd } = ad;
  if (freeAd && pool) await growth.completeFirstAdReferral(ad.welcomeMemberId);
  return res.status(201).json({ ...sellerVisibleAd, sellerToken, freeAd });
}));

app.get('/api/seller/ads', rateLimit({ windowMs: 60000, max: 20 }), asyncRoute(async (req, res) => {
  const supplied = String(req.get('x-seller-token') || '');
  if (!/^[a-f0-9]{64}$/i.test(supplied)) return res.status(401).json({ error: 'Seller access token is missing or invalid.' });
  const tokenHash = crypto.createHash('sha256').update(supplied).digest('hex');
  const ads = await readAds();
  const owned = ads.filter(ad => typeof ad.sellerTokenHash === 'string' && /^[a-f0-9]{64}$/i.test(ad.sellerTokenHash) && crypto.timingSafeEqual(Buffer.from(ad.sellerTokenHash, 'hex'), Buffer.from(tokenHash, 'hex')));
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, ads: owned.map(({ paymentStatus, sellerTokenHash, ...ad }) => ad), totals: { listings: owned.length, views: owned.reduce((sum, ad) => sum + Number(ad.views || 0), 0), clicks: owned.reduce((sum, ad) => sum + Number(ad.clicks || 0), 0), paid: owned.filter(ad => ad.status === 'Paid').length, pending: owned.filter(ad => ad.status === 'Pending').length }});
}));

app.post('/api/ads/:id/engagement', rateLimit({ windowMs: 60000, max: 60 }), asyncRoute(async (req, res) => {
  const event = String(req.body?.event || '');
  if (!['view', 'click'].includes(event)) return res.status(400).json({ error: 'Unsupported engagement event.' });
  const ads = await readAds();
  const ad = ads.find(item => item.id === req.params.id && item.status === 'Paid' && (!item.paidUntil || new Date(item.paidUntil).getTime() > Date.now()));
  if (!ad) return res.status(404).json({ error: 'Listing not found.' });
  const field = event === 'view' ? 'views' : 'clicks'; ad[field] = Math.max(0, Number(ad[field] || 0)) + 1;
  await writeAds(ads); res.json({ ok: true });
}));

app.get('/api/admin/ads', rateLimit({ windowMs: 60000, max: 30 }), adminOnly, asyncRoute(async (req, res) => res.json(await readAds())));


app.post('/api/admin/upload-image', rateLimit({ windowMs: 600000, max: 20 }), adminOnly, async (req, res) => {
 try {
  const dataUrl=text(req.body?.dataUrl), match=dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i);
  if(!match||!validBase64(match[2])) return res.status(400).json({error:'Chagua picha halali ya JPG, PNG au WebP.'});
  const ext=match[1].toLowerCase()==='jpeg'?'jpg':match[1].toLowerCase(), buffer=Buffer.from(match[2],'base64');
  if(!buffer.length||buffer.length>5*1024*1024) return res.status(413).json({error:'Picha iwe chini ya 5MB.'});
  if(!imageSignature(buffer,ext)) return res.status(400).json({error:'Muundo wa picha haujathibitishwa.'});
  const filename=`owner-product-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const stored=await storeMedia(buffer,filename,'image',ext==='jpg'?'image/jpeg':`image/${ext}`);
  return res.status(201).json({ok:true,url:stored.url,storage:stored.storage});
 } catch(error){console.error('Owner image upload failed. Check Cloudinary configuration; credential details are intentionally redacted.');return res.status(502).json({error:'Imeshindikana kuhifadhi picha. Hakikisha Cloudinary imewekwa Render.'});}
});
app.post('/api/admin/upload-video', rateLimit({ windowMs: 600000, max: 8 }), adminOnly, async (req, res) => {
 try {
  const dataUrl=text(req.body?.dataUrl), match=dataUrl.match(/^data:video\/(mp4|webm);base64,([A-Za-z0-9+/]+={0,2})$/i);
  if(!match||!validBase64(match[2])) return res.status(400).json({error:'Chagua video halali ya MP4 au WebM.'});
  const ext=match[1].toLowerCase(), buffer=Buffer.from(match[2],'base64');
  if(!buffer.length||buffer.length>10*1024*1024) return res.status(413).json({error:'Video iwe chini ya 10MB.'});
  if(!videoSignature(buffer,ext)) return res.status(400).json({error:'Muundo wa video haujathibitishwa.'});
  const filename=`owner-video-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const stored=await storeMedia(buffer,filename,'video',ext==='mp4'?'video/mp4':'video/webm');
  return res.status(201).json({ok:true,url:stored.url,storage:stored.storage});
 } catch(error){console.error('Owner video upload failed:',error.message);return res.status(502).json({error:'Imeshindikana kuhifadhi video. Hakikisha Cloudinary imewekwa Render.'});}
});
app.post('/api/admin/ads', rateLimit({ windowMs: 60000, max: 20 }), adminOnly, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const ad = {
    id: `owner-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    name: text(body.name), price: Number(body.price), category: text(body.category, 'General'),
    phone: text(body.phone), desc: text(body.desc, ''), image: text(body.image, ''), video: text(body.video, ''),
    views: 0, clicks: 0, featured: false, status: 'Paid', packageType: 'Owner Free',
    packageAmount: 0, packageDurationDays: 30, paidAt: new Date().toISOString(),
    paidUntil: new Date(Date.now() + 30 * 86400000).toISOString(), createdAt: new Date().toISOString(),
    ownerCreated: true
  };
  const digits = ad.phone.replace(/\D/g, '');
  if (!ad.name || ad.name.length > 120 || !/^\+?[0-9()\s-]{8,20}$/.test(ad.phone) || digits.length < 8 || digits.length > 15 || !Number.isFinite(ad.price) || ad.price <= 0 || ad.price > 1000000000000) {
    return res.status(400).json({ error: 'Weka jina, bei na namba ya simu sahihi.' });
  }
  if (ad.desc.length > 2000 || ad.category.length > 60 || !safeMediaUrl(ad.image) || !safeMediaUrl(ad.video)) {
    return res.status(400).json({ error: 'Maelezo ni marefu sana au media URL si salama.' });
  }
  ad.moderation = moderateListing(ad);
  ad.moderationStatus = ad.moderation.status;
  ad.moderationReason = ad.moderation.reasons.join('; ');
  const ads = await readAds(); ads.unshift(ad); await writeAds(ads);
  res.status(201).json({ ok: true, id: ad.id, status: ad.status, moderationStatus: ad.moderationStatus, message: ad.moderationStatus === 'approved' ? 'Published free for 30 days.' : 'Saved free; pending owner review.' });
}));

app.post('/api/admin/ads/:id/moderation', rateLimit({ windowMs: 60000, max: 20 }), adminOnly, asyncRoute(async (req, res) => {
  const decision = String(req.body?.decision || '').toLowerCase();
  if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'Decision must be approve or reject.' });
  const ads = await readAds();
  const index = ads.findIndex(ad => ad.id === req.params.id);
  if (index < 0) return res.status(404).json({ error: 'Listing not found.' });
  const ad = ads[index];
  ad.moderationStatus = decision === 'approve' ? 'approved' : 'rejected';
  ad.moderationReason = decision === 'approve' ? '' : 'Rejected by owner';
  ad.moderationReviewedAt = new Date().toISOString();
  if (decision === 'approve' && ad.status === 'Paid' && ['Featured', 'Business', 'Video Boost'].includes(ad.packageType)) ad.featured = true;
  if (decision === 'reject') ad.featured = false;
  await writeAds(ads);
  res.json({ ok: true, id: ad.id, moderationStatus: ad.moderationStatus, listingStatus: ad.status });
}));

// Called by an external scheduler when configured; safe to run repeatedly.
app.post('/api/admin/automation/run', rateLimit({ windowMs: 60000, max: 5 }), adminOnly, asyncRoute(async (req, res) => {
  const ads = await readAds();
  const now = Date.now();
  let expired = 0;
  for (const ad of ads) {
    if (ad.status === 'Paid' && ad.paidUntil && new Date(ad.paidUntil).getTime() <= now) {
      ad.status = 'Expired';
      ad.featured = false;
      ad.expiredAt = new Date(now).toISOString();
      expired++;
    }
  }
  if (expired) await writeAds(ads);
  const reviewQueue = ads.filter(ad => ad.moderationStatus === 'review').length;
  res.json({ ok: true, ranAt: new Date(now).toISOString(), expired, reviewQueue, totalListings: ads.length });
}));

app.get('/api/admin/stats', rateLimit({ windowMs: 60000, max: 30 }), adminOnly, asyncRoute(async (req, res) => {
  const ads = await readAds();
  const paid = ads.filter((ad) => ad.status === 'Paid');
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startWeek = new Date(startToday);
  startWeek.setDate(startToday.getDate() - startToday.getDay());
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const revenue = (list) => list.reduce((sum, ad) => sum + Number(ad.packageAmount || (String(ad.packageType).toLowerCase() === 'featured' ? 5000 : String(ad.packageType).toLowerCase() === 'business' ? 25000 : 2000)), 0);
  const created = (ad) => new Date(ad.paidAt || ad.createdAt || 0);
  res.json({
    ok: true,
    currency: 'TZS',
    totals: {
      revenue: revenue(paid),
      paidAds: paid.length,
      featuredPaid: paid.filter((ad) => String(ad.packageType).toLowerCase() === 'featured').length,
      businessPaid: paid.filter((ad) => String(ad.packageType).toLowerCase() === 'business').length,
      videoBoostPaid: paid.filter((ad) => String(ad.packageType).toLowerCase() === 'video boost').length,
      videoListings: ads.filter((ad) => Boolean(ad.video)).length,
      basicPaid: paid.filter((ad) => String(ad.packageType).toLowerCase() === 'basic' || !ad.packageType).length,
      totalAds: ads.length,
      pendingAds: ads.filter((ad) => ad.status !== 'Paid').length
    },
    periods: {
      today: revenue(paid.filter((ad) => created(ad) >= startToday)),
      week: revenue(paid.filter((ad) => created(ad) >= startWeek)),
      month: revenue(paid.filter((ad) => created(ad) >= startMonth))
    },
    transactions: paid.slice(0, 100).map((ad) => ({
      id: ad.id,
      name: ad.name,
      packageType: ad.packageType || (ad.featured ? 'Featured' : 'Basic'),
      amount: Number(ad.packageAmount || (String(ad.packageType).toLowerCase() === 'business' ? 25000 : ad.featured ? 5000 : 2000)),
      paidAt: ad.paidAt || '',
      paidUntil: ad.paidUntil || '',
      status: ad.status,
      orderReference: ad.orderReference || '',
      orderTrackingId: ad.orderTrackingId || '',
      createdAt: ad.createdAt || ''
    }))
  });
}));

app.post('/api/pesapal/register-ipn', rateLimit({ windowMs: 60000, max: 3 }), adminOnly, async (req, res) => {
  try {
    const data = await authorized('/api/URLSetup/RegisterIPN', await token(), {
      method: 'POST',
      body: JSON.stringify({ url: `${PUBLIC_BASE_URL}/api/pesapal/ipn`, ipn_notification_type: 'POST' })
    });
    const ipnId = data.ipn_id || data.ipnId || data.id;
    if (!ipnId) throw new Error('PesaPal did not return an IPN ID.');
    return res.json({ ok: true, ipn_id: ipnId, message: 'Save this value as PESAPAL_IPN_ID and restart the service.' });
  } catch (error) {
    return res.status(502).json({ ok: false, error: error.message });
  }
});

app.post('/api/pesapal/pay', rateLimit({ windowMs: 600000, max: 6 }), asyncRoute(async (req, res) => {
  const body = req.body || {};
  const currentAds = await readAds();
  const ad = currentAds.find((item) => item.id === text(body.adId));
  if (!ad) return res.status(404).json({ error: 'Advertisement not found.' });
  if (ad.status === 'Paid' && (!ad.paidUntil || new Date(ad.paidUntil).getTime() > Date.now())) return res.status(409).json({ error: 'Tangazo hili tayari limelipiwa na bado linaendelea. Weka tangazo jipya kwa kifurushi kingine.' });
  if (!process.env.PESAPAL_IPN_ID) return res.status(503).json({ error: 'Payment is not configured: register the PesaPal IPN first.' });

  try {
    const reference = `SOKO-${Date.now()}-${ad.id.slice(-8)}`;
    const requestedPackage = text(body.packageType, 'Basic').toLowerCase();
    const packageConfig = { basic: { name: 'Basic', amount: 2000, durationDays: 1 }, featured: { name: 'Featured', amount: 5000, durationDays: 1 }, business: { name: 'Business', amount: 25000, durationDays: 30 }, video_boost: { name: 'Video Boost', amount: 10000, durationDays: 7 } };
    const selectedPackage = packageConfig[requestedPackage];
    if (!selectedPackage) return res.status(400).json({ error: 'Chagua kifurushi halali cha tangazo.' });
    const packageType = selectedPackage.name;
    const amount = selectedPackage.amount;
    if (packageType === 'Video Boost' && !ad.video) return res.status(400).json({ error: 'Video Boost requires a product video. Upload an MP4 or WebM video first.' });
    const payload = {
      id: reference,
      currency: 'TZS',
      amount: amount.toFixed(2),
      description: `SokoAds ${packageType} advertising package`,
      callback_url: `${PUBLIC_BASE_URL}/api/pesapal/callback`,
      notification_id: process.env.PESAPAL_IPN_ID,
      billing_address: {
        email_address: text(body.email, 'customer@example.com'),
        phone_number: text(body.phone, ad.phone),
        first_name: text(body.firstName, 'SokoAds'),
        last_name: text(body.lastName, 'Customer')
      }
    };
    const data = await authorized('/api/Transactions/SubmitOrderRequest', await token(), {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    const redirectUrl = data.redirect_url || data.redirectUrl;
    if (!redirectUrl) throw new Error('PesaPal returned no redirect URL.');
    await writeAds(currentAds.map((item) => item.id === ad.id
      ? { ...item, orderReference: reference, status: 'Awaiting payment', packageType, packageAmount: amount, packageDurationDays: selectedPackage.durationDays, paidAt: null, paidUntil: null, orderTrackingId: null }
      : item));
    return res.json({ ok: true, orderId: data.order_tracking_id || data.orderTrackingId || reference, orderReference: reference, redirect_url: redirectUrl });
  } catch (error) {
    return res.status(502).json({ ok: false, error: error.message || 'Payment request failed.' });
  }
}));

app.get('/api/pesapal/status', rateLimit({ windowMs: 60000, max: 20 }), asyncRoute(async (req, res) => {
  const trackingId = text(req.query.OrderTrackingId || req.query.orderTrackingId);
  if (!trackingId) return res.status(400).json({ error: 'Missing OrderTrackingId.' });
  try {
    return res.json(await transactionStatus(trackingId));
  } catch (error) {
    return res.status(502).json({ error: error.message });
  }
}));

function paymentData(req) {
  return { ...(req.query || {}), ...(req.body || {}) };
}

async function paymentNotification(req, res) {
  const data = paymentData(req);
  const trackingId = text(data.OrderTrackingId || data.order_tracking_id || data.orderTrackingId);
  const reference = text(data.OrderMerchantReference || data.order_merchant_reference || data.orderReference || data.order_reference);
  if (!trackingId || !reference) return res.status(400).send('Missing payment reference.');
  try {
    const result = await verifyAndSave(trackingId, reference);
    return res.status(200).json(result);
  } catch (error) {
    console.error('PesaPal verification failed:', error.message);
    return res.status(502).send('Verification failed');
  }
}

async function paymentCallback(req, res) {
  const data = paymentData(req);
  const trackingId = text(data.OrderTrackingId || data.order_tracking_id || data.orderTrackingId);
  const reference = text(data.OrderMerchantReference || data.order_merchant_reference || data.orderReference || data.order_reference);
  if (!trackingId || !reference) return res.redirect('/payment-success.html');
  try {
    await verifyAndSave(trackingId, reference);
  } catch (error) {
    console.error('PesaPal callback verification failed:', error.message);
  }
  return res.redirect(`/payment-success.html?OrderTrackingId=${encodeURIComponent(trackingId)}`);
}

app.get('/api/pesapal/callback', paymentCallback);
app.post('/api/pesapal/callback', paymentCallback);
app.post('/api/pesapal/ipn', paymentNotification);
app.use(express.static(__dirname, { extensions: ['html'] }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'Faili ni kubwa sana. Punguza ukubwa kisha jaribu tena.' });
  if (error instanceof SyntaxError && error.status === 400) return res.status(400).json({ error: 'Request body si JSON halali.' });
  console.error('Unhandled request error:', error.message);
  return res.status(500).json({ error: 'Hitilafu ya ndani ya mfumo.' });
});

async function runScheduledAutomation() {
  try {
    const ads = await readAds();
    const now = Date.now();
    let expired = 0;
    for (const ad of ads) {
      if (ad.status === 'Paid' && ad.paidUntil && new Date(ad.paidUntil).getTime() <= now) {
        ad.status = 'Expired'; ad.featured = false; ad.expiredAt = new Date(now).toISOString(); expired++;
      }
    }
    if (expired) await writeAds(ads);
    console.log(`[automation] checked ${ads.length} listings; expired ${expired}; review queue ${ads.filter(ad => ad.moderationStatus === 'review').length}`);
  } catch (error) { console.error('[automation] scheduled run failed:', error.message); }
}

async function start() {
  if (pool) { await ensureDatabase(); await growth.init(); }
  app.listen(PORT, () => console.log(`SokoAds listening on port ${PORT} (${PESAPAL_ENV}; ${pool ? 'postgres' : 'local-json'})`));
  await runScheduledAutomation();
  const automationTimer = setInterval(runScheduledAutomation, 15 * 60 * 1000);
  if (typeof automationTimer.unref === 'function') automationTimer.unref();
}
start().catch(error => {
  console.error('SokoAds startup failed:', error.message);
  process.exit(1);
});
