# SokoAds Global Marketplace Roadmap

## Product ambition
Build SokoAds into a trusted, AI-assisted marketplace and advertising platform for Africa first, then international markets. The goal is ambitious growth; no record or market position is guaranteed.

## Product principles
- Buyer trust before growth hacks: accurate listings, clear seller identity, transparent pricing and reporting.
- Seller outcomes: qualified enquiries, useful analytics and affordable promotion.
- AI assists decisions; it must never invent inventory, prices, reviews, delivery promises or payment status.
- Mobile-first, low-bandwidth friendly, accessible and multilingual.
- Launch country by country, with local currency, payment methods, consumer rules and moderation.

## Release sequence

### Phase 0 — Stabilise the live product
- Confirm AI provider availability and billing; current production logs report that the OpenAI API account has no remaining credits.
- Improve the limited rule-based AI fallback while provider access is unavailable; keep it clearly understood as a fallback, not the full generative sales agent.
- Add automated checks for AI responses, ad submission, image upload, payment callbacks and owner-only routes.
- Review rate limits, validation, upload handling, authentication and secret handling.
- Verify the production service and payment configuration before marketing.

### Phase 1 — Trusted East African marketplace
- Move listings, users, orders and audit events from local JSON files to managed persistent storage.
- Move product images to durable object storage.
- Add real buyer and seller accounts, verified contact methods, listing moderation and report/block workflows.
- Add seller storefronts, favourites, enquiries and honest ratings tied to completed transactions.
- Support country, region, city and currency; retain TZS as the existing Tanzania configuration.
- Keep payments country-specific and verify every payment server-side before activating paid listings.

### Phase 2 — Seller growth and monetisation
- Add listing impressions, clicks, enquiries and conversion analytics.
- Add sponsored placement with explicit labels and relevance controls.
- Add seller subscription plans and campaign budgets with spend limits.
- Add AI listing writer, buyer discovery, ethical cross-sell/upsell/downsell recommendations and seller coaching.
- Add customer support workflows and dispute handling.

### Phase 3 — Pan-African expansion
- Launch one country at a time after local payment, legal, tax, privacy, consumer-protection and moderation readiness.
- Add local languages and currency display with transparent FX handling.
- Add fraud signals, business verification and country-level trust operations.
- Build logistics partnerships only where service coverage and pricing are confirmed.

### Phase 4 — International trade
- Add cross-border seller onboarding, shipping quotes, duties/tax disclosures, returns and dispute workflows.
- Add regional data and compliance controls where required.
- Expand only after unit economics and customer support capacity are proven.

## Immediate technical risks observed in the current repository
- Listings are stored in `data/ads.json` and uploads in a local folder. These are not a durable multi-instance marketplace data architecture; production persistence must be addressed before meaningful scale.
- Production Render logs on 2026-12-28 show the OpenAI API rejecting requests because the API account has no remaining credits. The current code falls back to limited local rules, so the full generative sales agent cannot operate until API billing/credits are restored.
- The current app is a single Node/Express service and does not yet implement the full user-account, seller-analytics, moderation or cross-border workflows described above.

## Success metrics
Track weekly active buyers and sellers, quality listings, response time, qualified enquiries, enquiry-to-sale conversion, repeat purchase rate, seller retention, fraud/dispute rate, payment success rate, uptime and contribution margin. Do not use raw sign-up counts as the only growth measure.
