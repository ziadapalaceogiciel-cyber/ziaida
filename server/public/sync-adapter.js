/* Authenticated PMS synchronization. Personal data stays in memory. */
(() => {
  const oldKeys=['zp-pms-data-v1','zp-pms-session-v1','zp-tablet-room'];
  for (const key of oldKeys) {
    try { localStorage.removeItem(key); sessionStorage.removeItem(key); } catch {}
  }
  let ui, user, version, baseline, pending, running, installing, conflict, timer;
  let allowed = new Set();
  const different=(a,b)=>JSON.stringify(a)!==JSON.stringify(b);
  const clone=o=>JSON.parse(JSON.stringify(o));
  const uid=u=>u ? (u.room?'tablette:'+u.room:u.role+':'+u.name) : '';
  function notice(message, canReload=false) {
    let element=document.getElementById('zp-sync-status');
    if(!element) {
      element=document.createElement('aside'); element.id='zp-sync-status'; element.setAttribute('role','status');
      element.style.cssText='position:fixed;bottom:14px;right:14px;z-index:999999;max-width:460px;padding:12px;background:#fff6d6;color:#361e0f;border:1px solid #aa742b;border-radius:8px;font:14px system-ui';
      document.body.append(element);
    }
    element.replaceChildren(document.createTextNode(message));
    element.hidden=!message;
    if(canReload) {
      const b=document.createElement('button');b.type='button';b.textContent='Abandonner la modification locale et recharger';
      b.addEventListener('click',async()=>{
        if(!window.confirm('Abandonner les modifications non enregistrées sur ce poste ?')) return;
        pending=null; conflict=false; await poll(true);
      });
      element.append(document.createElement('br'),b);
    }
  }

  async function http(url,{method='GET',body,headers={}}={}) {
    return fetch(url,{method,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-PMS-Request':'1',...headers}});
  }
  async function install(e) {
    if(!ui || !e?.user) return;
    const changed=uid(user)!==uid(e.user);
    const missing=!user;
    installing=true;
    try {
      user=e.user;version=e.version;allowed=new Set(e.writable);
      await ui.apply(e.state,user,changed);
      baseline=clone(ui.snapshot());
      if(changed || missing) notice('');
    } finally {installing=false;}
  }
  async function expire(message) {
    const had=!!user;
    user=null;baseline=null;version=null;pending=null;conflict=false;allowed=new Set();
    clearTimeout(timer);
    if(had && ui) await ui.apply({},null,true);
    if(message) notice(message);
  }
  async function poll(force=false) {
    if(!ui || running || installing || (!force && (pending || conflict))) return false;
    running=true;
    try {
      const headers=!force && version ? {'If-None-Match':'"'+version+'"'} : {};
      const r=await http('/api/state',{headers});
      if(r.status===304) return true;
      if(r.status===401) {if(user) await expire('Session expirée : reconnectez-vous.');return false;}
      if(!r.ok) throw new Error('unavailable');
      const e=await r.json();
      if(!pending && !conflict) {await install(e);notice('');return true;}
      return false;
    } catch {
      if(user) notice('Connexion interrompue. Les données affichées peuvent être anciennes.');
      return false;
    } finally {running=false;if(pending && !conflict) schedule();}
  }
  function schedule(delay=200) {
    clearTimeout(timer);
    timer=setTimeout(flush,delay);
  }
  function submit(snapshot) {
    if(!ui || !user || !baseline || installing) return;
    const next=clone(snapshot);
    const changed=Object.keys(next).filter(k=>different(next[k],baseline[k]));
    if(!changed.length && !running && !conflict){pending=null; return;}
    if(!changed.length && !running) return;
    pending=next;
    if(!conflict) schedule();
  }
  async function flush() {
    if(!ui || !user || !pending || conflict) return;
    if (running || installing) {schedule();return;}
    running=true;
    let retry=0;
    try {
      const sent=pending;
      const changed=Object.keys(sent).filter(k=>different(sent[k],baseline[k]));
      const forbidden=changed.filter(k=>!allowed.has(k) && k!=='activity');
      if(forbidden.length) {
        conflict=true;
        notice('Modification non enregistrée : ce compte ne peut pas effectuer cette opération.',true); return;
      }
      const patch=Object.fromEntries(changed.filter(k=>allowed.has(k)).map(k=>[k,sent[k]]));
      if(!Object.keys(patch).length){baseline=sent;if(pending===sent)pending=null;return;}
      const r=await http('/api/state',{method:'PUT',body:{version,patch}});
      if(r.status===401){await expire('Session expirée. Les modifications non enregistrées doivent être ressaisies.');return;}
      if([403,409,422].includes(r.status)) {
        conflict=true;
        const error=(await r.json().catch(()=>({}))).error;
        const reason=r.status===409 ? 'Un autre poste a modifié les données. Votre modification n’a pas été enregistrée.'
          : error==='room_overlap' ? 'La chambre n’est plus disponible pour ces dates.'
          : 'Le serveur a refusé cette modification. Rien n’a été enregistré.';
        notice(reason,true);return;
      }
      if(!r.ok) throw new Error('save failed');
      const e=await r.json();
      version=e.version;
      notice('');
      if(pending===sent) {pending=null;await install(e);}
      else baseline=sent;
    } catch {
      notice('Enregistrement en attente : rétablissez la connexion et gardez cet écran ouvert.');retry=2500;
    } finally {running=false;if(pending&&!conflict)schedule(retry || 120);}
  }
  async function authenticate(endpoint,body) {
    if(!ui || running || pending || conflict) return false;
    running=true;
    try {
      const r=await http(endpoint,{method:'POST',body});
      if(!r.ok) return false;
      await install(await r.json());notice('');return true;
    } catch {return false;} finally {running=false;}
  }
  async function logout(password) {
    if(pending || conflict) {
      notice('Réglez d’abord les modifications non enregistrées avant de fermer cette session.',conflict);return false;
    }
    try {
      const r=await http('/api/logout',{method:'POST',body:{password}});
      if(!r.ok) return false;
      await expire();notice('');return true;
    } catch {return false;}
  }
  async function password(name,password,currentPassword) {
    try {return (await http('/api/accounts/password',{method:'POST',body:{name,password,currentPassword}})).ok;}
    catch {return false;}
  }
  window.addEventListener('beforeunload',event=>{
    if(pending){event.preventDefault();event.returnValue='';}
  });
  window.ZiaidaSync = {
    attach(next) {
      ui=next;void poll(true);
      const interval=setInterval(()=>{if(user)void poll();},4000);
      return()=>{clearInterval(interval);clearTimeout(timer);ui=null;};
    },submit,login:(name,password,role)=>authenticate('/api/login',{name,password,role}),
    pair:(room,password)=>authenticate('/api/tablet/pair',{room,password}),logout,password,
    get locked(){return conflict;},
  };
  window.dispatchEvent(new Event('ziaida-sync-ready'));
})();
