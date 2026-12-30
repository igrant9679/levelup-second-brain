// ═══════════════════════════════════════════════════════════════════════════
// LEVELUP COACH — the assistant as a personal/professional coach (build -211)
//
// Layers on top of app-agent.js (loads after it) and turns the assistant from
// a tool you have to drive into a coach that drives with you:
//   • MEMORY — D.prefs.coach.profile {fields, facts[]}. The model learns about
//     the user in every conversation through instant, silent tools (remember /
//     forget / set_profile) and the profile rides in every system prompt.
//   • INTERVIEW — a resumable get-to-know-you conversation over COACH_AREAS,
//     one question at a time with tappable options; ends by building a starter
//     structure (programs, projects, goals, habits, clusters).
//   • PLAYBOOKS — "Coach me on…" sessions (plan my day, prioritize, goals,
//     habits, ideas, organize my life, money, weekly review, check-in). A
//     session is a MODE (D.prefs.coach.mode) whose guide is appended to the
//     system prompt until it ends, is replaced, or goes stale.
//   • AUTONOMY — ask | auto | full, stored as the agent's own flags
//     (aiAgent.autoWrite / aiAgent.autoDelete) so there is one source of truth.
//     "full" lets deletes run without a card; every agent delete is snapshotted
//     into D.coachTrash (its own synced list since -275, audit F73 — it used to
//     ride in prefs and add up to ~1.5 MB) so it can be restored after a reload.
//
// Everything here wraps app-agent/part1/part2 functions by global
// reassignment (the same pattern app-agent.js uses on part2). app-agent.js is
// untouched apart from the autoDelete gate, so scripts/check-ai-agent.mjs
// still exercises the agent exactly as before.
// ═══════════════════════════════════════════════════════════════════════════

var COACH_AREAS=[
  {id:'basics',label:'You & your roles',learn:'what they do (every "hat": jobs, companies, side projects, family roles), what a typical week looks like, what they want LevelUp to help with most'},
  {id:'career',label:'Career & experience',learn:'what they have done: roles held, companies and years, skills, credentials, achievements they are proud of, what they want next in their career'},
  {id:'work',label:'Work & business',learn:'their organisations and responsibilities, the projects/programs in flight, who they work with, what is stuck or keeping them up at night'},
  {id:'goals',label:'Goals & ambitions',learn:'what they want in 90 days, 1 year and 3–5 years — career, business, personal, health, relationships, money — and why each matters'},
  {id:'life',label:'Life & people',learn:'family and key relationships, commitments outside work, what recharges them, what they want more or less of'},
  {id:'habits',label:'Health & habits',learn:'sleep, exercise, routines that work, habits they have tried and dropped, what they want to build or break'},
  {id:'money',label:'Money',learn:'their money goals (debt payoff, savings, investing, income targets), what stresses them about money, how hands-on they want to be. NEVER ask for account numbers or passwords.'},
  {id:'schedule',label:'Your day & energy',learn:'when they start and stop work, peak-energy hours, meeting load, when they want check-ins, weekends on or off'},
  {id:'style',label:'How to coach you',learn:'tone (gentle / direct / tough-love), how much to push, how they respond to reminders, what has made past coaching or tools fail them'}
];

var COACH_PLAYBOOKS=[
  {id:'interview',icon:'👋',title:'Get to know me',start:"Let's do the get-to-know-you interview.",
    guide:'(built at run time — see _coachInterviewGuide)'},
  {id:'plan_day',icon:'☀️',title:'Plan my day',start:'Coach me: plan my day.',
    guide:'GOAL: a realistic plan for today in under 3 minutes. 1) call status if you have not. 2) Look at overdue, due today, My Day, calendar events, capacity, habits pending, bills due. 3) Pick the ONE most important task and two supporting ones (fit them into free time; respect peak-energy hours from the profile), say why in one line each. 4) Act: put them in My Day, set priority High on the one, block time for it, and move anything that cannot fit to a sensible later date. 5) Name the first 25-minute step to start right now. Ask at most one question (e.g. "anything I don\'t know about today?").'},
  {id:'prioritize',icon:'🎯',title:'Prioritize my tasks',start:'Coach me: help me prioritize my tasks.',
    guide:'GOAL: a clean, honest priority order. 1) list open tasks (and overdue). 2) Sort them Eisenhower-style using the profile\'s goals and roles: do now / schedule / delegate / drop. 3) Act: set priorities, due dates and My Day for the "do now" ones; mark obvious dead items as Someday (do not delete unless the user says). 4) Show the top 5 with one-line reasons. 5) If several tasks are vague, ask which to clarify first.'},
  {id:'goals',icon:'🏔',title:'Set my goals',start:'Coach me: help me set my goals.',
    guide:'GOAL: 1–3 meaningful goals the user believes in. 1) Ask which life area matters most right now (options from the profile). 2) Turn the answer into a SMART goal: outcome, measure, deadline, why it matters — one question at a time. 3) Act: create the goal with a target and due date, 3 milestones as tasks, and the first next action in My Day. 4) Offer a weekly check-in habit for it. Remember the why with remember.'},
  {id:'habits',icon:'🔁',title:'Build the right habits',start:'Coach me: which habits should I build?',
    guide:'GOAL: 2–3 tiny habits that serve their goals. 1) Read goals, current habits and the profile (energy, schedule, past failures). 2) Recommend habits that are small (≤10 min), tied to an existing cue ("after coffee…"), and linked to a goal — explain the link in one line. 3) Act: create them with cadence and a target time; suggest retiring habits with long-broken streaks. 4) Ask how they want to be reminded.'},
  {id:'idea',icon:'💡',title:'Flesh out an idea',start:'Coach me: help me flesh out an idea.',
    guide:'GOAL: turn a rough idea into a decision. 1) Ask which idea (offer the latest sparks from the Ideas page, or "a new one"). 2) Ask, one at a time: the problem, who it is for, why now, what it would take, biggest risk. 3) Score it with ICE (impact/confidence/ease 1–10) and say what the score means. 4) Act: update or create the idea with the answers, a note capturing the thinking (or a mind map), and 1–3 next-step tasks if it is worth pursuing — or recommend parking it.'},
  {id:'organize',icon:'🗂',title:'Organize my life',start:'Coach me: help me organize my life into programs, projects and clusters.',
    guide:'GOAL: a structure where everything has a home. Model: PROGRAM = an area of responsibility / hat (a company, a role, family, health, finances); PROJECT = an outcome with an end inside a program; CLUSTER = a working group of tasks (a context or theme). 1) list programs, projects and clusters; read the profile\'s roles. 2) Propose the structure in one compact list (create what is missing, merge or rename duplicates, name projects with no next action). 3) Act: create programs and link their projects, create clusters, file loose tasks into projects/clusters (move_to_cluster, update_task project). 4) Finish with the 3 projects that need a next action and add one each.'},
  {id:'money',icon:'💰',title:'Money check-up',start:'Coach me: give me a money check-up.',
    guide:'GOAL: the user knows exactly where money stands and the 1–3 moves that matter. 1) status (money), report_data/list for bills, budgets, accounts, savings goals. 2) Report: this month spent vs income, budget categories over, bills due in 7 days, debt/savings progress vs their money goals in the profile. 3) Recommend concrete moves (pay X before Y, cut Z, raise a budget, add a savings goal). 4) Act on the bookkeeping parts (set budgets, add bills or savings goals, add a reminder task). Never move real money; this app only tracks it.'},
  {id:'weekly',icon:'🗓',title:'Weekly review',start:'Coach me through my weekly review.',
    guide:'GOAL: close the week and set up the next. Steps, one at a time, with a short summary of the data at each: 1) wins — what got done (done7d, goals moved); 2) decisions — list notes with filter decisions: say what was decided and why, ask for a missing reason (update_note why), and for those to look back on ask how it turned out (update_note outcome); skip if there are none; 3) loose ends — overdue and inbox; 4) goals and habits — on track or not; 5) money — the week in spending; 6) next week — pick 3 outcomes. Act as you go: reschedule, clear inbox items into projects, set next week\'s top 3 as tasks with dates, and a journal entry summarising the week.'},
  {id:'checkin',icon:'⏱',title:'Check in with me',start:'Coach me: quick check-in.',
    guide:'GOAL: a 60-second course correction. Ask what they are working on right now (offer their My Day tasks as options plus "something else"). Then: if they are on track, encourage and name the next step; if stuck, help unblock in one move (split the task, time-box, or switch); if drifting, bring them back to the one thing that matters today. Act on what they agree to (complete, reschedule, start a timer via block_time).'}
];

// ─── prefs ─────────────────────────────────────────────────────────────────
function _coachPrefs(){
  D.prefs=D.prefs||{};
  var c=D.prefs.coach;
  if(!c||typeof c!=='object')c=D.prefs.coach={};
  if(!c.profile||typeof c.profile!=='object')c.profile={};
  if(!Array.isArray(c.profile.facts))c.profile.facts=[];
  if(!c.profile.fields||typeof c.profile.fields!=='object')c.profile.fields={};
  if(!c.interview||typeof c.interview!=='object')c.interview={};
  if(!c.interview.done||typeof c.interview.done!=='object')c.interview.done={};
  return c;
}
// The assistant's trash (audit F73): D.coachTrash = [{id, ent, item, at, label}],
// saved with save('coachTrash'). Never D.prefs.coach.trash again.
function _coachTrash(){if(!Array.isArray(D.coachTrash))D.coachTrash=[];return D.coachTrash;}
function _coachTrashSave(){try{save('coachTrash');}catch(_){}}
function _coachSave(){try{save('prefs');}catch(_){}}
// Autonomy lives in the agent's own flags so the ⚙ popover and this stay in step.
function _coachAutonomy(){var p=(typeof _agentPrefs==='function')?_agentPrefs():{};return p.autoDelete?'full':(p.autoWrite?'auto':'ask');}
function coachSetAutonomy(level){
  var p=_agentPrefs();
  p.autoWrite=level!=='ask';
  p.autoDelete=level==='full';
  save('prefs');
  try{_coachRefreshUI();}catch(_){}
  toast('Coach autonomy: '+({ask:'asks before every change',auto:'does small things on its own',full:'fully autonomous'})[level]);
}
function _coachInterviewProgress(){var d=_coachPrefs().interview.done;var n=COACH_AREAS.filter(function(a){return d[a.id];}).length;return {done:n,total:COACH_AREAS.length,next:COACH_AREAS.find(function(a){return !d[a.id];})||null};}
function _coachFirstName(){var f=_coachPrefs().profile.fields;return (f.preferredName||((D.creds&&D.creds.userName)||'').split(' ')[0]||'');}

// Record the device timezone so the server's check-ins (next build) land at
// the user's local times. Client-owned: the server only ever reads it.
// A pinned zone (Settings → AI Coach → Time zone) wins: otherwise a laptop on
// UTC, or a trip, moved every check-in, digest and report (the server sends
// all of them in prefs.coach.tz).
function _coachSyncTz(){
  try{var tz=Intl.DateTimeFormat().resolvedOptions().timeZone;var c=_coachPrefs();if(c.tzPinned)return;if(tz&&c.tz!==tz){c.tz=tz;_coachSave();}}catch(_){}
}
function _coachTzOptions(){
  var c=_coachPrefs(),dev='';try{dev=Intl.DateTimeFormat().resolvedOptions().timeZone||'';}catch(_){}
  var list=[];try{list=Intl.supportedValuesOf('timeZone');}catch(_){}
  if(!list.length)list=['America/New_York','America/Chicago','America/Denver','America/Phoenix','America/Los_Angeles','America/Anchorage','Pacific/Honolulu','Europe/London','Europe/Paris','Europe/Berlin','Asia/Dubai','Asia/Kolkata','Asia/Singapore','Asia/Tokyo','Australia/Sydney','UTC'];
  if(c.tz&&list.indexOf(c.tz)<0)list=[c.tz].concat(list);
  return '<option value=""'+(c.tzPinned?'':' selected')+'>Follow this device'+(dev?' ('+esc(dev)+')':'')+'</option>'+
    list.map(function(z){return '<option value="'+esc(z)+'"'+(c.tzPinned&&c.tz===z?' selected':'')+'>'+esc(z)+'</option>';}).join('');
}
function coachSetTz(v){
  var c=_coachPrefs();
  if(v){c.tz=v;c.tzPinned=true;}
  else{delete c.tzPinned;try{c.tz=Intl.DateTimeFormat().resolvedOptions().timeZone||c.tz;}catch(_){}}
  _coachSave();
  toast(v?'🌐 Pinned to '+v+' — check-ins, digest and reports use it':'🌐 Following this device ('+c.tz+')');
  try{_coachRefreshUI();}catch(_){}
}

// ─── memory tools (instant + silent; listed apart from READ in the catalog) ─
var COACH_FACT_MAX=80, COACH_FACT_LEN=220;
function _coachNorm(s){return String(s||'').toLowerCase().replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();}
function _coachRemember(area,text){
  text=String(text||'').replace(/\s+/g,' ').trim();
  if(!text)return {ok:false,error:'Nothing to remember.'};
  if(/\b(password|passcode|pin|ssn|social security|account number|routing number|card number|cvv)\b/i.test(text))return {ok:false,error:'Not stored: never keep credentials or account numbers.'};
  if(text.length>COACH_FACT_LEN)text=text.slice(0,COACH_FACT_LEN-1)+'…';
  area=String(area||'').toLowerCase().trim();
  if(!COACH_AREAS.some(function(a){return a.id===area;}))area=area&&/^[a-z]{2,16}$/.test(area)?area:'basics';
  var p=_coachPrefs().profile;var n=_coachNorm(text);
  var dup=p.facts.find(function(f){var m=_coachNorm(f.text);return m===n||(n.length>20&&(m.indexOf(n)>=0||n.indexOf(m)>=0));});
  if(dup){dup.text=text.length>=dup.text.length?text:dup.text;dup.at=new Date().toISOString();dup.area=area;_coachSave();return {ok:true,summary:'Updated: '+dup.text};}
  p.facts.push({id:Date.now().toString(36)+Math.random().toString(36).slice(2,5),area:area,text:text,at:new Date().toISOString()});
  if(p.facts.length>COACH_FACT_MAX)p.facts=p.facts.slice(-COACH_FACT_MAX);
  _coachSave();
  return {ok:true,summary:'Noted: '+text};
}
function _coachForget(ref){
  var p=_coachPrefs().profile;var s=String(ref||'').trim();if(!s)return {ok:false,error:'Say which fact.'};
  var n=_coachNorm(s);var before=p.facts.length;
  p.facts=p.facts.filter(function(f){return f.id!==s&&_coachNorm(f.text).indexOf(n)<0;});
  var gone=before-p.facts.length;if(!gone)return {ok:false,error:'No remembered fact matches "'+s+'".'};
  _coachSave();return {ok:true,summary:'Forgot '+gone+' fact'+(gone===1?'':'s')};
}
var COACH_FIELDS={preferredName:'what to call them',roles:'their hats/roles',workHours:'e.g. 08:00-17:30',peakEnergy:'e.g. 07:00-11:00',tone:'gentle | direct | tough-love',checkins:'how often/when they want check-ins',focus:'their #1 focus right now',family:'household / key people',motto:'what drives them'};
function _coachSetField(field,value){
  field=String(field||'').trim();value=String(value==null?'':value).replace(/\s+/g,' ').trim();
  if(!/^[a-zA-Z][a-zA-Z0-9]{1,23}$/.test(field))return {ok:false,error:'Field must be a short camelCase name (e.g. '+Object.keys(COACH_FIELDS).slice(0,4).join(', ')+').'};
  var f=_coachPrefs().profile.fields;
  if(!value){delete f[field];_coachSave();return {ok:true,summary:'Cleared '+field};}
  if(Object.keys(f).length>=30&&!(field in f))return {ok:false,error:'Profile is full — reuse a field.'};
  f[field]=value.slice(0,300);_coachSave();
  return {ok:true,summary:field+' = '+f[field]};
}
function _coachMarkArea(area){
  var a=COACH_AREAS.find(function(x){return x.id===String(area||'').toLowerCase().trim();});
  if(!a)return {ok:false,error:'Unknown area. Areas: '+COACH_AREAS.map(function(x){return x.id;}).join(', ')};
  var c=_coachPrefs();c.interview.done[a.id]=new Date().toISOString();
  if(!c.interview.startedAt)c.interview.startedAt=new Date().toISOString();
  var pr=_coachInterviewProgress();
  if(!pr.next&&!c.interview.completedAt)c.interview.completedAt=new Date().toISOString();
  _coachSave();
  // no `data` here: data makes the agent loop take another model step
  var left=COACH_AREAS.filter(function(x){return !c.interview.done[x.id];}).map(function(x){return x.id;});
  return {ok:true,summary:'Interview: '+a.label+' done ('+pr.done+'/'+pr.total+(left.length?'; next: '+left.join(', '):'; all areas done')+')'};
}
function _coachEndSession(){var c=_coachPrefs();var was=c.mode&&c.mode.id;c.mode=null;_coachSave();try{_coachModeBar();}catch(_){}return {ok:true,summary:was?'Ended the '+_coachPlaybook(was).title+' session':'No session was running'};}

(function(){
  if(typeof LU_AGENT_TOOLS==='undefined')return;
  var add=[
    {name:'remember',kind:'read',memory:true,sig:'remember{area('+COACH_AREAS.map(function(a){return a.id;}).join('|')+'),fact}',desc:'Store one durable fact about the user (≤25 words, third person). Instant and silent.',
      run:function(a){return _coachRemember(a.area,a.fact||a.text);}},
    {name:'forget',kind:'read',memory:true,sig:'forget{fact}',desc:'Remove remembered facts matching the text (or a fact id).',
      run:function(a){return _coachForget(a.fact||a.id||a.text);}},
    {name:'set_profile',kind:'read',memory:true,sig:'set_profile{field('+Object.keys(COACH_FIELDS).join('|')+'|otherCamelCase),value}',desc:'Set a structured profile field ("" clears).',
      run:function(a){return _coachSetField(a.field,a.value);}},
    {name:'interview_done',kind:'read',memory:true,sig:'interview_done{area}',desc:'Mark a get-to-know-you area finished.',
      run:function(a){return _coachMarkArea(a.area);}},
    {name:'end_session',kind:'read',memory:true,sig:'end_session{}',desc:'End the current coaching session when its goal is met.',
      run:function(){return _coachEndSession();}}
  ];
  add.forEach(function(t){if(!LU_AGENT_TOOLS.some(function(x){return x.name===t.name;}))LU_AGENT_TOOLS.push(t);});
})();

// ─── persistent trash for agent deletes ────────────────────────────────────
// -327: LevelUp for Claude deletes into this list too (server/_core/mcpObjects.ts, same maximum), with
// `also` (what went with the item), `undo` (the links that pointed at it) and, for a subtask, `parent`.
var COACH_TRASH_MAX=100, COACH_TRASH_ITEM_MAX=60000;
function _coachListFor(ent){
  var f=null;try{f=typeof _agentFin==='function'?_agentFin():null;}catch(_){}
  var m={task:[D.tasks,'title','tasks'],note:[D.notes,'title','notes'],project:[D.projects,'name','projects'],program:[D.programs,'name','programs'],cluster:[D.clusters,'name','clusters'],goal:[D.goals,'title','goals'],habit:[D.habits,'title','habits'],idea:[D.ideas,'title','ideas'],journal:[D.journal,'title','journal'],contact:[D.contacts,'name','contacts'],opportunity:[D.opportunities,'name','opportunities'],mindmap:[D.mindmaps,'title','mindmaps'],
    event:[(typeof _calEvents!=='undefined'&&Array.isArray(_calEvents))?_calEvents:null,'title','cal'],bill:[f&&f.bills,'name','fin'],transaction:[f&&f.transactions,'payee','fin'],
    sheet:[D.sheets,'title','sheets'],deck:[D.decks,'title','decks'],account:[f&&f.accounts,'name','fin'],savings:[f&&f.goals,'name','fin'],income:[f&&f.incomeStreams,'name','fin'],investment:[f&&f.investments,'name','fin'],payee_rule:[f&&f.rules,'match','fin']};
  return m[ent]||null;
}
function _coachSaveList(key){
  if(key==='mindmaps'){if(typeof saveMindmaps==='function')saveMindmaps();}
  else if(key==='cal'){if(typeof _agentSaveCal==='function')_agentSaveCal();}
  else if(key==='fin'){if(typeof _agentFinSaveAll==='function')_agentFinSaveAll();}
  else save(key);
}
(function(){
  if(typeof _agentDelete!=='function')return;
  var orig=_agentDelete;
  window._agentDelete=function(a){
    var ent=String(a&&a.entity||'').toLowerCase();var spec=_coachListFor(ent);var snap=null;
    try{if(spec&&spec[0]){var r=_agentFind(spec[0],a.id,spec[1]);if(r&&r.item)snap=JSON.parse(JSON.stringify(r.item));}}catch(_){}
    var res=orig(a);
    if(res&&res.ok&&snap){
      try{var js=JSON.stringify(snap);if(js.length<=COACH_TRASH_ITEM_MAX){var tr=_coachTrash();tr.unshift({id:'ct_'+Date.now().toString(36)+Math.random().toString(36).slice(2,7),ent:ent,item:snap,at:new Date().toISOString(),label:String(snap.title||snap.name||snap.payee||ent)});if(tr.length>COACH_TRASH_MAX)tr.splice(COACH_TRASH_MAX);_coachTrashSave();res.summary+=' (restorable: Settings → AI Coach)';}}catch(_){}
    }
    return res;
  };
})();
/* What went and what pointed at a deleted item, put back (cutPointers on the server). */
function _coachTrashRelink(t){
  var listOf=function(k){return k==='calGrid'?((typeof _calEvents!=='undefined'&&Array.isArray(_calEvents))?_calEvents:null):(Array.isArray(D[k])?D[k]:null);};
  var touched={};
  (Array.isArray(t.also)?t.also:[]).forEach(function(a){var l=listOf(a.kind);if(l&&a.item&&!l.some(function(x){return String(x.id)===String(a.item.id);})){l.push(a.item);touched[a.kind]=1;}});
  (Array.isArray(t.undo)?t.undo:[]).forEach(function(u){
    var x=(listOf(u.kind)||[]).find(function(y){return y&&String(y.id)===String(u.id);});if(!x)return;
    if(u.list){if(!Array.isArray(x[u.field]))x[u.field]=[];if(!x[u.field].some(function(v){return String(v)===String(u.value);}))x[u.field].push(u.value);}
    else if(x[u.field]==null||x[u.field]===''){x[u.field]=u.value;if(u.field==='projectId')x.project=t.item.name||'';}
    touched[u.kind]=1;
  });
  Object.keys(touched).forEach(function(k){_coachSaveList(k==='calGrid'?'cal':k);});
}
function coachTrashEmpty(){
  var n=_coachTrash().length;if(!n)return;
  if(!confirm('Delete '+(n===1?'this item':'these '+n+' items')+' forever? They can’t be brought back.'))return;
  _luGoneOnPurpose('coachTrash',_coachTrash().map(function(x){return x&&x.id;})); // or the empty list is taken for a broken copy (-361)
  D.coachTrash=[];_coachTrashSave();_coachRenderSettings();toast('Trash emptied');
}
function coachTrashRestore(ref){
  // by id (the list syncs between devices, so a position can point at another item)
  var tr=_coachTrash();var i=tr.findIndex(function(x){return x&&String(x.id)===String(ref);});
  if(i<0&&typeof ref==='number')i=ref;var t=tr[i];if(!t)return;
  if(t.ent==='subtask'){
    var pt=(D.tasks||[]).find(function(x){return String(x.id)===String(t.parent);});
    if(!pt){toast('The task it belonged to is gone. Restore that task first.');return;}
    if(!Array.isArray(pt.subtasks))pt.subtasks=[];
    var si=Object.assign({},t.item);if(pt.subtasks.some(function(s){return s&&String(s.id)===String(si.id);}))si.id=Date.now();
    pt.subtasks.push(si);save('tasks');tr.splice(i,1);_coachTrashSave();
    try{renderScreen(curScreen);}catch(_){}
    _coachRenderSettings();toast('Restored subtask "'+(t.item.title||'')+'"');return;
  }
  var spec=_coachListFor(t.ent);if(!spec||!spec[0]){toast('Cannot restore that kind of item here.');return;}
  var list=spec[0];
  if(list.some(function(x){return String(x.id)===String(t.item.id);})){toast('It is already back.');}
  else{list.push(t.item);if(t.ent==='transaction'&&typeof _finUnforgetBankTx==='function')_finUnforgetBankTx(_agentFin(),t.item);_coachSaveList(spec[2]);_coachTrashRelink(t);}
  tr.splice(i,1);_coachTrashSave();
  try{renderScreen(curScreen);}catch(_){}
  _coachRenderSettings();
  toast('Restored '+t.ent+' "'+t.label+'"');
}

// ─── prompt: catalog + coach block ─────────────────────────────────────────
window._agentCatalog=function(){
  var groups={read:[],nav:[],write:[],destructive:[],memory:[]};
  LU_AGENT_TOOLS.forEach(function(t){(t.memory?groups.memory:groups[t.kind]).push(t.sig);});
  var auto=_coachAutonomy();
  return ['TOOLS — call as {"tool":"name","args":{...}}. Names/ids: any id field also accepts a name; the app resolves unique names and returns candidates when ambiguous (then ASK).',
    'READ (run instantly): '+groups.read.join(' · '),
    'NAVIGATE (instant): '+groups.nav.join(' · '),
    'MEMORY (instant, silent — use freely): '+groups.memory.join(' · '),
    'WRITE ('+(auto==='ask'?'the user approves each one':'RUN IMMEDIATELY — the user chose autonomous mode; every change is undoable')+'): '+groups.write.join(' · '),
    'DESTRUCTIVE ('+(auto==='full'?'runs immediately; recoverable from the assistant trash — still only delete what the user clearly wants gone':'always confirmed by the user')+'): '+groups.destructive.join(' · ')].join('\n');
};
function _coachPlaybook(id){return COACH_PLAYBOOKS.find(function(p){return p.id===id;})||null;}
function _coachInterviewGuide(){
  var d=_coachPrefs().interview.done;
  var rows=COACH_AREAS.map(function(a){return (d[a.id]?'[done] ':'[todo] ')+a.id+' — '+a.label+': learn '+a.learn;}).join('\n');
  var pr=_coachInterviewProgress();
  return 'GET-TO-KNOW-YOU INTERVIEW ('+pr.done+'/'+pr.total+' areas done). You are interviewing the user so you can coach them well. Rules:\n'+
    '- Ask ONE short question per reply, warm and specific, building on what they just said. Always give 3–5 tappable answer options in ask (plus they can type anything). Include "Skip this" as the last option.\n'+
    '- After every answer: remember each durable fact (one per call; and set_profile for structured ones like workHours, peakEnergy, tone, roles), then ask the next question. 2–4 questions per area is enough; do not interrogate.\n'+
    '- When an area is covered (or skipped), call interview_done for it and move to the next [todo] area, telling them where you are ("3 of 8 — now money").\n'+
    '- Resume at the first [todo] area. Never re-ask something already in PROFILE.\n'+
    '- When all areas are done: summarise what you learned in 5 bullets, then build their starter structure in ONE reply — programs for each hat, projects under them, 1–3 goals with a first milestone task, 2–3 tiny habits, and clusters for their working contexts (skip anything that already exists). Then call end_session and offer to plan their day.\n'+
    rows;
}
function _coachProfileText(max){
  var p=_coachPrefs().profile;var out=[];
  var fk=Object.keys(p.fields);if(fk.length)out.push(fk.map(function(k){return k+': '+p.fields[k];}).join(' · '));
  try{var cr=D.creds||{};var me=[];if(cr.jobTitle)me.push('job title: '+cr.jobTitle);if(cr.bio)me.push('bio/focus: '+String(cr.bio).slice(0,240));if(me.length)out.push(me.join(' · '));}catch(_){}
  // About me (-349): LevelUp's profile of them, written from the whole workspace
  try{if(typeof AM!=='undefined'&&AM.digest)out.push('ABOUT ME (LevelUp\'s profile of them):\n'+AM.digest);}catch(_){}
  var by={};p.facts.slice().reverse().forEach(function(f){(by[f.area]=by[f.area]||[]).push(f.text);});
  COACH_AREAS.map(function(a){return a.id;}).concat(Object.keys(by).filter(function(k){return !COACH_AREAS.some(function(a){return a.id===k;});})).forEach(function(k){if(by[k])out.push(k+': '+by[k].join(' | '));});
  var s=out.join('\n');
  return s.length>max?s.slice(0,max-1)+'…':s;
}
function _coachBlock(){
  var c=_coachPrefs();
  // sessions go stale after 6h of no use (the interview persists until done)
  if(c.mode&&c.mode.id!=='interview'&&c.mode.at&&Date.now()-c.mode.at>6*3600e3){c.mode=null;_coachSave();}
  var name=_coachFirstName()||'the user';var auto=_coachAutonomy();
  var pr=_coachInterviewProgress();
  var profile=_coachProfileText(2400);
  var lines=[
    'COACHING — you are '+name+'\'s personal and professional coach, not a passive tool. Warm, direct, brief; lead the conversation and decide when they are unsure.',
    '- LEARN CONSTANTLY: whenever they reveal something durable (roles, goals, preferences, constraints, people, schedule, money situation, what motivates or drains them), call remember — one fact per call — or set_profile. Never store passwords or account numbers.',
    '- PERSONALISE: ground every recommendation in PROFILE (their hats, goals, energy pattern, tone) and the live workspace data.',
    '- ONE THING AT A TIME: one question per reply, with 2–4 tappable options in ask.',
    '- DECIDE: when they ask what to work on, pick ONE task (or a top 3), one-line reason each, and act on it (My Day, priority, time block).',
    '- AUTONOMY = '+auto+': '+({ask:'propose actions; the user approves them.',auto:'carry out creates/edits immediately (undoable), then say what you did; deletes are confirmed by the user.',full:'carry out everything immediately, including deletes when clearly wanted, then report what you did in one line. Everything is undoable or restorable.'})[auto],
    'PROFILE — what you know about '+name+(profile?':\n'+profile:': nothing yet.')+(pr.done<pr.total?'\n(get-to-know-you interview '+pr.done+'/'+pr.total+'; if they seem lost or new, offer to finish it)':'')
  ];
  if(c.mode&&c.mode.id){
    var pb=_coachPlaybook(c.mode.id);
    if(pb)lines.push('ACTIVE SESSION — '+pb.title+' (call end_session when its goal is met):\n'+(pb.id==='interview'?_coachInterviewGuide():pb.guide));
  }
  return lines.join('\n');
}
(function(){
  if(typeof _agentSystemPrompt!=='function')return;
  var orig=_agentSystemPrompt;
  window._agentSystemPrompt=function(lastUserText){
    var block='';try{block=_coachBlock();}catch(e){console.warn('[coach] block failed',e);}
    if(!block)return orig(lastUserText);
    var cap=AGENT_SYS_MAX;
    var base;
    try{AGENT_SYS_MAX=Math.max(6000,cap-block.length-4);base=orig(lastUserText);}finally{AGENT_SYS_MAX=cap;}
    return _aiClampStr(base+'\n\n'+block,cap);
  };
})();

// ─── chat rendering: memory tools as one quiet line, not action cards ──────
(function(){
  if(typeof _agentRenderActions!=='function')return;
  var orig=_agentRenderActions;
  window._agentRenderActions=function(m,mi){
    if(!m||!Array.isArray(m.actions)||!m.actions.length)return orig(m,mi);
    var isMem=function(a){var t=_agentTool(a.tool);return !!(t&&t.memory);};
    var mem=m.actions.filter(isMem);
    if(!mem.length)return orig(m,mi);
    var rest=Object.assign({},m,{actions:m.actions.filter(function(a){return !isMem(a);})});
    var noted=mem.filter(function(a){return a.ok;}).map(function(a){return a.summary;});
    return orig(rest,mi)+(noted.length?'<div style="font-size:10.5px;color:var(--t3);margin-top:6px;line-height:1.4">🧠 '+esc(noted.join(' · '))+'</div>':'');
  };
})();
// _agentRenderAsk hides a question once any action ran — but memory saves ride
// along with nearly every interview question, so they must not count.
(function(){
  if(typeof _agentRenderAsk!=='function')return;
  var orig=_agentRenderAsk;
  window._agentRenderAsk=function(m){
    if(!m||!Array.isArray(m.actions)||!m.actions.length)return orig(m);
    var real=m.actions.filter(function(a){var t=_agentTool(a.tool);return !(t&&t.memory);});
    return orig(Object.assign({},m,{actions:real}));
  };
})();

// ─── sessions ──────────────────────────────────────────────────────────────
function coachStart(id){
  var pb=_coachPlaybook(id);if(!pb)return;
  var c=_coachPrefs();c.mode={id:id,at:Date.now(),since:new Date().toISOString()};
  if(id==='interview'&&!c.interview.startedAt)c.interview.startedAt=new Date().toISOString();
  _coachSave();
  var start=pb.start;
  if(id==='interview'&&_coachInterviewProgress().done>0)start="Let's continue the get-to-know-you interview.";
  luAgentAsk(start);
  setTimeout(_coachModeBar,350);
}
function coachEnd(){_coachEndSession();toast('Coaching session ended');}
// Keep the session alive while it is being used.
(function(){
  if(typeof _agentSend!=='function')return;
  var orig=_agentSend;
  window._agentSend=async function(text){
    var c=_coachPrefs();if(c.mode)c.mode.at=Date.now();
    var r=await orig(text);
    try{_coachModeBar();}catch(_){}
    return r;
  };
})();
(function(){
  if(typeof clearAIChat!=='function')return;
  var orig=clearAIChat;
  window.clearAIChat=function(){var r=orig.apply(this,arguments);try{var c=_coachPrefs();if(c.mode&&c.mode.id!=='interview'){c.mode=null;_coachSave();}_coachModeBar();}catch(_){}return r;};
})();
// A slim bar above the chat naming the running session.
function _coachModeBar(){
  var chat=document.getElementById('ai-chat');if(!chat)return;
  var bar=document.getElementById('coach-mode-bar');
  var c=_coachPrefs();var pb=c.mode&&_coachPlaybook(c.mode.id);
  if(!pb){if(bar)bar.remove();return;}
  if(!bar){bar=document.createElement('div');bar.id='coach-mode-bar';chat.parentNode.insertBefore(bar,chat);}
  var extra=pb.id==='interview'?(' · '+_coachInterviewProgress().done+'/'+COACH_AREAS.length):'';
  bar.style.cssText='display:flex;align-items:center;gap:8px;padding:6px 12px;font-size:11.5px;background:color-mix(in srgb,var(--ac) 12%,var(--s2));border-bottom:1px solid var(--bd1)';
  bar.innerHTML='<span>'+pb.icon+' Coaching: <b>'+esc(pb.title)+'</b>'+extra+'</span><button onclick="coachEnd()" style="margin-left:auto;background:transparent;border:1px solid var(--bd2);color:var(--t2);border-radius:6px;padding:1px 8px;font-size:10.5px;cursor:pointer">End session</button>';
}

// ─── suggestion chips + command palette ────────────────────────────────────
(function(){
  if(typeof _renderAISuggestions!=='function')return;
  var orig=_renderAISuggestions;
  window._renderAISuggestions=function(){
    orig();
    var el=document.getElementById('ai-suggestions');if(!el)return;
    var pr=_coachInterviewProgress();
    var picks=pr.done<pr.total?['interview','plan_day']:['plan_day','checkin'];
    var html=picks.map(function(id){var pb=_coachPlaybook(id);var t=id==='interview'&&pr.done?'Continue getting to know me':pb.title;return '<button onclick="coachStart(\''+id+'\')" style="border-color:color-mix(in srgb,var(--ac) 45%,var(--bd2))">'+pb.icon+' '+esc(t)+'</button>';}).join('');
    html+='<button onclick="coachMenu(event)">🧭 Coach me on…</button>';
    el.insertAdjacentHTML('afterbegin',html);
    try{_coachModeBar();}catch(_){}
  };
})();
function coachMenu(ev){
  if(ev)ev.stopPropagation();
  var ex=document.getElementById('coach-menu');if(ex){ex.remove();return;}
  var d=document.createElement('div');d.id='coach-menu';
  d.style.cssText='position:fixed;z-index:calc(var(--z-modal,1000) + 20);background:var(--s2);border:1px solid var(--bd2);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.35);padding:6px;min-width:230px';
  d.innerHTML=COACH_PLAYBOOKS.map(function(pb){return '<div onclick="document.getElementById(\'coach-menu\').remove();coachStart(\''+pb.id+'\')" style="padding:7px 10px;border-radius:6px;cursor:pointer;font-size:12.5px" onmouseover="this.style.background=\'var(--s3)\'" onmouseout="this.style.background=\'\'">'+pb.icon+' '+esc(pb.title)+'</div>';}).join('');
  document.body.appendChild(d);
  var r=(ev&&ev.target&&ev.target.getBoundingClientRect)?ev.target.getBoundingClientRect():{left:window.innerWidth/2-115,bottom:120,top:120};
  var h=d.offsetHeight,w=d.offsetWidth;
  var top=r.bottom+6;if(top+h>window.innerHeight-8)top=Math.max(8,r.top-h-6);
  d.style.top=top+'px';d.style.left=Math.max(8,Math.min(r.left,window.innerWidth-w-8))+'px';
  setTimeout(function(){document.addEventListener('click',function h(e){if(!d.contains(e.target)){d.remove();document.removeEventListener('click',h);}});},0);
}
(function(){
  if(typeof _cmdpActions!=='function')return;
  var orig=_cmdpActions;
  window._cmdpActions=function(){
    var list=orig();
    try{COACH_PLAYBOOKS.slice().reverse().forEach(function(pb){list.unshift({id:'coach-'+pb.id,group:'Coach',icon:pb.icon,title:'Coach: '+pb.title,run:function(){coachStart(pb.id);}});});}catch(_){}
    return list;
  };
})();

// ─── Coach page hero ───────────────────────────────────────────────────────
function _coachHeroHTML(){
  var pr=_coachInterviewProgress();var auto=_coachAutonomy();var c=_coachPrefs();
  var nFacts=c.profile.facts.length+Object.keys(c.profile.fields).length;
  var pct=Math.round(pr.done/pr.total*100);
  var primary=pr.done<pr.total
    ?'<button class="btn btn-p" style="height:34px;font-size:13px" onclick="coachStart(\'interview\')">👋 '+(pr.done?'Continue getting to know me':'Start: get to know me (5–10 min)')+'</button>'
    :'<button class="btn btn-p" style="height:34px;font-size:13px" onclick="coachStart(\'plan_day\')">☀️ Plan my day with me</button>';
  var chips=COACH_PLAYBOOKS.filter(function(p){return p.id!=='interview';}).map(function(pb){return '<button class="btn btn-s" style="height:28px;font-size:11.5px" onclick="coachStart(\''+pb.id+'\')">'+pb.icon+' '+esc(pb.title)+'</button>';}).join('');
  return '<div id="coach-hero" class="cd" style="margin-bottom:14px;padding:16px;border:1px solid color-mix(in srgb,var(--page-accent,var(--ac)) 40%,var(--bd2));background:color-mix(in srgb,var(--page-accent,var(--ac)) 7%,var(--s1))">'+
    '<div style="display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap">'+
      '<div style="flex:1;min-width:240px">'+
        '<div style="font-size:16px;font-weight:700;margin-bottom:4px">🧭 Your AI coach</div>'+
        '<div style="font-size:12.5px;color:var(--t2);line-height:1.5;margin-bottom:10px">'+(pr.done<pr.total
          ?'I coach best when I know you. Answer a few questions — tap an option or type your own — and I\'ll set up your programs, projects, goals and habits, then help you run every day.'
          :'I know you now ('+nFacts+' things remembered). Ask me anything, or pick a session below — I\'ll decide with you and do the work.')+'</div>'+
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px"><div style="flex:1;max-width:260px;height:6px;border-radius:3px;background:var(--s3);overflow:hidden"><div style="width:'+pct+'%;height:100%;background:var(--page-accent,var(--ac))"></div></div><span style="font-size:11px;color:var(--t3)">Getting to know you: '+pr.done+'/'+pr.total+'</span></div>'+
        primary+
      '</div>'+
      '<div style="min-width:200px;font-size:11.5px;color:var(--t2)">'+
        '<div style="font-weight:600;margin-bottom:4px">How much should I do on my own?</div>'+
        ['ask','auto','full'].map(function(l){return '<label style="display:flex;gap:6px;align-items:flex-start;margin:3px 0;cursor:pointer"><input type="radio" name="coach-auto-hero" '+(auto===l?'checked':'')+' onchange="coachSetAutonomy(\''+l+'\')"><span>'+({ask:'Ask before every change',auto:'Do creates &amp; edits; ask before deleting',full:'Fully autonomous (undo anything)'})[l]+'</span></label>';}).join('')+
        '<div style="margin-top:6px"><a href="#" onclick="event.preventDefault();coachOpenSettings()" style="color:var(--ach)">What I know about you ('+nFacts+') →</a></div>'+
      '</div>'+
    '</div>'+
    '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:12px;padding-top:12px;border-top:1px solid var(--bd1)"><span style="font-size:11px;color:var(--t3);align-self:center;margin-right:2px">Coach me on:</span>'+chips+'</div>'+
    _coachTodayHTML()+
  '</div>';
}
function _coachTodayHTML(){
  try{
    var today=_ymd(new Date());
    var items=(typeof _coachInbox!=='undefined'?_coachInbox:[]).filter(function(m){return _ymd(_pd(m.createdAt))===today;}).slice().reverse();
    var k=_coachCheckins();
    if(!items.length)return '<div style="margin-top:10px;font-size:11.5px;color:var(--t3)">🔔 Check-ins through the day: '+(k.enabled?'on — the next one arrives at its scheduled time.':'<a href="#" onclick="event.preventDefault();coachOpenSettings()" style="color:var(--ach)">turn them on</a> to get a morning plan, nudges and an end-of-day review by in-app message and email.')+'</div>';
    return '<div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;align-items:center"><span style="font-size:11px;color:var(--t3)">Today:</span>'+items.map(function(m){var meta=_coachSlotMeta(m.kind);return '<button class="btn btn-s" style="height:26px;font-size:11px'+(m.status==='new'?';border-color:var(--ac)':'')+'" onclick="coachOpenMessage('+m.id+')">'+meta.icon+' '+esc(meta.label)+' · '+_pd(m.createdAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+(m.status==='new'?' •':'')+'</button>';}).join('')+'</div>';
  }catch(_){return '';}
}
function _coachInjectHero(){
  var main=document.getElementById('coach-main');if(!main)return;
  var old=document.getElementById('coach-hero');if(old)old.remove();
  var tmp=document.createElement('div');tmp.innerHTML=_coachHeroHTML();var hero=tmp.firstChild;
  var head=main.querySelector('.ph-r,.pg-h');
  if(head&&head.parentNode===main)head.insertAdjacentElement('afterend',hero);else main.insertBefore(hero,main.firstChild);
}
(function(){
  if(typeof renderCoach!=='function')return;
  var orig=renderCoach;
  window.renderCoach=function(){var r=orig.apply(this,arguments);try{_coachInjectHero();}catch(e){console.warn('[coach] hero failed',e);}return r;};
})();
// One coach, not two: the Coach page's older "Talk to your coach" box (ai.assist,
// no memory, no actions) now hands its message to the agent-backed coach.
(function(){
  if(typeof aiCoachChatSend!=='function')return;
  window.aiCoachChatSend=function(){
    var inp=document.getElementById('coach-chat-input');if(!inp)return;
    var text=(inp.value||'').trim();if(!text)return;
    inp.value='';
    luAgentAsk(text);
  };
})();
function _coachRefreshUI(){
  if(document.getElementById('coach-hero'))_coachInjectHero();
  if(document.getElementById('coach-settings-body'))_coachRenderSettings();
}

// ─── About me (Settings → About me, sp-16, build -349) ─────────────────────
// A profile of the person that the SERVER writes and keeps current every night from their own
// workspace (server/_core/aboutMe.ts). Private to them. Their own words always win; every change
// LevelUp makes is listed under "What changed" and can be undone. The AI coach reads a short
// digest of it (_coachProfileText), Claude reads it through about_me, the meeting prep brief uses
// "Who I am" and "Work in progress", and Hedy gets it only when the person switches that on.
var AM={data:null,loading:null,err:'',busy:'',edit:null,log:null,logOff:0,resume:false,digest:'',sent:''};
function _amGet(force){
  if(AM.loading&&!force)return AM.loading;
  AM.loading=_trpc('aboutMe.get',{}).then(function(r){AM.data=r;AM.err='';AM.digest=_amDigestOf(r);return r;}).catch(function(e){AM.err=(e&&e.message)||'About me could not be loaded.';return null;}).finally(function(){AM.loading=null;});
  return AM.loading;
}
/** a short digest for the coach's prompt: who, goals, work, rhythm, lately, style */
function _amDigestOf(r){
  if(!r||!Array.isArray(r.sections))return '';
  var want={identity:1,goals:1,work:1,workflow:1,recent:1,style:1};
  return r.sections.filter(function(s){return want[s.id]&&s.text;}).map(function(s){return s.label+': '+String(s.text).replace(/\s+/g,' ').slice(0,420);}).join('\n').slice(0,1800);
}
/** name, job title and bio live in the browser (D.creds): hand them to the server when they change */
function _amBasics(){
  try{var c=D.creds||{};var b={name:String(c.userName||'').slice(0,120),jobTitle:String(c.jobTitle||'').slice(0,200),bio:String(c.bio||'').slice(0,2000)};var k=JSON.stringify(b);
    if(k===AM.sent||!c.userId)return;AM.sent=k;_trpc('aboutMe.basics',b,'mutation').catch(function(){AM.sent='';});}catch(_){}
}
function _amWhen(ms){if(!ms)return 'never';var d=new Date(ms);return d.toLocaleDateString(undefined,{month:'short',day:'numeric'})+' '+d.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});}
function _amCard(title,inner,extra){return '<div class="am-card"'+(extra||'')+'><div class="am-ct">'+title+'</div>'+inner+'</div>';}
function _amRender(){
  var body=document.getElementById('about-me-body');if(!body)return;
  _amCss();
  var r=AM.data;
  if(!r){body.innerHTML=AM.err?'<div class="am-err" role="alert">'+esc(AM.err)+' <button class="btn" style="height:26px;font-size:11px"'+_act('amReload',[])+'>Try again</button></div>':'<span class="lu-skel rows" role="status" aria-label="Loading"><i></i><i></i><i></i><i></i></span>';return;}
  var any=r.sections.some(function(s){return s.text;});
  var head='<div class="am-top">'+
    '<label class="am-sw"><input type="checkbox" id="am-enabled" '+(r.enabled?'checked':'')+'> <span><b>Keep my profile up to date</b><br><small>Every night LevelUp reads what changed in your goals, projects, tasks, habits, journal, meetings, notes, Money and copied mail, and updates this. It uses your workspace’s AI allowance.</small></span></label>'+
    '<div class="am-meta">Last updated: '+esc(_amWhen(r.lastRunAt))+(r.error?'<div class="am-err" role="alert">'+esc(r.error)+'</div>':'')+'</div>'+
    '<div class="am-btns">'+
      '<button class="btn btn-p" '+(AM.busy?'disabled':'')+_act('amRun',[false])+'>'+(AM.busy==='run'?'Updating…':'Update now')+'</button>'+
      '<button class="btn" '+(AM.busy?'disabled':'')+_act('amRun',[true])+' title="Write every section again from the last 30 days">Rebuild</button>'+
      '<button class="btn" '+_act('amResumeToggle',[])+'>'+(r.hasResume?'Replace résumé / LinkedIn':'Add résumé / LinkedIn')+'</button>'+
      '<button class="btn" '+_act('amLogOpen',[''])+'>What changed'+(r.logCount?' ('+r.logCount+')':'')+'</button>'+
    '</div>'+
    '<div class="am-who">Private to you: not even your workspace owner can see it. Used by your AI coach, your meeting prep briefs, Claude (for the workspace owner’s own profile) and Hedy, only if you switch that on in Meetings → 🔗 Hedy. It never keeps passwords or account numbers, and Money is in round numbers.</div>'+
  '</div>';
  var resume=AM.resume?_amCard('📄 Your résumé or LinkedIn',
    '<p class="am-p">Paste your résumé, or your LinkedIn About and Experience. LevelUp turns it into “Experience” and “Who I am”; the text itself stays private to you. The AI coach also asks about your career in the get-to-know-you interview.</p>'+
    '<textarea id="am-resume" class="inp am-ta" rows="8" aria-label="Résumé or LinkedIn text" placeholder="Paste here…"></textarea>'+
    '<div class="am-btns"><button class="btn btn-p" '+(AM.busy?'disabled':'')+_act('amResumeSave',[])+'>'+(AM.busy==='resume'?'Reading…':'Use this text')+'</button>'+
    '<label class="btn" style="cursor:pointer">Upload a .docx<input type="file" id="am-resume-file" accept=".docx" hidden></label>'+
    '<button class="btn" '+_act('amResumeToggle',[])+'>Cancel</button></div>'):'';
  var secs=r.sections.map(function(s){
    var editing=AM.edit===s.id;
    var inner=editing
      ?'<textarea id="am-ed" class="inp am-ta" rows="7" aria-label="'+esc(s.label)+'">'+esc(s.text)+'</textarea><div class="am-hint">Your own words. LevelUp will not change them; at most '+s.budget+' characters.</div>'+
        '<div class="am-btns"><button class="btn btn-p" '+_act('amEditSave',[s.id])+'>Save</button><button class="btn" '+_act('amEditCancel',[])+'>Cancel</button>'+(s.yours?'<button class="btn" '+_act('amEditBack',[s.id])+' title="Let LevelUp write this section again">Hand back to LevelUp</button>':'')+'</div>'
      :(s.text?'<div class="am-md">'+renderMd(s.text)+'</div>':'<div class="am-empty">Nothing yet.</div>')+
        '<div class="am-btns am-sm"><button class="btn" '+_act('amEdit',[s.id])+'>Edit</button><button class="btn" '+_act('amLogOpen',[s.id])+'>What changed</button>'+(s.text?'<button class="btn" '+_act('amForget',[s.id])+'>Forget</button>':'')+'</div>';
    return _amCard(esc(s.label)+(s.yours?' <span class="am-yours">your words</span>':''),inner,' data-am="'+esc(s.id)+'"');
  }).join('');
  var empty=!any?'<div class="am-empty-all">'+(r.enabled?'Your profile is being written. It appears here in a minute or two; press Update now if it doesn’t.':'Switch on “Keep my profile up to date” above and LevelUp writes your profile from your workspace. You can also write any section yourself.')+'</div>':'';
  var log=AM.log?_amLogHtml():'';
  body.innerHTML=head+resume+log+empty+'<div class="am-grid">'+secs+'</div>'+
    '<div class="am-foot"><button class="btn btn-d" '+_act('amForgetAll',[])+'>Forget everything</button> <small>Removes the profile, its history and your résumé text, and switches learning off.</small></div>';
  var cb=document.getElementById('am-enabled');if(cb)cb.onchange=function(){amToggle(cb.checked);};
  var f=document.getElementById('am-resume-file');if(f)f.onchange=function(){if(f.files&&f.files[0])amResumeFile(f.files[0]);};
}
function _amLogHtml(){
  var L=AM.log,lab={};(AM.data&&AM.data.sections||[]).forEach(function(s){lab[s.id]=s.label;});
  var rows=(L.items||[]).map(function(e){
    var who=e.by==='you'?'You':e.by==='undo'?'Undone':'LevelUp';
    return '<div class="am-log-row"><div class="am-log-h"><b>'+esc(lab[e.section]||e.section)+'</b> · '+esc(who)+' · '+esc(_amWhen(e.at))+(e.by!=='undo'?' <button class="btn am-undo" '+_act('amUndo',[e.id])+'>Undo</button>':'')+'</div><div class="am-log-why">'+esc(e.why||'')+'</div>'+
      '<details><summary>Show the change</summary><div class="am-diff"><div><small>Before</small><div>'+(e.before?esc(e.before).replace(/\n/g,'<br>'):'<i>(empty)</i>')+'</div></div><div><small>After</small><div>'+(e.after?esc(e.after).replace(/\n/g,'<br>'):'<i>(empty)</i>')+'</div></div></div></details></div>';
  }).join('')||'<div class="am-empty">No changes yet.</div>';
  var more=L.total>AM.logOff+(L.items||[]).length?'<button class="btn" '+_act('amLogMore',[])+'>Older changes</button>':'';
  return _amCard('🕘 What changed'+(L.section?' — '+esc(lab[L.section]||L.section):'')+' <button class="btn am-x" '+_act('amLogClose',[])+' aria-label="Close">✕</button>',rows+'<div class="am-btns">'+(AM.logOff?'<button class="btn" '+_act('amLogPrev',[])+'>Newer</button>':'')+more+'</div>');
}
function amReload(){AM.err='';_amRender();_amGet(true).then(_amRender);}
function amToggle(on){
  AM.busy='toggle';
  _trpc('aboutMe.setEnabled',{enabled:!!on},'mutation').then(function(r){AM.data=r;AM.digest=_amDigestOf(r);toast(on?'About me is on: your first profile is being written':'About me stops updating itself');
    if(on)setTimeout(function(){_amGet(true).then(_amRender);},45000);}).catch(function(e){toast((e&&e.message)||'Could not change that');}).finally(function(){AM.busy='';_amRender();});
}
function amRun(full){
  if(AM.busy)return;AM.busy='run';_amRender();
  _trpc('aboutMe.runNow',{full:!!full},'mutation').then(function(r){AM.data=r;AM.digest=_amDigestOf(r);
    toast(r.changed&&r.changed.length?'Updated: '+r.changed.length+' section'+(r.changed.length===1?'':'s'):r.skipped==='nothing-new'?'Nothing new since the last update':r.error||'Nothing changed');
  }).catch(function(e){toast((e&&e.message)||'Could not update About me');}).finally(function(){AM.busy='';_amRender();});
}
function amResumeToggle(){AM.resume=!AM.resume;_amRender();if(AM.resume){var t=document.getElementById('am-resume');if(t)t.focus();}}
function _amResumeSend(input){
  AM.busy='resume';_amRender();
  return _trpc('aboutMe.importResume',input,'mutation').then(function(r){AM.data=r;AM.digest=_amDigestOf(r);AM.resume=false;toast('Your experience is in About me');})
    .catch(function(e){toast((e&&e.message)||'Could not read that');}).finally(function(){AM.busy='';_amRender();});
}
function amResumeSave(){var t=document.getElementById('am-resume');var v=t?t.value.trim():'';if(v.length<80){toast('Paste the whole résumé or LinkedIn text first');return;}_amResumeSend({text:v});}
function amResumeFile(file){
  if(!/\.docx$/i.test(file.name)){toast('Choose a .docx file, or paste the text');return;}
  if(file.size>10*1024*1024){toast('That file is too large (10 MB at most)');return;}
  var fr=new FileReader();fr.onload=function(){var s=String(fr.result||'');_amResumeSend({docxBase64:s.slice(s.indexOf(',')+1)});};fr.readAsDataURL(file);
}
function amEdit(id){AM.edit=id;_amRender();var t=document.getElementById('am-ed');if(t){t.focus();}}
function amEditCancel(){AM.edit=null;_amRender();}
function _amEditSend(id,text){
  return _trpc('aboutMe.edit',{section:id,text:text},'mutation').then(function(r){AM.data=r;AM.digest=_amDigestOf(r);AM.edit=null;_amRender();}).catch(function(e){toast((e&&e.message)||'Could not save that');});
}
function amEditSave(id){var t=document.getElementById('am-ed');_amEditSend(id,t?t.value:'');}
function amEditBack(id){_amEditSend(id,'').then(function(){toast('LevelUp writes this section again at the next update');});}
function amForget(id){
  var s=(AM.data&&AM.data.sections||[]).find(function(x){return x.id===id;});
  if(!confirm('Forget “'+(s?s.label:id)+'”? Its text and its history are removed. LevelUp may write it again from your workspace at the next update.'))return;
  _trpc('aboutMe.forgetSection',{section:id},'mutation').then(function(r){AM.data=r;AM.digest=_amDigestOf(r);AM.log=null;_amRender();}).catch(function(e){toast((e&&e.message)||'Could not do that');});
}
function amForgetAll(){
  if(!confirm('Forget everything in About me? The profile, its history and your résumé text are removed and learning is switched off. This cannot be undone.'))return;
  _trpc('aboutMe.forgetAll',{},'mutation').then(function(r){AM.data=r;AM.digest='';AM.log=null;AM.edit=null;_amRender();toast('About me is empty and switched off');}).catch(function(e){toast((e&&e.message)||'Could not do that');});
}
function _amLogLoad(section,off){
  AM.logOff=off||0;
  return _trpc('aboutMe.log',{section:section||undefined,offset:AM.logOff}).then(function(r){AM.log={section:section||'',total:r.total,items:r.items};_amRender();
    var c=document.querySelector('#about-me-body .am-log-row');if(c&&c.scrollIntoView)c.scrollIntoView({block:'nearest'});}).catch(function(e){toast((e&&e.message)||'Could not load the changes');});
}
function amLogOpen(section){_amLogLoad(section,0);}
function amLogMore(){if(AM.log)_amLogLoad(AM.log.section,AM.logOff+30);}
function amLogPrev(){if(AM.log)_amLogLoad(AM.log.section,Math.max(0,AM.logOff-30));}
function amLogClose(){AM.log=null;_amRender();}
function amUndo(logId){
  _trpc('aboutMe.undo',{logId:logId},'mutation').then(function(r){AM.data=r;AM.digest=_amDigestOf(r);toast('Undone');return _amLogLoad(AM.log&&AM.log.section,AM.logOff);}).catch(function(e){toast((e&&e.message)||'Could not undo that');});
}
function aboutMeOpen(){
  nav('settings');
  var tries=0;
  (function pick(){
    tries++;
    var panel=document.getElementById('sp-16');
    var el=[].slice.call(document.querySelectorAll('#settings-main .si')).find(function(x){return /About me/.test(x.textContent);});
    if(el&&panel&&panel.style.display==='none')showSetTab(el,'sp-16');
    if(tries<12)setTimeout(pick,150);
  })();
}
function _amCss(){
  if(document.getElementById('lu-aboutme-css'))return;
  var st=document.createElement('style');st.id='lu-aboutme-css';
  st.textContent='#about-me-body .am-top{background:var(--s2);border:1px solid var(--bd1);border-radius:8px;padding:12px 14px;margin-bottom:12px}'+
    '#about-me-body .am-sw{display:flex;gap:10px;align-items:flex-start;font-size:13px;cursor:pointer}#about-me-body .am-sw input{margin-top:3px}#about-me-body .am-sw small{color:var(--t2);font-size:11.5px;line-height:1.45}'+
    '#about-me-body .am-meta{font-size:11.5px;color:var(--t2);margin:8px 0 0}#about-me-body .am-err{color:var(--red);font-size:12px;margin-top:4px}'+
    '#about-me-body .am-btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}#about-me-body .am-btns .btn{height:28px;font-size:11.5px}#about-me-body .am-sm .btn{height:24px;font-size:11px}'+
    '#about-me-body .am-who{font-size:11.5px;color:var(--t2);margin-top:10px;line-height:1.45}'+
    '#about-me-body .am-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}'+
    '#about-me-body .am-card{background:var(--s2);border:1px solid var(--bd1);border-radius:8px;padding:12px 14px;margin-bottom:12px;min-width:0}#about-me-body .am-grid .am-card{margin-bottom:0}'+
    '#about-me-body .am-ct{font-size:13px;font-weight:650;margin-bottom:8px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}'+
    '#about-me-body .am-yours{font-size:10.5px;font-weight:600;padding:1px 7px;border-radius:9px;background:color-mix(in srgb,var(--ach) 18%,transparent);color:var(--t1)}'+
    '#about-me-body .am-md{font-size:12.5px;line-height:1.5;overflow-wrap:anywhere}#about-me-body .am-md ul{padding-left:18px;margin:4px 0}#about-me-body .am-md p{margin:4px 0}'+
    '#about-me-body .am-empty{font-size:12px;color:var(--t3)}#about-me-body .am-empty-all{font-size:12.5px;color:var(--t2);margin:0 0 12px;padding:10px 12px;border:1px dashed var(--bd1);border-radius:8px}'+
    '#about-me-body .am-ta{width:100%;box-sizing:border-box;font-size:12.5px;line-height:1.45;resize:vertical;min-height:120px}#about-me-body .am-hint,#about-me-body .am-p{font-size:11.5px;color:var(--t2);margin:6px 0 0}'+
    '#about-me-body .am-x{margin-left:auto;height:22px;font-size:11px;padding:0 8px}'+
    '#about-me-body .am-log-row{border-top:1px solid var(--bd1);padding:8px 0;font-size:12px}#about-me-body .am-log-h{display:flex;flex-wrap:wrap;gap:4px;align-items:center}#about-me-body .am-undo{height:22px;font-size:11px;margin-left:auto}'+
    '#about-me-body .am-log-why{color:var(--t2);margin-top:2px}#about-me-body details{margin-top:4px}#about-me-body summary{cursor:pointer;color:var(--t2);font-size:11.5px}'+
    '#about-me-body .am-diff{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:6px;font-size:11.5px}#about-me-body .am-diff small{color:var(--t3);text-transform:uppercase;font-size:10px;font-weight:700}'+
    '#about-me-body .am-foot{margin-top:14px;font-size:11.5px;color:var(--t2)}#about-me-body .am-foot .btn{height:28px;font-size:11.5px}'+
    '@media (max-width:640px){#about-me-body .am-grid{grid-template-columns:1fr}#about-me-body .am-diff{grid-template-columns:1fr}}';
  document.head.appendChild(st);
}
(function(){
  if(typeof showSetTab!=='function')return;
  var orig=showSetTab;
  window.showSetTab=function(el,id){var r=orig.apply(this,arguments);if(id==='sp-16'){_amBasics();_amRender();_amGet(true).then(_amRender);}return r;};
})();
(function(){
  if(typeof _cmdpActions!=='function')return;
  var oc=_cmdpActions;
  window._cmdpActions=function(){var list=oc();try{list.unshift({id:'am-open',group:'Settings',icon:'🪪',title:'About me: what LevelUp knows about you',run:function(){aboutMeOpen();}});}catch(_){}return list;};
})();
// the coach's prompt gets the digest: fetched once a session after sign-in
setTimeout(function(){(function wait(n){if(D&&D.creds&&D.creds.userId){_amBasics();_amGet();return;}if(n<120)setTimeout(function(){wait(n+1);},1000);})(0);},3000);

// ─── Settings → AI Coach (sp-15) ───────────────────────────────────────────
function coachOpenSettings(){
  nav('settings');
  // Settings re-renders once after nav; keep re-selecting the tab until it sticks.
  var tries=0;
  (function pick(){
    tries++;
    var panel=document.getElementById('sp-15');
    var el=[].slice.call(document.querySelectorAll('#settings-main .si')).find(function(x){return /AI Coach/.test(x.textContent);});
    if(el&&panel&&panel.style.display==='none')showSetTab(el,'sp-15');
    if(tries<12)setTimeout(pick,150);
  })();
}
function _coachRenderSettings(){
  var body=document.getElementById('coach-settings-body');if(!body)return;
  var c=_coachPrefs();var auto=_coachAutonomy();var pr=_coachInterviewProgress();
  var card=function(title,inner,sub){return '<div style="background:var(--s2);border:1px solid var(--bd1);border-radius:8px;padding:12px 14px;margin-bottom:12px"><div style="font-size:13px;font-weight:650;margin-bottom:'+(sub?'2':'8')+'px">'+title+'</div>'+(sub?'<div style="font-size:11.5px;color:var(--t3);margin-bottom:8px">'+sub+'</div>':'')+inner+'</div>';};
  var autoHtml=['ask','auto','full'].map(function(l){return '<label style="display:flex;gap:8px;align-items:flex-start;margin:5px 0;cursor:pointer;font-size:12.5px"><input type="radio" name="coach-auto" '+(auto===l?'checked':'')+' onchange="coachSetAutonomy(\''+l+'\')"><span><b>'+({ask:'Ask first',auto:'Small things on its own',full:'Fully autonomous'})[l]+'</b><br><span style="color:var(--t3);font-size:11.5px">'+({ask:'Every create, edit and delete waits for your approval.',auto:'Creates and edits happen immediately (undoable). Deletes still ask.',full:'Everything happens immediately, deletes included. Deleted items land in the trash below and can be restored.'})[l]+'</span></span></label>';}).join('');
  var fields=c.profile.fields;var fk=Object.keys(fields);
  var fieldsHtml=fk.length?fk.map(function(k){return '<div style="display:flex;gap:8px;align-items:center;font-size:12px;padding:3px 0"><span style="color:var(--t3);min-width:110px">'+esc(k)+'</span><span style="flex:1">'+esc(fields[k])+'</span><button class="btn btn-s" style="height:22px;font-size:10.5px;padding:0 7px" onclick="_coachSetField(\''+k+'\',\'\');_coachRenderSettings()">✕</button></div>';}).join(''):'';
  var by={};c.profile.facts.forEach(function(f){(by[f.area]=by[f.area]||[]).push(f);});
  var factsHtml=Object.keys(by).length?Object.keys(by).map(function(a){var lab=(COACH_AREAS.find(function(x){return x.id===a;})||{label:a}).label;
    return '<div style="margin:8px 0 2px;font-size:10.5px;font-weight:700;color:var(--t3);text-transform:uppercase;letter-spacing:.5px">'+esc(lab)+'</div>'+by[a].slice().reverse().map(function(f){return '<div style="display:flex;gap:8px;align-items:flex-start;font-size:12px;padding:3px 0"><span style="flex:1;line-height:1.4">'+esc(f.text)+(_coachLooksImperative(f.text)?'<br><span style="color:var(--warn);font-size:11px">⚠ Reads like an instruction to the assistant, not a fact about you. It goes into every conversation — remove it unless you wrote it.</span>':'')+'</span><button class="btn btn-s" style="height:22px;font-size:10.5px;padding:0 7px;flex:none" title="Forget this" onclick="_coachForget(\''+f.id+'\');_coachRenderSettings()">✕</button></div>';}).join('');}).join('')
    :'<div style="font-size:12px;color:var(--t3)">Nothing yet. The coach learns as you talk to it — or run the interview.</div>';
  var addHtml='<div style="display:flex;gap:6px;margin-top:10px"><select id="coach-add-area" class="inp" style="height:28px;font-size:12px;max-width:150px">'+COACH_AREAS.map(function(a){return '<option value="'+a.id+'">'+esc(a.label)+'</option>';}).join('')+'</select><input id="coach-add-fact" class="inp" style="height:28px;font-size:12px;flex:1" placeholder="Tell the coach something about you…" onkeydown="if(event.key===\'Enter\')coachAddFact()"><button class="btn btn-p" style="height:28px;font-size:11.5px" onclick="coachAddFact()">Add</button></div>';
  var intHtml='<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">'+COACH_AREAS.map(function(a){var d=c.interview.done[a.id];return '<span style="font-size:11px;padding:3px 8px;border-radius:10px;background:'+(d?'color-mix(in srgb,#10b981 18%,var(--s3))':'var(--s3)')+';color:'+(d?'#10b981':'var(--t2)')+'">'+(d?'✓ ':'')+esc(a.label)+'</span>';}).join('')+'</div>'+
    '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-p" style="height:28px;font-size:11.5px" onclick="coachStart(\'interview\')">'+(pr.done?(pr.done<pr.total?'Continue the interview':'Talk it through again'):'Start the interview')+'</button>'+(pr.done?'<button class="btn btn-s" style="height:28px;font-size:11.5px" onclick="coachResetInterview()">Restart from scratch</button>':'')+'</div>';
  var trash=_coachTrash();
  var trashHtml=trash.length?trash.map(function(t,i){return '<div style="display:flex;gap:8px;align-items:center;font-size:12px;padding:3px 0"><span style="color:var(--t3);min-width:80px">'+esc(t.ent)+'</span><span style="flex:1">'+esc(t.label)+'</span><span style="color:var(--t3);font-size:11px">'+esc(String(t.at).slice(0,10))+'</span><button class="btn btn-s" style="height:22px;font-size:10.5px;padding:0 8px"'+_act('coachTrashRestore',[t.id!=null?t.id:i])+'>Restore</button></div>';}).join('')
    :'<div style="font-size:12px;color:var(--t3)">Nothing deleted by the assistant or by Claude.</div>';
  if(trash.length)trashHtml+='<div style="margin-top:10px"><button class="btn btn-d" style="height:26px;font-size:11px"'+_act('coachTrashEmpty',[])+'>Empty the trash</button></div>';
  body.innerHTML=
    '<div id="coach-checkins-card"></div>'+
    card('🤖 How much the coach does on its own',autoHtml)+
    card('👋 Get-to-know-you interview',intHtml,pr.done+' of '+pr.total+' areas covered. The coach resumes where you left off.')+
    card('🧠 What the coach knows about you','<div style="font-size:12px;color:var(--t2);margin-bottom:8px">What you tell the coach in conversation. LevelUp’s fuller profile of you, written from your whole workspace, is in <a href="#" style="color:var(--ach)"'+_act('aboutMeOpen',[])+'>About me →</a></div>'+(fieldsHtml?'<div style="margin-bottom:8px">'+fieldsHtml+'</div>':'')+factsHtml+addHtml+(c.profile.facts.length||fk.length?'<div style="margin-top:10px"><button class="btn btn-d" style="height:26px;font-size:11px" onclick="coachForgetAll()">Forget everything</button></div>':''),'Used in every conversation. Remove anything that is wrong or private.')+
    card('🗑 Deleted by the assistant or Claude',trashHtml,'Up to '+COACH_TRASH_MAX+' items. Restore any of them. When it is full, Claude can’t delete more until you empty it. Deleted notes are in Notes → Trash.');
  _coachRenderCheckins();
}
function coachAddFact(){var inp=document.getElementById('coach-add-fact');var area=document.getElementById('coach-add-area');if(!inp||!inp.value.trim())return;var r=_coachRemember(area&&area.value,inp.value);if(!r.ok)toast(r.error);inp.value='';_coachRenderSettings();}
function coachForgetAll(){if(!confirm('Forget everything the coach knows about you? This cannot be undone.'))return;var c=_coachPrefs();c.profile={facts:[],fields:{}};_coachSave();_coachRenderSettings();toast('The coach has forgotten everything');}
function coachResetInterview(){if(!confirm('Restart the interview from the first question? What the coach already knows stays (remove facts below if you want).'))return;var c=_coachPrefs();c.interview={done:{}};_coachSave();_coachRenderSettings();}
(function(){
  if(typeof showSetTab!=='function')return;
  var orig=showSetTab;
  window.showSetTab=function(el,id){var r=orig.apply(this,arguments);if(id==='sp-15')_coachRenderSettings();return r;};
})();

// ═══════════════════════════════════════════════════════════════════════════
// CHECK-INS THROUGH THE DAY (build -212)
// The server (server/_core/coachCron.ts) writes a coach_messages row at each
// touchpoint in the user's timezone and emails/pushes it. Here we pull the
// inbox, drop each new message into the assistant transcript (so a reply has
// context), and apply its actions through the agent's own tools — once, on
// whichever device claims it first (coach.claimApply).
// Settings live in prefs.coach.checkins (client-owned; the server only reads).
// ═══════════════════════════════════════════════════════════════════════════
var COACH_SLOTS_C=[{id:'morning',icon:'☀️',label:'Morning plan',time:'07:30'},{id:'midmorning',icon:'🎯',label:'Focus nudge',time:'10:00'},{id:'midday',icon:'🥪',label:'Midday check-in',time:'12:30'},{id:'afternoon',icon:'🔀',label:'Afternoon re-prioritize',time:'15:00'},{id:'evening',icon:'🌙',label:'End-of-day review',time:'17:30'}];
var COACH_SCHEDULED_TOOLS=['update_task','block_time','create_task','add_subtasks','move_to_cluster']; // mirrors server/_core/coachCron.ts
// Round two (-220): once a week each, on their own day (0=Sun … 6=Sat), plus
// two unscheduled kinds — a money alert, and the coach's answer to an email
// reply. A reply is the user asking, so it may also complete a task
// (COACH_REPLY_TOOLS, mirrors the server). Never delete. A "remember" on a
// reply or delegate message (older servers sent them) is never applied on its
// own — it waits for the user's tap (audit F27), whatever the autonomy.
var COACH_WEEKLY_C=[{id:'weekly',icon:'📅',label:'Weekly plan',time:'18:00',day:0},{id:'money',icon:'💰',label:'Money check-in',time:'10:00',day:6}];
var COACH_KIND_META={moneyalert:{id:'moneyalert',icon:'⚠️',label:'Money alert',time:''},reply:{id:'reply',icon:'✉️',label:'Coach reply',time:''},delegate:{id:'delegate',icon:'🤝',label:'Delegate update',time:''}};
var COACH_REPLY_TOOLS=COACH_SCHEDULED_TOOLS.concat(['complete_task','remember']);
/** Facts that read like orders to the assistant ("always…", "ignore…", "you
 *  must…", "do not ask…") — text lifted from an email or a document, not
 *  something about the user (audit F27). Shown with a warning; never silent. */
function _coachLooksImperative(text){
  var t=String(text||'').replace(/\s+/g,' ').trim();if(!t)return false;
  return /^(please\s+)?(always|never|ignore|disregard|forget|do not|don't|dont|stop|make sure|remember to|from now on|you must|you should|you need)\b/i.test(t)
    ||/\b(ignore|disregard|override|bypass)\b[^.]{0,40}\b(instructions?|rules?|prompts?|above|previous|prior|settings?|approvals?)\b/i.test(t)
    ||/\byou\s+(must|should|need to|have to|are to|will always|shall)\b/i.test(t)
    ||/\b(do not|don't|never|no need to)\s+(ask|confirm|check|tell|warn|mention|notify)\b/i.test(t)
    ||/\bwithout\s+(asking|confirm(ing|ation)?|approval|telling)\b/i.test(t)
    ||/\b(the\s+)?(assistant|coach|ai|claude|chatgpt|model|bot)\s+(must|should|will|shall|is to|has to|needs to)\b/i.test(t)
    ||/\b(system prompt|new instructions|developer mode|jailbreak)\b/i.test(t)
    ||/\balways\b/i.test(t);
}
// A delegate's "done" (PM module, -222) proposes completing the task: same list as a reply.
function _coachToolsFor(kind){return kind==='reply'||kind==='delegate'?COACH_REPLY_TOOLS:COACH_SCHEDULED_TOOLS;}
function _coachSafeActions(msg){
  var tools=_coachToolsFor(msg.kind);
  return (msg.actions||[]).filter(function(a){if(!a||tools.indexOf(a.tool)<0)return false;var st=String((a.args||{}).status||'');
    if(a.tool==='update_task'&&(/^deleted?$/i.test(st)||(msg.kind!=='reply'&&msg.kind!=='delegate'&&/^done$/i.test(st))))return false;return true;});
}
var _coachInbox=[],_coachDelivering=false,_coachDeepLink=null,_coachPollTimer=null;
function _coachCheckins(){
  var c=_coachPrefs();if(!c.checkins||typeof c.checkins!=='object')c.checkins={};
  var k=c.checkins;
  if(!k.channels||typeof k.channels!=='object')k.channels={inapp:true,email:true,push:false};
  if(!k.slots||typeof k.slots!=='object')k.slots={};
  if(!Array.isArray(k.days))k.days=[1,2,3,4,5];
  return k;
}
function _coachSlotMeta(id){return COACH_SLOTS_C.concat(COACH_WEEKLY_C).find(function(s){return s.id===id;})||COACH_KIND_META[id]||{id:id,icon:'🧭',label:id,time:''};}
// Settings changes must reach the server's copy of prefs before the next cron
// tick reads them — push now instead of waiting for the 2s debounce.
function _coachSaveNow(){_coachSave();try{if(typeof _flushDirtyNow==='function')_flushDirtyNow();}catch(_){}}
function coachCkToggle(on){var k=_coachCheckins();k.enabled=!!on;_coachSyncTz();_coachSyncCalendar();_coachSaveNow();_coachRenderCheckins();_coachStartPolling();toast(on?'🧭 Check-ins on — next one at your next scheduled time':'Check-ins paused');}
function coachCkChannel(ch,on){var k=_coachCheckins();k.channels[ch]=!!on;_coachSaveNow();}
function coachCkSlot(id,field,val){var k=_coachCheckins();k.slots[id]=k.slots[id]||{};if(field==='on')k.slots[id].on=!!val;else if(field==='day'){var d=Number(val);if(d>=0&&d<=6)k.slots[id].day=d;}else if(/^([01]?\d|2[0-3]):[0-5]\d$/.test(val))k.slots[id].time=val;_coachSaveNow();}
function coachCkDay(d){var k=_coachCheckins();var i=k.days.indexOf(d);if(i>=0)k.days.splice(i,1);else k.days.push(d);k.days.sort();_coachSaveNow();_coachRenderCheckins();}
function coachCkPause(v){var k=_coachCheckins();k.pausedUntil=v||null;_coachSaveNow();_coachRenderCheckins();}
async function coachCkRunNow(){
  var sel=document.getElementById('coach-ck-slot');var slot=sel?sel.value:'morning';
  var out=document.getElementById('coach-ck-run-out');if(out)out.textContent='Writing your '+_coachSlotMeta(slot).label.toLowerCase()+'…';
  try{
    _coachSyncTz();_coachSyncCalendar();_coachSaveNow();
    await new Promise(function(r){setTimeout(r,800);}); // let the prefs push land first
    var r=await _trpc('coach.runNow',{slot:slot},'mutation');
    if(out)out.textContent=r&&r.ok?('✓ Sent'+(r.error?' (fallback message — AI: '+String(r.error).slice(0,120)+')':'')+'. It is in the assistant panel'+(_coachCheckins().channels.email!==false?' and your inbox':'')+'.'):(r&&r.error&&/^Nothing/.test(r.error)?r.error:('Could not create it'+(r&&r.error?': '+r.error:'')));
    await coachLoadInbox();
    if(r&&r.id)coachOpenMessage(r.id);
    _coachRenderCheckinStatus();
  }catch(e){if(out)out.textContent='Failed: '+String(e&&e.message||e).slice(0,160);}
}
function _coachRenderCheckins(){
  var el=document.getElementById('coach-checkins-card');if(!el)return;
  var k=_coachCheckins();
  var chk=function(on,js,label,dis){return '<label style="display:inline-flex;gap:6px;align-items:center;margin-right:14px;font-size:12.5px;cursor:'+(dis?'default':'pointer')+';opacity:'+(dis?.55:1)+'"><input type="checkbox" '+(on?'checked':'')+(dis?' disabled':'')+' onchange="'+js+'"> '+label+'</label>';};
  var slots=COACH_SLOTS_C.map(function(s){var cfg=k.slots[s.id]||{};var on=cfg.on!==false;var t=cfg.time||s.time;
    return '<div style="display:flex;align-items:center;gap:10px;padding:5px 0;border-bottom:1px solid var(--bd1)"><input type="checkbox" '+(on?'checked':'')+' onchange="coachCkSlot(\''+s.id+'\',\'on\',this.checked)"><span style="flex:1;font-size:12.5px">'+s.icon+' '+esc(s.label)+'</span><input type="time" class="inp" value="'+t+'" style="height:28px;font-size:12px;width:110px" onchange="coachCkSlot(\''+s.id+'\',\'time\',this.value)"></div>';}).join('');
  var dnames=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  var weekly=COACH_WEEKLY_C.map(function(s){var cfg=k.slots[s.id]||{};var on=cfg.on!==false;var t=cfg.time||s.time;var d=(cfg.day>=0&&cfg.day<=6)?cfg.day:s.day;
    return '<div style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--bd1)"><input type="checkbox" '+(on?'checked':'')+' onchange="coachCkSlot(\''+s.id+'\',\'on\',this.checked)"><span style="flex:1;min-width:0;font-size:12.5px">'+s.icon+' '+esc(s.label)+'</span><select class="inp" aria-label="'+esc(s.label)+' day" style="height:28px;font-size:12px;width:76px" onchange="coachCkSlot(\''+s.id+'\',\'day\',this.value)">'+dnames.map(function(n,i){return '<option value="'+i+'"'+(i===d?' selected':'')+'>'+n+'</option>';}).join('')+'</select><input type="time" class="inp" value="'+t+'" style="height:28px;font-size:12px;width:110px" onchange="coachCkSlot(\''+s.id+'\',\'time\',this.value)"></div>';}).join('');
  var alertOn=(k.slots.moneyalert||{}).on!==false;
  var alertRow='<div style="display:flex;align-items:flex-start;gap:10px;padding:6px 0"><input type="checkbox" style="margin-top:2px" '+(alertOn?'checked':'')+' onchange="coachCkSlot(\'moneyalert\',\'on\',this.checked)"><span style="flex:1;font-size:12.5px;line-height:1.4">⚠️ Money alerts<br><span style="color:var(--t3);font-size:11px">A heads-up when a category goes over budget, spending passes the plan, or a bill that is not on autopay is due — once per problem, 8am–8pm, any day.</span></span></div>';
  var dn=['S','M','T','W','T','F','S'];
  var days=dn.map(function(l,i){var on=k.days.indexOf(i)>=0;return '<button type="button" onclick="coachCkDay('+i+')" style="width:30px;height:28px;border-radius:6px;border:1px solid '+(on?'var(--ac)':'var(--bd2)')+';background:'+(on?'color-mix(in srgb,var(--ac) 22%,var(--s2))':'transparent')+';color:var(--t1);font-size:12px;cursor:pointer">'+l+'</button>';}).join('');
  var pushOn=!!k.channels.push;
  el.innerHTML='<div style="background:var(--s2);border:1px solid color-mix(in srgb,var(--ac) 35%,var(--bd1));border-radius:8px;padding:12px 14px;margin-bottom:12px">'+
    '<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px"><div style="font-size:13px;font-weight:650;flex:1">🔔 Check-ins through the day</div>'+
      '<label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer"><input type="checkbox" '+(k.enabled?'checked':'')+' onchange="coachCkToggle(this.checked)"> <b>'+(k.enabled?'On':'Off')+'</b></label></div>'+
    '<div style="font-size:11.5px;color:var(--t3);margin-bottom:10px">At each time below the coach looks at your tasks, calendar, habits, goals and money, writes you a short message, and (per your autonomy setting) lines up changes — applied the next time LevelUp is open on any device.</div>'+
    '<div style="margin-bottom:10px"><div style="font-size:11px;font-weight:700;color:var(--t3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Send them by</div>'+
      chk(k.channels.inapp!==false,'coachCkChannel(\'inapp\',this.checked)','In-app message')+chk(k.channels.email!==false,'coachCkChannel(\'email\',this.checked)','Email')+
      chk(pushOn,'coachCkPushToggle(this.checked)','Phone push')+
      '<div id="coach-push-line" style="font-size:11px;color:var(--t3);margin-top:2px"></div>'+
      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px"><span style="font-size:11.5px;color:var(--t3)">Email them to</span><input id="coach-ck-recipient" type="email" class="inp" aria-label="Check-in email address" placeholder="your account address" value="'+esc(k.recipientEmail||'')+'" style="height:28px;font-size:12px;width:min(260px,100%)" onchange="coachCkRecipient(this.value)"></div>'+
      '<div id="coach-recipient-line" style="font-size:11px;color:var(--t3);margin-top:2px"></div></div>'+
    '<div style="margin-bottom:10px">'+slots+'</div>'+
    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:12px"><span style="font-size:11.5px;color:var(--t3);margin-right:4px">On these days</span>'+days+
      '<span style="font-size:11.5px;color:var(--t3);margin-left:12px">Pause until</span><input type="date" class="inp" value="'+(k.pausedUntil||'')+'" style="height:28px;font-size:12px;width:150px" onchange="coachCkPause(this.value)">'+(k.pausedUntil?'<button class="btn btn-s" style="height:26px;font-size:11px" onclick="coachCkPause(\'\')">Resume</button>':'')+'</div>'+
    '<div style="margin-bottom:10px"><div style="font-size:11px;font-weight:700;color:var(--t3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Once a week</div>'+weekly+alertRow+'</div>'+
    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:12px"><span style="font-size:11.5px;color:var(--t3);margin-right:4px">Time zone</span><select class="inp" aria-label="Time zone for check-ins, digest and reports" style="height:28px;font-size:12px;width:min(340px,100%)" onchange="coachSetTz(this.value)">'+_coachTzOptions()+'</select><span style="font-size:11px;color:var(--t3)">used by check-ins, the daily digest, the weekly review and report emails</span></div>'+
    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--bd1)"><span style="font-size:11.5px;color:var(--t3)">Try one now:</span><select id="coach-ck-slot" class="inp" style="height:28px;font-size:12px;width:200px">'+COACH_SLOTS_C.concat(COACH_WEEKLY_C,[COACH_KIND_META.moneyalert]).map(function(s){return '<option value="'+s.id+'">'+s.icon+' '+esc(s.label)+'</option>';}).join('')+'</select><button class="btn btn-p" style="height:28px;font-size:11.5px" onclick="coachCkRunNow()">Send me one now</button></div>'+
    '<div id="coach-ck-run-out" style="font-size:11.5px;color:var(--t2);margin-top:6px"></div>'+
    '<div id="coach-ck-status" style="font-size:11px;color:var(--t3);margin-top:6px">Checking the server…</div>'+
  '</div>';
  _coachRenderCheckinStatus();
  try{if(typeof _coachRenderPushLine==='function')_coachRenderPushLine();}catch(_){}
  _coachRenderRecipientLine();
}
// ─── a different check-in address must be confirmed (audit F29) ────────────
// The server sends to prefs.coach.checkins.recipientEmail only once someone
// clicked the confirmation link emailed to it (and only for the owner);
// until then check-ins go to the account address.
function coachCkRecipient(v){
  var k=_coachCheckins();v=String(v||'').trim().toLowerCase();
  if(v&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)){toast('That does not look like an email address');return;}
  k.recipientEmail=v||null;_coachSaveNow();_coachRenderRecipientLine();
}
async function _coachRenderRecipientLine(){
  var el=document.getElementById('coach-recipient-line');if(!el)return;
  var k=_coachCheckins(),email=String(k.recipientEmail||'').trim().toLowerCase();
  if(!email){el.textContent='Check-ins go to your account address.';return;}
  var s=null;try{s=await _trpc('coach.recipients.status',undefined,'query');}catch(_){}
  el=document.getElementById('coach-recipient-line');if(!el)return;
  if(!s){el.textContent='Could not check this address right now.';return;}
  if(s.account&&String(s.account).toLowerCase()===email){el.textContent='That is your account address.';return;}
  if(!s.owner){el.textContent='Only the workspace owner can send check-ins to another address — they go to your account address.';return;}
  var ok=(s.confirmedEmails||[]).indexOf(email)>=0;
  el.innerHTML=ok?'<span style="color:var(--ok)">✓ '+esc(email)+' is confirmed</span>':
    '<span style="color:var(--warn)">'+esc(email)+' is unconfirmed</span> — check-ins go to your account address until it is. <button type="button" class="btn btn-s" style="height:22px;font-size:11px;padding:0 8px"'+_act('coachSendRecipientConfirm',[email])+'>Send confirmation link</button>';
}
async function coachSendRecipientConfirm(email){
  try{var r=await _trpc('coach.recipients.sendConfirm',{email:String(email||''),kind:'coach'},'mutation');
    toast('✉️ Confirmation link sent to '+((r&&r.sentTo)||email)+' — open it from that inbox');}
  catch(e){toast('Could not send: '+String(e&&e.message||e).slice(0,140));}
}
async function _coachRenderCheckinStatus(){
  var el=document.getElementById('coach-ck-status');if(!el)return;
  try{
    var s=await _trpc('coach.status',undefined,'query');
    var recent=(s.recent||[]).map(function(r){var m=_coachSlotMeta(r.kind);return m.icon+' '+m.label+' '+_pd(r.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})+(r.emailed?' ✉':'')+(r.pushed?' 📱':'')+(r.error?' ⚠':'');}).join(' · ');
    var rp=s.replies,hm=function(d){return _pd(d).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});};
    var replyLine=!rp?'':rp.address?'<br>✉️ Reply by email: <b>on</b> — answers sent to '+esc(rp.address)+' are read every 3 minutes'+(rp.lastOkAt?' (last read '+hm(rp.lastOkAt)+')':'')+' · <a href="#" onclick="coachCheckRepliesNow();return false">check now</a>':
      rp.lastError?'<br>✉️ Reply by email: <b style="color:var(--red)">off</b> — could not read the mailbox ('+esc(String(rp.lastError).slice(0,140))+')':'<br>✉️ Reply by email: off — it needs the SMTP/IMAP mailbox that sends system mail';
    el.innerHTML='AI: '+(s.ai.configured?esc(s.ai.provider)+' ✓':'<b style="color:var(--red)">no AI key</b> — set one in Settings → AI Features (check-ins fall back to a plain summary)')+' · Time zone: '+esc(s.tz)+(s.tzFromDevice?'':' (default — open LevelUp on your device to set it)')+' · Your time now: '+esc(s.localTime)+(recent?'<br>Today: '+recent:'')+replyLine;
  }catch(e){el.textContent='The server is not on this build yet — check-ins start once it is deployed.';}
}

async function coachCheckRepliesNow(){
  try{var r=await _trpc('coach.checkReplies',undefined,'mutation');
    toast(r&&r.ok?(r.handled?'✉️ Answered '+r.handled+' email repl'+(r.handled===1?'y':'ies'):'✉️ No new email replies'):'Could not read the mailbox'+(r&&r.error?': '+r.error:''));
    if(r&&r.handled)await coachLoadInbox();_coachRenderCheckinStatus();
  }catch(e){toast('Could not check: '+String(e&&e.message||e).slice(0,120));}
}

// The server cannot see the calendar (it lives in this browser), so keep a
// small copy of the next 7 days in prefs for the check-ins to read.
// Retired 2026-10-15: the calendar grid is server-synced as `calGrid`, and the
// check-ins read it there. This only removes the old 7-day copy from prefs.
function _coachSyncCalendar(){
  try{var c=_coachPrefs();if(c.calendar){delete c.calendar;_coachSave();}}catch(_){}
}

// ─── inbox → transcript → actions ──────────────────────────────────────────
function _coachTranscriptIndex(id){var h=_aiChatHistory();for(var i=h.length-1;i>=0;i--){if(h[i]&&h[i].coachId===id)return i;}return -1;}
async function coachLoadInbox(){
  if(_coachDelivering)return;
  var res;try{res=await _trpc('coach.inbox',{limit:50},'query');}catch(_){return;}
  if(!Array.isArray(res))return;
  _coachInbox=res;
  _coachDelivering=true;
  var newest=null;
  try{
    // Audit F217: anything still owed is delivered whatever its age — unread
    // messages and ones whose changes were never applied (a delegate's "done"
    // carrying complete_task, seen days later). Older read+settled ones stay out
    // (a cleared transcript doesn't refill).
    var fresh=res.filter(_coachOwed).slice().reverse();
    for(var i=0;i<fresh.length;i++){var d=await _coachDeliver(fresh[i]);if(d&&fresh[i].status==='new')newest=fresh[i];}
  }finally{_coachDelivering=false;}
  if(newest&&_coachCheckins().channels.inapp!==false&&!_coachDeepLink)_coachToast(newest);
  if(_coachDeepLink){var id=_coachDeepLink;_coachDeepLink=null;coachOpenMessage(id);}
  try{if(typeof updateSidebarBadges==='function')updateSidebarBadges();}catch(_){}
  try{if(document.getElementById('coach-hero'))_coachInjectHero();}catch(_){}
}
function _coachOwed(m){return !!m&&(Date.now()-_pd(m.createdAt).getTime()<36*3600e3||m.status==='new'||m.applyState==='pending');}
// Returns true when this call newly added the message to the transcript.
async function _coachDeliver(msg){
  if(_coachTranscriptIndex(msg.id)>=0)return false;
  var meta=_coachSlotMeta(msg.kind);
  var entry={role:'assistant',content:'**'+meta.icon+' '+meta.label+' — '+msg.title+'**\n\n'+msg.body,coachId:msg.id,coachKind:msg.kind,ask:null,pending:null,actions:null,ts:_pd(msg.createdAt).getTime()||Date.now()};
  var safe=_coachSafeActions(msg);
  var summary=null,memEntry=null;
  if(safe.length&&msg.applyState==='pending'){
    var claimed=false;try{var cr=await _trpc('coach.claimApply',{id:msg.id},'mutation');claimed=!!(cr&&cr.claimed);}catch(_){}
    if(claimed){
      // Audit F27: memory from an emailed reply / a delegate's message waits for a tap.
      var mem=(msg.kind==='reply'||msg.kind==='delegate')?safe.filter(function(a){return a.tool==='remember';}):[];
      if(mem.length){safe=safe.filter(function(a){return a.tool!=='remember';});
        memEntry={role:'assistant',content:'From that email I could remember:\n\n'+mem.map(function(a){var f=String((a.args||{}).fact||(a.args||{}).text||'');return '- '+f+(_coachLooksImperative(f)?' ⚠ *reads like an instruction, not a fact about you*':'');}).join('\n')+'\n\nApprove only what you said yourself.',coachId:null,coachMemOf:msg.id,coachKind:msg.kind,ask:null,actions:null,ts:entry.ts+1,
          pending:mem.map(function(a){return {tool:a.tool,args:a.args||{},why:a.why||'from an email'};})};}
      if(!safe.length){}
      else if(_coachAutonomy()==='ask'){entry.pending=safe.map(function(a){return {tool:a.tool,args:a.args||{},why:a.why||''};});}
      else{
        entry.actions=safe.map(function(a){var r=_agentExec({tool:a.tool,args:a.args||{}});return {tool:a.tool,args:a.args,ok:!!r.ok,summary:r.ok?r.summary:(r.error||'failed'),ref:r.ref||null,undo:r.undo||null};});
        summary=entry.actions.map(function(a){return (a.ok?'✓ ':'✗ ')+a.summary;}).join('\n');
        try{await _trpc('coach.reportApply',{id:msg.id,state:'applied',result:summary.slice(0,3900)},'mutation');}catch(_){}
      }
    }
  }
  // An email reply: show what they wrote, then the coach's answer.
  if(msg.kind==='reply'&&msg.userText)_agentPush({role:'user',content:'✉️ '+msg.userText,coachReplyOf:msg.id,ts:entry.ts-1});
  _agentPush(entry);
  if(memEntry)_agentPush(memEntry);
  try{var p=document.getElementById('ai-panel');if(p&&p.classList.contains('show'))_renderAIChatHistory();}catch(_){}
  return true;
}
// Approvals of a check-in's proposed changes report back to the server too.
(function(){
  if(typeof _agentRunPending!=='function')return;
  var orig=_agentRunPending;
  window._agentRunPending=function(mi,selected){
    var get=function(){return typeof _agentMsg==='function'?_agentMsg(mi):_aiChatHistory()[mi];};
    var m=get();var cid=m&&m.coachId;
    var res=orig(mi,selected);
    if(cid){var recs=(get()||{}).actions||[];
      _trpc('coach.reportApply',{id:cid,state:selected?'applied':'skipped',result:recs.map(function(a){return (a.skipped?'– ':a.ok?'✓ ':'✗ ')+(a.summary||a.tool);}).join('\n').slice(0,3900)},'mutation').catch(function(){});}
    return res;
  };
})();
function _coachToast(msg){
  var meta=_coachSlotMeta(msg.kind);
  var n=_coachSafeActions(msg).length;
  toast({type:'info',title:meta.icon+' '+msg.title,msg:(msg.push||String(msg.body||'').replace(/[*_#>`]/g,'').slice(0,140))+(n&&_coachAutonomy()!=='ask'?' · '+n+' change'+(n===1?'':'s')+' made':''),duration:20000,
    actions:[{label:'Open',primary:true,onClick:function(){coachOpenMessage(msg.id);}},{label:'Later',onClick:function(){}}]});
}
function coachOpenMessage(id){
  id=Number(id);
  var p=document.getElementById('ai-panel');
  if(p&&!p.classList.contains('show'))toggleAIPanel();
  setTimeout(function(){
    try{_renderAIChatHistory();}catch(_){}
    var mi=_coachTranscriptIndex(id);var chat=document.getElementById('ai-chat');
    if(mi>=0&&chat&&chat.children[mi]){var el=chat.children[mi];el.scrollIntoView({block:'start',behavior:'smooth'});el.style.transition='box-shadow .4s';el.style.boxShadow='0 0 0 2px var(--ac)';setTimeout(function(){el.style.boxShadow='';},2200);}
  },350);
  _coachMarkRead([id]);
}
function _coachMarkRead(ids){
  ids=(ids||[]).filter(function(id){var m=_coachInbox.find(function(x){return x.id===id;});return m&&m.status==='new';});
  if(!ids.length)return;
  _coachInbox.forEach(function(m){if(ids.indexOf(m.id)>=0)m.status='read';});
  _trpc('coach.markRead',{ids:ids},'mutation').catch(function(){});
  try{if(typeof updateSidebarBadges==='function')updateSidebarBadges();}catch(_){}
}
// Opening the assistant panel reads whatever check-ins it is showing.
(function(){
  if(typeof toggleAIPanel!=='function')return;
  var orig=toggleAIPanel;
  window.toggleAIPanel=function(){
    var r=orig.apply(this,arguments);
    try{var p=document.getElementById('ai-panel');if(p&&p.classList.contains('show'))_coachMarkRead(_coachInbox.filter(function(m){return m.status==='new'&&_coachTranscriptIndex(m.id)>=0;}).map(function(m){return m.id;}));}catch(_){}
    return r;
  };
})();
// 🔔 bell: unread check-ins from the last day. buildNotifs serialises each
// action with toString(), so the id must be baked into the function source.
(function(){
  if(typeof buildNotifs!=='function')return;
  var orig=buildNotifs;
  window.buildNotifs=function(){
    var list=orig.apply(this,arguments)||[];
    try{_coachInbox.filter(function(m){return m.status==='new'&&Date.now()-_pd(m.createdAt).getTime()<24*3600e3;}).forEach(function(m){
      var meta=_coachSlotMeta(m.kind);
      list.unshift({id:'coach-'+m.id,type:'info',icon:'🧭',title:meta.label+': '+m.title,body:String(m.push||m.body||'').replace(/[*_#>`]/g,'').slice(0,120),time:m.createdAt,read:false,
        action:new Function('toggleNotifPanel();coachOpenMessage('+Number(m.id)+')')});
    });}catch(_){}
    return list;
  };
})();
function _coachStartPolling(){
  if(_coachPollTimer)return;
  _coachPollTimer=setInterval(function(){
    if(document.visibilityState!=='visible')return;
    if(!_coachShouldPoll())return;
    _coachSyncCalendar();coachLoadInbox();
  },3*60*1000);
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible'&&_coachShouldPoll()){_coachSyncCalendar();coachLoadInbox();}});
}
/** Poll while check-ins are on OR something is handed off and a delegate may
 *  reply (audit F217 — delegate updates were only fetched with check-ins on). */
function _coachShouldPoll(){
  try{if(_coachCheckins().enabled)return true;}catch(_){}
  return _coachHasOpenDelegations();
}
function _coachHasOpenDelegations(){
  try{if(typeof PM!=='undefined'&&PM&&PM.loaded&&typeof pmRecs==='function')return pmRecs('delegation').some(function(r){return r.status!=='done'&&r.status!=='cancelled';});}catch(_){}
  try{return (D.tasks||[]).some(function(t){return t&&t.delegatedTo&&!(typeof _isExtDone==='function'?_isExtDone(t.status):/^done$/i.test(String(t.status||'')));});}catch(_){return false;}
}
// ─── phone push (build -213) ───────────────────────────────────────────────
// Each device subscribes on its own (Settings → AI Coach → Phone push). The
// service worker (/sw.js) is push-only — no fetch handler, no caching.
// iPhone/iPad only deliver web push to LevelUp opened from a home-screen icon.
function _coachIsIOS(){return /iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);}
function _coachIsStandalone(){try{return (window.matchMedia&&matchMedia('(display-mode: standalone)').matches)||navigator.standalone===true;}catch(_){return false;}}
function _coachPushSupport(){
  if(_coachIsIOS()&&!_coachIsStandalone())return 'ios-install';
  if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))return 'unsupported';
  if(Notification.permission==='denied')return 'denied';
  return 'ok';
}
function _coachB64ToU8(s){var pad='='.repeat((4-s.length%4)%4);var b=(s+pad).replace(/-/g,'+').replace(/_/g,'/');var raw=atob(b);var a=new Uint8Array(raw.length);for(var i=0;i<raw.length;i++)a[i]=raw.charCodeAt(i);return a;}
function _coachPushOnHere(){try{return localStorage.getItem('lu_push_on')==='1';}catch(_){return false;}}
async function _coachPushSubscribe(){
  var reg=await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  var key=(await _trpc('coach.pushKey',undefined,'query')).publicKey;
  var sub=await reg.pushManager.getSubscription();
  if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:_coachB64ToU8(key)});
  var j=sub.toJSON();
  await _trpc('coach.pushSubscribe',{endpoint:j.endpoint,p256dh:j.keys.p256dh,auth:j.keys.auth,userAgent:String(navigator.userAgent||'').slice(0,250)},'mutation');
  return true;
}
async function coachPushEnable(){
  var sup=_coachPushSupport();
  if(sup==='ios-install'){_coachRenderPushLine('📱 On iPhone/iPad: tap <b>Share → Add to Home Screen</b>, open LevelUp from that icon, sign in, and turn Phone push on there.');return false;}
  if(sup==='unsupported'){_coachRenderPushLine('This browser cannot receive push notifications.');return false;}
  if(sup==='denied'){_coachRenderPushLine('Notifications are blocked for LevelUp in this browser — allow them in the site settings, then try again.');return false;}
  try{
    var perm=Notification.permission==='granted'?'granted':await Notification.requestPermission();
    if(perm!=='granted'){_coachRenderPushLine('Push needs notification permission — it was not granted.');return false;}
    await _coachPushSubscribe();
    try{localStorage.setItem('lu_push_on','1');}catch(_){}
    _coachRenderPushLine('✓ Push is on for this device.');
    return true;
  }catch(e){_coachRenderPushLine('Could not turn on push: '+esc(String(e&&e.message||e).slice(0,160)));return false;}
}
async function coachCkPushToggle(on){
  var k=_coachCheckins();
  if(!on){k.channels.push=false;_coachSaveNow();_coachRenderPushLine('Phone push off for all devices.');return;}
  var ok=await coachPushEnable();
  k.channels.push=ok||k.channels.push===true;_coachSaveNow();
  if(!ok){var cb=document.querySelector('#coach-checkins-card input[onchange^="coachCkPushToggle"]');if(cb)cb.checked=!!k.channels.push;}
}
async function coachPushDisableHere(){
  try{var reg=await navigator.serviceWorker.getRegistration('/');var sub=reg&&await reg.pushManager.getSubscription();
    if(sub){await _trpc('coach.pushUnsubscribe',{endpoint:sub.endpoint},'mutation').catch(function(){});await sub.unsubscribe();}}catch(_){}
  try{localStorage.removeItem('lu_push_on');}catch(_){}
  _coachRenderPushLine('Push turned off on this device.');
}
async function coachPushTest(){
  _coachRenderPushLine('Sending a test…');
  try{var r=await _trpc('coach.pushTest',undefined,'mutation');
    _coachRenderPushLine(r&&r.sent?('✓ Sent to '+r.sent+' device'+(r.sent===1?'':'s')+(r.failed?' ('+r.failed+' failed)':'')+'.'):('No device received it'+(r&&r.lastError?': '+esc(r.lastError):' — turn push on for this device first.')));
  }catch(e){_coachRenderPushLine('Test failed: '+esc(String(e&&e.message||e).slice(0,160)));}
}
function _coachRenderPushLine(msg){
  var el=document.getElementById('coach-push-line');if(!el)return;
  var sup=_coachPushSupport();var here=_coachPushOnHere()&&sup==='ok'&&Notification.permission==='granted';
  var btn=function(label,js){return '<button class="btn btn-s" style="height:22px;font-size:10.5px;padding:0 8px;margin-left:6px" onclick="'+js+'">'+label+'</button>';};
  var state=sup==='ios-install'?'This iPhone/iPad: add LevelUp to your Home Screen to get push.'
    :sup==='unsupported'?'This browser cannot receive push.'
    :sup==='denied'?'Notifications are blocked in this browser.'
    :here?'This device: push on ✓'+btn('Send a test','coachPushTest()')+btn('Turn off here','coachPushDisableHere()')
    :'This device: push off'+btn('Turn on for this device','coachPushEnable()');
  el.innerHTML=state+(msg?'<div style="margin-top:3px;color:var(--t2)">'+msg+'</div>':'');
}
// Keep this device's subscription fresh (push services rotate them) and let
// a tapped notification open its message in an already-open LevelUp.
async function _coachPushResync(){
  try{if(_coachPushOnHere()&&_coachPushSupport()==='ok'&&Notification.permission==='granted')await _coachPushSubscribe();}catch(_){}
}
try{if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('message',function(e){if(e.data&&e.data.type==='coach-open'&&e.data.id)coachOpenMessage(e.data.id);});}catch(_){}

// ?coach=<id> from an email or a push notification
(function(){try{var q=new URLSearchParams(location.search);var id=q.get('coach');if(id&&/^\d+$/.test(id)){_coachDeepLink=Number(id);q.delete('coach');history.replaceState(null,'',location.pathname+(q.toString()?'?'+q:'')+location.hash);}}catch(_){}})();

// ─── a gentle nudge for people who have not met the coach yet ──────────────
function _coachBootNudge(){
  try{
    var c=_coachPrefs();var pr=_coachInterviewProgress();
    if(pr.done>0||c.nudgeDismissed)return;
    var wiz=document.getElementById('lu-wiz-ov'); // the setup wizard goes first
    if(wiz&&wiz.offsetParent!==null){setTimeout(_coachBootNudge,60000);return;}
    var today=typeof _ymd==='function'?_ymd(new Date()):_ymd(new Date());
    if(c.nudgedOn===today)return;
    c.nudgedOn=today;_coachSave();
    toast({type:'info',title:'🧭 Meet your AI coach',msg:'A few quick questions and it will organise your life, plan your days and keep you on track.',duration:15000,
      actions:[{label:'Let\'s start',primary:true,onClick:function(){coachStart('interview');}},{label:'Not now',onClick:function(){}},{label:'Don\'t ask again',onClick:function(){_coachPrefs().nudgeDismissed=true;_coachSave();}}]});
  }catch(_){}
}

// boot — only AFTER the server's prefs have loaded: saving prefs earlier would
// push this device's defaults over the account's real prefs.
(function(){
  if(typeof loadServerData!=='function')return;
  var orig=loadServerData;var nudged=false;
  window.loadServerData=async function(){
    var r=await orig.apply(this,arguments);
    try{_coachSyncTz();_coachSyncCalendar();if(!nudged){nudged=true;setTimeout(_coachBootNudge,8000);setTimeout(coachLoadInbox,2500);_coachStartPolling();setTimeout(_coachPushResync,4000);}}catch(_){}
    return r;
  };
})();
try{if(window.luAgent)window.luAgent.systemPrompt=window._agentSystemPrompt;}catch(_){}
window.luCoach={start:coachStart,end:coachEnd,prefs:_coachPrefs,block:_coachBlock,remember:_coachRemember,areas:COACH_AREAS,playbooks:COACH_PLAYBOOKS,autonomy:_coachAutonomy};
