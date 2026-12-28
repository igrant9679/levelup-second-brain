// ═══════════════════════════════════════════════════════════════════════════
// TEAM UPDATES AND MESSAGES (build -354)
//
// One conversation, three places: the owner's task drawer, the window a teammate
// gets for a task that is shared with them, and the Messages page. On a task it
// holds status updates (on track / at risk / blocked / finished, with a date),
// questions, requests for an update and comments; between people, plain messages.
// Who may read what is decided on the server (routers/messages.ts, _core/chatStore.ts).
//
// A "box" (MSG.boxes[key]) is one conversation on screen: 'dr' the drawer, 'st' the
// teammate's window, 'pg' the page. Its parts are painted separately, so news
// arriving never touches what is being typed; drafts live in MSG.drafts.
//
// Loaded after app-meetings.js. Registers its own screen, sidebar row and palette
// entries. Markup uses _act() only; inputs are wired by delegated listeners below.
// What teammates wrote is always escaped.
// ═══════════════════════════════════════════════════════════════════════════
var MSG={list:[],names:{},loaded:false,loading:null,err:'',stamp:'',unread:0,boxes:{},drafts:{},filter:'all',q:'',open:null,who:'',proj:'',askedAt:0,dlg:null};
var MS_HEALTH=[['on_track','On track'],['at_risk','At risk'],['blocked','Blocked'],['done','Finished']];
var MS_EVERY=[[0,'Never'],[1,'Every workday'],[7,'Every week'],[14,'Every two weeks']];

function _msCss(){
  if(document.getElementById('lu-messages-css'))return;
  var s=document.createElement('style');s.id='lu-messages-css';
  s.textContent=[
  '.si[data-n="messages"] svg{stroke:#14b8a6}',
  'body.ms-solo .si[data-n="messages"]{display:none!important}',
  '.ms-chip{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;padding:2px 8px;border-radius:10px;border:1px solid var(--bd2);color:var(--t1);background:var(--s3);white-space:nowrap}',
  '.ms-chip i{width:8px;height:8px;border-radius:50%;background:var(--t3);flex:none}',
  '.ms-on_track i{background:var(--ok)}.ms-at_risk i{background:var(--warn)}.ms-blocked i{background:var(--red)}.ms-done i{background:var(--ac)}',
  '.ms-chip.new{border-color:var(--ac)}.ms-chip.wait{border-color:var(--warn)}',
  '.ms-box{display:flex;flex-direction:column;min-width:0;border:1px solid var(--bd1);border-radius:10px;background:var(--s1);color:var(--t1)}',
  '.ms-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 12px;border-bottom:1px solid var(--bd1)}',
  '.ms-head:empty{display:none}',
  '.ms-head .t{flex:1 1 180px;min-width:0}.ms-head .t b{display:block;font-size:14px;font-weight:700;overflow-wrap:anywhere}.ms-head .t span{font-size:12px;color:var(--t2);overflow-wrap:anywhere}',
  '.ms-head label{font-size:11px;color:var(--t2)}.ms-head select.inp{height:28px;font-size:12px;padding:0 24px 0 8px;line-height:normal;width:auto;margin:0}',
  '.ms-log{padding:8px 12px;max-height:340px;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:2px}',
  '.ms-log:focus-visible{outline:2px solid var(--ac);outline-offset:-2px}',
  '.ms-day{align-self:center;font-size:11px;color:var(--t2);padding:6px 0 2px}',
  '.ms-ev{align-self:center;font-size:12px;color:var(--t2);text-align:center;padding:4px 0;overflow-wrap:anywhere}',
  '.ms-m{display:flex;gap:8px;padding:6px 0;min-width:0}',
  '.ms-av{width:28px;height:28px;border-radius:50%;flex:none;overflow:hidden;background:#4f46e5;color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center}',
  '.ms-m .b{flex:1;min-width:0}',
  '.ms-m .w{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--t2)}.ms-m .w b{color:var(--t1);font-size:13px}',
  '.ms-m .x{font-size:13px;line-height:1.55;color:var(--t1);overflow-wrap:anywhere;margin-top:2px}.ms-m .x a{color:var(--ach);text-decoration:underline}',
  '.ms-m .q{font-size:12px;color:var(--t2);border-left:2px solid var(--bd2);padding-left:8px;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ms-m .gone{font-style:italic;color:var(--t2)}',
  '.ms-m .do{display:flex;gap:6px;flex-wrap:wrap;margin-top:5px}',
  '.ms-lnk{border:none;background:none;color:var(--t2);font:inherit;font-size:11px;padding:2px 4px;cursor:pointer;text-decoration:underline}.ms-lnk:hover{color:var(--t1)}',
  '.ms-sm{height:26px;font-size:12px;padding:0 10px}',
  '.ms-seen{align-self:flex-end;font-size:11px;color:var(--t2)}',
  '.ms-none{font-size:13px;color:var(--t2);padding:10px 0;line-height:1.5}',
  '.ms-comp{border-top:1px solid var(--bd1);padding:10px 12px}.ms-comp:empty{display:none}',
  '.ms-comp .modes,.ms-comp .hs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}',
  '.ms-comp .modes .btn[aria-pressed=true],.ms-comp .hs .btn[aria-pressed=true],.ms-tabs .btn[aria-pressed=true]{background:var(--s3);border-color:var(--ac);color:var(--t1);box-shadow:inset 0 0 0 1px var(--ac)}',
  '.ms-comp .hs .btn i{width:9px;height:9px;border-radius:50%;display:inline-block;margin-right:6px}',
  '.ms-comp textarea.inp{width:100%;box-sizing:border-box;min-height:56px;max-height:240px;resize:vertical;font-size:13px;line-height:1.5}',
  '.ms-comp .r{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px}.ms-comp .r .h{flex:1;font-size:11px;color:var(--t2);min-width:120px}',
  '.ms-comp .d{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;font-size:12px;color:var(--t2)}.ms-comp .d .inp{height:30px;width:auto;margin:0}',
  '.ms-re{display:flex;gap:8px;align-items:center;font-size:12px;color:var(--t2);border-left:3px solid var(--ac);padding:2px 0 2px 8px;margin-bottom:8px}.ms-re span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ms-err{color:var(--red);font-size:12px;margin-top:6px}',
  '.ms-strip{display:flex;gap:8px;align-items:center;flex-wrap:wrap;width:100%;text-align:left;font:inherit;font-size:12px;color:var(--t1);border:1px solid var(--bd1);border-left:3px solid #14b8a6;border-radius:8px;background:var(--s1);padding:7px 10px;margin:0 0 12px;cursor:pointer}',
  '.ms-strip .p{flex:1 1 120px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--t2)}',
  '.ms-old>summary{cursor:pointer;font-size:12px;color:var(--t2);margin:10px 0 6px}',
  // the teammate's window: the form and the conversation side by side when there is room
  '@media (min-width:1000px){.modal.ms-wide{width:960px}.modal.ms-wide .ms-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px;align-items:start}.modal.ms-wide .ms-split>div:first-child{max-width:none!important}}',
  '.ms-side h3{font-size:13px;font-weight:700;margin:16px 0 8px;color:var(--t1)}',
  // the page
  '#messages-main .ms-sub{font-size:12px;color:var(--t2);margin-top:2px}',
  '#messages-main .ms-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0}',
  '#messages-main .ms-cols{display:grid;grid-template-columns:minmax(260px,340px) minmax(0,1fr);gap:14px;height:calc(100vh - 210px);min-height:420px}',
  '#messages-main .ms-left{display:flex;flex-direction:column;gap:8px;min-height:0}',
  '#messages-main .ms-rows{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:6px;min-height:0}',
  '#messages-main .ms-row{display:flex;gap:10px;align-items:flex-start;width:100%;text-align:left;font:inherit;color:var(--t1);border:1px solid var(--bd1);border-radius:10px;background:var(--s1);padding:9px 11px;cursor:pointer;flex:none}',
  '#messages-main .ms-row:hover{background:var(--s2);border-color:var(--bd2)}#messages-main .ms-row[aria-current=true]{border-color:var(--ac);background:var(--s2)}',
  '#messages-main .ms-row .g{flex:1;min-width:0}#messages-main .ms-row .t{display:flex;gap:6px;align-items:baseline;font-size:13px;font-weight:600}#messages-main .ms-row .t span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#messages-main .ms-row .t time{font-size:11px;font-weight:400;color:var(--t2);white-space:nowrap}',
  '#messages-main .ms-row .l{font-size:12px;color:var(--t2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px}#messages-main .ms-row.un .l{color:var(--t1);font-weight:600}',
  '#messages-main .ms-row .c{display:flex;gap:5px;flex-wrap:wrap;margin-top:5px}#messages-main .ms-row .c:empty{display:none}',
  '#messages-main .ms-n{min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--ac);color:#fff;font-size:11px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box}',
  '#messages-main .ms-right{min-height:0;min-width:0;display:flex}#messages-main .ms-right>*{flex:1;min-width:0}',
  '#messages-main .ms-right .ms-box{height:100%;min-height:0}#messages-main .ms-right .ms-log{flex:1;max-height:none;min-height:0}',
  '#messages-main .ms-empty{border:1px dashed var(--bd2);border-radius:10px;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;text-align:center;padding:28px 18px;font-size:13px;line-height:1.55;color:var(--t2);min-height:200px}#messages-main .ms-empty h2{font-size:16px;color:var(--t1);margin:0}#messages-main .ms-empty p{margin:0;max-width:460px}',
  '#messages-main .ms-back{display:none}',
  '#messages-main .ms-st{border:1px solid var(--bd1);border-radius:10px;background:var(--s1);margin-bottom:8px;padding:10px 14px;display:grid;grid-template-columns:minmax(0,2.2fr) minmax(0,1fr) 104px minmax(0,2.4fr) auto;gap:4px 14px;align-items:center;font-size:12px;color:var(--t2)}',
  '#messages-main .ms-st .t{border:none;background:none;font:inherit;font-size:13px;font-weight:600;color:var(--t1);text-align:left;padding:0;cursor:pointer;overflow-wrap:anywhere}#messages-main .ms-st .t:hover{text-decoration:underline}',
  '#messages-main .ms-st .u{min-width:0;overflow-wrap:anywhere;line-height:1.5}#messages-main .ms-st .late{color:var(--red);font-weight:600}',
  '@media (max-width:900px){#messages-main .ms-cols{grid-template-columns:minmax(0,1fr);height:auto;min-height:0}#messages-main .ms-rows{overflow:visible}#messages-main .ms-cols.has-open .ms-left,#messages-main .ms-cols:not(.has-open) .ms-right{display:none}#messages-main .ms-page.has-open .ms-top{display:none}#messages-main .ms-cols.has-open .ms-right .ms-box{height:calc(100dvh - 160px);min-height:360px}#messages-main .ms-back{display:inline-flex}#messages-main .ms-st{grid-template-columns:minmax(0,1fr) auto}#messages-main .ms-st .u,#messages-main .ms-st .t{grid-column:1/-1}#messages-main .ms-st .btn{justify-self:start;width:auto;min-width:0}}',
  '#ms-modal{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:1000;display:flex;align-items:flex-start;justify-content:center;padding:6vh 12px;overflow-y:auto}',
  '#ms-modal .dlg{width:min(520px,100%);background:var(--s1);border:1px solid var(--bd2);border-radius:12px;padding:18px 20px;color:var(--t1);box-shadow:0 20px 60px rgba(0,0,0,.4)}',
  '#ms-modal h2{font-size:17px;font-weight:700;margin:0 0 12px}',
  '#ms-modal .f{margin-bottom:12px}#ms-modal .f>label{font-size:12px;font-weight:600;color:var(--t2);display:block;margin-bottom:4px}#ms-modal .inp{width:100%;box-sizing:border-box}#ms-modal textarea.inp{min-height:90px;resize:vertical;font-size:13px;line-height:1.5}',
  '#ms-modal .who{max-height:230px;overflow-y:auto;border:1px solid var(--bd1);border-radius:8px}',
  '#ms-modal .who label{display:flex;gap:10px;align-items:center;padding:7px 10px;font-size:13px;color:var(--t1);cursor:pointer;margin:0}#ms-modal .who label:hover{background:var(--s2)}#ms-modal .who input{width:16px;height:16px;flex:none}',
  ].join('\n');
  (document.head||document.documentElement).appendChild(s);
}

// ── who, when, what ─────────────────────────────────────────────────────────
function _msMe(){var n=Number(typeof D!=='undefined'&&D.creds&&D.creds.userId);return n>0?n:0;}
function _msName(id,names){
  id=Number(id);if(id===_msMe())return 'You';
  var n=(names&&names[id])||MSG.names[id];if(n)return n;
  var u=(typeof _workspaceMembers!=='undefined'&&_workspaceMembers||[]).find(function(x){return Number(x.id)===id;});
  return (u&&(u.name||u.email))||'A teammate';
}
function _msFirst(n){return String(n||'').split(/\s+/)[0]||n;}
function _msIni(n){return String(n||'?').split(/\s+/).map(function(x){return x.charAt(0);}).join('').slice(0,2).toUpperCase()||'?';}
function _msFace(id,names){
  var n=Number(id)===_msMe()?((D.creds&&D.creds.userName)||'You'):_msName(id,names),ini=_msIni(n);
  return '<span class="ms-av" aria-hidden="true">'+(typeof _picIn==='function'?_picIn({userId:Number(id),name:n},ini):esc(ini))+'</span>';
}
function _msMates(){var me=_msMe();return (typeof _workspaceMembers!=='undefined'&&_workspaceMembers||[]).filter(function(u){return u&&u.id!=null&&Number(u.id)!==me;});}
function _msClock(ms){return new Date(ms).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});}
function _msDayName(ms){
  var d=_ymd(new Date(ms)),y=new Date();if(d===_ymd(y))return 'Today';y.setDate(y.getDate()-1);if(d===_ymd(y))return 'Yesterday';
  return new Date(ms).toLocaleDateString([],{weekday:'short',month:'short',day:'numeric',year:new Date(ms).getFullYear()===new Date().getFullYear()?undefined:'numeric'});
}
function _msShort(ms){return _ymd(new Date(ms))===_ymd()?_msClock(ms):new Date(ms).toLocaleDateString([],{month:'short',day:'numeric'});}
function _msDate(s){var d=s&&_pd(s);return d&&!isNaN(d)?d.toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'}):String(s||'');}
function _msHealthLabel(h){var x=MS_HEALTH.find(function(y){return y[0]===h;});return x?x[1]:'';}
function _msHealthChip(h){var l=_msHealthLabel(h);return l?'<span class="ms-chip ms-'+esc(h)+'"><i></i>'+esc(l)+'</span>':'';}
function _msClip(s,n){s=String(s||'').replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'…':s;}
/** What somebody typed, for the page: escaped, with links and line breaks. */
function _msText(s){
  return esc(s).replace(/https?:\/\/(?:[^\s<&]|&amp;)+/g,function(u){
    var tail=(u.match(/[.,;:!?)\]]+$/)||[''])[0];if(tail)u=u.slice(0,-tail.length);
    return '<a href="'+u+'" target="_blank" rel="noopener noreferrer">'+u+'</a>'+tail;
  }).replace(/\n/g,'<br>');
}
/** One message as words after its writer's name (the same sentences as the emails: chatEvents.sentence). */
function _msSentence(m){
  var d=m.data||{},t=_msClip(m.text!=null?m.text:m.body,160),plus=function(s){return t?s+': '+t:s;},me=_msMe();
  if(m.deletedAt)return 'deleted a message';
  if(m.kind==='status')return plus((Number(m.userId)===me?'said it is ':'says it is ')+(_msHealthLabel(d.health)||'moving').toLowerCase()+(d.date?', expected '+_msDate(d.date):''));
  if(m.kind==='question')return plus('asks');
  if(m.kind==='ask')return plus(Number(m.userId)===me?'asked for an update':'would like an update');
  if(m.kind==='handoff')return plus((d.to||[]).indexOf(me)>=0?'handed this over to you':'handed this over');
  if(m.kind==='event')return d.assigned?(d.assigned.indexOf(me)>=0?'assigned this to you':'assigned this to '+d.assigned.map(function(x){return _msName(x);}).join(', ')):'changed the status to '+_msClip(d.status,40);
  return t;
}
function _msTitle(t){
  if(t.kind==='task')return t.title||'Task';
  var me=_msMe(),others=(t.people||[]).filter(function(x){return Number(x)!==me;}).map(function(x){return _msName(x);});
  return t.kind==='direct'?(others[0]||'Former teammate'):(t.title||others.map(_msFirst).join(', ')||'Group');
}
function _msThreadOf(ownerId,taskId){return MSG.list.find(function(t){return t.kind==='task'&&Number(t.taskOwnerId)===Number(ownerId)&&String(t.taskId)===String(taskId);})||null;}
/** Account ids a task of mine is shared with. */
function _msOthers(t){var me=_msMe(),ids=(Array.isArray(t.assignees)?t.assignees:[]).concat(t.primaryAssigneeId!=null?[t.primaryAssigneeId]:[]).map(Number);return ids.filter(function(x,i){return x>0&&x!==me&&ids.indexOf(x)===i;});}
function _msOnPage(){return typeof curScreen!=='undefined'&&curScreen==='messages';}
function _msOut(id){return 'ms-box-'+id;}

// ── loading ─────────────────────────────────────────────────────────────────
function msLoad(){
  if(!_msMe()||typeof _trpc!=='function')return Promise.resolve();
  if(MSG.loading)return MSG.loading;
  MSG.loading=_trpc('messages.list',{}).then(function(r){
    if(!r||!Array.isArray(r.threads))throw new Error('No answer');
    MSG.list=r.threads;Object.assign(MSG.names,r.names||{});MSG.stamp=r.stamp||'';MSG.unread=Number(r.unread)||0;MSG.loaded=true;MSG.err='';
  }).catch(function(e){MSG.err=String(e&&e.message||e);}).then(function(){MSG.loading=null;_msNews();_msBadge();if(_msOnPage())msRender();});
  return MSG.loading;
}
function _msBadge(){
  try{document.body.classList.toggle('ms-solo',!MSG.list.length&&!_msMates().length);}catch(_){}
  try{if(typeof updateSidebarBadges==='function')updateSidebarBadges();}catch(_){}
}
/** Every 15 seconds; asks the server once a minute, or each time while a conversation is on screen. */
function _msTick(force){
  if(document.visibilityState!=='visible'||!_msMe())return;
  var keys=Object.keys(MSG.boxes).filter(_msVisible);
  if(!force&&!keys.length&&Date.now()-MSG.askedAt<60000)return;
  MSG.askedAt=Date.now();
  if(!MSG.loaded){msLoad();return;}
  _trpc('messages.stamp',{}).then(function(r){
    var moved=!!(r&&r.stamp&&r.stamp!==MSG.stamp);
    if(moved)msLoad();
    // a conversation I only look at (not one of its people) has no stamp of mine
    keys.forEach(function(k){var b=MSG.boxes[k];if(!b||b.busy)return;if(moved||(b.view&&!(b.view.thread&&b.view.thread.member)&&Date.now()-b.at>60000))_msFetch(k);});
  }).catch(function(){});
}

// ── news: toast and bell ────────────────────────────────────────────────────
function _msAlertsOn(){return !(D.prefs&&D.prefs.notifications&&D.prefs.notifications.messageAlerts===false);}
/** Which conversations have something this browser has not told yet, and the newest message id. Pure. */
function _msFresh(list,told,me,showing){
  var max=told||0;(list||[]).forEach(function(t){if(t.last)max=Math.max(max,t.last.id);});
  // the first look on a browser is not news
  var fresh=told==null?[]:(list||[]).filter(function(t){return t.unread>0&&!t.muted&&t.last&&t.last.id>told&&Number(t.last.userId)!==me&&!showing(t.id);});
  return {max:max,fresh:fresh};
}
function _msNews(){
  try{
    var me=_msMe();if(!me||!MSG.loaded)return;
    var k='lu_ms_told:'+me,v=localStorage.getItem(k);
    var r=_msFresh(MSG.list,v==null?null:Number(v)||0,me,_msShowing);
    try{localStorage.setItem(k,String(r.max));}catch(_){}
    if(!r.fresh.length)return;
    if(r.fresh.some(function(t){return t.kind==='task';})&&typeof _loadSharedTasks==='function')_loadSharedTasks();
    if(!_msAlertsOn()||typeof toast!=='function'||(typeof isInQuietHours==='function'&&isInQuietHours()))return;
    if(r.fresh.length===1){var t=r.fresh[0];toast({type:'info',title:'💬 '+_msNewsTitle(t),msg:_msNewsText(t),duration:12000,actions:[{label:'Open',primary:true,onClick:function(){msGo(t.id);}}]});}
    else toast({type:'info',title:'💬 News in '+r.fresh.length+' conversations',msg:r.fresh.slice(0,3).map(_msTitle).join(' · '),duration:12000,actions:[{label:'Show',primary:true,onClick:function(){MSG.filter='unread';msGo(null);}}]});
  }catch(e){console.warn('[messages] news',e);}
}
function _msNewsTitle(t){return t.kind==='direct'?_msTitle(t):_msName(t.last.userId)+(t.kind==='task'?' on “':' in “')+_msClip(_msTitle(t),60)+'”';}
function _msNewsText(t){var s=_msSentence(t.last);return s.charAt(0).toUpperCase()+s.slice(1);}
function _msNoticeItems(){
  if(!_msAlertsOn())return [];
  return MSG.list.filter(function(t){return t.unread>0&&!t.muted&&t.last;}).slice(0,20).map(function(t){
    return {id:'ms-'+t.id+'-'+t.last.id,type:'info',icon:'💬',title:_msNewsTitle(t),body:_msNewsText(t),time:typeof _shareAgo==='function'?_shareAgo(t.last.at):'',read:false,action:function(){toggleNotifPanel();msGo(t.id);}};
  });
}

// ── one conversation ────────────────────────────────────────────────────────
function _msVisible(key){
  var b=MSG.boxes[key],el=b&&document.getElementById(_msOut(key));if(!el||!el.offsetParent)return false;
  if(key==='dr')return !!document.querySelector('#drawer-ov.show');
  if(key==='st')return !!document.querySelector('#modal-capture.show');
  return _msOnPage();
}
function _msShowing(threadId){return Object.keys(MSG.boxes).some(function(k){var v=MSG.boxes[k].view;return v&&v.thread&&v.thread.id===threadId&&MSG.boxes[k].seen&&_msVisible(k);});}
function _msDraftKey(b){return b.view&&b.view.task?'task:'+b.view.task.ownerUserId+':'+b.view.task.taskId:b.target.taskId!=null?'task:'+b.target.ownerUserId+':'+b.target.taskId:'t:'+b.target.threadId;}
function _msDraft(b){return MSG.drafts[_msDraftKey(b)]||'';}
function _msMount(host,key,target,opts){
  _msCss();
  var old=MSG.boxes[key];if(old&&old.io)try{old.io.disconnect();}catch(_){}
  var b=MSG.boxes[key]={key:key,target:target,opts:opts||{},view:null,err:'',note:'',mode:'',health:'',date:'',replyTo:null,editing:null,editText:'',busy:false,seen:false,at:0};
  host.innerHTML='<section class="ms-box" id="'+_msOut(key)+'" aria-label="Conversation"><div class="ms-head"></div><div class="ms-log" role="log" tabindex="0" aria-label="Messages"><div class="ms-none"><span class="lu-skel" role="status" aria-label="Loading"><i></i><i></i><i></i></span></div></div><div class="ms-comp"></div></section>';
  // read = the conversation itself was on screen, not only the task it hangs under
  var log=host.querySelector('.ms-log');
  if(typeof IntersectionObserver==='function'){b.io=new IntersectionObserver(function(es){if(es.some(function(e){return e.isIntersecting;})){b.seen=true;_msRead(b);}},{threshold:.15});b.io.observe(log);}
  else b.seen=true;
  return _msFetch(key);
}
function _msFetch(key){
  var b=MSG.boxes[key];if(!b)return Promise.resolve();
  var target=b.view&&b.view.thread?{threadId:b.view.thread.id}:b.target;
  return _trpc('messages.open',{target:target}).then(function(r){
    if(MSG.boxes[key]!==b||!r)return;
    b.err='';_msTake(b,r);_msPaint(key);_msRead(b);
  }).catch(function(e){if(MSG.boxes[key]===b){b.err=String(e&&e.message||e);_msPaint(key);}});
}
/** A fresh view from the server; messages loaded earlier with "Show earlier" stay. */
function _msTake(b,r){
  var o=b.view,first=!o;
  if(o&&o.thread&&r.thread&&o.thread.id===r.thread.id&&r.messages.length){
    var from=r.messages[0].id,older=o.messages.filter(function(m){return m.id<from;});
    if(older.length){r.messages=older.concat(r.messages);r.more=o.more;}
    r.names=Object.assign({},o.names,r.names);
  }
  b.view=r;b.at=Date.now();Object.assign(MSG.names,r.names||{});
  if(first||!_msModes(b).some(function(m){return m[0]===b.mode;}))b.mode=_msModes(b)[0][0];
}
function _msRead(b){
  var v=b.view;if(!v||!v.thread||!v.thread.member||!b.seen||!v.messages.length||!_msVisible(b.key)||document.visibilityState!=='visible')return;
  var last=v.messages[v.messages.length-1].id;if(last<=v.thread.readTo)return;
  v.thread.readTo=last;
  _trpc('messages.read',{threadId:v.thread.id,lastId:last},'mutation').then(function(r){
    if(!r)return;MSG.stamp=r.stamp;MSG.unread=Number(r.unread)||0;
    var t=MSG.list.find(function(x){return x.id===v.thread.id;});if(t&&(!t.last||t.last.id<=last))t.unread=0;
    _msBadge();if(_msOnPage())_msPaintList();
  }).catch(function(){v.thread.readTo=0;});
}
/** What can be written here: [kind, tab, button, placeholder]. */
function _msModes(b){
  var v=b.view,t=v&&v.task;
  if(!t)return [['comment','Message','Send','Write a message']];
  var C=['comment','Comment','Post','Write a comment'],Q=['question','Question','Ask','What do you need to know?'],
      A=['ask','Ask for an update','Ask for an update','Anything in particular? (optional)'],S=['status',t.mine?'My update':'Update','Send update','What is done, what is next, what is in the way? (optional)'];
  if(t.mine)return v.people.length>1?[C,A,Q,S]:[C,S];
  return t.canAsk&&t.assignees.indexOf(_msMe())<0?[C,Q,A,S]:[S,Q,C];
}
function _msPaint(key,only){
  var b=MSG.boxes[key],el=document.getElementById(_msOut(key));if(!b||!el)return;
  if(!only||only==='head')el.querySelector('.ms-head').innerHTML=_msHeadHtml(b);
  if((!only||only==='log')&&!b.editing){
    var log=el.querySelector('.ms-log'),end=!b.painted||log.scrollHeight-log.scrollTop-log.clientHeight<60;
    log.innerHTML=_msLogHtml(b);b.painted=true;if(end)log.scrollTop=log.scrollHeight;
  }
  // the composer keeps its place and its cursor when only the messages moved
  var comp=el.querySelector('.ms-comp'),want=_msCompKey(b);
  if(only==='comp'||(!only&&comp.getAttribute('data-k')!==want)){comp.innerHTML=_msCompHtml(b);comp.setAttribute('data-k',want);}
  if(typeof _picLate==='function'&&_msMates().length)_picLate();
}
function _msCompKey(b){return b.view?[b.mode,b.view.task?'t'+_msModes(b).length:'p',!!b.busy].join('|'):(b.err?'err':'');}
function _msHeadHtml(b){
  var v=b.view;if(!v)return '';
  var t=v.task,th=v.thread,page=b.key==='pg',out='';
  var others=v.people.filter(function(x){return Number(x)!==_msMe();}).map(function(x){return _msName(x,v.names);});
  if(page){
    var title=t?t.title:_msTitle({kind:th.kind,title:th.title,people:v.people});
    var sub=t?[t.status,t.due?'due '+_msDate(t.due):'',others.length?'with '+others.join(', '):''].filter(Boolean).join(' · '):(th.kind==='group'?others.join(', '):'Only the two of you can read this');
    out+='<button type="button" class="btn btn-s ms-sm ms-back"'+_act('msClose',[])+'>← All</button><div class="t"><b>'+esc(title)+'</b><span>'+esc(sub)+'</span></div>';
    if(t)out+='<button type="button" class="btn btn-s ms-sm"'+_act('msTask',[t.ownerUserId,t.taskId])+'>Open the task</button>';
  }
  if(t&&t.mine&&v.people.length>1&&!t.done){
    var ev=th?th.everyDays:0,id='ms-every-'+b.key;
    out+='<label for="'+id+'">Ask for an update</label><select class="inp" id="'+id+'" data-ms="every" data-k="'+b.key+'">'+MS_EVERY.map(function(e){return '<option value="'+e[0]+'"'+(e[0]===ev?' selected':'')+'>'+e[1]+'</option>';}).join('')+'</select>'+(ev&&th.dueDay?'<span style="font-size:11px;color:var(--t2)">next '+esc(_msDate(th.dueDay))+'</span>':'');
  }else if(t&&!t.mine&&th&&th.everyDays&&th.dueDay&&!t.done)out+='<span style="font-size:12px;color:var(--t2)">'+esc(_msFirst(_msName(t.ownerUserId,v.names)))+' would like an update '+esc((MS_EVERY.find(function(e){return e[0]===th.everyDays;})||[0,''])[1].toLowerCase())+' · next '+esc(_msDate(th.dueDay))+'</span>';
  if(page&&th&&th.member)out+='<button type="button" class="btn btn-s ms-sm" aria-pressed="'+!!th.muted+'" title="'+(th.muted?'Alerts for this conversation are off':'No more alerts for this conversation')+'"'+_act('msMute',[b.key])+'>'+(th.muted?'🔕 Muted':'🔔 Mute')+'</button>'+(th.kind==='group'?'<button type="button" class="btn btn-s ms-sm"'+_act('msLeave',[b.key])+'>Leave</button>':'');
  return out;
}
function _msLogHtml(b){
  var v=b.view;
  if(!v)return '<div class="ms-none">'+esc(b.err)+' <button type="button" class="btn btn-s ms-sm"'+_act('msAgain',[b.key])+'>Try again</button></div>';
  var me=_msMe(),t=v.task,out='',day='',byId={};
  v.messages.forEach(function(m){byId[m.id]=m;});
  if(v.more)out+='<div class="ms-day"><button type="button" class="btn btn-s ms-sm"'+_act('msMore',[b.key])+'>Show earlier</button></div>';
  if(!v.messages.length)out+='<div class="ms-none">'+(t?(t.mine?'No updates yet. '+esc(v.people.filter(function(x){return Number(x)!==me;}).map(function(x){return _msFirst(_msName(x,v.names));}).join(' and ')||'Nobody')+' can report how it is going and ask questions here.':'Tell '+esc(_msFirst(_msName(t.ownerUserId,v.names)))+' how it is going, or ask a question.'):'No messages yet. Say hello.')+'</div>';
  v.messages.forEach(function(m){
    var d=_msDayName(m.createdAt);if(d!==day){day=d;out+='<div class="ms-day">'+esc(d)+'</div>';}
    var mine=Number(m.userId)===me,x=m.data||{},who=_msName(m.userId,v.names);
    if(m.kind==='event'){out+='<div class="ms-ev">'+esc(who+' '+(x.assigned?'assigned this to '+x.assigned.map(function(i){return Number(i)===me?'you':_msName(i,v.names);}).join(', '):'changed the status'+(x.from?' from '+x.from:'')+' to '+(x.status||'')))+' · '+esc(_msClock(m.createdAt))+'</div>';return;}
    var chips='',acts='';
    if(!m.deletedAt){
      if(m.kind==='status')chips+=_msHealthChip(x.health)+(x.date?'<span>expected '+esc(_msDate(x.date))+'</span>':'');
      else if(m.kind==='question')chips+='<span class="ms-chip">Question</span>';
      else if(m.kind==='ask')chips+='<span>'+(x.auto?'regular request for an update':mine?'asked for an update':'would like an update')+'</span>';
      else if(m.kind==='handoff')chips+='<span class="ms-chip">Handed over'+((x.to||[]).indexOf(me)>=0?' to you':'')+'</span>';
      if(x.via==='email')chips+='<span>by email</span>';
      if(m.kind==='question'||(m.kind==='ask'&&!x.auto)){
        if(x.open)chips+='<span class="ms-chip wait">'+(mine?'Waiting for an answer':'Needs an answer')+'</span>';
        else chips+='<span>· '+(x.answeredBy?'answered by '+esc(Number(x.answeredBy)===me?'you':_msFirst(_msName(x.answeredBy,v.names))):'closed')+'</span>';
      }
      if(x.open&&!mine)acts+='<button type="button" class="btn btn-p ms-sm"'+_act('msReply',[b.key,m.id])+'>'+(m.kind==='ask'?'Give an update':'Answer')+'</button>';
      if(x.open&&(mine||(t&&t.mine)))acts+='<button type="button" class="btn btn-s ms-sm" title="No answer is needed any more"'+_act('msSettle',[b.key,m.id])+'>Close</button>';
      if(m.kind==='status'&&x.date&&t&&t.mine&&!mine&&!t.done&&x.date!==t.due)acts+='<button type="button" class="btn btn-s ms-sm"'+_act('msUseDate',[b.key,x.date])+'>Make '+esc(_msDate(x.date))+' the due date</button>';
    }
    var re=x.replyTo&&byId[x.replyTo];
    out+='<div class="ms-m" data-mid="'+Number(m.id)+'">'+_msFace(m.userId,v.names)+'<div class="b"><div class="w"><b>'+esc(who)+'</b><time datetime="'+new Date(m.createdAt).toISOString()+'">'+esc(_msClock(m.createdAt))+'</time>'+(m.editedAt&&!m.deletedAt?'<span>(edited)</span>':'')+chips+
      (mine&&!m.deletedAt?'<span style="margin-left:auto">'+(x.auto?'':'<button type="button" class="ms-lnk"'+_act('msEdit',[b.key,m.id])+'>Edit</button>')+'<button type="button" class="ms-lnk"'+_act('msDelete',[b.key,m.id])+'>Delete</button></span>':'')+'</div>'+
      (re?'<div class="q">'+esc(_msFirst(_msName(re.userId,v.names)))+': '+esc(_msClip(re.body||(re.kind==='ask'?'would like an update':''),120))+'</div>':'')+
      (m.deletedAt?'<div class="x gone">Message deleted</div>':m.body?'<div class="x">'+_msText(m.body)+'</div>':'')+(acts?'<div class="do">'+acts+'</div>':'')+'</div></div>';
  });
  var last=v.messages[v.messages.length-1];
  if(last&&Number(last.userId)===me&&last.kind!=='event'){
    var seen=Object.keys(v.read||{}).filter(function(u){return v.read[u]>=last.id;}).map(function(u){return _msFirst(_msName(u,v.names));});
    if(seen.length)out+='<div class="ms-seen">Seen by '+esc(seen.join(', '))+'</div>';
  }
  return out;
}
function _msCompHtml(b){
  var v=b.view;if(!v)return '';
  var modes=_msModes(b),m=modes.find(function(x){return x[0]===b.mode;})||modes[0],k=b.key,re=b.replyTo&&v.messages.find(function(x){return x.id===b.replyTo;}),dis=b.busy?' disabled':'';
  var ph=re&&b.mode==='comment'?'Your answer':m[3];
  return (modes.length>1?'<div class="modes" role="group" aria-label="What to send">'+modes.map(function(x){return '<button type="button" class="btn btn-s ms-sm" aria-pressed="'+(x[0]===m[0])+'"'+_act('msMode',[k,x[0]])+'>'+esc(x[1])+'</button>';}).join('')+'</div>':'')+
    (re?'<div class="ms-re"><span>Answering '+esc(_msFirst(_msName(re.userId,v.names)))+(re.body?': '+esc(_msClip(re.body,100)):'')+'</span><button type="button" class="ms-lnk"'+_act('msReplyOff',[k])+'>Cancel</button></div>':'')+
    (m[0]==='status'?'<div class="hs" role="group" aria-label="How is it going?">'+MS_HEALTH.map(function(h){return '<button type="button" class="btn btn-s ms-sm ms-'+h[0]+'" aria-pressed="'+(b.health===h[0])+'"'+_act('msHealth',[k,h[0]])+'><i></i>'+h[1]+'</button>';}).join('')+'</div>'+
      (b.health&&b.health!=='done'?'<div class="d"><label for="ms-date-'+k+'">Expected to be finished</label><input type="date" class="inp" id="ms-date-'+k+'" data-ms="date" data-k="'+k+'" value="'+esc(b.date)+'"><span>(optional)</span></div>':'')+
      (b.health==='done'&&v.task&&!v.task.done?'<div class="d">This also marks the task as done.</div>':''):'')+
    '<textarea class="inp" id="ms-text-'+k+'" data-ms="text" data-k="'+k+'" maxlength="8000" aria-label="'+esc(ph)+'" placeholder="'+esc(ph)+'"'+dis+'>'+esc(_msDraft(b))+'</textarea>'+
    (b.note?'<div class="ms-err" role="alert">'+esc(b.note)+'</div>':'')+
    '<div class="r"><span class="h">'+(_msTouch()?'':'Enter sends, Shift + Enter starts a new line')+'</span><button type="button" class="btn btn-p ms-sm" style="height:30px"'+dis+_act('msSend',[k])+'>'+(b.busy?'Sending…':esc(re&&b.mode==='comment'?'Answer':m[2]))+'</button></div>';
}
function _msTouch(){try{return matchMedia('(pointer:coarse)').matches;}catch(_){return false;}}
function _msFocus(key){var t=document.getElementById('ms-text-'+key);if(t){t.focus();try{t.setSelectionRange(t.value.length,t.value.length);}catch(_){}}}
function msMode(key,mode){var b=MSG.boxes[key];if(!b)return;b.mode=mode;b.note='';if(mode!=='comment'&&mode!=='status')b.replyTo=null;_msPaint(key,'comp');_msFocus(key);}
function msHealth(key,h){var b=MSG.boxes[key];if(!b)return;b.health=h;b.note='';_msPaint(key,'comp');_msFocus(key);}
function msReply(key,id){
  var b=MSG.boxes[key],m=b&&b.view&&b.view.messages.find(function(x){return x.id===id;});if(!m)return;
  b.replyTo=id;b.mode=m.kind==='ask'?'status':'comment';b.note='';_msPaint(key,'comp');
  var c=document.querySelector('#'+_msOut(key)+' .ms-comp');if(c&&c.scrollIntoView)c.scrollIntoView({block:'nearest'});
  _msFocus(key);
}
function msReplyOff(key){var b=MSG.boxes[key];if(b){b.replyTo=null;_msPaint(key,'comp');}}
function msAgain(key){var b=MSG.boxes[key];if(b){b.err='';_msFetch(key);}}
function msMore(key){
  var b=MSG.boxes[key],v=b&&b.view;if(!v||!v.thread||!v.messages.length)return;
  _trpc('messages.open',{target:{threadId:v.thread.id},before:v.messages[0].id}).then(function(r){
    if(MSG.boxes[key]!==b||!r)return;
    var log=document.querySelector('#'+_msOut(key)+' .ms-log'),from=log?log.scrollHeight-log.scrollTop:0;
    b.view.messages=r.messages.concat(b.view.messages);b.view.more=r.more;Object.assign(b.view.names,r.names);
    _msPaint(key,'log');if(log)log.scrollTop=log.scrollHeight-from;
  }).catch(function(e){toast({type:'error',title:'Could not load',msg:String(e&&e.message||e)});});
}
async function msSend(key){
  var b=MSG.boxes[key],v=b&&b.view;if(!v||b.busy)return;
  var t=v.task,kind=b.mode,health=b.health,text=_msDraft(b).trim();
  b.note=kind==='status'&&!health?'Choose how it is going first.':!text&&(kind==='comment'||kind==='question')?'Write something first.':'';
  if(b.note){_msPaint(key,'comp');return;}
  b.busy=true;_msPaint(key,'comp');
  try{
    if(t&&t.mine)await _pushKeyToServer('tasks'); // the server decides by the saved task
    var r=await _trpc('messages.post',{target:v.thread?{threadId:v.thread.id}:b.target,kind:kind,text:text,health:kind==='status'?health:undefined,date:kind==='status'&&b.date?b.date:undefined,replyTo:b.replyTo||undefined},'mutation');
    delete MSG.drafts[_msDraftKey(b)];
    b.replyTo=null;b.health='';b.date='';b.busy=false;b.painted=false;b.seen=true;
    _msTake(b,r);
    if(kind==='status'&&health==='done')_msFinished(b,r);
    if(r.statusError)toast({type:'warning',title:'Update sent, but the task is not marked done',msg:r.statusError,duration:9000});
  }catch(e){b.busy=false;b.note=String(e&&e.message||e);}
  if(MSG.boxes[key]!==b)return;
  _msPaint(key,'head');_msPaint(key,'log');_msPaint(key,'comp');
  if(!_msTouch())_msFocus(key);
  msLoad();
}
/** "Finished": my own task is marked done here; a teammate's was marked by the server, so what is on screen follows. */
function _msFinished(b,r){
  var t=r.task;if(!t)return;
  if(t.mine){
    var own=(D.tasks||[]).find(function(x){return String(x.id)===String(t.taskId);});
    if(own&&own.status!=='Done'){setTaskStatus(own,'Done');t.status='Done';t.done=true;}
  }else if(r.taskStatus)(D._sharedTasks||[]).forEach(function(x){if(String(x.id)===String(t.taskId)&&Number(x._sharedFromUserId)===Number(t.ownerUserId))x.status=r.taskStatus;});
  if(!t.done)return;
  var sel=document.getElementById(b.key==='dr'?'dr-status':b.key==='st'?'st-status':'');if(sel)sel.value='Done';
  try{if(typeof curScreen!=='undefined'&&curScreen==='tasks'&&typeof renderCurrentTaskView==='function')renderCurrentTaskView();}catch(_){}
}
function msEdit(key,id){
  var b=MSG.boxes[key],m=b&&b.view&&b.view.messages.find(function(x){return x.id===id;}),el=document.querySelector('#'+_msOut(key)+' [data-mid="'+Number(id)+'"] .b');if(!m||!el)return;
  if(b.editing){b.editing=null;_msPaint(key,'log');el=document.querySelector('#'+_msOut(key)+' [data-mid="'+Number(id)+'"] .b');}
  b.editing=id;b.editText=m.body;
  var x=el.querySelector('.x');if(!x){x=document.createElement('div');x.className='x';el.appendChild(x);}
  x.innerHTML='<textarea class="inp" data-ms="edit" data-k="'+key+'" maxlength="8000" aria-label="Edit the message" style="width:100%;box-sizing:border-box;min-height:56px;font-size:13px">'+esc(m.body)+'</textarea><div class="do"><button type="button" class="btn btn-p ms-sm"'+_act('msEditSave',[key])+'>Save</button><button type="button" class="btn btn-s ms-sm"'+_act('msEditOff',[key])+'>Cancel</button></div>';
  var ta=x.querySelector('textarea');if(ta)ta.focus();
}
function msEditOff(key){var b=MSG.boxes[key];if(b){b.editing=null;_msPaint(key,'log');}}
function msEditSave(key){var b=MSG.boxes[key];if(!b||!b.editing)return;_msDo(key,'messages.edit',{messageId:b.editing,text:b.editText});}
function msDelete(key,id){if(confirm('Delete this message for everyone?'))_msDo(key,'messages.remove',{messageId:id});}
function msSettle(key,id){_msDo(key,'messages.settle',{messageId:id});}
function _msDo(key,path,input){
  var b=MSG.boxes[key];if(!b)return Promise.resolve();
  return _trpc(path,input,'mutation').then(function(r){
    if(MSG.boxes[key]!==b||!r)return;b.editing=null;_msTake(b,r);
    // the server sends the newest 60: a change further up is applied here
    _msPaint(key);msLoad();
  }).catch(function(e){toast({type:'error',title:'That did not work',msg:String(e&&e.message||e)});});
}
function msMute(key){
  var b=MSG.boxes[key],th=b&&b.view&&b.view.thread;if(!th)return;
  _trpc('messages.mute',{threadId:th.id,muted:!th.muted},'mutation').then(function(r){th.muted=!!(r&&r.muted);_msPaint(key,'head');msLoad();}).catch(function(e){toast({type:'error',title:'That did not work',msg:String(e&&e.message||e)});});
}
function msLeave(key){
  var b=MSG.boxes[key],th=b&&b.view&&b.view.thread;if(!th||!confirm('Leave this conversation? You won’t see what is written in it from now on.'))return;
  _trpc('messages.leave',{threadId:th.id},'mutation').then(function(){MSG.list=MSG.list.filter(function(t){return t.id!==th.id;});msClose();msLoad();}).catch(function(e){toast({type:'error',title:'That did not work',msg:String(e&&e.message||e)});});
}
/** The date a teammate expects becomes my task's due date. */
function msUseDate(key,date){
  var b=MSG.boxes[key],t=b&&b.view&&b.view.task,own=t&&(D.tasks||[]).find(function(x){return String(x.id)===String(t.taskId);});
  if(!own){toast('The task isn’t in this list yet. Try again in a moment.');return;}
  own.due=date;if(own.endDate)own.endDate=date;own.updatedAt=new Date().toISOString();save('tasks');
  t.due=date;var f=key==='dr'&&document.getElementById('dr-due');if(f)f.value=date;
  _msPaint(key,'head');_msPaint(key,'log');toast('📅 Due date is now '+_msDate(date));
  try{if(typeof curScreen!=='undefined'&&curScreen==='tasks'&&typeof renderCurrentTaskView==='function')renderCurrentTaskView();}catch(_){}
}
async function _msRhythm(key,every){
  var b=MSG.boxes[key],t=b&&b.view&&b.view.task;if(!t)return;
  try{
    await _pushKeyToServer('tasks');
    var r=await _trpc('messages.rhythm',{ownerUserId:t.ownerUserId,taskId:t.taskId,everyDays:every},'mutation');
    if(MSG.boxes[key]!==b)return;_msTake(b,r);_msPaint(key,'head');
    toast(every?'🔁 LevelUp asks for an update '+MS_EVERY.find(function(e){return e[0]===every;})[1].toLowerCase()+'. The next one is due '+_msDate(r.thread.dueDay)+'.':'No regular updates any more');
  }catch(e){toast({type:'error',title:'That did not work',msg:String(e&&e.message||e)});_msPaint(key,'head');}
}

// ── on a task ───────────────────────────────────────────────────────────────
/** The line at the top of my task: how it stands, and the way down to the conversation. */
function _msStripHtml(t){
  var th=_msThreadOf(_msMe(),t.id),names=_msOthers(t).map(function(x){return _msFirst(_msName(x));});
  var bits='';
  if(th&&th.health)bits+=_msHealthChip(th.health.health);
  if(th&&th.unread)bits+='<span class="ms-chip new">'+th.unread+' new</span>';
  if(th&&th.open)bits+='<span class="ms-chip wait">'+th.open+' open</span>';
  var p=th&&th.last?_msName(th.last.userId)+' '+_msSentence(th.last)+' · '+_msShort(th.last.at):'No updates yet'+(names.length?' from '+names.join(', '):'');
  return '<button type="button" class="ms-strip"'+_act('msJump',[])+'><span aria-hidden="true">💬</span>'+bits+'<span class="p">'+esc(p)+'</span><span>Team updates ↓</span></button>';
}
function msJump(){var el=document.getElementById(_msOut('dr'));if(el)el.scrollIntoView({behavior:'smooth',block:'center'});}
function _msInDrawer(t){
  delete MSG.boxes.dr;
  if(!_msMe()||!(_msOthers(t).length||_msThreadOf(_msMe(),t.id)))return; // a task of mine alone stays as it was
  var box=document.getElementById('task-comments'),field=box&&box.closest('.field');if(!field)return;
  _msCss();
  var h=document.querySelector('#drawer-content h2');if(h)h.insertAdjacentHTML('afterend',_msStripHtml(t));
  var div=document.createElement('div');div.className='field';div.innerHTML='<label>Team updates <span style="font-size:11px;font-weight:400;color:var(--t2)">Everyone on this task can read and write here</span></label><div class="ms-host"></div>';
  field.parentNode.insertBefore(div,field);
  // what was here before is the owner's alone: it says so, folded away
  var det=document.createElement('details');det.className='ms-old';det.innerHTML='<summary>Your own comments ('+(t.comments||[]).length+'), which only you see</summary>';
  field.parentNode.insertBefore(det,field);det.appendChild(field);
  var lab=field.querySelector('label');if(lab)lab.style.display='none';
  _msMount(div.querySelector('.ms-host'),'dr',{ownerUserId:_msMe(),taskId:String(t.id)});
}
function _msInWindow(t){
  delete MSG.boxes.st;
  var mc=document.getElementById('modal-content'),form=mc&&mc.firstElementChild,owner=Number(t&&t._sharedFromUserId);
  if(!form||!owner||!document.getElementById('st-title')||t.id==null)return;
  _msCss();
  var split=document.createElement('div');split.className='ms-split';
  mc.insertBefore(split,form);split.appendChild(form);
  var side=document.createElement('div');side.className='ms-side';side.innerHTML='<h3>'+(owner===_msMe()?'Team updates':'Updates and questions')+'</h3><div class="ms-host"></div>';
  // side by side when there is room; on a phone reporting comes first, changing the task after it
  if(window.innerWidth>=1000)split.appendChild(side);
  else{split.insertBefore(side,form);var h=side.querySelector('h3');h.style.marginTop='4px';h.innerHTML=esc(t.title||'Task')+'<span style="display:block;font-size:12px;font-weight:400;color:var(--t2);margin-top:2px">'+(owner===_msMe()?'Team updates':'From '+esc(_msName(owner)))+'</span>';}
  mc.classList.add('ms-wide');
  _msMount(side.querySelector('.ms-host'),'st',{ownerUserId:owner,taskId:String(t.id)});
}
/** For a shared task's card in the lists. */
function _msCardChips(t){
  var th=_msThreadOf(t._sharedFromUserId,t.id);if(!th)return '';
  return (th.unread?'<span class="ms-chip new">💬 '+th.unread+' new</span>':'')+(th.health&&!(th.task&&th.task.done)?_msHealthChip(th.health.health):'')+(th.open?'<span class="ms-chip wait">'+th.open+' open</span>':'');
}
async function msTask(ownerId,taskId){
  if(Number(ownerId)===_msMe()){
    var own=(D.tasks||[]).find(function(x){return String(x.id)===String(taskId);});
    if(own)openDrawer('task',own);else toast('That task isn’t in your list any more.');return;
  }
  var find=function(){return (D._sharedTasks||[]).findIndex(function(x){return String(x.id)===String(taskId)&&Number(x._sharedFromUserId)===Number(ownerId);});};
  var i=find();if(i<0&&typeof _loadSharedTasks==='function'){await _loadSharedTasks();i=find();}
  if(i<0){toast('That task isn’t shared with you any more.');return;}
  _openSharedTaskView(i);
}
/** After a hand-off to a teammate with an account (app-pm.js): the instructions start the task's conversation. */
async function msHandedOff(t,userId,note,emailed){
  try{
    await _pushKeyToServer('tasks');
    await _trpc('messages.post',{target:{ownerUserId:_msMe(),taskId:String(t.id)},kind:'handoff',to:Number(userId),text:String(note||'').slice(0,8000),emailed:!!emailed},'mutation');
    msLoad();
  }catch(e){console.warn('[messages] hand-off not written to the task',e&&e.message);}
}

// ── the page ────────────────────────────────────────────────────────────────
function msRender(){
  var main=document.getElementById('messages-main');if(!main)return;
  _msCss();
  var key=MSG.filter==='status'?'status':'conv:'+(MSG.open||'')+':'+(MSG.loaded||MSG.err?1:0);
  if(main.getAttribute('data-k')===key&&main.querySelector('.ms-page')){_msPaintHead();if(MSG.filter==='status')_msPaintStatus();else _msPaintList();return;}
  main.setAttribute('data-k',key);
  main.innerHTML='<div class="ms-page'+(MSG.open?' has-open':'')+'"><div class="ms-top"></div>'+(MSG.filter==='status'?'<div class="ms-status"></div>':
    '<div class="ms-cols'+(MSG.open?' has-open':'')+'"><div class="ms-left"><input class="inp" type="search" data-ms="q" aria-label="Search conversations" placeholder="Search conversations" value="'+esc(MSG.q)+'" style="height:32px;font-size:12px"><div class="ms-rows"></div></div><div class="ms-right"></div></div>')+'</div>';
  _msPaintHead();
  delete MSG.boxes.pg;
  if(MSG.filter==='status'){_msPaintStatus();return;}
  _msPaintList();
  var right=main.querySelector('.ms-right');
  if(MSG.open)_msMount(right,'pg',{threadId:MSG.open});
  else right.innerHTML='<div class="ms-empty">'+(_msMates().length||MSG.list.length?'<h2>Choose a conversation</h2><p>Updates and questions on tasks you share are here next to your messages with teammates.</p>':
    '<h2>Nobody to write to yet</h2><p>You are the only one in this workspace. Invite somebody on the Team page, then hand them a task or send them a message.</p>')+'</div>';
}
function _msPaintHead(){
  var el=document.querySelector('#messages-main .ms-top');if(!el)return;
  var tabs=[['all','All'],['unread','Unread'+(MSG.unread?' ('+MSG.unread+')':'')],['tasks','Tasks'],['people','People'],['status','Handed-out tasks']];
  el.innerHTML='<div class="ph-r" style="gap:8px;flex-wrap:wrap"><div><h1 style="font-size:22px;font-weight:700">💬 Messages</h1><div class="ms-sub">Updates and questions on your tasks, and messages with your team</div></div>'+
    '<button type="button" class="btn btn-p" style="height:32px;font-size:12px"'+_act('msNew',[])+'>＋ New message</button></div>'+
    '<div class="ms-tabs" role="group" aria-label="Show">'+tabs.map(function(t){return '<button type="button" class="btn btn-s ms-sm" aria-pressed="'+(MSG.filter===t[0])+'"'+_act('msFilter',[t[0]])+'>'+esc(t[1])+'</button>';}).join('')+'</div>';
}
function _msRowsOf(){
  var q=MSG.q.trim().toLowerCase(),f=MSG.filter;
  return MSG.list.filter(function(t){
    if(f==='unread'&&!t.unread&&t.id!==MSG.open)return false;
    if(f==='tasks'&&t.kind!=='task')return false;
    if(f==='people'&&t.kind==='task')return false;
    return !q||(_msTitle(t)+' '+(t.people||[]).map(function(x){return _msName(x);}).join(' ')+' '+(t.last?t.last.text:'')).toLowerCase().indexOf(q)>=0;
  });
}
function _msPaintList(){
  var el=document.querySelector('#messages-main .ms-rows');if(!el)return;
  if(!MSG.loaded&&!MSG.err){el.innerHTML='<span class="lu-skel rows" role="status" aria-label="Loading"><i></i><i></i><i></i><i></i></span>';return;}
  if(!MSG.loaded){el.innerHTML='<div class="ms-none">Your conversations could not be loaded: '+esc(MSG.err)+' <button type="button" class="btn btn-s ms-sm"'+_act('msLoad',[])+'>Try again</button></div>';return;}
  var rows=_msRowsOf(),top=el.scrollTop;
  el.innerHTML=rows.map(function(t){
    var others=(t.people||[]).filter(function(x){return Number(x)!==_msMe();});
    var face=t.kind==='task'?'<span class="ms-av" aria-hidden="true" style="background:var(--s3)">✅</span>':t.kind==='group'?'<span class="ms-av" aria-hidden="true" style="background:var(--s3)">👥</span>':_msFace(others[0]);
    var l=t.last?_msName(t.last.userId)+(t.last.kind==='comment'&&t.last.text?': ':' ')+_msSentence(t.last):'No messages yet';
    return '<button type="button" class="ms-row'+(t.unread?' un':'')+'" aria-current="'+(t.id===MSG.open)+'"'+_act('msOpen',[t.id])+'>'+face+'<span class="g" style="display:block"><span class="t"><span>'+esc(_msTitle(t))+'</span>'+(t.muted?'<span aria-label="muted">🔕</span>':'')+'<time>'+esc(_msShort(t.lastAt))+'</time>'+(t.unread?'<span class="ms-n" aria-label="'+t.unread+' unread">'+(t.unread>99?'99+':t.unread)+'</span>':'')+'</span><span class="l" style="display:block">'+esc(l)+'</span>'+
      '<span class="c">'+(t.health&&!(t.task&&t.task.done)?_msHealthChip(t.health.health):'')+(t.task&&t.task.done?'<span class="ms-chip ms-done"><i></i>Done</span>':'')+(t.open?'<span class="ms-chip wait">'+t.open+' open</span>':'')+'</span></span></button>';
  }).join('')||'<div class="ms-none">'+(MSG.q?'Nothing matches “'+esc(MSG.q)+'”.':MSG.filter==='unread'?'You have read everything.':MSG.filter==='people'?'No messages with teammates yet.':'No conversations yet. They start when a task is shared, or with New message.')+'</div>';
  el.scrollTop=top;
}
/** My tasks that other people have, with how each stands: what needs me first. Pure except for D and MSG. */
function _msHandedOut(){
  var me=_msMe(),today=_ymd();
  return (D.tasks||[]).filter(function(t){return t&&t.status!=='Done'&&_msOthers(t).length;}).map(function(t){
    var th=_msThreadOf(me,t.id),h=th&&th.health,due=String(t.due||'').slice(0,10);
    var rank=h&&h.health==='blocked'?0:th&&th.unread?1:h&&h.health==='at_risk'?2:due&&due<today?3:!h?4:5;
    return {t:t,th:th,h:h,due:due,late:!!due&&due<today,rank:rank,who:_msOthers(t)};
  }).sort(function(a,b){return a.rank-b.rank||(a.due||'9999').localeCompare(b.due||'9999');});
}
function _msPaintStatus(){
  var el=document.querySelector('#messages-main .ms-status');if(!el)return;
  var all=_msHandedOut(),who={},proj={};
  all.forEach(function(r){r.who.forEach(function(w){who[w]=1;});if(r.t.projectId!=null)proj[r.t.projectId]=1;});
  var rows=all.filter(function(r){return (!MSG.who||r.who.indexOf(Number(MSG.who))>=0)&&(!MSG.proj||String(r.t.projectId)===MSG.proj);});
  var pn=function(id){var p=(D.projects||[]).find(function(x){return String(x.id)===String(id);});return p?p.name:'Project';};
  var pick=function(k,label,ids,name,val){return '<select class="inp" data-ms="'+k+'" aria-label="'+label+'" style="height:30px;font-size:12px;width:auto;line-height:normal;padding:0 24px 0 8px"><option value="">'+label+': all</option>'+ids.map(function(i){return '<option value="'+esc(i)+'"'+(String(i)===val?' selected':'')+'>'+esc(name(i))+'</option>';}).join('')+'</select>';};
  if(!all.length){el.innerHTML='<div class="ms-empty"><h2>No tasks with teammates</h2><p>Open a task and choose somebody under “Shared with”, or press Hand off. How it is going then shows here.</p></div>';return;}
  el.innerHTML='<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">'+pick('who','Person',Object.keys(who),function(i){return _msName(i);},MSG.who)+(Object.keys(proj).length?pick('proj','Project',Object.keys(proj),pn,MSG.proj):'')+'</div>'+
    (rows.map(function(r){
      var h=r.h;
      return '<div class="ms-st"><button type="button" class="t"'+_act('msTask',[_msMe(),String(r.t.id)])+'>'+esc(r.t.title||'Untitled')+'</button><span>'+esc(r.who.map(function(w){return _msName(w);}).join(', '))+'</span><span class="'+(r.late?'late':'')+'">'+(r.due?(r.late?'was due ':'due ')+esc(_msShort(_pd(r.due).getTime())):'no due date')+'</span>'+
        '<span class="u">'+(h?_msHealthChip(h.health)+' '+(h.date?'expected '+esc(_msShort(_pd(h.date).getTime()))+' · ':'')+esc(typeof _shareAgo==='function'?_shareAgo(h.at):'')+(h.text?'<br>'+esc(_msClip(h.text,160)):''):'No update yet')+(r.th&&r.th.open?' <span class="ms-chip wait">'+r.th.open+' open</span>':'')+(r.th&&r.th.unread?' <span class="ms-chip new">'+r.th.unread+' new</span>':'')+'</span>'+
        '<button type="button" class="btn btn-s ms-sm"'+(r.th?_act('msOpen',[r.th.id]):_act('msTask',[_msMe(),String(r.t.id)]))+'>Conversation</button></div>';
    }).join('')||'<div class="ms-none">No task matches these filters.</div>');
}
function msFilter(f){MSG.filter=f;if(f==='status')MSG.open=null;msRender();}
function msOpen(id){MSG.open=Number(id);if(MSG.filter==='status')MSG.filter='all';msRender();}
function msClose(){MSG.open=null;msRender();}
/** From anywhere: this conversation, or just the page. */
function msGo(id){
  if(id)MSG.open=Number(id);
  if(id&&MSG.filter==='status')MSG.filter='all';
  if(_msOnPage())msRender();else if(typeof nav==='function')nav('messages');
}

// ── new message ─────────────────────────────────────────────────────────────
function msNew(){MSG.dlg={to:[],q:'',title:'',text:'',err:'',busy:false};_msDlg();}
function msTo(userId){
  _trpc('messages.start',{to:[Number(userId)]},'mutation').then(function(r){return msLoad().then(function(){msGo(r.threadId);});}).catch(function(e){toast({type:'error',title:'That did not work',msg:String(e&&e.message||e)});});
}
function msDlgClose(){MSG.dlg=null;var m=document.getElementById('ms-modal');if(m)m.remove();}
function _msDlgWho(){
  var d=MSG.dlg,q=d.q.trim().toLowerCase();
  return _msMates().filter(function(u){return !q||(String(u.name||'')+' '+String(u.email||'')).toLowerCase().indexOf(q)>=0;}).map(function(u){
    return '<label><input type="checkbox" data-ms="to" value="'+Number(u.id)+'"'+(d.to.indexOf(Number(u.id))>=0?' checked':'')+'>'+_msFace(u.id,(function(){var o={};o[u.id]=u.name||u.email;return o;})())+'<span>'+esc(u.name||u.email)+'</span></label>';
  }).join('')||'<div class="ms-none" style="padding:10px">'+(_msMates().length?'Nobody by that name.':'You are the only one in this workspace. Invite somebody on the Team page first.')+'</div>';
}
function _msDlg(){
  _msCss();var d=MSG.dlg,m=document.getElementById('ms-modal');
  if(!m){m=document.createElement('div');m.id='ms-modal';m.setAttribute('role','dialog');m.setAttribute('aria-modal','true');m.setAttribute('aria-label','New message');document.body.appendChild(m);m.addEventListener('mousedown',function(e){if(e.target===m&&!(MSG.dlg&&MSG.dlg.text))msDlgClose();});}
  m.innerHTML='<div class="dlg"><h2>New message</h2>'+
    '<div class="f"><label for="ms-dlg-q">To</label><input class="inp" type="search" id="ms-dlg-q" data-ms="dq" placeholder="Search your team" value="'+esc(d.q)+'" style="margin-bottom:6px"><div class="who" role="group" aria-label="Teammates">'+_msDlgWho()+'</div></div>'+
    '<div class="f" id="ms-dlg-g"'+(d.to.length>1?'':' hidden')+'><label for="ms-dlg-t">Name of the group (optional)</label><input class="inp" id="ms-dlg-t" data-ms="dt" maxlength="120" value="'+esc(d.title)+'"></div>'+
    '<div class="f"><label for="ms-dlg-x">Message</label><textarea class="inp" id="ms-dlg-x" data-ms="dx" maxlength="8000">'+esc(d.text)+'</textarea></div>'+
    '<div style="font-size:12px;color:var(--t2);margin-bottom:12px">Only the people in a conversation can read it. For something about a task, write on the task itself: everyone on it sees it there.</div>'+
    (d.err?'<div class="ms-err" role="alert" style="margin-bottom:10px">'+esc(d.err)+'</div>':'')+
    '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn btn-s"'+_act('msDlgClose',[])+'>Cancel</button><button type="button" class="btn btn-p"'+(d.busy?' disabled':'')+_act('msDlgSend',[])+'>'+(d.busy?'Sending…':'Send')+'</button></div></div>';
  if(!d.shown){d.shown=true;var f=document.getElementById('ms-dlg-q');if(f&&!_msTouch())f.focus();}
}
async function msDlgSend(){
  var d=MSG.dlg;if(!d||d.busy)return;
  d.err=!d.to.length?'Choose who it goes to.':!d.text.trim()?'Write something first.':'';
  if(d.err){_msDlg();return;}
  d.busy=true;_msDlg();
  try{
    var r=await _trpc('messages.start',{to:d.to,title:d.to.length>1?d.title:undefined},'mutation');
    await _trpc('messages.post',{target:{threadId:r.threadId},text:d.text},'mutation');
    msDlgClose();await msLoad();msGo(r.threadId);
  }catch(e){d.busy=false;d.err=String(e&&e.message||e);if(MSG.dlg===d)_msDlg();}
}

// ── wiring ──────────────────────────────────────────────────────────────────
(function(){
  _msCss();
  try{SM.messages='s-messages';}catch(_){}
  try{if(typeof PAGE_ACCENT_DEFAULTS==='object')PAGE_ACCENT_DEFAULTS.messages='#14b8a6';}catch(_){}
  if(!document.getElementById('s-messages')){
    var div=document.createElement('div');div.className='scr';div.id='s-messages';
    div.innerHTML='<div class="bg"><nav class="sb" data-sb></nav><main class="mn" id="messages-main"></main></div>';
    var near=document.getElementById('s-mail');
    if(near&&near.parentNode)near.parentNode.insertBefore(div,near);else (document.querySelector('.app')||document.body).appendChild(div);
  }
  try{
    var tpl=document.getElementById('sb-tpl');
    if(tpl&&tpl.content&&!tpl.content.querySelector('.si[data-n="messages"]')){
      var before=tpl.content.querySelector('.si[data-n="tasks"]'); // under Tasks: the Comms group starts folded, which would hide the count
      if(before)before.insertAdjacentHTML('afterend','<div class="si" data-n="messages" title="Messages: updates and questions on tasks, and messages with your team"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5z"/></svg><span class="l">Messages</span><span class="badge" id="badge-messages" style="display:none"></span></div>');
    }
  }catch(_){}
  try{if(typeof LU_PAGES!=='undefined'&&Array.isArray(LU_PAGES)&&!LU_PAGES.some(function(p){return p.id==='messages';})){var i=LU_PAGES.findIndex(function(p){return p.id==='tasks';});LU_PAGES.splice(i>=0?i+1:LU_PAGES.length,0,{id:'messages',label:'Messages',group:'work',nav:true,core:false,rail:false});}}catch(_){}
  // a teammate has to be able to answer: Messages is on at every detail level and in every role preset
  try{[typeof LU_LEVELS!=='undefined'?LU_LEVELS:[],typeof LU_PRESETS!=='undefined'?LU_PRESETS:[]].forEach(function(list){(Array.isArray(list)?list:[]).forEach(function(x){if(x&&Array.isArray(x.pages)&&x.pages.indexOf('tasks')>=0&&x.pages.indexOf('messages')<0)x.pages.push('messages');});});}catch(_){}
  if(typeof renderScreen==='function'){
    var orig=renderScreen;
    window.renderScreen=function(s){var r=orig.apply(this,arguments);if(s==='messages'){try{msRender();if(!MSG.loaded||Date.now()-MSG.askedAt>10000){MSG.askedAt=Date.now();msLoad();}}catch(e){console.error('[messages] render failed',e);}}return r;};
  }
  try{if(typeof curScreen!=='undefined'&&curScreen&&typeof initSidebars==='function')initSidebars(curScreen);}catch(_){}
  // the task drawer, and the window for a task somebody else owns
  if(typeof openDrawer==='function'){
    var od=openDrawer;
    window.openDrawer=function(type,item){var r=od.apply(this,arguments);try{if(type==='task'&&item&&item.id!=null)_msInDrawer(item);else delete MSG.boxes.dr;}catch(e){console.error('[messages] drawer',e);}return r;};
  }
  if(typeof _openSharedTaskView==='function'){
    var os=_openSharedTaskView;
    window._openSharedTaskView=async function(idx){var r=await os.apply(this,arguments);try{_msInWindow((D._sharedTasks||[])[idx]);}catch(e){console.error('[messages] window',e);}return r;};
    // the window is shared by every dialog: it is wide only for this one
    try{new MutationObserver(function(){var m=document.getElementById('modal-content');if(m&&m.classList.contains('ms-wide')&&!m.querySelector('.ms-split'))m.classList.remove('ms-wide');}).observe(document.getElementById('modal-content'),{childList:true});}catch(_){}
  }
  if(typeof updateSidebarBadges==='function'){
    var ub=updateSidebarBadges;
    window.updateSidebarBadges=function(){var r=ub.apply(this,arguments);try{setBadge('badge-messages',MSG.unread);}catch(_){}return r;};
  }
  if(typeof buildNotifs==='function'){
    var bn=buildNotifs;
    window.buildNotifs=function(){var list=bn.apply(this,arguments)||[];try{
      var snoozed=getSnoozedNotifs();list.unshift.apply(list,_msNoticeItems().filter(function(n){return !snoozed[n.id];}));
    }catch(_){}return list;};
  }
  if(typeof buildSearchIndex==='function'){
    var bs=buildSearchIndex;
    window.buildSearchIndex=function(){var items=bs.apply(this,arguments);try{
      items.push.apply(items,MSG.list.slice().sort(function(a,b){return a.id-b.id;}).map(function(t){
        return {type:'Conversation',icon:'💬',label:_msTitle(t),meta:t.kind==='task'?'Updates on a task':'Messages',tags:(t.people||[]).map(function(x){return _msName(x);}).join(' '),body:t.last?_msClip(t.last.text,200):'',action:function(){msGo(t.id);}};
      }));
    }catch(_){}return items;};
  }
  if(typeof _cmdpActions==='function'){
    var oc=_cmdpActions;
    window._cmdpActions=function(){var list=oc();try{if(_msMates().length)list.unshift({id:'ms-new',group:'Create',icon:'💬',title:'Message a teammate',run:function(){msNew();}});}catch(_){}return list;};
  }
  document.addEventListener('input',function(e){
    var t=e.target,k=t&&t.getAttribute&&t.getAttribute('data-ms');if(!k)return;
    var b=MSG.boxes[t.getAttribute('data-k')],d=MSG.dlg;
    if(k==='text'&&b)MSG.drafts[_msDraftKey(b)]=t.value;
    else if(k==='edit'&&b)b.editText=t.value;
    else if(k==='date'&&b)b.date=/^\d{4}-\d{2}-\d{2}$/.test(t.value)?t.value:'';
    else if(k==='q'){MSG.q=t.value;_msPaintList();}
    else if(d&&k==='dt')d.title=t.value;
    else if(d&&k==='dx')d.text=t.value;
    else if(d&&k==='dq'){d.q=t.value;var w=document.querySelector('#ms-modal .who');if(w)w.innerHTML=_msDlgWho();}
  });
  document.addEventListener('change',function(e){
    var t=e.target,k=t&&t.getAttribute&&t.getAttribute('data-ms');if(!k)return;
    if(k==='every')_msRhythm(t.getAttribute('data-k'),Number(t.value));
    else if(k==='who'){MSG.who=t.value;_msPaintStatus();}
    else if(k==='proj'){MSG.proj=t.value;_msPaintStatus();}
    else if(k==='to'&&MSG.dlg){
      var id=Number(t.value),d=MSG.dlg;d.to=d.to.filter(function(x){return x!==id;});if(t.checked)d.to.push(id);
      var g=document.getElementById('ms-dlg-g');if(g)g.hidden=d.to.length<2;
    }
  });
  document.addEventListener('keydown',function(e){
    if(e.key==='Escape'&&MSG.dlg){e.stopPropagation();msDlgClose();return;}
    var t=e.target,k=t&&t.getAttribute&&t.getAttribute('data-ms');if(k!=='text'&&k!=='edit')return;
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!_msTouch()){e.preventDefault();if(k==='text')msSend(t.getAttribute('data-k'));else msEditSave(t.getAttribute('data-k'));}
    else if(e.key==='Escape'&&k==='edit'){e.stopPropagation();msEditOff(t.getAttribute('data-k'));}
  },true);
  setInterval(_msTick,15000);
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible'&&Date.now()-MSG.askedAt>15000)_msTick(true);});
  (function start(n){if(_msMe()){MSG.askedAt=Date.now();msLoad();return;}if(n<240)setTimeout(function(){start(n+1);},5000);})(0);
  // ?thread=<id> (a push or an email) opens that conversation; anything else the page
  var go=function(dl){
    var tries=0;(function wait(){
      if(++tries>600)return;
      if(!_msMe()||typeof nav!=='function'){setTimeout(wait,500);return;}
      if(!MSG.loaded&&!MSG.err&&tries<20){msLoad();setTimeout(wait,500);return;}
      msGo(/^\d+$/.test(dl)?Number(dl):null);
    })();
  };
  try{
    var q=new URLSearchParams(location.search),dl=q.get('thread');
    if(dl){q.delete('thread');history.replaceState(null,'',location.pathname+(q.toString()?'?'+q:'')+location.hash);setTimeout(function(){go(dl);},800);}
  }catch(_){}
  try{if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('message',function(e){var m=e.data&&e.data.type==='lu-open'&&/[?&]thread=(\d+)/.exec(String(e.data.url||''));if(m)go(m[1]);});}catch(_){}
})();
