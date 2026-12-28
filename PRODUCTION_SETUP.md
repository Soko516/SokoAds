# SokoAds production setup checklist

## 1. Durable listings and payments database (required before public launch)

The app supports PostgreSQL through the optional `DATABASE_URL` setting. Without it, listings and payment state are stored in `data/ads.json` on the Render local filesystem, which is ephemeral on the Render Free web-service plan. Create a PostgreSQL database, copy its private connection string into Render as `DATABASE_URL`, and set `PGSSL=true` if the provider requires TLS. On first startup, the app creates its table and imports any existing local `data/ads.json` records if the table is empty. Never paste the connection string into GitHub or public chat.

## 2. Durable product media (required before public video launch)

The app supports Cloudinary as an optional object-storage adapter. Without it, media is written to the Render service's local `uploads/` directory. Render Free web-service filesystems are ephemeral, so local uploads can disappear on deploy/restart.

Create or use a Cloudinary account, then add these Render environment variables to the existing SokoAds web service:

- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`

Keep all three values private. Do not put them in GitHub, browser JavaScript, screenshots, or public chat. Once all three are set, new images and videos upload to Cloudinary and the `/health` endpoint reports `mediaStorage: cloudinary` and `durableMediaStorage: true`. Existing files in local storage are not automatically migrated.

## 3. PesaPal live payments

The service needs valid merchant credentials and a registered HTTPS IPN. Keep the following Render variables configured:

- `PESAPAL_ENV` = `LIVE` only after the merchant account is approved for live payments
- `PESAPAL_CONSUMER_KEY`
- `PESAPAL_CONSUMER_SECRET`
- `PESAPAL_IPN_ID`
- `PUBLIC_BASE_URL` = `https://sokoads.onrender.com`

Use the private owner dashboard at `/owner` to register the IPN after the credentials and public URL are correct. Copy the returned IPN ID into Render as `PESAPAL_IPN_ID`. Run a small real payment and confirm that the PesaPal server-side status verification changes the listing to Paid. Do not treat a browser redirect as proof of payment.

## 4. Admin security

Set a unique `ADMIN_PASSWORD` of at least 12 characters in Render. Never share it in chat or commit it to GitHub. The owner dashboard is at `/owner`; its API endpoints require the password header.

## 5. AI

The marketplace has a local fallback for product search and seller guidance. Generative AI responses require a valid `OPENAI_API_KEY`, a supported `OPENAI_MODEL`, and available API billing/credits. A configured key does not guarantee available credits.

## 6. Revenue model

- Basic, Featured, Business and Video Boost are paid seller advertising packages.
- Video Boost currently means a sponsored placement for seven days after PesaPal verifies payment.
- SokoAds does not convert visitor data/MB into cash and does not yet promise creator payments per raw view.
- A future creator revenue share should only be enabled after advertisers pay for campaigns, invalid traffic is filtered, and payout rules are published.

## 7. Launch checks

- `GET /health` returns `ok: true`.
- `mediaStorage` reports `cloudinary` before relying on persistent video uploads.
- `databaseStorage` reports `postgres` before relying on persistent listings and payment records.
- Test seller photo upload, original video upload, browser trim/caption export, and video playback on Android Chrome.
- Test each PesaPal package in the merchant-approved environment.
- Confirm a failed or pending PesaPal transaction never publishes a listing.
- Review privacy and terms pages before opening the service to a wider market.
