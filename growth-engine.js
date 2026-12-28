const crypto = require('crypto');
const path = require('path');
const CAMPAIGN_DAYS=14, WELCOME_ADS=3, REFERRAL_POINTS=10, SESSION_DAYS=30;
const sha=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
const clean=(v,n=120)=>typeof v==='string'?v.trim().slice(0,n):'';
const token=()=>crypto.randomBytes(32).toString('hex');
const code=()=>crypto.randomBytes(5).toString('hex').toUpperCase();
const equal=(a,b)=>{const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&x.length>0&&crypto.timingSafeEqual(x,y)};
async function passHash(password,salt=crypto.randomBytes(16).toString('hex')){const key=await new Promise((ok,no)=>crypto.scrypt(password,salt,64,(e,k)=>e?no(e):ok(k)));return {salt,hash:Buffer.from(key).toString('hex')}}
function mountGrowth(app,{pool,rateLimit,adminOnly}){
 async function db(res){if(!pool){res.status(503).json({error:'Member accounts are not connected yet. Please try again later.'});return false}return true}
 async function campaign(){const r=await pool.query('SELECT starts_at,ends_at FROM growth_campaign WHERE id=1');return r.rows[0]}
 async function byToken(t){if(!pool||!/^[a-f0-9]{64}$/i.test(String(t||'')))return null;const r=await pool.query('SELECT u.id,u.name,u.email,u.referral_code,u.points,u.free_ads_remaining,u.created_at FROM growth_sessions s JOIN growth_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()',[sha(t)]);return r.rows[0]||null}
 const current=req=>byToken(req.get('x-user-token'));
 async function rewardReferral(userId){const r=await pool.query('UPDATE growth_users SET points=points+$2,referral_rewarded_at=NOW() WHERE id=$1 AND referred_by IS NOT NULL AND referral_rewarded_at IS NULL RETURNING referred_by',[userId,REFERRAL_POINTS]);if(r.rowCount)await pool.query('INSERT INTO growth_referral_rewards(referrer_id,referred_id,points) VALUES($1,$2,$3) ON CONFLICT(referred_id) DO NOTHING',[r.rows[0].referred_by,userId,REFERRAL_POINTS])}
 app.get('/join',(req,res)=>{res.set('Cache-Control','no-store');res.sendFile(path.join(__dirname,'join.html'))});
 app.get('/api/growth/config',rateLimit({windowMs:60000,max:60}),async(req,res)=>{if(!await db(res))return;const c=await campaign();res.set('Cache-Control','no-store');res.json({ok:true,active:!!c&&new Date(c.ends_at).getTime()>Date.now(),welcomeAds:WELCOME_ADS,referralPoints:REFERRAL_POINTS,endsAt:c?.ends_at||null})});
 app.post('/api/growth/register',rateLimit({windowMs:600000,max:8}),async(req,res)=>{
  if(!await db(res))return;
  const name=clean(req.body?.name,80),email=clean(req.body?.email,180).toLowerCase(),password=String(req.body?.password||''),ref=clean(req.body?.referralCode,20).toUpperCase();
  if(name.length<2||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<10||password.length>128)return res.status(400).json({error:'Enter your name, valid email and a password of at least 10 characters.'});
  const c=await campaign();if(!c||new Date(c.ends_at).getTime()<=Date.now())return res.status(410).json({error:'The 14-day welcome campaign has ended.'});
  const referrer=ref?await pool.query('SELECT id FROM growth_users WHERE referral_code=$1',[ref]):{rows:[]};if(ref&&!referrer.rows.length)return res.status(400).json({error:'Referral code not found.'});
  const creds=await passHash(password),id=crypto.randomUUID(),refCode=code();
  try{await pool.query('INSERT INTO growth_users(id,name,email,password_salt,password_hash,referral_code,referred_by,free_ads_remaining) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,name,email,creds.salt,creds.hash,refCode,referrer.rows[0]?.id||null,WELCOME_ADS]);const t=token();await pool.query('INSERT INTO growth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+($3 * INTERVAL \\'1 day\\'))',[sha(t),id,SESSION_DAYS]);return res.status(201).json({ok:true,token:t,user:await byToken(t),campaignEndsAt:c.ends_at})}catch(e){if(e.code==='23505')return res.status(409).json({error:'An account with this email already exists. Please sign in.'});throw e}
 });
 app.post('/api/growth/login',rateLimit({windowMs:600000,max:12}),async(req,res)=>{
  if(!await db(res))return;const email=clean(req.body?.email,180).toLowerCase(),password=String(req.body?.password||'');const r=await pool.query('SELECT id,password_salt,password_hash FROM growth_users WHERE email=$1',[email]);if(!r.rows.length)return res.status(401).json({error:'Email or password is incorrect.'});const p=await passHash(password,r.rows[0].password_salt);if(!equal(p.hash,r.rows[0].password_hash))return res.status(401).json({error:'Email or password is incorrect.'});const t=token();await pool.query('INSERT INTO growth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+($3 * INTERVAL \\'1 day\\'))',[sha(t),r.rows[0].id,SESSION_DAYS]);res.json({ok:true,token:t,user:await byToken(t)});
 });
 app.get('/api/growth/me',rateLimit({windowMs:60000,max:60}),async(req,res)=>{if(!await db(res))return;const u=await current(req);if(!u)return res.status(401).json({error:'Please sign in again.'});const [c,r]=await Promise.all([campaign(),pool.query('SELECT COUNT(*)::int AS total,COALESCE(SUM(points),0)::int AS points_earned FROM growth_referral_rewards WHERE referrer_id=$1',[u.id])]);res.set('Cache-Control','no-store');res.json({ok:true,user:u,referralUrl:(process.env.PUBLIC_BASE_URL||'https://sokoads.onrender.com')+'/join?ref='+encodeURIComponent(u.referral_code),referralCount:r.rows[0].total,referralPoints:r.rows[0].points_earned,campaignEndsAt:c?.ends_at||null,campaignActive:!!c&&new Date(c.ends_at).getTime()>Date.now()})});
 app.post('/api/growth/logout',rateLimit({windowMs:60000,max:20}),async(req,res)=>{if(!await db(res))return;const t=req.get('x-user-token');if(t)await pool.query('DELETE FROM growth_sessions WHERE token_hash=$1',[sha(t)]);res.json({ok:true})});
 app.get('/api/admin/growth',rateLimit({windowMs:60000,max:20}),adminOnly,async(req,res)=>{if(!await db(res))return;const [m,r,c]=await Promise.all([pool.query('SELECT COUNT(*)::int AS total,COALESCE(SUM(points),0)::int AS points_outstanding,COALESCE(SUM(free_ads_remaining),0)::int AS free_ads_remaining FROM growth_users'),pool.query('SELECT COUNT(*)::int AS successful_referrals,COALESCE(SUM(points),0)::int AS points_awarded FROM growth_referral_rewards'),campaign()]);res.json({ok:true,members:m.rows[0],referrals:r.rows[0],campaign:c})});
 return {
  async init(){
   await pool.query('CREATE TABLE IF NOT EXISTS growth_campaign(id INTEGER PRIMARY KEY CHECK(id=1),starts_at TIMESTAMPTZ NOT NULL,ends_at TIMESTAMPTZ NOT NULL)');
   await pool.query('CREATE TABLE IF NOT EXISTS growth_users(id UUID PRIMARY KEY,name VARCHAR(80) NOT NULL,email VARCHAR(180) UNIQUE NOT NULL,password_salt TEXT NOT NULL,password_hash TEXT NOT NULL,referral_code VARCHAR(20) UNIQUE NOT NULL,referred_by UUID REFERENCES growth_users(id),points INTEGER NOT NULL DEFAULT 0 CHECK(points>=0),free_ads_remaining INTEGER NOT NULL DEFAULT 0 CHECK(free_ads_remaining>=0),referral_rewarded_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
   await pool.query('CREATE TABLE IF NOT EXISTS growth_sessions(token_hash TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES growth_users(id) ON DELETE CASCADE,expires_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
   await pool.query('CREATE INDEX IF NOT EXISTS growth_sessions_expiry_idx ON growth_sessions(expires_at)');
   await pool.query('CREATE TABLE IF NOT EXISTS growth_referral_rewards(id BIGSERIAL PRIMARY KEY,referrer_id UUID NOT NULL REFERENCES growth_users(id),referred_id UUID UNIQUE NOT NULL REFERENCES growth_users(id),points INTEGER NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
   await pool.query('INSERT INTO growth_campaign(id,starts_at,ends_at) VALUES(1,NOW(),NOW()+($1 * INTERVAL \\'1 day\\')) ON CONFLICT(id) DO NOTHING',[CAMPAIGN_DAYS]);
  },
  async applyWelcomeAd(req,ad){
   const supplied=req.get('x-user-token');if(!supplied)return false;const u=await byToken(supplied);if(!u){const e=new Error('Member session invalid. Please sign in again.');e.status=401;throw e}
   const c=await campaign();if(!c||new Date(c.ends_at).getTime()<=Date.now()){const e=new Error('The 14-day welcome campaign has ended.');e.status=410;throw e}
   const used=await pool.query('UPDATE growth_users SET free_ads_remaining=free_ads_remaining-1 WHERE id=$1 AND free_ads_remaining>0 RETURNING id',[u.id]);if(!used.rowCount){const e=new Error('Your 3 free ad credits have been used. Choose a paid advertising package.');e.status=409;throw e}
   const now=new Date();ad.status='Paid';ad.packageType='Welcome Free';ad.packageAmount=0;ad.packageDurationDays=7;ad.paidAt=now.toISOString();ad.paidUntil=new Date(now.getTime()+7*86400000).toISOString();ad.welcomeMemberId=u.id;ad.featured=false;ad.moderationStatus=ad.moderationStatus==='review'?'review':'approved';return true;
  },
  async completeFirstAdReferral(userId){await rewardReferral(userId)}
 };
}
module.exports={mountGrowth};
