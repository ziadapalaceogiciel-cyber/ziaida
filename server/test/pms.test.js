'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {createApp}=require('../index');
const {validateReservations,publicState}=require('../state-policy');
const fixture={
  accounts:[{name:'Administrator Test',active:true,role:'Administrateur'},{name:'Ménage Test',active:true,role:'Housekeeping'}],
  settings:{name:'Hôtel fictif',tabletPassword:'legacy-placeholder'},
  rooms:[{no:'101',type:'Standard'},{no:'102',type:'Standard'}],
  clients:[{name:'Voyageur Exemple',doc:'FICTIF'}],
  reservations:[{id:'A',room:'101',arr:100,dep:102,status:'inhouse',client:'Voyageur Exemple',doc:'FICTIF'},
                {id:'B',room:'102',arr:100,dep:102,status:'inhouse',client:'Autre Voyageur'}],
  requests:[],
};
async function setup(t,data=fixture) {
  let raw=JSON.stringify(data);
  const db={
    readState:async()=>raw,
    replaceState:async(expected,next)=>{if(raw!==expected)return false;raw=next;return true;},
    verifyPassword:async(name,password)=>password==='test-password-012',
  };
  const server=createApp(db,{PMS_TABLET_PAIR_PASSWORD:'fixture-pair-0123'}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  async function request(path,{cookie,body,method,headers={}}={}) {
    return fetch(base+path,{
      method:method || (body===undefined?'GET':'POST'),
      headers:{...headers,'X-PMS-Request':'1','Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},
      body:body===undefined?undefined:JSON.stringify(body)
    });
  }
  async function login(name='Administrator Test') {
    const r=await request('/api/login',{body:{name,password:'test-password-012'}});
    assert.equal(r.status,200);
    const cookie=r.headers.get('set-cookie');
    assert.match(cookie,/HttpOnly/i);assert.match(cookie,/SameSite=Strict/i);
    return {cookie:cookie.split(';')[0],data:await r.json()};
  }
  return {request,login,read:()=>JSON.parse(raw)};
}
test('staff can sign in, refresh and sign out with an individual session',async t=>{
  const {request,login}=await setup(t);
  assert.equal((await request('/api/state')).status,401);
  const {cookie,data}=await login();
  assert.equal(data.user.role,'Administrateur');
  assert.equal(data.state.settings.tabletPassword,undefined);
  assert.equal((await request('/api/state',{cookie})).status,200);
  assert.equal((await request('/api/logout',{cookie,body:{}})).status,204);
  assert.equal((await request('/api/state',{cookie})).status,401);
});
test('housekeeping only receives the fields that its duties require',async t=>{
  const {request,login}=await setup(t);
  const {cookie,data}=await login('Ménage Test');
  assert.equal(data.state.clients,undefined);
  assert.equal(data.state.reservations,undefined);
  assert.deepEqual(data.state.accounts,[{name:'Ménage Test',role:'Housekeeping',active:true}]);
  assert.equal((await request('/api/state',{cookie,method:'PUT',body:{version:data.version,patch:{hkTasks:[{id:1,room:'101'}]}}})).status,200);
});
test('two staff on one revision cannot silently overwrite each other',async t=>{
  const {request,login,read}=await setup(t);
  const {cookie,data}=await login();
  const old=data.state.reservations;
  const send=(id,room)=>request('/api/state',{method:'PUT',cookie,
      body:{version:data.version,patch:{reservations:[...old,{id,room,arr:104,dep:106,status:'confirmee'}]}}});
  const results=await Promise.all([send('First','101'),send('Second','102')]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(read().reservations.length,3);
});
test('booking validation rejects overlaps and permits same-day turnover',()=>{
  const existing=fixture.reservations;
  assert.throws(()=>validateReservations(existing,[...existing,{id:'C',room:'101',arr:101,dep:104,status:'confirmee'}]),/room_overlap/);
  assert.doesNotThrow(()=>validateReservations(existing,[...existing,{id:'C',room:'101',arr:102,dep:104,status:'confirmee'}]));
});
test('tablet data and requests belong to the room and never contain identity documents',async t=>{
  const {request,read}=await setup(t);
  const r=await request('/api/tablet/pair',{body:{room:'101',password:'fixture-pair-0123'}});
  assert.equal(r.status,200);
  const data=await r.json(),cookie=r.headers.get('set-cookie').split(';')[0];
  assert.deepEqual(data.state.rooms.map(r=>r.no),['101']);
  assert.equal(data.state.reservations.length,1);
  assert.equal(data.state.reservations[0].client,'Voyageur');
  assert.equal(data.state.reservations[0].doc,undefined);
  assert.equal(data.state.clients,undefined);
  const id=Date.now();
  const saved=await request('/api/state',{cookie,method:'PUT',body:{version:data.version,patch:{requests:[{id,room:'101',kind:'menage',label:'Ménage',detail:'Test',status:'attente',amount:0}]}}});
  assert.equal(saved.status,200);
  assert.equal(read().requests[0].stayId,'A');
  const later={...read(),reservations:[{id:'Next',status:'inhouse',room:'101',client:'Autre Réservation'}]};
  assert.deepEqual(publicState(later,{room:'101'}).requests,[]);
});




test('restaurant adds only its own charge while existing reservations and charges are retained',()=>{
  const {staffPatch}=require('../state-policy');
  const user={name:'Service Restaurant',role:'Responsable restaurant'};
  const s={...fixture,requests:[{id:10,kind:'rs',status:'attente'},{id:11,kind:'spa',status:'attente'}],
    reservations:fixture.reservations.map((r,i)=>({...r,folio:i?[]:[{label:'Soin',amount:100,cat:'Spa'}]}))};
  const projected=publicState(s,user);
  assert.deepEqual(projected.requests.map(r=>r.id),[10]);
  const modified=projected.reservations.map((r,i)=>i?r:{...r,folio:[...r.folio,{label:'Dîner',cat:'Restaurant',amount:150}]});
  const next=staffPatch(s,{reservations:modified,requests:[{...projected.requests[0],status:'validee'}]},user);
  assert.equal(next.reservations[0].folio.length,2);
  assert.equal(next.reservations[0].folio[1].by,user.name);
  assert.equal(next.reservations[0].doc,'FICTIF');
  assert.equal(next.requests[1].status,'attente');
});
