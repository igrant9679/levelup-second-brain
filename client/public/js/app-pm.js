/* ═══════════════════════════════════════════════════════════════════════════
 * app-pm.js — Project Management workspace (builds -222 →).
 *
 * The owner asked (2026-10-20) for full project/program management: track
 * work delegated to people who may not be LevelUp members, a RACI matrix,
 * RAID log + risk matrix, stakeholder register + reports, Gantt with
 * baselines and critical path, IMS generation (MS Project-style WBS AND
 * DoD event/accomplishment/criteria), resource allocation, budget + EVM,
 * portfolio roll-ups, change requests, lessons learned, templates and
 * meeting-notes → action items.
 *
 * STORAGE — never in the whole-blob saves. Everything here is a row in the
 * server's pm_records / pm_people tables (server/routers/pm.ts), edited one
 * record at a time (pmPut / pmDel), so two devices cannot clobber each other
 * and the server can update a delegation when the delegate replies by email
 * (server/_core/pmDelegation.ts). The only writes to D.* are the ones the
 * user makes through the app's own records: a delegated task gets
 * `delegatedTo` (an existing task field), and templates / meeting-note
 * extraction create ordinary tasks and projects.
 *
 * SCOPE — a "project key": "p:<D.projects id>" or "atlas:<Atlas project id>"
 * (CommunityForce work comes from the Atlas mirror; Smartsheet is retired).
 * Items in a project are unified across native tasks, Atlas activities and
 * linked Nifty tasks (pmItems); only native tasks are editable here.
 *
 * PEOPLE — a "person key": "u:<user id>" (team member), "p:<pm_people id>"
 * (project people list) or "c:<contact id>" (Contacts). Settings → people
 * source picks which lists are offered (both by default).
 *
 * The screen is #s-pm (nav id 'pm'), registered at the bottom of this file
 * without touching index.html markup or the app-1 … app-7 bundles.
 * ═══════════════════════════════════════════════════════════════════════════ */

// ─── CSS (injected; never added to index.html's <style>) ────────────────────
function _pmCSS(){
  if(document.getElementById('lu-pm-css'))return;
  var s=document.createElement('style');s.id='lu-pm-css';
  s.textContent=[
    'body[data-screen="pm"]{--page-accent:#0891b2}',
    '.si[data-n="pm"] svg{stroke:#0891b2}',
    '#pm-main{max-width:none!important;width:100%;min-width:0}',
    '.pm-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
    '.pm-top h1{font-size:22px;font-weight:700;display:inline-flex;align-items:center;gap:8px;margin:0}',
    '.pm-prog-grid{display:grid;grid-template-columns:minmax(0,1fr) 250px;gap:16px;align-items:start}',
    '@media(max-width:1000px){.pm-prog-grid{grid-template-columns:minmax(0,1fr)}}',
    '.pm-tabs{display:flex;gap:2px;flex-wrap:wrap;border-bottom:1px solid var(--bd1);margin:12px 0 14px}',
    '.pm-tab{padding:7px 11px;border:none;background:none;color:var(--t2);font-size:12.5px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap;font-family:inherit}',
    '.pm-tab:hover{color:var(--t1)}',
    '.pm-tab.on{color:var(--t1);border-bottom-color:var(--page-accent,var(--ac));font-weight:650}',
    '.pm-subtabs{display:flex;gap:4px;flex-wrap:wrap;margin:-6px 0 14px}',
    '.pm-sub{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border:1px solid transparent;border-radius:7px;background:none;color:var(--t2);font-size:12px;cursor:pointer;white-space:nowrap;font-family:inherit}',
    '.pm-sub:hover{color:var(--t1);background:var(--s2)}',
    '.pm-sub.on{color:var(--t1);background:var(--s2);border-color:var(--bd2);font-weight:600}',
    '.pm-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}',
    '.pm-split{display:grid;grid-template-columns:minmax(260px,330px) minmax(0,1fr);gap:12px}',
    '.pm-split.wide{grid-template-columns:minmax(280px,430px) minmax(0,1fr)}',
    '@media(max-width:1100px){.pm-split,.pm-split.wide{grid-template-columns:minmax(0,1fr)}}',
    '.pm-bar select.inp{width:auto;max-width:280px;height:30px;padding:2px 8px}',
    '.pm-nw{white-space:nowrap}',
    '.pm-card{background:var(--s1);border:1px solid var(--bd1);border-radius:10px;padding:14px;min-width:0}',
    '.pm-h{font-size:13px;font-weight:650;margin:0 0 8px;display:flex;align-items:center;gap:8px}',
    '.pm-h .sp{flex:1}',
    '.pm-muted{color:var(--t3);font-size:11.5px}',
    '.pm-chg{display:inline-block;font-size:10.5px;font-weight:600;padding:0 6px;border-radius:8px;background:color-mix(in srgb,#7c3aed 15%,transparent);color:var(--t2);white-space:nowrap;vertical-align:1px}',
    '.pm-chg-line{font-size:12px;color:var(--t2);background:color-mix(in srgb,#7c3aed 10%,transparent);border-radius:8px;padding:6px 10px;margin:0 0 10px}',
    '.pm-table{width:100%;border-collapse:collapse;font-size:12.5px}',
    '.pm-table th{text-align:left;font-size:10.5px;color:var(--t3);font-weight:650;text-transform:uppercase;letter-spacing:.4px;padding:6px 8px;border-bottom:1px solid var(--bd1);white-space:nowrap;background:var(--s1);position:sticky;top:0;z-index:1}',
    '.pm-table td{padding:6px 8px;border-bottom:1px solid var(--bd1);vertical-align:top}',
    '.pm-table tr.clk{cursor:pointer}.pm-table tr.clk:hover td{background:var(--s2)}',
    '.pm-pill{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border-radius:10px;font-size:11px;font-weight:600;white-space:nowrap;line-height:18px}',
    '.pm-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:12px}',
    '.pm-kpi{background:var(--s1);border:1px solid var(--bd1);border-radius:10px;padding:10px 12px;min-width:0}',
    '.pm-kpi b{display:block;font-size:20px;line-height:1.2}',
    '.pm-kpi span{font-size:11px;color:var(--t3)}',
    '.pm-scroll{overflow:auto;max-width:100%}',
    '.pm-bar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px}',
    '.pm-bar .sp{flex:1}',
    '.pm-chip{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 10px;border-radius:13px;border:1px solid var(--bd2);background:transparent;color:var(--t2);font-size:11.5px;cursor:pointer;font-family:inherit}',
    '.pm-chip.on{background:color-mix(in srgb,var(--page-accent,var(--ac)) 18%,var(--s2));border-color:var(--page-accent,var(--ac));color:var(--t1)}',
    '.pm-empty{padding:28px 16px;text-align:center;color:var(--t3);font-size:12.5px}',
    '.pm-empty b{display:block;color:var(--t1);font-size:14px;margin-bottom:4px}',
    '#pm-modal{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1005;display:flex;align-items:flex-start;justify-content:center;padding:6vh 16px;overflow:auto}',
    '#pm-modal .pm-dlg{background:var(--s1);color:var(--t1);border:1px solid var(--bd2);border-radius:12px;width:min(640px,100%);padding:18px 20px;box-shadow:0 20px 60px rgba(0,0,0,.4)}',
    '#pm-modal .pm-dlg.wide{width:min(980px,100%)}',
    '.pm-dlg h3{font-size:15px;margin:0 0 12px;display:flex;align-items:center;gap:8px}',
    '.pm-dlg h3 .x{margin-left:auto;background:none;border:none;color:var(--t3);font-size:18px;cursor:pointer}',
    '.pm-row{display:grid;grid-template-columns:140px minmax(0,1fr);gap:8px;align-items:center;margin-bottom:8px;font-size:12.5px}',
    '.pm-row>label{color:var(--t2)}',
    '.pm-acts{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:14px}',
    '.pm-raci td.c{text-align:center;cursor:pointer;min-width:46px;font-weight:700;font-size:12px;user-select:none}',
    '.pm-raci td.c:hover{background:var(--s2)}',
    '.pm-raci th.p{writing-mode:vertical-rl;transform:rotate(180deg);text-transform:none;letter-spacing:0;font-size:11.5px;height:120px;vertical-align:bottom;text-align:left;max-width:46px}',
    '.pm-heat{display:grid;grid-template-columns:24px repeat(5,minmax(44px,1fr));gap:3px;font-size:11px}',
    '.pm-heat div{border-radius:6px;min-height:40px;display:flex;align-items:center;justify-content:center;font-weight:700;cursor:pointer}',
    '.pm-heat .ax{background:none;color:var(--t3);font-weight:600;cursor:default;min-height:0}',
    '.pm-gantt{position:relative;font-size:11.5px}',
    '.pm-gantt .gl{position:sticky;left:0;z-index:2;background:var(--s1)}',
    /* Phones: the 440px label column covered the whole scroll area, so no bar
       was visible. Below 560px it narrows to the name (dates and float stay in
       each bar\'s tooltip). */
    '@media (max-width:560px){.pm-gantt .gl{width:150px!important}.pm-gantt .gl[style*="grid-template-columns"]{grid-template-columns:minmax(0,1fr)!important}.pm-gantt .gl[style*="grid-template-columns"]>:not(:first-child){display:none}}',
    '.pm-ims td.n{white-space:nowrap}',
    '#pm-main .pm-table .inp{height:30px!important;padding:3px 8px!important;font-size:12.5px!important;line-height:1.3!important;min-width:0}',
    '#pm-main .pm-table select.inp{padding-right:22px!important;text-overflow:ellipsis}',
    '#pm-main .pm-bar select.inp,#pm-main .pm-top select.inp{height:32px!important;padding:3px 26px 3px 10px!important;line-height:1.3!important}',
    '.pm-ims td,.pm-ims th{vertical-align:middle;white-space:nowrap}',
    '.pm-ims td.nm{min-width:340px}',
    '.pm-ims td.nm .inp{width:100%}',
    '.pm-heatcell{text-align:center;font-size:11px;font-weight:600;min-width:42px}',
    '@media(max-width:560px){.pm-row{grid-template-columns:1fr}.pm-top h1{font-size:19px}}',
    '@media print{body.pm-printing .app>*:not(#pm-print){display:none!important}}',
  ].join('\n');
  document.head.appendChild(s);
}

// ─── small helpers ──────────────────────────────────────────────────────────
function _pmE(s){return typeof esc==='function'?esc(s==null?'':String(s)):String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function _pmJ(s){return typeof _jsAttr==='function'?_jsAttr(s):String(s==null?'':s).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/"/g,'&quot;');}
function _pmToday(){return typeof _ymd==='function'?_ymd(new Date()):_ymd(new Date());}
function _pmYmd(d){if(!d)return '';var x=d instanceof Date?d:new Date(String(d).length<=10?String(d)+'T12:00:00':d);if(isNaN(x))return '';return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0');}
// A real YYYY-MM-DD goes through day numbers (-261: the Gantt called these
// thousands of times per render); anything else takes the old Date path.
var _pmDnVC=Object.create(null);
function _pmDnV(s){if(typeof s!=='string'||s.length!==10)return NaN;var v=_pmDnVC[s];if(v!==undefined)return v;v=/^\d{4}-\d\d-\d\d$/.test(s)?_pmDn(s):NaN;if(!isNaN(v)&&_pmYmdOfDn(v)!==s)v=NaN;return (_pmDnVC[s]=v);}
function _pmAddDays(ymd,n){var v=_pmDnV(ymd);if(!isNaN(v)&&isFinite(n)&&n===Math.floor(n))return _pmYmdOfDn(v+n);var d=new Date(ymd+'T12:00:00');d.setDate(d.getDate()+n);return _pmYmd(d);}
function _pmDays(a,b){var va=_pmDnV(a),vb=_pmDnV(b);if(!isNaN(va)&&!isNaN(vb))return vb-va;return Math.round((new Date(b+'T12:00:00')-new Date(a+'T12:00:00'))/86400000);}
// Same text as toLocaleDateString(undefined,{month:'short',day:'numeric',year?}),
// from two reused formatters and a per-day cache.
var _pmDateC=Object.create(null),_pmDateY=0,_pmDateF=null;
function _pmDate(ymd){if(!ymd)return '';var k=String(ymd).slice(0,10),d=new Date(k+'T12:00:00');if(isNaN(d))return String(ymd);
  var y=new Date().getFullYear();if(y!==_pmDateY||!_pmDateF){_pmDateY=y;_pmDateC=Object.create(null);try{_pmDateF=[new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'}),new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric'})];}catch(_){_pmDateF=null;}}
  var c=_pmDateC[k];if(c!==undefined)return c;
  c=_pmDateF?_pmDateF[d.getFullYear()!==y?1:0].format(d):d.toLocaleDateString(undefined,{month:'short',day:'numeric',year:(d.getFullYear()!==y?'numeric':undefined)});
  return (_pmDateC[k]=c);}
function _pmMoney(n){n=Number(n)||0;return (n<0?'-$':'$')+Math.abs(Math.round(n)).toLocaleString();}
function _pmIsYmd(s){return /^\d{4}-\d{2}-\d{2}$/.test(String(s||''));}
function _pmToast(m,type){try{toast(type?{type:type,msg:m}:m);}catch(_){console.log('[pm]',m);}}
function _pmIcon(n,sz,c){try{return _icon(n,sz||16,c||'currentColor');}catch(_){return '';}}
function _pmUid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7);}

// ─── store ──────────────────────────────────────────────────────────────────
var PM={people:[],records:[],loaded:false,at:null,error:null};
var _pmLoading=null,_pmLk=0,_pmPending={};
function _pmTagRec(r){if(r&&!r._lk)r._lk='id'+r.id;if(r)r._rev=Number((r.data||{})._rev)||0;return r;}
// Audit F63: every save names the data._rev it is based on (rec._rev, from the
// server); the server refuses a stale one (a delegate reply, an automatic
// follow-up or another device changed the record) and returns what it holds.
function _pmAdoptSaved(rec,s){
  var sd=(s&&s.data)||{};rec._rev=Number(sd._rev)||0;var numbered=rec.data&&sd.no!=null&&rec.data.no!==sd.no;
  if(rec.data&&typeof rec.data==='object'){if(sd.no!=null)rec.data.no=sd.no;if(sd._rev!=null)rec.data._rev=sd._rev;if(s.kind==='change'&&s.status==='proposed')delete rec.data.decidedAt;}
  if(s.updatedAt)rec.updatedAt=s.updatedAt;
  if(numbered){try{if(document.getElementById('pm-main'))pmRender();}catch(_){}}
}
function _pmAdoptStored(rec,s){
  var lk=rec._lk;Object.keys(rec).forEach(function(k){if(k!=='_lk')delete rec[k];});
  Object.assign(rec,s);delete rec.conflict;rec._lk=lk;rec._rev=Number((s.data||{})._rev)||0;
  _pmMemoClear();
  _pmToast('Changed elsewhere — please make your change again','warn');
  try{if(document.getElementById('pm-main'))pmRender();}catch(_){}
}
function pmLoad(force){
  if(PM.loaded&&!force)return Promise.resolve(PM);
  if(_pmLoading)return _pmLoading;
  _pmLoading=(async function(){
    try{
      var r=await _trpc('pm.bootstrap',undefined,'query');
      PM.people=Array.isArray(r&&r.people)?r.people:[];
      PM.records=(Array.isArray(r&&r.records)?r.records:[]).map(_pmTagRec);
      PM.loaded=true;PM.at=r&&r.at;PM.error=null;
    }catch(e){PM.error=String(e&&e.message||e);}
    finally{_pmLoading=null;}
    return PM;
  })();
  return _pmLoading;
}
function pmRecs(kind,projectKey){return PM.records.filter(function(r){return r.kind===kind&&(projectKey==null||r.projectKey===projectKey);});}
// By server id or local key (_lk). An empty key finds nothing: rows rendered
// before the server returned an id used to pass undefined, which matched the
// first unsaved record — so clicking a new row could open or delete another.
// -343: a record a teammate changed from a shared project (pm.sharedRecordUpdate stamps
// data._sharedEdit {by, at, rev}). Shown only while the record is still at the version that
// change made: the owner's next save moves data._rev on and the note goes away.
function pmSharedEditOf(r){var d=r&&r.data,e=d&&d._sharedEdit;if(!e||!e.by||e.rev==null)return null;return Number(e.rev)===Number(d._rev)?e:null;}
function _pmSharedEditWho(e){var n=(typeof _userNameById==='function'&&_userNameById(e.by))||'';return n||'a teammate';}
function pmChangedBy(r,long){var e=pmSharedEditOf(r);if(!e)return '';var who=_pmSharedEditWho(e),day=e.at?_dayOf(e.at):'',when=day?_pmDate(day):'';
  if(long)return '<div class="pm-chg-line">✎ Changed by <b>'+_pmE(who)+'</b>'+(when?' on '+_pmE(when):'')+' from the shared project. This note goes away when you save the record.</div>';
  return ' <span class="pm-chg" title="'+_pmE('Changed by '+who+(when?' on '+when:'')+' from the shared project')+'">✎ '+_pmE(String(who).split(' ')[0])+'</span>';}
function pmRec(id){if(id==null||id==='')return null;return PM.records.find(function(r){return (r.id!=null&&r.id===id)||r._lk===id||(r.id!=null&&String(r.id)===String(id));})||null;}
/** Save a record: updates the local store at once, persists in the background
 *  (chained per record, so rapid edits land in order). Returns a promise. */
function pmPut(rec){
  _pmMemoClear();
  if(!rec._lk)rec._lk=rec.id?'id'+rec.id:'lk'+(++_pmLk);
  var i=PM.records.findIndex(function(x){return x._lk===rec._lk;});
  if(i>=0)PM.records[i]=rec;else PM.records.push(rec);
  rec.updatedAt=new Date().toISOString();
  var prev=_pmPending[rec._lk]||Promise.resolve();
  var p=prev.then(async function(){
    var payload={projectKey:rec.projectKey||'',kind:rec.kind,refType:rec.refType==null?null:String(rec.refType),refId:rec.refId==null?null:String(rec.refId),
      title:rec.title==null?null:String(rec.title).slice(0,500),status:rec.status==null?null:String(rec.status),data:rec.data==null?null:rec.data,sortOrder:Number(rec.sortOrder)||0};
    if(rec.id){payload.id=rec.id;payload.baseRev=Number(rec._rev!=null?rec._rev:((rec.data||{})._rev))||0;}
    var s=await _trpc('pm.recordUpsert',payload,'mutation');
    if(s&&s.conflict){_pmAdoptStored(rec,s);return rec;}
    if(s&&s.id){rec.id=s.id;rec.createdAt=s.createdAt;_pmAdoptSaved(rec,s);}
    return rec;
  });
  _pmPending[rec._lk]=p.catch(function(e){_pmToast('Could not save: '+String(e&&e.message||e).slice(0,140),'error');});
  return p;
}
function pmNew(kind,projectKey,fields){return Object.assign({kind:kind,projectKey:projectKey||'',refType:null,refId:null,title:'',status:null,data:{},sortOrder:0},fields||{});}
async function pmDel(recs,label,opts){
  recs=(Array.isArray(recs)?recs:[recs]).filter(Boolean);if(!recs.length)return;
  var keys=recs.map(function(r){return r._lk;});
  PM.records=PM.records.filter(function(r){return keys.indexOf(r._lk)<0;});_pmMemoClear();
  pmRender();
  for(var i=0;i<recs.length;i++){try{await _pmPending[recs[i]._lk];}catch(_){}}
  var ids=recs.map(function(r){return r.id;}).filter(Boolean);
  if(!ids.length)return;
  try{await _trpc('pm.recordDelete',{ids:ids},'mutation');}catch(e){_pmToast('Could not delete: '+(e&&e.message||e),'error');return false;}
  if(opts&&opts.quiet)return ids; // caller offers its own Undo (F219)
  try{toast({type:'info',title:'Deleted',msg:(label||(recs.length+' item'+(recs.length===1?'':'s'))),duration:8000,actions:[{label:'Undo',primary:true,onClick:async function(){
    try{await _trpc('pm.recordRestore',{ids:ids},'mutation');recs.forEach(function(r){PM.records.push(r);});pmRender();}catch(e){_pmToast('Could not restore','error');}
  }}]});}catch(_){}
}

// settings records: one global (projectKey '') and one per project
function pmSettings(projectKey){
  var r=PM.records.find(function(x){return x.kind==='pmsettings'&&x.projectKey===(projectKey||'');});
  return r?(r.data||{}):{};
}
function pmSetSettings(projectKey,patch){
  var r=PM.records.find(function(x){return x.kind==='pmsettings'&&x.projectKey===(projectKey||'');});
  if(!r)r=pmNew('pmsettings',projectKey||'',{data:{}});
  r.data=Object.assign({},r.data||{},patch);
  return pmPut(r);
}

// ─── people ─────────────────────────────────────────────────────────────────
// Both options the owner asked for: the project-people list, Contacts, or both.
function pmPeopleSource(){var s=pmSettings('').peopleSource;return s==='contacts'||s==='separate'?s:'both';}
function _pmMe(){
  var em=String((D.creds&&D.creds.email)||'').toLowerCase();
  var m=(typeof _workspaceMembers!=='undefined'?_workspaceMembers:[]).find(function(x){return String(x.email||'').toLowerCase()===em;});
  return m?{key:'u:'+m.id,name:m.name||m.email,email:m.email}:{key:'me',name:(D.creds&&(D.creds.userName||D.creds.name))||'Me',email:em};
}
function pmPeopleAll(opts){
  opts=opts||{};
  var src=pmPeopleSource(),out=[],seen={};
  var add=function(p){var k=p.email?String(p.email).toLowerCase():'';if(k&&seen[k])return;if(k)seen[k]=1;out.push(p);};
  (typeof _workspaceMembers!=='undefined'?_workspaceMembers:[]).forEach(function(m){add({key:'u:'+m.id,name:m.name||m.email||'Member',email:m.email||'',org:'Team',title:m.role||'',kind:'member'});});
  if(src!=='contacts')PM.people.forEach(function(p){add({key:'p:'+p.id,name:p.name,email:p.email||'',org:p.org||'',title:p.title||'',phone:p.phone||'',kind:'person',costRate:p.costRate,capacityHours:p.capacityHours,rec:p});});
  if(src!=='separate'||opts.allSources)(Array.isArray(D.contacts)?D.contacts:[]).forEach(function(c){if(!c)return;add({key:'c:'+c.id,name:c.name||c.email||'Contact',email:c.email||'',org:c.company||'',title:c.title||'',phone:c.phone||'',kind:'contact'});});
  out.sort(function(a,b){return String(a.name).localeCompare(String(b.name));});
  return out;
}
function pmPerson(key){
  if(!key)return null;
  if(key==='me')return _pmMe();
  var all=pmPeopleAll({allSources:true});
  return all.find(function(p){return p.key===key;})||{key:key,name:'(removed person)',email:'',kind:'gone'};
}
function pmPersonName(key){var p=pmPerson(key);return p?p.name:'';}
/** Rate/capacity live on pm_people; members and contacts get the defaults. */
function pmPersonRate(key){var p=pmPerson(key);var r=p&&p.costRate;return r!=null?Number(r):(Number(pmSettings('').defaultRate)||0);}
function pmPersonCapacity(key){var p=pmPerson(key);var c=p&&p.capacityHours;return c!=null?Number(c):(Number(pmSettings('').defaultCapacity)||40);}
/** Add a person to the chosen list. Contacts mode creates a Contact. */
async function pmAddPerson(f){
  var name=String(f.name||'').trim();if(!name)throw new Error('A name is needed');
  var email=String(f.email||'').trim().toLowerCase();
  var dup=pmPeopleAll({allSources:true}).find(function(p){return email&&String(p.email).toLowerCase()===email;});
  if(dup)return dup;
  var target=f.target||(pmPeopleSource()==='contacts'?'contact':'person');
  if(target==='contact'){
    D.contacts=Array.isArray(D.contacts)?D.contacts:[];
    var id=typeof nextId==='function'?nextId(D.contacts):Date.now();
    D.contacts.push({id:id,name:name,email:email,company:f.org||'',title:f.title||'',phone:f.phone||'',tags:['pm'],notes:'Added from Project Management'});
    try{save('contacts');}catch(_){}
    return pmPerson('c:'+id);
  }
  var p=await _trpc('pm.peopleUpsert',{name:name,email:email||null,org:f.org||null,title:f.title||null,phone:f.phone||null},'mutation');
  PM.people.push(p);
  return pmPerson('p:'+p.id);
}
/** Find a person by a typed name (meeting notes, templates). */
function pmFindPersonByName(name){
  var n=String(name||'').trim().toLowerCase();if(!n)return null;
  var all=pmPeopleAll({allSources:true});
  return all.find(function(p){return String(p.name).toLowerCase()===n;})||all.find(function(p){return String(p.name).toLowerCase().split(' ')[0]===n.split(' ')[0]&&n.indexOf(' ')<0;})||null;
}
/** A <select> of people + "Add someone new…". */
function pmPersonSelect(id,sel,opts){
  opts=opts||{};
  var all=pmPeopleAll();
  var groups={member:'Team members',person:'Project people',contact:'Contacts'};
  var html='<select class="inp" id="'+id+'"'+(opts.onchange?' onchange="'+opts.onchange+'"':'')+'>'+(opts.blank!==false?'<option value="">'+_pmE(opts.blankLabel||'— choose —')+'</option>':'');
  ['member','person','contact'].forEach(function(g){
    var list=all.filter(function(p){return p.kind===g;});if(!list.length)return;
    html+='<optgroup label="'+groups[g]+'">'+list.map(function(p){return '<option value="'+_pmE(p.key)+'"'+(p.key===sel?' selected':'')+'>'+_pmE(p.name)+(p.org&&g!=='member'?' · '+_pmE(p.org):'')+'</option>';}).join('')+'</optgroup>';
  });
  if(sel&&!all.some(function(p){return p.key===sel;})){var pp=pmPerson(sel);html+='<option value="'+_pmE(sel)+'" selected>'+_pmE(pp?pp.name:sel)+'</option>';}
  if(opts.allowNew!==false)html+='<option value="__new">＋ Add someone new…</option>';
  return html+'</select>';
}
/** Dialog to add a person; resolves to the new person (or null). */
function pmNewPersonDialog(prefill){
  return new Promise(function(resolve){
    var src=pmPeopleSource();
    pmModal('<h3>'+_pmIcon('user',18)+' Add a person<button class="x" onclick="pmCloseModal()">×</button></h3>'+
      '<div class="pm-muted" style="margin-bottom:10px">They do not need a LevelUp account. Add an email address so LevelUp can send them follow-ups.</div>'+
      '<div class="pm-row"><label>Name</label><input class="inp" id="pmnp-name" value="'+_pmE(prefill&&prefill.name||'')+'"></div>'+
      '<div class="pm-row"><label>Email</label><input class="inp" id="pmnp-email" type="email" value="'+_pmE(prefill&&prefill.email||'')+'"></div>'+
      '<div class="pm-row"><label>Organisation</label><input class="inp" id="pmnp-org" placeholder="e.g. your company, a client"></div>'+
      '<div class="pm-row"><label>Role / title</label><input class="inp" id="pmnp-title"></div>'+
      (src==='both'?'<div class="pm-row"><label>Save to</label><select class="inp" id="pmnp-target"><option value="person">Project people list</option><option value="contact">My Contacts</option></select></div>':'')+
      '<div class="pm-acts"><button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmnp-save">Add person</button></div>');
    var done=false;
    document.getElementById('pmnp-save').onclick=async function(){
      try{
        var t=document.getElementById('pmnp-target');
        var p=await pmAddPerson({name:document.getElementById('pmnp-name').value,email:document.getElementById('pmnp-email').value,org:document.getElementById('pmnp-org').value,title:document.getElementById('pmnp-title').value,target:t?t.value:undefined});
        done=true;pmCloseModal();resolve(p);
      }catch(e){_pmToast(String(e&&e.message||e),'error');}
    };
    _pmModalOnClose=function(){if(!done)resolve(null);};
    setTimeout(function(){var n=document.getElementById('pmnp-name');if(n)n.focus();},50);
  });
}
/** Wire a person <select>: picking "Add someone new…" opens the dialog. */
function pmWirePersonSelect(id,after){
  var el=document.getElementById(id);if(!el)return;
  el.addEventListener('change',async function(){
    if(el.value!=='__new'){if(after)after(el.value);return;}
    var stack=_pmModalStack();
    var p=await pmNewPersonDialog();
    _pmModalRestore(stack);
    var el2=document.getElementById(id);
    if(p&&el2){var o=document.createElement('option');o.value=p.key;o.textContent=p.name;o.selected=true;el2.insertBefore(o,el2.firstChild.nextSibling);el2.value=p.key;if(after)after(p.key);}
    else if(el2)el2.value='';
  });
}

// ─── modal ──────────────────────────────────────────────────────────────────
var _pmModalOnClose=null;
function pmModal(html,wide){
  pmCloseModal(true);
  var ov=document.createElement('div');ov.id='pm-modal';
  ov.innerHTML='<div class="pm-dlg'+(wide?' wide':'')+'" role="dialog" aria-modal="true">'+html+'</div>';
  ov.addEventListener('mousedown',function(e){if(e.target===ov)ov._down=true;});
  ov.addEventListener('mouseup',function(e){if(e.target===ov&&ov._down)pmCloseModal();ov._down=false;});
  document.body.appendChild(ov);
  return ov;
}
function pmCloseModal(silent){
  var ov=document.getElementById('pm-modal');if(ov)ov.remove();
  var cb=_pmModalOnClose;_pmModalOnClose=null;
  if(cb&&!silent)try{cb();}catch(_){}
}
// A nested dialog (e.g. "add a person" inside "delegate") replaces the outer
// one; these keep the outer one's markup + field values to put it back.
function _pmModalStack(){
  var ov=document.getElementById('pm-modal');if(!ov)return null;
  var vals={};ov.querySelectorAll('input,select,textarea').forEach(function(el){if(el.id)vals[el.id]=el.type==='checkbox'?el.checked:el.value;});
  var dlg=ov.querySelector('.pm-dlg');
  return {html:dlg.innerHTML,wide:dlg.classList.contains('wide'),vals:vals,onClose:_pmModalOnClose,handlers:ov._handlers||null};
}
function _pmModalRestore(st){
  if(!st)return;
  var ov=pmModal(st.html,st.wide);
  _pmModalOnClose=st.onClose;
  Object.keys(st.vals).forEach(function(id){var el=document.getElementById(id);if(!el)return;if(el.type==='checkbox')el.checked=st.vals[id];else el.value=st.vals[id];});
  if(st.handlers)try{st.handlers();}catch(_){}
  ov._handlers=st.handlers;
}

// ─── projects + items ───────────────────────────────────────────────────────
function _pmAtlas(){return (D&&D.atlas&&typeof D.atlas==='object')?D.atlas:null;}
function pmProjects(){
  var out=[];
  (Array.isArray(D.projects)?D.projects:[]).filter(function(p){return p&&!p.archived;}).forEach(function(p){
    out.push({key:'p:'+p.id,id:p.id,name:p.name||'(untitled project)',color:p.color||'#6366f1',source:'native',status:p.status||'',rec:p});
  });
  var a=_pmAtlas();
  if(a&&Array.isArray(a.projects))a.projects.filter(function(p){return p&&p.category!=='overhead';}).forEach(function(p){
    out.push({key:'atlas:'+p.id,id:p.id,name:p.name||'(Atlas project)',color:'#2563eb',source:'atlas',status:p.status||p.stage||'',category:p.category,rec:p});
  });
  return out;
}
function pmProject(key){return pmProjects().find(function(p){return p.key===key;})||null;}
function _pmAtlasMemberName(id){
  var a=_pmAtlas();if(!a)return '';
  var found='';(a.departments||[]).some(function(d){return (d.members||[]).some(function(m){if(String(m.id)===String(id)){found=m.name||'';return true;}return false;});});
  return found;
}
/** Everything that is work in a project, normalised. Only native tasks are
 *  editable from here (`editable`). */
function pmItems(key){
  if(!key||key==='all')return [];
  var out=[];
  if(key.indexOf('p:')===0){
    var pid=key.slice(2);
    (Array.isArray(D.tasks)?D.tasks:[]).filter(function(t){return t&&String(t.projectId)===pid;}).forEach(function(t){
      out.push({ref:'task:'+t.id,kind:'task',id:t.id,title:t.title||'(untitled task)',start:_pmIsYmd(t.startDate)?t.startDate:null,due:_pmIsYmd(t.due)?t.due:null,
        done:t.status==='Done',status:t.status||'Not Started',priority:t.priority||'',est:Number(t.estimatedMins)||0,owner:t.assignedTo||'',delegatedTo:t.delegatedTo||'',
        preds:(Array.isArray(t.predecessorIds)?t.predecessorIds:[]).map(function(x){return 'task:'+x;}),parent:t.parentTaskId!=null&&t.parentTaskId!==''?'task:'+t.parentTaskId:null,
        milestone:/milestone/i.test((t.tags||[]).join(' ')),editable:true,src:t});
    });
    (Array.isArray(D.externalTasks)?D.externalTasks:[]).filter(function(et){var ov=et.override||{};return !ov.tombstoned&&String(ov.localProjectId||'')===pid;}).forEach(function(et){
      var due=String(et.due||'').slice(0,10);
      out.push({ref:'ext:'+et.source+':'+et.externalId,kind:'external',id:et.externalId,title:et.title||'(external task)',start:null,due:_pmIsYmd(due)?due:null,
        done:/^(done|complete|completed|closed)/i.test(String(et.status||'')),status:et.status||'',owner:et.assignee||'',preds:[],parent:null,editable:false,source:et.source,src:et});
    });
  } else if(key.indexOf('atlas:')===0){
    var aid=key.slice(6),a=_pmAtlas();
    ((a&&a.activities)||[]).filter(function(x){return x&&String(x.projectId)===aid;}).forEach(function(x){
      var owners=(x.owners||[]).map(_pmAtlasMemberName).filter(Boolean).join(', ')||x.ownerText||'';
      out.push({ref:'atlas:activity:'+x.id,kind:'atlas',id:x.id,title:x.subtask||x.task||'(Atlas activity)',start:_pmIsYmd(x.start)?x.start:null,due:_pmIsYmd(x.dueDate)?x.dueDate:null,
        done:x.status==='done',status:({todo:'To do',doing:'In progress',done:'Done',blocked:'Blocked'})[x.status]||x.status||'',owner:owners,preds:[],
        parent:x.parentId?'atlas:activity:'+x.parentId:null,milestone:!!x.isMilestone,phase:x.phase||'',editable:false,src:x});
    });
  }
  return out;
}
function pmItem(ref,key){
  var list=key?pmItems(key):[];var hit=list.find(function(i){return i.ref===ref;});if(hit)return hit;
  if(String(ref).indexOf('task:')===0){var t=(D.tasks||[]).find(function(x){return 'task:'+x.id===ref;});if(t)return {ref:ref,kind:'task',id:t.id,title:t.title,due:t.due,done:t.status==='Done',editable:true,src:t};}
  return null;
}
/** Which project a native task belongs to, as a project key ('' if none). */
function pmTaskProjectKey(t){return t&&t.projectId!=null&&t.projectId!==''?'p:'+t.projectId:'';}
function pmOpenItem(ref){
  if(String(ref).indexOf('task:')===0){var t=(D.tasks||[]).find(function(x){return 'task:'+x.id===ref;});if(t&&typeof openDrawer==='function')openDrawer('task',t);return;}
  if(String(ref).indexOf('atlas:activity:')===0&&typeof atlasOpenDrawer==='function'){atlasOpenDrawer('activity',ref.slice(15));return;}
  if(String(ref).indexOf('ext:')===0){var parts=ref.split(':');var et=(D.externalTasks||[]).find(function(x){return x.source===parts[1]&&String(x.externalId)===parts.slice(2).join(':');});if(et&&typeof _openExternalAnnotateModal==='function')_openExternalAnnotateModal(et);}
}

// ─── screen shell ───────────────────────────────────────────────────────────
var PM_TABS=[
  {id:'overview',label:'Overview',icon:'activity'},
  {id:'waiting',label:'Waiting on',icon:'clock'},
  {id:'raci',label:'RACI',icon:'users'},
  {id:'schedule',label:'Schedule',icon:'calendar'},
  {id:'ims',label:'WBS / IMS',icon:'list'},
  {id:'health',label:'Health',icon:'checkCircle'},
  {id:'raid',label:'RAID',icon:'alertTriangle'},
  {id:'stakeholders',label:'Stakeholders',icon:'user'},
  {id:'resources',label:'Resources',icon:'barChart'},
  {id:'budget',label:'Budget',icon:'target'},
  {id:'contract',label:'Contract',icon:'shield'},
  {id:'changes',label:'Changes',icon:'refresh'},
  {id:'reports',label:'Reports',icon:'mail'},
  {id:'lessons',label:'Lessons',icon:'lightbulb'},
  {id:'settings',label:'Settings',icon:'settings'},
];
var PM_ALL_TABS=[
  {id:'portfolio',label:'Portfolio',icon:'layers'},
  {id:'programs',label:'Programs',icon:'layers'},
  {id:'waiting',label:'Waiting on',icon:'clock'},
  {id:'raid',label:'RAID',icon:'alertTriangle'},
  {id:'resources',label:'Resources',icon:'barChart'},
  {id:'people',label:'People',icon:'users'},
  {id:'templates',label:'Templates',icon:'bookOpen'},
  {id:'settings',label:'Settings',icon:'settings'},
];
// -269: 15 tabs (7 at Portfolio level) grouped into 5 (4). Tab ids are unchanged.
var PM_TAB_GROUPS=[
  {id:'plan',label:'Plan',tabs:['overview','schedule','ims']},
  {id:'people',label:'People',tabs:['waiting','raci','stakeholders','resources']},
  {id:'riskmoney',label:'Risk & money',tabs:['health','raid','budget','contract','changes']},
  {id:'reports',label:'Reports',tabs:['reports','lessons']},
  {id:'settings',label:'Settings',tabs:['settings']},
];
var PM_ALL_TAB_GROUPS=[
  {id:'portfolio',label:'Portfolio',tabs:['portfolio','programs']},
  {id:'people',label:'People',tabs:['waiting','people','resources']},
  {id:'risk',label:'Risk',tabs:['raid']},
  {id:'settings',label:'Settings',tabs:['templates','settings']},
];
var PM_TAB_ADVANCED=['ims','raci','stakeholders','contract','changes','lessons'];
var _pmGroupLast={};
function pmGoGroup(id){
  var groups=_pmState.proj==='all'?PM_ALL_TAB_GROUPS:PM_TAB_GROUPS;
  var g=groups.find(function(x){return x.id===id;});if(!g)return;
  var gt=_luGroupTabs(groups,_pmState.tab,PM_TAB_ADVANCED,_luAdvTabsOn());
  var last=_pmGroupLast[(_pmState.proj==='all'?'a:':'p:')+id];
  pmGo(null,last&&g.tabs.indexOf(last)>=0&&(_luAdvTabsOn()||PM_TAB_ADVANCED.indexOf(last)<0)?last:gt.first(g));
}
var _pmState=(function(){try{return JSON.parse(localStorage.getItem('lu_pm_state')||'{}')||{};}catch(_){return {};}})();
if(!_pmState.proj)_pmState.proj='all';
if(!_pmState.tab)_pmState.tab='portfolio';
function _pmSaveState(){try{localStorage.setItem('lu_pm_state',JSON.stringify(_pmState));}catch(_){}}
function pmGo(proj,tab){
  if(proj!=null)_pmState.proj=proj;
  var tabs=_pmState.proj==='all'?PM_ALL_TABS:PM_TABS;
  if(tab)_pmState.tab=tab;
  if(!tabs.some(function(t){return t.id===_pmState.tab;}))_pmState.tab=tabs[0].id;
  _pmSaveState();
  if(typeof curScreen!=='undefined'&&curScreen!=='pm'&&typeof nav==='function'){_pmNav();return;}
  pmRender();
}
function openPM(projKey,tab){pmGo(projKey||'all',tab||null);if(typeof curScreen==='undefined'||curScreen!=='pm')_pmNav();}
// -353: a project's workspace and the Portfolio are the same screen ('pm'), and the last project is
// remembered. So nav('pm') from anywhere else (sidebar, tab bar, palette, assistant) means the
// Portfolio, not that project: before, clicking Portfolio with a project open changed nothing.
// Only pmGo / openPM, which have just picked the project themselves, go there through _pmNav.
var _pmNavKeep=false;
function _pmNav(){_pmNavKeep=true;try{nav('pm');}finally{_pmNavKeep=false;}}
function _pmToPortfolio(){
  // coming back from another page keeps the Portfolio tab you were on; a click while already here goes to the first
  if(_pmState.proj==='all'&&typeof curScreen!=='undefined'&&curScreen!=='pm')return;
  _pmState.proj='all';_pmState.tab='portfolio';_pmSaveState();
}
function _pmTabRows(proj,tabs){
  var groups=proj==='all'?PM_ALL_TAB_GROUPS:PM_TAB_GROUPS;
  var gt=_luGroupTabs(groups,_pmState.tab,PM_TAB_ADVANCED,_luAdvTabsOn());
  _pmGroupLast[(proj==='all'?'a:':'p:')+gt.current.id]=_pmState.tab;
  var def=function(id){return tabs.find(function(t){return t.id===id;})||{id:id,label:id,icon:'list'};};
  return '<div class="pm-tabs" role="tablist" aria-label="Sections">'+gt.groups.map(function(g){var on=g===gt.current;return '<button class="pm-tab'+(on?' on':'')+'" role="tab" aria-selected="'+on+'" onclick="pmGoGroup(\''+g.id+'\')">'+g.label+'</button>';}).join('')+'</div>'+
    (gt.sub.length>1||gt.hidden?'<div class="pm-subtabs" role="tablist" aria-label="'+_pmE(gt.current.label)+'">'+gt.sub.map(function(id){var t=def(id),on=id===_pmState.tab;return '<button class="pm-sub'+(on?' on':'')+'" role="tab" aria-selected="'+on+'" onclick="pmGo(null,\''+id+'\')">'+_pmIcon(t.icon,13)+' '+t.label+'</button>';}).join('')+
      (gt.hidden?'<button class="pm-sub" onclick="_luShowAdvTabs(pmRender)" title="Show the advanced tabs (detail level below 4 hides them)">+'+gt.hidden+' more</button>':'')+'</div>':'');
}
function pmRender(){
  var main=document.getElementById('pm-main');if(!main)return;
  _pmMemoClear(); // tasks, Atlas or settings may have changed since the last render
  _pmCSS();
  if(!PM.loaded){
    main.innerHTML='<div class="pm-empty"><b><span class="lu-skel" role="status" aria-label="Loading"><i></i><i></i><i></i></span></b></div>';
    pmLoad().then(function(){if(PM.loaded)pmRender();else main.innerHTML='<div class="pm-empty"><b>Could not load project data</b>'+_pmE(PM.error||'')+'<br><br><button class="btn btn-s" onclick="pmLoad(true).then(pmRender)">Try again</button></div>';});
    return;
  }
  var proj=_pmState.proj;
  if(proj!=='all'&&!pmProject(proj)){_pmState.proj='all';proj='all';}
  try{_pmLaborRefresh(proj);}catch(_){}
  var tabs=proj==='all'?PM_ALL_TABS:PM_TABS;
  if(!tabs.some(function(t){return t.id===_pmState.tab;}))_pmState.tab=tabs[0].id;
  var projects=pmProjects();
  var sel='<select class="inp" title="Pick a project" style="width:auto;min-width:220px;max-width:min(420px,100%)" onchange="pmGo(this.value)">'+
    '<option value="all"'+(proj==='all'?' selected':'')+'>Portfolio — all projects</option>'+
    (projects.some(function(p){return p.source==='native';})?'<optgroup label="LevelUp projects">'+projects.filter(function(p){return p.source==='native';}).map(function(p){return '<option value="'+_pmE(p.key)+'"'+(p.key===proj?' selected':'')+'>'+_pmE(p.name)+'</option>';}).join('')+'</optgroup>':'')+
    (projects.some(function(p){return p.source==='atlas';})?'<optgroup label="Atlas (CommunityForce)">'+projects.filter(function(p){return p.source==='atlas';}).map(function(p){return '<option value="'+_pmE(p.key)+'"'+(p.key===proj?' selected':'')+'>'+_pmE(p.name)+(p.category&&p.category!=='project'?' ('+_pmE(p.category)+')':'')+'</option>';}).join('')+'</optgroup>':'')+
    '</select>';
  var pr=proj==='all'?null:pmProject(proj);
  var sub=pr?(pr.source==='atlas'?'Atlas · read-only work items · your PM layer on top':(pr.status||'')):'Every project, delegation and risk in one place';
  main.innerHTML='<div class="pm-top">'+(pr?'<button class="btn btn-s" onclick="nav(\'projects\')" title="Back to all your projects">← Projects</button>':'')+'<h1>'+_pmIcon('briefcase',22,'var(--page-accent)')+' '+(pr?_pmE(pr.name):'Portfolio')+'</h1>'+sel+
    '<span class="pm-muted">'+_pmE(sub)+'</span><span style="flex:1"></span>'+
    (pr&&pr.source==='native'?'<button class="btn btn-s" onclick="openProjectDetail&&openProjectDetail('+JSON.stringify(pr.id).replace(/"/g,'&quot;')+')">Project details</button>':'')+
    '<button class="btn btn-s" onclick="pmLoad(true).then(pmRender)" title="Reload project data">'+_pmIcon('refresh',14)+'</button></div>'+
    _pmTabRows(proj,tabs)+
    '<div id="pm-body"></div>';
  try{document.querySelectorAll('#s-pm .si').forEach(function(i){i.classList.toggle('on',i.dataset.n===(proj==='all'?'pm':'projects'));});}catch(_){}
  var body=document.getElementById('pm-body');
  try{
    var fn=window['pmTab_'+_pmState.tab];
    body.innerHTML=fn?fn(proj):'<div class="pm-empty">Coming soon</div>';
    var after=window['pmTabAfter_'+_pmState.tab];if(after)after(proj);
  }catch(e){console.error('[pm] tab failed',e);body.innerHTML='<div class="pm-empty"><b>Something went wrong showing this tab</b>'+_pmE(String(e&&e.message||e))+'</div>';}
}

// ═══ DELEGATION — "Waiting on" (phase 1) ════════════════════════════════════
var PM_DLG_STATUS={open:{label:'Open',c:'#64748b'},on_track:{label:'On track',c:'#16a34a'},at_risk:{label:'At risk',c:'#d97706'},blocked:{label:'Blocked',c:'#dc2626'},done:{label:'Done',c:'#0891b2'},cancelled:{label:'Cancelled',c:'#94a3b8'}};
function _pmPill(label,c){return '<span class="pm-pill" style="background:color-mix(in srgb,'+c+' 16%,transparent);color:'+c+'">'+_pmE(label)+'</span>';}
function pmDelegations(key){return pmRecs('delegation').filter(function(r){return key==null||key==='all'||r.projectKey===key;});}
function pmDelegationFor(ref){return pmRecs('delegation').find(function(r){return (r.refType+':'+r.refId)===ref.replace(/^task:/,'task:')&&r.status!=='done'&&r.status!=='cancelled';})
  ||pmRecs('delegation').find(function(r){return ref==='task:'+r.refId&&r.refType==='task'&&r.status!=='done'&&r.status!=='cancelled';})||null;}
/** -355: tasks of mine that somebody has without a hand-off record: delegated on the task itself (or by
 *  Claude). They are listed beside the records and look like one, but nothing is stored: opening one opens
 *  the task, and a follow-up date starts a real hand-off. The due date stands in for "expected". */
function pmHandedTasks(key){
  if(typeof _isDelegated!=='function')return [];
  var has={};pmRecs('delegation').forEach(function(r){if(r.refType==='task'&&_pmDlgOpen(r))has[String(r.refId)]=1;});
  return (Array.isArray(D.tasks)?D.tasks:[]).filter(function(t){return t&&t.status!=='Done'&&(key==null||key==='all'||pmTaskProjectKey(t)===key)&&!has[String(t.id)]&&_isDelegated(t);}).map(function(t){
    var who=_taskHands(t).filter(function(h){return h.dlg;}).map(function(h){return {key:h.id?'u:'+h.id:(_pmPersonKeyByName(h.name)||h.key),name:h.name};});
    var th=typeof _msThreadOf==='function'&&typeof MSG!=='undefined'?_msThreadOf(D.creds&&D.creds.userId,t.id):null,h=th&&th.health; // what they reported in the task's conversation
    return {fromTask:true,refType:'task',refId:t.id,projectKey:pmTaskProjectKey(t),title:t.title||'',status:h&&PM_DLG_STATUS[h.health]&&h.health!=='done'?h.health:'open',who:who,
      data:{personKey:who.length?who[0].key:'',personName:who.map(function(w){return w.name;}).join(', '),expectedBy:_pmIsYmd(t.due)?t.due:null,followUp:null,updates:h?[{at:new Date(h.at).toISOString(),by:'delegate',text:h.text||(PM_DLG_STATUS[h.health]||{}).label||''}]:[]}};
  }).filter(function(r){return r.who.length;});
}
/** Everything somebody else has: hand-off records, then the tasks above. */
function pmWaiting(key){return pmDelegations(key).concat(pmHandedTasks(key));}
function _pmDlgWho(r){return r.fromTask?r.data.personName:pmPersonName((r.data||{}).personKey);}
function _pmDlgOpen(r){return r.status!=='done'&&r.status!=='cancelled';}
function _pmDlgLate(r,today){var d=r.data||{};return _pmDlgOpen(r)&&d.expectedBy&&d.expectedBy<today;}
function _pmDlgDue(r,today){var d=r.data||{};return _pmDlgOpen(r)&&d.followUp&&d.followUp<=today;}
function _pmDlgRefLabel(r){
  var d=r.data||{};
  if(r.refType==='task'){var t=(D.tasks||[]).find(function(x){return String(x.id)===String(r.refId);});if(t)return t.title;}
  return d.taskTitle||r.title||'(untitled)';
}
function _pmProjName(key){var p=key&&pmProject(key);return p?p.name:'';}

/** Merge rows the server changed since our last look (delegate replies,
 *  auto follow-ups). */
async function pmRefreshChanged(){
  if(!PM.loaded||!PM.at)return 0;
  // Audit F64: the cursor is the SERVER's time (bootstrap.at / changedSince.at),
  // asked again with a 10 s overlap (rows seen twice are merged by id), so a
  // browser clock that runs fast can't hide a delegate's reply.
  var cur=_pd(PM.at),since=isNaN(cur)?PM.at:new Date(cur.getTime()-10000).toISOString();
  try{
    var res=await _trpc('pm.changedSince',{since:since},'query');
    var rows=Array.isArray(res)?res:((res&&res.rows)||[]);
    if(res&&!Array.isArray(res)&&res.at)PM.at=res.at;
    else{var mx=PM.at;rows.forEach(function(r){if(r.updatedAt&&String(r.updatedAt)>String(mx||''))mx=new Date(r.updatedAt).toISOString();});PM.at=mx;}
    var seen={};rows=rows.filter(function(s){if(seen[s.id])return false;seen[s.id]=1;return true;});
    (rows||[]).forEach(function(s){
      var i=PM.records.findIndex(function(x){return x.id===s.id;});
      if(s.deleted){if(i>=0)PM.records.splice(i,1);return;}
      _pmTagRec(s);
      if(i>=0){var lo=PM.records[i];
        // nothing newer than what we hold (or a save of ours still on its way) → keep ours
        if(s._rev&&lo._rev!=null&&s._rev<=lo._rev&&(s._rev<lo._rev||_pmPending[lo._lk]))return;
        if(!s._rev&&_pmPending[lo._lk]&&_pd(lo.updatedAt)>_pd(s.updatedAt))return;
        s._lk=lo._lk;PM.records[i]=s;_pmMemoClear();}
      else PM.records.push(s);
    });
    return (rows||[]).length;
  }catch(_){return 0;}
}

function pmTab_waiting(key){
  var today=_pmToday();
  var f=_pmState.dlgFilter||'open',g=_pmState.dlgGroup||'person';
  var all=pmWaiting(key);
  var open=all.filter(_pmDlgOpen),late=all.filter(function(r){return _pmDlgLate(r,today);}),due=all.filter(function(r){return _pmDlgDue(r,today);}),
      risky=open.filter(function(r){return r.status==='blocked'||r.status==='at_risk';}),
      done30=all.filter(function(r){return r.status==='done'&&(Date.now()-_pd(r.updatedAt).getTime())<30*86400e3;});
  var list=f==='late'?late:f==='due'?due:f==='risk'?risky:f==='done'?all.filter(function(r){return r.status==='done';}):f==='all'?all:open;
  var kpi=function(n,l,c,flt){return '<div class="pm-kpi" style="cursor:pointer'+(f===flt?';border-color:var(--page-accent)':'')+'" onclick="_pmState.dlgFilter=\''+flt+'\';pmRender()"><b style="color:'+c+'">'+n+'</b><span>'+l+'</span></div>';};
  var html='<div class="pm-kpis">'+kpi(open.length,'Open','var(--t1)','open')+kpi(late.length,'Past expected date','#dc2626','late')+kpi(due.length,'Follow-up due','#d97706','due')+kpi(risky.length,'Blocked / at risk','#d97706','risk')+kpi(done30.length,'Done (30 days)','#0891b2','done')+'</div>';
  html+='<div class="pm-bar"><button class="btn btn-p" onclick="pmDelegateDialog({projectKey:'+(key==='all'?'null':'\''+_pmJ(key)+'\'')+'})">'+_pmIcon('plus',14,'#fff')+' Hand something off</button>'+
    (due.length?'<button class="btn btn-s" onclick="pmNudgeAllDue('+(key==='all'?'null':'\''+_pmJ(key)+'\'')+')">'+_pmIcon('mail',14)+' Follow up on all due ('+due.length+')</button>':'')+
    '<span class="sp"></span><span class="pm-muted">Group by</span>'+['person','project','none'].map(function(x){return '<button class="pm-chip'+(g===x?' on':'')+'" onclick="_pmState.dlgGroup=\''+x+'\';_pmSaveState();pmRender()">'+({person:'Person',project:'Project',none:'Nothing'})[x]+'</button>';}).join('')+'</div>';
  if(!list.length){
    html+='<div class="pm-card pm-empty"><b>'+(all.length?'Nothing here':'You have not handed anything off yet')+'</b>'+(all.length?'Try another filter above.':'Open any task and press 🤝 Delegate, or use “Delegate something” above. The person does not need a LevelUp account — LevelUp can email them for updates and read their replies.')+'</div>';
    return html;
  }
  var groups={},named={};
  list.forEach(function(r){var d=r.data||{};(g==='person'?(r.fromTask?r.who.map(function(w){named[w.key]=w.name;return w.key;}):[d.personKey||'?']):g==='project'?[r.projectKey||'']:['all']).forEach(function(k){(groups[k]=groups[k]||[]).push(r);});});
  var nameOf=function(k){return named[k]||pmPersonName(k);};
  var keys=Object.keys(groups).sort(function(a,b){
    if(g==='person')return String(nameOf(a)).localeCompare(String(nameOf(b)));
    if(g==='project')return String(_pmProjName(a)||'~').localeCompare(String(_pmProjName(b)||'~'));return 0;});
  keys.forEach(function(k){
    var rows=groups[k].sort(function(a,b){var x=(a.data||{}).expectedBy||'9999',y=(b.data||{}).expectedBy||'9999';return x.localeCompare(y);});
    var head=g==='person'?(function(){var p=pmPerson(k);return _pmIcon('user',14)+' <b>'+_pmE(nameOf(k)||'Unknown')+'</b>'+(p&&p.email?' <span class="pm-muted">'+_pmE(p.email)+'</span>':' <span class="pm-pill" style="background:#fef3c7;color:#92400e">no email</span>');})()
      :g==='project'?_pmIcon('folder',14)+' <b>'+_pmE(_pmProjName(k)||'No project')+'</b>':'';
    html+='<div class="pm-card" style="margin-bottom:12px">'+(head?'<div class="pm-h">'+head+'<span class="sp"></span><span class="pm-muted">'+rows.length+'</span></div>':'')+
      '<div class="pm-scroll"><table class="pm-table"><thead><tr><th>What</th>'+(g!=='person'?'<th>Who</th>':'')+(g!=='project'?'<th>Project</th>':'')+'<th>Handed off</th><th>Expected</th><th>Follow up</th><th>Status</th><th>Last update</th><th></th></tr></thead><tbody>'+
      rows.map(function(r){
        var d=r.data||{},st=PM_DLG_STATUS[r.status||'open']||PM_DLG_STATUS.open;
        var lastU=(d.updates||[]).slice().reverse().find(function(u){return u.by!=='system';});
        var age=d.delegatedAt?_pmDays(_dayOf(d.delegatedAt),today):null;
        if(r.fromTask){
          var tk=(D.tasks||[]).find(function(x){return String(x.id)===String(r.refId);}),par=tk?_parentText(tk):'',late=_pmDlgLate(r,today);
          return '<tr class="clk"'+_act('pmOpenItem',['task:'+r.refId])+'><td><b>'+_pmE(r.title||'(untitled)')+'</b>'+(par?'<br><span class="pm-muted" style="font-size:11px">'+_pmE(par)+'</span>':'')+'</td>'+
            (g!=='person'?'<td>'+_pmE(d.personName)+'</td>':'')+(g!=='project'?'<td class="pm-muted">'+_pmE(_pmProjName(r.projectKey)||'—')+'</td>':'')+
            '<td class="pm-muted">—</td><td>'+(d.expectedBy?(late?'<b style="color:var(--red)">due '+_pmDate(d.expectedBy)+' · late</b>':'due '+_pmDate(d.expectedBy)):'<span class="pm-muted">—</span>')+'</td><td><span class="pm-muted">—</span></td><td>'+_pmPill(st.label,st.c)+'</td>'+
            '<td class="pm-muted" style="max-width:260px">'+(lastU?_pmE(String(lastU.text).slice(0,90))+(String(lastU.text).length>90?'…':'')+'<br><span style="font-size:10.5px">from them · '+_pmDate(_dayOf(lastU.at))+'</span>':'—')+'</td>'+
            '<td style="white-space:nowrap"><button type="button" class="btn btn-s" style="height:26px"'+_act('handOff',[String(r.refId),{name:r.who[0].name}])+' title="Set when you expect it and when to follow up">'+_pmIcon('clock',13)+' Follow-up</button></td></tr>';
        }
        return '<tr class="clk" onclick="pmDelegationDetail(\''+_pmJ(r._lk)+'\')"><td><b>'+_pmE(_pmDlgRefLabel(r))+'</b>'+(r.refType==='atlas'?' <span class="pm-pill" style="background:#dbeafe;color:#1d4ed8">Atlas</span>':'')+'</td>'+
          (g!=='person'?'<td>'+_pmE(pmPersonName(d.personKey))+'</td>':'')+(g!=='project'?'<td class="pm-muted">'+_pmE(_pmProjName(r.projectKey)||'—')+'</td>':'')+
          '<td class="pm-muted">'+(d.delegatedAt?_pmDate(_dayOf(d.delegatedAt))+(age!=null&&_pmDlgOpen(r)?' · '+age+'d':''):'—')+'</td>'+
          '<td>'+(d.expectedBy?(_pmDlgLate(r,today)?'<b style="color:var(--red)">'+_pmDate(d.expectedBy)+' · late</b>':_pmDate(d.expectedBy)):'<span class="pm-muted">—</span>')+'</td>'+
          '<td>'+(d.followUp&&_pmDlgOpen(r)?(_pmDlgDue(r,today)?'<b style="color:var(--warn)">'+_pmDate(d.followUp)+'</b>':_pmDate(d.followUp)):'<span class="pm-muted">—</span>')+((d.autoNudge===true||(d.autoNudge==null&&pmSettings(r.projectKey).autoNudge))&&_pmDlgOpen(r)?' <span title="Auto follow-up on">⚡</span>':'')+'</td>'+
          '<td>'+_pmPill(st.label,st.c)+'</td>'+
          '<td class="pm-muted" style="max-width:260px">'+(lastU?_pmE(String(lastU.text).slice(0,90))+(String(lastU.text).length>90?'…':'')+'<br><span style="font-size:10.5px">'+(lastU.by==='delegate'?'from them · ':'')+_pmDate(String(lastU.at).slice(0,10))+'</span>':'—')+'</td>'+
          '<td style="white-space:nowrap" onclick="event.stopPropagation()">'+(_pmDlgOpen(r)?'<button class="btn btn-s" style="height:26px" onclick="pmNudgeDialog(\''+_pmJ(r._lk)+'\')" title="Email them for an update">'+_pmIcon('mail',13)+'</button> <button class="btn btn-s" style="height:26px" onclick="pmLogUpdateDialog(\''+_pmJ(r._lk)+'\')" title="Log an update">'+_pmIcon('edit',13)+'</button> <button class="btn btn-s" style="height:26px" onclick="pmDelegationDone(\''+_pmJ(r._lk)+'\')" title="Mark done">'+_pmIcon('check',13)+'</button>':'')+'</td></tr>';
      }).join('')+'</tbody></table></div></div>';
  });
  return html;
}

/** The one Hand off dialog. o = {ref?, projectKey?, title?, recordId?, personName?} */
function _pmPersonKeyByName(name){
  if(!name)return '';
  var low=String(name).trim().toLowerCase();
  var hit=pmPeopleAll().find(function(p){return String(p.name||'').trim().toLowerCase()===low;});
  return hit?hit.key:'';
}
/** Assign, Delegate and GTD Waiting in one: every "give this to someone" control for a task lands here. */
async function handOff(id,o){
  o=o||{};await pmLoad();
  var t=(D.tasks||[]).find(function(x){return String(x.id)===String(id);});if(!t)return;
  var ref='task:'+t.id;
  var rec=PM.loaded?pmDelegationFor(ref):null;
  if(rec){pmDelegationDetail(rec.id);return;}
  pmDelegateDialog({ref:ref,projectKey:pmTaskProjectKey(t),personName:o.name});
}
// Puts the task in a teammate's LevelUp the way the drawer's picker does: by
// user id, never by display name. Records what it did so cancelling undoes
// only that, and an assignee who was already there stays.
function _pmHandoffAssign(t,d,personKey){
  var uid=String(personKey||'').indexOf('u:')===0?Number(String(personKey).slice(2)):NaN;
  var m=isNaN(uid)||typeof _assigneeMembers!=='function'?null:_assigneeMembers().find(function(x){return Number(x.userId)===uid;});
  if(!m)return;
  t.assignees=Array.isArray(t.assignees)?t.assignees.map(Number):[];
  t.assigneeNames=Array.isArray(t.assigneeNames)?t.assigneeNames:[];
  if(t.assignees.indexOf(uid)<0){t.assignees.push(uid);t.assigneeNames.push(m.name);d.assignedUserId=uid;}
  t.primaryAssigneeId=uid;t.assignedTo=m.name;
}
function _pmHandoffUnassign(t,d){
  var uid=d.assignedUserId;if(uid==null)return;
  delete d.assignedUserId;
  var ids=Array.isArray(t.assignees)?t.assignees.map(Number):[],i=ids.indexOf(Number(uid));
  if(i<0)return;
  ids.splice(i,1);
  var names=Array.isArray(t.assigneeNames)?t.assigneeNames.slice():[];names.splice(i,1);
  t.assignees=ids;t.assigneeNames=names;
  if(Number(t.primaryAssigneeId)===Number(uid)){t.primaryAssigneeId=ids.length?ids[0]:null;t.assignedTo=ids.length?(names[0]||null):null;}
}
async function pmDelegateDialog(o){
  o=o||{};await pmLoad();
  var rec=o.recordId?pmRec(o.recordId):(o.ref?pmDelegationFor(o.ref):null);
  var d=rec?(rec.data||{}):{};
  var item=o.ref?pmItem(o.ref,o.projectKey):null;
  var title=rec?_pmDlgRefLabel(rec):(item?item.title:(o.title||''));
  var pkey=rec?rec.projectKey:(o.projectKey||(item&&item.src&&item.kind==='task'?pmTaskProjectKey(item.src):''));
  var today=_pmToday();
  var exp=d.expectedBy||(item&&item.due)||'';
  var follow=d.followUp||(exp?(_pmDays(today,exp)>3?_pmAddDays(exp,-2):today):_pmAddDays(today,3));
  var projOpts=pmProjects().map(function(p){return '<option value="'+_pmE(p.key)+'"'+(p.key===pkey?' selected':'')+'>'+_pmE(p.name)+(p.source==='atlas'?' (Atlas)':'')+'</option>';}).join('');
  var auto=d.autoNudge===true?'on':d.autoNudge===false?'off':'project';
  pmModal('<h3>'+_pmIcon('users',18)+' '+(rec?'Edit hand-off':'Hand off')+'<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    (o.ref||rec&&rec.refType!=='text'?'<div class="pm-row"><label>Task</label><div><b>'+_pmE(title)+'</b></div></div>':'<div class="pm-row"><label>What is it?</label><input class="inp" id="pmd-title" value="'+_pmE(title)+'" placeholder="e.g. Draft the SOW for the Air Force renewal"></div>')+
    '<div class="pm-row"><label>Hand off to</label><div>'+pmPersonSelect('pmd-person',d.personKey||_pmPersonKeyByName(o.personName))+(o.ref&&String(o.ref).indexOf('task:')===0?'<div class="pm-muted" style="margin-top:4px">Team members also get the task in their own LevelUp. It moves to Waiting on until it comes back.</div>':'')+'</div></div>'+
    '<div class="pm-row"><label>Project</label><select class="inp" id="pmd-proj"><option value="">— none —</option>'+projOpts+'</select></div>'+
    '<div class="pm-row"><label>Expected back by</label><input class="inp" type="date" id="pmd-exp" value="'+_pmE(exp)+'"></div>'+
    '<div class="pm-row"><label>Follow up on</label><input class="inp" type="date" id="pmd-follow" value="'+_pmE(follow)+'"></div>'+
    '<div class="pm-row"><label>Then every</label><select class="inp" id="pmd-cad">'+[0,1,2,3,5,7,14].map(function(n){return '<option value="'+n+'"'+((d.cadenceDays!=null?d.cadenceDays:3)===n?' selected':'')+'>'+(n?n+' day'+(n===1?'':'s')+' until done':'only once')+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>Auto follow-up email</label><select class="inp" id="pmd-auto"><option value="project"'+(auto==='project'?' selected':'')+'>Use the project setting</option><option value="on"'+(auto==='on'?' selected':'')+'>On — LevelUp emails them on the follow-up date</option><option value="off"'+(auto==='off'?' selected':'')+'>Off — I will press Follow up myself</option></select></div>'+
    '<div class="pm-row" style="align-items:start"><label>Instructions</label><textarea class="inp" id="pmd-note" rows="3" placeholder="What done looks like, links, context">'+_pmE(d.note||'')+'</textarea></div>'+
    (rec?'':'<label style="display:flex;gap:8px;align-items:center;font-size:12.5px;margin-top:6px"><input type="checkbox" id="pmd-send" checked> Email them now with the task and instructions</label>')+
    '<div class="pm-acts">'+(rec?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmDelegationCancel(\''+_pmJ(rec._lk)+'\')">Cancel hand-off</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Close</button><button class="btn btn-p" id="pmd-save">'+(rec?'Save':'Hand off')+'</button></div>');
  var wire=function(){
    pmWirePersonSelect('pmd-person');
    document.getElementById('pmd-save').onclick=function(){_pmDelegateSave(o,rec);};
  };
  wire();document.getElementById('pm-modal')._handlers=wire;
}
async function _pmDelegateSave(o,rec){
  var v=function(id){var el=document.getElementById(id);return el?(el.type==='checkbox'?el.checked:el.value):'';};
  var personKey=v('pmd-person');if(!personKey||personKey==='__new'){_pmToast('Choose who it goes to','warn');return;}
  var titleIn=document.getElementById('pmd-title');
  var item=o.ref?pmItem(o.ref,o.projectKey):null;
  var title=titleIn?titleIn.value.trim():(rec?_pmDlgRefLabel(rec):(item?item.title:''));
  if(!title){_pmToast('Say what you are handing off','warn');return;}
  var person=pmPerson(personKey);
  var now=new Date().toISOString();
  var autoSel=v('pmd-auto');
  var sendNow=!!v('pmd-send'); // read before the dialog closes
  var isNew=!rec,emailed=false;
  if(!rec){
    var refType='text',refId=null;
    if(o.ref){var p=o.ref.split(':');refType=p[0]==='task'?'task':p[0]==='atlas'?'atlas':p[0]==='ext'?'ext':'text';refId=o.ref.slice(p[0].length+1);}
    rec=pmNew('delegation','',{refType:refType,refId:refId,status:'open',data:{delegatedAt:now,updates:[],nudges:[]}});
  }
  var d=rec.data=Object.assign({},rec.data||{});
  var prevPerson=d.personKey;
  d.personKey=personKey;d.personName=person?person.name:'';d.taskTitle=title;
  rec.projectKey=v('pmd-proj')||'';d.projectName=_pmProjName(rec.projectKey);
  d.expectedBy=v('pmd-exp')||null;d.followUp=v('pmd-follow')||null;d.cadenceDays=Number(v('pmd-cad'))||0;
  d.autoNudge=autoSel==='on'?true:autoSel==='off'?false:null;d.note=v('pmd-note');
  rec.title=title;
  d.updates=(d.updates||[]).concat(isNew?[{at:now,by:'owner',text:'Handed off to '+(person?person.name:'someone')}]:(prevPerson&&prevPerson!==personKey?[{at:now,by:'owner',text:'Re-assigned to '+(person?person.name:'someone')}]:[]));
  pmCloseModal(true);
  var t=rec.refType==='task'?(D.tasks||[]).find(function(x){return String(x.id)===String(rec.refId);}):null;
  if(t&&isNew&&t.status==='Not Started')d.setDelegatedStatus=true;
  if(t){if(prevPerson&&prevPerson!==personKey)_pmHandoffUnassign(t,d);if(isNew||prevPerson!==personKey)_pmHandoffAssign(t,d,personKey);}
  try{await pmPut(rec);}catch(_){return;}
  // the task itself records who has it (an existing task field)
  if(t){
    t.delegatedTo=d.personName;t.updatedAt=now;
    if(d.setDelegatedStatus&&t.status==='Not Started')t.status='Delegated';
    if(isNew){t.comments=t.comments||[];t.comments.push({id:Date.now(),author:D.creds.userName||'',ts:new Date().toLocaleString(),text:'Handed off to '+(person?person.name:'someone'),type:'delegation'});}
    try{save('tasks');}catch(_){}
  }
  _pmToast('🤝 Handed off to '+(person?person.name:'them'));
  if(isNew&&sendNow){
    if(!person||!person.email)_pmToast('No email address for '+(person?person.name:'them')+' — add one in People to send follow-ups','warn');
    else{try{await _trpc('pm.nudge',{recordId:rec.id,note:d.note||'',intro:true},'mutation');emailed=true;_pmToast('✉️ Sent the details to '+person.name);await pmRefreshChanged();}catch(e){_pmToast('Email not sent: '+(e&&e.message||e),'error');}}
  }
  // -354: somebody with an account finds the instructions in the task's own conversation, and answers there
  if(t&&/^u:\d+$/.test(personKey)&&(isNew||prevPerson!==personKey)&&typeof msHandedOff==='function')msHandedOff(t,Number(personKey.slice(2)),d.note||'',emailed);
  pmRender();try{if(typeof renderCurrentTaskView==='function'&&curScreen==='tasks')renderCurrentTaskView();}catch(_){}
}
async function pmDelegationCancel(id){
  var r=pmRec(id);if(!r)return;if(!confirm('Cancel this hand-off? It stays in the history as cancelled.'))return;
  r.status='cancelled';r.data=Object.assign({},r.data);r.data.updates=(r.data.updates||[]).concat([{at:new Date().toISOString(),by:'owner',text:'Hand-off cancelled'}]);
  pmCloseModal(true);await pmPut(r);
  if(r.refType==='task'){var t=(D.tasks||[]).find(function(x){return String(x.id)===String(r.refId);});if(t){delete t.delegatedTo;if(r.data.setDelegatedStatus&&t.status==='Delegated')t.status='Not Started';_pmHandoffUnassign(t,r.data);try{save('tasks');}catch(_){}try{await pmPut(r);}catch(_){}}}
  pmRender();
}
function pmNudgeDialog(id){
  var r=pmRec(id);if(!r)return;var d=r.data||{};var p=pmPerson(d.personKey);
  if(!p||!p.email){_pmToast((p?p.name:'This person')+' has no email address — add one in People first','warn');return;}
  pmModal('<h3>'+_pmIcon('mail',18)+' Ask '+_pmE(p.name.split(' ')[0])+' for an update<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    '<div class="pm-muted" style="margin-bottom:10px">Sends a short email to '+_pmE(p.email)+' about <b>'+_pmE(_pmDlgRefLabel(r))+'</b>'+(d.expectedBy?' (expected '+_pmDate(d.expectedBy)+')':'')+'. They just reply — LevelUp reads the reply and updates this delegation.</div>'+
    '<textarea class="inp" id="pmn-note" rows="3" placeholder="Optional note, e.g. “Need this for Thursday’s client call”"></textarea>'+
    '<div class="pm-acts"><button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmn-send">Send</button></div>');
  document.getElementById('pmn-send').onclick=async function(){
    var b=this;b.disabled=true;b.textContent='Sending…';
    try{await _trpc('pm.nudge',{recordId:r.id,note:document.getElementById('pmn-note').value},'mutation');pmCloseModal(true);_pmToast('✉️ Follow-up sent to '+p.name);await pmRefreshChanged();pmRender();}
    catch(e){b.disabled=false;b.textContent='Send';_pmToast('Not sent: '+(e&&e.message||e),'error');}
  };
}
async function pmNudgeAllDue(key){
  var today=_pmToday();
  var due=pmDelegations(key).filter(function(r){return _pmDlgDue(r,today);});
  var withEmail=due.filter(function(r){var p=pmPerson((r.data||{}).personKey);return p&&p.email;});
  if(!withEmail.length){_pmToast('None of the people due a follow-up have an email address','warn');return;}
  var names=withEmail.map(function(r){return pmPersonName(r.data.personKey)+' — '+_pmDlgRefLabel(r);});
  if(!confirm('Email '+withEmail.length+' follow-up'+(withEmail.length===1?'':'s')+'?\n\n'+names.join('\n')))return;
  var ok=0;for(var i=0;i<withEmail.length;i++){try{await _trpc('pm.nudge',{recordId:withEmail[i].id},'mutation');ok++;}catch(_){}}
  _pmToast('✉️ Sent '+ok+' of '+withEmail.length+' follow-ups');await pmRefreshChanged();pmRender();
}
function pmLogUpdateDialog(id){
  var r=pmRec(id);if(!r)return;var d=r.data||{};
  pmModal('<h3>'+_pmIcon('edit',18)+' Log an update<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    '<div class="pm-muted" style="margin-bottom:10px">'+_pmE(_pmDlgRefLabel(r))+' · '+_pmE(pmPersonName(d.personKey))+'</div>'+
    '<div class="pm-row"><label>Status</label><select class="inp" id="pml-st">'+['open','on_track','at_risk','blocked','done'].map(function(s){return '<option value="'+s+'"'+((r.status||'open')===s?' selected':'')+'>'+PM_DLG_STATUS[s].label+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>New expected date</label><input class="inp" type="date" id="pml-exp" value="'+_pmE(d.expectedBy||'')+'"></div>'+
    '<div class="pm-row"><label>Next follow-up</label><input class="inp" type="date" id="pml-follow" value="'+_pmE(d.followUp||'')+'"></div>'+
    '<div class="pm-row" style="align-items:start"><label>What they said</label><textarea class="inp" id="pml-text" rows="3" placeholder="e.g. Called — waiting on the client’s numbers, Friday"></textarea></div>'+
    '<div class="pm-acts"><button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pml-save">Save update</button></div>');
  document.getElementById('pml-save').onclick=async function(){
    var st=document.getElementById('pml-st').value,txt=document.getElementById('pml-text').value.trim();
    r.data=Object.assign({},r.data);var dd=r.data;var now=new Date().toISOString();
    dd.expectedBy=document.getElementById('pml-exp').value||null;dd.followUp=document.getElementById('pml-follow').value||null;
    if(st==='on_track'||st==='at_risk'||st==='blocked')dd.confidence=st;
    dd.updates=(dd.updates||[]).concat([{at:now,by:'owner',text:txt||('Status: '+PM_DLG_STATUS[st].label),status:st}]);dd.lastUpdateAt=now;
    var wasOpen=_pmDlgOpen(r);r.status=st;pmCloseModal(true);await pmPut(r);
    if(st==='done'&&wasOpen)_pmCompleteDelegatedTask(r,true);
    pmRender();
  };
}
async function pmDelegationDone(id){
  var r=pmRec(id);if(!r)return;
  r.status='done';r.data=Object.assign({},r.data);r.data.updates=(r.data.updates||[]).concat([{at:new Date().toISOString(),by:'owner',text:'Marked done'}]);
  await pmPut(r);_pmCompleteDelegatedTask(r,false);pmRender();
}
function _pmCompleteDelegatedTask(r,ask){
  if(r.refType!=='task')return;
  var t=(D.tasks||[]).find(function(x){return String(x.id)===String(r.refId);});if(!t||t.status==='Done')return;
  if(ask&&!confirm('Also mark the task “'+t.title+'” done?'))return;
  if(typeof setTaskStatus==='function')setTaskStatus(t,'Done',{noSave:true});
  else{t.status='Done';t.updatedAt=new Date().toISOString();try{if(typeof _syncTaskCompletedAt==='function')_syncTaskCompletedAt(t);}catch(_){}}
  try{save('tasks');}catch(_){}
  _pmToast('✓ “'+t.title+'” done');
}
function pmDelegationDetail(id){
  var r=pmRec(id);if(!r)return;var d=r.data||{};var p=pmPerson(d.personKey);var st=PM_DLG_STATUS[r.status||'open']||PM_DLG_STATUS.open;
  var hist=(d.updates||[]).slice().reverse().map(function(u){
    var who=u.by==='delegate'?(p?p.name:'Them'):u.by==='system'?'LevelUp':'You';
    return '<div style="padding:8px 0;border-bottom:1px solid var(--bd1)"><div class="pm-muted">'+_pmE(who)+' · '+_pd(u.at).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+(u.status&&PM_DLG_STATUS[u.status]?' · '+_pmPill(PM_DLG_STATUS[u.status].label,PM_DLG_STATUS[u.status].c):'')+(u.eta?' · new date '+_pmDate(u.eta):'')+'</div><div style="white-space:pre-wrap;font-size:12.5px;margin-top:3px">'+_pmE(u.text)+'</div></div>';
  }).join('');
  pmModal('<h3>'+_pmIcon('users',18)+' '+_pmE(_pmDlgRefLabel(r))+'<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">'+_pmPill(st.label,st.c)+'<span>with <b>'+_pmE(p?p.name:'?')+'</b>'+(p&&p.email?' <span class="pm-muted">'+_pmE(p.email)+'</span>':'')+'</span>'+
      (d.expectedBy?'<span class="pm-muted">· expected '+_pmDate(d.expectedBy)+'</span>':'')+(d.followUp&&_pmDlgOpen(r)?'<span class="pm-muted">· follow up '+_pmDate(d.followUp)+'</span>':'')+'</div>'+
    (d.note?'<div class="pm-card" style="margin-bottom:10px;white-space:pre-wrap;font-size:12.5px">'+_pmE(d.note)+'</div>':'')+
    '<div class="pm-h">History</div><div style="max-height:46vh;overflow:auto">'+(hist||'<div class="pm-muted">Nothing yet.</div>')+'</div>'+
    '<div class="pm-acts">'+(r.refType==='task'||r.refType==='atlas'?'<button class="btn btn-s" style="margin-right:auto" onclick="pmCloseModal();pmOpenItem(\''+_pmJ(r.refType==='task'?'task:'+r.refId:'atlas:'+r.refId)+'\')">Open task</button>':'')+
      (_pmDlgOpen(r)?'<button class="btn btn-s" onclick="pmNudgeDialog(\''+_pmJ(r._lk)+'\')">Follow up</button><button class="btn btn-s" onclick="pmLogUpdateDialog(\''+_pmJ(r._lk)+'\')">Log update</button>':'')+
      '<button class="btn btn-s" onclick="pmDelegateDialog({recordId:'+r.id+'})">Edit</button><button class="btn btn-s" style="color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Delegation deleted\')">Delete</button></div>',true);
}

// The task drawer gets a 🤝 Delegate button next to Push to Nifty.
(function(){
  if(typeof openDrawer!=='function')return;
  var orig=openDrawer;
  window.openDrawer=function(type,item){
    var r=orig.apply(this,arguments);
    try{if(type==='task'&&item&&item.id!=null)_pmDrawerButton(item);}catch(_){}
    return r;
  };
})();
function _pmDrawerButton(t){
  var row=document.querySelector('#drawer-content .dr-actions');if(!row||row.querySelector('.pm-dlg-btn'))return;
  var b=document.createElement('button');b.className='btn btn-s pm-dlg-btn';b.type='button';
  var ref='task:'+t.id;
  var set=function(){var rec=PM.loaded?pmDelegationFor(ref):null;b.textContent=rec?'🤝 With '+String((rec.data||{}).personName||'someone').split(' ')[0]:'🤝 Hand off';b.title=rec?'Handed off — open it':'Hand this to someone and track it';};
  set();if(!PM.loaded)pmLoad().then(set);
  b.onclick=function(e){e.preventDefault();handOff(t.id);};
  var del=Array.prototype.find.call(row.querySelectorAll('button'),function(x){return /delete/i.test(x.textContent||'');});
  row.insertBefore(b,del||null);
}

// ═══ OVERVIEW + PORTFOLIO ═══════════════════════════════════════════════════
function pmProgress(key){
  var items=pmItems(key);var parents={};items.forEach(function(i){if(i.parent)parents[i.parent]=1;});
  var leaves=items.filter(function(i){return !parents[i.ref];});
  var done=leaves.filter(function(i){return i.done;}).length;
  var today=_pmToday();var overdue=leaves.filter(function(i){return !i.done&&i.due&&i.due<today;}).length;
  return {total:leaves.length,done:done,pct:leaves.length?Math.round(done/leaves.length*100):0,overdue:overdue};
}
function pmRiskScore(r){var d=r.data||{};return (Number(d.probability)||0)*(Number(d.impact)||0);}
function pmRag(key){
  var latest=pmRecs('report',key).filter(function(r){return r.data&&r.data.rag;}).sort(function(a,b){return String(b.createdAt||b.updatedAt).localeCompare(String(a.createdAt||a.updatedAt));})[0];
  var today=_pmToday(),pr=pmProgress(key);
  var late=pmDelegations(key).filter(function(r){return _pmDlgLate(r,today);}).length;
  var high=pmRecs('risk',key).filter(function(r){return r.status!=='closed'&&pmRiskScore(r)>=15;}).length;
  var ev=typeof pmEvm==='function'?pmEvm(key):null;
  var spi=ev&&ev.spi,cpi=ev&&ev.cpi;
  var od=pr.total?pr.overdue/pr.total:0;
  var computed=(late>2||high>=2||(spi&&spi<0.85)||(cpi&&cpi<0.85)||od>0.25)?'red':(late||high||(spi&&spi<0.95)||(cpi&&cpi<0.95)||od>0.1)?'amber':'green';
  return {computed:computed,reported:latest?latest.data.rag:null,rag:latest&&(Date.now()-_pd(latest.updatedAt).getTime())<14*86400e3?latest.data.rag:computed};
}
function _pmRagPill(r){var c={green:'#16a34a',amber:'#d97706',red:'#dc2626'}[r]||'#64748b';return _pmPill(({green:'Green',amber:'Amber',red:'Red'})[r]||'—',c);}
function pmMilestones(key){
  var out=[];var pr=pmProject(key);
  if(pr&&pr.source==='native')(pr.rec.milestones||[]).forEach(function(m,i){var dt=m.date||m.due||m.targetDate;out.push({ref:'pm:'+i,name:m.title||m.name||m.label||'Milestone',date:_pmIsYmd(dt)?dt:null,done:!!(m.done||/done|complete/i.test(m.status||'')),src:'project'});});
  pmRecs('milestone',key).forEach(function(r){var d=r.data||{};out.push({ref:'rec:'+r.id,id:r.id,name:r.title||'Milestone',date:d.date||null,done:r.status==='done',src:'pm'});});
  pmItems(key).filter(function(i){return i.milestone;}).forEach(function(i){out.push({ref:i.ref,name:i.title,date:i.due,done:i.done,src:i.kind});});
  pmRecs('wbs',key).filter(function(r){return r.data&&r.data.milestone;}).forEach(function(r){out.push({ref:'wbs:'+r.id,name:r.title,date:r.data.finish||r.data.start||null,done:r.status==='done',src:'wbs'});});
  return out.sort(function(a,b){return String(a.date||'9999').localeCompare(String(b.date||'9999'));});
}
function pmTab_overview(key){
  var today=_pmToday(),pr=pmProgress(key),rag=pmRag(key);
  var dl=pmWaiting(key),late=dl.filter(function(r){return _pmDlgLate(r,today);}),due=dl.filter(function(r){return _pmDlgDue(r,today);});
  var risks=pmRecs('risk',key).filter(function(r){return r.status!=='closed';}).sort(function(a,b){return pmRiskScore(b)-pmRiskScore(a);});
  var issues=pmRecs('issue',key).filter(function(r){return r.status!=='closed'&&r.status!=='resolved';});
  var ms=pmMilestones(key).filter(function(m){return !m.done;});
  // -355: what is late first, then due a follow-up, then the rest by date (it used to show only the first two)
  var wait=late.concat(due.filter(function(r){return late.indexOf(r)<0;}));
  wait=wait.concat(dl.filter(function(r){return _pmDlgOpen(r)&&wait.indexOf(r)<0;}).sort(function(a,b){return String((a.data||{}).expectedBy||'9999').localeCompare(String((b.data||{}).expectedBy||'9999'));}));
  var ev=pmEvm(key);
  var raciGaps=typeof pmRaciGaps==='function'?pmRaciGaps(key):[];
  var k=function(v,l,c,go){return '<div class="pm-kpi"'+(go?' style="cursor:pointer" onclick="pmGo(null,\''+go+'\')"':'')+'><b'+(c?' style="color:'+c+'"':'')+'>'+v+'</b><span>'+l+'</span></div>';};
  var html='<div class="pm-kpis">'+k(_pmRagPill(rag.rag),'Status'+(rag.reported&&rag.reported!==rag.computed?' (data says '+rag.computed+')':''),null,'reports')+
    k(pr.pct+'%','Complete · '+pr.done+'/'+pr.total,null,'schedule')+k(pr.overdue,'Overdue items',pr.overdue?'#dc2626':null,'schedule')+
    k(dl.filter(_pmDlgOpen).length,'Delegated · '+late.length+' late',late.length?'#dc2626':null,'waiting')+
    k(risks.length,'Open risks · '+risks.filter(function(r){return pmRiskScore(r)>=15;}).length+' high',null,'raid')+
    (ev&&ev.bac?k(ev.cpi?ev.cpi.toFixed(2):'—','Cost performance (CPI)',ev.cpi&&ev.cpi<0.95?'#d97706':null,'budget')+k(ev.spi?ev.spi.toFixed(2):'—','Schedule performance (SPI)',ev.spi&&ev.spi<0.95?'#d97706':null,'budget'):'')+'</div>';
  var card=function(title,icon,body,go){return '<div class="pm-card"><div class="pm-h">'+_pmIcon(icon,15)+' '+title+'<span class="sp"></span>'+(go?'<button class="btn btn-s" style="height:24px;font-size:11px" onclick="pmGo(null,\''+go+'\')">Open</button>':'')+'</div>'+body+'</div>';};
  var li=function(arr,fn,empty){return arr.length?'<div style="display:flex;flex-direction:column;gap:6px">'+arr.map(fn).join('')+'</div>':'<div class="pm-muted">'+empty+'</div>';};
  // contract warnings (-252): funding, period of performance, overdue deliverables
  var ch=pmContractHealth(key);
  if(ch&&ch.warn.length)html+='<div class="pm-card clk" style="margin-bottom:12px;border-left:3px solid '+(ch.warn.some(function(w){return w.sev==='red';})?'#dc2626':'#d97706')+'" onclick="pmGo(null,\'contract\')">'+
    '<div class="pm-h" style="margin-bottom:4px">'+_pmIcon('shield',15)+' Contract</div>'+ch.warn.map(function(w){return '<div style="font-size:12.5px;margin:2px 0;color:'+(w.sev==='red'?'#dc2626':'#d97706')+'">⚠ '+_pmE(w.text)+'</div>';}).join('')+'</div>';
  html+='<div class="pm-grid2">'+
    card('Waiting on others','clock',li(wait.slice(0,8),function(r){var d=r.data||{};return '<div role="button" tabindex="0" style="font-size:12.5px;cursor:pointer"'+(r.fromTask?_act('pmOpenItem',['task:'+r.refId]):_act('pmDelegationDetail',[r._lk]))+'><b>'+_pmE(_pmDlgRefLabel(r))+'</b> <span class="pm-muted">· '+_pmE(_pmDlgWho(r))+'</span> '+(_pmDlgLate(r,today)?_pmPill('late '+_pmDate(d.expectedBy),'#dc2626'):_pmDlgDue(r,today)?_pmPill('follow up','#d97706'):d.expectedBy?'<span class="pm-muted">· due '+_pmDate(d.expectedBy)+'</span>':'')+'</div>';},'Nobody else has anything here.')+(wait.length>8?'<div class="pm-muted" style="margin-top:6px">and '+(wait.length-8)+' more</div>':''),'waiting')+
    card('Top risks','alertTriangle',li(risks.slice(0,6),function(r){var s=pmRiskScore(r);return '<div style="font-size:12.5px;cursor:pointer" onclick="pmRaidDialog(\'risk\','+r.id+')">'+_pmPill(String(s),_pmHeatColor(s))+' <b>'+_pmE(r.title)+'</b>'+((r.data||{}).owner?' <span class="pm-muted">· '+_pmE(pmPersonName(r.data.owner))+'</span>':'')+'</div>';},'No open risks logged.'),'raid')+
    card('Upcoming milestones','target',li(ms.slice(0,6),function(m){var lateM=m.date&&m.date<today;return '<div style="font-size:12.5px"><b>'+_pmE(m.name)+'</b> <span class="pm-muted">· '+(m.date?_pmDate(m.date):'no date')+'</span>'+(lateM?' '+_pmPill('late','#dc2626'):'')+'</div>';},'No milestones yet — add them on the Schedule tab.'),'schedule')+
    card('Open issues','alertCircle',li(issues.slice(0,6),function(r){return '<div style="font-size:12.5px;cursor:pointer" onclick="pmRaidDialog(\'issue\','+r.id+')"><b>'+_pmE(r.title)+'</b>'+((r.data||{}).priority?' <span class="pm-muted">· '+_pmE(r.data.priority)+'</span>':'')+'</div>';},'No open issues.'),'raid')+
    card('RACI gaps','users',li(raciGaps.slice(0,6),function(g){return '<div style="font-size:12.5px"><b>'+_pmE(g.title)+'</b> <span class="pm-muted">· '+_pmE(g.problem)+'</span></div>';},pmRecs('raci',key).length?'Every row has one Accountable and at least one Responsible.':'No RACI yet.'),'raci')+
    card('Quick actions','zap','<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-s" onclick="pmDelegateDialog({projectKey:\''+_pmJ(key)+'\'})">Hand off</button><button class="btn btn-s" onclick="pmRaidDialog(\'risk\',null,\''+_pmJ(key)+'\')">Add a risk</button><button class="btn btn-s" onclick="pmGo(null,\'reports\');setTimeout(function(){pmReportNew(\''+_pmJ(key)+'\')},50)">Status report</button><button class="btn btn-s" onclick="pmBaselineSave(\''+_pmJ(key)+'\')">Save a baseline</button><button class="btn btn-s" onclick="pmMeetingNotesDialog(\''+_pmJ(key)+'\')">Actions from meeting notes</button></div>')+
  '</div>';
  return html;
}

function pmTab_programs(){return '<div class="pm-prog-grid"><div id="prog-main" style="min-width:0"></div><aside id="prog-rail" style="min-width:0"></aside></div>';}
function pmTabAfter_programs(){if(typeof renderPrograms==='function')renderPrograms();}
function pmTab_portfolio(){
  var projects=pmProjects();var today=_pmToday();
  var rows=projects.map(function(p){
    var pr=pmProgress(p.key),dl=pmWaiting(p.key),hasPm=PM.records.some(function(r){return r.projectKey===p.key;});
    var ev=pmEvm(p.key);var ms=pmMilestones(p.key).filter(function(m){return !m.done&&m.date;})[0];
    return {p:p,pr:pr,open:dl.filter(_pmDlgOpen).length,late:dl.filter(function(r){return _pmDlgLate(r,today);}).length,
      risks:pmRecs('risk',p.key).filter(function(r){return r.status!=='closed'&&pmRiskScore(r)>=15;}).length,ev:ev,ms:ms,rag:pmRag(p.key).rag,active:hasPm||pr.total>0};
  });
  var shown=_pmState.pfAll?rows:rows.filter(function(r){return r.active;});
  // programs: native programs own native projects; Atlas projects sit together
  var progs=(Array.isArray(D.programs)?D.programs:[]);
  var groupOf=function(r){if(r.p.source==='atlas')return 'Atlas · CommunityForce';var g=progs.find(function(pg){return (pg.projectIds||[]).map(String).indexOf(String(r.p.id))>=0;});return g?g.name:'No program';};
  var groups={};shown.forEach(function(r){(groups[groupOf(r)]=groups[groupOf(r)]||[]).push(r);});
  var tot=function(f){return shown.reduce(function(s,r){return s+f(r);},0);};
  var html='<div class="pm-kpis">'+
    '<div class="pm-kpi"><b>'+shown.length+'</b><span>Projects shown</span></div>'+
    '<div class="pm-kpi"><b style="color:var(--red)">'+shown.filter(function(r){return r.rag==='red';}).length+'</b><span>Red</span></div>'+
    '<div class="pm-kpi"><b style="color:var(--warn)">'+shown.filter(function(r){return r.rag==='amber';}).length+'</b><span>Amber</span></div>'+
    '<div class="pm-kpi"><b>'+tot(function(r){return r.open;})+'</b><span>Delegated items open</span></div>'+
    '<div class="pm-kpi"><b style="color:var(--red)">'+tot(function(r){return r.late;})+'</b><span>Delegations late</span></div>'+
    '<div class="pm-kpi"><b>'+tot(function(r){return r.risks;})+'</b><span>High risks</span></div>'+
    '<div class="pm-kpi"><b>'+_pmMoney(tot(function(r){return r.ev&&r.ev.bac||0;}))+'</b><span>Total budget</span></div></div>'+
    '<div class="pm-bar"><button class="btn btn-p" onclick="pmTemplateNewProject()">'+_pmIcon('plus',14,'#fff')+' New project from a template</button><span class="sp"></span><label class="pm-muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" '+(_pmState.pfAll?'checked':'')+' onchange="_pmState.pfAll=this.checked;_pmSaveState();pmRender()"> Show projects with no work yet</label></div>';
  if(!shown.length)return html+'<div class="pm-card pm-empty"><b>No active projects</b>Pick a project above, or create one from a template.</div>';
  Object.keys(groups).sort().forEach(function(gname){
    html+='<div class="pm-card" style="margin-bottom:12px"><div class="pm-h">'+_pmIcon('layers',15)+' '+_pmE(gname)+'<span class="sp"></span><span class="pm-muted">'+groups[gname].length+' project'+(groups[gname].length===1?'':'s')+'</span></div><div class="pm-scroll"><table class="pm-table"><thead><tr><th>Project</th><th>Status</th><th>Progress</th><th>Overdue</th><th>Delegated</th><th>High risks</th><th>Budget</th><th>CPI</th><th>SPI</th><th>Next milestone</th></tr></thead><tbody>'+
      groups[gname].map(function(r){
        return '<tr class="clk" onclick="pmGo(\''+_pmJ(r.p.key)+'\',\'overview\')"><td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:'+_pmE(r.p.color)+';margin-right:6px"></span><b>'+_pmE(r.p.name)+'</b>'+(r.p.source==='atlas'?' <span class="pm-pill" style="background:#dbeafe;color:#1d4ed8">Atlas</span>':'')+'</td>'+
          '<td>'+_pmRagPill(r.rag)+'</td><td><div style="display:flex;align-items:center;gap:6px;min-width:110px"><div style="flex:1;height:6px;border-radius:3px;background:var(--s3)"><div style="height:6px;border-radius:3px;width:'+r.pr.pct+'%;background:var(--page-accent)"></div></div><span class="pm-muted">'+r.pr.pct+'%</span></div></td>'+
          '<td>'+(r.pr.overdue?'<b style="color:var(--red)">'+r.pr.overdue+'</b>':'0')+'</td><td>'+r.open+(r.late?' <span style="color:var(--red)">('+r.late+' late)</span>':'')+'</td><td>'+(r.risks?'<b style="color:var(--red)">'+r.risks+'</b>':'0')+'</td>'+
          '<td>'+(r.ev&&r.ev.bac?_pmMoney(r.ev.bac):'<span class="pm-muted">—</span>')+'</td><td>'+(r.ev&&r.ev.cpi?r.ev.cpi.toFixed(2):'<span class="pm-muted">—</span>')+'</td><td>'+(r.ev&&r.ev.spi?r.ev.spi.toFixed(2):'<span class="pm-muted">—</span>')+'</td>'+
          '<td class="pm-muted">'+(r.ms?_pmE(r.ms.name)+' · '+_pmDate(r.ms.date):'—')+'</td></tr>';
      }).join('')+'</tbody></table></div></div>';
  });
  return html;
}

// ═══ RACI (phase 1) ═════════════════════════════════════════════════════════
// One pm_records row per matrix row: kind 'raci', refType 'item' (refId = an
// item ref like "task:12" / "atlas:activity:x") or 'deliverable' (refId = a
// uid, title = the deliverable). data.cells = { personKey: "RA" }.
// The columns (people) are per project: pmSettings(key).raciPeople.
var PM_RACI_C={R:'#2563eb',A:'#7c3aed',C:'#d97706',I:'#64748b'};
var PM_RACI_HELP={R:'Responsible — does the work',A:'Accountable — owns the outcome (exactly one)',C:'Consulted — asked before',I:'Informed — told after'};
function pmRaciRows(key){
  var recs=pmRecs('raci',key);
  var byRef={};recs.forEach(function(r){byRef[r.refType+'|'+r.refId]=r;});
  var items=pmItems(key);var hideDone=!!_pmState.raciHideDone;
  var rows=[];
  var depth={};items.forEach(function(i){var d=0,p=i.parent,guard=0;while(p&&guard++<6){d++;var pi=items.find(function(x){return x.ref===p;});p=pi?pi.parent:null;}depth[i.ref]=d;});
  // keep parents before children
  var ordered=[];var kids={};items.forEach(function(i){if(i.parent&&items.some(function(x){return x.ref===i.parent;}))(kids[i.parent]=kids[i.parent]||[]).push(i);});
  var walk=function(i){ordered.push(i);(kids[i.ref]||[]).forEach(walk);};
  items.filter(function(i){return !(i.parent&&items.some(function(x){return x.ref===i.parent;}));}).forEach(walk);
  ordered.forEach(function(i){if(hideDone&&i.done)return;rows.push({rowKey:'item|'+i.ref,title:i.title,item:i,depth:depth[i.ref]||0,rec:byRef['item|'+i.ref]||null});});
  recs.filter(function(r){return r.refType==='deliverable';}).sort(function(a,b){return (a.sortOrder||0)-(b.sortOrder||0);}).forEach(function(r){rows.push({rowKey:'deliverable|'+r.refId,title:r.title,deliverable:true,depth:0,rec:r});});
  return rows;
}
function pmRaciCells(row){return (row.rec&&row.rec.data&&row.rec.data.cells)||{};}
function pmRaciProblem(cells){
  var a=0,r=0;Object.keys(cells).forEach(function(k){var v=cells[k]||'';if(v.indexOf('A')>=0)a++;if(v.indexOf('R')>=0)r++;});
  if(!a&&!r)return 'empty';if(!a)return 'No Accountable';if(a>1)return a+' Accountables';if(!r)return 'No Responsible';return '';
}
function pmRaciGaps(key){
  return pmRaciRows(key).filter(function(row){return row.rec&&!(row.item&&row.item.done);}).map(function(row){return {title:row.title,problem:pmRaciProblem(pmRaciCells(row))};}).filter(function(g){return g.problem&&g.problem!=='empty';});
}
function pmRaciPeople(key){var s=pmSettings(key);return Array.isArray(s.raciPeople)?s.raciPeople:[];}
function pmTab_raci(key){
  var people=pmRaciPeople(key),rows=pmRaciRows(key);
  var html='<div class="pm-bar">'+pmPersonSelect('pm-raci-add','',{blankLabel:'＋ Add a person column…'})+
    '<button class="btn btn-s" onclick="pmRaciAddDeliverable(\''+_pmJ(key)+'\')">＋ Deliverable row</button>'+
    '<button class="btn btn-s" onclick="pmRaciAutofill(\''+_pmJ(key)+'\')" title="Fill empty rows from task assignees and delegations">'+_pmIcon('sparkles',14)+' Fill from assignments</button>'+
    '<label class="pm-muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" '+(_pmState.raciHideDone?'checked':'')+' onchange="_pmState.raciHideDone=this.checked;_pmSaveState();pmRender()"> Hide done</label>'+
    '<span class="sp"></span><button class="btn btn-s" onclick="pmRaciExport(\''+_pmJ(key)+'\',\'xlsx\')">Excel</button><button class="btn btn-s" onclick="pmRaciExport(\''+_pmJ(key)+'\',\'csv\')">CSV</button><button class="btn btn-s" onclick="pmRaciPrint(\''+_pmJ(key)+'\')">Print</button></div>'+
    '<div class="pm-muted" style="margin-bottom:8px">'+Object.keys(PM_RACI_HELP).map(function(k){return '<b style="color:'+PM_RACI_C[k]+'">'+k+'</b> '+PM_RACI_HELP[k];}).join(' &nbsp;·&nbsp; ')+'. Click a cell to set it.</div>';
  if(!people.length){
    return html+'<div class="pm-card pm-empty"><b>Add the people involved</b>Use “Add a person column” above — team members, your Contacts, or anyone you add. Then click cells to mark who is Responsible, Accountable, Consulted and Informed.</div>';
  }
  if(!rows.length)return html+'<div class="pm-card pm-empty"><b>No rows yet</b>This project has no tasks. Add tasks to the project, or add deliverable rows.</div>';
  var counts={};people.forEach(function(p){counts[p]={R:0,A:0,C:0,I:0};});
  html+='<div class="pm-card pm-scroll" style="padding:0;max-height:70vh"><table class="pm-table pm-raci"><thead><tr><th style="min-width:260px">Task / deliverable</th>'+
    people.map(function(p){return '<th class="p" title="'+_pmE(pmPersonName(p))+'"><span style="display:inline-flex;align-items:center;gap:4px">'+_pmE(pmPersonName(p))+' <a href="javascript:void(0)" title="Remove column" style="color:var(--t3);text-decoration:none" onclick="pmRaciRemovePerson(\''+_pmJ(key)+'\',\''+_pmJ(p)+'\')">×</a></span></th>';}).join('')+
    '<th>Check</th><th></th></tr></thead><tbody>'+
    rows.map(function(row){
      var cells=pmRaciCells(row);var prob=pmRaciProblem(cells);
      people.forEach(function(p){var v=cells[p]||'';'RACI'.split('').forEach(function(l){if(v.indexOf(l)>=0)counts[p][l]++;});});
      var me=_pmMe().key;
      var rPeople=people.filter(function(p){return (cells[p]||'').indexOf('R')>=0&&p!==me;});
      var canDelegate=row.item&&!row.item.done&&rPeople.length&&!pmDelegationFor(row.item.ref);
      return '<tr><td style="padding-left:'+(8+row.depth*16)+'px"><span'+(row.item?' style="cursor:pointer" onclick="pmOpenItem(\''+_pmJ(row.item.ref)+'\')"':'')+'>'+(row.depth?'↳ ':'')+(row.deliverable?'📦 ':'')+_pmE(row.title)+'</span>'+(row.item&&row.item.done?' <span class="pm-muted">✓</span>':'')+(row.item&&row.item.kind==='atlas'?' <span class="pm-pill" style="background:#dbeafe;color:#1d4ed8">Atlas</span>':'')+'</td>'+
        people.map(function(p){var v=cells[p]||'';return '<td class="c" onclick="pmRaciCell(event,\''+_pmJ(key)+'\',\''+_pmJ(row.rowKey)+'\',\''+_pmJ(p)+'\')">'+v.split('').map(function(l){return '<span style="color:'+PM_RACI_C[l]+'">'+l+'</span>';}).join('')+'</td>';}).join('')+
        '<td>'+(prob===''?'<span style="color:var(--ok)">✓</span>':prob==='empty'?'<span class="pm-muted">—</span>':'<span style="color:var(--red);font-size:11.5px">'+_pmE(prob)+'</span>')+'</td>'+
        '<td style="white-space:nowrap">'+(canDelegate?'<button class="btn btn-s" style="height:24px;font-size:11px" title="Track this as delegated to '+_pmE(pmPersonName(rPeople[0]))+'" onclick="pmRaciDelegate(\''+_pmJ(key)+'\',\''+_pmJ(row.item.ref)+'\',\''+_pmJ(rPeople[0])+'\')">🤝</button>':'')+
          (row.deliverable?'<button class="btn btn-s" style="height:24px;font-size:11px" onclick="pmDel(pmRec(\''+_pmJ(row.rec._lk)+'\'),\'Deliverable removed\')">×</button>':'')+'</td></tr>';
    }).join('')+
    '<tr><td class="pm-muted" style="text-align:right">Totals</td>'+people.map(function(p){var c=counts[p];var hot=c.A>Math.max(6,rows.length*0.5);return '<td class="pm-heatcell" style="'+(hot?'color:var(--red)':'')+'" title="'+c.R+' R · '+c.A+' A · '+c.C+' C · '+c.I+' I'+(hot?' — accountable for a lot':'')+'">'+c.R+'R '+c.A+'A</td>';}).join('')+'<td></td><td></td></tr>'+
    '</tbody></table></div>';
  return html;
}
function pmTabAfter_raci(key){
  pmWirePersonSelect('pm-raci-add',function(v){
    if(!v)return;var ppl=pmRaciPeople(key);if(ppl.indexOf(v)<0)ppl=ppl.concat([v]);
    pmSetSettings(key,{raciPeople:ppl});pmRender();
  });
}
function pmRaciRemovePerson(key,p){
  if(!confirm('Remove '+pmPersonName(p)+' from this RACI? Their letters stay saved and come back if you add them again.'))return;
  pmSetSettings(key,{raciPeople:pmRaciPeople(key).filter(function(x){return x!==p;})});pmRender();
}
function _pmRaciRec(key,rowKey){
  var i=rowKey.indexOf('|'),t=rowKey.slice(0,i),id=rowKey.slice(i+1);
  var r=pmRecs('raci',key).find(function(x){return x.refType===t&&x.refId===id;});
  if(!r){var it=t==='item'?pmItem(id,key):null;r=pmNew('raci',key,{refType:t,refId:id,title:it?it.title:'',data:{cells:{}}});}
  return r;
}
function pmRaciCell(ev,key,rowKey,p){
  ev.stopPropagation();
  var old=document.getElementById('pm-raci-pop');if(old)old.remove();
  var r=_pmRaciRec(key,rowKey);var cur=((r.data||{}).cells||{})[p]||'';
  var pop=document.createElement('div');pop.id='pm-raci-pop';
  pop.style.cssText='position:fixed;z-index:1006;background:var(--s1);border:1px solid var(--bd2);border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.3);padding:6px;display:flex;gap:4px';
  pop.innerHTML='RACI'.split('').map(function(l){var on=cur.indexOf(l)>=0;return '<button title="'+_pmE(PM_RACI_HELP[l])+'" data-l="'+l+'" style="width:34px;height:30px;border-radius:6px;border:1px solid '+(on?PM_RACI_C[l]:'var(--bd2)')+';background:'+(on?'color-mix(in srgb,'+PM_RACI_C[l]+' 22%,transparent)':'transparent')+';color:'+PM_RACI_C[l]+';font-weight:800;cursor:pointer">'+l+'</button>';}).join('')+'<button data-l="" title="Clear" style="width:30px;height:30px;border-radius:6px;border:1px solid var(--bd2);background:transparent;color:var(--t3);cursor:pointer">×</button>';
  var rect=ev.currentTarget.getBoundingClientRect();
  pop.style.left=Math.max(8,Math.min(window.innerWidth-200,rect.left-60))+'px';pop.style.top=Math.min(window.innerHeight-50,rect.bottom+4)+'px';
  document.body.appendChild(pop);
  pop.addEventListener('click',function(e){
    var b=e.target.closest('button');if(!b)return;var l=b.getAttribute('data-l');
    var cells=Object.assign({},(r.data||{}).cells||{});
    var v=cells[p]||'';
    if(!l)v='';else v=v.indexOf(l)>=0?v.replace(l,''):('RACI'.split('').filter(function(x){return x===l||v.indexOf(x)>=0;}).join(''));
    // Accountable is single: setting A here clears it elsewhere on the row
    if(l==='A'&&v.indexOf('A')>=0)Object.keys(cells).forEach(function(k){if(k!==p&&cells[k])cells[k]=cells[k].replace('A','');});
    if(v)cells[p]=v;else delete cells[p];
    r.data=Object.assign({},r.data||{},{cells:cells});
    pmPut(r);pop.remove();pmRender();
  });
  setTimeout(function(){document.addEventListener('click',function close(e){if(!pop.contains(e.target)){pop.remove();document.removeEventListener('click',close);}});},0);
}
function pmRaciAddDeliverable(key){
  var t=prompt('Deliverable (a row that is not a task, e.g. “Signed SOW”, “ATO package”):');if(!t||!t.trim())return;
  pmPut(pmNew('raci',key,{refType:'deliverable',refId:_pmUid(),title:t.trim(),sortOrder:Date.now()%1e9,data:{cells:{}}}));pmRender();
}
function pmRaciDelegate(key,ref,personKey){
  pmDelegateDialog({ref:ref,projectKey:key});
  setTimeout(function(){var s=document.getElementById('pmd-person');if(s)s.value=personKey;},30);
}
/** Fill EMPTY rows: assignees / delegate → R, me → A (unless someone else is). */
function pmRaciAutofill(key){
  var me=_pmMe().key,rows=pmRaciRows(key),n=0;var ppl=pmRaciPeople(key).slice();
  var addCol=function(k){if(k&&ppl.indexOf(k)<0)ppl.push(k);};
  rows.forEach(function(row){
    if(!row.item||Object.keys(pmRaciCells(row)).length)return;
    var cells={},t=row.item.kind==='task'?row.item.src:null;
    var dlg=pmDelegationFor(row.item.ref);
    if(dlg&&dlg.data&&dlg.data.personKey)cells[dlg.data.personKey]='R';
    if(t&&Array.isArray(t.assignees))t.assignees.forEach(function(uid){var k='u:'+uid;if(k!==me)cells[k]=(cells[k]||'').indexOf('R')>=0?cells[k]:'R';});
    if(!Object.keys(cells).length&&t&&t.assignedTo){var hit=pmFindPersonByName(t.assignedTo);if(hit&&hit.key!==me)cells[hit.key]='R';}
    cells[me]=Object.keys(cells).length?'A':'RA';
    Object.keys(cells).forEach(addCol);
    var r=_pmRaciRec(key,row.rowKey);r.title=row.title;r.data=Object.assign({},r.data||{},{cells:cells});pmPut(r);n++;
  });
  if(ppl.length!==pmRaciPeople(key).length)pmSetSettings(key,{raciPeople:ppl});
  _pmToast(n?'Filled '+n+' row'+(n===1?'':'s')+' — check them over':'Nothing to fill: every row already has letters');pmRender();
}
function _pmRaciTable(key){
  var people=pmRaciPeople(key),rows=pmRaciRows(key);
  var head=['Task / deliverable'].concat(people.map(pmPersonName)).concat(['Check']);
  var body=rows.map(function(row){var c=pmRaciCells(row);return [(row.depth?'  '.repeat(row.depth)+'↳ ':'')+row.title].concat(people.map(function(p){return c[p]||'';})).concat([pmRaciProblem(c)==='empty'?'':pmRaciProblem(c)||'OK']);});
  return {head:head,body:body};
}
async function pmRaciExport(key,fmt){
  var t=_pmRaciTable(key),name='RACI - '+(_pmProjName(key)||'project');
  if(fmt==='csv'){_pmDownload(name+'.csv','\ufeff'+_pmCsv([t.head].concat(t.body)),'text/csv');return;}
  await _pmXlsx(name+'.xlsx',[{name:'RACI',rows:[t.head].concat(t.body)},{name:'Key',rows:[['Letter','Meaning']].concat(Object.keys(PM_RACI_HELP).map(function(k){return [k,PM_RACI_HELP[k]];}))}]);
}
function pmRaciPrint(key){
  var t=_pmRaciTable(key);
  _pmPrint('RACI — '+(_pmProjName(key)||''),'<table><thead><tr>'+t.head.map(function(h){return '<th>'+_pmE(h)+'</th>';}).join('')+'</tr></thead><tbody>'+t.body.map(function(r){return '<tr>'+r.map(function(c,i){return '<td'+(i>0&&i<r.length-1?' style="text-align:center;font-weight:700"':'')+'>'+_pmE(c)+'</td>';}).join('')+'</tr>';}).join('')+'</tbody></table><p style="font-size:11px;color:#555">'+Object.keys(PM_RACI_HELP).map(function(k){return '<b>'+k+'</b> '+PM_RACI_HELP[k];}).join(' · ')+'</p>');
}

// ─── export helpers (shared) ────────────────────────────────────────────────
// -275: cells starting with = + - @ are prefixed (spreadsheet formula
// injection from Atlas/Nifty titles), and the downloads start with a BOM so Excel reads UTF-8.
function _pmCsv(rows){return rows.map(function(r){return r.map(function(c){var s=c==null?'':String(c);if(typeof _csvSafe==='function')s=_csvSafe(s);return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}).join(',');}).join('\r\n');}
function _pmDownload(name,content,mime){
  var blob=content instanceof Blob?content:new Blob([content],{type:mime||'text/plain'});
  var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name.replace(/[\\/:*?"<>|]+/g,'-');document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove();},1500);
}
async function _pmXlsx(name,sheets){
  try{
    var X=typeof _ensureXLSX==='function'?await _ensureXLSX():window.XLSX;
    if(!X)throw new Error('Excel library unavailable');
    var wb=X.utils.book_new();
    sheets.forEach(function(sh){var ws=X.utils.aoa_to_sheet(sh.rows);if(sh.cols)ws['!cols']=sh.cols;X.utils.book_append_sheet(wb,ws,String(sh.name).slice(0,31));});
    X.writeFile(wb,name.replace(/[\\/:*?"<>|]+/g,'-'));
  }catch(e){_pmToast('Excel export failed ('+(e&&e.message||e)+') — downloading CSV instead','warn');_pmDownload(name.replace(/\.xlsx$/,'.csv'),'\ufeff'+_pmCsv(sheets[0].rows),'text/csv');}
}
function _pmPrint(title,bodyHtml){
  var w=window.open('','_blank');if(!w){_pmToast('Allow pop-ups to print','warn');return;}
  w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>'+_pmE(title)+'</title><style>body{font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a;margin:24px;font-size:12px}h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;margin:18px 0 6px;border-bottom:2px solid #0891b2;padding-bottom:3px}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f1f5f9;font-size:11px}.muted{color:#64748b}.pill{display:inline-block;padding:1px 8px;border-radius:10px;font-weight:700;font-size:11px}@page{margin:14mm}</style></head><body><h1>'+_pmE(title)+'</h1><div class="muted">'+new Date().toLocaleDateString()+'</div>'+bodyHtml+'</body></html>');
  w.document.close();setTimeout(function(){try{w.focus();w.print();}catch(_){}},400);
}

// ═══ RAID log (phase 2) ═════════════════════════════════════════════════════
var PM_RAID={
  risk:{label:'Risks',one:'risk',prefix:'R',statuses:['open','monitoring','closed']},
  issue:{label:'Issues',one:'issue',prefix:'I',statuses:['open','in progress','resolved','closed']},
  assumption:{label:'Assumptions',one:'assumption',prefix:'A',statuses:['unvalidated','validated','invalid']},
  decision:{label:'Decisions',one:'decision',prefix:'D',statuses:['proposed','approved','superseded']},
};
function _pmHeatColor(s){return s>=15?'#dc2626':s>=10?'#ea580c':s>=5?'#ca8a04':'#16a34a';}
function _pmRaidList(kind,key){return (key==='all'?pmRecs(kind):pmRecs(kind,key)).slice().sort(function(a,b){return (a.sortOrder||0)-(b.sortOrder||0)||(a.id||0)-(b.id||0);});}
function _pmRaidNo(r){var d=r.data||{};return d.no?PM_RAID[r.kind].prefix+'-'+d.no:'';}
function pmTab_raid(key){
  var sub=_pmState.raidSub||'risk';var all=key==='all';
  var counts=function(k){return _pmRaidList(k,key).filter(function(r){return ['closed','resolved','invalid','superseded'].indexOf(r.status)<0;}).length;};
  var html='<div class="pm-bar">'+Object.keys(PM_RAID).map(function(k){return '<button class="pm-chip'+(sub===k?' on':'')+'" onclick="_pmState.raidSub=\''+k+'\';_pmSaveState();pmRender()">'+PM_RAID[k].label+' <b>'+counts(k)+'</b></button>';}).join('')+
    '<span class="sp"></span>'+(all?'':'<button class="btn btn-p" onclick="pmRaidDialog(\''+sub+'\',null,\''+_pmJ(key)+'\')">'+_pmIcon('plus',14,'#fff')+' Add '+PM_RAID[sub].one+'</button>')+
    '<button class="btn btn-s" onclick="pmRaidExport(\''+_pmJ(key)+'\')">Excel</button></div>';
  var list=_pmRaidList(sub,key);
  if(sub==='risk'){
    var openR=list.filter(function(r){return r.status!=='closed';});
    var cellF=_pmState.raidCell||null;
    var grid='<div class="pm-heat"><div class="ax"></div>'+[1,2,3,4,5].map(function(i){return '<div class="ax">'+i+'</div>';}).join('');
    for(var p=5;p>=1;p--){grid+='<div class="ax">'+p+'</div>';for(var i=1;i<=5;i++){var n=openR.filter(function(r){var d=r.data||{};return Number(d.probability)===p&&Number(d.impact)===i;}).length;var s=p*i;var sel=cellF===p+'x'+i;
      grid+='<div style="background:color-mix(in srgb,'+_pmHeatColor(s)+' '+(n?45:16)+'%,transparent);color:'+(n?'#fff':_pmHeatColor(s))+';'+(sel?'outline:2px solid var(--t1)':'')+'" title="Probability '+p+' × impact '+i+' = '+s+'" onclick="_pmState.raidCell='+(sel?'null':'\''+p+'x'+i+'\'')+';pmRender()">'+(n||'')+'</div>';}}
    grid+='</div><div class="pm-muted" style="margin-top:6px;display:flex;justify-content:space-between"><span>↑ Probability</span><span>Impact →</span></div>';
    var shown=cellF?openR.filter(function(r){var d=r.data||{};return d.probability+'x'+d.impact===cellF;}):list;
    html+='<div class="pm-split"><div class="pm-card"><div class="pm-h">Risk matrix'+(cellF?' <button class="pm-chip" onclick="_pmState.raidCell=null;pmRender()">clear filter</button>':'')+'</div>'+grid+
      '<div class="pm-muted" style="margin-top:10px">Score = probability × impact. '+_pmPill('15–25 high','#dc2626')+' '+_pmPill('10–14','#ea580c')+' '+_pmPill('5–9','#ca8a04')+' '+_pmPill('1–4','#16a34a')+'</div></div>'+
      '<div class="pm-card pm-scroll" style="padding:0">'+_pmRaidTable('risk',shown.sort(function(a,b){return pmRiskScore(b)-pmRiskScore(a);}),all)+'</div></div>';
  } else html+='<div class="pm-card pm-scroll" style="padding:0">'+_pmRaidTable(sub,list,all)+'</div>';
  return html;
}
function _pmRaidTable(kind,list,all){
  if(!list.length)return '<div class="pm-empty"><b>No '+PM_RAID[kind].label.toLowerCase()+' yet</b>'+(all?'Pick a project to add one.':'Use “Add '+PM_RAID[kind].one+'”.')+'</div>';
  var cols={
    risk:['ID','Risk','Score','Owner','Response','Trigger','Status'],
    issue:['ID','Issue','Priority','Owner','Due','Status'],
    assumption:['ID','Assumption','Owner','Validate by','Status'],
    decision:['ID','Decision','Decided by','Date','Status'],
  }[kind];
  if(all)cols=cols.slice(0,2).concat(['Project']).concat(cols.slice(2));
  var today=_pmToday();
  return '<table class="pm-table"><thead><tr>'+cols.map(function(c){return '<th>'+c+'</th>';}).join('')+'</tr></thead><tbody>'+list.map(function(r){
    var d=r.data||{},closed=['closed','resolved','invalid','superseded'].indexOf(r.status)>=0;
    var cells={ID:'<span class="pm-muted pm-nw">'+_pmE(_pmRaidNo(r))+'</span>',Project:'<span class="pm-muted">'+_pmE(_pmProjName(r.projectKey))+'</span>',
      Risk:'<b style="display:inline-block;min-width:140px">'+_pmE(r.title)+'</b>'+pmChangedBy(r)+(d.category?' <span class="pm-muted">· '+_pmE(d.category)+'</span>':''),
      Issue:'<b>'+_pmE(r.title)+'</b>'+pmChangedBy(r)+(d.escalated?' '+_pmPill('escalated','#dc2626'):''),Assumption:'<b>'+_pmE(r.title)+'</b>'+pmChangedBy(r),Decision:'<b>'+_pmE(r.title)+'</b>'+pmChangedBy(r),
      Score:(function(){var s=pmRiskScore(r);return s?_pmPill(s+' ('+d.probability+'×'+d.impact+')',_pmHeatColor(s))+(d.trend?' '+({up:'↑',down:'↓',flat:'→'})[d.trend]:''):'—';})(),
      Owner:_pmE(pmPersonName(d.owner)||'—'),'Decided by':_pmE(pmPersonName(d.decidedBy)||'—'),Response:_pmE(d.response||'—'),
      Trigger:d.triggerDate?(d.triggerDate<today&&!closed?'<b style="color:var(--red)">'+_pmDate(d.triggerDate)+'</b>':_pmDate(d.triggerDate)):'—',
      Priority:_pmE(d.priority||'—'),Due:d.due?(d.due<today&&!closed?'<b style="color:var(--red)">'+_pmDate(d.due)+'</b>':_pmDate(d.due)):'—',
      'Validate by':d.validateBy?_pmDate(d.validateBy):'—',Date:d.date?_pmDate(d.date):'—',
      Status:_pmPill(r.status||'open',closed?'#94a3b8':'#0891b2')};
    return '<tr class="clk" style="'+(closed?'opacity:.6':'')+'" onclick="pmRaidDialog(\''+kind+'\','+r.id+')">'+cols.map(function(c){return '<td>'+(cells[c]||'')+'</td>';}).join('')+'</tr>';
  }).join('')+'</tbody></table>';
}
function pmRaidDialog(kind,id,key){
  var r=id?pmRec(id):null;var d=r?(r.data||{}):{};key=r?r.projectKey:key;
  if(!key||key==='all'){_pmToast('Pick a project first','warn');return;}
  var K=PM_RAID[kind];var f=function(lbl,html){return '<div class="pm-row"><label>'+lbl+'</label>'+html+'</div>';};
  var ta=function(idn,val,ph){return '<textarea class="inp" id="'+idn+'" rows="2" placeholder="'+_pmE(ph||'')+'">'+_pmE(val||'')+'</textarea>';};
  var inp=function(idn,val,type,ph){return '<input class="inp" id="'+idn+'" type="'+(type||'text')+'" value="'+_pmE(val||'')+'" placeholder="'+_pmE(ph||'')+'">';};
  var sel=function(idn,opts,val){return '<select class="inp" id="'+idn+'">'+opts.map(function(o){var v=typeof o==='object'?o.v:o,l=typeof o==='object'?o.l:o;return '<option value="'+_pmE(v)+'"'+(String(v)===String(val)?' selected':'')+'>'+_pmE(l)+'</option>';}).join('')+'</select>';};
  var scale=function(idn,val,words){return sel(idn,[1,2,3,4,5].map(function(n){return {v:n,l:n+' — '+words[n-1]};}),val||3);};
  var body='';
  body+=f(kind==='decision'?'Decision':'Title',inp('pmr-title',r&&r.title,'text',{risk:'What could go wrong',issue:'What has gone wrong',assumption:'What we are assuming',decision:'What was decided'}[kind]));
  if(kind==='risk'){
    body+=f('Category',sel('pmr-cat',['','Schedule','Cost','Scope','Quality','Resource','Technical','Security / compliance','Client','Vendor','Other'],d.category))+
      f('Probability',scale('pmr-p',d.probability,['rare','unlikely','possible','likely','almost certain']))+f('Impact',scale('pmr-i',d.impact,['minimal','minor','moderate','major','severe']))+
      f('Owner',pmPersonSelect('pmr-owner',d.owner||''))+f('Response',sel('pmr-resp',['Mitigate','Avoid','Transfer','Accept','Escalate'],d.response||'Mitigate'))+
      f('Mitigation',ta('pmr-mit',d.mitigation,'What we are doing to reduce it'))+f('Contingency',ta('pmr-cont',d.contingency,'What we do if it happens'))+
      f('Trigger / review date',inp('pmr-trig',d.triggerDate,'date'))+f('Trend',sel('pmr-trend',[{v:'',l:'—'},{v:'up',l:'↑ worsening'},{v:'flat',l:'→ steady'},{v:'down',l:'↓ improving'}],d.trend||''));
  } else if(kind==='issue'){
    body+=f('Description',ta('pmr-desc',d.description))+f('Priority',sel('pmr-pri',['Critical','High','Medium','Low'],d.priority||'Medium'))+f('Owner',pmPersonSelect('pmr-owner',d.owner||''))+
      f('Raised',inp('pmr-raised',d.raised||_pmToday(),'date'))+f('Due',inp('pmr-due',d.due,'date'))+f('Resolution',ta('pmr-res',d.resolution))+
      '<label style="display:flex;gap:8px;align-items:center;font-size:12.5px;margin:4px 0 8px 148px"><input type="checkbox" id="pmr-esc" '+(d.escalated?'checked':'')+'> Escalated</label>';
  } else if(kind==='assumption'){
    body+=f('Detail',ta('pmr-desc',d.description))+f('Owner',pmPersonSelect('pmr-owner',d.owner||''))+f('Validate by',inp('pmr-val',d.validateBy,'date'))+f('If wrong',ta('pmr-imp',d.impact,'What happens if this is not true'));
  } else {
    body+=f('Rationale',ta('pmr-rat',d.rationale))+f('Alternatives',ta('pmr-alt',d.alternatives))+f('Decided by',pmPersonSelect('pmr-by',d.decidedBy||''))+f('Date',inp('pmr-date',d.date||_pmToday(),'date'))+f('Impact',ta('pmr-imp',d.impact));
  }
  body+=f('Status',sel('pmr-status',K.statuses,r?r.status:K.statuses[0]));
  pmModal('<h3>'+_pmIcon('alertTriangle',18)+' '+(r?_pmE(_pmRaidNo(r))+' '+K.one:'New '+K.one)+'<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+body+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\''+_pmJ(_pmRaidNo(r))+' deleted\')">Delete</button>':'')+
    (r&&kind==='risk'?'<button class="btn btn-s" onclick="pmRiskToIssue(\''+_pmJ(r._lk)+'\')">It happened → issue</button>':'')+
    '<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmr-save">Save</button></div>',true);
  var wire=function(){
    ['pmr-owner','pmr-by'].forEach(function(x){if(document.getElementById(x))pmWirePersonSelect(x);});
    document.getElementById('pmr-save').onclick=function(){
      var v=function(x){var el=document.getElementById(x);return el?(el.type==='checkbox'?el.checked:el.value):undefined;};
      var title=String(v('pmr-title')||'').trim();if(!title){_pmToast('Give it a title','warn');return;}
      var rec=r||pmNew(kind,key,{status:K.statuses[0],data:{}});
      var nd=Object.assign({},rec.data||{});
      // the number (RISK-3) is assigned by the server when the item is first saved (audit F223)
      var put=function(k,id){var x=v(id);if(x!==undefined)nd[k]=x==='__new'?nd[k]:x;};
      if(kind==='risk'){put('category','pmr-cat');nd.probability=Number(v('pmr-p'));nd.impact=Number(v('pmr-i'));put('owner','pmr-owner');put('response','pmr-resp');put('mitigation','pmr-mit');put('contingency','pmr-cont');put('triggerDate','pmr-trig');put('trend','pmr-trend');}
      if(kind==='issue'){put('description','pmr-desc');put('priority','pmr-pri');put('owner','pmr-owner');put('raised','pmr-raised');put('due','pmr-due');put('resolution','pmr-res');nd.escalated=!!v('pmr-esc');}
      if(kind==='assumption'){put('description','pmr-desc');put('owner','pmr-owner');put('validateBy','pmr-val');put('impact','pmr-imp');}
      if(kind==='decision'){put('rationale','pmr-rat');put('alternatives','pmr-alt');put('decidedBy','pmr-by');put('date','pmr-date');put('impact','pmr-imp');}
      rec.title=title;rec.status=v('pmr-status');rec.data=nd;
      pmCloseModal(true);pmPut(rec);pmRender();
    };
  };
  wire();document.getElementById('pm-modal')._handlers=wire;
}
function pmRiskToIssue(id){
  var r=pmRec(id);if(!r)return;var d=r.data||{};
  var iss=pmNew('issue',r.projectKey,{title:r.title,status:'open',data:{description:'Raised from risk '+_pmRaidNo(r)+(d.contingency?'. Contingency: '+d.contingency:''),priority:pmRiskScore(r)>=15?'High':'Medium',owner:d.owner||'',raised:_pmToday(),fromRisk:r.id}});
  r.status='closed';r.data=Object.assign({},d,{closedNote:'Became an issue'});
  pmPut(r);pmPut(iss);pmCloseModal(true);_state_raid('issue');_pmToast('Logged as an issue');
}
function _state_raid(s){_pmState.raidSub=s;_pmSaveState();pmRender();}
async function pmRaidExport(key){
  var sheets=Object.keys(PM_RAID).map(function(k){
    var list=_pmRaidList(k,key);
    var head={risk:['ID','Project','Risk','Category','Probability','Impact','Score','Owner','Response','Mitigation','Contingency','Trigger','Trend','Status'],
      issue:['ID','Project','Issue','Description','Priority','Owner','Raised','Due','Resolution','Escalated','Status'],
      assumption:['ID','Project','Assumption','Detail','Owner','Validate by','If wrong','Status'],
      decision:['ID','Project','Decision','Rationale','Alternatives','Decided by','Date','Impact','Status']}[k];
    var rows=list.map(function(r){var d=r.data||{};var P=_pmProjName(r.projectKey);
      return {risk:[_pmRaidNo(r),P,r.title,d.category,d.probability,d.impact,pmRiskScore(r),pmPersonName(d.owner),d.response,d.mitigation,d.contingency,d.triggerDate,d.trend,r.status],
        issue:[_pmRaidNo(r),P,r.title,d.description,d.priority,pmPersonName(d.owner),d.raised,d.due,d.resolution,d.escalated?'yes':'',r.status],
        assumption:[_pmRaidNo(r),P,r.title,d.description,pmPersonName(d.owner),d.validateBy,d.impact,r.status],
        decision:[_pmRaidNo(r),P,r.title,d.rationale,d.alternatives,pmPersonName(d.decidedBy),d.date,d.impact,r.status]}[k];});
    return {name:PM_RAID[k].label,rows:[head].concat(rows)};
  });
  await _pmXlsx('RAID log - '+(key==='all'?'all projects':_pmProjName(key))+'.xlsx',sheets);
}

// ═══ STAKEHOLDERS + COMMUNICATION PLAN (phase 2) ════════════════════════════
var PM_ATTITUDE=['Champion','Supporter','Neutral','Sceptic','Blocker'];
var PM_ENGAGE=['Unaware','Resistant','Neutral','Supportive','Leading'];
var PM_FREQ={weekly:7,biweekly:14,monthly:30,quarterly:91,adhoc:0};
function _pmQuadrant(inf,int){inf=Number(inf)||0;int=Number(int)||0;return inf>=3&&int>=3?'Manage closely':inf>=3?'Keep satisfied':int>=3?'Keep informed':'Monitor';}
function pmTab_stakeholders(key){
  var list=pmRecs('stakeholder',key);var plans=pmRecs('commplan',key);var today=_pmToday();
  var W=340,H=300,pad=30;
  var dots=list.map(function(r){var d=r.data||{};var x=pad+((Number(d.interest)||1)-1)/4*(W-2*pad),y=H-pad-((Number(d.influence)||1)-1)/4*(H-2*pad);
    var c={Champion:'#16a34a',Supporter:'#22c55e',Neutral:'#64748b',Sceptic:'#d97706',Blocker:'#dc2626'}[d.attitude]||'#0891b2';
    return '<g style="cursor:pointer" onclick="pmStakeholderDialog(\''+_pmJ(key)+'\','+r.id+')"><circle cx="'+x+'" cy="'+y+'" r="7" fill="'+c+'"><title>'+_pmE(pmPersonName(d.personKey))+' — '+_pmE(_pmQuadrant(d.influence,d.interest))+'</title></circle><text x="'+(x+10)+'" y="'+(y+4)+'" font-size="10.5" fill="var(--t2)">'+_pmE(String(pmPersonName(d.personKey)).split(' ')[0])+'</text></g>';}).join('');
  var grid='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;max-width:420px;height:auto"><rect x="'+pad+'" y="'+pad+'" width="'+(W-2*pad)+'" height="'+(H-2*pad)+'" fill="none" stroke="var(--bd2)"/>'+
    '<line x1="'+(W/2)+'" y1="'+pad+'" x2="'+(W/2)+'" y2="'+(H-pad)+'" stroke="var(--bd2)" stroke-dasharray="3 3"/><line x1="'+pad+'" y1="'+(H/2)+'" x2="'+(W-pad)+'" y2="'+(H/2)+'" stroke="var(--bd2)" stroke-dasharray="3 3"/>'+
    '<text x="'+(pad+4)+'" y="'+(pad+12)+'" font-size="10" fill="var(--t3)">Keep satisfied</text><text x="'+(W-pad-4)+'" y="'+(pad+12)+'" font-size="10" fill="var(--t3)" text-anchor="end">Manage closely</text>'+
    '<text x="'+(pad+4)+'" y="'+(H-pad-4)+'" font-size="10" fill="var(--t3)">Monitor</text><text x="'+(W-pad-4)+'" y="'+(H-pad-4)+'" font-size="10" fill="var(--t3)" text-anchor="end">Keep informed</text>'+
    '<text x="'+(W/2)+'" y="'+(H-8)+'" font-size="10.5" fill="var(--t2)" text-anchor="middle">Interest →</text><text x="12" y="'+(H/2)+'" font-size="10.5" fill="var(--t2)" text-anchor="middle" transform="rotate(-90 12 '+(H/2)+')">Influence →</text>'+dots+'</svg>';
  var html='<div class="pm-bar"><button class="btn btn-p" onclick="pmStakeholderDialog(\''+_pmJ(key)+'\')">'+_pmIcon('plus',14,'#fff')+' Add stakeholder</button><button class="btn btn-s" onclick="pmCommPlanDialog(\''+_pmJ(key)+'\')">＋ Communication</button><span class="sp"></span><button class="btn btn-s" onclick="pmStakeExport(\''+_pmJ(key)+'\')">Excel</button></div>';
  html+='<div class="pm-split wide"><div class="pm-card"><div class="pm-h">Influence / interest</div>'+(list.length?grid:'<div class="pm-muted">Add stakeholders to see them on the grid.</div>')+'</div>'+
    '<div class="pm-card pm-scroll" style="padding:0">'+(list.length?'<table class="pm-table"><thead><tr><th>Stakeholder</th><th>Role</th><th>Strategy</th><th>Attitude</th><th>Engagement</th><th>Needs</th></tr></thead><tbody>'+list.map(function(r){var d=r.data||{};var p=pmPerson(d.personKey);
      return '<tr class="clk" onclick="pmStakeholderDialog(\''+_pmJ(key)+'\','+r.id+')"><td><b>'+_pmE(p?p.name:'?')+'</b>'+pmChangedBy(r)+(p&&p.org?'<div class="pm-muted">'+_pmE(p.org)+'</div>':'')+'</td><td>'+_pmE(d.role||'—')+'</td><td>'+_pmE(_pmQuadrant(d.influence,d.interest))+'</td><td>'+_pmE(d.attitude||'—')+'</td><td class="pm-muted">'+_pmE((d.engageNow||'?')+' → '+(d.engageWant||'?'))+'</td><td class="pm-muted" style="max-width:220px">'+_pmE(d.needs||'')+'</td></tr>';}).join('')+'</tbody></table>':'<div class="pm-empty"><b>No stakeholders yet</b>Add the people who care about this project — sponsors, client contacts, approvers.</div>')+'</div></div>';
  html+='<div class="pm-card pm-scroll" style="margin-top:12px;padding:0"><div class="pm-h" style="padding:12px 14px 0">'+_pmIcon('mail',15)+' Communication plan</div>'+(plans.length?'<table class="pm-table"><thead><tr><th>What</th><th>Audience</th><th>Channel</th><th>How often</th><th>Owner</th><th>Last sent</th><th>Next due</th><th></th></tr></thead><tbody>'+plans.map(function(r){var d=r.data||{};var next=_pmCommNext(r);var late=next&&next<=today;
      return '<tr><td class="clk" onclick="pmCommPlanDialog(\''+_pmJ(key)+'\','+r.id+')"><b>'+_pmE(r.title)+'</b>'+pmChangedBy(r)+'</td><td>'+_pmE((d.audience||[]).map(pmPersonName).concat(d.audienceText?[d.audienceText]:[]).join(', ')||'—')+'</td><td>'+_pmE(d.channel||'')+'</td><td>'+_pmE(({weekly:'Weekly',biweekly:'Every 2 weeks',monthly:'Monthly',quarterly:'Quarterly',adhoc:'As needed'})[d.frequency]||'')+'</td><td>'+_pmE(pmPersonName(d.owner)||'You')+'</td><td class="pm-muted">'+(d.lastSent?_pmDate(d.lastSent):'never')+'</td><td>'+(next?(late?'<b style="color:var(--warn)">'+_pmDate(next)+'</b>':_pmDate(next)):'—')+'</td>'+
        '<td style="white-space:nowrap"><button class="btn btn-s" style="height:24px;font-size:11px" onclick="pmGo(null,\'reports\');setTimeout(function(){pmReportNew(\''+_pmJ(key)+'\','+r.id+')},50)">Draft report</button> <button class="btn btn-s" style="height:24px;font-size:11px" onclick="pmCommMarkSent(\''+_pmJ(r._lk)+'\')">Mark sent</button></td></tr>';}).join('')+'</tbody></table>':'<div class="pm-empty" style="padding:16px">Plan who hears what and when — e.g. a weekly status email to the client, a monthly steering update.</div>')+'</div>';
  return html;
}
function _pmCommNext(r){var d=r.data||{};var n=PM_FREQ[d.frequency];if(!n)return d.nextDue||null;var base=d.lastSent||d.startDate||_pmToday();return d.lastSent?_pmAddDays(base,n):base;}
function pmCommMarkSent(id){var r=pmRec(id);if(!r)return;r.data=Object.assign({},r.data,{lastSent:_pmToday()});pmPut(r);pmRender();_pmToast('Marked sent');}
function pmStakeholderDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};
  var s=function(idn,arr,val){return '<select class="inp" id="'+idn+'">'+arr.map(function(o){return '<option'+(o===val?' selected':'')+'>'+_pmE(o)+'</option>';}).join('')+'</select>';};
  var n5=function(idn,val,lo,hi){return '<select class="inp" id="'+idn+'">'+[1,2,3,4,5].map(function(n){return '<option value="'+n+'"'+(Number(val||3)===n?' selected':'')+'>'+n+(n===1?' — '+lo:n===5?' — '+hi:'')+'</option>';}).join('')+'</select>';};
  pmModal('<h3>'+_pmIcon('user',18)+' '+(r?'Stakeholder':'Add stakeholder')+'<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label>Person</label>'+pmPersonSelect('pms-person',d.personKey||'')+'</div>'+
    '<div class="pm-row"><label>Role on project</label><input class="inp" id="pms-role" value="'+_pmE(d.role||'')+'" placeholder="Sponsor, client lead, approver…"></div>'+
    '<div class="pm-row"><label>Influence</label>'+n5('pms-inf',d.influence,'little say','can stop it')+'</div>'+
    '<div class="pm-row"><label>Interest</label>'+n5('pms-int',d.interest,'barely affected','very affected')+'</div>'+
    '<div class="pm-row"><label>Attitude</label>'+s('pms-att',PM_ATTITUDE,d.attitude||'Neutral')+'</div>'+
    '<div class="pm-row"><label>Engagement now</label>'+s('pms-en',PM_ENGAGE,d.engageNow||'Neutral')+'</div>'+
    '<div class="pm-row"><label>Engagement wanted</label>'+s('pms-ew',PM_ENGAGE,d.engageWant||'Supportive')+'</div>'+
    '<div class="pm-row" style="align-items:start"><label>What they need</label><textarea class="inp" id="pms-needs" rows="2" placeholder="Expectations, concerns, how they like updates">'+_pmE(d.needs||'')+'</textarea></div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Stakeholder removed\')">Remove</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pms-save">Save</button></div>');
  var wire=function(){pmWirePersonSelect('pms-person');document.getElementById('pms-save').onclick=function(){
    var v=function(x){return document.getElementById(x).value;};var pk=v('pms-person');if(!pk||pk==='__new'){_pmToast('Choose a person','warn');return;}
    var rec=r||pmNew('stakeholder',key,{data:{}});rec.title=pmPersonName(pk);
    rec.data=Object.assign({},rec.data,{personKey:pk,role:v('pms-role'),influence:Number(v('pms-inf')),interest:Number(v('pms-int')),attitude:v('pms-att'),engageNow:v('pms-en'),engageWant:v('pms-ew'),needs:v('pms-needs')});
    pmCloseModal(true);pmPut(rec);pmRender();};};
  wire();document.getElementById('pm-modal')._handlers=wire;
}
function pmCommPlanDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};
  var stake=pmRecs('stakeholder',key).map(function(s){return (s.data||{}).personKey;}).filter(Boolean);
  var ppl=pmPeopleAll().filter(function(p){return stake.indexOf(p.key)>=0||(d.audience||[]).indexOf(p.key)>=0;});
  if(!ppl.length)ppl=pmPeopleAll();
  pmModal('<h3>'+_pmIcon('mail',18)+' '+(r?'Communication':'Plan a communication')+'<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label>What</label><input class="inp" id="pmc-title" value="'+_pmE(r?r.title:'Weekly status report')+'"></div>'+
    '<div class="pm-row" style="align-items:start"><label>Audience</label><div style="max-height:150px;overflow:auto;border:1px solid var(--bd2);border-radius:6px;padding:6px">'+ppl.map(function(p){return '<label style="display:flex;gap:6px;align-items:center;font-size:12.5px;padding:2px 0"><input type="checkbox" class="pmc-aud" value="'+_pmE(p.key)+'" '+((d.audience||[]).indexOf(p.key)>=0?'checked':'')+'> '+_pmE(p.name)+(p.email?' <span class="pm-muted">'+_pmE(p.email)+'</span>':'')+'</label>';}).join('')+'</div></div>'+
    '<div class="pm-row"><label>Also (free text)</label><input class="inp" id="pmc-audt" value="'+_pmE(d.audienceText||'')+'" placeholder="e.g. Steering committee"></div>'+
    '<div class="pm-row"><label>Channel</label><select class="inp" id="pmc-ch">'+['Email','Meeting','Call','Report','Dashboard','Slack / Teams'].map(function(o){return '<option'+(o===d.channel?' selected':'')+'>'+o+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>How often</label><select class="inp" id="pmc-fr">'+Object.keys(PM_FREQ).map(function(k){return '<option value="'+k+'"'+(k===(d.frequency||'weekly')?' selected':'')+'>'+({weekly:'Weekly',biweekly:'Every 2 weeks',monthly:'Monthly',quarterly:'Quarterly',adhoc:'As needed'})[k]+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>First / next due</label><input class="inp" type="date" id="pmc-start" value="'+_pmE(d.startDate||_pmToday())+'"></div>'+
    '<div class="pm-row"><label>Owner</label>'+pmPersonSelect('pmc-owner',d.owner||'',{blankLabel:'Me'})+'</div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Communication removed\')">Remove</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmc-save">Save</button></div>');
  var wire=function(){pmWirePersonSelect('pmc-owner');document.getElementById('pmc-save').onclick=function(){
    var v=function(x){return document.getElementById(x).value;};var t=v('pmc-title').trim();if(!t)return;
    var rec=r||pmNew('commplan',key,{data:{}});rec.title=t;
    rec.data=Object.assign({},rec.data,{audience:Array.prototype.map.call(document.querySelectorAll('.pmc-aud:checked'),function(x){return x.value;}),audienceText:v('pmc-audt'),channel:v('pmc-ch'),frequency:v('pmc-fr'),startDate:v('pmc-start'),owner:v('pmc-owner')==='__new'?'':v('pmc-owner')});
    pmCloseModal(true);pmPut(rec);pmRender();};};
  wire();document.getElementById('pm-modal')._handlers=wire;
}
async function pmStakeExport(key){
  var st=pmRecs('stakeholder',key).map(function(r){var d=r.data||{};var p=pmPerson(d.personKey)||{};return [p.name,p.email,p.org,d.role,d.influence,d.interest,_pmQuadrant(d.influence,d.interest),d.attitude,d.engageNow,d.engageWant,d.needs];});
  var cp=pmRecs('commplan',key).map(function(r){var d=r.data||{};return [r.title,(d.audience||[]).map(pmPersonName).concat(d.audienceText?[d.audienceText]:[]).join('; '),d.channel,d.frequency,pmPersonName(d.owner)||'Me',d.lastSent||'',_pmCommNext(r)||''];});
  await _pmXlsx('Stakeholders - '+_pmProjName(key)+'.xlsx',[{name:'Register',rows:[['Name','Email','Organisation','Role','Influence','Interest','Strategy','Attitude','Engagement now','Engagement wanted','Needs']].concat(st)},{name:'Communication plan',rows:[['What','Audience','Channel','Frequency','Owner','Last sent','Next due']].concat(cp)}]);
}

// ═══ STATUS REPORTS (phase 2) ═══════════════════════════════════════════════
// kind 'report': title = headline, data = {rag, periodDays, summary,
// accomplishments[], next[], risks[], asks[], metrics{}, audience[], sentTo[],
// commPlanId, sentAt}.
function pmTab_reports(key){
  var list=pmRecs('report',key).slice().sort(function(a,b){return String(b.createdAt||b.updatedAt).localeCompare(String(a.createdAt||a.updatedAt));});
  var html='<div class="pm-bar"><button class="btn btn-p" onclick="pmReportNew(\''+_pmJ(key)+'\')">'+_pmIcon('sparkles',14,'#fff')+' New status report</button><span class="pm-muted">Drafted by AI from this project’s live data — you edit, then email it, print it or turn it into a slide deck.</span></div>';
  if(!list.length)return html+'<div class="pm-card pm-empty"><b>No reports yet</b>Press “New status report”.</div>';
  html+='<div class="pm-card pm-scroll" style="padding:0"><table class="pm-table"><thead><tr><th>Date</th><th>Status</th><th>Headline</th><th>Sent to</th><th></th></tr></thead><tbody>'+list.map(function(r){var d=r.data||{};
    return '<tr><td class="pm-muted">'+_pmDate(_dayOf(r.createdAt||r.updatedAt))+'</td><td>'+_pmRagPill(d.rag)+'</td><td class="clk" onclick="pmReportEdit(\''+_pmJ(r._lk)+'\')"><b>'+_pmE(r.title||'Status report')+'</b></td><td class="pm-muted">'+_pmE((d.sentTo||[]).join(', ')||'—')+'</td>'+
      '<td style="white-space:nowrap"><button class="btn btn-s" style="height:26px" onclick="pmReportEmail(\''+_pmJ(r._lk)+'\')">Email</button> <button class="btn btn-s" style="height:26px" onclick="pmReportPrint(\''+_pmJ(r._lk)+'\')">PDF</button> <button class="btn btn-s" style="height:26px" onclick="pmReportDeck(\''+_pmJ(r._lk)+'\')">Slides</button> <button class="btn btn-s" style="height:26px" onclick="pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Report deleted\')">×</button></td></tr>';}).join('')+'</tbody></table></div>';
  return html;
}
/** Everything the report (and its AI draft) is built from. */
function pmReportContext(key,days){
  days=days||7;var today=_pmToday(),since=_pmAddDays(today,-days),ahead=_pmAddDays(today,14);
  var items=pmItems(key),pr=pmProgress(key),ev=pmEvm(key);
  var doneIn=items.filter(function(i){var c=i.src&&(i.src.completedAt||i.src.completed_at);return i.done&&c&&String(c).slice(0,10)>=since;});
  var upcoming=items.filter(function(i){return !i.done&&i.due&&i.due>=today&&i.due<=ahead;}).sort(function(a,b){return a.due.localeCompare(b.due);});
  var overdue=items.filter(function(i){return !i.done&&i.due&&i.due<today;});
  var ms=pmMilestones(key);
  var risks=pmRecs('risk',key).filter(function(r){return r.status!=='closed';}).sort(function(a,b){return pmRiskScore(b)-pmRiskScore(a);}).slice(0,6);
  var issues=pmRecs('issue',key).filter(function(r){return ['resolved','closed'].indexOf(r.status)<0;}).slice(0,6);
  var decisions=pmRecs('decision',key).filter(function(r){var dt=(r.data||{}).date;return dt&&dt>=since;});
  var dl=pmDelegations(key).filter(_pmDlgOpen);
  var changes=pmRecs('change',key).filter(function(r){return r.status==='proposed'||((r.data||{}).decidedAt||'')>=since;});
  return {key:key,name:_pmProjName(key),days:days,since:since,today:today,pr:pr,ev:ev,doneIn:doneIn,upcoming:upcoming,overdue:overdue,
    milestones:{done:ms.filter(function(m){return m.done;}),next:ms.filter(function(m){return !m.done;}).slice(0,5)},risks:risks,issues:issues,decisions:decisions,
    late:dl.filter(function(r){return _pmDlgLate(r,today);}),blocked:dl.filter(function(r){return r.status==='blocked'||r.status==='at_risk';}),changes:changes,rag:pmRag(key).computed};
}
function _pmReportFacts(c){
  var L=[];
  L.push('PROJECT: '+c.name+' · period '+c.since+' to '+c.today+' · computed status '+c.rag);
  L.push('PROGRESS: '+c.pr.pct+'% ('+c.pr.done+'/'+c.pr.total+' items), '+c.pr.overdue+' overdue');
  if(c.ev&&c.ev.bac)L.push('BUDGET: BAC '+_pmMoney(c.ev.bac)+', actual cost '+_pmMoney(c.ev.ac)+', earned value '+_pmMoney(c.ev.ev)+(c.ev.cpi?', CPI '+c.ev.cpi.toFixed(2):'')+(c.ev.spi?', SPI '+c.ev.spi.toFixed(2):'')+(c.ev.eac?', forecast at completion '+_pmMoney(c.ev.eac):'')+
    (c.ev.spiT?', SPI(t) '+c.ev.spiT.toFixed(2):'')+(c.ev.forecastFinish?', forecast finish '+c.ev.forecastFinish+' vs planned '+c.ev.planFinish:'')+(c.ev.mr?', management reserve '+_pmMoney(c.ev.mr):''));
  var ch=c.key?pmContractHealth(c.key):null;
  if(ch)L.push('CONTRACT: '+[ch.rec.title,ch.d.number,ch.d.type,ch.d.customer].filter(Boolean).join(' · ')+(ch.pop1?', period of performance ends '+ch.pop1:'')+(ch.funded?', funded '+_pmMoney(ch.funded)+' of '+_pmMoney(ch.ceiling)+' ceiling, spent '+_pmMoney(ch.spent):'')+(ch.runout?', funds run out about '+ch.runout:'')+
    ', billed '+_pmMoney(ch.billed)+', paid '+_pmMoney(ch.paid)+(ch.soon.length?'; deliverables due in 30 days: '+ch.soon.slice(0,6).map(function(r){return r.title+' ('+(r.data||{}).due+')';}).join('; '):'')+(ch.warn.length?'; WARNINGS: '+ch.warn.map(function(w){return w.text;}).join('; '):''));
  if(c.doneIn.length)L.push('COMPLETED THIS PERIOD: '+c.doneIn.slice(0,15).map(function(i){return i.title;}).join('; '));
  if(c.milestones.done.length)L.push('MILESTONES DONE: '+c.milestones.done.slice(-5).map(function(m){return m.name;}).join('; '));
  if(c.upcoming.length)L.push('DUE IN NEXT 14 DAYS: '+c.upcoming.slice(0,12).map(function(i){return i.title+' ('+i.due+')';}).join('; '));
  if(c.milestones.next.length)L.push('NEXT MILESTONES: '+c.milestones.next.map(function(m){return m.name+(m.date?' ('+m.date+')':'');}).join('; '));
  if(c.overdue.length)L.push('OVERDUE: '+c.overdue.slice(0,10).map(function(i){return i.title+' (was due '+i.due+')';}).join('; '));
  if(c.risks.length)L.push('TOP RISKS: '+c.risks.map(function(r){var d=r.data||{};return r.title+' [score '+pmRiskScore(r)+(d.mitigation?', mitigation: '+String(d.mitigation).slice(0,80):'')+']';}).join('; '));
  if(c.issues.length)L.push('OPEN ISSUES: '+c.issues.map(function(r){return r.title+((r.data||{}).priority?' ['+r.data.priority+']':'');}).join('; '));
  if(c.decisions.length)L.push('DECISIONS: '+c.decisions.map(function(r){return r.title;}).join('; '));
  if(c.late.length)L.push('LATE DELEGATED WORK: '+c.late.map(function(r){return _pmDlgRefLabel(r)+' with '+pmPersonName((r.data||{}).personKey)+' (expected '+(r.data||{}).expectedBy+')';}).join('; '));
  if(c.blocked.length)L.push('BLOCKED/AT RISK DELEGATED: '+c.blocked.map(function(r){return _pmDlgRefLabel(r)+' with '+pmPersonName((r.data||{}).personKey);}).join('; '));
  if(c.changes.length)L.push('CHANGE REQUESTS: '+c.changes.map(function(r){var d=r.data||{};return r.title+' ['+r.status+(d.costImpact?', '+_pmMoney(d.costImpact):'')+(d.scheduleDays?', '+d.scheduleDays+' days':'')+']';}).join('; '));
  return L.join('\n');
}
function pmReportNew(key,commPlanId){pmReportEdit(null,key,commPlanId);}
function pmReportEdit(id,key,commPlanId){
  var r=id?pmRec(id):null;var d=r?(r.data||{}):{};key=r?r.projectKey:key;
  if(!r){var c=pmReportContext(key,7);d={rag:c.rag,periodDays:7,accomplishments:c.doneIn.slice(0,8).map(function(i){return i.title;}),next:c.upcoming.slice(0,6).map(function(i){return i.title+' — '+_pmDate(i.due);}),
    risks:c.risks.slice(0,4).map(function(x){return x.title;}).concat(c.issues.slice(0,3).map(function(x){return 'Issue: '+x.title;})),asks:[],commPlanId:commPlanId||null};
    if(commPlanId){var cp=pmRec(commPlanId);if(cp&&cp.data)d.audience=(cp.data.audience||[]).slice();}}
  var lines=function(a){return _pmE((a||[]).join('\n'));};
  pmModal('<h3>'+_pmIcon('mail',18)+' Status report — '+_pmE(_pmProjName(key))+'<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    '<div class="pm-bar"><span class="pm-muted">Period</span><select class="inp" id="pmrep-days" style="width:auto">'+[7,14,30].map(function(n){return '<option value="'+n+'"'+((d.periodDays||7)===n?' selected':'')+'>Last '+n+' days</option>';}).join('')+'</select>'+
      '<button class="btn btn-s" id="pmrep-ai">'+_pmIcon('sparkles',14)+' Draft with AI</button><span class="pm-muted" id="pmrep-ai-out"></span></div>'+
    '<div class="pm-row"><label>Overall status</label><select class="inp" id="pmrep-rag">'+['green','amber','red'].map(function(x){return '<option value="'+x+'"'+(d.rag===x?' selected':'')+'>'+x[0].toUpperCase()+x.slice(1)+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>Headline</label><input class="inp" id="pmrep-title" value="'+_pmE(r?r.title:'')+'" placeholder="One line: where things stand"></div>'+
    '<div class="pm-row" style="align-items:start"><label>Summary</label><textarea class="inp" id="pmrep-sum" rows="3">'+_pmE(d.summary||'')+'</textarea></div>'+
    '<div class="pm-row" style="align-items:start"><label>Accomplished<br><span class="pm-muted">one per line</span></label><textarea class="inp" id="pmrep-acc" rows="4">'+lines(d.accomplishments)+'</textarea></div>'+
    '<div class="pm-row" style="align-items:start"><label>Next</label><textarea class="inp" id="pmrep-next" rows="4">'+lines(d.next)+'</textarea></div>'+
    '<div class="pm-row" style="align-items:start"><label>Risks & issues</label><textarea class="inp" id="pmrep-risk" rows="3">'+lines(d.risks)+'</textarea></div>'+
    '<div class="pm-row" style="align-items:start"><label>Decisions / help needed</label><textarea class="inp" id="pmrep-asks" rows="2">'+lines(d.asks)+'</textarea></div>'+
    '<div class="pm-acts"><button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-s" id="pmrep-save">Save</button><button class="btn btn-p" id="pmrep-saveemail">Save &amp; email…</button></div>',true);
  var collect=function(){
    var v=function(x){return document.getElementById(x).value;};var ls=function(x){return v(x).split('\n').map(function(s){return s.trim();}).filter(Boolean);};
    var rec=r||pmNew('report',key,{data:{}});
    var c=pmReportContext(key,Number(v('pmrep-days')));
    rec.title=v('pmrep-title').trim()||'Status report';
    rec.data=Object.assign({},rec.data||{},{rag:v('pmrep-rag'),periodDays:Number(v('pmrep-days')),summary:v('pmrep-sum'),accomplishments:ls('pmrep-acc'),next:ls('pmrep-next'),risks:ls('pmrep-risk'),asks:ls('pmrep-asks'),
      metrics:{pct:c.pr.pct,done:c.pr.done,total:c.pr.total,overdue:c.pr.overdue,cpi:c.ev&&c.ev.cpi,spi:c.ev&&c.ev.spi,bac:c.ev&&c.ev.bac,lateDelegations:c.late.length},audience:d.audience||[],commPlanId:d.commPlanId||null,date:_pmToday()});
    return rec;
  };
  document.getElementById('pmrep-save').onclick=function(){var rec=collect();pmCloseModal(true);pmPut(rec).then(function(){pmRender();});};
  document.getElementById('pmrep-saveemail').onclick=async function(){var rec=collect();pmCloseModal(true);await pmPut(rec);pmRender();pmReportEmail(rec.id);};
  document.getElementById('pmrep-ai').onclick=async function(){
    var out=document.getElementById('pmrep-ai-out');out.textContent='Writing…';this.disabled=true;
    try{
      var c=pmReportContext(key,Number(document.getElementById('pmrep-days').value));
      var sys='You are a senior program manager writing a concise project status report for executives and clients. Use ONLY the FACTS. Be specific (names, dates, numbers), plain business English, no hype. '+
        'Return ONLY JSON: {"rag":"green|amber|red","headline":"≤14 words","summary":"2-3 sentences","accomplishments":["≤8 items"],"next":["≤6 items, with dates where known"],"risks":["≤5 risks/issues, each with what is being done"],"asks":["decisions or help needed from the reader, ≤3, may be empty"]}. '+
        'Pick rag from the facts: red if major milestones are slipping, budget is badly over, or critical issues are unresolved; amber for manageable slippage or open high risks; else green.';
      var res=await _trpc('ai.assist',{systemPrompt:sys.slice(0,3900),userContent:_pmReportFacts(c).slice(0,7800),provider:(typeof _getAIConfig==='function'?_getAIConfig().provider:undefined)},'mutation');
      var raw=String(res&&(res.result||res.text)||'');var m=raw.match(/\{[\s\S]*\}/);if(!m)throw new Error('the AI reply was not usable');
      var o=JSON.parse(m[0]);
      var set=function(id,val){var el=document.getElementById(id);if(el&&val!=null)el.value=Array.isArray(val)?val.join('\n'):val;};
      if(['green','amber','red'].indexOf(o.rag)>=0)set('pmrep-rag',o.rag);
      set('pmrep-title',o.headline);set('pmrep-sum',o.summary);set('pmrep-acc',o.accomplishments);set('pmrep-next',o.next);set('pmrep-risk',o.risks);set('pmrep-asks',o.asks);
      out.textContent='Drafted — edit anything before sending.';
    }catch(e){out.textContent='AI draft failed: '+String(e&&e.message||e).slice(0,120);}
    finally{this.disabled=false;}
  };
}
function pmReportHtml(r,forEmail){
  var d=r.data||{},m=d.metrics||{};var c={green:'#16a34a',amber:'#d97706',red:'#dc2626'}[d.rag]||'#64748b';
  var sec=function(t,a){return a&&a.length?'<h2 style="font-size:14px;margin:18px 0 6px;color:#0f172a;border-bottom:2px solid #0891b2;padding-bottom:3px">'+t+'</h2><ul style="margin:0;padding-left:20px">'+a.map(function(x){return '<li style="margin:3px 0">'+_pmE(x)+'</li>';}).join('')+'</ul>':'';};
  var met=[m.total!=null?['Complete',m.pct+'%']:null,m.overdue!=null?['Overdue items',m.overdue]:null,m.cpi?['CPI',Number(m.cpi).toFixed(2)]:null,m.spi?['SPI',Number(m.spi).toFixed(2)]:null,m.lateDelegations?['Late delegated',m.lateDelegations]:null].filter(Boolean);
  return '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a;max-width:680px;font-size:14px;line-height:1.5">'+
    '<div style="font-size:12px;color:#64748b">'+_pmE(_pmProjName(r.projectKey))+' · status report · '+_pmE(_pmDate(d.date||_dayOf(r.createdAt)))+'</div>'+
    '<div style="display:flex;align-items:center;gap:10px;margin:6px 0 10px"><span style="background:'+c+';color:#fff;border-radius:12px;padding:2px 12px;font-weight:700;font-size:12px">'+_pmE((d.rag||'').toUpperCase())+'</span><b style="font-size:18px">'+_pmE(r.title||'')+'</b></div>'+
    (d.summary?'<p style="margin:0 0 10px">'+_pmE(d.summary)+'</p>':'')+
    (met.length?'<table style="border-collapse:collapse;margin:6px 0"><tr>'+met.map(function(x){return '<td style="padding:6px 14px 6px 0"><div style="font-size:18px;font-weight:700">'+_pmE(x[1])+'</div><div style="font-size:11px;color:#64748b">'+_pmE(x[0])+'</div></td>';}).join('')+'</tr></table>':'')+
    sec('Accomplished',d.accomplishments)+sec('Next',d.next)+sec('Risks & issues',d.risks)+sec('Decisions / help needed',d.asks)+
    (forEmail?'<p style="font-size:11px;color:#94a3b8;margin-top:18px">Sent with LevelUp.</p>':'')+'</div>';
}
function pmReportPrint(id){var r=pmRec(id);if(!r)return;_pmPrint('Status report — '+_pmProjName(r.projectKey),pmReportHtml(r,false));}
function pmReportEmail(id){
  var r=pmRec(id);if(!r)return;var d=r.data||{};
  var stake=pmRecs('stakeholder',r.projectKey).map(function(s){return (s.data||{}).personKey;});
  var ppl=pmPeopleAll().filter(function(p){return p.email&&(stake.indexOf(p.key)>=0||(d.audience||[]).indexOf(p.key)>=0);});
  if(!ppl.length)ppl=pmPeopleAll().filter(function(p){return p.email;}).slice(0,40);
  pmModal('<h3>'+_pmIcon('mail',18)+' Email this report<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    '<div class="pm-row"><label>Subject</label><input class="inp" id="pmre-subj" value="'+_pmE(_pmProjName(r.projectKey)+' — status '+_pmDate(_pmToday())+': '+(r.title||''))+'"></div>'+
    '<div class="pm-row" style="align-items:start"><label>To</label><div style="max-height:180px;overflow:auto;border:1px solid var(--bd2);border-radius:6px;padding:6px">'+(ppl.length?ppl.map(function(p){return '<label style="display:flex;gap:6px;align-items:center;font-size:12.5px;padding:2px 0"><input type="checkbox" class="pmre-to" value="'+_pmE(p.email)+'" '+((d.audience||[]).indexOf(p.key)>=0?'checked':'')+'> '+_pmE(p.name)+' <span class="pm-muted">'+_pmE(p.email)+'</span></label>';}).join(''):'<span class="pm-muted">No people with email addresses yet.</span>')+'</div></div>'+
    '<div class="pm-row"><label>Other addresses</label><div style="flex:1"><input class="inp" id="pmre-more" placeholder="comma-separated"><div style="font-size:11.5px;color:var(--t3);margin-top:3px">Only people in this workspace, your PM people or your Contacts.</div></div></div>'+
    '<div class="pm-row"><label></label><label style="display:flex;gap:6px;align-items:center;font-size:12.5px"><input type="checkbox" id="pmre-me" checked> Send me a copy</label></div>'+
    '<div class="pm-card" style="max-height:30vh;overflow:auto;background:#fff">'+pmReportHtml(r,false)+'</div>'+
    '<div class="pm-acts"><button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmre-send">Send</button></div>',true);
  document.getElementById('pmre-send').onclick=async function(){
    var to=Array.prototype.map.call(document.querySelectorAll('.pmre-to:checked'),function(x){return x.value;});
    document.getElementById('pmre-more').value.split(/[,;\s]+/).map(function(s){return s.trim();}).filter(function(s){return /@/.test(s);}).forEach(function(s){to.push(s);});
    if(document.getElementById('pmre-me').checked&&D.creds&&D.creds.email)to.push(D.creds.email);
    to=to.filter(function(x,i){return to.indexOf(x)===i;});
    if(!to.length){_pmToast('Pick at least one recipient','warn');return;}
    if(!confirm('Send this report to '+to.length+' address'+(to.length===1?'':'es')+'?\n\n'+to.join('\n')))return;
    var b=this;b.disabled=true;b.textContent='Sending…';
    try{
      var res=await _trpc('pm.emailReport',{to:to,subject:document.getElementById('pmre-subj').value,html:pmReportHtml(r,true)},'mutation');
      r.data=Object.assign({},r.data,{sentTo:(r.data.sentTo||[]).concat(to.filter(function(x){return (r.data.sentTo||[]).indexOf(x)<0;})),sentAt:new Date().toISOString()});pmPut(r);
      if(r.data.commPlanId)pmCommMarkSent(r.data.commPlanId);
      pmCloseModal(true);_pmToast('✉️ Sent to '+res.sent+(res.failed&&res.failed.length?' · failed: '+res.failed.join(', '):''));pmRender();
    }catch(e){b.disabled=false;b.textContent='Send';_pmToast('Not sent: '+(e&&e.message||e),'error');}
  };
}
/** Build a Slides deck (the Notes → Slides module) from a report. */
function pmReportDeck(id){
  var r=pmRec(id);if(!r)return;var d=r.data||{},m=d.metrics||{};
  try{
    if(typeof ensureDecks==='function')ensureDecks();
    var rc={green:'#16a34a',amber:'#d97706',red:'#dc2626'}[d.rag]||'#0891b2';
    var T=function(x,y,w,h,text,fs,extra){return Object.assign({type:'text',x:x,y:y,w:w,h:h,text:text,fontSize:fs||18,bold:false,italic:false,align:'left',color:'#0f172a'},extra||{});};
    var slides=[
      {bg:'#0f172a',elements:[T(8,30,84,14,_pmProjName(r.projectKey),40,{bold:true,color:'#ffffff'}),T(8,46,84,8,'Status report · '+_pmDate(d.date||_pmToday()),20,{color:'#cbd5e1'}),
        {type:'shape',shape:'rect',x:8,y:60,w:16,h:7,fill:rc,radius:12},T(8,60,16,7,String(d.rag||'').toUpperCase(),18,{bold:true,color:'#ffffff',align:'center'})]},
      {bg:'#ffffff',elements:[T(6,6,88,10,r.title||'Where we are',28,{bold:true}),T(6,18,88,24,d.summary||'',18,{color:'#334155'})].concat(
        [m.total!=null?{v:m.pct+'%',l:'Complete'}:null,m.overdue!=null?{v:String(m.overdue),l:'Overdue items'}:null,m.cpi?{v:Number(m.cpi).toFixed(2),l:'CPI'}:null,m.spi?{v:Number(m.spi).toFixed(2),l:'SPI'}:null].filter(Boolean).slice(0,4).map(function(x,i){return {type:'metric',x:6+i*22,y:52,w:20,h:24,value:x.v,label:x.l,color:'#0891b2',size:36};}))},
    ];
    var bl=function(title,items,color){if(!items||!items.length)return;slides.push({bg:'#ffffff',elements:[T(6,6,88,10,title,28,{bold:true}),{type:'bullets',x:6,y:20,w:88,h:72,title:'',items:items.slice(0,9),color:color||'#0891b2'}]});};
    bl('Accomplished',d.accomplishments,'#16a34a');bl('Next',d.next,'#2563eb');
    if(d.risks&&d.risks.length)slides.push({bg:'#ffffff',elements:[T(6,6,88,10,'Risks & issues',28,{bold:true}),{type:'table',x:6,y:20,w:88,h:70,header:true,rows:[['#','Risk / issue']].concat(d.risks.slice(0,8).map(function(x,i){return [String(i+1),x];}))}]});
    bl('Decisions / help needed',d.asks,'#7c3aed');
    var deck={title:_pmProjName(r.projectKey)+' — status '+_pmDate(d.date||_pmToday()),icon:'📊',color:'#0891b2',slides:slides};
    if(typeof _dkStampIds==='function')_dkStampIds(deck);
    Object.assign(deck,{id:typeof _deckNextId==='function'?_deckNextId():Date.now(),templateKey:'pm-status',theme:{bg:'#ffffff',accent:'#0891b2'},assignees:[],assigneeNames:[],primaryAssigneeId:null,assignedTo:'',
      createdBy:(D.creds&&(D.creds.userName||D.creds.name))||'User',createdById:(D.creds&&D.creds.userId)||null,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
    D.decks=Array.isArray(D.decks)?D.decks:[];D.decks.push(deck);
    if(typeof saveDecks==='function')saveDecks();else save('decks');
    _pmToast('🖼 Deck created — opening Slides');
    nav('notes');setTimeout(function(){try{setNotesMode('slides');dkOpen(deck.id);}catch(_){}} ,200);
  }catch(e){_pmToast('Could not build the deck: '+(e&&e.message||e),'error');}
}

// ═══ CHANGE REQUESTS (phase 4) ══════════════════════════════════════════════
var PM_CR_STATUS=['proposed','approved','rejected','implemented'];
function pmTab_changes(key){
  var list=pmRecs('change',key).slice().sort(function(a,b){return ((b.data||{}).no||0)-((a.data||{}).no||0);});
  var appr=list.filter(function(r){return r.status==='approved'||r.status==='implemented';});
  var sum=function(f){return appr.reduce(function(s,r){return s+(Number((r.data||{})[f])||0);},0);};
  var html='<div class="pm-kpis"><div class="pm-kpi"><b>'+list.filter(function(r){return r.status==='proposed';}).length+'</b><span>Awaiting decision</span></div><div class="pm-kpi"><b>'+appr.length+'</b><span>Approved</span></div><div class="pm-kpi"><b>'+_pmMoney(sum('costImpact'))+'</b><span>Approved cost impact</span></div><div class="pm-kpi"><b>'+sum('scheduleDays')+' d</b><span>Approved schedule impact</span></div></div>'+
    '<div class="pm-bar"><button class="btn btn-p" onclick="pmChangeDialog(\''+_pmJ(key)+'\')">'+_pmIcon('plus',14,'#fff')+' New change request</button><span class="pm-muted">Approved cost changes are added to the budget (Budget tab).</span></div>';
  if(!list.length)return html+'<div class="pm-card pm-empty"><b>No change requests</b>Log scope, schedule or cost changes the client or team asks for, then approve or reject them.</div>';
  return html+'<div class="pm-card pm-scroll" style="padding:0"><table class="pm-table"><thead><tr><th>ID</th><th>Change</th><th>Requested by</th><th>Schedule</th><th>Cost</th><th>Status</th><th>Decided</th></tr></thead><tbody>'+list.map(function(r){var d=r.data||{};
    return '<tr class="clk" onclick="pmChangeDialog(\''+_pmJ(key)+'\','+r.id+')"><td class="pm-muted">CR-'+(d.no||'?')+'</td><td><b>'+_pmE(r.title)+'</b>'+pmChangedBy(r)+(d.scope?'<div class="pm-muted">'+_pmE(String(d.scope).slice(0,120))+'</div>':'')+'</td><td>'+_pmE(pmPersonName(d.requestedBy)||d.requestedByText||'—')+'</td><td>'+(d.scheduleDays?d.scheduleDays+' d':'—')+'</td><td>'+(d.costImpact?_pmMoney(d.costImpact):'—')+'</td><td>'+_pmPill(r.status||'proposed',{proposed:'#d97706',approved:'#16a34a',rejected:'#94a3b8',implemented:'#0891b2'}[r.status]||'#64748b')+'</td><td class="pm-muted">'+(d.decidedAt?_pmDate(d.decidedAt):'—')+'</td></tr>';}).join('')+'</tbody></table></div>';
}
function pmChangeDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};
  pmModal('<h3>'+_pmIcon('refresh',18)+' '+(r?'CR-'+(d.no||''):'New change request')+'<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label>Change</label><input class="inp" id="pmcr-title" value="'+_pmE(r?r.title:'')+'"></div>'+
    '<div class="pm-row" style="align-items:start"><label>Scope / description</label><textarea class="inp" id="pmcr-scope" rows="3">'+_pmE(d.scope||'')+'</textarea></div>'+
    '<div class="pm-row"><label>Requested by</label>'+pmPersonSelect('pmcr-by',d.requestedBy||'')+'</div>'+
    '<div class="pm-row"><label>Requested on</label><input class="inp" type="date" id="pmcr-date" value="'+_pmE(d.date||_pmToday())+'"></div>'+
    '<div class="pm-row"><label>Schedule impact (days)</label><input class="inp" type="number" id="pmcr-days" value="'+_pmE(d.scheduleDays||0)+'"></div>'+
    '<div class="pm-row"><label>Cost impact ($)</label><input class="inp" type="number" id="pmcr-cost" value="'+_pmE(d.costImpact||0)+'"></div>'+
    '<div class="pm-row" style="align-items:start"><label>Reason / benefit</label><textarea class="inp" id="pmcr-why" rows="2">'+_pmE(d.reason||'')+'</textarea></div>'+
    '<div class="pm-row"><label>Status</label><select class="inp" id="pmcr-st">'+PM_CR_STATUS.map(function(s){return '<option'+(s===(r?r.status:'proposed')?' selected':'')+'>'+s+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row" style="align-items:start"><label>Decision notes</label><textarea class="inp" id="pmcr-dec" rows="2">'+_pmE(d.decisionNotes||'')+'</textarea></div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Change request deleted\')">Delete</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmcr-save">Save</button></div>',true);
  var wire=function(){pmWirePersonSelect('pmcr-by');document.getElementById('pmcr-save').onclick=function(){
    var v=function(x){return document.getElementById(x).value;};var t=v('pmcr-title').trim();if(!t)return;
    var rec=r||pmNew('change',key,{data:{}});var nd=Object.assign({},rec.data||{});
    // CR number assigned by the server on first save (audit F223)
    var st=v('pmcr-st');if(st!==(rec.status||'proposed')&&st!=='proposed')nd.decidedAt=_pmToday();
    if(st==='proposed')delete nd.decidedAt; // back to proposed = not decided (F223)
    Object.assign(nd,{scope:v('pmcr-scope'),requestedBy:v('pmcr-by')==='__new'?'':v('pmcr-by'),date:v('pmcr-date'),scheduleDays:Number(v('pmcr-days'))||0,costImpact:Number(v('pmcr-cost'))||0,reason:v('pmcr-why'),decisionNotes:v('pmcr-dec')});
    rec.title=t;rec.status=st;rec.data=nd;pmCloseModal(true);pmPut(rec);pmRender();};};
  wire();document.getElementById('pm-modal')._handlers=wire;
}

// ═══ LESSONS LEARNED (phase 4) ══════════════════════════════════════════════
function pmTab_lessons(key){
  var list=pmRecs('lesson',key);
  var others=pmRecs('lesson').filter(function(r){return r.projectKey!==key;}).slice(-12).reverse();
  var html='<div class="pm-bar"><button class="btn btn-p" onclick="pmLessonDialog(\''+_pmJ(key)+'\')">'+_pmIcon('plus',14,'#fff')+' Add a lesson</button><button class="btn btn-s" onclick="pmLessonsExport()">Export all lessons</button></div>';
  html+=list.length?'<div class="pm-card pm-scroll" style="padding:0"><table class="pm-table"><thead><tr><th>Lesson</th><th>Category</th><th>Went</th><th>Recommendation</th><th>Date</th></tr></thead><tbody>'+list.map(function(r){var d=r.data||{};
    return '<tr class="clk" onclick="pmLessonDialog(\''+_pmJ(key)+'\','+r.id+')"><td><b>'+_pmE(r.title)+'</b>'+pmChangedBy(r)+(d.detail?'<div class="pm-muted">'+_pmE(String(d.detail).slice(0,140))+'</div>':'')+'</td><td>'+_pmE(d.category||'')+'</td><td>'+(d.went==='well'?_pmPill('well','#16a34a'):_pmPill('badly','#dc2626'))+'</td><td>'+_pmE(d.recommendation||'')+'</td><td class="pm-muted">'+_pmDate(d.date)+'</td></tr>';}).join('')+'</tbody></table></div>'
    :'<div class="pm-card pm-empty"><b>No lessons yet</b>Capture what went well and what to do differently — now, not at the end when it is forgotten.</div>';
  if(others.length)html+='<div class="pm-card" style="margin-top:12px"><div class="pm-h">'+_pmIcon('lightbulb',15)+' Lessons from other projects</div>'+others.map(function(r){var d=r.data||{};return '<div style="font-size:12.5px;padding:4px 0"><b>'+_pmE(r.title)+'</b> <span class="pm-muted">· '+_pmE(_pmProjName(r.projectKey))+'</span>'+(d.recommendation?' — '+_pmE(d.recommendation):'')+'</div>';}).join('')+'</div>';
  return html;
}
function pmLessonDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};
  pmModal('<h3>'+_pmIcon('lightbulb',18)+' Lesson learned<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label>Lesson</label><input class="inp" id="pml2-t" value="'+_pmE(r?r.title:'')+'" placeholder="One line"></div>'+
    '<div class="pm-row"><label>Went</label><select class="inp" id="pml2-w"><option value="well"'+(d.went==='well'?' selected':'')+'>Well — repeat it</option><option value="badly"'+(d.went!=='well'?' selected':'')+'>Badly — avoid it</option></select></div>'+
    '<div class="pm-row"><label>Category</label><select class="inp" id="pml2-c">'+['Planning','Scope','Schedule','Cost','Quality','People','Client','Vendors','Communication','Technical','Process'].map(function(o){return '<option'+(o===d.category?' selected':'')+'>'+o+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row" style="align-items:start"><label>What happened</label><textarea class="inp" id="pml2-d" rows="3">'+_pmE(d.detail||'')+'</textarea></div>'+
    '<div class="pm-row" style="align-items:start"><label>Recommendation</label><textarea class="inp" id="pml2-r" rows="2">'+_pmE(d.recommendation||'')+'</textarea></div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Lesson deleted\')">Delete</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pml2-save">Save</button></div>');
  document.getElementById('pml2-save').onclick=function(){var v=function(x){return document.getElementById(x).value;};var t=v('pml2-t').trim();if(!t)return;
    var rec=r||pmNew('lesson',key,{data:{date:_pmToday()}});rec.title=t;rec.data=Object.assign({},rec.data,{went:v('pml2-w'),category:v('pml2-c'),detail:v('pml2-d'),recommendation:v('pml2-r')});
    pmCloseModal(true);pmPut(rec);pmRender();};
}
async function pmLessonsExport(){
  var rows=pmRecs('lesson').map(function(r){var d=r.data||{};return [_pmProjName(r.projectKey),r.title,d.went,d.category,d.detail,d.recommendation,d.date];});
  await _pmXlsx('Lessons learned.xlsx',[{name:'Lessons',rows:[['Project','Lesson','Went','Category','What happened','Recommendation','Date']].concat(rows)}]);
}

// ═══ SCHEDULE ENGINE (phase 3) ══════════════════════════════════════════════
// Nodes come from the project's WBS (kind 'wbs' rows) when it has one, else
// straight from its items. A node: {key, name, parent, children[], dur (work
// days), sne (start-no-earlier-than ymd), preds:[{key,type,lag}], milestone,
// done, pct, refs[], rec?, item?}. pmCpm() runs a forward/backward pass on
// WORKING days (Mon–Fri unless the project counts weekends) and returns
// es/ef/ls/lf/float/critical per node plus summary roll-ups.
function _pmWorkWeekends(key){return !!pmSettings(key).workWeekends;}
function _pmIsWork(d,ww){var x=d.getDay();return ww||(x!==0&&x!==6);}
// Calendar maths on day numbers (-261). The old versions walked one day at a
// time with Date objects: ~1 s per schedule on a 500-row WBS, ~3 s for earned
// value, several times per screen. Same results (server/phase8.pmperf.test.ts
// compares them with the old loops). Day 0 = 1970-01-01, a Thursday.
var _pmDnCache={},_pmDnSize=0;
function _pmDn(ymd){var k=String(ymd).slice(0,10),c=_pmDnCache[k];if(c!==undefined)return c;var p=k.split('-');c=Math.round(Date.UTC(+p[0],+p[1]-1,+p[2])/864e5);if(++_pmDnSize>20000){_pmDnCache={};_pmDnSize=0;}_pmDnCache[k]=c;return c;}
function _pmYmdOfDn(n){var d=new Date(n*864e5);return d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0');}
function _pmWdN(n){return ((n+4)%7+7)%7;} // 0 = Sunday
function _pmIsWorkN(n,ww){if(ww)return true;var w=_pmWdN(n);return w!==0&&w!==6;}
/** Work days in [n0, n1): whole weeks at once, then at most 6 days. */
function _pmWorkDaysN(n0,n1,ww){var d=n1-n0;if(!(d>0))return 0;if(ww)return d;var w=Math.floor(d/7),c=w*5,r=d-w*7,s=_pmWdN(n0);for(var i=0;i<r;i++){var x=(s+i)%7;if(x!==0&&x!==6)c++;}return c;}
function _pmNextWork(ymd,ww){var n=_pmDn(ymd);if(isNaN(n))return _pmYmd(ymd);while(!_pmIsWorkN(n,ww))n++;return _pmYmdOfDn(n);}
function _pmAddWork(ymd,n,ww){var d=_pmDn(_pmNextWork(ymd,ww));if(isNaN(d))return _pmYmd(ymd);if(ww)return _pmYmdOfDn(d+n);var step=n<0?-1:1,left=Math.abs(n),w=Math.floor(left/5);d+=step*w*7;left-=w*5;while(left>0){d+=step;if(_pmIsWorkN(d,false))left--;}return _pmYmdOfDn(d);}
function _pmWorkBetween(a,b,ww){/* work days from a to b (b exclusive), negative if b<a */if(a===b)return 0;var na=_pmDn(a),nb=_pmDn(b);if(isNaN(na)||isNaN(nb))return 0;return nb>=na?_pmWorkDaysN(na,nb,ww):-_pmWorkDaysN(nb,na,ww);}
function _pmWbsRecs(key){return pmRecs('wbs',key).slice().sort(function(a,b){return (a.sortOrder||0)-(b.sortOrder||0)||(a.id||0)-(b.id||0);});}
function _pmWbsOrdered(key){
  var recs=_pmWbsRecs(key),kids={},roots=[],has=Object.create(null);
  recs.forEach(function(r){has[r._lk]=1;if(r.id!=null)has[String(r.id)]=1;});
  recs.forEach(function(r){var p=(r.data||{}).parentId;if(p&&has[String(p)])(kids[p]=kids[p]||[]).push(r);else roots.push(r);});
  var out=[];var walk=function(r,depth){out.push({rec:r,depth:depth});(kids[r._lk]||[]).concat(r.id?(kids[String(r.id)]||[]):[]).forEach(function(c){walk(c,depth+1);});};
  roots.forEach(function(r){walk(r,0);});
  return out;
}
function _pmKids(nodes){var ch=Object.create(null);nodes.forEach(function(c){if(c.parent!=null)(ch[c.parent]=ch[c.parent]||[]).push(c.key);});nodes.forEach(function(n){n.children=ch[n.key]||[];});}
/** A WBS row's length in work days: a milestone 0, an explicit 0 stays 0 (and
 *  is scheduled as a milestone — audit F221; it used to become 1 day), a
 *  missing or invalid value 1. */
function _pmRowDur(d){d=d||{};if(d.milestone)return 0;if(d.duration===0||d.duration==='0')return 0;return Math.max(0,Number(d.duration)||1);}
function pmScheduleNodes(key){
  var ww=_pmWorkWeekends(key);
  var wbs=_pmWbsOrdered(key);
  if(wbs.length){
    var keyOf=function(r){return 'wbs:'+(r.id||r._lk);};
    var byLk={};wbs.forEach(function(w){byLk[w.rec._lk]=w.rec;if(w.rec.id)byLk[String(w.rec.id)]=w.rec;});
    var nodes=wbs.map(function(w,i){var r=w.rec,d=r.data||{};var par=d.parentId&&byLk[d.parentId]?keyOf(byLk[d.parentId]):null;
      return {key:keyOf(r),row:i+1,name:r.title||'(unnamed)',depth:w.depth,parent:par,dur:_pmRowDur(d),sne:_pmIsYmd(d.sne)?d.sne:null,
        preds:(d.preds||[]).map(function(p){var t=byLk[String(p.id)];return t?{key:keyOf(t),type:p.type||'FS',lag:Number(p.lag)||0}:null;}).filter(Boolean),
        milestone:!!d.milestone||_pmRowDur(d)===0,done:r.status==='done'||_pmIsYmd(d.actualFinish),pct:_pmIsYmd(d.actualFinish)?100:Number(d.pct)||(r.status==='done'?100:0),refs:d.refs||[],imsType:d.imsType||'',rec:r,
        actualStart:_pmIsYmd(d.actualStart)?d.actualStart:null,actualFinish:_pmIsYmd(d.actualFinish)?d.actualFinish:null};});
    // A row with linked tasks takes its progress from them when it has no %
    // of its own: completing the linked tasks used to leave the Gantt bar
    // open and earned value at 0.
    var itemBy={};pmItems(key).forEach(function(i){itemBy[i.ref]=i;});
    nodes.forEach(function(n){
      var linked=(n.refs||[]).map(function(r){return itemBy[r];}).filter(Boolean);
      if(!linked.length||n.done)return;
      var doneN=linked.filter(function(i){return i.done;}).length;
      if(!Number((n.rec.data||{}).pct))n.pct=Math.round(doneN/linked.length*100);
      if(doneN===linked.length)n.done=true;
    });
    _pmKids(nodes);
    return {mode:'wbs',nodes:nodes,ww:ww};
  }
  var items=pmItems(key);var refs={};items.forEach(function(i){refs[i.ref]=1;});
  var nodes2=items.map(function(i,ix){
    // Audit F221: a due date on a weekend means the work day before it (it used
    // to push the finish to the Monday after).
    var s=i.start||null,f=i.due?_pmPrevWork(i.due,ww):null;var dur=s&&f?Math.max(1,_pmWorkBetween(s,f,ww)+1):1;
    return {key:i.ref,row:ix+1,name:i.title,depth:0,parent:i.parent&&refs[i.parent]?i.parent:null,dur:i.milestone?0:dur,sne:s||(f?_pmAddWork(f,-(dur-1),ww):null),
      preds:(i.preds||[]).filter(function(p){return refs[p];}).map(function(p){return {key:p,type:'FS',lag:0};}),milestone:!!i.milestone,done:i.done,pct:i.done?100:0,refs:[i.ref],item:i,dated:!!(s||f)};
  });
  var dk={};nodes2.forEach(function(n){dk[n.key]=n;});
  nodes2.forEach(function(n){var d=0,p=n.parent,g=0;while(p&&dk[p]&&g++<8){d++;p=dk[p].parent;}n.depth=d;});_pmKids(nodes2);
  return {mode:'items',nodes:nodes2,ww:ww};
}
// pmCpm / pmEvm are called many times per render (tabs, cards, Gantt, EVM,
// reports). Results are remembered until the next tick, the next pmRender,
// or any PM write (pmPut, pmDel, _pmGSaveTask, Gantt undo) — build -261.
// Callers must treat the result as read-only.
var _pmMemo=Object.create(null),_pmMemoT=0;
function _pmMemoClear(){_pmMemo=Object.create(null);}
function _pmMemoGet(kind,key,fn){var k=kind+'|'+key;if(k in _pmMemo)return _pmMemo[k];var v=fn();_pmMemo[k]=v;
  if(!_pmMemoT&&typeof setTimeout==='function')_pmMemoT=setTimeout(function(){_pmMemoT=0;_pmMemoClear();},0);return v;}
function pmCpm(key){return _pmMemoGet('cpm',key,function(){return _pmCpmCalc(key);});}
function _pmCpmCalc(key){
  var S=pmScheduleNodes(key),nodes=S.nodes,ww=S.ww,by={};nodes.forEach(function(n){by[n.key]=n;});
  var leaves=nodes.filter(function(n){return !n.children.length;});
  var starts=leaves.map(function(n){return n.sne;}).filter(Boolean).sort();
  var pset=pmSettings(key);
  var p0=_pmNextWork((_pmIsYmd(pset.startDate)&&pset.startDate)||starts[0]||_pmToday(),ww);
  var idx=function(ymd){return _pmWorkBetween(p0,_pmNextWork(ymd,ww),ww);};
  // a summary's predecessors apply to all its leaves
  var effPreds=function(n){var ps=n.preds.slice();var p=n.parent,g=0;while(p&&by[p]&&g++<8){ps=ps.concat(by[p].preds);p=by[p].parent;}return ps;};
  var lfC=Object.create(null),leafOf=function(k){if(lfC[k])return lfC[k];var n=by[k];if(!n)return [];if(!n.children.length)return (lfC[k]=[n]);lfC[k]=[];var out=[];n.children.forEach(function(c){out=out.concat(leafOf(c));});return (lfC[k]=out);};
  // expand summary predecessors into their leaves
  var predEdges={};leaves.forEach(function(n){predEdges[n.key]=[];effPreds(n).forEach(function(p){leafOf(p.key).forEach(function(l){if(l.key!==n.key)predEdges[n.key].push({key:l.key,type:p.type,lag:p.lag});});});});
  // topological order (Kahn); cycles are reported and their links ignored
  var indeg={},succ={};leaves.forEach(function(n){indeg[n.key]=0;succ[n.key]=[];});
  leaves.forEach(function(n){predEdges[n.key].forEach(function(e){if(indeg[n.key]!=null&&succ[e.key]){indeg[n.key]++;succ[e.key].push({key:n.key,type:e.type,lag:e.lag});}});});
  var q=leaves.filter(function(n){return !indeg[n.key];}).map(function(n){return n.key;}),order=[];
  for(var qi=0;qi<q.length;qi++){var k=q[qi];order.push(k);succ[k].forEach(function(s){if(--indeg[s.key]===0)q.push(s.key);});}
  var inOrd=Object.create(null);order.forEach(function(k){inOrd[k]=1;});
  var rest=leaves.filter(function(n){return !inOrd[n.key];}).map(function(n){return n.key;});
  order=order.concat(rest);
  // Audit F221: report only the rows that are ON a loop — Kahn also leaves out
  // everything downstream of one.
  var cyc=_pmOnCycle(rest,succ);
  var M={order:order,predEdges:predEdges,by:by,idx:idx,leaves:leaves,p0:p0,ww:ww};
  var R=_pmForward(M,function(n){return n.dur;});
  var finish=leaves.reduce(function(m,n){return Math.max(m,R[n.key]?R[n.key].ef:0);},0);
  order.slice().reverse().forEach(function(k){var n=by[k],r=R[k];var lf=finish;
    succ[k].forEach(function(s){var sr=R[s.key];if(!sr||sr.ls==null)return;var lag=s.lag||0,sn=by[s.key];
      var c=s.type==='SS'?sr.ls-lag+n.dur:s.type==='FF'?sr.lf-lag:s.type==='SF'?sr.lf-lag+n.dur:sr.ls-lag;lf=Math.min(lf,c);}); /* SF: this task's START must precede the successor's FINISH by the lag, so its latest finish is succ.lf-lag+dur (an extra -succ.dur made SF predecessors look critical). */
    r.lf=lf;r.ls=lf-(r.ef-r.es);r.float=r.ls-r.es;r.critical=r.float<=0&&!n.done;});
  // roll up summaries
  var roll=function(k){var n=by[k];if(!n.children.length)return R[k];var ch=n.children.map(roll).filter(Boolean);if(!ch.length){R[k]={es:0,ef:0,float:0};return R[k];}
    R[k]={es:Math.min.apply(null,ch.map(function(c){return c.es;})),ef:Math.max.apply(null,ch.map(function(c){return c.ef;})),float:Math.min.apply(null,ch.map(function(c){return c.float;})),summary:true};
    R[k].critical=ch.some(function(c){return c.critical;});return R[k];};
  nodes.filter(function(n){return !n.parent;}).forEach(function(n){roll(n.key);});
  var date=function(i){return _pmAddWork(p0,i,ww);};
  nodes.forEach(function(n){var r=R[n.key];if(!r)return;n.es=r.es;n.ef=r.ef;n.float=r.float;n.critical=!!r.critical;n.summary=!!n.children.length;
    n.start=date(r.es);n.finish=n.dur===0&&!n.summary?date(r.es):_pmAddWork(date(r.es),Math.max(0,(r.ef-r.es)-1),ww);});
  // the last day anything happens (a zero-length milestone finishes ON its day)
  var lastDay=leaves.reduce(function(m,n){var r=R[n.key];return r?Math.max(m,n.dur===0?r.es:r.ef-1):m;},0);
  return {mode:S.mode,nodes:nodes,start:p0,finish:date(Math.max(0,lastDay)),ww:ww,cycles:cyc.length,undated:S.mode==='items'?nodes.filter(function(n){return !n.dated&&!n.children.length;}).length:0,model:M};
}
/** Of the keys given (rows left out of the topological order), the ones on a cycle:
 *  members of a strongly connected component of 2+ rows, or linked to
 *  themselves (Tarjan, over edges between those rows only). */
function _pmOnCycle(keys,succ){
  var inSet=Object.create(null);keys.forEach(function(k){inSet[k]=1;});
  var index=0,stack=[],on=Object.create(null),idx=Object.create(null),low=Object.create(null),out=[];
  var strong=function(v){idx[v]=low[v]=index++;stack.push(v);on[v]=1;
    (succ[v]||[]).forEach(function(e){var w=e.key;if(!inSet[w])return;if(idx[w]==null){strong(w);low[v]=Math.min(low[v],low[w]);}else if(on[w])low[v]=Math.min(low[v],idx[w]);});
    if(low[v]===idx[v]){var comp=[],w;do{w=stack.pop();on[w]=0;comp.push(w);}while(w!==v);
      if(comp.length>1||(succ[v]||[]).some(function(e){return e.key===v;}))out=out.concat(comp);}};
  keys.forEach(function(k){if(idx[k]==null)strong(k);});
  var set=Object.create(null);out.forEach(function(k){set[k]=1;});return keys.filter(function(k){return set[k];});
}
/** Forward pass over the leaves in topological order with durations from
 *  durOf(node) — pmCpm uses the planned durations, the Monte Carlo (-251)
 *  sampled ones. R[key] = {es, ef, drv (the predecessor that set es)}. */
function _pmForward(M,durOf){
  var R={};
  M.order.forEach(function(k){var n=M.by[k],dur=durOf(n),es=n.sne?Math.max(0,M.idx(n.sne)):0,drv=null;
    M.predEdges[k].forEach(function(e){var p=R[e.key];if(!p)return;var lag=e.lag||0;
      var c=e.type==='SS'?p.es+lag:e.type==='FF'?p.ef+lag-dur:e.type==='SF'?p.es+lag-dur:p.ef+lag;if(c>es||(c===es&&!drv&&c>0)){es=c;drv=e.key;}});
    // Actual dates (-249) are facts: an actual start pins the start, an
    // actual finish pins the end, whatever the logic says.
    if(n.actualStart){es=Math.max(0,M.idx(n.actualStart));drv=null;}
    if(n.actualFinish)dur=Math.max(n.milestone?0:1,M.idx(n.actualFinish)-es+1);
    R[k]={es:es,ef:es+dur,drv:drv};});
  return R;
}

// ─── baselines + milestones ─────────────────────────────────────────────────
function pmBaselines(key){return pmRecs('baseline',key).slice().sort(function(a,b){return String(b.createdAt||b.updatedAt).localeCompare(String(a.createdAt||a.updatedAt));});}
function pmBaselineSave(key){
  var name=prompt('Name this baseline (a snapshot of today’s plan to compare against later):','Baseline '+_pmDate(_pmToday()));if(!name)return;
  var c=pmCpm(key),snap={};c.nodes.forEach(function(n){snap[n.key]={start:n.start,finish:n.finish,dur:n.dur};});
  var rec=pmNew('baseline',key,{title:name,data:{at:new Date().toISOString(),nodes:snap,start:c.start,finish:c.finish}});
  pmPut(rec).then(function(){pmSetSettings(key,{baselineLk:(rec.id?'id'+rec.id:rec._lk)})/* real saved id, not the temporary key (F223) */;pmRender();});
  _pmToast('📌 Baseline saved');
}
function _pmActiveBaseline(key){var lk=pmSettings(key).baselineLk;var b=pmBaselines(key);if(lk==='none')return null;return b.find(function(x){return x._lk===lk||'id'+x.id===lk;})||b[0]||null;}
function pmMilestoneDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};
  pmModal('<h3>'+_pmIcon('target',18)+' Milestone<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label>Milestone</label><input class="inp" id="pmm-t" value="'+_pmE(r?r.title:'')+'"></div>'+
    '<div class="pm-row"><label>Date</label><input class="inp" type="date" id="pmm-d" value="'+_pmE(d.date||'')+'"></div>'+
    '<div class="pm-row"><label>Done</label><input type="checkbox" id="pmm-done" '+(r&&r.status==='done'?'checked':'')+'></div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Milestone deleted\')">Delete</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmm-save">Save</button></div>');
  document.getElementById('pmm-save').onclick=function(){var t=document.getElementById('pmm-t').value.trim();if(!t)return;var rec=r||pmNew('milestone',key,{data:{}});rec.title=t;rec.status=document.getElementById('pmm-done').checked?'done':null;rec.data=Object.assign({},rec.data,{date:document.getElementById('pmm-d').value||null});pmCloseModal(true);pmPut(rec);pmRender();};
}

// ─── Gantt ──────────────────────────────────────────────────────────────────
function pmTab_schedule(key){
  _pmGCSS();
  var c=pmCpm(key),zoom=_pmState.ganttZoom||'week',crit=_pmState.ganttCrit!==false,hideDone=!!_pmState.ganttHideDone;
  var base=_pmActiveBaseline(key),bases=pmBaselines(key);
  var ms=pmMilestones(key).filter(function(m){return m.src==='project'||m.src==='pm';});
  var nodes=c.nodes.filter(function(n){return !(hideDone&&n.done&&!n.summary);});
  var html='<div class="pm-bar">'+['week','month','quarter'].map(function(z){return '<button class="pm-chip'+(zoom===z?' on':'')+'" onclick="_pmState.ganttZoom=\''+z+'\';_pmSaveState();pmRender()">'+z[0].toUpperCase()+z.slice(1)+'</button>';}).join('')+
    '<button class="pm-chip'+(crit?' on':'')+'" onclick="_pmState.ganttCrit='+(!crit)+';_pmSaveState();pmRender()">⛓ Critical path</button>'+
    '<button class="pm-chip'+(hideDone?' on':'')+'" onclick="_pmState.ganttHideDone='+(!hideDone)+';_pmSaveState();pmRender()">Hide done</button>'+
    '<span class="pm-muted">Baseline</span><select class="inp" onchange="pmSetSettings(\''+_pmJ(key)+'\',{baselineLk:this.value});pmRender()"><option value="none"'+(!base?' selected':'')+'>none</option>'+bases.map(function(b){return '<option value="'+_pmE(b.id?'id'+b.id:b._lk)+'"'+(base&&base._lk===b._lk?' selected':'')+'>'+_pmE(b.title)+'</option>';}).join('')+'</select>'+
    '<span class="sp"></span><button class="btn btn-s" onclick="pmBaselineSave(\''+_pmJ(key)+'\')">📌 Save baseline</button><button class="btn btn-s" onclick="pmMilestoneDialog(\''+_pmJ(key)+'\')">◆ Milestone</button>'+
    (c.mode==='wbs'||c.nodes.some(function(n){return n.item&&n.item.editable;})?'<button class="btn btn-s" onclick="pmWbsWriteBack(\''+_pmJ(key)+'\')" title="Copy the computed dates onto the linked LevelUp tasks">Write dates to tasks</button>':'')+'</div>';
  if(c.mode==='items')html+='<div class="pm-muted" style="margin-bottom:8px">Showing task dates'+(c.undated?' — '+c.undated+' item'+(c.undated===1?' has':'s have')+' no dates and '+(c.undated===1?'sits':'sit')+' at the project start':'')+'. Build a WBS on the <a href="javascript:void(0)" onclick="pmGo(null,\'ims\')">WBS / IMS</a> tab for durations, dependencies and an exportable schedule.</div>';
  if(c.cycles)html+='<div style="color:var(--red);font-size:12px;margin-bottom:8px">⚠ '+c.cycles+' item'+(c.cycles===1?' is':'s are')+' in a dependency loop — those links were ignored.</div>';
  if(!nodes.length&&!ms.length)return html+'<div class="pm-card pm-empty"><b>Nothing to schedule yet</b>Add tasks to this project, or build a WBS.</div>';
  // timeline range
  var all=nodes.map(function(n){return n.start;}).concat(nodes.map(function(n){return n.finish;})).concat(ms.map(function(m){return m.date;})).filter(Boolean);
  if(base)Object.keys(base.data.nodes||{}).forEach(function(k){var b=base.data.nodes[k];if(b){all.push(b.start);all.push(b.finish);}});
  all.sort();var t0=_pmAddDays(all[0]||_pmToday(),-3),t1=_pmAddDays(all[all.length-1]||_pmToday(),7);
  var ppd={week:22,month:7,quarter:2.4}[zoom];var days=_pmDays(t0,t1)+1,W=Math.max(400,Math.round(days*ppd)),L=440,rowH=28,HEAD=34;
  var x=function(ymd){return Math.round(_pmDays(t0,ymd)*ppd);};
  // header ticks
  var ticks='';for(var i=0;i<days;i++){var dt=_pmAddDays(t0,i),d=new Date(dt+'T12:00:00');
    var label=zoom==='week'?(d.getDay()===1?d.toLocaleDateString(undefined,{month:'short',day:'numeric'}):''):zoom==='month'?(d.getDay()===1?String(d.getDate()):''):(d.getDate()===1?d.toLocaleDateString(undefined,{month:'short',year:'2-digit'}):'');
    if(zoom!=='quarter'&&d.getDate()===1)ticks+='<div style="position:absolute;left:'+x(dt)+'px;top:0;font-size:10.5px;font-weight:700;color:var(--t2)">'+d.toLocaleDateString(undefined,{month:'short'})+'</div>';
    if(label)ticks+='<div style="position:absolute;left:'+x(dt)+'px;top:16px;font-size:10px;color:var(--t3);border-left:1px solid var(--bd1);padding-left:2px;height:18px">'+label+'</div>';
    if(!_pmIsWork(d,c.ww)&&zoom==='week')ticks+='<div style="position:absolute;left:'+x(dt)+'px;top:'+HEAD+'px;width:'+Math.ceil(ppd)+'px;height:{{H}}px;background:var(--s2);opacity:.6;pointer-events:none"></div>';}
  var today=_pmToday();
  var rows=nodes.map(function(n,ri){
    var bl=base&&base.data.nodes&&base.data.nodes[n.key];
    var color=n.done?'#94a3b8':(crit&&n.critical?'#dc2626':(n.summary?'#475569':'var(--page-accent,#0891b2)'));
    var bx=x(n.start),bw=Math.max(n.milestone?0:6,x(_pmAddDays(n.finish,1))-bx);
    // Editable bars (-250): data-* only — one delegated pointer/keyboard layer
    // (block "Editable Gantt") does the dragging.
    var can=_pmGCan(c,n),any=can.move||can.resize||can.link;
    var ga=' class="pm-gbar" data-gk="'+_pmE(n.key)+'" data-move="'+(can.move?1:0)+'" data-resize="'+(can.resize?1:0)+'" data-link="'+(can.link?1:0)+'"'+
      (any?' tabindex="0" role="button" aria-label="'+_pmE(n.name+', '+_pmDate(n.start)+' to '+_pmDate(n.finish)+'.'+(can.move?' Arrow keys move it.':'')+(can.resize?' Shift and arrow keys change its length.':''))+'"':'');
    var hd=(can.resize?'<div class="pm-gres" aria-hidden="true"></div>':'')+(can.link?'<div class="pm-glink" aria-hidden="true" title="Drag onto another bar to link them"></div>':'');
    var bar=n.milestone?'<div'+ga+' title="'+_pmE(n.name+' — '+_pmDate(n.start))+'" style="position:absolute;left:'+(bx-7)+'px;top:7px;width:14px;height:14px"><div style="width:14px;height:14px;transform:rotate(45deg);background:'+color+'"></div>'+hd+'</div>'
      :n.summary?'<div title="'+_pmE(n.name)+'" style="position:absolute;left:'+bx+'px;top:10px;width:'+bw+'px;height:7px;background:'+color+';border-radius:2px"></div>'
      :'<div'+ga+' title="'+_pmE(n.name+' · '+_pmDate(n.start)+' → '+_pmDate(n.finish)+(n.float!=null?' · float '+n.float+'d':''))+'" style="position:absolute;left:'+bx+'px;top:6px;width:'+bw+'px;height:'+(bl?11:16)+'px;background:'+color+';border-radius:4px;opacity:'+(n.done?.6:1)+'"><div style="height:100%;width:'+(n.pct||0)+'%;background:rgba(255,255,255,.35);border-radius:4px"></div>'+hd+'</div>';
    var blBar=bl&&bl.start?'<div title="Baseline '+_pmDate(bl.start)+' → '+_pmDate(bl.finish)+'" style="position:absolute;left:'+x(bl.start)+'px;top:19px;width:'+Math.max(4,x(_pmAddDays(bl.finish,1))-x(bl.start))+'px;height:5px;background:#94a3b8;border-radius:2px;opacity:.8"></div>':'';
    var varD=bl&&bl.finish?_pmWorkBetween(bl.finish,n.finish,c.ww):null;
    return '<div style="display:flex;height:'+rowH+'px;border-bottom:1px solid var(--bd1)">'+
      '<div class="gl" style="width:'+L+'px;flex:none;display:grid;grid-template-columns:minmax(0,1fr) 70px 70px 44px 44px;align-items:center;font-size:12px;padding:0 6px;'+(n.summary?'font-weight:650':'')+'">'+
        '<div style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding-left:'+(n.depth*14)+'px;cursor:pointer" title="'+_pmE(n.name)+'" onclick="'+(n.item?'pmOpenItem(\''+_pmJ(n.item.ref)+'\')':'pmGo(null,\'ims\')')+'">'+(n.milestone?'◆ ':'')+(n.done?'✓ ':'')+_pmE(n.name)+'</div>'+
        '<div class="pm-muted">'+_pmDate(n.start)+'</div><div class="pm-muted">'+_pmDate(n.finish)+'</div>'+
        '<div class="pm-muted" title="Float (slack) in work days">'+(n.summary||n.done?'':(n.critical?'<b style="color:var(--red)">0</b>':n.float))+'</div>'+
        '<div title="Finish vs baseline (work days)" style="font-size:11px;'+(varD>0?'color:var(--red)':varD<0?'color:var(--ok)':'color:var(--t3)')+'">'+(varD==null?'':varD>0?'+'+varD:varD)+'</div></div>'+
      '<div style="position:relative;width:'+W+'px;flex:none"'+(can.link?' data-grow="'+_pmE(n.key)+'"':'')+'>'+blBar+bar+'</div></div>';
  }).join('');
  // milestone rows (project/PM milestones that are not tasks)
  rows+=ms.length?'<div style="display:flex;height:'+rowH+'px;border-bottom:1px solid var(--bd1);background:var(--s2)"><div class="gl" style="width:'+L+'px;flex:none;padding:6px;font-size:11px;font-weight:700;color:var(--t3)">MILESTONES</div><div style="width:'+W+'px;flex:none"></div></div>'+
    ms.map(function(m){return '<div style="display:flex;height:'+rowH+'px;border-bottom:1px solid var(--bd1)"><div class="gl" style="width:'+L+'px;flex:none;padding:6px;font-size:12px;cursor:'+(m.id?'pointer':'default')+'" '+(m.id?'onclick="pmMilestoneDialog(\''+_pmJ(key)+'\','+m.id+')"':'')+'>◆ '+_pmE(m.name)+(m.id?pmChangedBy(pmRec(m.id)):'')+' <span class="pm-muted">'+(m.date?_pmDate(m.date):'no date')+'</span></div><div style="position:relative;width:'+W+'px;flex:none">'+(m.date?'<div title="'+_pmE(m.name)+'" style="position:absolute;left:'+(x(m.date)-7)+'px;top:7px;width:14px;height:14px;transform:rotate(45deg);background:'+(m.done?'#94a3b8':m.date<today?'#dc2626':'#7c3aed')+'"></div>':'')+'</div></div>';}).join(''):'';
  var nRows=nodes.length+(ms.length?ms.length+1:0),H=nRows*rowH;
  // dependency arrows
  var pos={};nodes.forEach(function(n,i){pos[n.key]={i:i,n:n};});
  var arrows=nodes.map(function(n){return (n.preds||[]).map(function(p){var a=pos[p.key];if(!a)return '';var pn=a.n;
    var x1=(p.type==='SS'||p.type==='SF')?x(pn.start):x(_pmAddDays(pn.finish,1)),y1=a.i*rowH+rowH/2;
    var x2=(p.type==='FF'||p.type==='SF')?x(_pmAddDays(n.finish,1)):x(n.start),y2=pos[n.key].i*rowH+rowH/2;
    var col=crit&&n.critical&&pn.critical?'#dc2626':'var(--t3)',dpath='M'+x1+' '+y1+' h8 V'+y2+' H'+(x2-2);
    // a wide invisible copy takes the click (-250): change or remove the link
    var hit=c.mode==='wbs'||(n.item&&n.item.editable)?'<path class="pm-garr" data-from="'+_pmE(p.key)+'" data-to="'+_pmE(n.key)+'" d="'+dpath+'" fill="none" stroke="transparent" stroke-width="10"><title>'+_pmE(pn.name+' → '+n.name+' · '+(p.type||'FS')+(p.lag?(p.lag>0?' +':' ')+p.lag+'d':'')+' — click to change')+'</title></path>':'';
    return '<path d="'+dpath+'" fill="none" stroke="'+col+'" stroke-width="1.3" marker-end="url(#pm-arr)" opacity=".85"/>'+hit;}).join('');}).join('');
  var todayLine=today>=t0&&today<=t1?'<div style="position:absolute;left:'+(L+x(today))+'px;top:0;bottom:0;width:2px;background:#dc2626;opacity:.5;z-index:1;pointer-events:none"></div>':'';
  html+='<div class="pm-card pm-scroll" style="padding:0;max-height:72vh"><div class="pm-gantt" data-key="'+_pmE(key)+'" data-ppd="'+ppd+'" style="position:relative;width:'+(L+W)+'px">'+
    '<div style="display:flex;height:'+HEAD+'px;position:sticky;top:0;z-index:3;background:var(--s1);border-bottom:1px solid var(--bd2)"><div class="gl" style="width:'+L+'px;flex:none;display:grid;grid-template-columns:minmax(0,1fr) 70px 70px 44px 44px;align-items:end;padding:0 6px 6px;font-size:10.5px;color:var(--t3);font-weight:700;text-transform:uppercase"><div>'+(c.mode==='wbs'?'WBS':'Task')+'</div><div>Start</div><div>Finish</div><div>Float</div><div>Var</div></div><div style="position:relative;width:'+W+'px;flex:none">'+ticks.replace(/\{\{H\}\}/g,String(H))+'</div></div>'+
    rows+todayLine+
    '<svg style="position:absolute;left:'+L+'px;top:'+HEAD+'px;pointer-events:none;z-index:2" width="'+W+'" height="'+H+'"><defs><marker id="pm-arr" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" fill="var(--t3)"/></marker></defs>'+arrows+'</svg>'+
    '</div></div><div class="pm-muted" style="margin-top:6px">Project '+_pmDate(c.start)+' → <b>'+_pmDate(c.finish)+'</b>'+(base?' · baseline finish '+_pmDate(base.data.finish)+' ('+(function(v){return v>0?'+'+v+' work days late':v<0?Math.abs(v)+' work days early':'on baseline';})(_pmWorkBetween(base.data.finish,c.finish,c.ww))+')':'')+(c.ww?'':' · work days are Mon–Fri')+'</div>'+
    (nodes.some(function(n){return _pmGCan(c,n).move;})?'<div class="pm-muted" style="margin-top:3px">Drag a bar to move it, drag its right edge to change its length, drag its ● onto another bar to make that one follow it. Click an arrow to change or remove a link. A selected bar moves with the arrow keys (Shift: length).</div>':'');
  return html;
}
/** Copy computed WBS dates onto the linked native tasks (explicit button). */
function pmWbsWriteBack(key){
  var c=pmCpm(key),n=0;var list=[];
  c.nodes.forEach(function(nd){if(nd.summary)return;(nd.refs||[]).forEach(function(ref){if(ref.indexOf('task:')!==0)return;var t=(D.tasks||[]).find(function(x){return 'task:'+x.id===ref;});if(t&&(t.startDate!==nd.start||t.due!==nd.finish))list.push({t:t,s:nd.start,f:nd.finish});});});
  if(!list.length){_pmToast('Tasks already match the schedule');return;}
  if(!confirm('Update start and due dates on '+list.length+' task'+(list.length===1?'':'s')+' to match the schedule?'))return;
  // Audit F223: snapshot what the tasks held so the change can be undone.
  var snap=list.map(function(x){return {id:x.t.id,startDate:x.t.startDate,due:x.t.due,updatedAt:x.t.updatedAt,s:x.s,f:x.f};});
  list.forEach(function(x){x.t.startDate=x.s;x.t.due=x.f;x.t.updatedAt=new Date().toISOString();n++;});
  try{save('tasks');}catch(_){}pmRender();
  try{toast({type:'info',title:'Dates written',msg:'Updated '+n+' task'+(n===1?'':'s'),duration:10000,actions:[{label:'Undo',primary:true,onClick:function(){_pmWriteBackUndo(snap);}}]});}catch(_){_pmToast('Updated '+n+' task'+(n===1?'':'s'));}
}
/** Put back the start/due dates a "Write dates to tasks" changed — on the tasks
 *  as they are NOW (looked up by id), and only where the date is still the one
 *  written (a later edit wins). */
function _pmWriteBackUndo(snap){
  var n=0;(snap||[]).forEach(function(x){var t=(D.tasks||[]).find(function(y){return String(y.id)===String(x.id);});if(!t)return;var ch=false;
    if(t.startDate===x.s){t.startDate=x.startDate;ch=true;}if(t.due===x.f){t.due=x.due;ch=true;}
    if(ch){t.updatedAt=new Date().toISOString();n++;}});
  try{save('tasks');}catch(_){}_pmMemoClear();try{pmRender();}catch(_){}
  _pmToast('Restored the dates on '+n+' task'+(n===1?'':'s'));
}

// ═══ EDITABLE GANTT (build -250) ═══════════════════════════════════════════
// Drag a bar to move it, its right edge to change its length, its ● onto
// another bar to link them; click an arrow to change or remove a link; arrow
// keys on a focused bar (Shift = length). Mouse, pen and touch (touch moves a
// bar after a short hold, so a quick swipe still scrolls the chart).
// What a change writes:
//  WBS rows   — move = "start no earlier than" (sne); length = duration in
//               work days; link = data.preds {id,type,lag}. Logic still wins:
//               a row its predecessors hold later says so in the toast.
//  Task dates — (no WBS) the LevelUp task's startDate/due and predecessorIds.
//               Atlas / Nifty items and summaries are not editable here.
// Every drag edit offers Undo. A link that would make a loop is refused.
function _pmGCan(c,n){
  if(!n||n.summary)return {};
  if(c.mode==='wbs')return {move:!n.actualStart,resize:!n.milestone&&!n.actualFinish,link:true};
  if(!(n.item&&n.item.editable&&n.item.src))return {};
  return {move:true,resize:!n.milestone,link:true};
}
function _pmPrevWork(ymd,ww){var n=_pmDn(ymd);if(isNaN(n))return _pmYmd(ymd);while(!_pmIsWorkN(n,ww))n--;return _pmYmdOfDn(n);}
function _pmGNode(key,gk){return pmCpm(key).nodes.find(function(n){return n.key===gk;})||null;}
/** Re-render the Schedule tab keeping the chart where it was scrolled. */
function _pmGRender(focusGk){
  var sc=document.querySelector('#pm-body .pm-gantt');sc=sc&&sc.closest('.pm-scroll');
  var sl=sc?sc.scrollLeft:0,st=sc?sc.scrollTop:0;
  pmRender();
  var nsc=document.querySelector('#pm-body .pm-gantt');nsc=nsc&&nsc.closest('.pm-scroll');
  if(nsc){nsc.scrollLeft=sl;nsc.scrollTop=st;}
  if(focusGk){var el=document.querySelector('#pm-body .pm-gbar[data-gk="'+(window.CSS&&CSS.escape?CSS.escape(focusGk):focusGk)+'"]');if(el)try{el.focus({preventScroll:true});}catch(_){el.focus();}}
}
/** Undo closure for one node (a WBS row's data, or a task's dates + links). */
function _pmGSnap(n){
  if(n.rec){var lk=n.rec._lk,d=JSON.parse(JSON.stringify(n.rec.data||{}));return function(){var r=pmRec(lk);if(!r)return;r.data=d;pmPut(r);};}
  var t=n.item&&n.item.src;if(!t)return function(){};
  var s={startDate:t.startDate,due:t.due,predecessorIds:Array.isArray(t.predecessorIds)?t.predecessorIds.slice():t.predecessorIds};
  return function(){_pmMemoClear();Object.keys(s).forEach(function(k){if(s[k]===undefined)delete t[k];else t[k]=s[k];});t.updatedAt=new Date().toISOString();try{save('tasks');}catch(_){}};
}
function _pmGDone(msg,undo,gk,quiet){
  _pmGRender(gk);
  if(quiet){if(msg.warn)_pmToast(msg.text,'warn');return;}
  try{toast({type:msg.warn?'warn':'success',title:'Schedule updated',msg:msg.text,duration:8000,actions:[{label:'Undo',primary:true,onClick:function(){undo();_pmGRender();}}]});}catch(_){_pmToast(msg.text);}
}
function _pmGSaveTask(t){_pmMemoClear();t.updatedAt=new Date().toISOString();try{save('tasks');}catch(_){}}
/** Move a bar so it starts on newStart (snapped to a work day). */
function pmGanttMove(key,gk,newStart,quiet){
  var c=pmCpm(key),n=c.nodes.find(function(x){return x.key===gk;});if(!n||!_pmGCan(c,n).move)return;
  newStart=_pmNextWork(newStart,c.ww);if(newStart===n.start)return _pmGRender(gk);
  var undo=_pmGSnap(n);
  if(n.rec){var r=n.rec;r.data=Object.assign({},r.data,{sne:newStart});pmPut(r);}
  else{var t=n.item.src,dur=Math.max(0,n.dur-1);
    if(_pmIsYmd(t.startDate)||!_pmIsYmd(t.due))t.startDate=newStart;
    if(_pmIsYmd(t.due))t.due=_pmAddWork(newStart,dur,c.ww);
    _pmGSaveTask(t);}
  var after=_pmGNode(key,gk),held=after&&after.start!==newStart;
  _pmGDone({text:held?'“'+n.name+'” starts '+_pmDate(after.start)+' — '+(after.start>newStart?'its predecessors hold it there':'the project start holds it there'):'“'+n.name+'” now starts '+_pmDate(newStart)+(after?' and finishes '+_pmDate(after.finish):''),warn:held},undo,gk,quiet);
}
/** Change a bar's length so it finishes on newFinish (snapped back to a work day). */
function pmGanttResize(key,gk,newFinish,quiet){
  var c=pmCpm(key),n=c.nodes.find(function(x){return x.key===gk;});if(!n||!_pmGCan(c,n).resize)return;
  newFinish=_pmPrevWork(newFinish,c.ww);if(newFinish<n.start)newFinish=n.start;if(newFinish===n.finish)return _pmGRender(gk);
  var days=_pmWorkBetween(n.start,newFinish,c.ww)+1,undo=_pmGSnap(n);
  if(n.rec){var r=n.rec;r.data=Object.assign({},r.data,{duration:Math.max(1,days)});pmPut(r);}
  else{var t=n.item.src;if(!_pmIsYmd(t.startDate))t.startDate=n.start;t.due=newFinish;_pmGSaveTask(t);}
  _pmGDone({text:'“'+n.name+'” is now '+days+' work day'+(days===1?'':'s')+', finishing '+_pmDate(newFinish)},undo,gk,quiet);
}
/** Make `toK` follow `fromK` (finish → start). */
function pmGanttLink(key,fromK,toK){
  if(!fromK||!toK||fromK===toK)return;
  var c=pmCpm(key),from=c.nodes.find(function(x){return x.key===fromK;}),to=c.nodes.find(function(x){return x.key===toK;});
  if(!from||!to||!_pmGCan(c,from).link||!_pmGCan(c,to).link)return;
  if((to.preds||[]).some(function(p){return p.key===fromK;})){_pmToast('“'+to.name+'” already follows “'+from.name+'”');return;}
  var undo=_pmGSnap(to),before=c.cycles;
  if(to.rec){if(!from.rec.id){_pmToast('Still saving that row — try again in a moment','warn');return;}
    to.rec.data=Object.assign({},to.rec.data,{preds:((to.rec.data||{}).preds||[]).concat([{id:from.rec.id,type:'FS',lag:0}])});pmPut(to.rec);}
  else{var t=to.item.src;t.predecessorIds=(Array.isArray(t.predecessorIds)?t.predecessorIds:[]).concat([from.item.src.id]);_pmGSaveTask(t);}
  if(pmCpm(key).cycles>before){undo();_pmGRender();_pmToast('That link would make a loop — “'+from.name+'” already depends on “'+to.name+'”','warn');return;}
  _pmGDone({text:'“'+to.name+'” now follows “'+from.name+'”'},undo,toK);
}
function _pmGPredMatch(to,from){return function(p){var id=String(p.id);return to.rec?(from.rec&&(id===String(from.rec.id)||id===from.rec._lk)):String(p)===String(from.item.src.id);};}
/** Change or remove one link (opened by clicking its arrow). */
function pmGanttLinkDialog(key,fromK,toK){
  var c=pmCpm(key),from=c.nodes.find(function(x){return x.key===fromK;}),to=c.nodes.find(function(x){return x.key===toK;});if(!from||!to)return;
  var wbs=!!to.rec,cur=(to.preds||[]).find(function(p){return p.key===fromK;})||{type:'FS',lag:0};
  // a link set on a summary row (it applies to every row inside) is changed on WBS / IMS
  var direct=wbs?((to.rec.data||{}).preds||[]).some(_pmGPredMatch(to,from)):(to.item&&to.item.editable&&(to.item.src.predecessorIds||[]).some(_pmGPredMatch(to,from)));
  var TYPES=[['FS','Finish → start'],['SS','Start → start'],['FF','Finish → finish'],['SF','Start → finish']];
  pmModal('<h3>'+_pmIcon('link',18)+' Link<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    '<div style="margin-bottom:10px;font-size:13px"><b>'+_pmE(from.name)+'</b> → <b>'+_pmE(to.name)+'</b></div>'+
    (!direct?'<div class="pm-muted">This link comes from a summary row — change it on the <a href="javascript:void(0)" onclick="pmCloseModal();pmGo(null,\'ims\')">WBS / IMS</a> tab.</div>':
     wbs?'<div class="pm-row"><label for="pmgl-t">Type</label><select class="inp" id="pmgl-t">'+TYPES.map(function(t){return '<option value="'+t[0]+'"'+((cur.type||'FS')===t[0]?' selected':'')+'>'+t[1]+'</option>';}).join('')+'</select></div>'+
       '<div class="pm-row"><label for="pmgl-l">Lag (work days)</label><input class="inp" type="number" id="pmgl-l" value="'+_pmE(String(cur.lag||0))+'"></div><div class="pm-muted" style="font-size:12px">A negative lag is a lead. The schedule health check prefers plain finish → start links with no lag.</div>'
       :'<div class="pm-muted">Task links are finish → start. Build a WBS (WBS / IMS tab) for other link types and lags.</div>')+
    '<div class="pm-acts">'+(direct?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" id="pmgl-rm">Remove link</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">'+(direct&&wbs?'Cancel':'Close')+'</button>'+(direct&&wbs?'<button class="btn btn-p" id="pmgl-save">Save</button>':'')+'</div>');
  var rm=document.getElementById('pmgl-rm');
  if(rm)rm.onclick=function(){var undo=_pmGSnap(to),m=_pmGPredMatch(to,from);pmCloseModal(true);
    if(wbs){to.rec.data=Object.assign({},to.rec.data,{preds:(to.rec.data.preds||[]).filter(function(p){return !m(p);})});pmPut(to.rec);}
    else{var t=to.item.src;t.predecessorIds=(t.predecessorIds||[]).filter(function(p){return !m(p);});_pmGSaveTask(t);}
    _pmGDone({text:'Link removed — “'+to.name+'” no longer waits for “'+from.name+'”'},undo,toK);};
  var sv=document.getElementById('pmgl-save');
  if(sv)sv.onclick=function(){var type=document.getElementById('pmgl-t').value,lag=Math.round(Number(document.getElementById('pmgl-l').value)||0);
    var undo=_pmGSnap(to),m=_pmGPredMatch(to,from),before=pmCpm(key).cycles;pmCloseModal(true);
    to.rec.data=Object.assign({},to.rec.data,{preds:(to.rec.data.preds||[]).map(function(p){return m(p)?Object.assign({},p,{type:type,lag:lag}):p;})});pmPut(to.rec);
    if(pmCpm(key).cycles>before){undo();_pmGRender();_pmToast('That change would make a loop','warn');return;}
    _pmGDone({text:'Link set to '+type+(lag?(lag>0?' +':' ')+lag+'d':'')},undo,toK);};
}
// ─── the pointer + keyboard layer (one set of document listeners) ───────────
var _pmGD=null;
function _pmGCSS(){
  if(document.getElementById('lu-pm-gantt-css'))return;
  var s=document.createElement('style');s.id='lu-pm-gantt-css';
  // bars (and their ● / resize handles) above the arrow layer (z-index 2): an
  // outgoing arrow's hit path covered the ● of every bar that had a successor (-261)
  s.textContent='.pm-gantt .pm-gbar{z-index:3}.pm-gantt .pm-gbar[data-move="1"]{cursor:grab}'+
    '.pm-gantt .pm-gbar:focus-visible{outline:2px solid var(--page-accent,#0891b2);outline-offset:2px}'+
    '.pm-gantt .pm-gres{position:absolute;right:-3px;top:-2px;bottom:-2px;width:9px;cursor:ew-resize;touch-action:none}'+
    '.pm-gantt .pm-glink{position:absolute;right:-15px;top:50%;width:10px;height:10px;margin-top:-5px;border-radius:50%;box-sizing:border-box;background:var(--s1);border:2px solid var(--page-accent,#0891b2);cursor:crosshair;opacity:0;transition:opacity .12s;touch-action:none}'+
    '.pm-gantt .pm-gbar:hover .pm-glink,.pm-gantt .pm-gbar:focus .pm-glink,.pm-gantt.linking .pm-glink{opacity:1}'+
    '@media (pointer:coarse){.pm-gantt .pm-glink{opacity:.85;width:16px;height:16px;margin-top:-8px;right:-22px}.pm-gantt .pm-gres{width:16px;right:-8px}}'+
    '.pm-gantt .pm-gbar.drag{box-shadow:0 3px 10px rgba(0,0,0,.28);z-index:5;cursor:grabbing}'+
    '.pm-gantt [data-grow].pm-gdrop{background:color-mix(in srgb,var(--page-accent,#0891b2) 14%,transparent)}'+
    '.pm-gantt .pm-garr{pointer-events:stroke;cursor:pointer}'+
    '#pm-gtip{position:fixed;z-index:9500;background:var(--t1);color:var(--bg);font-size:11.5px;font-weight:600;padding:3px 8px;border-radius:5px;pointer-events:none;white-space:nowrap}';
  document.head.appendChild(s);
}
function _pmGTip(text,x,y){var t=document.getElementById('pm-gtip');if(!text){if(t)t.remove();return;}
  if(!t){t=document.createElement('div');t.id='pm-gtip';document.body.appendChild(t);}t.textContent=text;t.style.left=(x+14)+'px';t.style.top=(y-30)+'px';}
function _pmGEnd(){
  if(!_pmGD)return;var g=_pmGD;_pmGD=null;clearTimeout(g.hold);
  _pmGTip(null);if(g.line)g.line.remove();if(g.g)g.g.classList.remove('linking');
  if(g.bar)g.bar.classList.remove('drag');if(g.over)g.over.classList.remove('pm-gdrop');
  return g;
}
function _pmGStart(g){
  g.active=true;g.bar.classList.add('drag');
  if(g.mode==='link'){g.g.classList.add('linking');
    var ns='http://www.w3.org/2000/svg',sv=document.createElementNS(ns,'svg');sv.setAttribute('style','position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:6;overflow:visible');
    var ln=document.createElementNS(ns,'line');ln.setAttribute('stroke','var(--page-accent,#0891b2)');ln.setAttribute('stroke-width','2');ln.setAttribute('stroke-dasharray','5 3');sv.appendChild(ln);g.g.appendChild(sv);g.line=sv;g.ln=ln;}
}
document.addEventListener('pointerdown',function(e){
  if(e.button!==0||_pmGD)return;
  var h=e.target&&e.target.closest&&e.target.closest('.pm-gres,.pm-glink,.pm-gbar');if(!h)return;
  var g=h.closest('.pm-gantt'),bar=h.closest('.pm-gbar');if(!g||!bar)return;
  var mode=h.classList.contains('pm-gres')?'resize':h.classList.contains('pm-glink')?'link':'move';
  if(bar.getAttribute('data-'+mode)!=='1')return;
  var gr=g.getBoundingClientRect(),hr=h.getBoundingClientRect();
  _pmGD={mode:mode,g:g,bar:bar,gk:bar.getAttribute('data-gk'),key:g.getAttribute('data-key'),ppd:Number(g.getAttribute('data-ppd'))||22,
    x0:e.clientX,y0:e.clientY,left:bar.offsetLeft,width:bar.offsetWidth,touch:e.pointerType==='touch'&&mode==='move',
    lx:hr.left+hr.width/2-gr.left,ly:hr.top+hr.height/2-gr.top,active:false,ready:!(e.pointerType==='touch'&&mode==='move')};
  var gc=pmCpm(_pmGD.key);_pmGD.ww=gc.ww;_pmGD.byKey={};gc.nodes.forEach(function(x){_pmGD.byKey[x.key]=x;});
  _pmGD.node=_pmGD.byKey[_pmGD.gk]||null;if(!_pmGD.node){_pmGD=null;return;}
  if(_pmGD.touch)_pmGD.hold=setTimeout(function(){if(_pmGD&&!_pmGD.active){_pmGD.ready=true;_pmGStart(_pmGD);try{navigator.vibrate&&navigator.vibrate(12);}catch(_){}}},350);
  if(mode!=='move'||e.pointerType!=='touch')e.preventDefault();
},true);
document.addEventListener('pointermove',function(e){
  var g=_pmGD;if(!g)return;
  var dx=e.clientX-g.x0,dy=e.clientY-g.y0;
  if(!g.active){
    if(!g.ready){if(Math.abs(dx)>8||Math.abs(dy)>8){_pmGEnd();}return;} // a swipe: let the chart scroll
    if(Math.abs(dx)<4&&Math.abs(dy)<4)return;_pmGStart(g);
  }
  e.preventDefault();
  var n=g.node,days=Math.round(dx/g.ppd),ww=g.ww;
  if(g.mode==='move'){g.bar.style.left=(g.left+dx)+'px';_pmGTip('Starts '+_pmDate(_pmNextWork(_pmAddDays(n.start,days),ww)),e.clientX,e.clientY);}
  else if(g.mode==='resize'){g.bar.style.width=Math.max(g.ppd,g.width+dx)+'px';var f=_pmPrevWork(_pmAddDays(n.finish,days),ww);if(f<n.start)f=n.start;
    _pmGTip('Finishes '+_pmDate(f)+' · '+(_pmWorkBetween(n.start,f,ww)+1)+' work days',e.clientX,e.clientY);}
  else{var gr=g.g.getBoundingClientRect();g.ln.setAttribute('x1',g.lx);g.ln.setAttribute('y1',g.ly);g.ln.setAttribute('x2',e.clientX-gr.left);g.ln.setAttribute('y2',e.clientY-gr.top);
    var el=document.elementFromPoint(e.clientX,e.clientY),row=el&&el.closest&&el.closest('.pm-gantt [data-grow]');
    if(row&&row.getAttribute('data-grow')===g.gk)row=null;
    if(row!==g.over){if(g.over)g.over.classList.remove('pm-gdrop');g.over=row;if(row)row.classList.add('pm-gdrop');}
    var tn=row&&g.byKey[row.getAttribute('data-grow')];_pmGTip(tn?'“'+tn.name+'” follows “'+n.name+'”':'Drop on the bar that should follow',e.clientX,e.clientY);}
  // keep the pointer in view near the chart's edges
  var sc=g.g.closest('.pm-scroll');if(sc){var r=sc.getBoundingClientRect();if(e.clientX>r.right-40)sc.scrollLeft+=14;else if(e.clientX<r.left+40+(g.mode==='link'?0:440))sc.scrollLeft-=14;
    if(e.clientY>r.bottom-30)sc.scrollTop+=10;else if(e.clientY<r.top+40)sc.scrollTop-=10;}
},{passive:false});
// Once a touch drag is on, the page must not scroll under it.
document.addEventListener('touchmove',function(e){if(_pmGD&&_pmGD.active)e.preventDefault();},{passive:false});
document.addEventListener('pointerup',function(e){
  var g=_pmGEnd();if(!g||!g.active)return;
  // swallow the click that ends a drag
  var sw=function(ev){ev.stopPropagation();ev.preventDefault();window.removeEventListener('click',sw,true);};
  window.addEventListener('click',sw,true);setTimeout(function(){window.removeEventListener('click',sw,true);},60);
  var days=Math.round((e.clientX-g.x0)/g.ppd),n=g.node;
  if(g.mode==='move'){if(!days)return _pmGRender(g.gk);pmGanttMove(g.key,g.gk,_pmAddDays(n.start,days));}
  else if(g.mode==='resize'){if(!days)return _pmGRender(g.gk);pmGanttResize(g.key,g.gk,_pmAddDays(n.finish,days));}
  else if(g.over)pmGanttLink(g.key,g.gk,g.over.getAttribute('data-grow'));
},true);
document.addEventListener('pointercancel',function(){var g=_pmGEnd();if(g&&g.active)_pmGRender();},true);
document.addEventListener('keydown',function(e){
  if(e.key==='Escape'&&_pmGD){var g=_pmGEnd();if(g.active){e.preventDefault();_pmGRender(g.gk);}return;}
  if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
  var bar=e.target&&e.target.closest&&e.target.closest('.pm-gantt .pm-gbar');if(!bar||e.altKey||e.ctrlKey||e.metaKey)return;
  var g=bar.closest('.pm-gantt'),key=g.getAttribute('data-key'),gk=bar.getAttribute('data-gk'),n=_pmGNode(key,gk);if(!n)return;
  var step=e.key==='ArrowRight'?1:-1,ww=pmCpm(key).ww;
  if(e.shiftKey){if(bar.getAttribute('data-resize')!=='1')return;e.preventDefault();pmGanttResize(key,gk,_pmAddWork(n.finish,step,ww),true);}
  else{if(bar.getAttribute('data-move')!=='1')return;e.preventDefault();pmGanttMove(key,gk,_pmAddWork(n.start,step,ww),true);}
});
document.addEventListener('click',function(e){
  var a=e.target&&e.target.closest&&e.target.closest('.pm-gantt .pm-garr');if(!a)return;
  var g=a.closest('.pm-gantt');pmGanttLinkDialog(g.getAttribute('data-key'),a.getAttribute('data-from'),a.getAttribute('data-to'));
});

// ═══ WBS / IMS (phase 3) ════════════════════════════════════════════════════
// Both styles the owner asked for, on the same rows:
//  'msp' — MS Project-style outline: summary tasks → tasks, codes 1, 1.1, 1.1.1
//  'dod' — DoD IMS: Event (A) → Significant Accomplishment (A01) →
//          Accomplishment Criteria (A01a) → tasks (A01a01)
var PM_IMS_TYPES={event:'Event',accomplishment:'Significant accomplishment',criteria:'Accomplishment criteria',task:'Task'};
function pmImsStyle(key){return pmSettings(key).imsStyle==='dod'?'dod':'msp';}
/** 1 → A … 26 → Z, 27 → AA, 28 → AB … (audit F221: the 27th event was "A" again). */
function _pmAlpha(n){n=Math.max(1,Math.floor(Number(n)||1));var s='';while(n>0){var r=(n-1)%26;s=String.fromCharCode(65+r)+s;n=Math.floor((n-1)/26);}return s;}
function pmWbsCodes(key){
  var ord=_pmWbsOrdered(key),style=pmImsStyle(key),codes={};
  if(style==='msp'){var stack=[];ord.forEach(function(w){stack.length=w.depth+1;stack[w.depth]=(stack[w.depth]||0)+1;for(var i=w.depth+1;i<stack.length;i++)stack[i]=0;codes[w.rec._lk]=stack.slice(0,w.depth+1).join('.');});}
  else{var c=[0,0,0,0];var path=[];ord.forEach(function(w){var d=Math.min(w.depth,3);c[d]++;for(var i=d+1;i<4;i++)c[i]=0;path[d]=c[d];
    var code=_pmAlpha(path[0]);if(d>=1)code+=String(path[1]).padStart(2,'0');if(d>=2)code+=_pmAlpha(path[2]).toLowerCase();if(d>=3)code+=String(path[3]).padStart(2,'0');codes[w.rec._lk]=code;});}
  return codes;
}
function _pmPredText(r,rowOf){return ((r.data||{}).preds||[]).map(function(p){var n=rowOf[String(p.id)];if(!n)return '';return n+(p.type&&p.type!=='FS'?p.type:'')+(p.lag?(p.lag>0?'+':'')+p.lag+'d':'');}).filter(Boolean).join(', ');}
function _pmParsePreds(text,recByRow){
  return String(text||'').split(/[,;]+/).map(function(s){var m=s.trim().toUpperCase().match(/^(\d+)\s*(FS|SS|FF|SF)?\s*([+-]\s*\d+)?\s*D?$/);if(!m)return null;var r=recByRow[Number(m[1])];if(!r||!r.id)return null;return {id:r.id,type:m[2]||'FS',lag:m[3]?Number(m[3].replace(/\s/g,'')):0};}).filter(Boolean);
}
// ═══ SCHEDULE HEALTH — DCMA 14-point check (build -249) ═════════════════════
// The checks the DCMA uses to judge a schedule, run on this project's WBS
// (or its dated tasks). Status date = pmSettings.statusDate, else today.
// Thresholds are the DCMA's: ≤5% unless noted. Each failing check lists the
// rows to fix and opens the WBS / IMS tab.
function pmStatusDate(key){var s=pmSettings(key).statusDate;return _pmIsYmd(s)?s:_pmToday();}
function pmDcma(key){
  var c=pmCpm(key),sd=pmStatusDate(key),ww=c.ww;
  var leaves=c.nodes.filter(function(n){return !n.summary;});
  var open=leaves.filter(function(n){return !n.done;});
  var succN={};c.nodes.forEach(function(n){(n.preds||[]).forEach(function(p){succN[p.key]=(succN[p.key]||0)+1;});});
  // a summary's predecessors/successors count for its children
  var hasPred=function(n){var p=n,g=0;while(p&&g++<9){if((p.preds||[]).length)return true;p=c.nodes.find(function(x){return x.key===p.parent;});}return false;};
  var hasSucc=function(n){var p=n,g=0;while(p&&g++<9){if(succN[p.key])return true;p=c.nodes.find(function(x){return x.key===p.parent;});}return false;};
  var links=[];c.nodes.forEach(function(n){(n.preds||[]).forEach(function(p){links.push({n:n,p:p});});});
  var pct=function(a,b){return b?Math.round(a/b*1000)/10:0;};
  var base=_pmActiveBaseline(key),bn=base&&base.data&&base.data.nodes||{};
  var names=function(arr){return arr.slice(0,12).map(function(n){return n.name;});};
  var out=[];
  var add=function(id,name,value,pass,detail,rows,unit){out.push({id:id,name:name,value:value,pass:pass,detail:detail,rows:rows||[],unit:unit||''});};
  // 1 Logic
  var noLogic=open.filter(function(n){return !hasPred(n)||!hasSucc(n);});
  add(1,'Logic',pct(noLogic.length,open.length),pct(noLogic.length,open.length)<=5,'Open tasks missing a predecessor or a successor (≤5%). The first and last task of a schedule usually count here; link the rest.',names(noLogic),'%');
  // 2 Leads
  var leads=links.filter(function(l){return (Number(l.p.lag)||0)<0;});
  add(2,'Leads',leads.length,leads.length===0,'Links with a negative lag (none allowed).',leads.slice(0,12).map(function(l){return l.n.name;}));
  // 3 Lags
  var lags=links.filter(function(l){return (Number(l.p.lag)||0)>0;});
  add(3,'Lags',pct(lags.length,links.length),pct(lags.length,links.length)<=5,'Links with a positive lag (≤5% of links). Model the wait as a task instead.',lags.slice(0,12).map(function(l){return l.n.name;}),'%');
  // 4 Relationship types
  var fs=links.filter(function(l){return (l.p.type||'FS')==='FS';});
  add(4,'Relationship types',links.length?pct(fs.length,links.length):100,!links.length||pct(fs.length,links.length)>=90,'Finish-to-start links (≥90%).',links.filter(function(l){return (l.p.type||'FS')!=='FS';}).slice(0,12).map(function(l){return l.n.name+' ('+l.p.type+')';}),'%');
  // 5 Hard constraints (only "start no earlier than" exists here — a soft one)
  var soft=open.filter(function(n){return n.sne;});
  add(5,'Hard constraints',0,true,'Must-start/finish-on dates (≤5%). This tool only uses “start no earlier than”, a soft constraint — '+soft.length+' open task'+(soft.length===1?' has':'s have')+' one.',names(soft),'%');
  // 6 High float
  var hiF=open.filter(function(n){return (n.float||0)>44;});
  add(6,'High float',pct(hiF.length,open.length),pct(hiF.length,open.length)<=5,'Open tasks with more than 44 work days of float (≤5%) — usually missing successors.',names(hiF),'%');
  // 7 Negative float
  var negF=open.filter(function(n){return (n.float||0)<0;});
  add(7,'Negative float',negF.length,negF.length===0,'Tasks finishing after their latest allowed date (none allowed).',names(negF));
  // 8 High duration
  var hiD=open.filter(function(n){return (n.dur||0)>44;});
  add(8,'High duration',pct(hiD.length,open.length),pct(hiD.length,open.length)<=5,'Open tasks longer than 44 work days (≤5%). Break them down.',names(hiD),'%');
  // 9 Invalid dates
  var bad=leaves.filter(function(n){
    if(n.actualStart&&n.actualStart>sd)return true;
    if(n.actualFinish&&n.actualFinish>sd)return true;
    if(!n.done&&n.finish&&n.finish<sd)return true;   // forecast finish already past
    if(!n.done&&!n.actualStart&&n.start&&n.start<sd)return true; // should have started
    return false;});
  add(9,'Invalid dates',bad.length,bad.length===0,'Forecast dates before the status date ('+_pmDate(sd)+') on unfinished work, or actual dates after it. Update % done / actual dates, or the status date.',names(bad));
  // 10 Resources
  var itemBy={};pmItems(key).forEach(function(i){itemBy[i.ref]=i;});
  var noRes=open.filter(function(n){if(n.milestone||!n.dur)return false;var refs=n.refs||[];return !refs.some(function(r){var it=itemBy[r];return it&&_pmItemOwnerKey(it);});});
  add(10,'Resources',pct(noRes.length,open.filter(function(n){return !n.milestone&&n.dur;}).length),true,'Open tasks with work but nobody on them (informational). Link a task that has an owner or a delegate.',names(noRes),'%');
  // 11 Missed tasks
  var due=leaves.filter(function(n){var b=bn[n.key];return b&&b.finish&&b.finish<=sd;});
  var missed=due.filter(function(n){var b=bn[n.key];return !n.done||(n.actualFinish&&n.actualFinish>b.finish)||(!n.actualFinish&&n.finish>b.finish);});
  add(11,'Missed tasks',base?pct(missed.length,due.length):null,!base||pct(missed.length,due.length)<=5,base?'Tasks due by the status date in the baseline that finished late or not at all (≤5%).':'Needs a baseline — save one on the Schedule tab.',names(missed),'%');
  // 12 Critical path test
  var crit=leaves.filter(function(n){return n.critical;});
  add(12,'Critical path',crit.length,crit.length>0&&!c.cycles,c.cycles?c.cycles+' task'+(c.cycles===1?' is':'s are')+' in a dependency loop, so no reliable critical path.':'A continuous critical path exists ('+crit.length+' critical task'+(crit.length===1?'':'s')+').',names(crit));
  // 13 CPLI = (critical path length + total float to the baseline finish) / critical path length
  var cpl=Math.max(1,_pmWorkBetween(sd,c.finish,ww)),tf=base&&base.data.finish?_pmWorkBetween(c.finish,base.data.finish,ww):null;
  var cpli=tf==null?null:Math.round((cpl+tf)/cpl*100)/100;
  add(13,'CPLI',cpli,cpli==null||cpli>=0.95,base?'Critical path length index (≥0.95): how realistic the remaining plan is against the baseline finish.':'Needs a baseline.',[]);
  // 14 BEI = tasks finished / tasks due by the status date in the baseline
  var doneN=leaves.filter(function(n){return n.done;}).length;
  var bei=base&&due.length?Math.round(doneN/due.length*100)/100:null;
  add(14,'BEI',bei,bei==null||bei>=0.95,base?'Baseline execution index (≥0.95): tasks finished ÷ tasks the baseline had due by the status date.':'Needs a baseline.',[]);
  return {checks:out,statusDate:sd,open:open.length,links:links.length,base:base,mode:c.mode};
}
// ═══ SCHEDULE RISK — Monte Carlo (build -251) ══════════════════════════════
// Every open task's duration is drawn from a triangular range around its plan
// (project setting: optimistic mcLow %, pessimistic mcHigh %; default −10% /
// +50%), the forward pass runs again, and the finish dates are counted.
// Done tasks, actual finishes and milestones keep their length. Seeded, so
// the same plan gives the same answer. Criticality = share of runs in which a
// task is on the chain that drives the finish (walked back through `drv`).
function _pmRng(seed){var a=seed>>>0;return function(){a=(a+0x6D2B79F5)>>>0;var t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}
function _pmTri(u,a,m,b){if(b<=a)return m;var c=(m-a)/(b-a);return u<c?a+Math.sqrt(u*(b-a)*(m-a)):b-Math.sqrt((1-u)*(b-a)*(b-m));}
function pmMonteCarlo(key,opts){
  opts=opts||{};var c=pmCpm(key),M=c.model,s=pmSettings(key);
  var lo=1+(opts.low!=null?opts.low:(s.mcLow!=null?s.mcLow:-10))/100,hi=1+(opts.high!=null?opts.high:(s.mcHigh!=null?s.mcHigh:50))/100,N=opts.runs||1000;
  if(lo>1)lo=1;if(hi<1)hi=1;
  var leaves=M.leaves,rnd=_pmRng(opts.seed||20261027),fin=[],hits={};
  var fixed=function(n){return n.done||n.milestone||n.actualFinish||!n.dur;};
  for(var it=0;it<N;it++){
    var draw={};leaves.forEach(function(n){draw[n.key]=fixed(n)?n.dur:_pmTri(rnd(),n.dur*lo,n.dur,n.dur*hi);});
    var R=_pmForward(M,function(n){return draw[n.key];});
    // the last work day anything happens (a zero-length milestone happens ON its day), as in pmCpm
    var last=-1,lastK=null;leaves.forEach(function(n){var r=R[n.key];if(!r)return;var e=Math.ceil((draw[n.key]===0?r.es:r.ef-1)-1e-9);if(e>last){last=e;lastK=n.key;}});
    fin.push(Math.max(0,last));
    var k=lastK,g=0;while(k&&g++<5000){hits[k]=(hits[k]||0)+1;k=R[k]&&R[k].drv;}
  }
  fin.sort(function(a,b){return a-b;});
  var date=function(i){return _pmAddWork(M.p0,i,M.ww);};
  var pct=function(p){return date(fin[Math.min(fin.length-1,Math.max(0,Math.ceil(p/100*fin.length)-1))]);};
  var probBy=function(ymd){if(!_pmIsYmd(ymd))return null;var lim=_pmWorkBetween(M.p0,_pmPrevWork(ymd,M.ww),M.ww);return Math.round(fin.filter(function(f){return f<=lim;}).length/fin.length*100);};
  var hist={};fin.forEach(function(f){hist[f]=(hist[f]||0)+1;});
  var base=_pmActiveBaseline(key);
  var crit=Object.keys(hits).map(function(k){return {key:k,name:(M.by[k]||{}).name,pct:Math.round(hits[k]/N*100)};}).filter(function(x){var n=M.by[x.key];return n&&!n.done;}).sort(function(a,b){return b.pct-a.pct;});
  return {runs:N,low:Math.round((lo-1)*100),high:Math.round((hi-1)*100),plan:c.finish,p10:pct(10),p50:pct(50),p80:pct(80),p90:pct(90),
    pPlan:probBy(c.finish),pBase:base?probBy(base.data.finish):null,baseFinish:base?base.data.finish:null,target:_pmIsYmd(s.mcTarget)?s.mcTarget:null,pTarget:probBy(s.mcTarget),
    hist:Object.keys(hist).map(function(k){return {i:Number(k),date:date(Number(k)),n:hist[k]};}).sort(function(a,b){return a.i-b.i;}),crit:crit.slice(0,10),open:leaves.filter(function(n){return !fixed(n);}).length};
}
var _pmMC={};
function _pmMCSig(key){var c=pmCpm(key),s=pmSettings(key);return JSON.stringify([c.nodes.map(function(n){return [n.key,n.dur,n.sne,n.done,n.actualStart,n.actualFinish,(n.preds||[]).map(function(p){return p.key+p.type+p.lag;})];}),s.mcLow,s.mcHigh,s.mcTarget,s.startDate,(_pmActiveBaseline(key)||{})._lk]);}
function pmRunMC(key){var t=Date.now();_pmMC[key]={sig:_pmMCSig(key),res:pmMonteCarlo(key),ms:Date.now()-t};pmRender();}
function _pmMCCard(key){
  var s=pmSettings(key),m=_pmMC[key],stale=m&&m.sig!==_pmMCSig(key),K=_pmJ(key);
  var html='<div class="pm-card" style="margin-top:14px"><div class="pm-bar" style="margin-bottom:6px"><b style="font-size:14px">Schedule risk — how likely is the finish date?</b><span class="sp"></span>'+
    '<label class="pm-muted" for="pm-mc-lo">Optimistic</label><input class="inp" id="pm-mc-lo" type="number" max="0" min="-90" style="width:70px" value="'+_pmE(String(s.mcLow!=null?s.mcLow:-10))+'" onchange="pmSetSettings(\''+K+'\',{mcLow:Math.min(0,Number(this.value)||0)});pmRender()"><span class="pm-muted">%</span>'+
    '<label class="pm-muted" for="pm-mc-hi">Pessimistic</label><input class="inp" id="pm-mc-hi" type="number" min="0" max="500" style="width:70px" value="'+_pmE(String(s.mcHigh!=null?s.mcHigh:50))+'" onchange="pmSetSettings(\''+K+'\',{mcHigh:Math.max(0,Number(this.value)||0)});pmRender()"><span class="pm-muted">%</span>'+
    '<label class="pm-muted" for="pm-mc-t">Target</label><input class="inp" id="pm-mc-t" type="date" style="width:150px" value="'+_pmE(s.mcTarget||'')+'" onchange="pmSetSettings(\''+K+'\',{mcTarget:this.value||null});pmRender()">'+
    '<button class="btn btn-p" onclick="pmRunMC(\''+K+'\')">'+(m?'↻ Run again':'Run 1,000 simulations')+'</button></div>'+
    '<div class="pm-muted" style="font-size:12px">Each open task’s length is drawn between its optimistic and pessimistic share of the plan (most likely = the plan), 1,000 times, and the finish dates are counted. Done tasks and milestones keep their dates.</div>';
  if(!m)return html+'</div>';
  var r=m.res,maxN=Math.max.apply(null,r.hist.map(function(h){return h.n;}).concat([1]));
  var pc=function(p){return p==null?'—':p+'%';};
  var tile=function(label,val,sub,col){return '<div style="flex:1;min-width:120px;padding:8px 10px;border:1px solid var(--bd1);border-radius:8px"><div class="pm-muted" style="font-size:11px;text-transform:uppercase;font-weight:700">'+label+'</div><div style="font-size:17px;font-weight:700;'+(col?'color:'+col:'')+'">'+val+'</div><div class="pm-muted" style="font-size:11.5px">'+sub+'</div></div>';};
  html+=(stale?'<div style="color:var(--warn);font-size:12px;margin-top:6px">The plan or settings changed since this run — run it again.</div>':'')+
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">'+
      tile('Planned finish',_pmDate(r.plan),'Chance of making it: <b>'+pc(r.pPlan)+'</b>',r.pPlan!=null&&r.pPlan<50?'#dc2626':null)+
      tile('P50',_pmDate(r.p50),'Half the runs finish by this date')+
      tile('P80',_pmDate(r.p80),'Commit to this date for 80% confidence','var(--page-accent,#0891b2)')+
      tile('P90',_pmDate(r.p90),'P10 '+_pmDate(r.p10))+
      (r.baseFinish?tile('Baseline finish',_pmDate(r.baseFinish),'Chance: <b>'+pc(r.pBase)+'</b>',r.pBase!=null&&r.pBase<50?'#dc2626':null):'')+
      (r.target?tile('Target',_pmDate(r.target),'Chance: <b>'+pc(r.pTarget)+'</b>',r.pTarget!=null&&r.pTarget<50?'#dc2626':null):'')+
    '</div>';
  // finish-date histogram with the P50 / P80 marks
  var W=Math.max(r.hist.length*14,280),bw=Math.max(4,Math.floor(W/Math.max(1,r.hist.length))-2);
  html+='<div class="pm-scroll" style="margin-top:12px"><svg width="'+W+'" height="120" role="img" aria-label="Finish dates across 1,000 runs">'+r.hist.map(function(h,i){var hh=Math.round(h.n/maxN*90),xx=i*(bw+2);var col=h.date<=r.p50?'#16a34a':h.date<=r.p80?'var(--page-accent,#0891b2)':'#dc2626';
      return '<rect x="'+xx+'" y="'+(96-hh)+'" width="'+bw+'" height="'+hh+'" rx="2" fill="'+col+'" opacity=".85"><title>'+_pmDate(h.date)+': '+h.n+' runs</title></rect>'+(i===0||i===r.hist.length-1||h.date===r.p50||h.date===r.p80?'<text x="'+(xx+bw/2)+'" y="112" font-size="10" text-anchor="middle" fill="var(--t3)">'+_pmDate(h.date)+'</text>':'');}).join('')+'</svg></div>'+
    '<div class="pm-muted" style="font-size:11.5px">Green: by P50 · blue: by P80 · red: later. '+r.open+' open task'+(r.open===1?'':'s')+' varied, '+r.low+'% / +'+r.high+'%'+(m.ms!=null?' · '+m.ms+' ms':'')+'.</div>';
  if(r.crit.length)html+='<div style="margin-top:12px;font-weight:650;font-size:13px">Tasks that most often drive the finish</div><table class="pm-table" style="margin-top:4px"><thead><tr><th>Task</th><th style="width:220px">Criticality</th></tr></thead><tbody>'+
    r.crit.map(function(x){return '<tr><td>'+_pmE(x.name||'')+'</td><td><div style="display:flex;align-items:center;gap:6px"><div style="flex:1;height:7px;background:var(--s2);border-radius:4px"><div style="height:100%;width:'+x.pct+'%;background:'+(x.pct>=80?'#dc2626':x.pct>=40?'#d97706':'#94a3b8')+';border-radius:4px"></div></div><span style="font-size:12px;width:36px;text-align:right">'+x.pct+'%</span></div></td></tr>';}).join('')+'</tbody></table>';
  return html+'</div>';
}
function pmTab_health(key){
  var R=pmDcma(key);
  var passN=R.checks.filter(function(x){return x.pass;}).length;
  var fmtV=function(x){return x.value==null?'—':x.value+(x.unit||'');};
  var html='<div class="pm-bar"><span class="pm-muted">Status date</span><input class="inp" type="date" style="width:160px" value="'+_pmE(R.statusDate)+'" onchange="pmSetSettings(\''+_pmJ(key)+'\',{statusDate:this.value||null});pmRender()">'+
    '<span class="pm-muted">'+R.open+' open task'+(R.open===1?'':'s')+' · '+R.links+' link'+(R.links===1?'':'s')+(R.base?' · baseline “'+_pmE(R.base.title)+'”':' · no baseline')+'</span><span class="sp"></span>'+
    '<b style="font-size:13px;color:'+(passN===14?'#16a34a':passN>=11?'#d97706':'#dc2626')+'">'+passN+' / 14 pass</b></div>';
  if(R.mode!=='wbs')html+='<div class="pm-muted" style="margin-bottom:8px">Checking this project’s dated tasks. A WBS (WBS / IMS tab) gives durations and dependencies — most checks are about those.</div>';
  if(!R.open&&!R.links)return html+'<div class="pm-card pm-empty"><b>Nothing to check yet</b>Build a WBS with durations and dependencies first.</div>';
  html+='<div class="pm-card" style="padding:0"><table class="pm-table"><thead><tr><th>#</th><th>Check</th><th>Result</th><th></th><th>What it means</th></tr></thead><tbody>'+
    R.checks.map(function(x){return '<tr><td class="pm-muted">'+x.id+'</td><td style="font-weight:600;white-space:nowrap">'+_pmE(x.name)+'</td><td style="white-space:nowrap">'+fmtV(x)+'</td>'+
      '<td>'+(x.value==null?'<span class="pm-muted">n/a</span>':x.pass?'<span style="color:var(--ok);font-weight:700">✓ pass</span>':'<span style="color:var(--red);font-weight:700">✗ fix</span>')+'</td>'+
      '<td style="font-size:12px">'+_pmE(x.detail)+(x.rows.length&&(!x.pass||x.id===5||x.id===10)?'<div class="pm-muted" style="margin-top:3px">'+x.rows.map(_pmE).join(' · ')+'</div>':'')+'</td></tr>';}).join('')+
    '</tbody></table></div><div class="pm-muted" style="margin-top:6px">The DCMA 14-point assessment. Set % done and actual dates on the <a href="javascript:void(0)" onclick="pmGo(null,\'ims\')">WBS / IMS</a> tab; save a baseline on the Schedule tab for checks 11, 13 and 14.</div>';
  return html+_pmMCCard(key);
}
function pmTab_ims(key){
  var style=pmImsStyle(key),ord=_pmWbsOrdered(key),codes=pmWbsCodes(key),c=pmCpm(key);
  var byKey={};c.nodes.forEach(function(n){byKey[n.key]=n;});
  var rowOf={};ord.forEach(function(w,i){rowOf[String(w.rec.id)]=i+1;rowOf[w.rec._lk]=i+1;});
  var items=pmItems(key);
  var html='<div class="pm-bar"><span class="pm-muted">Style</span><button class="pm-chip'+(style==='msp'?' on':'')+'" onclick="pmSetSettings(\''+_pmJ(key)+'\',{imsStyle:\'msp\'});pmRender()">MS Project-style WBS</button><button class="pm-chip'+(style==='dod'?' on':'')+'" onclick="pmSetSettings(\''+_pmJ(key)+'\',{imsStyle:\'dod\'});pmRender()">DoD IMS (event → accomplishment → criteria)</button>'+
    '<span class="sp"></span><button class="btn btn-s" onclick="pmImsGenerate(\''+_pmJ(key)+'\',\'tasks\')">Build from tasks</button><button class="btn btn-s" onclick="pmImsGenerate(\''+_pmJ(key)+'\',\'dod\')">Build DoD IMS</button><button class="btn btn-s" onclick="pmImsAI(\''+_pmJ(key)+'\')">'+_pmIcon('sparkles',14)+' Draft with AI</button></div>'+
    '<div class="pm-bar"><button class="btn btn-p" onclick="pmWbsAdd(\''+_pmJ(key)+'\',null)">＋ Row</button><span class="pm-muted">Durations are in work days. Predecessors use row numbers: “3”, “3SS”, “3FS+2”, “4FF-1”.</span><span class="sp"></span>'+
    '<button class="btn btn-s" onclick="pmImsExport(\''+_pmJ(key)+'\',\'xlsx\')">Excel</button><button class="btn btn-s" onclick="pmImsExport(\''+_pmJ(key)+'\',\'msp\')">MS Project XML</button><button class="btn btn-s" onclick="pmImsImport(\''+_pmJ(key)+'\')" title="Import a schedule saved from Microsoft Project as XML">Import XML</button><button class="btn btn-s" onclick="pmImsExport(\''+_pmJ(key)+'\',\'csv\')">CSV</button><button class="btn btn-s" onclick="pmImsPrint(\''+_pmJ(key)+'\')">Print</button>'+(ord.length?'<button class="btn btn-s" style="color:var(--red)" onclick="pmWbsClear(\''+_pmJ(key)+'\')">Clear</button>':'')+'</div>';
  if(!ord.length)return html+'<div class="pm-card pm-empty"><b>No WBS / IMS yet</b>“Build from tasks” turns this project’s tasks into an outline you can give durations and dependencies. “Build DoD IMS” groups the work under events (your milestones), significant accomplishments and accomplishment criteria. Or add rows yourself.</div>';
  var typeSel=function(r){var d=r.data||{};return '<select class="inp" style="width:240px" title="'+_pmE(PM_IMS_TYPES[d.imsType||'task'])+'" onchange="pmWbsSet(\''+_pmJ(r._lk)+'\',\'imsType\',this.value)">'+Object.keys(PM_IMS_TYPES).map(function(k){return '<option value="'+k+'"'+((d.imsType||'task')===k?' selected':'')+'>'+PM_IMS_TYPES[k]+'</option>';}).join('')+'</select>';};
  var itemSel=function(r){var d=r.data||{};var cur=(d.refs||[])[0]||'';var curIt=cur?items.find(function(i){return i.ref===cur;}):null;return '<select class="inp" style="width:220px" title="'+_pmE(curIt?curIt.title:'Link a task')+'" onchange="pmWbsSet(\''+_pmJ(r._lk)+'\',\'refs\',this.value?[this.value]:[])"><option value="">—</option>'+items.map(function(i){return '<option value="'+_pmE(i.ref)+'"'+(i.ref===cur?' selected':'')+'>'+_pmE(String(i.title).slice(0,50))+'</option>';}).join('')+'</select>';};
  html+='<div class="pm-card pm-scroll" style="padding:0;max-height:70vh"><table class="pm-table pm-ims"><thead><tr><th>#</th><th>'+(style==='dod'?'IMS #':'WBS')+'</th><th style="min-width:240px">Name</th>'+(style==='dod'?'<th>Type</th>':'')+'<th>Days</th><th>Start no earlier</th><th>Predecessors</th><th>Start</th><th>Finish</th><th>Float</th><th title="Percent complete">% done</th><th>Actual start</th><th>Actual finish</th><th>Linked task</th><th>Done</th><th></th></tr></thead><tbody>'+
    ord.map(function(w,i){var r=w.rec,d=r.data||{},n=byKey['wbs:'+(r.id||r._lk)]||{};var lk=_pmJ(r._lk);var sum=n.summary;
      return '<tr'+(n.critical&&!n.done?' style="background:color-mix(in srgb,#dc2626 6%,transparent)"':'')+'><td class="pm-muted">'+(i+1)+'</td><td class="n pm-muted">'+_pmE(codes[r._lk]||'')+'</td>'+
        '<td class="nm" style="padding-left:'+(8+w.depth*16)+'px"><input class="inp" value="'+_pmE(r.title||'')+'" title="'+_pmE(r.title||'')+'" style="'+(sum?'font-weight:650':'')+'" onchange="pmWbsSet(\''+lk+'\',\'title\',this.value)"></td>'+
        (style==='dod'?'<td>'+typeSel(r)+'</td>':'')+
        '<td>'+(sum?'<span class="pm-muted">'+(n.ef-n.es||0)+'</span>':'<input class="inp" type="number" min="0" style="width:64px" value="'+_pmE(d.milestone?0:(d.duration!=null?d.duration:1))+'" onchange="pmWbsSet(\''+lk+'\',\'duration\',this.value)">')+'</td>'+
        '<td>'+(sum?'':'<input class="inp" type="date" style="width:150px" value="'+_pmE(d.sne||'')+'" onchange="pmWbsSet(\''+lk+'\',\'sne\',this.value)">')+'</td>'+
        '<td><input class="inp" style="width:100px" title="Row numbers, e.g. 3, 3SS, 3FS+2" value="'+_pmE(_pmPredText(r,rowOf))+'" onchange="pmWbsSetPreds(\''+_pmJ(key)+'\',\''+lk+'\',this.value)"></td>'+
        '<td class="pm-muted">'+_pmDate(n.start)+'</td><td class="pm-muted">'+_pmDate(n.finish)+'</td><td>'+(sum||n.done?'':n.critical?'<b style="color:var(--red)">0</b>':(n.float!=null?n.float:''))+'</td>'+
        // Progress (-249): % done, actual start and finish (an actual finish marks the row done).
        '<td>'+(sum?'<span class="pm-muted">'+(n.pct!=null?Math.round(n.pct):'')+'</span>':'<input class="inp" type="number" min="0" max="100" style="width:60px" aria-label="Percent complete" value="'+_pmE(d.pct!=null?d.pct:(r.status==='done'?100:''))+'" onchange="pmWbsSet(\''+lk+'\',\'pct\',this.value)">')+'</td>'+
        '<td>'+(sum?'':'<input class="inp" type="date" style="width:140px" aria-label="Actual start" value="'+_pmE(d.actualStart||'')+'" onchange="pmWbsSet(\''+lk+'\',\'actualStart\',this.value)">')+'</td>'+
        '<td>'+(sum?'':'<input class="inp" type="date" style="width:140px" aria-label="Actual finish" value="'+_pmE(d.actualFinish||'')+'" onchange="pmWbsSet(\''+lk+'\',\'actualFinish\',this.value)">')+'</td>'+
        '<td>'+(sum?'':itemSel(r))+'</td><td><input type="checkbox" '+(r.status==='done'?'checked':'')+' onchange="pmWbsSet(\''+lk+'\',\'done\',this.checked)"></td>'+
        '<td style="white-space:nowrap"><button class="btn btn-s" style="height:24px;padding:0 6px" title="Outdent" onclick="pmWbsMove(\''+_pmJ(key)+'\',\''+lk+'\',\'out\')">←</button><button class="btn btn-s" style="height:24px;padding:0 6px" title="Indent" onclick="pmWbsMove(\''+_pmJ(key)+'\',\''+lk+'\',\'in\')">→</button><button class="btn btn-s" style="height:24px;padding:0 6px" title="Move up" onclick="pmWbsMove(\''+_pmJ(key)+'\',\''+lk+'\',\'up\')">↑</button><button class="btn btn-s" style="height:24px;padding:0 6px" title="Move down" onclick="pmWbsMove(\''+_pmJ(key)+'\',\''+lk+'\',\'down\')">↓</button><button class="btn btn-s" style="height:24px;padding:0 6px" title="Add a row below" onclick="pmWbsAdd(\''+_pmJ(key)+'\',\''+lk+'\')">＋</button><button class="btn btn-s" style="height:24px;padding:0 6px" title="Milestone" onclick="pmWbsSet(\''+lk+'\',\'milestone\','+(!d.milestone)+')">'+(d.milestone?'◆':'◇')+'</button><button class="btn btn-s" style="height:24px;padding:0 6px;color:var(--red)" title="Delete row" onclick="pmWbsDelete(\''+_pmJ(key)+'\',\''+lk+'\')">×</button></td></tr>';
    }).join('')+'</tbody></table></div><div class="pm-muted" style="margin-top:6px">Finish '+_pmDate(c.finish)+' · '+c.nodes.filter(function(n){return n.critical&&!n.summary;}).length+' item'+(c.nodes.filter(function(n){return n.critical&&!n.summary;}).length===1?'':'s')+' on the critical path (highlighted). The Schedule tab draws this as a Gantt.</div>';
  return html;
}
function pmWbsSet(lk,field,val){
  var r=pmRec(lk);if(!r)return;var d=Object.assign({},r.data||{});
  if(field==='title')r.title=String(val).trim();
  else if(field==='done')r.status=val?'done':null;
  else if(field==='duration')d.duration=Math.max(0,Number(val)||0);
  else if(field==='milestone'){d.milestone=!!val;if(d.milestone)d.duration=0;else if(!d.duration)d.duration=1;}
  else if(field==='pct'){if(val===''||val==null)delete d.pct;else{d.pct=Math.max(0,Math.min(100,Number(val)||0));if(d.pct===100&&!r.status)r.status='done';}}
  else if(field==='actualStart'||field==='actualFinish'){
    if(_pmIsYmd(val))d[field]=val;else delete d[field];
    if(field==='actualFinish'&&d.actualFinish){
      r.status='done';d.pct=100;
      // No actual start given: it started when the schedule says (not on the finish day).
      if(!d.actualStart){var nd=pmCpm(r.projectKey).nodes.find(function(x){return x.rec===r;});d.actualStart=nd&&nd.start&&nd.start<=d.actualFinish?nd.start:d.actualFinish;}
    }
  }
  else d[field]=val;
  r.data=d;pmPut(r);pmRender();
}
function pmWbsSetPreds(key,lk,text){
  var r=pmRec(lk);if(!r)return;var ord=_pmWbsOrdered(key);var byRow={};ord.forEach(function(w,i){byRow[i+1]=w.rec;});
  var p=_pmParsePreds(text,byRow).filter(function(x){return x.id!==r.id;});
  if(String(text).trim()&&!p.length)_pmToast('Could not read that — use row numbers like 3, 3SS or 3FS+2','warn');
  r.data=Object.assign({},r.data,{preds:p});pmPut(r);pmRender();
}
function pmWbsAdd(key,afterLk){
  var ord=_pmWbsOrdered(key);var after=afterLk?pmRec(afterLk):null;
  var parentId=after?(after.data||{}).parentId||null:null;
  var so=after?(after.sortOrder||0)+1:(ord.length?Math.max.apply(null,ord.map(function(w){return w.rec.sortOrder||0;}))+10:10);
  _pmWbsRecs(key).forEach(function(r){if(after&&r!==after&&(r.sortOrder||0)>=so){r.sortOrder=(r.sortOrder||0)+2;pmPut(r);}});
  var style=pmImsStyle(key);
  var rec=pmNew('wbs',key,{title:'New row',sortOrder:so,data:{parentId:parentId,duration:1,preds:[],imsType:style==='dod'?'task':''}});
  pmPut(rec);pmRender();
}
function pmWbsDelete(key,lk){
  var r=pmRec(lk);if(!r)return;
  var ord=_pmWbsOrdered(key);var i=ord.findIndex(function(w){return w.rec===r;});var dep=ord[i].depth;var kill=[r];
  for(var j=i+1;j<ord.length&&ord[j].depth>dep;j++)kill.push(ord[j].rec);
  if(kill.length>1&&!confirm('Delete this row and the '+(kill.length-1)+' row'+(kill.length===2?'':'s')+' under it?'))return;
  pmDel(kill,kill.length+' WBS row'+(kill.length===1?'':'s')+' deleted');
}
function pmWbsMove(key,lk,dir){
  var ord=_pmWbsOrdered(key);var i=ord.findIndex(function(w){return w.rec._lk===lk;});if(i<0)return;var w=ord[i],r=w.rec,d=r.data||{};
  var pid=function(x){return x.id?String(x.id):x._lk;};
  if(dir==='in'){var prev=null;for(var j=i-1;j>=0;j--){if(ord[j].depth===w.depth){prev=ord[j].rec;break;}if(ord[j].depth<w.depth)break;}if(!prev)return;r.data=Object.assign({},d,{parentId:pid(prev)});pmPut(r);}
  else if(dir==='out'){if(!d.parentId)return;var par=pmRecs('wbs',key).find(function(x){return pid(x)===String(d.parentId)||x._lk===d.parentId;});r.data=Object.assign({},d,{parentId:par?(par.data||{}).parentId||null:null});r.sortOrder=(par?par.sortOrder||0:r.sortOrder)+1;pmPut(r);}
  else{var sib=ord.filter(function(x){return x.depth===w.depth&&String((x.rec.data||{}).parentId||'')===String(d.parentId||'');});var k=sib.findIndex(function(x){return x.rec===r;});var o=sib[dir==='up'?k-1:k+1];if(!o)return;var a=r.sortOrder||0,b=o.rec.sortOrder||0;if(a===b)b=a+(dir==='up'?-1:1);r.sortOrder=b;o.rec.sortOrder=a;pmPut(r);pmPut(o.rec);}
  pmRender();
}
async function pmWbsClear(key){if(!confirm('Delete the whole WBS / IMS for this project? (You can undo right after.)'))return;pmDel(_pmWbsRecs(key),'WBS cleared');}
/** Create many WBS rows in two passes: rows first (to learn their ids), then
 *  parents + predecessors that point at those ids. rows[i] = {title, parent
 *  (index), duration, sne, preds:[{i,type,lag}], milestone, imsType, refs}. */
async function _pmWbsCreate(key,rows){
  var existing=_pmWbsRecs(key);
  if(existing.length&&!confirm('Replace the current WBS / IMS ('+existing.length+' rows)?'))return false;
  // Audit F219: the old rows go without their own Undo; ONE 'Undo build' below
  // removes the new rows and brings the old ones back (two Undos left both).
  var oldIds=null;if(existing.length){oldIds=await pmDel(existing,'Old WBS replaced',{quiet:true});if(oldIds===false)return false;}
  var base=Date.now()%1e6;
  var payload=rows.map(function(r,i){var d={duration:r.milestone?0:(r.duration!=null?r.duration:1),sne:r.sne||null,milestone:!!r.milestone,imsType:r.imsType||'',refs:r.refs||[],preds:[],parentId:null};
    // progress (MS Project import, -251)
    if(r.pct!=null)d.pct=r.pct;if(_pmIsYmd(r.actualStart))d.actualStart=r.actualStart;if(_pmIsYmd(r.actualFinish))d.actualFinish=r.actualFinish;
    return {projectKey:key,kind:'wbs',title:String(r.title||'Row').slice(0,500),status:r.done?'done':null,sortOrder:(i+1)*10,data:d};});
  _pmToast('Building '+rows.length+' rows…');
  var saved=[];for(var s=0;s<payload.length;s+=200){var part=await _trpc('pm.recordUpsertMany',{records:payload.slice(s,s+200)},'mutation');saved=saved.concat(part);}
  saved.forEach(_pmTagRec);
  var upd=[];
  rows.forEach(function(r,i){var rec=saved[i];var d=Object.assign({},rec.data||{});var ch=false;
    if(r.parent!=null&&saved[r.parent]){d.parentId=String(saved[r.parent].id);ch=true;}
    if(r.preds&&r.preds.length){d.preds=r.preds.filter(function(p){return saved[p.i];}).map(function(p){return {id:saved[p.i].id,type:p.type||'FS',lag:p.lag||0};});ch=true;}
    rec.data=d;if(ch)upd.push({id:rec.id,projectKey:key,kind:'wbs',title:rec.title,status:rec.status,sortOrder:rec.sortOrder,data:d});});
  for(var u=0;u<upd.length;u+=200){var back=await _trpc('pm.recordUpsertMany',{records:upd.slice(u,u+200)},'mutation');
    (back||[]).forEach(function(b){var rec=saved.find(function(x){return x.id===b.id;});if(rec)_pmAdoptSaved(rec,b);});} // keep data._rev current (F63)
  saved.forEach(function(r){PM.records.push(r);});_pmMemoClear();
  if(existing.length)_pmWbsUndoToast(key,existing,oldIds||[],saved);
  void base;return saved;
}
function _pmWbsUndoToast(key,oldRecs,oldIds,saved){
  try{toast({type:'info',title:'WBS rebuilt',msg:'The old WBS ('+oldRecs.length+' rows) was replaced',duration:10000,actions:[{label:'Undo build',primary:true,onClick:async function(){
    var newIds=saved.map(function(r){return r.id;}).filter(Boolean),newLk=saved.map(function(r){return r._lk;});
    try{
      if(newIds.length)await _trpc('pm.recordDelete',{ids:newIds},'mutation');
      PM.records=PM.records.filter(function(r){return newLk.indexOf(r._lk)<0;});
      if(oldIds.length)await _trpc('pm.recordRestore',{ids:oldIds},'mutation');
      oldRecs.forEach(function(r){if(!PM.records.some(function(x){return x._lk===r._lk;}))PM.records.push(r);});
      _pmMemoClear();pmRender();_pmToast('Previous WBS restored');
    }catch(e){_pmToast('Could not undo: '+(e&&e.message||e),'error');}
  }}]});}catch(_){}
}
async function pmImsGenerate(key,mode){
  var items=pmItems(key),ww=_pmWorkWeekends(key);
  if(!items.length){_pmToast('This project has no tasks to build from','warn');return;}
  var idxOf={};items.forEach(function(it,i){idxOf[it.ref]=i;});
  var durOf=function(it){return it.milestone?0:(it.start&&it.due?Math.max(1,_pmWorkBetween(it.start,it.due,ww)+1):Math.max(1,Math.round((it.est||0)/480)||1));};
  var sneOf=function(it){return it.start||(it.due?_pmAddWork(it.due,-(durOf(it)-1),ww):null);};
  var rows=[];
  if(mode==='tasks'){
    var pr=pmProject(key);rows.push({title:pr?pr.name:'Project',duration:1});
    // clusters (native) or phases (Atlas) become summary rows
    var grpName=function(it){if(it.kind==='task'&&it.src&&it.src.clusterId!=null){var cl=(D.clusters||[]).find(function(c){return String(c.id)===String(it.src.clusterId);});return cl?cl.name:null;}if(it.kind==='atlas'&&it.phase)return it.phase;return null;};
    var groups={},order=[];items.forEach(function(it){if(it.parent&&idxOf[it.parent]!=null)return;var g=grpName(it)||'';if(!groups[g]){groups[g]=[];order.push(g);}groups[g].push(it);});
    var rowOfItem={};
    var addItem=function(it,parentRow){var ri=rows.length;rowOfItem[it.ref]=ri;rows.push({title:it.title,parent:parentRow,duration:durOf(it),sne:sneOf(it),milestone:!!it.milestone,done:it.done,refs:[it.ref],_preds:it.preds});
      items.filter(function(c){return c.parent===it.ref;}).forEach(function(c){addItem(c,ri);});};
    order.forEach(function(g){var parentRow=0;if(g&&order.length>1||g){parentRow=rows.length;rows.push({title:g||'Other',parent:0,duration:1});}groups[g].forEach(function(it){addItem(it,parentRow);});});
    rows.forEach(function(r){if(r._preds)r.preds=r._preds.filter(function(p){return rowOfItem[p]!=null;}).map(function(p){return {i:rowOfItem[p]};});delete r._preds;});
    pmSetSettings(key,{imsStyle:'msp'});
  } else {
    // DoD: events = milestones (by date); work due on/before an event and after
    // the previous one becomes that event's accomplishments
    var ms=pmMilestones(key).filter(function(m){return m.date;}).sort(function(a,b){return a.date.localeCompare(b.date);});
    if(!ms.length){var last=items.map(function(i){return i.due;}).filter(Boolean).sort().pop()||_pmAddDays(_pmToday(),30);ms=[{name:'Project complete',date:last}];}
    var prevDate='0000-00-00',prevEventRow=null;
    ms.forEach(function(m,mi){
      var evRow=rows.length;rows.push({title:m.name,imsType:'event',duration:1});
      var work=items.filter(function(it){var d=it.due||it.start||'9999';return !it.milestone&&!(it.parent&&idxOf[it.parent]!=null)&&(d>prevDate&&(d<=m.date||(mi===ms.length-1)));});
      var grp={},gord=[];work.forEach(function(it){var g=(it.kind==='task'&&it.src&&it.src.clusterId!=null&&((D.clusters||[]).find(function(c){return String(c.id)===String(it.src.clusterId);})||{}).name)||(it.phase)||'Work toward '+m.name;if(!grp[g]){grp[g]=[];gord.push(g);}grp[g].push(it);});
      var accRows=[];
      gord.forEach(function(g){var saRow=rows.length;rows.push({title:g,parent:evRow,imsType:'accomplishment',duration:1});
        var acRow=rows.length;rows.push({title:g+' — complete and accepted',parent:saRow,imsType:'criteria',duration:1});
        grp[g].forEach(function(it){rows.push({title:it.title,parent:acRow,imsType:'task',duration:durOf(it),sne:sneOf(it),done:it.done,refs:[it.ref]});});
        accRows.push(acRow);});
      var mRow=rows.length;rows.push({title:m.name+' (event)',parent:evRow,imsType:'task',milestone:true,sne:m.date,preds:accRows.map(function(r){return {i:r};})});
      if(prevEventRow!=null)rows[evRow].preds=[{i:prevEventRow}];
      prevEventRow=mRow;prevDate=m.date;
    });
    pmSetSettings(key,{imsStyle:'dod'});
  }
  if(await _pmWbsCreate(key,rows)){_pmToast('Built '+rows.length+' rows — adjust durations and dependencies, then see the Schedule tab');pmRender();}
}
async function pmImsAI(key){
  var items=pmItems(key);var ms=pmMilestones(key);
  if(!items.length&&!ms.length){_pmToast('Add some tasks or milestones first','warn');return;}
  var style=pmImsStyle(key);
  _pmToast('✨ Drafting the '+(style==='dod'?'IMS':'WBS')+'…');
  var list=items.slice(0,120).map(function(i,ix){return ix+': '+i.title+(i.due?' (due '+i.due+')':'')+(i.done?' [done]':'');}).join('\n');
  var sys=style==='dod'
    ?'You are a DoD program scheduler. Organise the TASKS into an Integrated Master Schedule: Events (major reviews/milestones) → Significant Accomplishments → Accomplishment Criteria (measurable, "X complete and approved") → tasks. Use the MILESTONES as events where sensible. Every task index must appear exactly once. Return ONLY JSON {"events":[{"name":"","date":"YYYY-MM-DD or null","accomplishments":[{"name":"","criteria":[{"name":"","tasks":[task indexes],"days":[work-day duration per task, same order]}]}]}]}.'
    :'You are a project scheduler. Organise the TASKS into a work breakdown structure: 2-6 phases/deliverables (summary rows) → tasks. Estimate a duration in work days for each task and the finish-to-start dependencies between tasks. Every task index must appear exactly once. Return ONLY JSON {"phases":[{"name":"","tasks":[{"i":task index,"days":n,"after":[task indexes it depends on]}]}]}.';
  try{
    var res=await _trpc('ai.assist',{systemPrompt:sys,userContent:('PROJECT: '+_pmProjName(key)+'\nMILESTONES: '+ms.map(function(m){return m.name+(m.date?' ('+m.date+')':'');}).join('; ')+'\nTASKS:\n'+list).slice(0,7800),provider:(typeof _getAIConfig==='function'?_getAIConfig().provider:undefined)},'mutation');
    var raw=String(res&&(res.result||res.text)||'');var m=raw.match(/\{[\s\S]*\}/);if(!m)throw new Error('the AI reply was not usable');var o=JSON.parse(m[0]);
    var rows=[],used={},ww=_pmWorkWeekends(key);
    var it=function(i){return items[Number(i)];};
    if(style==='dod'){var prevEv=null;(o.events||[]).forEach(function(ev){var er=rows.length;rows.push({title:ev.name||'Event',imsType:'event',duration:1,preds:prevEv!=null?[{i:prevEv}]:[]});var acs=[];
        (ev.accomplishments||[]).forEach(function(sa){var sr=rows.length;rows.push({title:sa.name||'Accomplishment',parent:er,imsType:'accomplishment',duration:1});
          (sa.criteria||[]).forEach(function(ac){var ar=rows.length;rows.push({title:ac.name||'Criteria',parent:sr,imsType:'criteria',duration:1});acs.push(ar);
            (ac.tasks||[]).forEach(function(ti,k){var x=it(ti);if(!x||used[ti])return;used[ti]=1;rows.push({title:x.title,parent:ar,imsType:'task',duration:Math.max(1,Number((ac.days||[])[k])||1),sne:x.start||null,done:x.done,refs:[x.ref]});});});});
        var mr=rows.length;rows.push({title:(ev.name||'Event')+' (event)',parent:er,imsType:'task',milestone:true,sne:_pmIsYmd(ev.date)?ev.date:null,preds:acs.map(function(a){return {i:a};})});prevEv=mr;});
    } else {var rowOfTask={};rows.push({title:_pmProjName(key)||'Project',duration:1});
      (o.phases||[]).forEach(function(ph){var pr=rows.length;rows.push({title:ph.name||'Phase',parent:0,duration:1});(ph.tasks||[]).forEach(function(t){var x=it(t.i);if(!x||used[t.i])return;used[t.i]=1;rowOfTask[t.i]=rows.length;rows.push({title:x.title,parent:pr,duration:Math.max(1,Number(t.days)||1),sne:x.start||null,done:x.done,refs:[x.ref],_after:t.after||[]});});});
      rows.forEach(function(r){if(r._after){r.preds=r._after.map(function(a){return rowOfTask[a]!=null?{i:rowOfTask[a]}:null;}).filter(Boolean);delete r._after;}});}
    var missing=items.filter(function(x,i){return i<120&&!used[i];});
    if(missing.length){var mr2=rows.length;rows.push({title:'Not yet placed',parent:style==='dod'?null:0,imsType:style==='dod'?'event':'',duration:1});missing.forEach(function(x){rows.push({title:x.title,parent:mr2,imsType:'task',duration:1,refs:[x.ref],done:x.done});});}
    if(await _pmWbsCreate(key,rows)){_pmToast('Drafted '+rows.length+' rows — review them');pmRender();}
  }catch(e){_pmToast('AI draft failed: '+String(e&&e.message||e).slice(0,140),'error');}
}
function _pmImsRows(key){
  var ord=_pmWbsOrdered(key),codes=pmWbsCodes(key),c=pmCpm(key),style=pmImsStyle(key);
  var byKey={};c.nodes.forEach(function(n){byKey[n.key]=n;});var rowOf={};ord.forEach(function(w,i){rowOf[String(w.rec.id)]=i+1;rowOf[w.rec._lk]=i+1;});
  return {style:style,cpm:c,rows:ord.map(function(w,i){var r=w.rec,d=r.data||{},n=byKey['wbs:'+(r.id||r._lk)]||{};var it=(d.refs||[])[0]?pmItem(d.refs[0],key):null;
    return {id:i+1,uid:i+1,rec:r,depth:w.depth,code:codes[r._lk]||'',name:r.title||'',type:style==='dod'?PM_IMS_TYPES[d.imsType||'task']:(n.summary?'Summary':(d.milestone?'Milestone':'Task')),
      dur:n.summary?Math.max(0,(n.ef||0)-(n.es||0)):(d.milestone?0:Number(d.duration)||0),start:n.start,finish:n.finish,preds:_pmPredText(r,rowOf),predList:(d.preds||[]).map(function(p){return {row:rowOf[String(p.id)],type:p.type||'FS',lag:p.lag||0};}).filter(function(p){return p.row;}),
      float:n.summary?'':n.float,critical:!!n.critical,summary:!!n.summary,milestone:!!d.milestone,pct:r.status==='done'?100:(Number(d.pct)||0),sne:d.sne||'',linked:it?it.title:''};})};
}
async function pmImsExport(key,fmt){
  var X=_pmImsRows(key);if(!X.rows.length){_pmToast('Nothing to export yet','warn');return;}
  var name=(X.style==='dod'?'IMS':'WBS')+' - '+(_pmProjName(key)||'project');
  var head=['ID',X.style==='dod'?'IMS #':'WBS','Name','Type','Duration (work days)','Start','Finish','Predecessors','Total float','Critical','% complete','Linked task'];
  var body=X.rows.map(function(r){return [r.id,r.code,'  '.repeat(r.depth)+r.name,r.type,r.dur,r.start,r.finish,r.preds,r.float,r.critical?'yes':'',r.pct,r.linked];});
  if(fmt==='csv'){_pmDownload(name+'.csv','\ufeff'+_pmCsv([head].concat(body)),'text/csv');return;}
  if(fmt==='xlsx'){await _pmXlsx(name+'.xlsx',[{name:X.style==='dod'?'IMS':'WBS',rows:[head].concat(body),cols:[{wch:5},{wch:9},{wch:50},{wch:22},{wch:10},{wch:11},{wch:11},{wch:14},{wch:9},{wch:8},{wch:9},{wch:30}]}]);return;}
  _pmDownload(name+'.xml',pmMspdiXml(key,X),'application/xml');
  _pmToast('Saved MS Project XML — open it in Microsoft Project (File → Open → XML)');
}
/** Microsoft Project XML (MSPDI). Work days of 8h; links FS=1, SS=3, FF=0, SF=2;
 *  lag in tenths of minutes; "start no earlier than" → ConstraintType 4. */
function pmMspdiXml(key,X){
  // -249: control characters (pasted text) make the XML unreadable — drop them.
  var x=function(s){return String(s==null?'':s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');};
  var ww=!!(X.cpm&&X.cpm.ww);
  // Outline numbers must be numeric (1, 1.2, 1.2.3) even when the IMS shows DoD codes.
  var outline={},stack=[];X.rows.forEach(function(r){stack.length=r.depth+1;stack[r.depth]=(stack[r.depth]||0)+1;for(var i=r.depth+1;i<stack.length;i++)stack[i]=0;outline[r.uid]=stack.slice(0,r.depth+1).join('.');});
  var base=_pmActiveBaseline(key),bn=base&&base.data&&base.data.nodes||{};
  var dt=function(ymd,end){return ymd?ymd+(end?'T17:00:00':'T08:00:00'):'';};
  var typ={FF:0,FS:1,SF:2,SS:3};
  var out=['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>','<Project xmlns="http://schemas.microsoft.com/project">',
    '<SaveVersion>14</SaveVersion><Name>'+x(_pmProjName(key))+'</Name><Title>'+x(_pmProjName(key))+'</Title><ScheduleFromStart>1</ScheduleFromStart><StartDate>'+dt(X.cpm.start)+'</StartDate><FinishDate>'+dt(X.cpm.finish,true)+'</FinishDate>',
    '<MinutesPerDay>480</MinutesPerDay><MinutesPerWeek>2400</MinutesPerWeek><DaysPerMonth>20</DaysPerMonth><DefaultStartTime>08:00:00</DefaultStartTime><DefaultFinishTime>17:00:00</DefaultFinishTime><CalendarUID>1</CalendarUID>',
    '<Calendars><Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar><WeekDays>'+[1,2,3,4,5,6,7].map(function(d){var work=ww||(d>=2&&d<=6);return '<WeekDay><DayType>'+d+'</DayType><DayWorking>'+(work?1:0)+'</DayWorking>'+(work?'<WorkingTimes><WorkingTime><FromTime>08:00:00</FromTime><ToTime>12:00:00</ToTime></WorkingTime><WorkingTime><FromTime>13:00:00</FromTime><ToTime>17:00:00</ToTime></WorkingTime></WorkingTimes>':'')+'</WeekDay>';}).join('')+'</WeekDays></Calendar></Calendars>',
    '<Tasks><Task><UID>0</UID><ID>0</ID><Name>'+x(_pmProjName(key))+'</Name><OutlineLevel>0</OutlineLevel><OutlineNumber>0</OutlineNumber><Summary>1</Summary><Start>'+dt(X.cpm.start)+'</Start><Finish>'+dt(X.cpm.finish,true)+'</Finish></Task>'];
  X.rows.forEach(function(r){
    var d=r.rec&&r.rec.data||{},b=bn['wbs:'+(r.rec.id||r.rec._lk)];
    var ms=r.milestone&&!r.summary; // a milestone is zero-length, 08:00 to 08:00
    out.push('<Task><UID>'+r.uid+'</UID><ID>'+r.id+'</ID><Name>'+x(r.name)+'</Name><WBS>'+x(r.code)+'</WBS><OutlineNumber>'+outline[r.uid]+'</OutlineNumber><OutlineLevel>'+(r.depth+1)+'</OutlineLevel>'+
      '<Start>'+dt(r.start)+'</Start><Finish>'+(ms?dt(r.start):dt(r.finish,true))+'</Finish><Duration>PT'+(ms?0:r.dur*8)+'H0M0S</Duration><DurationFormat>7</DurationFormat>'+
      '<Milestone>'+(r.milestone?1:0)+'</Milestone><Summary>'+(r.summary?1:0)+'</Summary><PercentComplete>'+r.pct+'</PercentComplete><Manual>0</Manual>'+
      (_pmIsYmd(d.actualStart)?'<ActualStart>'+dt(d.actualStart)+'</ActualStart>':'')+(_pmIsYmd(d.actualFinish)?'<ActualFinish>'+dt(d.actualFinish,true)+'</ActualFinish>':'')+
      (r.sne&&!r.summary?'<ConstraintType>4</ConstraintType><ConstraintDate>'+dt(r.sne)+'</ConstraintDate>':'<ConstraintType>0</ConstraintType>')+
      (X.style==='dod'?'<Notes>'+x(r.type+' '+r.code)+'</Notes>':'')+
      r.predList.map(function(p){return '<PredecessorLink><PredecessorUID>'+p.row+'</PredecessorUID><Type>'+(typ[p.type]!=null?typ[p.type]:1)+'</Type><LinkLag>'+(Number(p.lag)||0)*4800+'</LinkLag><LagFormat>7</LagFormat></PredecessorLink>';}).join('')+
      (b&&b.start?'<Baseline><Number>0</Number><Start>'+dt(b.start)+'</Start><Finish>'+(ms?dt(b.start):dt(b.finish,true))+'</Finish><Duration>PT'+((Number(b.dur)||0)*8)+'H0M0S</Duration></Baseline>':'')+'</Task>');
  });
  out.push('</Tasks></Project>');
  return out.join('\n');
}
// ─── MS Project XML import (build -251) ─────────────────────────────────────
// Reads MSPDI (Project → File → Save As → XML; .mpp is a closed binary format).
// Tasks → WBS rows: outline levels → parents, Duration → work days (the
// file's MinutesPerDay, default 480), PredecessorLink → FS/SS/FF/SF + lag,
// Start-no-earlier-than / Must-start-on and manually scheduled tasks → "start
// no earlier than", % complete + actual dates, milestones, the project start,
// a 7-day calendar, and Baseline 0 → a saved baseline. Other hard constraints
// are dropped (and counted). The project summary (UID 0), inactive and null
// tasks are skipped.
function pmMspdiParse(text){
  var doc;try{doc=new DOMParser().parseFromString(String(text||''),'application/xml');}catch(e){return {error:'That file could not be read as XML.'};}
  if(!doc||doc.getElementsByTagName('parsererror').length)return {error:'That file is not valid XML.'};
  var root=doc.documentElement;if(!root||root.localName!=='Project')return {error:'That XML is not a Microsoft Project file (no <Project> root).'};
  var kids=function(el,name){var o=[];for(var i=0;i<el.childNodes.length;i++){var c=el.childNodes[i];if(c.nodeType===1&&c.localName===name)o.push(c);}return o;};
  var val=function(el,name){var k=kids(el,name)[0];return k?String(k.textContent||'').trim():'';};
  var ymd=function(s){s=String(s||'').slice(0,10);return _pmIsYmd(s)?s:null;};
  var mpd=Number(val(root,'MinutesPerDay'))||480;
  var dur=function(s){var m=String(s||'').match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);if(!m)return null;
    return ((Number(m[1])||0)*mpd+(Number(m[2])||0)*60+(Number(m[3])||0)+(Number(m[4])||0)/60)/mpd;};
  // 7-day week? (the project's calendar, else the first base calendar)
  var ww=false,calUid=val(root,'CalendarUID'),cals=kids(root,'Calendars')[0];
  if(cals){var cal=kids(cals,'Calendar').find(function(c){return val(c,'UID')===calUid;})||kids(cals,'Calendar').find(function(c){return val(c,'IsBaseCalendar')==='1';});
    var wd=cal&&kids(cal,'WeekDays')[0];if(wd)ww=kids(wd,'WeekDay').some(function(d){var t=val(d,'DayType');return (t==='1'||t==='7')&&val(d,'DayWorking')==='1';});}
  var tasksEl=kids(root,'Tasks')[0];if(!tasksEl)return {error:'The file has no tasks.'};
  var list=kids(tasksEl,'Task').filter(function(t){return val(t,'UID')!=='0'&&val(t,'OutlineLevel')!=='0'&&val(t,'IsNull')!=='1'&&val(t,'Active')!=='0'&&val(t,'Name');});
  if(!list.length)return {error:'The file has no tasks.'};
  if(list.length>2000)return {error:'That schedule has '+list.length+' tasks — the limit is 2,000.'};
  var TYPE={'0':'FF','1':'FS','2':'SF','3':'SS'},rowOfUid={},rows=[],stack=[],dropped=0,baseline={},hasBase=false,links=0;
  list.forEach(function(t,i){
    var lvl=Math.max(1,Number(val(t,'OutlineLevel'))||1);stack.length=lvl;stack[lvl-1]=i;
    var ms=val(t,'Milestone')==='1',d=dur(val(t,'Duration')),ct=val(t,'ConstraintType'),start=ymd(val(t,'Start'));
    var sne=null;if(ct==='4'||ct==='2')sne=ymd(val(t,'ConstraintDate'));else if(ct&&ct!=='0'&&ct!=='1')dropped++;
    if(!sne&&val(t,'Manual')==='1'&&val(t,'Summary')!=='1')sne=start;
    var pct=Number(val(t,'PercentComplete'))||0,af=ymd(val(t,'ActualFinish'));
    rowOfUid[val(t,'UID')]=i;
    rows.push({title:val(t,'Name'),parent:lvl>1&&stack[lvl-2]!=null?stack[lvl-2]:null,milestone:ms,duration:ms?0:Math.max(1,Math.round(d==null?1:d)),sne:sne,
      pct:pct||null,actualStart:ymd(val(t,'ActualStart')),actualFinish:af,done:pct>=100||!!af,summary:val(t,'Summary')==='1',_links:kids(t,'PredecessorLink'),_uid:val(t,'UID')});
    kids(t,'Baseline').forEach(function(b){if(val(b,'Number')!=='0'&&val(b,'Number')!=='')return;var bs=ymd(val(b,'Start')),bf=ymd(val(b,'Finish'));if(bs&&bf){baseline[i]={start:bs,finish:bf,dur:Math.round(dur(val(b,'Duration'))||0)};hasBase=true;}});
  });
  rows.forEach(function(r){
    r.preds=r._links.map(function(l){var pi=rowOfUid[val(l,'PredecessorUID')];if(pi==null)return null;links++;
      var lag=Number(val(l,'LinkLag'))||0,fmt=val(l,'LagFormat');
      // lag is in tenths of a minute; percentage formats (19, 20, 35, 36, 51–54) can't be carried
      var days=/^(19|20|35|36|51|52|53|54)$/.test(fmt)?0:Math.round(lag/10/mpd);
      return {i:pi,type:TYPE[val(l,'Type')]||'FS',lag:days};}).filter(Boolean);
    delete r._links;
  });
  var starts=rows.map(function(r){return r.sne;}).filter(Boolean).sort();
  return {rows:rows,name:val(root,'Title')||val(root,'Name'),start:ymd(val(root,'StartDate'))||starts[0]||null,finish:ymd(val(root,'FinishDate')),ww:ww,
    links:links,dropped:dropped,baseline:hasBase?baseline:null,summaries:rows.filter(function(r){return r.summary;}).length,milestones:rows.filter(function(r){return r.milestone;}).length,done:rows.filter(function(r){return r.done&&!r.summary;}).length};
}
function pmImsImport(key){
  var inp=document.createElement('input');inp.type='file';inp.accept='.xml,application/xml,text/xml,.mpp';
  inp.onchange=function(){var f=inp.files&&inp.files[0];if(!f)return;
    if(/\.mpp$/i.test(f.name)){_pmToast('.mpp is Microsoft’s closed format — in Project choose File → Save As → XML, then import that file','warn');return;}
    if(f.size>25*1024*1024){_pmToast('That file is over 25 MB','warn');return;}
    var rd=new FileReader();rd.onload=function(){pmImsImportPreview(key,String(rd.result||''),f.name);};rd.onerror=function(){_pmToast('Could not read the file','error');};rd.readAsText(f);};
  inp.click();
}
var _pmImport=null;
function pmImsImportPreview(key,text,fileName){
  var P=pmMspdiParse(text);if(P.error){_pmToast(P.error,'error');return;}
  _pmImport={key:key,P:P};
  var cur=_pmWbsRecs(key).length,leafN=P.rows.length-P.summaries;
  pmModal('<h3>'+_pmIcon('calendar',18)+' Import from Microsoft Project<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    '<div style="font-size:13px;margin-bottom:8px"><b>'+_pmE(P.name||fileName||'Schedule')+'</b></div>'+
    '<ul style="margin:0 0 10px 18px;font-size:13px;line-height:1.6">'+
      '<li>'+leafN+' task'+(leafN===1?'':'s')+(P.summaries?' under '+P.summaries+' summary row'+(P.summaries===1?'':'s'):'')+(P.milestones?', '+P.milestones+' milestone'+(P.milestones===1?'':'s'):'')+'</li>'+
      '<li>'+P.links+' link'+(P.links===1?'':'s')+'</li>'+
      (P.start?'<li>Starts '+_pmDate(P.start)+(P.finish?', finishes '+_pmDate(P.finish)+' in Project':'')+'</li>':'')+
      (P.done?'<li>'+P.done+' task'+(P.done===1?'':'s')+' already done; % complete and actual dates come across</li>':'')+
      (P.baseline?'<li>Its baseline is saved as “Imported baseline”</li>':'')+
      '<li>'+(P.ww?'Weekends are working days':'Work days Mon–Fri')+'</li>'+
      (P.dropped?'<li style="color:var(--warn)">'+P.dropped+' hard constraint'+(P.dropped===1?'':'s')+' (must finish on, finish no later than…) can’t be carried — those tasks follow their links</li>':'')+
    '</ul>'+(cur?'<div style="color:var(--red);font-size:12.5px;margin-bottom:6px">This replaces the current WBS / IMS ('+cur+' rows). You can undo the delete right after.</div>':'')+
    '<div class="pm-muted" style="font-size:12px">Resources, costs and calendars’ holidays are not imported.</div>'+
    '<div class="pm-acts"><button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pm-imp-go">Import</button></div>');
  document.getElementById('pm-imp-go').onclick=function(){pmCloseModal(true);pmImsImportRun();};
}
async function pmImsImportRun(){
  var I=_pmImport;_pmImport=null;if(!I)return;var key=I.key,P=I.P;
  var saved=await _pmWbsCreate(key,P.rows.map(function(r){return {title:r.title,parent:r.parent,milestone:r.milestone,duration:r.duration,sne:r.sne,pct:r.pct,actualStart:r.actualStart,actualFinish:r.actualFinish,done:r.done&&!r.summary,preds:r.preds};}));
  if(!saved)return;
  var st={imsStyle:'msp',workWeekends:!!P.ww};if(P.start)st.startDate=P.start;pmSetSettings(key,st);
  if(P.baseline&&Array.isArray(saved)){var snap={};Object.keys(P.baseline).forEach(function(i){var r=saved[i];if(r)snap['wbs:'+r.id]=P.baseline[i];});
    var bs=Object.keys(P.baseline).map(function(i){return P.baseline[i];});
    var rec=pmNew('baseline',key,{title:'Imported baseline',data:{at:new Date().toISOString(),nodes:snap,start:bs.map(function(b){return b.start;}).sort()[0],finish:bs.map(function(b){return b.finish;}).sort().pop()}});
    await pmPut(rec);pmSetSettings(key,{baselineLk:(rec.id?'id'+rec.id:rec._lk)})/* real saved id, not the temporary key (F223) */;}
  _pmToast('Imported '+P.rows.length+' rows from Microsoft Project');pmRender();
}
function pmImsPrint(key){
  var X=_pmImsRows(key);
  _pmPrint((X.style==='dod'?'Integrated Master Schedule':'Work Breakdown Structure')+' — '+_pmProjName(key),'<table><thead><tr><th>ID</th><th>'+(X.style==='dod'?'IMS #':'WBS')+'</th><th>Name</th>'+(X.style==='dod'?'<th>Type</th>':'')+'<th>Days</th><th>Start</th><th>Finish</th><th>Pred.</th><th>Float</th></tr></thead><tbody>'+
    X.rows.map(function(r){return '<tr style="'+(r.summary?'font-weight:700':'')+(r.critical?';color:#b91c1c':'')+'"><td>'+r.id+'</td><td>'+_pmE(r.code)+'</td><td style="padding-left:'+(6+r.depth*14)+'px">'+(r.milestone?'◆ ':'')+_pmE(r.name)+'</td>'+(X.style==='dod'?'<td>'+_pmE(r.type)+'</td>':'')+'<td>'+r.dur+'</td><td>'+_pmE(r.start)+'</td><td>'+_pmE(r.finish)+'</td><td>'+_pmE(r.preds)+'</td><td>'+_pmE(r.float)+'</td></tr>';}).join('')+'</tbody></table><p class="muted">Red rows are on the critical path. Durations in work days.</p>');
}

// ═══ RESOURCES (phase 4) ════════════════════════════════════════════════════
// Load per person per week (hours) = allocations (kind 'alloc') + estimated
// hours of open work they own (delegated to them, or assigned) spread over the
// work weeks it runs, vs their weekly capacity. Atlas members' planned
// allocations show alongside for Atlas projects.
function _pmMonday(ymd){var d=new Date(ymd+'T12:00:00');var w=d.getDay();d.setDate(d.getDate()-((w+6)%7));return _pmYmd(d);}
function _pmItemOwnerKey(it){
  var dl=pmDelegationFor(it.ref);if(dl&&dl.data&&dl.data.personKey)return dl.data.personKey;
  if(it.kind==='task'&&it.src){var t=it.src;if(t.primaryAssigneeId!=null)return 'u:'+t.primaryAssigneeId;if(Array.isArray(t.assignees)&&t.assignees.length)return 'u:'+t.assignees[0];if(t.assignedTo){var p=pmFindPersonByName(t.assignedTo);if(p)return p.key;}return _pmMe().key;}
  return null;
}
function pmResourceLoad(key,weeks){
  weeks=weeks||12;var w0=_pmMonday(_pmToday());var cols=[];for(var i=0;i<weeks;i++)cols.push(_pmAddDays(w0,i*7));
  var keys=key==='all'?pmProjects().map(function(p){return p.key;}):[key];
  var rows={};var row=function(pk,name){if(!rows[pk])rows[pk]={key:pk,name:name||pmPersonName(pk),cap:pmPersonCapacity(pk),h:cols.map(function(){return 0;}),src:cols.map(function(){return [];})};return rows[pk];};
  var add=function(pk,name,from,to,hoursPerWeek,label){if(!pk||!hoursPerWeek)return;var r=row(pk,name);cols.forEach(function(c,i){var end=_pmAddDays(c,6);if((!from||from<=end)&&(!to||to>=c)){r.h[i]+=hoursPerWeek;r.src[i].push({label:label,h:hoursPerWeek});}});};
  var unest=0;
  keys.forEach(function(pkey){
    var pname=_pmProjName(pkey);
    pmRecs('alloc',pkey).forEach(function(a){var d=a.data||{};var hpw=d.unit==='pct'?(Number(d.amount)||0)/100*pmPersonCapacity(d.personKey):(Number(d.amount)||0);add(d.personKey,null,d.from,d.to,hpw,pname+(d.role?' · '+d.role:'')+' (allocation)');});
    pmItems(pkey).filter(function(it){return !it.done&&it.kind!=='atlas';}).forEach(function(it){
      var pk=_pmItemOwnerKey(it);if(!pk)return;
      var hrs=(Number(it.est)||0)/60;if(!hrs){unest++;return;}
      var s=it.start||_pmToday(),f=it.due||it.start||_pmToday();if(f<_pmToday())f=_pmToday();if(s>f)s=f;
      var wk=Math.max(1,Math.ceil((_pmDays(_pmMonday(s),_pmMonday(f))+7)/7));
      add(pk,null,s,f,hrs/wk,pname+' · '+it.title);
    });
    if(pkey.indexOf('atlas:')===0&&pmSettings('').atlasPeople!==false){
      var a=_pmAtlas(),aid=pkey.slice(6);
      ((a&&a.departments)||[]).forEach(function(dep){(dep.members||[]).forEach(function(m){
        var on=(m.projects||[]).map(function(x){return typeof x==='string'?{id:x}:x;}).find(function(x){return String(x.id)===aid;});
        var sched=(m.allocSchedule||[]).filter(function(s){return String(s.projectId)===aid;});
        if(sched.length)sched.forEach(function(s){add('atlas:m:'+m.id,m.name+' (Atlas)',s.start,s.end,(Number(s.pct)||0)/100*40,pname+' (Atlas plan)');});
        else if(on)add('atlas:m:'+m.id,m.name+' (Atlas)',null,null,(Number(on.pct)||100)/100*40,pname+' (Atlas plan)');
      });});
    }
  });
  var list=Object.keys(rows).map(function(k){return rows[k];}).sort(function(a,b){return Math.max.apply(null,b.h)-Math.max.apply(null,a.h);});
  return {cols:cols,rows:list,unestimated:unest};
}
function pmTab_resources(key){
  var L=pmResourceLoad(key,12);var allocs=key==='all'?pmRecs('alloc'):pmRecs('alloc',key);
  var html='<div class="pm-bar"><button class="btn btn-p" onclick="pmAllocDialog(\''+_pmJ(key)+'\')">'+_pmIcon('plus',14,'#fff')+' Allocate someone</button><span class="pm-muted">Hours per week vs capacity. Work counts when it has an estimate (task drawer → Estimate)'+(L.unestimated?' — '+L.unestimated+' open item'+(L.unestimated===1?' has':'s have')+' none':'')+'.</span></div>';
  if(!L.rows.length)return html+'<div class="pm-card pm-empty"><b>No load yet</b>Allocate people to the project, or give tasks estimates and owners.</div>';
  var cell=function(h,cap,click){if(!h)return '<td class="pm-heatcell pm-muted" style="cursor:pointer" onclick="'+click+'">·</td>';var p=cap?h/cap:0;var c=p>1?'#dc2626':p>=0.8?'#d97706':'#16a34a';return '<td class="pm-heatcell" onclick="'+click+'" style="cursor:pointer;background:color-mix(in srgb,'+c+' '+Math.min(60,Math.round(15+p*35))+'%,transparent);color:var(--t1)" title="'+Math.round(h)+'h of '+cap+'h">'+Math.round(p*100)+'%</td>';};
  html+='<div class="pm-card pm-scroll" style="padding:0"><table class="pm-table"><thead><tr><th>Person</th><th>Capacity</th>'+L.cols.map(function(c){return '<th style="text-align:center">'+_pmDate(c)+'</th>';}).join('')+'</tr></thead><tbody>'+
    L.rows.map(function(r,ri){var over=r.h.some(function(h){return h>r.cap;});return '<tr><td><b>'+_pmE(r.name)+'</b>'+(over?' '+_pmPill('over','#dc2626'):'')+'</td><td class="pm-muted">'+r.cap+'h</td>'+r.h.map(function(h,i){return cell(h,r.cap,'pmResCell(\''+_pmJ(key)+'\','+ri+','+i+')');}).join('')+'</tr>';}).join('')+'</tbody></table></div>';
  if(allocs.length)html+='<div class="pm-card pm-scroll" style="margin-top:12px;padding:0"><div class="pm-h" style="padding:12px 14px 0">Allocations</div><table class="pm-table"><thead><tr><th>Person</th>'+(key==='all'?'<th>Project</th>':'')+'<th>Role</th><th>Amount</th><th>From</th><th>To</th></tr></thead><tbody>'+allocs.map(function(a){var d=a.data||{};
    return '<tr class="clk" onclick="pmAllocDialog(\''+_pmJ(a.projectKey)+'\','+a.id+')"><td><b>'+_pmE(pmPersonName(d.personKey))+'</b>'+pmChangedBy(a)+'</td>'+(key==='all'?'<td class="pm-muted">'+_pmE(_pmProjName(a.projectKey))+'</td>':'')+'<td>'+_pmE(d.role||'')+'</td><td>'+(d.unit==='pct'?d.amount+'%':d.amount+' h/wk')+'</td><td class="pm-muted">'+(d.from?_pmDate(d.from):'—')+'</td><td class="pm-muted">'+(d.to?_pmDate(d.to):'—')+'</td></tr>';}).join('')+'</tbody></table></div>';
  return html;
}
function pmResCell(key,ri,ci){
  var L=pmResourceLoad(key,12);var r=L.rows[ri];if(!r)return;var src=r.src[ci]||[];
  pmModal('<h3>'+_pmE(r.name)+' · week of '+_pmDate(L.cols[ci])+'<button class="x" onclick="pmCloseModal()">×</button></h3><div class="pm-muted" style="margin-bottom:8px">'+Math.round(r.h[ci])+'h of '+r.cap+'h capacity</div>'+
    (src.length?'<table class="pm-table"><tbody>'+src.map(function(s){return '<tr><td>'+_pmE(s.label)+'</td><td style="text-align:right">'+(Math.round(s.h*10)/10)+'h</td></tr>';}).join('')+'</tbody></table>':'<div class="pm-muted">Nothing booked.</div>')+
    '<div class="pm-acts"><button class="btn btn-s" onclick="pmCloseModal()">Close</button></div>');
}
function pmAllocDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};var all=key==='all'&&!r;
  pmModal('<h3>'+_pmIcon('barChart',18)+' Allocation<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    (all?'<div class="pm-row"><label>Project</label><select class="inp" id="pma-proj">'+pmProjects().map(function(p){return '<option value="'+_pmE(p.key)+'">'+_pmE(p.name)+'</option>';}).join('')+'</select></div>':'')+
    '<div class="pm-row"><label>Person</label>'+pmPersonSelect('pma-person',d.personKey||'')+'</div>'+
    '<div class="pm-row"><label>Role</label><input class="inp" id="pma-role" value="'+_pmE(d.role||'')+'" placeholder="e.g. Analyst, Developer"></div>'+
    '<div class="pm-row"><label>Amount</label><div style="display:flex;gap:6px"><input class="inp" type="number" id="pma-amt" value="'+_pmE(d.amount!=null?d.amount:50)+'" style="width:100px"><select class="inp" id="pma-unit" style="width:auto"><option value="pct"'+(d.unit!=='hours'?' selected':'')+'>% of their week</option><option value="hours"'+(d.unit==='hours'?' selected':'')+'>hours per week</option></select></div></div>'+
    '<div class="pm-row"><label>From</label><input class="inp" type="date" id="pma-from" value="'+_pmE(d.from||_pmToday())+'"></div>'+
    '<div class="pm-row"><label>To</label><input class="inp" type="date" id="pma-to" value="'+_pmE(d.to||'')+'"></div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Allocation removed\')">Remove</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pma-save">Save</button></div>');
  var wire=function(){pmWirePersonSelect('pma-person');document.getElementById('pma-save').onclick=function(){
    var v=function(x){var e=document.getElementById(x);return e?e.value:'';};var pk=v('pma-person');if(!pk||pk==='__new'){_pmToast('Choose a person','warn');return;}
    var rec=r||pmNew('alloc',all?v('pma-proj'):key,{data:{}});rec.title=pmPersonName(pk);
    rec.data=Object.assign({},rec.data,{personKey:pk,role:v('pma-role'),amount:Number(v('pma-amt'))||0,unit:v('pma-unit'),from:v('pma-from')||null,to:v('pma-to')||null});
    pmCloseModal(true);pmPut(rec);pmRender();};};
  wire();document.getElementById('pm-modal')._handlers=wire;
}

// ═══ BUDGET + EARNED VALUE (phase 4) ════════════════════════════════════════
var PM_COST_CATS=['Labor','Subcontract','Software','Hardware','Travel','Materials','Training','Other'];
function _pmLaborCost(key){
  var s=pmSettings(key),g=pmSettings('');if(!s.laborFromTime)return {cost:0,hours:0};
  var rate=Number(s.myRate||g.myRate||g.defaultRate)||0;if(!rate)return {cost:0,hours:0};
  var refs={};pmItems(key).forEach(function(i){if(i.kind==='task')refs[String(i.id)]=1;else if(i.kind==='external')refs[String(i.id)]=1;});
  // Audit F212: all-time minutes per task from the server (timeEntries.totalsForTasks),
  // cached per project and refreshed on each PM render; D.timeEntries only holds
  // the last 90 days, so it is the fallback while the server answer is missing.
  var c=_pmLaborCache[key],mins;
  if(c&&c.byTask)mins=Object.keys(refs).reduce(function(s2,id){return s2+(Number(c.byTask[id])||0);},0);
  else mins=(Array.isArray(D.timeEntries)?D.timeEntries:[]).filter(function(e){return refs[String(e.taskId)];}).reduce(function(s2,e){return s2+(Number(e.durationMins)||0);},0);
  return {cost:mins/60*rate,hours:mins/60};
}
var _pmLaborCache=Object.create(null);
function _pmLaborRefresh(key){
  if(!key||key==='all'||window._pmLaborOff||typeof _trpc!=='function')return;
  if(!pmSettings(key).laborFromTime)return;
  var c=_pmLaborCache[key]||(_pmLaborCache[key]={});
  if(c.busy||(c.at&&Date.now()-c.at<60000))return;
  var ids={};pmItems(key).forEach(function(i){if(i.kind==='task'||i.kind==='external')ids[String(i.id)]=1;});
  var list=Object.keys(ids).slice(0,2000);c.busy=true;
  Promise.resolve(_trpc('timeEntries.totalsForTasks',{taskIds:list},'query')).then(function(rows){
    var by={};(rows||[]).forEach(function(r){var k=String(r.taskId);by[k]=(by[k]||0)+(Number(r.mins)||0);});
    var was=JSON.stringify(c.byTask||null);c.byTask=by;c.at=Date.now();c.busy=false;
    if(JSON.stringify(by)!==was&&_pmState.proj===key&&document.getElementById('pm-main')){_pmMemoClear();pmRender();}
  },function(e){c.busy=false;c.at=Date.now();if(/not found|No ".*" procedure|NOT_FOUND/i.test(String(e&&e.message||e)))window._pmLaborOff=true;});
}
/** Earned value (fuller in -252). Budget lines → the performance measurement
 *  baseline (PMB) unless marked management reserve; a line or cost may sit on
 *  a WBS element (data.wbsKey) — each budgeted element is a control account
 *  whose PV/EV come from ITS leaves, the rest (and approved change requests)
 *  from the whole project. Duration-weighted progress, work days, the active
 *  baseline's dates for PV. Adds CV/SV, three EAC methods, TCPI to EAC, and
 *  earned schedule (ES, SPI(t), forecast finish). Field names used elsewhere
 *  (bac, pv, ev, ac, cpi, spi, eac, etc, vac, tcpi, planned, earned, labor,
 *  crCost, start, finish, hasBaseline) keep their meaning. */
function pmEvm(key){if(!key||key==='all')return null;return _pmMemoGet('evm',key,function(){return _pmEvmCalc(key);});}
function _pmEvmCalc(key){
  var lines=pmRecs('budgetline',key),costs=pmRecs('cost',key);
  var cr=pmRecs('change',key).filter(function(r){return r.status==='approved'||r.status==='implemented';}).reduce(function(s,r){return s+(Number((r.data||{}).costImpact)||0);},0);
  var amt=function(r){return Number((r.data||{}).amount)||0;};
  var mrLines=lines.filter(function(r){return (r.data||{}).reserve;}),pmbLines=lines.filter(function(r){return !(r.data||{}).reserve;});
  var mr=mrLines.reduce(function(s,r){return s+amt(r);},0);
  var bac=pmbLines.reduce(function(s,r){return s+amt(r);},0)+cr;
  var labor=_pmLaborCost(key);
  var ac=costs.reduce(function(s,r){return s+amt(r);},0)+labor.cost;
  if(!bac&&!ac)return {bac:0,ac:0,ev:0,pv:0,mr:mr,cas:[]};
  var c=pmCpm(key),today=_pmToday(),leaves=c.nodes.filter(function(n){return !n.summary;}),by={};c.nodes.forEach(function(n){by[n.key]=n;});
  var base=_pmActiveBaseline(key),ww=_pmWorkWeekends(key);
  var lvC=Object.create(null),leavesOf=function(k){if(lvC[k])return lvC[k];var n=by[k];if(!n)return [];if(!n.children.length)return (lvC[k]=[n]);var o=[];n.children.forEach(function(ch){o=o.concat(leavesOf(ch));});return (lvC[k]=o);};
  // Planned share by the end of `day`, in WORK days, like the schedule
  // (calendar days made PV run ahead over weekends).
  // Each leaf's planned window is turned into day numbers ONCE per call
  // (the earned-schedule search below asks for PV on hundreds of days).
  var wb=function(na,nb){return nb>=na?_pmWorkDaysN(na,nb,ww):-_pmWorkDaysN(nb,na,ww);};
  var prepC=new Map(),prep=function(ls){var P=prepC.get(ls);if(P)return P;P={tot:0,a:[]};
    ls.forEach(function(n){var w=Math.max(1,n.dur);P.tot+=w;var b=base&&base.data.nodes&&base.data.nodes[n.key];var st=b?b.start:n.start,fi=b?b.finish:n.finish;if(!st||!fi)return;
      var sn=_pmDn(st);P.a.push({w:w,st:String(st),sn:sn,span:Math.max(1,wb(sn,_pmDn(fi))+1)});});
    prepC.set(ls,P);return P;};
  var plannedAt=function(ls,day){var P=prep(ls);if(!P.tot)return 0;var pn=_pmDn(_pmPrevWork(day,ww)),s=0; /* a weekend "day" counts to the Friday before (-260) */
    for(var i=0;i<P.a.length;i++){var e=P.a[i],el=day<e.st?0:Math.max(0,Math.min(e.span,wb(e.sn,pn)+1));s+=e.w*(el/e.span);}
    return s/P.tot;};
  var earnedOf=function(ls){var tot=ls.reduce(function(s,n){return s+Math.max(1,n.dur);},0);if(!tot)return 0;return ls.reduce(function(s,n){return s+Math.max(1,n.dur)*((n.done?100:(n.pct||0))/100);},0)/tot;};
  // control accounts: one per WBS element that carries PMB budget
  var caMap={},unassigned=cr;
  pmbLines.forEach(function(r){var k=(r.data||{}).wbsKey;if(k&&by[k]){(caMap[k]=caMap[k]||{key:k,bac:0,ac:0}).bac+=amt(r);}else unassigned+=amt(r);});
  // a cost belongs to the nearest control account at or above its element
  var caOf=function(k){var g=0;while(k&&by[k]&&g++<12){if(caMap[k])return k;k=by[k].parent;}return null;};
  var unAc=labor.cost;costs.forEach(function(r){var k=caOf((r.data||{}).wbsKey);if(k)caMap[k].ac+=amt(r);else unAc+=amt(r);});
  var cas=Object.keys(caMap).map(function(k){var a=caMap[k],ls=leavesOf(k),p=a.bac*plannedAt(ls,today),e=a.bac*earnedOf(ls);
    return {key:k,name:by[k].name,bac:a.bac,pv:p,ev:e,ac:a.ac,cv:e-a.ac,sv:e-p,cpi:a.ac>0?e/a.ac:null,spi:p>0?e/p:null,eac:a.ac>0&&e>0?a.bac*a.ac/e:null};})
    .sort(function(a,b){return (by[a.key].row||0)-(by[b.key].row||0);});
  var pvAt=function(day){return cas.reduce(function(s,a){return s+a.bac*plannedAt(leavesOf(a.key),day);},0)+unassigned*plannedAt(leaves,day);};
  var pv=pvAt(today),ev=cas.reduce(function(s,a){return s+a.ev;},0)+unassigned*earnedOf(leaves);
  var planned=bac?pv/bac:0,earned=bac?ev/bac:0;
  // No cost logged yet → no forecast (EAC = AC + remaining showed a fake
  // under-run). No baseline → PV follows the current plan, so SPI hovers at 1;
  // `hasBaseline` lets the UI say so.
  var cpi=ac>0?ev/ac:null,spi=pv>0?ev/pv:null,eac=ac>0?(cpi?bac/cpi:(ac+(bac-ev))):null,etc=eac!=null?eac-ac:null;
  var eacComp=ac>0&&cpi&&spi?ac+(bac-ev)/(cpi*spi):null,eacPlan=ac>0?ac+(bac-ev):null;
  // Earned schedule: the work day at which the plan had earned what has been
  // earned now. SPI(t) = ES / actual time; forecast finish = planned duration / SPI(t).
  var p0=c.start,planFin=base&&base.data.finish?base.data.finish:c.finish,PD=Math.max(1,_pmWorkBetween(p0,planFin,ww)+1);
  var AT=today<p0?0:Math.max(0,_pmWorkBetween(p0,_pmPrevWork(today,ww),ww)+1),es=null,spiT=null,forecastFinish=null;
  if(AT>0&&ev>0&&bac>0){var prev=0,t=0,lim=PD+400;es=PD;
    for(t=0;t<lim;t++){var v=pvAt(_pmAddWork(p0,t,ww));if(v>=ev-1e-9){es=t+(v>prev?(ev-prev)/(v-prev):1);break;}prev=v;}
    es=Math.min(es,PD);spiT=es/AT;
    if(spiT>0)forecastFinish=_pmAddWork(p0,Math.max(0,Math.ceil(PD/spiT)-1),ww);}
  return {hasBaseline:!!base,bac:bac,ac:ac,ev:ev,pv:pv,cpi:cpi,spi:spi,eac:eac,etc:etc,vac:eac!=null?bac-eac:null,tcpi:(bac-ac)>0?(bac-ev)/(bac-ac):null,
    tcpiEac:eac!=null&&eac-ac>0?(bac-ev)/(eac-ac):null,eacComp:eacComp,eacPlan:eacPlan,cv:ev-ac,sv:ev-pv,
    mr:mr,cbb:bac+mr,cas:cas,unassigned:unassigned,unassignedAc:unAc,es:es,at:AT,pd:PD,spiT:spiT,forecastFinish:forecastFinish,planFinish:planFin,
    planned:planned,earned:earned,labor:labor,crCost:cr,start:c.start,finish:c.finish};
}
function _pmEvmSnap(key,ev){
  if(!ev||!ev.bac)return;var snaps=pmRecs('evmsnap',key);var today=_pmToday();
  var last=snaps.map(function(s){return (s.data||{}).date;}).sort().pop();
  if(last&&_pmDays(last,today)<6)return;
  pmPut(pmNew('evmsnap',key,{data:{date:today,pv:Math.round(ev.pv),ev:Math.round(ev.ev),ac:Math.round(ev.ac),bac:Math.round(ev.bac)}}));
}
function _pmSCurve(key,ev){
  var snaps=pmRecs('evmsnap',key).map(function(s){return s.data||{};}).filter(function(s){return s.date;}).sort(function(a,b){return a.date.localeCompare(b.date);});
  var start=ev.start||_pmToday(),fin=ev.finish||_pmAddDays(start,30);if(fin<=start)fin=_pmAddDays(start,30);
  var W=620,H=220,pl=56,pr=12,pt=12,pb=26;var span=Math.max(1,_pmDays(start,fin));
  var maxY=Math.max(ev.bac,ev.eac||0,ev.ac,1)*1.08;
  var X=function(d){return pl+Math.max(0,Math.min(1,_pmDays(start,d)/span))*(W-pl-pr);},Y=function(v){return H-pb-(v/maxY)*(H-pt-pb);};
  var pvPts=[];for(var i=0;i<=20;i++){var d=_pmAddDays(start,Math.round(span*i/20));pvPts.push(X(d)+','+Y(ev.bac*(i/20)));}
  var line=function(arr,key2){return arr.filter(function(s){return s[key2]!=null;}).map(function(s){return X(s.date)+','+Y(s[key2]);}).join(' ');};
  var pts=snaps.concat([{date:_pmToday(),pv:ev.pv,ev:ev.ev,ac:ev.ac}]);
  var tk=[0,0.25,0.5,0.75,1].map(function(f){var v=maxY*f;return '<line x1="'+pl+'" x2="'+(W-pr)+'" y1="'+Y(v)+'" y2="'+Y(v)+'" stroke="var(--bd1)"/><text x="'+(pl-6)+'" y="'+(Y(v)+4)+'" font-size="10" fill="var(--t3)" text-anchor="end">'+_pmMoney(v).replace('$','$')+'</text>';}).join('');
  return '<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:auto;max-height:260px">'+tk+
    '<polyline points="'+pvPts.join(' ')+'" fill="none" stroke="#94a3b8" stroke-dasharray="4 3" stroke-width="1.5"><title>Planned value (straight-line plan)</title></polyline>'+
    '<polyline points="'+line(pts,'pv')+'" fill="none" stroke="#2563eb" stroke-width="2"><title>Planned value</title></polyline>'+
    '<polyline points="'+line(pts,'ev')+'" fill="none" stroke="#16a34a" stroke-width="2"><title>Earned value</title></polyline>'+
    '<polyline points="'+line(pts,'ac')+'" fill="none" stroke="#dc2626" stroke-width="2"><title>Actual cost</title></polyline>'+
    '<line x1="'+X(_pmToday())+'" x2="'+X(_pmToday())+'" y1="'+pt+'" y2="'+(H-pb)+'" stroke="var(--t3)" stroke-dasharray="2 3"/>'+
    '<text x="'+pl+'" y="'+(H-8)+'" font-size="10" fill="var(--t3)">'+_pmDate(start)+'</text><text x="'+(W-pr)+'" y="'+(H-8)+'" font-size="10" fill="var(--t3)" text-anchor="end">'+_pmDate(fin)+'</text>'+
    '</svg><div class="pm-muted" style="display:flex;gap:14px;flex-wrap:wrap"><span><b style="color:var(--ach)">━</b> Planned value</span><span><b style="color:var(--ok)">━</b> Earned value</span><span><b style="color:var(--red)">━</b> Actual cost</span><span><b style="color:var(--t3)">┅</b> Budget line</span><span>A point is saved each week, so the curves fill in over time.</span></div>';
}
function pmTab_budget(key){
  var ev=pmEvm(key),lines=pmRecs('budgetline',key),costs=pmRecs('cost',key).slice().sort(function(a,b){return String((b.data||{}).date||'').localeCompare(String((a.data||{}).date||''));});
  var html='<div class="pm-bar"><button class="btn btn-p" onclick="pmBudgetLineDialog(\''+_pmJ(key)+'\')">＋ Budget line</button><button class="btn btn-s" onclick="pmCostDialog(\''+_pmJ(key)+'\')">＋ Actual cost</button><span class="sp"></span><button class="btn btn-s" onclick="pmBudgetExport(\''+_pmJ(key)+'\')">Excel</button></div>';
  var pr=pmProject(key);
  if(pr&&pr.source==='atlas'){var p=pr.rec;var clins=(p.clins||[]);html+='<div class="pm-card" style="margin-bottom:12px"><div class="pm-h">'+_pmIcon('map',15)+' From Atlas (read-only)</div><div class="pm-kpis" style="margin:0">'+
    '<div class="pm-kpi"><b>'+_pmMoney(p.revenue)+'</b><span>Revenue</span></div>'+(p.targetRevenue?'<div class="pm-kpi"><b>'+_pmMoney(p.targetRevenue)+'</b><span>Target revenue</span></div>':'')+(p.potential?'<div class="pm-kpi"><b>'+_pmE(p.potential)+'</b><span>Potential</span></div>':'')+
    '<div class="pm-kpi"><b>'+_pmMoney(_pmAtlasTeamCost(p.id))+'</b><span>Team cost / month (Atlas plan)</span></div></div>'+(clins.length?'<table class="pm-table" style="margin-top:8px"><thead><tr><th>CLIN</th><th>Title</th><th>Revenue</th></tr></thead><tbody>'+clins.map(function(c){return '<tr><td>'+_pmE(c.number)+'</td><td>'+_pmE(c.title)+'</td><td>'+_pmMoney(c.revenue)+'</td></tr>';}).join('')+'</tbody></table>':'')+'</div>';}
  if(!ev||(!ev.bac&&!ev.ac))return html+'<div class="pm-card pm-empty"><b>No budget yet</b>Add budget lines (planned spend by category) and log actual costs. LevelUp then works out earned value: are you getting the work you are paying for (CPI), and are you on schedule (SPI)?'+(pmSettings(key).laborFromTime?'':'<br><br>Tip: Settings → “Count my tracked time as labor” turns your timer into labor cost.')+'</div>';
  _pmEvmSnap(key,ev);
  var k=function(v,l,c,t){return '<div class="pm-kpi" title="'+_pmE(t||'')+'"><b'+(c?' style="color:'+c+'"':'')+'>'+v+'</b><span>'+l+'</span></div>';};
  var good=function(x){return x==null?null:x>=1?'#16a34a':x>=0.9?'#d97706':'#dc2626';};
  html+='<div class="pm-kpis">'+k(_pmMoney(ev.bac),'Budget at completion',null,'Budget lines'+(ev.crCost?' + '+_pmMoney(ev.crCost)+' approved changes':''))+k(_pmMoney(ev.pv),'Planned value','','What should have been earned by today ('+Math.round(ev.planned*100)+'% of the plan)')+
    k(_pmMoney(ev.ev),'Earned value','','Value of work actually done ('+Math.round(ev.earned*100)+'% complete)')+k(_pmMoney(ev.ac),'Actual cost','','Costs logged'+(ev.labor.cost?' + '+_pmMoney(ev.labor.cost)+' labor from '+Math.round(ev.labor.hours)+'h tracked':''))+
    k(ev.cpi!=null?ev.cpi.toFixed(2):'—','CPI',good(ev.cpi),'Earned ÷ actual. Below 1 = over budget for the work done')+k(ev.spi!=null?ev.spi.toFixed(2):'—','SPI',good(ev.spi),'Earned ÷ planned. Below 1 = behind schedule')+
    k(ev.eac!=null?_pmMoney(ev.eac):'—','Estimate at completion',ev.eac!=null&&ev.eac>ev.bac?'#dc2626':null,ev.eac!=null?'Budget ÷ CPI':'Shown once a cost is logged')+k(ev.vac!=null?_pmMoney(ev.vac):'—','Variance at completion',ev.vac==null?null:ev.vac<0?'#dc2626':'#16a34a','Budget − estimate at completion')+'</div>'+
    (ev.hasBaseline?'':'<div class="pm-muted" style="margin:-4px 0 10px;font-size:12px">No baseline yet — planned value follows the current plan, so SPI stays near 1. Save a baseline on the Schedule tab to measure slip.</div>');
  html+=_pmEvmMore(key,ev);
  html+='<div class="pm-card" style="margin-bottom:12px"><div class="pm-h">'+_pmIcon('activity',15)+' Earned value over time</div>'+_pmSCurve(key,ev)+'</div>';
  var byCat={};lines.forEach(function(r){var d=r.data||{};var c=d.category||'Other';(byCat[c]=byCat[c]||{plan:0,act:0}).plan+=Number(d.amount)||0;});
  costs.forEach(function(r){var d=r.data||{};var c=d.category||'Other';(byCat[c]=byCat[c]||{plan:0,act:0}).act+=Number(d.amount)||0;});
  if(ev.labor.cost)(byCat.Labor=byCat.Labor||{plan:0,act:0}).act+=ev.labor.cost;
  html+='<div class="pm-grid2"><div class="pm-card pm-scroll" style="padding:0"><div class="pm-h" style="padding:12px 14px 0">By category</div><table class="pm-table"><thead><tr><th>Category</th><th>Planned</th><th>Actual</th><th>Left</th></tr></thead><tbody>'+Object.keys(byCat).sort().map(function(c){var x=byCat[c];return '<tr><td>'+_pmE(c)+'</td><td>'+_pmMoney(x.plan)+'</td><td>'+_pmMoney(x.act)+'</td><td style="color:'+(x.plan-x.act<0?'#dc2626':'inherit')+'">'+_pmMoney(x.plan-x.act)+'</td></tr>';}).join('')+'</tbody></table></div>'+
    '<div class="pm-card pm-scroll" style="padding:0"><div class="pm-h" style="padding:12px 14px 0">Budget lines</div>'+(lines.length?'<table class="pm-table"><thead><tr><th>Line</th><th>Category</th><th>WBS element</th><th>Amount</th></tr></thead><tbody>'+lines.map(function(r){var d=r.data||{};return '<tr class="clk" onclick="pmBudgetLineDialog(\''+_pmJ(key)+'\','+r.id+')"><td>'+_pmE(r.title)+pmChangedBy(r)+(d.reserve?' '+_pmPill('reserve','#7c3aed'):'')+'</td><td>'+_pmE(d.category||'')+'</td><td class="pm-muted">'+_pmE(_pmWbsElName(key,d.wbsKey))+'</td><td>'+_pmMoney(d.amount)+'</td></tr>';}).join('')+'</tbody></table>':'<div class="pm-empty" style="padding:14px">No lines yet.</div>')+'</div></div>';
  html+='<div class="pm-card pm-scroll" style="margin-top:12px;padding:0"><div class="pm-h" style="padding:12px 14px 0">Actual costs</div>'+(costs.length?'<table class="pm-table"><thead><tr><th>Date</th><th>What</th><th>Category</th><th>Amount</th></tr></thead><tbody>'+costs.map(function(r){var d=r.data||{};return '<tr class="clk" onclick="pmCostDialog(\''+_pmJ(key)+'\','+r.id+')"><td class="pm-muted">'+_pmDate(d.date)+'</td><td>'+_pmE(r.title)+pmChangedBy(r)+'</td><td>'+_pmE(d.category||'')+'</td><td>'+_pmMoney(d.amount)+'</td></tr>';}).join('')+'</tbody></table>':'<div class="pm-empty" style="padding:14px">No costs logged yet.</div>')+'</div>';
  return html;
}
/** WBS element picker for budget lines and costs (only when the project has a WBS). */
function _pmWbsElRow(key,id,cur,hint){
  var c=pmCpm(key);if(c.mode!=='wbs')return '';
  var codes=pmWbsCodes(key);
  return '<div class="pm-row"><label for="'+id+'">WBS element</label><select class="inp" id="'+id+'"><option value="">— whole project —</option>'+c.nodes.map(function(n){var lk=n.rec&&n.rec._lk;
    return '<option value="'+_pmE(n.key)+'"'+(n.key===cur?' selected':'')+'>'+'  '.repeat(n.depth)+_pmE((codes[lk]?codes[lk]+' ':'')+n.name)+'</option>';}).join('')+'</select></div>'+
    (hint?'<div class="pm-muted" style="font-size:12px;margin:-4px 0 8px">'+_pmE(hint)+'</div>':'');
}
function _pmWbsElName(key,wk){if(!wk)return '';var n=pmCpm(key).nodes.find(function(x){return x.key===wk;});return n?n.name:'(removed row)';}
/** The rest of earned value: variances, the three estimates at completion,
 *  earned schedule, management reserve, and cost performance per control account. */
function _pmEvmMore(key,ev){
  var f2=function(x){return x==null?'—':x.toFixed(2);},m=function(x){return x==null?'—':_pmMoney(x);};
  var col=function(x,good){return x==null?'':' style="color:'+(good?'#16a34a':'#dc2626')+'"';};
  var html='<div class="pm-grid2" style="margin-bottom:12px"><div class="pm-card"><div class="pm-h">'+_pmIcon('target',15)+' Variances and forecasts</div><table class="pm-table"><tbody>'+
    '<tr><td>Cost variance (EV − AC)</td><td'+col(ev.ac?ev.cv:null,ev.cv>=0)+'>'+(ev.ac?m(ev.cv):'—')+'</td></tr>'+
    '<tr><td>Schedule variance (EV − PV)</td><td'+col(ev.sv,ev.sv>=0)+'>'+m(ev.sv)+'</td></tr>'+
    '<tr><td title="Budget ÷ CPI — if cost efficiency stays as it is">EAC — at current cost efficiency</td><td>'+m(ev.eac)+'</td></tr>'+
    '<tr><td title="AC + remaining work ÷ (CPI × SPI) — if cost AND schedule pressure continue">EAC — cost and schedule pressure</td><td>'+m(ev.eacComp)+'</td></tr>'+
    '<tr><td title="AC + remaining work at the planned rate — if the overrun so far was a one-off">EAC — rest at plan</td><td>'+m(ev.eacPlan)+'</td></tr>'+
    '<tr><td title="Cost efficiency the remaining work needs to finish on budget">TCPI to budget</td><td'+(ev.tcpi!=null&&ev.tcpi>1.1?' style="color:var(--red)"':'')+'>'+f2(ev.tcpi)+'</td></tr>'+
    '<tr><td title="Cost efficiency the remaining work needs to hit the CPI-based estimate">TCPI to EAC</td><td>'+f2(ev.tcpiEac)+'</td></tr>'+
    '</tbody></table></div><div class="pm-card"><div class="pm-h">'+_pmIcon('clock',15)+' Earned schedule</div><table class="pm-table"><tbody>'+
    '<tr><td title="Work days from the start until the plan had earned what has been earned now">Earned schedule</td><td>'+(ev.es!=null?(Math.round(ev.es*10)/10)+' of '+ev.at+' work days':'—')+'</td></tr>'+
    '<tr><td title="Earned schedule ÷ actual time. Unlike SPI it does not drift back to 1 near the end">SPI(t)</td><td'+(ev.spiT!=null?' style="color:'+(ev.spiT>=1?'#16a34a':ev.spiT>=0.9?'#d97706':'#dc2626')+'"':'')+'>'+f2(ev.spiT)+'</td></tr>'+
    '<tr><td>Planned finish'+(ev.hasBaseline?' (baseline)':'')+'</td><td>'+_pmDate(ev.planFinish)+'</td></tr>'+
    '<tr><td title="Planned duration ÷ SPI(t)">Forecast finish at this pace</td><td'+(ev.forecastFinish&&ev.forecastFinish>ev.planFinish?' style="color:var(--red)"':'')+'>'+(ev.forecastFinish?_pmDate(ev.forecastFinish):'—')+'</td></tr>'+
    '<tr><td>Management reserve</td><td>'+m(ev.mr)+'</td></tr>'+
    '<tr><td title="Plan (incl. approved changes) + management reserve">Contract budget base</td><td>'+m(ev.cbb)+'</td></tr>'+
    '</tbody></table></div></div>';
  if(ev.cas&&ev.cas.length){
    var row=function(a){return '<tr><td>'+_pmE(a.name)+'</td><td>'+m(a.bac)+'</td><td>'+m(a.pv)+'</td><td>'+m(a.ev)+'</td><td>'+m(a.ac)+'</td><td'+col(a.ac?a.cv:null,a.cv>=0)+'>'+(a.ac?m(a.cv):'—')+'</td><td'+col(a.sv,a.sv>=0)+'>'+m(a.sv)+'</td><td>'+f2(a.cpi)+'</td><td>'+f2(a.spi)+'</td><td>'+m(a.eac)+'</td></tr>';};
    var tot={name:'Total',bac:ev.bac,pv:ev.pv,ev:ev.ev,ac:ev.ac,cv:ev.cv,sv:ev.sv,cpi:ev.cpi,spi:ev.spi,eac:ev.eac};
    html+='<div class="pm-card pm-scroll" style="padding:0;margin-bottom:12px"><div class="pm-h" style="padding:12px 14px 0">Cost performance by control account</div><table class="pm-table"><thead><tr><th>WBS element</th><th>Budget</th><th>PV</th><th>EV</th><th>AC</th><th>CV</th><th>SV</th><th>CPI</th><th>SPI</th><th>EAC</th></tr></thead><tbody>'+
      ev.cas.map(row).join('')+((ev.unassigned||ev.unassignedAc)?row({name:'Not on a WBS element'+(ev.crCost?' (incl. approved changes)':''),bac:ev.unassigned,pv:ev.pv-ev.cas.reduce(function(s,a){return s+a.pv;},0),ev:ev.ev-ev.cas.reduce(function(s,a){return s+a.ev;},0),ac:ev.unassignedAc,
        cv:(ev.ev-ev.cas.reduce(function(s,a){return s+a.ev;},0))-ev.unassignedAc,sv:(ev.ev-ev.cas.reduce(function(s,a){return s+a.ev;},0))-(ev.pv-ev.cas.reduce(function(s,a){return s+a.pv;},0)),cpi:null,spi:null,eac:null}):'')+
      '</tbody><tfoot><tr style="font-weight:700">'+row(tot).replace(/^<tr>|<\/tr>$/g,'')+'</tr></tfoot></table></div>';
  } else if(pmCpm(key).mode==='wbs')html+='<div class="pm-muted" style="font-size:12px;margin:-4px 0 12px">Put budget lines on WBS elements (edit a line) to see cost performance per control account.</div>';
  return html;
}
function _pmAtlasTeamCost(aid){
  var a=_pmAtlas();var sum=0;((a&&a.departments)||[]).forEach(function(dep){(dep.members||[]).forEach(function(m){var on=(m.projects||[]).map(function(x){return typeof x==='string'?{id:x}:x;}).find(function(x){return String(x.id)===String(aid);});if(on)sum+=(Number(m.cost)||0)*((Number(on.pct)||100)/100);});});
  return sum;
}
function pmBudgetLineDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};
  pmModal('<h3>'+_pmIcon('target',18)+' Budget line<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label>Line</label><input class="inp" id="pmb-t" value="'+_pmE(r?r.title:'')+'" placeholder="e.g. Developer hours, AWS hosting"></div>'+
    '<div class="pm-row"><label>Category</label><select class="inp" id="pmb-c">'+PM_COST_CATS.map(function(c){return '<option'+(c===(d.category||'Labor')?' selected':'')+'>'+c+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>Planned amount ($)</label><input class="inp" type="number" id="pmb-a" value="'+_pmE(d.amount||'')+'"></div>'+
    _pmWbsElRow(key,'pmb-w',d.wbsKey,'Budget on a WBS element makes it a control account: its planned and earned value come from that part of the schedule.')+
    '<div class="pm-row"><label for="pmb-mr">Management reserve</label><input type="checkbox" id="pmb-mr" '+(d.reserve?'checked':'')+'><span class="pm-muted" style="font-size:12px">Held back for unknowns — not part of the plan earned value is measured against</span></div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Budget line deleted\')">Delete</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmb-save">Save</button></div>');
  document.getElementById('pmb-save').onclick=function(){var t=document.getElementById('pmb-t').value.trim();if(!t)return;var rec=r||pmNew('budgetline',key,{data:{}});rec.title=t;var w=document.getElementById('pmb-w');
    rec.data=Object.assign({},rec.data,{category:document.getElementById('pmb-c').value,amount:Number(document.getElementById('pmb-a').value)||0,reserve:document.getElementById('pmb-mr').checked,wbsKey:w?(w.value||null):(rec.data||{}).wbsKey||null});pmCloseModal(true);pmPut(rec);pmRender();};
}
function pmCostDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};
  pmModal('<h3>'+_pmIcon('target',18)+' Actual cost<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label>What</label><input class="inp" id="pmk-t" value="'+_pmE(r?r.title:'')+'" placeholder="e.g. Invoice #1042 — subcontractor"></div>'+
    '<div class="pm-row"><label>Date</label><input class="inp" type="date" id="pmk-d" value="'+_pmE(d.date||_pmToday())+'"></div>'+
    '<div class="pm-row"><label>Category</label><select class="inp" id="pmk-c">'+PM_COST_CATS.map(function(c){return '<option'+(c===(d.category||'Other')?' selected':'')+'>'+c+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>Amount ($)</label><input class="inp" type="number" id="pmk-a" value="'+_pmE(d.amount||'')+'"></div>'+
    _pmWbsElRow(key,'pmk-w',d.wbsKey,'Charge it to a WBS element to see cost performance per control account.')+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Cost deleted\')">Delete</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmk-save">Save</button></div>');
  document.getElementById('pmk-save').onclick=function(){var t=document.getElementById('pmk-t').value.trim();if(!t)return;var rec=r||pmNew('cost',key,{data:{}});rec.title=t;var w=document.getElementById('pmk-w');
    rec.data=Object.assign({},rec.data,{date:document.getElementById('pmk-d').value,category:document.getElementById('pmk-c').value,amount:Number(document.getElementById('pmk-a').value)||0,wbsKey:w?(w.value||null):(rec.data||{}).wbsKey||null});pmCloseModal(true);pmPut(rec);pmRender();};
}
// ═══ CONTRACT (build -252) ══════════════════════════════════════════════════
// The commercial layer over the plan: one `contract` record per project
// (number, customer, type, period of performance, ceiling, funded, fee, CO /
// COR), `clin` lines, `invoice`s and `deliverable`s (CDRLs — one-off or
// recurring; submitting a recurring one moves it to the next due date and
// keeps the history). pmContractHealth() turns that plus earned value into
// the numbers and warnings the tab, the Overview and status reports use.
var PM_CONTRACT_TYPES=['Firm fixed price (FFP)','Time and materials (T&M)','Labor hour (LH)','Cost plus fixed fee (CPFF)','Cost plus incentive fee (CPIF)','Cost plus award fee (CPAF)','IDIQ task order','Grant / cooperative agreement','Commercial / other'];
var PM_DLV_FREQ={once:'One time',monthly:'Monthly',quarterly:'Quarterly',annual:'Yearly'};
function pmContract(key){return pmRecs('contract',key).slice().sort(function(a,b){return (a.id||0)-(b.id||0);})[0]||null;}
function _pmNextDue(ymd,freq){var m={monthly:1,quarterly:3,annual:12}[freq];if(!m||!_pmIsYmd(ymd))return null;var d=new Date(ymd+'T12:00:00'),day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()+m);
  var last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();d.setDate(Math.min(day,last));return _pmYmd(d);}
function pmContractHealth(key){
  var k=pmContract(key);if(!k)return null;var d=k.data||{},today=_pmToday(),ev=pmEvm(key)||{bac:0,ac:0,ev:0,pv:0};
  var clins=pmRecs('clin',key),inv=pmRecs('invoice',key),dlv=pmRecs('deliverable',key);
  var ceiling=Number(d.ceiling)||clins.reduce(function(s,r){return s+(Number((r.data||{}).ceiling)||0);},0);
  var funded=Number(d.funded)||clins.reduce(function(s,r){return s+(Number((r.data||{}).funded)||0);},0);
  var spent=ev.ac||0;
  // burn = dated costs over the last 90 days (else everything since the first cost), per 30 days
  var costs=pmRecs('cost',key).map(function(r){return {d:(r.data||{}).date,a:Number((r.data||{}).amount)||0};}).filter(function(x){return _pmIsYmd(x.d)&&x.d<=today;});
  var since=_pmAddDays(today,-90),recent=costs.filter(function(x){return x.d>since;});
  var first=costs.map(function(x){return x.d;}).sort()[0];
  var burn=recent.length?recent.reduce(function(s,x){return s+x.a;},0)/3:(first?costs.reduce(function(s,x){return s+x.a;},0)/Math.max(1,_pmDays(first,today)/30):0);
  var left=funded-spent,runout=burn>0&&funded?_pmAddDays(today,Math.max(0,Math.floor(left/burn*30))):null;
  var billed=inv.filter(function(r){return r.status==='submitted'||r.status==='paid';}).reduce(function(s,r){return s+(Number((r.data||{}).amount)||0);},0);
  var paid=inv.filter(function(r){return r.status==='paid';}).reduce(function(s,r){return s+(Number((r.data||{}).amount)||0);},0);
  var unpaidOld=inv.filter(function(r){var x=r.data||{};return r.status==='submitted'&&_pmIsYmd(x.date)&&_pmDays(x.date,today)>30;});
  var open=dlv.filter(function(r){return r.status!=='accepted'||((r.data||{}).freq&&(r.data||{}).freq!=='once');});
  var overdue=open.filter(function(r){var x=r.data||{};return _pmIsYmd(x.due)&&x.due<today&&r.status!=='submitted';});
  var soon=open.filter(function(r){var x=r.data||{};return _pmIsYmd(x.due)&&x.due>=today&&x.due<=_pmAddDays(today,30);});
  var pop0=_pmIsYmd(d.popStart)?d.popStart:null,pop1=_pmIsYmd(d.popEnd)?d.popEnd:null;
  var popPct=pop0&&pop1&&pop1>pop0?Math.max(0,Math.min(100,Math.round(_pmDays(pop0,today)/_pmDays(pop0,pop1)*100))):null;
  var warn=[];
  if(funded&&spent>funded)warn.push({sev:'red',text:'Spending ('+_pmMoney(spent)+') is past the funded amount ('+_pmMoney(funded)+')'});
  else if(runout&&pop1&&runout<pop1)warn.push({sev:'red',text:'At the current burn ('+_pmMoney(burn)+' a month) funding runs out '+_pmDate(runout)+' — before the period of performance ends '+_pmDate(pop1)});
  if(ev.eac!=null&&funded&&ev.eac>funded)warn.push({sev:ev.eac>ceiling&&ceiling?'red':'amber',text:'Forecast at completion '+_pmMoney(ev.eac)+' needs '+_pmMoney(ev.eac-funded)+' more funding'+(ceiling&&ev.eac>ceiling?' and is over the '+_pmMoney(ceiling)+' ceiling':'')});
  if(pop1&&pop1<today&&ev.earned<1)warn.push({sev:'red',text:'The period of performance ended '+_pmDate(pop1)+' with the work '+Math.round((ev.earned||0)*100)+'% done'});
  else if(pop1&&_pmDays(today,pop1)<=60&&_pmDays(today,pop1)>=0&&(ev.earned||0)<0.9)warn.push({sev:'amber',text:'The period of performance ends '+_pmDate(pop1)+' ('+_pmDays(today,pop1)+' days) with the work '+Math.round((ev.earned||0)*100)+'% done'});
  if(overdue.length)warn.push({sev:'red',text:overdue.length+' deliverable'+(overdue.length===1?' is':'s are')+' overdue: '+overdue.slice(0,4).map(function(r){return r.title;}).join(', ')});
  if(unpaidOld.length)warn.push({sev:'amber',text:unpaidOld.length+' invoice'+(unpaidOld.length===1?'':'s')+' unpaid after 30 days'});
  return {rec:k,d:d,ceiling:ceiling,funded:funded,spent:spent,left:left,burn:burn,runout:runout,billed:billed,paid:paid,unbilled:Math.max(0,(ev.ev||0)-billed),outstanding:billed-paid,
    pop0:pop0,pop1:pop1,popPct:popPct,earnedPct:Math.round((ev.earned||0)*100),overdue:overdue,soon:soon,warn:warn,clins:clins,inv:inv,dlv:dlv,ev:ev};
}
function pmTab_contract(key){
  var K=_pmJ(key),H=pmContractHealth(key),pr=pmProject(key);
  var html='<div class="pm-bar"><button class="btn btn-p" onclick="pmContractDialog(\''+K+'\')">'+(H?'Edit contract':'＋ Set up the contract')+'</button>'+(H?'<button class="btn btn-s" onclick="pmClinDialog(\''+K+'\')">＋ CLIN</button><button class="btn btn-s" onclick="pmInvoiceDialog(\''+K+'\')">＋ Invoice</button><button class="btn btn-s" onclick="pmDeliverableDialog(\''+K+'\')">＋ Deliverable</button><span class="sp"></span><button class="btn btn-s" onclick="pmContractExport(\''+K+'\')">Excel</button>':'')+'</div>';
  if(pr&&pr.source==='atlas'&&(pr.rec.clins||[]).length)html+='<div class="pm-muted" style="font-size:12px;margin-bottom:8px">Atlas lists '+pr.rec.clins.length+' CLIN'+(pr.rec.clins.length===1?'':'s')+' for this project (Budget tab). Add them here to track funding and billing per CLIN.</div>';
  if(!H)return html+'<div class="pm-card pm-empty"><b>No contract yet</b>Record the contract number, customer, type, period of performance, ceiling and funding. LevelUp then warns you when funding will run out before the work is done, tracks invoices against earned value, and keeps deliverables (CDRLs) on time.</div>';
  var d=H.d,k=function(v,l,c,t){return '<div class="pm-kpi" title="'+_pmE(t||'')+'"><b'+(c?' style="color:'+c+'"':'')+'>'+v+'</b><span>'+l+'</span></div>';};
  html+='<div class="pm-card" style="margin-bottom:12px"><div style="display:flex;flex-wrap:wrap;gap:6px 18px;align-items:baseline"><b style="font-size:15px">'+_pmE(H.rec.title||'Contract')+'</b>'+pmChangedBy(H.rec)+(d.number?'<span class="pm-muted">'+_pmE(d.number)+'</span>':'')+(d.type?_pmPill(d.type,'#0891b2'):'')+(d.customer?'<span>'+_pmE(d.customer)+'</span>':'')+
    (H.pop0||H.pop1?'<span class="pm-muted">Period of performance '+_pmDate(H.pop0)+' → '+_pmDate(H.pop1)+'</span>':'')+(d.co?'<span class="pm-muted">CO '+_pmE(d.co)+'</span>':'')+(d.cor?'<span class="pm-muted">COR '+_pmE(d.cor)+'</span>':'')+'</div>'+
    (H.popPct!=null?'<div style="margin-top:10px;font-size:12px"><div style="display:flex;justify-content:space-between"><span>Time used '+H.popPct+'%</span><span>Work done '+H.earnedPct+'%</span></div><div style="position:relative;height:8px;background:var(--s2);border-radius:4px;margin-top:3px"><div style="position:absolute;left:0;top:0;bottom:0;width:'+H.popPct+'%;background:#94a3b8;border-radius:4px"></div><div style="position:absolute;left:0;top:2px;height:4px;width:'+H.earnedPct+'%;background:'+(H.earnedPct+5<H.popPct?'#dc2626':'#16a34a')+';border-radius:4px"></div></div></div>':'')+'</div>';
  if(H.warn.length)html+='<div class="pm-card" style="margin-bottom:12px;border-left:3px solid #dc2626">'+H.warn.map(function(w){return '<div style="font-size:13px;margin:3px 0;color:'+(w.sev==='red'?'#dc2626':'#d97706')+'">⚠ '+_pmE(w.text)+'</div>';}).join('')+'</div>';
  html+='<div class="pm-kpis">'+k(_pmMoney(H.ceiling),'Ceiling')+k(_pmMoney(H.funded),'Funded',null,H.ceiling?Math.round(H.funded/H.ceiling*100)+'% of the ceiling':'')+k(_pmMoney(H.spent),'Spent','',  'Actual cost on the Budget tab')+
    k(_pmMoney(H.left),'Funds left',H.left<0?'#dc2626':null)+k(H.burn?_pmMoney(H.burn):'—','Burn / month','','Dated costs over the last 90 days')+k(H.runout?_pmDate(H.runout):'—','Funds run out',H.runout&&H.pop1&&H.runout<H.pop1?'#dc2626':null,'At the current burn')+
    k(_pmMoney(H.billed),'Billed'+(H.outstanding>0?' · '+_pmMoney(H.outstanding)+' unpaid':''),H.outstanding>0&&H.inv.some(function(r){return r.status==='submitted'&&_pmDays((r.data||{}).date||_pmToday(),_pmToday())>30;})?'#d97706':null,'Invoices submitted or paid')+k(_pmMoney(H.unbilled),'Earned, not billed','','Earned value minus what has been invoiced')+'</div>';
  // deliverables
  var dl=H.dlv.slice().sort(function(a,b){return String((a.data||{}).due||'9999').localeCompare(String((b.data||{}).due||'9999'));});
  var dPill=function(r){var x=r.data||{},st=r.status||'pending';var late=_pmIsYmd(x.due)&&x.due<_pmToday()&&st!=='submitted'&&(st!=='accepted'||(x.freq&&x.freq!=='once'));return late?_pmPill('overdue','#dc2626'):_pmPill(st,{pending:'#64748b',submitted:'#d97706',accepted:'#16a34a',rejected:'#dc2626'}[st]||'#64748b');};
  html+='<div class="pm-card pm-scroll" style="padding:0;margin-bottom:12px"><div class="pm-h" style="padding:12px 14px 0">Deliverables (CDRLs)</div>'+(dl.length?'<table class="pm-table"><thead><tr><th>CDRL</th><th>Deliverable</th><th>Due</th><th>How often</th><th>Status</th><th></th></tr></thead><tbody>'+dl.map(function(r){var x=r.data||{};
    return '<tr><td class="pm-muted">'+_pmE(x.cdrl||'')+'</td><td class="clk" onclick="pmDeliverableDialog(\''+K+'\','+r.id+')"><b>'+_pmE(r.title)+'</b>'+pmChangedBy(r)+((x.history||[]).length?'<div class="pm-muted" style="font-size:11.5px">Last submitted '+_pmDate(x.history[x.history.length-1].submitted)+'</div>':'')+'</td><td>'+_pmDate(x.due)+'</td><td class="pm-muted">'+_pmE(PM_DLV_FREQ[x.freq||'once'])+'</td><td>'+dPill(r)+'</td>'+
      '<td style="white-space:nowrap">'+(r.status!=='submitted'&&!(r.status==='accepted'&&(x.freq||'once')==='once')?'<button class="btn btn-s" style="height:26px" onclick="pmDeliverableSubmit('+r.id+')">Submitted</button>':'')+(r.status==='submitted'?'<button class="btn btn-s" style="height:26px" onclick="pmDeliverableSet('+r.id+',\'accepted\')">Accepted</button><button class="btn btn-s" style="height:26px" onclick="pmDeliverableSet('+r.id+',\'rejected\')">Rejected</button>':'')+'</td></tr>';}).join('')+'</tbody></table>':'<div class="pm-empty" style="padding:14px">No deliverables yet.</div>')+'</div>';
  // CLINs + invoices
  html+='<div class="pm-grid2"><div class="pm-card pm-scroll" style="padding:0"><div class="pm-h" style="padding:12px 14px 0">CLINs</div>'+(H.clins.length?'<table class="pm-table"><thead><tr><th>CLIN</th><th>Title</th><th>Type</th><th>Ceiling</th><th>Funded</th><th>Billed</th></tr></thead><tbody>'+H.clins.map(function(r){var x=r.data||{};var b=H.inv.filter(function(i){return (i.data||{}).clin===String(r.id)&&(i.status==='submitted'||i.status==='paid');}).reduce(function(s,i){return s+(Number((i.data||{}).amount)||0);},0);
      return '<tr class="clk" onclick="pmClinDialog(\''+K+'\','+r.id+')"><td>'+_pmE(x.number||'')+'</td><td>'+_pmE(r.title)+pmChangedBy(r)+'</td><td class="pm-muted">'+_pmE(x.type||'')+'</td><td>'+_pmMoney(x.ceiling)+'</td><td>'+_pmMoney(x.funded)+'</td><td'+(Number(x.funded)&&b>Number(x.funded)?' style="color:var(--red)"':'')+'>'+_pmMoney(b)+'</td></tr>';}).join('')+'</tbody></table>':'<div class="pm-empty" style="padding:14px">No CLINs — optional; the contract’s own ceiling and funding are used.</div>')+'</div>'+
    '<div class="pm-card pm-scroll" style="padding:0"><div class="pm-h" style="padding:12px 14px 0">Invoices</div>'+(H.inv.length?'<table class="pm-table"><thead><tr><th>Invoice</th><th>Date</th><th>Amount</th><th>Status</th></tr></thead><tbody>'+H.inv.slice().sort(function(a,b){return String((b.data||{}).date||'').localeCompare(String((a.data||{}).date||''));}).map(function(r){var x=r.data||{};
      return '<tr class="clk" onclick="pmInvoiceDialog(\''+K+'\','+r.id+')"><td>'+_pmE(r.title)+pmChangedBy(r)+'</td><td class="pm-muted">'+_pmDate(x.date)+'</td><td>'+_pmMoney(x.amount)+'</td><td>'+_pmPill(r.status||'draft',{draft:'#64748b',submitted:'#d97706',paid:'#16a34a'}[r.status||'draft']||'#64748b')+'</td></tr>';}).join('')+'</tbody></table>':'<div class="pm-empty" style="padding:14px">No invoices yet.</div>')+'</div></div>';
  if(d.notes)html+='<div class="pm-card" style="margin-top:12px;font-size:13px;white-space:pre-wrap">'+_pmE(d.notes)+'</div>';
  return html;
}
function pmContractDialog(key){
  var r=pmContract(key),d=r?(r.data||{}):{};
  var row=function(l,id,v,type){return '<div class="pm-row"><label for="'+id+'">'+l+'</label><input class="inp" id="'+id+'"'+(type?' type="'+type+'"':'')+' value="'+_pmE(v==null?'':String(v))+'"></div>';};
  pmModal('<h3>'+_pmIcon('shield',18)+' Contract<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    row('Contract name','pmct-t',r?r.title:_pmProjName(key))+row('Contract number','pmct-no',d.number)+row('Customer / agency','pmct-cu',d.customer)+
    '<div class="pm-row"><label for="pmct-ty">Type</label><select class="inp" id="pmct-ty"><option value="">—</option>'+PM_CONTRACT_TYPES.map(function(t){return '<option'+(t===d.type?' selected':'')+'>'+_pmE(t)+'</option>';}).join('')+'</select></div>'+
    row('Period of performance — start','pmct-p0',d.popStart,'date')+row('Period of performance — end','pmct-p1',d.popEnd,'date')+
    row('Ceiling ($)','pmct-ce',d.ceiling,'number')+row('Funded so far ($)','pmct-fu',d.funded,'number')+row('Fee (%)','pmct-fee',d.fee,'number')+
    row('Contracting officer (CO)','pmct-co',d.co)+row('COR / customer PM','pmct-cor',d.cor)+
    '<div class="pm-row" style="align-items:start"><label for="pmct-n">Notes</label><textarea class="inp" id="pmct-n" rows="3">'+_pmE(d.notes||'')+'</textarea></div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Contract deleted\')">Delete</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmct-save">Save</button></div>',true);
  document.getElementById('pmct-save').onclick=function(){var v=function(x){return document.getElementById(x).value;};var n=function(x){var y=v(x);return y===''?null:Number(y)||0;};
    var rec=r||pmNew('contract',key,{data:{}});rec.title=v('pmct-t').trim()||'Contract';
    rec.data=Object.assign({},rec.data,{number:v('pmct-no').trim(),customer:v('pmct-cu').trim(),type:v('pmct-ty'),popStart:v('pmct-p0')||null,popEnd:v('pmct-p1')||null,ceiling:n('pmct-ce'),funded:n('pmct-fu'),fee:n('pmct-fee'),co:v('pmct-co').trim(),cor:v('pmct-cor').trim(),notes:v('pmct-n')});
    pmCloseModal(true);pmPut(rec);pmRender();};
}
function pmClinDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};
  pmModal('<h3>'+_pmIcon('list',18)+' CLIN<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label for="pmcl-no">CLIN number</label><input class="inp" id="pmcl-no" value="'+_pmE(d.number||'')+'" placeholder="0001"></div>'+
    '<div class="pm-row"><label for="pmcl-t">Title</label><input class="inp" id="pmcl-t" value="'+_pmE(r?r.title:'')+'"></div>'+
    '<div class="pm-row"><label for="pmcl-ty">Type</label><select class="inp" id="pmcl-ty"><option value="">—</option>'+['FFP','T&M','LH','CPFF','CPIF','CPAF','ODC','Option'].map(function(t){return '<option'+(t===d.type?' selected':'')+'>'+_pmE(t)+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label for="pmcl-ce">Ceiling ($)</label><input class="inp" type="number" id="pmcl-ce" value="'+_pmE(d.ceiling==null?'':String(d.ceiling))+'"></div>'+
    '<div class="pm-row"><label for="pmcl-fu">Funded ($)</label><input class="inp" type="number" id="pmcl-fu" value="'+_pmE(d.funded==null?'':String(d.funded))+'"></div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'CLIN deleted\')">Delete</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmcl-save">Save</button></div>');
  document.getElementById('pmcl-save').onclick=function(){var v=function(x){return document.getElementById(x).value;};var t=v('pmcl-t').trim()||('CLIN '+v('pmcl-no'));
    var rec=r||pmNew('clin',key,{data:{}});rec.title=t;rec.data=Object.assign({},rec.data,{number:v('pmcl-no').trim(),type:v('pmcl-ty'),ceiling:Number(v('pmcl-ce'))||0,funded:Number(v('pmcl-fu'))||0});pmCloseModal(true);pmPut(rec);pmRender();};
}
function pmInvoiceDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{},clins=pmRecs('clin',key);
  var n=1+pmRecs('invoice',key).length;
  pmModal('<h3>'+_pmIcon('mail',18)+' Invoice<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label for="pmin-t">Invoice</label><input class="inp" id="pmin-t" value="'+_pmE(r?r.title:'INV-'+String(n).padStart(3,'0'))+'"></div>'+
    '<div class="pm-row"><label for="pmin-d">Date</label><input class="inp" type="date" id="pmin-d" value="'+_pmE(d.date||_pmToday())+'"></div>'+
    '<div class="pm-row"><label for="pmin-a">Amount ($)</label><input class="inp" type="number" id="pmin-a" value="'+_pmE(d.amount==null?'':String(d.amount))+'"></div>'+
    (clins.length?'<div class="pm-row"><label for="pmin-c">CLIN</label><select class="inp" id="pmin-c"><option value="">—</option>'+clins.map(function(c){return '<option value="'+c.id+'"'+(String(c.id)===String(d.clin)?' selected':'')+'>'+_pmE(((c.data||{}).number?c.data.number+' ':'')+c.title)+'</option>';}).join('')+'</select></div>':'')+
    '<div class="pm-row"><label for="pmin-s">Status</label><select class="inp" id="pmin-s">'+['draft','submitted','paid'].map(function(s){return '<option'+(s===(r?r.status||'draft':'draft')?' selected':'')+'>'+s+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label for="pmin-pd">Paid on</label><input class="inp" type="date" id="pmin-pd" value="'+_pmE(d.paidDate||'')+'"></div>'+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Invoice deleted\')">Delete</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmin-save">Save</button></div>');
  document.getElementById('pmin-save').onclick=function(){var v=function(x){var e=document.getElementById(x);return e?e.value:'';};
    var rec=r||pmNew('invoice',key,{data:{}});rec.title=v('pmin-t').trim()||'Invoice';var st=v('pmin-s');rec.status=st;
    rec.data=Object.assign({},rec.data,{date:v('pmin-d')||null,amount:Number(v('pmin-a'))||0,clin:v('pmin-c')||null,paidDate:v('pmin-pd')||(st==='paid'?_pmToday():null)});pmCloseModal(true);pmPut(rec);pmRender();};
}
function pmDeliverableDialog(key,id){
  var r=id?pmRec(id):null,d=r?(r.data||{}):{};
  pmModal('<h3>'+_pmIcon('checkCircle',18)+' Deliverable<button class="x" onclick="pmCloseModal()">×</button></h3>'+pmChangedBy(r,1)+
    '<div class="pm-row"><label for="pmdv-t">Deliverable</label><input class="inp" id="pmdv-t" value="'+_pmE(r?r.title:'')+'" placeholder="e.g. Monthly status report"></div>'+
    '<div class="pm-row"><label for="pmdv-c">CDRL / item no.</label><input class="inp" id="pmdv-c" value="'+_pmE(d.cdrl||'')+'" placeholder="A001"></div>'+
    '<div class="pm-row"><label for="pmdv-d">'+(r?'Next due':'Due')+'</label><input class="inp" type="date" id="pmdv-d" value="'+_pmE(d.due||'')+'"></div>'+
    '<div class="pm-row"><label for="pmdv-f">How often</label><select class="inp" id="pmdv-f">'+Object.keys(PM_DLV_FREQ).map(function(f){return '<option value="'+f+'"'+(f===(d.freq||'once')?' selected':'')+'>'+PM_DLV_FREQ[f]+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label for="pmdv-s">Status</label><select class="inp" id="pmdv-s">'+['pending','submitted','accepted','rejected'].map(function(s){return '<option'+(s===(r?r.status||'pending':'pending')?' selected':'')+'>'+s+'</option>';}).join('')+'</select></div>'+
    ((d.history||[]).length?'<div class="pm-muted" style="font-size:12px;margin:4px 0 8px">History: '+d.history.slice(-6).map(function(h){return 'due '+_pmDate(h.due)+' → sent '+_pmDate(h.submitted);}).join(' · ')+'</div>':'')+
    '<div class="pm-acts">'+(r?'<button class="btn btn-s" style="margin-right:auto;color:var(--red)" onclick="pmCloseModal();pmDel(pmRec(\''+_pmJ(r._lk)+'\'),\'Deliverable deleted\')">Delete</button>':'')+'<button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmdv-save">Save</button></div>');
  document.getElementById('pmdv-save').onclick=function(){var v=function(x){return document.getElementById(x).value;};var t=v('pmdv-t').trim();if(!t)return;
    var rec=r||pmNew('deliverable',key,{data:{}});rec.title=t;rec.status=v('pmdv-s');rec.data=Object.assign({},rec.data,{cdrl:v('pmdv-c').trim(),due:v('pmdv-d')||null,freq:v('pmdv-f')});pmCloseModal(true);pmPut(rec);pmRender();};
}
/** Mark sent. A recurring deliverable logs this round and moves to its next due date. */
function pmDeliverableSubmit(id){
  var r=pmRec(id);if(!r)return;var d=Object.assign({},r.data||{}),today=_pmToday();
  if(d.freq&&d.freq!=='once'&&_pmIsYmd(d.due)){d.history=(d.history||[]).concat([{due:d.due,submitted:today}]).slice(-60);d.due=_pmNextDue(d.due,d.freq);r.status='pending';
    _pmToast('Logged — next one due '+_pmDate(d.due));}
  else{r.status='submitted';d.submitted=today;}
  r.data=d;pmPut(r);pmRender();
}
function pmDeliverableSet(id,st){var r=pmRec(id);if(!r)return;r.status=st;var d=Object.assign({},r.data||{});d[st+'At']=_pmToday();r.data=d;pmPut(r);pmRender();}
async function pmContractExport(key){
  var H=pmContractHealth(key);if(!H)return;var d=H.d;
  await _pmXlsx('Contract - '+_pmProjName(key)+'.xlsx',[
    {name:'Contract',rows:[['Field','Value'],['Contract',H.rec.title],['Number',d.number||''],['Customer',d.customer||''],['Type',d.type||''],['PoP start',d.popStart||''],['PoP end',d.popEnd||''],['Ceiling',H.ceiling],['Funded',H.funded],['Spent',Math.round(H.spent)],['Funds left',Math.round(H.left)],['Burn / month',Math.round(H.burn)],['Funds run out',H.runout||''],['Billed',H.billed],['Paid',H.paid],['Earned, not billed',Math.round(H.unbilled)]].concat(H.warn.map(function(w){return ['Warning',w.text];}))},
    {name:'CLINs',rows:[['CLIN','Title','Type','Ceiling','Funded']].concat(H.clins.map(function(r){var x=r.data||{};return [x.number,r.title,x.type,x.ceiling,x.funded];}))},
    {name:'Invoices',rows:[['Invoice','Date','Amount','Status','Paid on']].concat(H.inv.map(function(r){var x=r.data||{};return [r.title,x.date,x.amount,r.status||'draft',x.paidDate||''];}))},
    {name:'Deliverables',rows:[['CDRL','Deliverable','Due','How often','Status']].concat(H.dlv.map(function(r){var x=r.data||{};return [x.cdrl||'',r.title,x.due||'',PM_DLV_FREQ[x.freq||'once'],r.status||'pending'];}))},
  ]);
}
async function pmBudgetExport(key){
  var ev=pmEvm(key)||{};
  await _pmXlsx('Budget - '+_pmProjName(key)+'.xlsx',[
    {name:'Earned value',rows:[['Measure','Value'],['Budget at completion (BAC)',Math.round(ev.bac||0)],['Planned value (PV)',Math.round(ev.pv||0)],['Earned value (EV)',Math.round(ev.ev||0)],['Actual cost (AC)',Math.round(ev.ac||0)],['CPI',ev.cpi!=null?+ev.cpi.toFixed(3):''],['SPI',ev.spi!=null?+ev.spi.toFixed(3):''],['Estimate at completion (EAC)',Math.round(ev.eac||0)],['Estimate to complete (ETC)',Math.round(ev.etc||0)],['Variance at completion (VAC)',Math.round(ev.vac||0)],['TCPI',ev.tcpi!=null?+ev.tcpi.toFixed(3):'']]},
    {name:'Budget lines',rows:[['Line','Category','Amount']].concat(pmRecs('budgetline',key).map(function(r){var d=r.data||{};return [r.title,d.category,d.amount];}))},
    {name:'Actual costs',rows:[['Date','What','Category','Amount']].concat(pmRecs('cost',key).map(function(r){var d=r.data||{};return [d.date,r.title,d.category,d.amount];}))},
  ]);
}

// ═══ PEOPLE (directory, both sources) ═══════════════════════════════════════
function pmTab_people(){
  var src=pmPeopleSource(),all=pmPeopleAll({allSources:true}),today=_pmToday();
  var dl=pmRecs('delegation').filter(_pmDlgOpen);
  var html='<div class="pm-bar"><span class="pm-muted">Offer people from</span>'+[['both','Both lists'],['separate','Project people list only'],['contacts','My Contacts only']].map(function(o){return '<button class="pm-chip'+(src===o[0]?' on':'')+'" onclick="pmSetSettings(\'\',{peopleSource:\''+o[0]+'\'});pmRender()">'+o[1]+'</button>';}).join('')+
    '<span class="sp"></span><button class="btn btn-p" onclick="pmNewPersonDialog().then(function(){pmRender()})">'+_pmIcon('plus',14,'#fff')+' Add person</button></div>'+
    '<div class="pm-muted" style="margin-bottom:8px">Team members are your LevelUp accounts. The project people list holds people outside LevelUp (clients, contractors) without cluttering Contacts. Contacts are your address book. Rates and weekly capacity feed Resources and Budget.</div>';
  html+='<div class="pm-card pm-scroll" style="padding:0"><table class="pm-table"><thead><tr><th>Name</th><th>From</th><th>Email</th><th>Organisation</th><th>Rate</th><th>Capacity</th><th>Waiting on them</th><th></th></tr></thead><tbody>'+all.map(function(p){
    var mine=dl.filter(function(r){return (r.data||{}).personKey===p.key;}),late=mine.filter(function(r){return _pmDlgLate(r,today);}).length;
    return '<tr><td><b>'+_pmE(p.name)+'</b>'+(p.title?'<div class="pm-muted">'+_pmE(p.title)+'</div>':'')+'</td><td class="pm-muted">'+({member:'Team',person:'Project people',contact:'Contacts'})[p.kind]+'</td><td>'+(p.email?_pmE(p.email):'<span style="color:var(--warn)">none</span>')+'</td><td>'+_pmE(p.org||'')+'</td><td>'+(p.kind==='person'&&p.costRate?_pmMoney(p.costRate)+'/h':'<span class="pm-muted">—</span>')+'</td><td>'+(p.kind==='person'&&p.capacityHours?p.capacityHours+'h':'<span class="pm-muted">'+pmPersonCapacity(p.key)+'h</span>')+'</td><td>'+(mine.length?'<a href="javascript:void(0)" onclick="_pmState.dlgGroup=\'person\';pmGo(\'all\',\'waiting\')">'+mine.length+(late?' <span style="color:var(--red)">('+late+' late)</span>':'')+'</a>':'<span class="pm-muted">0</span>')+'</td>'+
      '<td>'+(p.kind==='person'?'<button class="btn btn-s" style="height:24px;font-size:11px" onclick="pmPersonEdit('+p.rec.id+')">Edit</button>':p.kind==='contact'?'<button class="btn btn-s" style="height:24px;font-size:11px" onclick="nav(\'contacts\')">Contacts</button>':'')+'</td></tr>';}).join('')+'</tbody></table></div>';
  return html;
}
function pmPersonEdit(id){
  var p=PM.people.find(function(x){return x.id===id;});if(!p)return;
  pmModal('<h3>'+_pmIcon('user',18)+' '+_pmE(p.name)+'<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    ['name','email','org','title','phone'].map(function(f){return '<div class="pm-row"><label>'+({name:'Name',email:'Email',org:'Organisation',title:'Role / title',phone:'Phone'})[f]+'</label><input class="inp" id="pmpe-'+f+'" value="'+_pmE(p[f]||'')+'"></div>';}).join('')+
    '<div class="pm-row"><label>Cost rate ($/hour)</label><input class="inp" type="number" id="pmpe-rate" value="'+_pmE(p.costRate!=null?p.costRate:'')+'"></div>'+
    '<div class="pm-row"><label>Capacity (h/week)</label><input class="inp" type="number" id="pmpe-cap" value="'+_pmE(p.capacityHours!=null?p.capacityHours:'')+'" placeholder="40"></div>'+
    '<div class="pm-row" style="align-items:start"><label>Notes</label><textarea class="inp" id="pmpe-notes" rows="2">'+_pmE(p.notes||'')+'</textarea></div>'+
    '<div class="pm-acts"><button class="btn btn-s" style="margin-right:auto;color:var(--red)" id="pmpe-arch">Archive</button><button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmpe-save">Save</button></div>');
  document.getElementById('pmpe-save').onclick=async function(){
    var v=function(f){return document.getElementById('pmpe-'+f).value;};
    try{var s=await _trpc('pm.peopleUpsert',{id:p.id,name:v('name').trim()||p.name,email:v('email').trim()||null,org:v('org')||null,title:v('title')||null,phone:v('phone')||null,costRate:v('rate')===''?null:Number(v('rate')),capacityHours:v('cap')===''?null:Number(v('cap')),notes:v('notes')||null},'mutation');
      Object.assign(p,s);pmCloseModal(true);pmRender();}catch(e){_pmToast('Could not save: '+(e&&e.message||e),'error');}
  };
  document.getElementById('pmpe-arch').onclick=async function(){if(!confirm('Archive '+p.name+'? Their history stays; they stop appearing in pickers.'))return;try{await _trpc('pm.peopleArchive',{id:p.id,archived:true},'mutation');PM.people=PM.people.filter(function(x){return x.id!==p.id;});pmCloseModal(true);pmRender();}catch(e){_pmToast('Could not archive','error');}};
}

// ═══ TEMPLATES + NEW PROJECT FROM TEMPLATE (phase 4) ════════════════════════
// A template: {name, desc, roles[], tasks:[{t, d (offset days), dur, pred:[idx], role, ms}], risks:[{t,p,i,m}], raci:{taskIdx:{role:'RA'}}}
var PM_BUILTIN_TEMPLATES=[
  {key:'onboard',name:'Client onboarding',desc:'Kick-off to steady state for a new client engagement.',roles:['Engagement lead','Client sponsor','Delivery team','Finance'],
   tasks:[{t:'Kick-off meeting',d:0,dur:1,role:'Engagement lead',ms:false},{t:'Confirm scope and success criteria',d:1,dur:3,pred:[0],role:'Engagement lead'},{t:'Sign SOW',d:4,dur:3,pred:[1],role:'Client sponsor'},{t:'Set up access and accounts',d:5,dur:3,pred:[2],role:'Delivery team'},{t:'Billing set up',d:5,dur:2,pred:[2],role:'Finance'},{t:'Delivery plan agreed',d:8,dur:2,pred:[3],role:'Engagement lead'},{t:'Onboarding complete',d:10,dur:0,pred:[4,5],role:'Engagement lead',ms:true}],
   risks:[{t:'Scope creep before the SOW is signed',p:3,i:3,m:'Written scope; change requests after signature'},{t:'Client access delayed',p:3,i:2,m:'Request access at kick-off'}],
   raci:{0:{'Engagement lead':'RA','Client sponsor':'C','Delivery team':'I'},1:{'Engagement lead':'R','Client sponsor':'A'},2:{'Client sponsor':'RA','Finance':'C','Engagement lead':'I'},3:{'Delivery team':'R','Engagement lead':'A'},4:{'Finance':'RA'},5:{'Engagement lead':'RA','Delivery team':'C','Client sponsor':'I'}}},
  {key:'ato',name:'ATO package (RMF)',desc:'Authority to Operate — categorise, implement, assess, authorise.',roles:['ISSM','System owner','Engineers','Assessor','Authorising official'],
   tasks:[{t:'Categorise the system (FIPS 199)',d:0,dur:5,role:'System owner'},{t:'Select controls',d:5,dur:5,pred:[0],role:'ISSM'},{t:'Implement controls',d:10,dur:30,pred:[1],role:'Engineers'},{t:'Write SSP',d:10,dur:20,pred:[1],role:'ISSM'},{t:'Security assessment (SAR)',d:40,dur:15,pred:[2,3],role:'Assessor'},{t:'POA&M',d:55,dur:5,pred:[4],role:'ISSM'},{t:'Authorisation decision',d:60,dur:5,pred:[5],role:'Authorising official'},{t:'ATO granted',d:65,dur:0,pred:[6],ms:true,role:'Authorising official'}],
   risks:[{t:'Assessment finds high-severity findings',p:3,i:4,m:'Internal pre-assessment before the SAR'},{t:'Evidence gaps in the SSP',p:3,i:3,m:'Evidence checklist per control family'}],
   raci:{0:{'System owner':'RA','ISSM':'C'},1:{'ISSM':'R','System owner':'A'},2:{'Engineers':'R','System owner':'A','ISSM':'C'},3:{'ISSM':'R','System owner':'A','Engineers':'C'},4:{'Assessor':'R','ISSM':'C','System owner':'A'},5:{'ISSM':'R','System owner':'A'},6:{'Authorising official':'RA','System owner':'I','ISSM':'I'}}},
  {key:'release',name:'Software release',desc:'Plan, build, test and ship a release.',roles:['Product owner','Tech lead','QA','Ops'],
   tasks:[{t:'Release scope agreed',d:0,dur:2,role:'Product owner'},{t:'Build features',d:2,dur:15,pred:[0],role:'Tech lead'},{t:'Test plan',d:2,dur:4,pred:[0],role:'QA'},{t:'QA testing',d:17,dur:5,pred:[1,2],role:'QA'},{t:'Release notes',d:20,dur:2,pred:[1],role:'Product owner'},{t:'Deploy',d:22,dur:1,pred:[3,4],role:'Ops'},{t:'Release live',d:23,dur:0,pred:[5],ms:true,role:'Product owner'}],
   risks:[{t:'Critical bug found late in QA',p:3,i:4,m:'Test early; feature flags'},{t:'Deployment rollback needed',p:2,i:4,m:'Rehearsed rollback plan'}],
   raci:{0:{'Product owner':'RA','Tech lead':'C'},1:{'Tech lead':'RA','Product owner':'C'},2:{'QA':'RA','Tech lead':'C'},3:{'QA':'R','Tech lead':'A'},4:{'Product owner':'RA'},5:{'Ops':'R','Tech lead':'A','Product owner':'I'}}},
  {key:'proposal',name:'Proposal response (RFP)',desc:'From RFP release to submission.',roles:['Capture lead','Proposal manager','Writers','Pricing','Reviewers'],
   tasks:[{t:'Bid / no-bid decision',d:0,dur:2,role:'Capture lead'},{t:'Compliance matrix',d:2,dur:3,pred:[0],role:'Proposal manager'},{t:'Draft technical volume',d:5,dur:10,pred:[1],role:'Writers'},{t:'Price volume',d:5,dur:10,pred:[1],role:'Pricing'},{t:'Red team review',d:15,dur:3,pred:[2,3],role:'Reviewers'},{t:'Final edits',d:18,dur:3,pred:[4],role:'Proposal manager'},{t:'Submit',d:21,dur:0,pred:[5],ms:true,role:'Capture lead'}],
   risks:[{t:'Key personnel unavailable for resumes',p:3,i:3,m:'Confirm commitments at kick-off'},{t:'Pricing not competitive',p:3,i:4,m:'Price-to-win analysis early'}],
   raci:{0:{'Capture lead':'RA','Pricing':'C'},1:{'Proposal manager':'RA'},2:{'Writers':'R','Proposal manager':'A','Capture lead':'C'},3:{'Pricing':'R','Capture lead':'A'},4:{'Reviewers':'R','Proposal manager':'A'},5:{'Proposal manager':'RA','Writers':'C'}}},
];
function pmTemplates(){
  var saved=pmRecs('template','').map(function(r){return Object.assign({key:'rec:'+r.id,saved:true,rec:r},r.data||{},{name:r.title||(r.data||{}).name});});
  return PM_BUILTIN_TEMPLATES.concat(saved);
}
function pmTab_templates(){
  var list=pmTemplates();
  return '<div class="pm-bar"><button class="btn btn-p" onclick="pmTemplateNewProject()">'+_pmIcon('plus',14,'#fff')+' New project from a template</button><span class="pm-muted">Save any project as a template from its Settings tab.</span></div>'+
    '<div class="pm-grid2">'+list.map(function(t){return '<div class="pm-card"><div class="pm-h">'+_pmIcon('bookOpen',15)+' '+_pmE(t.name)+'<span class="sp"></span>'+(t.saved?'<button class="btn btn-s" style="height:24px;font-size:11px;color:var(--red)" onclick="pmDel(pmRec(\''+_pmJ(t.rec._lk)+'\'),\'Template deleted\')">Delete</button>':'<span class="pm-muted">built in</span>')+'</div><div class="pm-muted" style="margin-bottom:8px">'+_pmE(t.desc||'')+'</div><div style="font-size:12px">'+(t.tasks||[]).length+' tasks · '+(t.roles||[]).length+' roles · '+(t.risks||[]).length+' risks</div><div style="margin-top:8px"><button class="btn btn-s" onclick="pmTemplateNewProject(\''+_pmJ(t.key)+'\')">Use</button></div></div>';}).join('')+'</div>';
}
function pmTemplateNewProject(tkey){
  var list=pmTemplates();var t=list.find(function(x){return x.key===tkey;})||list[0];
  var progs=Array.isArray(D.programs)?D.programs:[];
  var roleRows=function(tp){return (tp.roles||[]).map(function(role,i){return '<div class="pm-row"><label>'+_pmE(role)+'</label>'+pmPersonSelect('pmt-role-'+i,i===0?_pmMe().key:'',{blankLabel:'— decide later —'})+'</div>';}).join('');};
  pmModal('<h3>'+_pmIcon('bookOpen',18)+' New project from a template<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    '<div class="pm-row"><label>Template</label><select class="inp" id="pmt-tpl">'+list.map(function(x){return '<option value="'+_pmE(x.key)+'"'+(x===t?' selected':'')+'>'+_pmE(x.name)+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>Project name</label><input class="inp" id="pmt-name" value="'+_pmE(t.name)+'"></div>'+
    '<div class="pm-row"><label>Start date</label><input class="inp" type="date" id="pmt-start" value="'+_pmE(_pmNextWork(_pmToday(),false))+'"></div>'+
    (progs.length?'<div class="pm-row"><label>Program</label><select class="inp" id="pmt-prog"><option value="">— none —</option>'+progs.map(function(p){return '<option value="'+_pmE(p.id)+'">'+_pmE(p.name)+'</option>';}).join('')+'</select></div>':'')+
    '<div class="pm-h" style="margin-top:12px">Who plays each role</div><div id="pmt-roles">'+roleRows(t)+'</div>'+
    '<div class="pm-acts"><button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmt-go">Create project</button></div>',true);
  var wire=function(){
    (t.roles||[]).forEach(function(_,i){pmWirePersonSelect('pmt-role-'+i);});
    document.getElementById('pmt-tpl').onchange=function(){pmCloseModal(true);pmTemplateNewProject(this.value);};
    document.getElementById('pmt-go').onclick=function(){
      var roleMap={};(t.roles||[]).forEach(function(role,i){var v=document.getElementById('pmt-role-'+i).value;if(v&&v!=='__new')roleMap[role]=v;});
      var pg=document.getElementById('pmt-prog');
      pmCreateFromTemplate(t,{name:document.getElementById('pmt-name').value.trim()||t.name,start:document.getElementById('pmt-start').value||_pmToday(),programId:pg?pg.value:'',roles:roleMap});
    };
  };
  wire();document.getElementById('pm-modal')._handlers=wire;
}
/** Work-day start offsets for template tasks: the template's own offset, pushed
 *  later until every predecessor has finished (a 0-day milestone finishes where
 *  it starts). Predecessor indexes that don't exist or loop are ignored. */
function _pmTemplateOffsets(tasks){
  var n=tasks.length,off=new Array(n),state=new Array(n);
  var visit=function(i){if(state[i]===2)return off[i];if(state[i]===1)return Math.max(0,tasks[i].d|0);state[i]=1;
    var x=tasks[i]||{},s=Math.max(0,x.d|0);
    (x.pred||[]).forEach(function(p){if(p==null||p<0||p>=n||p===i)return;var ps=visit(p),pd=Math.max(0,tasks[p].dur|0);var endEx=ps+(tasks[p].ms?0:Math.max(1,pd));if(endEx>s)s=endEx;});
    state[i]=2;off[i]=s;return s;};
  for(var i=0;i<n;i++)visit(i);return off;
}
async function pmCreateFromTemplate(t,o){
  pmCloseModal(true);
  var now=new Date().toISOString(),me=(D.creds&&D.creds.userName)||'Me';
  var ww=false;var dateAt=function(off){return _pmAddWork(o.start,Math.max(0,off|0),ww);};
  var pid=typeof nextId==='function'?nextId(D.projects||[]):Date.now();
  // Audit F220: start offsets follow the dependencies (no task starts before its
  // predecessor ends), in work days.
  var offs=_pmTemplateOffsets(t.tasks||[]);
  var last=(t.tasks||[]).reduce(function(m,x,i){return Math.max(m,offs[i]+Math.max(0,(x.dur||0)-1));},0);
  var proj={id:pid,name:o.name,desc:t.desc||'',status:'Active',area:'',owner:me,color:'#0891b2',startDate:o.start,due:dateAt(last),quarter:'',year:_pd(o.start).getFullYear(),kanbanAxis:'',pct:0,tags:['template:'+t.name],scope:{personal:false,business:true},milestones:[],linkedGoalIds:[],createdBy:me,createdAt:now};
  D.projects=Array.isArray(D.projects)?D.projects:[];D.projects.push(proj);
  if(o.programId){var pg=(D.programs||[]).find(function(p){return String(p.id)===String(o.programId);});if(pg){pg.projectIds=(pg.projectIds||[]).concat([pid]);try{save('programs');}catch(_){}}}
  try{save('projects');}catch(_){}
  var key='p:'+pid,ids=[];
  (t.tasks||[]).forEach(function(x,i){
    var id=nextId(D.tasks);ids.push(id);
    var start=dateAt(offs[i]),due=x.dur?_pmAddWork(start,Math.max(0,(x.dur||1)-1),ww):start;
    D.tasks.push({id:id,title:String(x.t).slice(0,300),notes:'',priority:'Medium',status:'Not Started',smartList:'Task Intake',startDate:start,endDate:'',due:due,startTime:'',endTime:'',
      estimatedMins:(x.dur||0)*240,actualMins:0,energy:'medium',context:'',location:'Anywhere',pi:'Process',recurring:'None',projectId:pid,project:o.name,linkedGoalId:null,assignedTo:null,delegatedTo:null,
      snoozeUntil:'',reminder:'',myDay:false,isWorkTask:true,tags:x.ms?['milestone']:[],scope:{personal:false,business:true},subtasks:[],linkedNoteIds:[],
      predecessorIds:(x.pred||[]).map(function(p){return ids[p];}).filter(function(v){return v!=null;}),comments:[],createdBy:me,createdAt:now});
  });
  try{save('tasks');}catch(_){}
  await pmLoad();
  var people=[];Object.keys(o.roles||{}).forEach(function(role){if(people.indexOf(o.roles[role])<0)people.push(o.roles[role]);});
  var recs=[];
  (t.tasks||[]).forEach(function(x,i){
    var cells={};var rm=(t.raci||{})[i]||(x.role?(function(){var c={};c[x.role]='RA';return c;})():{});
    Object.keys(rm).forEach(function(role){var pk=(o.roles||{})[role];if(pk)cells[pk]=(cells[pk]||'')+rm[role];});
    if(Object.keys(cells).length)recs.push({projectKey:key,kind:'raci',refType:'item',refId:'task:'+ids[i],title:x.t,data:{cells:cells}});
    // Audit F220: a milestone is the 'milestone'-tagged task only (it is what
    // the schedule, Gantt and pmMilestones read) — no second milestone record.
  });
  (t.risks||[]).forEach(function(r,i){recs.push({projectKey:key,kind:'risk',title:r.t,status:'open',data:{no:i+1,probability:r.p||3,impact:r.i||3,mitigation:r.m||'',response:'Mitigate',owner:(o.roles||{})[(t.roles||[])[0]]||''}});});
  recs.push({projectKey:key,kind:'pmsettings',data:{raciPeople:people,startDate:o.start}});
  try{var saved=await _trpc('pm.recordUpsertMany',{records:recs},'mutation');saved.forEach(function(r){PM.records.push(_pmTagRec(r));});}catch(e){_pmToast('Project created, but some PM items did not save: '+(e&&e.message||e),'warn');}
  _pmToast('📁 Created “'+o.name+'” with '+ids.length+' tasks');
  pmGo(key,'overview');
}
function pmSaveAsTemplate(key){
  var name=prompt('Template name:',(_pmProjName(key)||'Project')+' template');if(!name)return;
  var items=pmItems(key).filter(function(i){return i.kind==='task';});
  var starts=items.map(function(i){return i.start||i.due;}).filter(Boolean).sort();var s0=starts[0]||_pmToday();
  var idx={};items.forEach(function(it,i){idx[it.ref]=i;});
  var people=pmRaciPeople(key);var roleOf=function(pk){var p=pmPerson(pk);return p?(p.title||p.name):pk;};
  var tasks=items.map(function(it){var st=it.start||it.due||s0;var dur=it.start&&it.due?Math.max(1,_pmWorkBetween(it.start,it.due,false)+1):1;
    return {t:it.title,d:Math.max(0,_pmWorkBetween(s0,st,false)),dur:it.milestone?0:dur,pred:(it.preds||[]).map(function(p){return idx[p];}).filter(function(v){return v!=null;}),ms:!!it.milestone};});
  var raci={};pmRecs('raci',key).forEach(function(r){if(r.refType!=='item'||idx[r.refId]==null)return;var c={};Object.keys((r.data||{}).cells||{}).forEach(function(pk){c[roleOf(pk)]=r.data.cells[pk];});raci[idx[r.refId]]=c;});
  var risks=pmRecs('risk',key).map(function(r){var d=r.data||{};return {t:r.title,p:d.probability,i:d.impact,m:d.mitigation};});
  pmPut(pmNew('template','',{title:name,data:{name:name,desc:'Saved from '+_pmProjName(key),roles:people.map(roleOf),tasks:tasks,raci:raci,risks:risks}}));
  _pmToast('Saved template “'+name+'”');
}

// ═══ MEETING NOTES → ACTION ITEMS (phase 4) ═════════════════════════════════
function pmMeetingNotesDialog(key){
  var notes=(Array.isArray(D.notes)?D.notes:[]).filter(function(n){return n&&!n.archived;}).slice();
  var isMeet=function(n){try{return typeof _noteIsMeeting==='function'&&_noteIsMeeting(n);}catch(_){return false;}};
  notes.sort(function(a,b){return (isMeet(b)-isMeet(a))||String(b.createdAt||b.updated||'').localeCompare(String(a.createdAt||a.updated||''));});
  pmModal('<h3>'+_pmIcon('list',18)+' Action items from meeting notes<button class="x" onclick="pmCloseModal()">×</button></h3>'+
    '<div class="pm-row"><label>Note</label><select class="inp" id="pmmn-note">'+notes.slice(0,200).map(function(n){return '<option value="'+_pmE(n.id)+'">'+(isMeet(n)?'📅 ':'')+_pmE(String(n.title||'(untitled)').slice(0,80))+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>Project</label><select class="inp" id="pmmn-proj">'+pmProjects().filter(function(p){return p.source==='native';}).map(function(p){return '<option value="'+_pmE(p.key)+'"'+(p.key===key?' selected':'')+'>'+_pmE(p.name)+'</option>';}).join('')+'<option value=""'+(key&&key.indexOf('p:')===0?'':' selected')+'>— no project —</option></select></div>'+
    '<div class="pm-acts"><button class="btn btn-s" onclick="pmCloseModal()">Cancel</button><button class="btn btn-p" id="pmmn-go">'+_pmIcon('sparkles',14,'#fff')+' Find action items</button></div><div id="pmmn-out"></div>',true);
  document.getElementById('pmmn-go').onclick=async function(){
    var b=this,out=document.getElementById('pmmn-out');var nid=document.getElementById('pmmn-note').value;var pkey=document.getElementById('pmmn-proj').value;
    var n=(D.notes||[]).find(function(x){return String(x.id)===String(nid);});if(!n)return;
    var text=String(n.bodyHtml||n.body||n.content||'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/(p|div|li|h\d)>/gi,'\n').replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\n{3,}/g,'\n\n').trim();
    if(!text){out.innerHTML='<div class="pm-muted">That note is empty.</div>';return;}
    b.disabled=true;b.textContent='Reading…';
    try{
      var people=pmPeopleAll().slice(0,80).map(function(p){return p.name;}).join(', ');
      var sys='Extract the ACTION ITEMS from these meeting notes: things someone committed to do. For each return the task (imperative, ≤12 words), the owner exactly as named in the notes (or "me" if it is the note-taker / unassigned), and a due date (YYYY-MM-DD, resolve relative dates from the meeting date) or null. Ignore discussion and FYIs. Return ONLY JSON {"meetingDate":"YYYY-MM-DD or null","actions":[{"title":"","owner":"","due":null,"notes":"≤20 words of context"}]}. Known people: '+people;
      var res=await _trpc('ai.assist',{systemPrompt:sys.slice(0,3900),userContent:('NOTE TITLE: '+(n.title||'')+'\nDATE: '+_dayOf(n.createdAt)+'\n\n'+text).slice(0,7800),provider:(typeof _getAIConfig==='function'?_getAIConfig().provider:undefined)},'mutation');
      var raw=String(res&&(res.result||res.text)||'');var m=raw.match(/\{[\s\S]*\}/);if(!m)throw new Error('the AI reply was not usable');
      var acts=(JSON.parse(m[0]).actions||[]).filter(function(a){return a&&a.title;}).slice(0,40);
      if(!acts.length){out.innerHTML='<div class="pm-muted" style="margin-top:10px">No action items found in that note.</div>';return;}
      var me=_pmMe().key;
      out.innerHTML='<div class="pm-h" style="margin-top:14px">Review — '+acts.length+' found</div><div class="pm-scroll"><table class="pm-table"><thead><tr><th></th><th>Action</th><th>Owner</th><th>Due</th></tr></thead><tbody>'+acts.map(function(a,i){
        var who=/^(me|i|myself)$/i.test(String(a.owner||'').trim())||!a.owner?me:((pmFindPersonByName(a.owner)||{}).key||'');
        return '<tr><td><input type="checkbox" class="pmmn-on" data-i="'+i+'" checked></td><td><input class="inp" id="pmmn-t-'+i+'" value="'+_pmE(a.title)+'">'+(a.notes?'<div class="pm-muted">'+_pmE(a.notes)+'</div>':'')+'</td><td>'+pmPersonSelect('pmmn-o-'+i,who,{blankLabel:a.owner&&!who?'“'+a.owner+'” — pick or add':'— nobody —'})+'</td><td><input class="inp" type="date" id="pmmn-d-'+i+'" value="'+_pmE(_pmIsYmd(a.due)?a.due:'')+'"></td></tr>';}).join('')+'</tbody></table></div>'+
        '<label style="display:flex;gap:8px;align-items:center;font-size:12.5px;margin-top:8px"><input type="checkbox" id="pmmn-email"> Email each delegate their item now</label>'+
        '<div class="pm-acts"><button class="btn btn-p" id="pmmn-create">Create tasks</button></div>';
      acts.forEach(function(a,i){pmWirePersonSelect('pmmn-o-'+i);});
      document.getElementById('pmmn-create').onclick=function(){pmMeetingCreate(acts,pkey,n);};
    }catch(e){out.innerHTML='<div style="color:var(--red);margin-top:10px">Could not read it: '+_pmE(String(e&&e.message||e))+'</div>';}
    finally{b.disabled=false;b.innerHTML=_pmIcon('sparkles',14,'#fff')+' Find action items';}
  };
}
async function pmMeetingCreate(acts,pkey,note){
  var me=_pmMe().key,now=new Date().toISOString(),meName=(D.creds&&D.creds.userName)||'Me';
  var proj=pkey?pmProject(pkey):null;var email=document.getElementById('pmmn-email').checked;
  var chosen=Array.prototype.map.call(document.querySelectorAll('.pmmn-on:checked'),function(x){return Number(x.getAttribute('data-i'));});
  var made=0,dlg=[];
  chosen.forEach(function(i){
    var title=document.getElementById('pmmn-t-'+i).value.trim();if(!title)return;
    var owner=document.getElementById('pmmn-o-'+i).value;if(owner==='__new')owner='';
    var due=document.getElementById('pmmn-d-'+i).value;
    var id=nextId(D.tasks);
    D.tasks.push({id:id,title:title.slice(0,300),notes:(acts[i].notes||'')+(note?'\nFrom meeting notes: '+(note.title||''):''),priority:'Medium',status:'Not Started',smartList:'Task Intake',startDate:'',endDate:'',due:due||'',startTime:'',endTime:'',
      estimatedMins:0,actualMins:0,energy:'medium',context:'',location:'Anywhere',pi:'Process',recurring:'None',projectId:proj?proj.id:null,project:proj?proj.name:'',linkedGoalId:null,assignedTo:null,delegatedTo:owner&&owner!==me?pmPersonName(owner):null,
      snoozeUntil:'',reminder:'',myDay:false,isWorkTask:true,tags:['meeting'],scope:{personal:false,business:true},subtasks:[],linkedNoteIds:note?[note.id]:[],predecessorIds:[],comments:[],createdBy:meName,createdAt:now});
    made++;
    if(owner&&owner!==me)dlg.push({id:id,title:title,owner:owner,due:due});
  });
  try{save('tasks');}catch(_){}
  for(var k=0;k<dlg.length;k++){
    var x=dlg[k],person=pmPerson(x.owner);
    var rec=pmNew('delegation',pkey||'',{refType:'task',refId:String(x.id),title:x.title,status:'open',data:{personKey:x.owner,personName:person?person.name:'',taskTitle:x.title,projectName:proj?proj.name:'',delegatedAt:now,expectedBy:x.due||null,followUp:x.due?_pmAddDays(x.due,-1):_pmAddDays(_pmToday(),3),cadenceDays:3,autoNudge:null,note:'From meeting notes: '+(note&&note.title||''),updates:[{at:now,by:'owner',text:'Delegated from meeting notes'}],nudges:[]}});
    try{await pmPut(rec);if(email&&person&&person.email)await _trpc('pm.nudge',{recordId:rec.id,note:rec.data.note,intro:true},'mutation');}catch(_){}
    if(pkey){var raci=_pmRaciRec(pkey,'item|task:'+x.id);var c={};c[x.owner]='R';c[me]='A';raci.title=x.title;raci.data=Object.assign({},raci.data||{},{cells:c});pmPut(raci);
      var ppl=pmRaciPeople(pkey);[x.owner,me].forEach(function(p){if(ppl.indexOf(p)<0)ppl=ppl.concat([p]);});pmSetSettings(pkey,{raciPeople:ppl});}
  }
  pmCloseModal(true);
  _pmToast('Created '+made+' task'+(made===1?'':'s')+(dlg.length?' · '+dlg.length+' delegated':''));
  if(email&&dlg.length)await pmRefreshChanged();
  pmRender();
}

// ═══ SETTINGS ═══════════════════════════════════════════════════════════════
function pmTab_settings(key){
  var all=key==='all',s=pmSettings(all?'':key),g=pmSettings('');
  var chk=function(id,on,label,hint,fn){return '<label style="display:flex;gap:10px;align-items:flex-start;font-size:12.5px;margin:8px 0;cursor:pointer"><input type="checkbox" id="'+id+'" '+(on?'checked':'')+' onchange="'+fn+'" style="margin-top:2px"><span><b>'+label+'</b>'+(hint?'<br><span class="pm-muted">'+hint+'</span>':'')+'</span></label>';};
  var html='';
  if(!all){
    html+='<div class="pm-card" style="margin-bottom:12px"><div class="pm-h">'+_pmIcon('settings',15)+' This project</div>'+
      chk('pms-auto',!!s.autoNudge,'Automatic follow-up emails','On each delegation’s follow-up date, LevelUp emails the person for an update (weekdays 9–5 your time). Individual delegations can override this.','pmSetSettings(\''+_pmJ(key)+'\',{autoNudge:this.checked})')+
      chk('pms-ww',!!s.workWeekends,'Count weekends as work days','For the schedule, IMS and earned value.','pmSetSettings(\''+_pmJ(key)+'\',{workWeekends:this.checked});pmRender()')+
      chk('pms-labor',!!s.laborFromTime,'Count my tracked time as labor cost','Time you track on this project’s tasks × your hourly rate goes into actual cost.','pmSetSettings(\''+_pmJ(key)+'\',{laborFromTime:this.checked})')+
      '<div class="pm-row"><label>Project start (schedule)</label><input class="inp" type="date" value="'+_pmE(s.startDate||'')+'" onchange="pmSetSettings(\''+_pmJ(key)+'\',{startDate:this.value||null})"></div>'+
      '<div class="pm-row"><label>My hourly rate ($)</label><input class="inp" type="number" value="'+_pmE(s.myRate||'')+'" placeholder="'+_pmE(g.myRate||'')+'" onchange="pmSetSettings(\''+_pmJ(key)+'\',{myRate:this.value?Number(this.value):null})"></div>'+
      '<div class="pm-acts" style="justify-content:flex-start"><button class="btn btn-s" onclick="pmSaveAsTemplate(\''+_pmJ(key)+'\')">Save this project as a template</button><button class="btn btn-s" onclick="pmExportAll(\''+_pmJ(key)+'\')">Export everything (Excel)</button><button class="btn btn-s" style="color:var(--red)" onclick="pmWipeProject(\''+_pmJ(key)+'\')">Delete all PM data for this project</button></div></div>';
  }
  html+='<div class="pm-card"><div class="pm-h">'+_pmIcon('settings',15)+' All projects</div>'+
    '<div class="pm-row"><label>People offered</label><select class="inp" onchange="pmSetSettings(\'\',{peopleSource:this.value});pmRender()">'+[['both','Both — project people list and my Contacts'],['separate','Project people list only'],['contacts','My Contacts only']].map(function(o){return '<option value="'+o[0]+'"'+(pmPeopleSource()===o[0]?' selected':'')+'>'+o[1]+'</option>';}).join('')+'</select></div>'+
    '<div class="pm-row"><label>Default weekly capacity (h)</label><input class="inp" type="number" value="'+_pmE(g.defaultCapacity||40)+'" onchange="pmSetSettings(\'\',{defaultCapacity:Number(this.value)||40})"></div>'+
    '<div class="pm-row"><label>Default cost rate ($/h)</label><input class="inp" type="number" value="'+_pmE(g.defaultRate||'')+'" onchange="pmSetSettings(\'\',{defaultRate:this.value?Number(this.value):null})"></div>'+
    '<div class="pm-row"><label>My hourly rate ($)</label><input class="inp" type="number" value="'+_pmE(g.myRate||'')+'" onchange="pmSetSettings(\'\',{myRate:this.value?Number(this.value):null})"></div>'+
    chk('pms-atlas',g.atlasPeople!==false,'Show Atlas team plans in Resources','Atlas members’ planned allocations appear next to your own people for Atlas projects.','pmSetSettings(\'\',{atlasPeople:this.checked})')+
    '<div class="pm-acts" style="justify-content:flex-start"><button class="btn btn-s" onclick="pmRunNudges()">Run automatic follow-ups now</button><span class="pm-muted" id="pm-nudge-out"></span></div></div>';
  return html;
}
async function pmRunNudges(){var o=document.getElementById('pm-nudge-out');if(o)o.textContent='Running…';try{var r=await _trpc('pm.runNudgesNow',undefined,'mutation');if(o)o.textContent='Sent '+(r.sent||0)+(r.errors?' · '+r.errors+' failed':'')+' (only due ones, weekdays 9–5 your time)';await pmRefreshChanged();}catch(e){if(o)o.textContent='Failed: '+(e&&e.message||e);}}
async function pmWipeProject(key){
  var recs=PM.records.filter(function(r){return r.projectKey===key;});
  if(!recs.length){_pmToast('Nothing to delete');return;}
  if(!confirm('Delete all '+recs.length+' PM items (RACI, risks, WBS, budget, delegations…) for '+_pmProjName(key)+'? The project and its tasks stay. You can undo right after.'))return;
  pmDel(recs,recs.length+' PM items deleted');
}
async function pmExportAll(key){
  var sheets=[];var X=_pmImsRows(key);
  sheets.push({name:'Delegations',rows:[['Task','Person','Status','Handed off','Expected','Follow up','Last update']].concat(pmWaiting(key).map(function(r){var d=r.data||{};var u=(d.updates||[]).slice(-1)[0];return [_pmDlgRefLabel(r),_pmDlgWho(r),r.status,d.delegatedAt?_dayOf(d.delegatedAt):'',d.expectedBy||'',d.followUp||'',u?u.text:''];}))});
  var rt=_pmRaciTable(key);sheets.push({name:'RACI',rows:[rt.head].concat(rt.body)});
  if(X.rows.length)sheets.push({name:X.style==='dod'?'IMS':'WBS',rows:[['ID','Code','Name','Type','Days','Start','Finish','Pred.','Float']].concat(X.rows.map(function(r){return [r.id,r.code,'  '.repeat(r.depth)+r.name,r.type,r.dur,r.start,r.finish,r.preds,r.float];}))});
  ['risk','issue','assumption','decision'].forEach(function(k){sheets.push({name:PM_RAID[k].label,rows:[['ID','Title','Status','Details']].concat(_pmRaidList(k,key).map(function(r){return [_pmRaidNo(r),r.title,r.status,JSON.stringify(r.data||{}).slice(0,500)];}))});});
  var ev=pmEvm(key)||{};sheets.push({name:'Budget',rows:[['BAC','PV','EV','AC','CPI','SPI','EAC'],[ev.bac,ev.pv,ev.ev,ev.ac,ev.cpi,ev.spi,ev.eac].map(function(v){return v==null?'':Math.round(v*1000)/1000;})]});
  await _pmXlsx('Project management - '+_pmProjName(key)+'.xlsx',sheets);
}

// ═══ REGISTRATION ═══════════════════════════════════════════════════════════
// Fix references to a record's temporary local key once the server gives it
// an id (WBS parents point at each other by id).
(function(){
  var origPut=pmPut;
  window.pmPut=function(rec){var lk=rec._lk,wasTmp=!rec.id;var p=origPut(rec);
    if(wasTmp&&rec.kind==='wbs')p.then(function(saved){if(!saved||!saved.id)return;pmRecs('wbs',saved.projectKey).forEach(function(c){if((c.data||{}).parentId===lk){c.data=Object.assign({},c.data,{parentId:String(saved.id)});origPut(c);}});}).catch(function(){});
    return p;};
})();
(function(){
  _pmCSS();
  try{SM.pm='s-pm';}catch(_){}
  try{if(typeof PAGE_ACCENT_DEFAULTS==='object')PAGE_ACCENT_DEFAULTS.pm='#0891b2';}catch(_){}
  if(!document.getElementById('s-pm')){
    var div=document.createElement('div');div.className='scr';div.id='s-pm';
    div.innerHTML='<div class="bg"><nav class="sb" data-sb></nav><main class="mn" id="pm-main"></main></div>';
    var near=document.getElementById('s-projects');
    if(near&&near.parentNode)near.parentNode.insertBefore(div,near.nextSibling);else (document.querySelector('.app')||document.body).appendChild(div);
  }
  var tpl=document.getElementById('sb-tpl');
  try{
    if(tpl&&tpl.content&&!tpl.content.querySelector('.si[data-n="pm"]')){
      var after=tpl.content.querySelector('.si[data-n="projects"]');
      var html='<div class="si" data-n="pm" title="Portfolio — every project and program, delegation, risks and resources"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M2 13h20"/></svg><span class="l">Portfolio</span></div>';
      if(after)after.insertAdjacentHTML('afterend',html);
    }
  }catch(_){}
  try{if(typeof LU_PAGES!=='undefined'&&Array.isArray(LU_PAGES)&&!LU_PAGES.some(function(p){return p.id==='pm';})){var i=LU_PAGES.findIndex(function(p){return p.id==='projects';});LU_PAGES.splice(i>=0?i+1:LU_PAGES.length,0,{id:'pm',label:'Portfolio',group:'work',nav:true,core:false,rail:false});}}catch(_){}
  if(typeof renderScreen==='function'){
    var orig=renderScreen;
    window.renderScreen=function(s){var r=orig.apply(this,arguments);if(s==='pm'){try{pmRender();}catch(e){console.error('[pm] render failed',e);}}return r;};
  }
  if(typeof window.nav==='function'){
    var origNav=window.nav;
    window.nav=function(s){if(s==='pm'&&!_pmNavKeep)_pmToPortfolio();return origNav.apply(this,arguments);};
    Object.assign(window.nav,origNav); // flags other bundles leave on nav (_luSheet, _aiFollow)
  }
  try{if(typeof curScreen!=='undefined'&&curScreen&&typeof initSidebars==='function')initSidebars(curScreen);}catch(_){}
  // command palette
  if(typeof _cmdpActions==='function'){
    var oc=_cmdpActions;
    window._cmdpActions=function(){var list=oc();try{
      [['pm-portfolio','Portfolio of projects',function(){openPM('all','portfolio');}],['pm-waiting','Waiting on (delegated work)',function(){openPM(_pmState.proj||'all','waiting');}],
       ['pm-delegate','Hand something off',function(){pmDelegateDialog({projectKey:_pmState.proj&&_pmState.proj!=='all'?_pmState.proj:null});}],
       ['pm-meeting','Action items from meeting notes',function(){pmMeetingNotesDialog(_pmState.proj!=='all'?_pmState.proj:'');}],
       ['pm-template','New project from a template',function(){pmLoad().then(function(){pmTemplateNewProject();});}]].reverse().forEach(function(x){list.unshift({id:x[0],group:'Project management',icon:'💼',title:'PM: '+x[1],run:x[2]});});
    }catch(_){}return list;};
  }
  // a link to the workspace from the Projects page header and project drawer
  if(typeof openProjectDetail==='function'){
    var od=openProjectDetail;
    window.openProjectDetail=function(pid){var r=od.apply(this,arguments);try{
      var row=Array.prototype.find.call(document.querySelectorAll('#drawer-content button'),function(b){return /AI Coach/i.test(b.textContent||'');});
      if(row&&!document.getElementById('pm-open-btn')){var b=document.createElement('button');b.id='pm-open-btn';b.className=row.className;b.textContent='💼 PM workspace';b.onclick=function(){if(typeof closeDrawer==='function')closeDrawer();openPM('p:'+pid,'overview');};row.parentNode.insertBefore(b,row);}
    }catch(_){}return r;};
  }
  // load in the background once signed in; pick up delegate replies while open
  setTimeout(function(){try{if(localStorage.getItem('lu_session'))pmLoad();}catch(_){}},4500);
  setInterval(function(){if(document.visibilityState!=='visible'||!PM.loaded)return;pmRefreshChanged().then(function(n){if(n&&typeof curScreen!=='undefined'&&curScreen==='pm'&&!document.getElementById('pm-modal'))pmRender();});},120000);
  // Help Center article (the assistant reads Help through _luKnowledgeHits)
  try{if(typeof HC_ARTICLES!=='undefined'&&Array.isArray(HC_ARTICLES)&&!HC_ARTICLES.some(function(a){return a.slug==='project-management';})){
    HC_ARTICLES.push({id:65,slug:'project-management',catId:10,title:'Project management — delegation, RACI, schedule, risks and budget',
      summary:'A project\'s workspace and the Portfolio: track work you hand to others (even people without LevelUp), RACI, RAID log and risk matrix, stakeholders and status reports, Gantt with critical path and baselines, WBS / DoD IMS with MS Project export, resources, budget with earned value, change requests, lessons, templates and meeting notes → action items.',
      tags:['project','projects','pm','project management','program','delegate','delegated','delegation','waiting','raci','raid','risk','risks','issue','stakeholder','status report','gantt','drag','schedule','critical path','baseline','ims','wbs','ms project','dod','dcma','schedule health','monte carlo','p80','contract','clin','cdrl','deliverable','invoice','funding','period of performance','control account','management reserve','earned schedule','p50','schedule risk','import','mpp','14 point','status date','actual start','actual finish','percent complete','cpli','bei','resource','resources','budget','evm','earned value','cpi','spi','change request','lessons','template','meeting notes','action items'],
      body:'## Project management\n\nClick any project on the **Projects** page to open its workspace, or open **Portfolio** in the sidebar for every project and program together (the Programs page moved there too). Pick a project at the top — LevelUp projects and **Atlas (CommunityForce)** projects are both listed — or **All projects** for the portfolio.\n\n## Delegate and track (Waiting on)\n\nIn any task press **🤝 Delegate** (or **Delegate something** on the Waiting on tab). Choose the person — a team member, someone from your Contacts, or anyone you add with an email address; they do **not** need LevelUp. Set when you expect it back and when to follow up. Tick **Email them now** to send the details.\n\n**Waiting on** lists everything you have handed off, grouped by person or project, with what is late and what is due a follow-up. **Follow up** emails the person; they just **reply** ("done", "Friday", "blocked on the client") and LevelUp reads the reply, updates the delegation and tells you. A "done" marks the task done. Turn on **Automatic follow-up emails** in the project\'s Settings tab to have LevelUp send follow-ups on the date for you. Your coach mentions late delegated work in its check-ins.\n\n## RACI\n\nAdd people as columns, then click a cell to mark **R**esponsible, **A**ccountable (exactly one), **C**onsulted, **I**nformed. The Check column flags rows with no or several Accountables. **Fill from assignments** starts it from task assignees and delegations. Export to Excel or print.\n\n## RAID log\n\nRisks (with a 5×5 probability × impact matrix), Issues, Assumptions and Decisions. A risk that happens becomes an issue in one click.\n\n## Stakeholders and reports\n\nPlace stakeholders on the influence/interest grid and plan who hears what and how often. **Reports → New status report** drafts a red/amber/green report from live data with AI; edit it, then **Email** it, save a **PDF**, or turn it into a **Slides** deck.\n\n## Schedule, WBS and IMS\n\n**Schedule** is a Gantt with dependency arrows, the **critical path** in red, float, milestones and **baselines** (save one, then see how far each item has slipped). Drag a bar to move it, drag its right edge to change its length, and drag its ● onto another bar to make that one follow it; click an arrow to change or remove a link. Arrow keys move a selected bar (Shift changes its length), and each drag can be undone. **WBS / IMS** holds the outline with durations in work days and predecessors ("3", "3SS", "3FS+2"). Two styles: **MS Project-style WBS** or **DoD IMS** (event → significant accomplishment → accomplishment criteria → task). Build it from the project\'s tasks, from your milestones, or draft it with AI. Export to **Excel** or **MS Project XML** (open it in Microsoft Project). **Import XML** brings a schedule in from Microsoft Project (save it there with File → Save As → XML): the outline, durations, links and lags, % complete, actual dates and its baseline.\n\n## Progress and schedule health\n\nOn **WBS / IMS** set each row\'s **% done**, **Actual start** and **Actual finish** — an actual finish marks the row done, and the schedule moves the rest of the plan from the real dates. The **Health** tab runs the DCMA 14-point check on the schedule against a **status date** you choose: missing logic, leads and lags, link types, constraints, high float, negative float, long tasks, dates that are already past, unassigned work, missed tasks, the critical path, CPLI and BEI. Each failing check lists the rows to fix. Save a baseline on the Schedule tab first for the last three. The MS Project XML export carries % done, actual dates and the baseline. **Schedule risk** (also on Health) runs 1,000 simulations with each open task somewhere between its optimistic and pessimistic length, and shows the P50 and P80 finish dates, the chance of making the planned, baseline or a target date, and which tasks most often drive the finish.\n\n## Resources and budget\n\n**Resources** shows each person\'s load per week against their capacity (allocations plus estimated work they own; Atlas team plans too). **Budget** holds planned lines and actual costs and works out **earned value**: CPI (cost efficiency), SPI (schedule efficiency) and the estimate at completion. Approved **change requests** add to the budget. Put a budget line on a WBS element to make it a **control account** (cost performance per part of the work), and mark a line **management reserve** to hold it outside the plan. The Budget tab also shows cost and schedule variance, three estimates at completion, the cost efficiency still needed (TCPI) and **earned schedule** — SPI(t) and the finish date at the current pace.\n\n## Contract\n\nThe **Contract** tab holds the contract number, customer, type, period of performance, ceiling, funding, CO and COR, plus CLINs, invoices and deliverables (CDRLs — one-off or monthly / quarterly / yearly; marking a recurring one submitted moves it to its next due date). It works out spending against funding, the monthly burn, when the funds run out, what is earned but not yet billed, and warns you — also on the Overview and in status reports — when funding will run out before the period of performance ends, the forecast needs more funding, a deliverable is overdue or an invoice is unpaid after 30 days.\n\n## Templates and meeting notes\n\n**All projects → Templates** creates a project with tasks, dependencies, RACI roles and risks from a template (client onboarding, ATO package, software release, proposal response — or save your own). **Action items from meeting notes** reads a note, finds who committed to what, and creates the tasks and delegations.'});
  }}catch(_){}
})();
