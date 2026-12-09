'use strict';

const FIELDS = 'rooms clients reservations hkTasks maint menu tables spaServices spaBookings footFields footBookings poolEntries poolPlanning stock staff transactions cashClosures handoffNotes preventiveMaint payrollRuns dndRooms stockMovements roomTypes accounts requests settings typePrices activity seasons weekendPct manualDocs restaurantOrders'.split(' ');
const ARRAYS = new Set(FIELDS.filter(k => !['settings', 'typePrices', 'weekendPct'].includes(k)));
const words = s => s.split(' ').filter(Boolean);
const BASIC = words('rooms roomTypes settings typePrices seasons weekendPct');
const FRONT = words('rooms clients reservations hkTasks dndRooms transactions requests handoffNotes manualDocs cashClosures');
const SCOPES = {
  Administrateur: [FIELDS, FIELDS],
  Direction: [FIELDS.filter(k => k !== 'accounts'), FIELDS.filter(k => k !== 'accounts')],
  'Réceptionniste': [BASIC.concat(FRONT), FRONT],
  'Responsable réservations': [BASIC.concat(words('clients reservations transactions')), words('rooms clients reservations transactions')],
  Caissier: [BASIC.concat(words('clients reservations transactions cashClosures hkTasks dndRooms manualDocs')), words('rooms clients reservations transactions cashClosures hkTasks dndRooms manualDocs')],
  'Responsable restaurant': [BASIC.concat(words('menu tables stock requests stockMovements restaurantOrders')), words('menu tables stock requests stockMovements restaurantOrders transactions')],
  'Responsable spa': [BASIC.concat(words('spaServices spaBookings requests')), words('spaServices spaBookings requests transactions')],
  'Responsable piscine': [BASIC.concat(words('poolEntries poolPlanning requests')), words('poolEntries poolPlanning requests transactions')],
  Housekeeping: [BASIC.concat(words('hkTasks dndRooms requests')), words('hkTasks rooms dndRooms requests')],
  Maintenance: [BASIC.concat(words('maint preventiveMaint')), words('maint rooms preventiveMaint')],
  Comptable: [BASIC.concat(words('transactions cashClosures staff payrollRuns manualDocs')), words('transactions cashClosures payrollRuns manualDocs settings')],
  'Responsable stock': [BASIC.concat(words('stock stockMovements')), words('stock stockMovements')],
};
const ROLES = new Set(Object.keys(SCOPES));
const SERVICE = new Set(['Responsable restaurant','Responsable spa','Responsable piscine']);
const REQUEST_TYPES = new Map([
  ['Responsable restaurant',new Set(['rs','table'])],
  ['Responsable spa',new Set(['spa'])],
  ['Responsable piscine',new Set(['pool'])],
  ['Housekeeping',new Set(['menage'])],
]);
const CATEGORIES = new Map([
  ['Responsable restaurant',new Set(['Restaurant','Room service'])],
  ['Responsable spa',new Set(['Spa'])],
]);
const settingKeys = words('name wifiName wifiPass breakfastHours restaurantHours spaHours poolHours');
const has = (o,k) => Object.hasOwn(o,k);
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o && has(o,k)).map(k => [k,o[k]]));
const noPasswords = a => Array.isArray(a) ? a.map(x => pick(x, ['id','name','role','active'])) : [];
const blank = k => ARRAYS.has(k) ? [] : k === 'weekendPct' ? 0 : {};
function safeSettings(o) {
  const out = {...o};
  delete out.tabletPassword;
  return out;
}
function visibleSettings(o, open) {
  return open ? safeSettings(o) : pick(o, settingKeys);
}
function same(a,b) { return JSON.stringify(a) === JSON.stringify(b); }
function fail(status, code) { throw Object.assign(new Error(code), {status}); }

function publicState(state, user) {
  const result = {};
  if(user.room) {
    const room = String(user.room);
    const current = state.reservations?.find(r => String(r.room) === room && r.status === 'inhouse');
    return {
      rooms: (state.rooms || []).filter(r => String(r.no) === room).map(r => pick(r, ['no','type','status'])),
      reservations: current ? [{...pick(current, ['id','room','status','arrTxt','depTxt','folio']), client: String(current.client || '').trim().split(/\s+/)[0]}] : [],
      requests: (state.requests || []).filter(r => String(r.room) === room && current && (r.stayId === current.id || (!r.stayId && r.client === current.client))).map(r => pick(r, ['id','room','kind','label','detail','amount','time','status','progress','stayId'])),
      dndRooms: (state.dndRooms || []).map(String).filter(r => r === room),
      settings: {...visibleSettings(state.settings,false), autoValidate: {}},
      menu: (state.menu || []).map(m => pick(m, ['id','name','cat','price','desc','available','photo','image'])),
      spaServices: (state.spaServices || []).map(m => pick(m, ['id','name','price','duration','desc','label','dur'])),
      poolPlanning: (state.poolPlanning || []).map(m => pick(m,['id','label','name','day','time','start','end','date','capacity'])),
    };
  }
  for(const k of SCOPES[user.role][0]) {
    if (!has(state,k)) continue;
    result[k] = k === 'accounts' ? noPasswords(state[k])
      : k === 'settings' ? visibleSettings(state[k], ['Administrateur','Direction','Comptable','Réceptionniste'].includes(user.role)) : state[k];
  }
  if(user.role !== 'Administrateur') result.accounts = [{name:user.name,role:user.role,active:true}];
  if(REQUEST_TYPES.has(user.role)) result.requests=(state.requests || []).filter(r => REQUEST_TYPES.get(user.role).has(r.kind));
  if(SERVICE.has(user.role)) {
    result.reservations = (state.reservations || []).filter(r => r.status === 'inhouse').map(r => ({
      ...pick(r,['id','room','status','client','arr','dep','arrTxt','depTxt']),
      folio:(r.folio || []).filter(f=>CATEGORIES.get(user.role)?.has(f.cat)),
    }));
  }
  return result;
}

function validateReservations(before, after) {
  const active = r => ['confirmee','inhouse'].includes(r.status);
  const slots = r => [String(r.room),r.arr,r.dep,r.status];
  const ids = new Set();
  for(const r of after) {
    if(!r || !['number','string'].includes(typeof r.id) || ids.has(String(r.id))) fail(422,'invalid_reservation_id');
    ids.add(String(r.id));
    if(!active(r)) continue;
    const prev = before.find(a=>String(a.id)===String(r.id));
    if(prev && same(slots(prev),slots(r))) continue;
    if(!r.room || !Number.isInteger(r.arr) || !Number.isInteger(r.dep) || r.arr>=r.dep) fail(422,'invalid_reservation_dates');
    if(after.some(o => o !== r && active(o) && String(o.room)===String(r.room) && r.arr<o.dep && r.dep>o.arr)) fail(422,'room_overlap');
  }
}

function tabletPatch(state, patch, room) {
  const stay=(state.reservations || []).find(r=>String(r.room)===room && r.status==='inhouse');
  if(!stay) fail(403,'no_active_stay');
  if(Object.keys(patch).some(k=>!['requests','dndRooms'].includes(k))) fail(403,'forbidden_field');
  const next={...state};
  if(has(patch,'dndRooms')) {
    if(!Array.isArray(patch.dndRooms) || patch.dndRooms.length>1 || patch.dndRooms.some(r=>String(r)!==room)) fail(422,'bad_room');
    next.dndRooms=(state.dndRooms || []).filter(r=>String(r)!==room).concat(patch.dndRooms.map(String));
  }
  if(has(patch,'requests')) {
    const submitted=patch.requests;
    if(!Array.isArray(submitted) || submitted.length>200) fail(422,'bad_requests');
    const original=state.requests || [];
    const visible=publicState(state,{room}).requests;
    const fresh=[];
    const seen=new Set();
    for(const r of submitted) {
      if(!r || typeof r!=='object' || seen.has(String(r.id)) || String(r.room)!==room) fail(422,'bad_request');
      seen.add(String(r.id));
      const old=original.find(o=>String(o.id)===String(r.id));
      if(old) {
        const shown=visible.find(o=>String(o.id)===String(r.id));
        if(!shown) fail(403,'forbidden_request');
        if(!same(r,shown) && !(old.status==='attente' && same(r,{...shown,status:'annulee-client'}))) fail(403,'forbidden_request_change');
      } else {
        if(!Number.isSafeInteger(r.id) || r.status!=='attente' || !['menage','rs','table','spa','pool','note','lateco','probleme','reception','maintenance','sport','foot'].includes(r.kind)
          || typeof r.label!=='string' || r.label.length>200 || typeof r.detail!=='string' || r.detail.length>2000
          || typeof r.amount!=='number' || !Number.isFinite(r.amount) || r.amount<0 || r.amount>100000) fail(422,'bad_request_fields');
        fresh.push({...pick(r,['id','kind','label','detail','amount']),room,stayId:stay.id,client:stay.client,status:'attente',time:new Date().toISOString()});
      }
    }
    next.requests=fresh.concat(original.map(o => visible.some(v=>v.id===o.id) && o.status==='attente' && submitted.some(r=>r.id===o.id && r.status==='annulee-client') ? {...o,status:'annulee-client'} : o));
  }
  return next;
}

function staffPatch(state, patch, user) {
  if(!patch || typeof patch!=='object' || Array.isArray(patch)) fail(422,'invalid_state');
  if(user.room) return tabletPatch(state,patch,String(user.room));
  const writable = new Set(clientFields(user));
  const next={...state};
  for(const [k,v] of Object.entries(patch)) {
    if(!writable.has(k)) fail(403,'forbidden_field');
    if(ARRAYS.has(k) && (!Array.isArray(v) || v.length>50000)) fail(422,'invalid_field');
    if((k==='settings'||k==='typePrices') && (!v || typeof v!=='object'||Array.isArray(v))) fail(422,'invalid_field');
    if(k==='weekendPct' && (typeof v!=='number'||!Number.isFinite(v))) fail(422,'invalid_field');
    if(k==='activity') {
      const prior=state.activity || [];
      const signatures=new Set((publicState(state,user).activity || []).map(a=>JSON.stringify(pick(a,['action','detail','t','who','role']))));
      const added=v.filter(a=>a && typeof a.action==='string' && !signatures.has(JSON.stringify(pick(a,['action','detail','t','who','role'])))).slice(0,25);
      next.activity=added.map(a=>({action:a.action.slice(0,120),detail:String(a.detail || '').slice(0,400),t:new Date().toISOString(),who:user.name,role:user.role})).concat(prior).slice(0,300);
      continue;
    }
    if(k==='requests' && REQUEST_TYPES.has(user.role)) {
      const kinds=REQUEST_TYPES.get(user.role);
      const current=state.requests || [];
      const given=new Map(v.map(r=>[r?.id,r]));
      if(given.size!==v.length || v.some(r=>!r || !kinds.has(r.kind) || !current.some(o=>o.id===r.id && o.kind===r.kind))) fail(403,'forbidden_request');
      next.requests=current.map(r=>{
        const x=given.get(r.id);
        if(!x) return r;
        if(!['attente','validee','refusee','annulee-client'].includes(x.status)
          || (x.progress && !['recue','preparation','route','livree'].includes(x.progress))) fail(422,'invalid_request_status');
        return {...r,status:x.status,progress:x.progress};
      });
      continue;
    }
    if(k==='reservations' && CATEGORIES.has(user.role)) {
      const visible=publicState(state,user).reservations;
      const proposed=new Map(v.map(r=>[r?.id,r]));
      if(proposed.size!==v.length || v.length!==visible.length) fail(403,'forbidden_charge');
      const added=new Map();
      for(const current of visible) {
        const r=proposed.get(current.id), existing=current.folio;
        if(!r || !Array.isArray(r.folio) || !same({...r,folio:existing},current) || !same(r.folio.slice(0,existing.length),existing)) fail(403,'forbidden_charge');
        const charges=r.folio.slice(existing.length);
        if(charges.length>40 || charges.some(a=>!a || !CATEGORIES.get(user.role).has(a.cat) || typeof a.label!=='string' || a.label.length>450 || !Number.isFinite(a.amount) || a.amount<=0 || a.amount>100000)) fail(422,'invalid_charge');
        added.set(r.id,charges.map(a=>({...pick(a,['label','cat','amount','day']),by:user.name})));
      }
      next.reservations=(state.reservations || []).map(r=>added.get(r.id)?.length ? {...r,folio:(r.folio || []).concat(added.get(r.id))} : r);
      continue;
    }
    if(k==='reservations') validateReservations(state.reservations || [],v);
    if(k==='accounts') {
      const clean=noPasswords(v);
      const active=clean.filter(a=>a.role==='Administrateur' && a.active!==false);
      if(!active.length || clean.some(a=>!ROLES.has(a.role) || typeof a.active!=='boolean' || typeof a.name!=='string' || !a.name.trim() || a.name.trim().length>100)
        || new Set(clean.map(a=>a.name.trim().toLowerCase())).size!==clean.length) fail(422,'invalid_accounts');
      next[k]=clean; continue;
    }
    if(k==='settings') {next[k]=safeSettings(v);continue;}
    if(k==='transactions' && (SERVICE.has(user.role) || user.role==='Responsable réservations')) {
      const previous=state.transactions || [];
      const byId=new Map(previous.map(t=>[String(t.id),t]));
      const additions=v.filter(t=>t && !byId.has(String(t.id)));
      if(additions.length>40 || additions.some(t=>!t.id || typeof t.amount!=='number' || t.amount<=0 || t.amount>1000000)) fail(422,'bad_transaction');
      next[k]=additions.concat(previous);continue;
    }
    next[k]=v;
  }
  return next;
}

function clientFields(user) {
  return user.room ? ['requests','dndRooms']
    : [...new Set(SCOPES[user.role][1].concat('activity', CATEGORIES.has(user.role)?['reservations']:[]))];
}
module.exports={ROLES, FIELDS, publicState, staffPatch, validateReservations, clientFields, blank, safeSettings};
