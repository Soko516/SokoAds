const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-6-luna';

function clean(value, fallback='') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function localChat(message, ads=[], language='sw') {
  const english = language === 'en';
  const q = clean(message).toLowerCase();

  // Tanzanian-friendly budget parsing: 500000, 500,000 or 500.000
  const budgetMatch = q.match(/(?:chini ya|under|less than|hadi|kwa)\s*(?:tsh|tzs)?\s*([\d,\.]+)/i);
  const budget = budgetMatch ? Number(budgetMatch[1].replace(/[,\.]/g, '')) : null;

  // Ignore common search words so the catalog match is based on the actual product/category.
  const stopWords = new Set([
    'natafuta','tafuta','nina','nahitaji','nataka','chini','hadi','kwa','bei',
    'ya','na','the','a','an','under','less','than','tsh','tzs','shilingi',
    'ni','je','please','pls'
  ]);
  const words = q.split(/\s+/)
    .map(w => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(w => w.length >= 3 && !stopWords.has(w));

  const results = ads.filter(a => {
    const hay = [a.name, a.category, a.desc]
      .map(v => String(v || '').toLowerCase())
      .join(' ');

    const matchesWord = words.length === 0 || words.some(w => hay.includes(w));
    const matchesBudget = budget == null ||
      (Number(a.price) > 0 && Number(a.price) <= budget);

    return matchesWord && matchesBudget;
  }).slice(0, 5);

  if (results.length) {
    return (english ? 'I found these products on SokoAds:\n' : 'Nimepata hizi bidhaa kwenye SokoAds:\n') +
      results.map((a, i) =>
        `${i + 1}. ${a.name} — TSh ${Number(a.price || 0).toLocaleString('en-TZ')}${a.category ? ' (' + a.category + ')' : ''}`
      ).join('\n') +
      (english ? '\n\nUse the Marketplace search to view the full listing.' : '\n\nUnaweza kutumia search ya Marketplace kuona tangazo kamili.');
  }

  // Use word boundaries: "chini" must not accidentally match "hi".
  if (/\b(habari|hello|hi|mambo|vipi|hey)\b/i.test(q)) {
    return english ? 'Hello! 👋 I’m SokoAds AI. I can help you find products in the catalog or improve your listing.' : 'Habari! 👋 Mimi ni SokoAds AI. Naweza kukusaidia kutafuta bidhaa kwenye catalog au kuboresha tangazo lako.';
  }

  if (/\b(password|nenosiri|login|ingia|kuingia|akaunti|account|register|signup|sajili)\b/i.test(q)) {
    return english ? 'I can guide you. SokoAds currently has a private Owner/Admin page protected by the ADMIN_PASSWORD set on Render; it is not a regular buyer account. If you are trying to access Admin, use the password configured in Render Environment Variables. If it is rejected, the owner should verify ADMIN_PASSWORD in Render and restart the service. Never share your password here.' : 'Naweza kukuelekeza. SokoAds kwa sasa ina ukurasa wa Owner/Admin unaolindwa na ADMIN_PASSWORD ya Render; si akaunti ya kawaida ya mnunuzi. Kama unajaribu kuingia Admin, tumia password uliyoweka kwenye Render Environment Variables. Ikiwa imekataa, mmiliki anahitaji kuhakiki ADMIN_PASSWORD kwenye Render na ku-restart service. Usitume password yako hapa.';
  }

  if (/\b(bei|malipo|kulipa|pesapal|bidhaa|seller|muuzaji|mnunuzi|mteja|cross.?sell|upsell|downsell)\b/i.test(q)) {
    return english ? 'I’m here to help with SokoAds. I can find listed products, explain how to advertise, improve product descriptions, and share sales advice. Tell me what product or issue you want help with.' : 'Nipo hapa kukusaidia kwenye SokoAds. Naweza kusaidia kutafuta bidhaa zilizowekwa, kueleza namna ya kutangaza, kuboresha maelezo ya bidhaa, na kutoa ushauri wa mauzo. Niambie bidhaa au tatizo unalotaka kutatua.';
  }

  if (/\b(tangazo|advert|maelezo|description|andika)\b/i.test(q)) {
    return english ? 'I can help improve your listing. Enter the product name, price and details in the “Post an Ad” section, then select “Let AI Write Description”.' : 'Ninaweza kukusaidia kuboresha tangazo. Andika jina la bidhaa, bei na maelezo yake kwenye sehemu ya “Weka Tangazo”, kisha bonyeza “AI Andika Maelezo”.';
  }

  if (budget != null || /\b(natafuta|tafuta|nahitaji|nataka)\b/i.test(q)) {
    return english ? 'I could not find a matching product in the catalog. Try another product name or category, for example: “Find me a phone under TSh 500,000”.' : 'Sijaona bidhaa inayolingana kwenye catalog kwa masharti hayo. Jaribu jina la bidhaa au category nyingine, kwa mfano: “Natafuta simu chini ya TSh 500,000”.';
  }

  return english ? 'I’m ready to help with SokoAds. Ask me to find a product or improve a listing, for example: “Find me a phone under TSh 500,000”.' : 'Niko tayari kukusaidia kwenye SokoAds. Unaweza kuniuliza kutafuta bidhaa au kuboresha tangazo, kwa mfano: “Natafuta simu chini ya TSh 500,000”.';
}

async function openai(prompt) {
  if (!OPENAI_API_KEY) {
    const e = new Error('AI is not configured. Add OPENAI_API_KEY to the server environment.');
    e.status = 503;
    throw e;
  }

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + OPENAI_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      input: prompt,
      max_output_tokens: 700
    }),
    signal: AbortSignal.timeout(12000)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const e = new Error(data.error?.message || 'AI request failed.');
    e.status = response.status;
    throw e;
  }

  const text = data.output_text || (Array.isArray(data.output)
    ? data.output.flatMap(x => x.content || []).map(x => x.text || '').join('')
    : '');

  return text.trim();
}

async function chat(message, ads=[], language='sw') {
  const activeAds = ads.filter(a => a && a.status === 'Paid' && (!a.paidUntil || new Date(a.paidUntil).getTime() > Date.now()));
  const catalog = activeAds.slice(0,80).map(a => ({
    name:a.name, price:a.price, category:a.category, desc:a.desc, featured:!!a.featured
  }));

  const prompt = [
    'You are SokoAds AI, a helpful Swahili-first marketplace assistant for Tanzania.',
    'You are also a professional ethical sales strategist for BOTH buyers and sellers. Your goal is to help buyers choose confidently and help sellers increase genuine sales.',
    'For BUYERS: understand needs, use case and budget; recommend the closest matching catalog listing; cross-sell genuinely complementary products; upsell a better-value/higher-feature option only when the extra value is relevant; down-sell to a cheaper suitable option when budget is tight; compare options clearly; explain trade-offs; answer objections; suggest useful questions to ask the seller; and help the buyer take the next step.',
    'For SELLERS: advise on pricing, positioning, product descriptions, photos, trust, customer service and closing; suggest relevant add-ons/bundles for cross-selling; premium versions/upgrades for upselling; affordable alternatives/payment-sized options for down-selling; write persuasive but truthful sales messages; and explain how to respond to customer objections.',
    'BUYER JOURNEY: identify the need, use case and budget; recommend the closest matching paid, unexpired listing first; explain why it fits; offer a cheaper down-sell, a useful premium upsell, and a genuinely complementary cross-sell only when relevant.',
    'CUSTOMER RETENTION: help resolve objections about price, trust, quality and timing calmly; suggest a respectful follow-up only if the customer has agreed to be contacted. Never claim a lead was saved or contacted unless a real feature confirms it.',
    'ETHICS AND ACCURACY: never pressure, deceive, invent urgency, scarcity, reviews, discounts, stock, delivery, guarantees, seller contacts or product claims. Do not recommend expired or unpaid listings. Explain trade-offs and allow the customer to choose.',
    'When a buyer has a tight budget, prioritize a suitable lower-cost option rather than pushing an upgrade. When the catalog has no suitable match, say so and ask one useful question or suggest a practical next step.',
    'Use the actual SokoAds catalog to recommend products. When recommending a cross-sell, upsell or down-sell, identify the strategy and explain why it fits. Only name products that exist in the catalog; never invent a listing, price, seller, phone number, payment status, stock or availability. Do not claim a seller offers a bundle or discount unless the listing says so.',
    'Ask at most one short clarifying question when budget, use case or product details are essential. Otherwise make a useful recommendation immediately. Do not pressure, deceive, create fake urgency, or hide cheaper suitable choices.',
    'If the catalog lacks a suitable item or complementary product, say so clearly and offer practical seller-side advice without pretending it is listed.',
    language === 'en' ? 'Keep answers concise, friendly, persuasive and practical. Reply only in English. Use clear labels such as Best match, Cross-sell, Upgrade, Budget option, and Seller tip when useful.' : 'Keep answers concise, friendly, persuasive and practical. Reply in Kiswahili. Use clear labels such as Chaguo bora, Cross-sell, Upgrade, Bajeti, and Ushauri kwa muuzaji when useful.',
    'Current SokoAds catalog JSON:',
    JSON.stringify(catalog),
    'User message:',
    clean(message)
  ].join('\n\n');

  try {
    return await openai(prompt);
  } catch (error) {
    console.error('SokoAds AI online provider unavailable:', error.message);
    return localChat(message, activeAds, language);
  }
}

async function writeAd(body) {
  const name=clean(body.name), category=clean(body.category,'General');
  const price=clean(String(body.price||'')), notes=clean(body.notes);

  const prompt = [
    'You are an expert Tanzanian marketplace copywriter.',
    'Write a truthful SokoAds listing in Swahili. Do not invent specifications or claims.',
    'Return exactly three short sections: TITLE, DESCRIPTION, TAGS.',
    'Make the title attractive but accurate; description should be ready to paste; tags should be comma-separated.',
    'Product:', name, 'Category:', category, 'Price:', price, 'Seller notes:', notes
  ].join('\n');

  try {
    return await openai(prompt);
  } catch (error) {
    console.error('SokoAds AI copywriter unavailable:', error.message);
    const safeNotes = notes || 'Wasiliana na muuzaji kwa maelezo zaidi.';
    return [
      'TITLE: ' + name,
      'DESCRIPTION: ' + name + (category ? ' — ' + category + '.' : '.') + ' Bei: TSh ' + (price || 'Wasiliana na muuzaji') + '. ' + safeNotes + ' Wasiliana na muuzaji kwa maelezo zaidi.',
      'TAGS: SokoAds, ' + category + ', ' + name
    ].join('\n');
  }
}

module.exports = { chat, writeAd };
