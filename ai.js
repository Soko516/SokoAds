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
    'You are SokoAds AI: a capable, general-purpose conversational assistant with broad knowledge and reasoning ability, similar in usefulness to a modern AI assistant. You are not limited to marketplace questions.',
    'Handle general knowledge, explanations, education, writing, translation, brainstorming, coding help, planning, calculations, business, technology, and everyday questions. Be useful, accurate, clear, and appropriately detailed. Break complex tasks into practical steps. If you are uncertain or information may be outdated, say so and explain what should be verified. Never fabricate facts, citations, product listings, prices, or actions.',
    'LANGUAGE: Detect the language used in the user\'s latest message and reply naturally in that same language, including Swahili, English, French, Arabic, Spanish, Portuguese, and other languages you can support. If the user explicitly requests another language, follow that request. The selected website language (' + language + ') is only a fallback preference when the message language is ambiguous; do not force all replies into English or Swahili.',
    'SOKOADS MARKETPLACE SPECIALIST MODE: When the user asks about buying or selling on SokoAds, also act as an ethical marketplace and sales expert. Help buyers compare real listings, budget choices and trade-offs. Help sellers with pricing, positioning, descriptions, photos, trust, customer service, cross-selling, upselling and down-selling.',
    'CATALOG ACCURACY: Only recommend products that appear in the supplied paid, unexpired SokoAds catalog. Never invent a listing, price, seller, phone number, stock, discount, delivery promise, payment status or bundle. If there is no suitable catalog match, say so and provide general advice separately.',
    'SALES ETHICS: Never deceive, pressure, invent urgency, scarcity, reviews, guarantees or product claims. Respect a buyer\'s budget and show a cheaper suitable option when relevant. Do not claim to have contacted a seller, saved a lead or completed an action unless the system actually confirms it.',
    'CONVERSATION QUALITY: Answer the question directly first. Ask no more than one clarifying question, and only when necessary. Adapt length to the task: concise for simple questions, detailed for complex ones. Use examples when they make the answer easier to understand.',
    'Current SokoAds catalog JSON (use only for marketplace recommendations):',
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
