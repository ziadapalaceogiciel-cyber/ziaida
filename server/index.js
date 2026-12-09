'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const storage = () => require('./db');
const { ROLES, publicState, staffPatch, clientFields } = require('./state-policy');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const publicDir = path.join(__dirname,'public');
const staticOptions = { index:false, redirect:false };
const staffTTL = 12 * 3600 * 1000;
const tabletTTL = 30 * 86400 * 1000;
const nameFor = name => String(name || '').trim().toLowerCase();
const version = raw => crypto.createHash('sha256').update(raw).digest('hex');
const accountFor = (s,name) => (s.accounts || []).find(a=>nameFor(a.name)===nameFor(name));
const permittedAccount = a => a && a.active !== false && ROLES.has(a.role);
const safeEqual = (a,b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());

function createApp(database = storage(), env = process.env) {
  const app=express();
  app.disable('x-powered-by');
  if(env.PMS_TRUST_PROXY === '1') app.set('trust proxy',1);
  const sessions=new Map(), attempts=new Map();
  const route = fn => (req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
  const read = async () => {
    const raw=await database.readState();
    return {raw,state:JSON.parse(raw)};
  };
  const sid = req => /(?:^|;\s*)zp_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const options = req => ({httpOnly:true, sameSite:'strict', path:'/', secure:!['localhost','127.0.0.1','::1','[::1]'].includes(req.hostname)});
  function issue(req,res,user,ttl) {
    sessions.delete(sid(req));
    const token=crypto.randomBytes(32).toString('hex');
    for(const [key,x] of sessions) if(x.expires <= Date.now()) sessions.delete(key);
    if(sessions.size>=5000) sessions.delete(sessions.keys().next().value);
    sessions.set(token,{...user,expires:Date.now()+ttl});
    res.cookie('zp_session',token,{...options(req),maxAge:ttl});
  }
  function session(req,res,next) {
    const token=sid(req), existing=sessions.get(token);
    if(!existing || existing.expires<=Date.now()) {
      sessions.delete(token);
      return res.status(401).json({error:'session_required'});
    }
    req.pmsSession=existing;
    return next();
  }
  function current(req,s) {
    const sess=req.pmsSession;
    if(sess.room) return (s.rooms || []).some(r=>String(r.no)===sess.room) ? {room:sess.room} : null;
    const a=accountFor(s,sess.name);
    return permittedAccount(a) && a.role===sess.role ? {name:a.name,role:a.role} : null;
  }
  function rate(req,res,next) {
    const now=Date.now();
    for(const [k,h] of attempts) if(h.until <= now) attempts.delete(k);
    const k=req.ip;
    const limit=attempts.get(k) || {until:now+60_000,n:0};
    if(limit.n>=30 || (attempts.size>=4000 && !attempts.has(k))) return res.status(429).json({error:'rate_limit'});
    limit.n++;attempts.set(k,limit);next();
  }
  const payload = (s,user,raw) => ({user,state:publicState(s,user),version:version(raw),writable:clientFields(user)});
  const invalid = res => res.status(401).json({error:'session_required'});

  app.get('/',(req,res)=>res.sendFile(path.join(publicDir,'index.html')));
  app.use(express.static(publicDir,staticOptions));
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(!['GET','HEAD'].includes(req.method) && req.get('X-PMS-Request')!=='1') return res.status(403).json({error:'request_header_required'});
    next();
  });
  app.use('/api',express.json({limit:'10mb',strict:true}));

  app.post('/api/login',rate,route(async(req,res)=>{
    const {name,password,role}=req.body || {};
    if(typeof name!=='string' || !name.trim() || name.length>100 || typeof password!=='string' || !password || password.length>128)
      return res.status(400).json({error:'invalid_fields'});
    const {raw,state}=await read(), a=accountFor(state,name);
    if(!permittedAccount(a) || (role && role!==a.role) || !(await database.verifyPassword(a.name,password)))
      return res.status(401).json({error:'invalid_credentials'});
    const user={name:a.name,role:a.role};
    issue(req,res,user,staffTTL);
    res.json(payload(state,user,raw));
  }));

  function pairPassword(password) {
    const secret=env.PMS_TABLET_PAIR_PASSWORD || '';
    return secret.length>=12 && typeof password==='string' && password.length<=256 && safeEqual(secret,password);
  }
  app.post('/api/tablet/pair',rate,route(async(req,res)=>{
    const {room,password}=req.body || {};
    if(!pairPassword(password)) return res.status(401).json({error:'invalid_pairing'});
    const {raw,state}=await read();
    const user={room:String(room || '')};
    if(!(state.rooms || []).some(r=>String(r.no)===user.room)) return res.status(422).json({error:'unknown_room'});
    issue(req,res,user,tabletTTL);
    res.json(payload(state,user,raw));
  }));
  app.post('/api/logout',rate,route(async(req,res)=>{
    if(sessions.get(sid(req))?.room && !pairPassword(req.body?.password)) return res.status(401).json({error:'invalid_pairing'});
    sessions.delete(sid(req));
    res.clearCookie('zp_session',options(req)).status(204).end();
  }));
  app.get('/api/state',session,route(async(req,res)=>{
    const {raw,state}=await read(), user=current(req,state);
    if(!user) return invalid(res);
    const tag=version(raw);
    if(req.get('If-None-Match') === '"' + tag + '"') return res.status(304).end();
    res.json(payload(state,user,raw));
  }));
  app.put('/api/state',session,route(async(req,res)=>{
    const {raw,state}=await read(), user=current(req,state);
    if(!user) return invalid(res);
    const {version:expected,patch}=req.body || {};
    if(expected!==version(raw)) return res.status(409).json({error:'stale_revision'});
    const next=staffPatch(state,patch,user);
    const encoded=JSON.stringify(next);
    if(encoded!==raw && !(await database.replaceState(raw,encoded))) return res.status(409).json({error:'stale_revision'});
    res.json(payload(next,user,encoded));
  }));

  app.post('/api/accounts/password',session,rate,route(async(req,res)=>{
    const {name,password,currentPassword}=req.body || {};
    if(typeof name!=='string' || !name.trim() || name.length>100 || typeof password!=='string' || password.length<12 || password.length>128)
      return res.status(400).json({error:'invalid_fields'});
    const {state}=await read(), user=current(req,state);
    if(!user) return invalid(res);
    if(user.room) return res.status(403).json({error:'forbidden'});
    const self=nameFor(user.name)===nameFor(name);
    if(self) {
      if(typeof currentPassword!=='string' || currentPassword.length>128 || !(await database.verifyPassword(user.name,currentPassword)))
        return res.status(403).json({error:'invalid_password'});
    } else if(user.role!=='Administrateur') return res.status(403).json({error:'forbidden'});
    const a=accountFor(state,name);
    await database.setPassword(a?.name || name.trim(),password);
    for(const [key,record] of sessions) if(nameFor(record.name)===nameFor(name) && (!self || key!==sid(req))) sessions.delete(key);
    res.json({ok:true});
  }));

  app.use('/api',(req,res)=>res.status(404).json({error:'not_found'}));
  app.use((error,req,res,next)=>{
    if(res.headersSent) return next(error);
    const status=error.status>=400 && error.status<500 ? error.status : 500;
    if(status===500) console.error('PMS request failed:',error.name);
    res.status(status).json({error:status===500?'server_error':error.type || error.message});
  });
  return app;
}

async function start() {
  const db = storage();
  await db.connect();
  const raw=await db.readState(), data=JSON.parse(raw);
  if(!(data.accounts || []).length) {
    const name=(process.env.PMS_ADMIN_NAME || 'Admin').trim();
    const password=process.env.PMS_ADMIN_PASSWORD || '';
    if(!name || name.length>100 || password.length<12 || password.length>128)
      throw new Error('A fresh installation needs PMS_ADMIN_PASSWORD (12–128 characters).');
    await db.setPassword(name,password);
    const first={...data,accounts:[{id:1,name,role:'Administrateur',active:true}]};
    if(!await db.replaceState(raw,JSON.stringify(first))) throw new Error('Concurrent bootstrap; restart.');
  }
  createApp().listen(PORT,HOST,()=>console.log('Ziaida PMS listening on port '+PORT));
}
if(require.main===module) start().catch(err=>{console.error('Ziaida startup failed:',err.message);process.exitCode=1;});
module.exports={createApp};
