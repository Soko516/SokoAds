const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-6-luna';

function clean(value, fallback='') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function localChat(message, ads=[], language='sw') {
  const english = language === 'en';
  const q = clean(message).toLowerCase();
  const say = (sw, en) => english ? en : sw;
  const money = value => 'TSh ' + Number(value || 0).toLocaleString('en-TZ');
  const budgetMatch = q.match(/(?:chini ya|under|less than|hadi|kwa bajeti ya|budget(?: of)?|below)\s*(?:tsh|tzs)?\s*([\d,\.]+)/i);
  const budget = budgetMatch ? Number(budgetMatch[1].replace(/[,\.]/g, '')) : null;
  const stopWords = new Set(['natafuta','tafuta','nina','nahitaji','nataka','chini','hadi','kwa','bei','ya','na','the','a','an','under','less','than','tsh','tzs','shilingi','ni','je','please','pls','find','me','looking','for','want','need','product','products','sell','selling','business','help','soko','ads']);
  const words = q.split(/\s+/).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(w => w.length >= 3 && !stopWords.has(w));
  const active = ads.filter(a => a && Number(a.price) > 0);
  const scored = active.map(ad => {
    const hay = [ad.name, ad.category, ad.desc].map(v => String(v || '').toLowerCase()).join(' ');
    return { ad, hits: words.filter(w => hay.includes(w)).length };
  }).filter(x => (words.length === 0 || x.hits > 0) && (budget == null || Number(x.ad.price) <= budget))
    .sort((a,b) => b.hits-a.hits || Number(a.ad.price)-Number(b.ad.price));

  const sellerIntent = /\b(seller|muuzaji|kuuza|mauzo|sales|business|biashara|customer|mteja|cross.?sell|upsell|downsell|ongeza wateja|ongeza mauzo)\b/i.test(q);
  if (sellerIntent) return say(
    'Ushauri wa kuongeza mauzo kwenye SokoAds:\n1. Tumia picha 3–5 zilizo wazi za bidhaa halisi.\n2. Andika kichwa chenye brand/model, hali na faida kuu; usibuni madai.\n3. Weka bei inayoeleweka na jibu wateja haraka.\n4. Cross-sell: pendekeza nyongeza inayotumika pamoja na bidhaa kuu.\n5. Upsell: onyesha toleo bora tu kama lina thamani ya ziada.\n6. Downsell: toa chaguo nafuu linalofaa bajeti.\n7. Omba review baada ya mauzo halisi; usitengeneze reviews bandia.\nNitumie jina la bidhaa, bei na wateja unaolenga nikusaidie kuandika tangazo.',
    'SokoAds seller growth tips:\n1. Use 3–5 clear photos of the actual product.\n2. Write a specific title with brand/model, condition and main benefit; never invent claims.\n3. Set a clear price and answer customers promptly.\n4. Cross-sell a genuinely complementary accessory.\n5. Upsell only when the premium option adds relevant value.\n6. Downsell to a suitable lower-priced option when budget is tight.\n7. Request reviews after real purchases; never fabricate them.\nShare your product, price and target customer so I can help write the listing.'
  );

  if (scored.length) {
    const top = scored.slice(0,5);
    const best = top.map((x,i) => String(i+1) + '. ' + x.ad.name + ' — ' + money(x.ad.price) + (x.ad.category ? ' ('+x.ad.category+')' : '')).join('\n');
    const cheapest = [...scored].sort((a,b)=>Number(a.ad.price)-Number(b.ad.price))[0].ad;
    const premium = [...scored].sort((a,b)=>Number(b.ad.price)-Number(a.ad.price))[0].ad;
    const lines = [say('Chaguo zinazolingana kwenye SokoAds:', 'Matching listings on SokoAds:'), best,
      say('\nChaguo la bajeti:', '\nBudget option:') + ' ' + cheapest.name + ' — ' + money(cheapest.price)];
    if (premium.id !== cheapest.id) lines.push(say('Chaguo la bei ya juu (linganisha thamani kwanza):', 'Higher-priced option (compare value first):') + ' ' + premium.name + ' — ' + money(premium.price));
    lines.push(say('\nCross-sell: hakuna nyongeza inayolingana iliyothibitishwa kwenye catalog. Muulize muuzaji kuhusu accessory inayofaa.', '\nCross-sell: no verified matching add-on appears in the catalog. Ask the seller about a compatible accessory.'));
    lines.push(say('Thibitisha hali, ubora, gharama ya delivery na masharti kabla ya kulipa.', 'Confirm condition, quality, delivery cost and terms before paying.'));
    return lines.join('\n');
  }

  if (/\b(habari|hello|hi|mambo|vipi|hey)\b/i.test(q)) return say(
    'Habari! 👋 Mimi ni SokoAds AI. Naweza kutafuta bidhaa zilizotangazwa au kukusaidia kuboresha mauzo na tangazo lako.',
    'Hello! 👋 I’m SokoAds AI. I can find listed products or help improve your listing and sales.'
  );
  if (/\b(password|nenosiri|login|ingia|kuingia|akaunti|account|register|signup|sajili)\b/i.test(q)) return say(
    'Ukurasa wa Owner/Admin ni tofauti na akaunti ya mnunuzi na unalindwa na ADMIN_PASSWORD kwenye Render. Usitume password yako hapa.',
    'The Owner/Admin page is separate from a buyer account and is protected by ADMIN_PASSWORD on Render. Never share your password here.'
  );
  if (budget != null || /\b(natafuta|tafuta|nahitaji|nataka|find|looking for)\b/i.test(q)) return say(
    'Sijaona bidhaa inayolingana kwenye matangazo yaliyopo. Jaribu jina jingine, ongeza bajeti au chagua category. Sitabuni bidhaa ambazo hazipo kwenye catalog.',
    'I could not find a matching product in current listings. Try another product name, adjust your budget or choose a category. I will not invent catalog items.'
  );
  return say(
    'Nipo hapa kukusaidia. Naweza kutafuta bidhaa zilizopo, kulinganisha bei, kupendekeza chaguo la bajeti, au kukushauri kuhusu cross-selling, upselling na downselling. Unatafuta nini au unauza nini?',
    'I’m here to help. I can find listed products, compare prices, suggest a budget option, or advise on cross-selling, upselling and downselling. What are you buying or selling?'
  );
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
