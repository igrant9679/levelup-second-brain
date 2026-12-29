// ═══════════════════════════════════════════════════════════════════════════
// MEETINGS (build -347)
//
// A transcript or a recording goes in; a summary, action items, decisions, open
// questions, detailed notes and a follow-up email come out. The person then
// chooses what to FILE into LevelUp: a meeting note, tasks (a teammate's by
// account id), decisions and risks in a project's log, the follow-up as a mail
// draft. Nothing is filed by itself.
//
// A meeting is private to the person who added it (server: routers/meetings.ts,
// _core/meetingStore.ts). The work happens in the background on the server
// (_core/meetingJob.ts); this page asks again until a meeting is ready.
//
// Loaded after app-pm.js. Registers its own screen, sidebar row and palette
// entries (the pattern app-pm.js uses). Markup uses _act() only; inputs are
// wired by one delegated listener at the end of this file.
// ═══════════════════════════════════════════════════════════════════════════
var MT={list:[],loaded:false,loading:null,err:'',q:'',open:null,detail:null,tab:'summary',speech:null,timer:null,tq:'',form:null,hold:[],holdAt:0,stamp:'',polledAt:0,watchedAt:0,ask:{q:'',turns:[],busy:false},hit:null};
var MT_TYPES=[['general','General meeting'],['client','Client or sales call'],['oneonone','One-on-one'],['project','Project review'],['interview','Interview'],['class','Class or talk'],['brainstorm','Brainstorm']];
var MT_WORKING={queued:1,transcribing:1,analyzing:1};
var MT_EXT_TYPE={mp3:'audio/mpeg',m4a:'audio/mp4',mp4:'video/mp4',mov:'video/quicktime',wav:'audio/wav',webm:'video/webm',ogg:'audio/ogg',oga:'audio/ogg',opus:'audio/ogg',aac:'audio/aac',flac:'audio/flac',mkv:'video/x-matroska',wma:'audio/x-ms-wma'};

function _mtCss(){
  if(document.getElementById('lu-meetings-css'))return;
  var s=document.createElement('style');s.id='lu-meetings-css';
  s.textContent=[
  '.si[data-n="meetings"] svg{stroke:#0ea5e9}',
  '#meetings-main .mt-sub{font-size:12px;color:var(--t2);margin-top:2px}',
  '#meetings-main .mt-acts{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
  '#meetings-main .mt-list{display:flex;flex-direction:column;gap:8px;margin-top:12px}',
  '#meetings-main .mt-row{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border:1px solid var(--bd1);border-radius:10px;background:var(--s1);cursor:pointer;text-align:left}',
  '#meetings-main .mt-row:hover{border-color:var(--bd2);background:var(--s2)}',
  '#meetings-main .mt-row .t{font-size:14px;font-weight:600;color:var(--t1);overflow-wrap:anywhere}',
  '#meetings-main .mt-row .m{font-size:12px;color:var(--t2);margin-top:2px}',
  '#meetings-main .mt-row .p{font-size:12px;color:var(--t2);margin-top:6px;line-height:1.5;overflow-wrap:anywhere}',
  '#meetings-main .mt-row .g{flex:1;min-width:0}',
  '.mt-chip{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:600;padding:2px 8px;border-radius:10px;border:1px solid var(--bd2);color:var(--t1);background:var(--s3);white-space:nowrap}',
  '.mt-chip.work{border-color:var(--ac)}.mt-chip.bad{border-color:var(--red)}.mt-chip.ok{border-color:var(--ok)}',
  '#meetings-main .mt-head{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap;margin:10px 0 4px}',
  '#meetings-main .mt-head h2{font-size:20px;font-weight:700;color:var(--t1);margin:0;overflow-wrap:anywhere;flex:1;min-width:200px}',
  '#meetings-main .mt-meta{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--t2);margin-bottom:10px}',
  '#meetings-main .mt-tabs{display:flex;gap:4px;flex-wrap:wrap;border-bottom:1px solid var(--bd1);margin:12px 0}',
  '#meetings-main .mt-tab{border:none;background:transparent;color:var(--t2);font:inherit;font-size:13px;font-weight:600;padding:8px 12px;border-bottom:2px solid transparent;cursor:pointer}',
  '#meetings-main .mt-tab[aria-selected=true]{color:var(--t1);border-bottom-color:var(--ac)}',
  '#meetings-main .mt-card{border:1px solid var(--bd1);border-radius:10px;background:var(--s1);padding:14px 16px;margin-bottom:12px}',
  '#meetings-main .mt-card h3{font-size:13px;font-weight:700;color:var(--t1);margin:0 0 8px}',
  '#meetings-main .mt-card p,#meetings-main .mt-card li{font-size:13px;line-height:1.6;color:var(--t1);overflow-wrap:anywhere}',
  '#meetings-main .mt-card ul{margin:0;padding-left:20px}',
  '#meetings-main .mt-md h1,#meetings-main .mt-md h2,#meetings-main .mt-md h3{font-size:14px;margin:14px 0 4px;line-height:1.4}#meetings-main .mt-md>:first-child{margin-top:0}#meetings-main .mt-md ul,#meetings-main .mt-md ol{padding-left:20px;margin:4px 0 8px}#meetings-main .mt-md p{margin:4px 0 8px}#meetings-main .mt-md li{margin:2px 0}',
  '#meetings-main .mt-act{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--bd1)}',
  '#meetings-main .mt-act:first-of-type{border-top:none}',
  '#meetings-main .mt-act .w{font-size:12px;color:var(--t2);margin-top:2px}',
  '#meetings-main .mt-turn{display:grid;grid-template-columns:140px minmax(0,1fr);gap:10px;padding:8px 0;border-top:1px solid var(--bd1);font-size:13px;line-height:1.6}',
  '#meetings-main .mt-turn .who{font-weight:600;color:var(--t1);overflow-wrap:anywhere}',
  '#meetings-main .mt-turn .who small{display:block;font-weight:400;color:var(--t2);font-size:11px}',
  '#meetings-main .mt-turn .said{color:var(--t1);overflow-wrap:anywhere}',
  '#meetings-main .mt-pre{white-space:pre-wrap;font:inherit;font-size:13px;line-height:1.6;color:var(--t1);margin:0;overflow-wrap:anywhere}',
  '#meetings-main .mt-warn{border:1px solid var(--red);border-radius:10px;padding:12px 14px;font-size:13px;color:var(--t1);background:var(--s1);margin-bottom:12px}',
  '#meetings-main .mt-wait{border:1px solid var(--bd1);border-radius:10px;padding:26px 16px;text-align:center;font-size:13px;color:var(--t1);background:var(--s1)}',
  '#meetings-main .mt-spin{display:inline-block;width:16px;height:16px;border:2px solid var(--bd2);border-top-color:var(--ac);border-radius:50%;animation:mtSpin 1s linear infinite;vertical-align:-3px;margin-right:8px}',
  '@keyframes mtSpin{to{transform:rotate(360deg)}}',
  '@media (prefers-reduced-motion:reduce){#meetings-main .mt-spin{animation:none}}',
  '#mt-modal{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:1000;display:flex;align-items:flex-start;justify-content:center;padding:5vh 12px;overflow-y:auto}',
  '#mt-modal .mt-dlg{width:min(640px,100%);background:var(--s1);border:1px solid var(--bd2);border-radius:12px;padding:18px 20px;color:var(--t1);box-shadow:0 20px 60px rgba(0,0,0,.4)}',
  '#mt-modal .mt-dlg.wide{width:min(860px,100%)}',
  '#mt-modal h2{font-size:17px;font-weight:700;margin:0 0 12px;display:flex;justify-content:space-between;align-items:center;gap:8px}',
  '#mt-modal label{font-size:12px;font-weight:600;color:var(--t2);display:block;margin-bottom:4px}',
  '#mt-modal .f{margin-bottom:12px}#mt-modal .f2{display:grid;grid-template-columns:1fr 1fr;gap:10px}',
  '#mt-modal .inp{width:100%;box-sizing:border-box}',
  '#mt-modal textarea.inp{min-height:180px;resize:vertical;font-size:13px;line-height:1.5}',
  '#mt-modal .modes{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}',
  '#mt-modal .modes .btn[aria-pressed=true]{background:var(--ac);color:#fff;border-color:var(--ac)}',
  '#mt-modal .hint{font-size:12px;color:var(--t2);line-height:1.5;margin-top:4px}',
  '#mt-modal .mt-steps{margin:0 0 14px 18px;padding:0;font-size:12.5px;line-height:1.6;color:var(--t2)}',
  '#mt-modal .mt-fs{border:1px solid var(--bd1);border-radius:8px;padding:8px 12px 10px;margin:0 0 12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:4px 12px}',
  '#mt-modal .mt-fs legend{font-size:12px;font-weight:600;padding:0 4px;color:var(--t2)}',
  '#mt-modal .mt-chk.sm{font-size:12px}',
  '#mt-modal textarea[readonly]{font-size:11.5px;line-height:1.45;width:100%;box-sizing:border-box}',
  '.mt-hl li{margin-bottom:8px}.mt-hl small{color:var(--t3);margin-right:4px}.mt-q{font-style:italic;color:var(--t2);margin-top:2px}',
  '#mt-modal .mt-chk{display:flex;gap:8px;align-items:flex-start;font-size:13px;color:var(--t1);font-weight:400;line-height:1.5}',
  '#mt-modal .mt-chk input{margin-top:3px;flex:none}',
  '#mt-modal .acts{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:14px}',
  '#mt-modal .bar{height:8px;border-radius:4px;background:var(--s3);overflow:hidden;margin-top:8px}',
  '#mt-modal .bar i{display:block;height:100%;background:var(--ac);width:0}',
  '#mt-modal .ap-row{display:grid;grid-template-columns:22px minmax(0,1fr) 210px 140px;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--bd1)}',
  '#meetings-main .mt-up{border:1px solid var(--bd1);border-radius:10px;padding:8px 12px;margin-top:12px;background:var(--s1)}',
  '#meetings-main .mt-up-h{font-size:12px;font-weight:700;color:var(--t2);margin-bottom:2px}#meetings-main .mt-up-h span{font-weight:400}',
  '#meetings-main .mt-up-r{display:flex;gap:10px;align-items:center;padding:5px 0;border-top:1px solid var(--bd1)}#meetings-main .mt-up-h+.mt-up-r{border-top:0}',
  '#meetings-main .mt-up-r .w{font-size:12px;color:var(--t2);width:150px;flex:none}',
  '#meetings-main .mt-up-r .t{flex:1;min-width:0;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '@media (max-width:600px){#meetings-main .mt-up-r .w{width:96px}}',
  '#mt-modal .mt-pp-head{font-size:14px;line-height:1.6;margin:0 0 10px}',
  '#mt-modal .mt-pp-s h3{font-size:13px;font-weight:700;margin:12px 0 4px}#mt-modal .mt-pp-s ul{margin:0;padding-left:20px;font-size:13px;line-height:1.55}#mt-modal .mt-pp-s li{margin:2px 0}',
  '#mt-modal .mt-pp-src{display:flex;gap:6px;flex-wrap:wrap}',
  '#mt-modal .mt-pp-wait{padding:22px 4px;font-size:13px;display:flex;gap:10px;align-items:center}',
  '#mt-modal .mt-pp-spin{display:inline-block;width:16px;height:16px;border:2px solid var(--bd2);border-top-color:var(--ac);border-radius:50%;animation:mtSpin 1s linear infinite;flex:none}',
  '@media (prefers-reduced-motion:reduce){#mt-modal .mt-pp-spin{animation:none}}',
  '#mt-modal .mt-pp-warn{font-size:13px;line-height:1.5;padding:10px 12px;border-radius:8px;border:1px solid var(--bd2);background:var(--s2)}',
  '#meetings-main .mt-ask{border:1px solid var(--bd2);border-radius:10px;padding:12px 14px;margin-top:12px;background:var(--s1)}',
  '#meetings-main .mt-ask-r{display:flex;gap:8px;align-items:center;flex-wrap:wrap}#meetings-main .mt-ask-r label{font-size:13px;font-weight:700;color:var(--t1)}#meetings-main .mt-ask-r .inp{flex:1;min-width:180px;height:34px;font-size:13px}#meetings-main .mt-ask-r .btn{height:34px;font-size:13px}',
  '#meetings-main .mt-ask-ex{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}#meetings-main .mt-ask-ex .btn{height:auto;min-height:26px;padding:4px 10px;font-size:12px;white-space:normal;text-align:left}',
  '#meetings-main .mt-ans{border-top:1px solid var(--bd1);margin-top:12px;padding-top:10px;font-size:13.5px;line-height:1.6;color:var(--t1);overflow-wrap:anywhere}#meetings-main .mt-ans .q{font-weight:700;margin-bottom:4px}#meetings-main .mt-ans p{margin:0 0 8px}#meetings-main .mt-ans ul{margin:0 0 8px;padding-left:20px}#meetings-main .mt-ans li{margin:2px 0}',
  '#meetings-main .mt-ans .ft{display:flex;gap:10px;align-items:center;justify-content:space-between;font-size:12px;color:var(--t2);margin-top:8px}',
  '#meetings-main .mt-cite{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;margin:0 1px;border-radius:9px;border:1px solid var(--bd2);background:var(--s3);color:var(--t1);font:inherit;font-size:11px;font-weight:700;line-height:1;cursor:pointer;vertical-align:1px}#meetings-main .mt-cite:hover{border-color:var(--ac)}',
  '#meetings-main .mt-quotes{display:flex;flex-direction:column;gap:6px;margin:4px 0 10px}#meetings-main .mt-quote{display:block;text-align:left;font:inherit;font-size:13px;line-height:1.5;color:var(--t1);background:var(--s2);border:0;border-left:3px solid var(--ac);border-radius:0 8px 8px 0;padding:6px 10px;cursor:pointer}#meetings-main .mt-quote span{color:var(--t2);font-size:12px}#meetings-main .mt-quote:hover{background:var(--s3)}',
  '#meetings-main .mt-src{display:flex;flex-direction:column;gap:4px}#meetings-main .mt-hit{display:block;text-align:left;font:inherit;font-size:12.5px;line-height:1.5;color:var(--t1);background:transparent;border:1px solid var(--bd1);border-radius:8px;padding:6px 10px;cursor:pointer}#meetings-main .mt-hit:hover{border-color:var(--bd2);background:var(--s2)}#meetings-main .mt-hit span{color:var(--t2)}#meetings-main .mt-hit i{display:block;font-style:normal;color:var(--t2)}',
  '#meetings-main .mt-turn.hit{background:var(--s3);box-shadow:inset 3px 0 0 var(--ac);padding-left:10px;border-radius:0 8px 8px 0}',
  '@media (max-width:600px){#meetings-main .mt-ask-r label{width:100%}}',
  '#mt-modal .ap-sec{font-size:12px;font-weight:700;color:var(--t2);margin:14px 0 4px}',
  '@media (max-width:700px){#meetings-main .mt-turn{grid-template-columns:1fr;gap:2px}#mt-modal .f2{grid-template-columns:1fr}#mt-modal .ap-row{grid-template-columns:22px minmax(0,1fr)}#mt-modal .ap-row .o,#mt-modal .ap-row .d{grid-column:2}}'
  ].join('\n');
  document.head.appendChild(s);
}

// ── small helpers ───────────────────────────────────────────────────────────
function _mtTypeLabel(k){for(var i=0;i<MT_TYPES.length;i++)if(MT_TYPES[i][0]===k)return MT_TYPES[i][1];return MT_TYPES[0][1];}
function _mtWhen(ms){
  var d=new Date(Number(ms)||0);if(isNaN(d.getTime()))return '';
  var sameYear=d.getFullYear()===new Date().getFullYear();
  return d.toLocaleDateString(undefined,sameYear?{weekday:'short',month:'short',day:'numeric'}:{month:'short',day:'numeric',year:'numeric'})+' · '+d.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
}
function _mtLen(sec){sec=Number(sec)||0;if(sec<60)return '';var m=Math.round(sec/60);return m<60?m+' min':Math.floor(m/60)+' h '+(m%60?m%60+' min':'').trim();}
function _mtClock(sec){sec=Math.max(0,Math.round(Number(sec)||0));var h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60;return (h?h+':'+String(m).padStart(2,'0'):String(m))+':'+String(s).padStart(2,'0');}
function _mtStatusChip(m){
  if(m.status==='ready')return '';
  if(m.status==='failed')return '<span class="mt-chip bad">Didn’t finish</span>';
  var t=m.status==='transcribing'?'Turning into text…':m.status==='analyzing'?'Reading…':(m.source==='audio'?'Waiting for the recording…':'Waiting to start…');
  return '<span class="mt-chip work">'+esc(t)+'</span>';
}
function _mtProjects(){return (Array.isArray(D.projects)?D.projects:[]).filter(function(p){return p&&!p.archived;});}
function _mtProjectName(id){var p=_mtProjects().find(function(x){return String(x.id)===String(id);});return p?(p.name||'(untitled project)'):'';}
function _mtMembers(){try{return (typeof _assigneeMembers==='function'?_assigneeMembers():[]).filter(function(m){return m&&m.userId!=null&&String(m.name||'').trim();});}catch(_){return [];}}
function _mtMeName(){return (D.creds&&D.creds.userName)||'';}
function _mtToast(title,msg,type){if(typeof toast==='function')toast({type:type||'info',title:title,msg:msg||'',duration:type==='error'?8000:5000});}
function _mtSpeaker(name,map){return (name&&map&&map[name])||name||'';}

/**
 * Who a name in the transcript is. A teammate only when exactly one account has
 * that name (or that first name, for a single word): a name never picks between
 * two accounts. Pure.
 */
function _mtOwnerMatch(name,members,meName){
  var n=String(name||'').trim();
  if(!n)return {kind:'none',name:''};
  var k=n.toLowerCase();
  if(k==='me'||k==='i'||(meName&&k===String(meName).trim().toLowerCase()))return {kind:'me',name:meName||'Me'};
  var list=(members||[]).filter(function(m){return m&&m.userId!=null;});
  var full=list.filter(function(m){return String(m.name||'').trim().toLowerCase()===k;});
  if(full.length===1)return {kind:'member',userId:Number(full[0].userId),name:full[0].name};
  if(full.length>1)return {kind:'outside',name:n};
  if(k.indexOf(' ')<0){
    var first=list.filter(function(m){return String(m.name||'').trim().toLowerCase().split(/\s+/)[0]===k;});
    if(meName&&String(meName).trim().toLowerCase().split(/\s+/)[0]===k&&!first.some(function(m){return String(m.name||'').trim().toLowerCase()!==String(meName).trim().toLowerCase();}))return {kind:'me',name:meName};
    if(first.length===1)return {kind:'member',userId:Number(first[0].userId),name:first[0].name};
  }
  return {kind:'outside',name:n};
}

/** The meeting as a note's Markdown. Pure. */
function _mtNoteMd(m,r){
  var out=[];
  out.push('**'+_mtTypeLabel(m.sessionType)+'**'+(m.attendees&&m.attendees.length?' · '+m.attendees.join(', '):''));
  if(r.summary)out.push('## Summary\n\n'+r.summary);
  if(r.keyPoints&&r.keyPoints.length)out.push('## Key points\n\n'+r.keyPoints.map(function(x){return '- '+x;}).join('\n'));
  if(r.decisions&&r.decisions.length)out.push('## Decisions\n\n'+r.decisions.map(function(x){return '- '+x.text+(x.by?' ('+x.by+')':'');}).join('\n'));
  if(r.actions&&r.actions.length)out.push('## Action items\n\n'+r.actions.map(function(x){return '- [ ] '+x.title+(x.owner?' — '+x.owner:'')+(x.due?', by '+x.due:'');}).join('\n'));
  if(r.risks&&r.risks.length)out.push('## Risks and worries\n\n'+r.risks.map(function(x){return '- '+x.text;}).join('\n'));
  if(r.questions&&r.questions.length)out.push('## Open questions\n\n'+r.questions.map(function(x){return '- '+x;}).join('\n'));
  if(r.minutes)out.push('## Detailed notes\n\n'+r.minutes);
  return out.join('\n\n');
}

/**
 * What "File into LevelUp" makes, without touching the workspace: the note, the
 * tasks, and the decisions / risks to log. Pure (the caller pushes and saves).
 *   picks {note:bool, actions:[{i,title,due,owner:{kind,userId,name}}], decisions:[i], risks:[i], projectId, projectName}
 *   env   {now, meName, noteId, firstTaskId, folderId}
 */
function _mtBuildApply(m,r,picks,env){
  var out={note:null,tasks:[],decisions:[],risks:[]};
  var day=_ymd(new Date(Number(m.at)||Date.now()));
  if(picks.note){
    out.note={id:env.noteId,title:(m.title||'Meeting')+' — '+day,body:'',bodyHtml:'',noteType:'Meeting',para:'Resource',source:'Meeting',tags:['meeting'],
      updated:env.now,starred:false,meetings:m.eventRef?[{id:m.eventRef.id,title:m.eventRef.title,date:m.eventRef.date}]:[],meetingId:m.id,
      linkedTaskIds:[],createdBy:env.meName||'',createdAt:env.now,_md:_mtNoteMd(m,r)};
    if(env.folderId!=null)out.note.folderId=env.folderId;
    if(picks.projectId!=null&&picks.projectId!=='')out.note.linkedProjectIds=[picks.projectId];
  }
  var noteId=out.note?out.note.id:(picks.existingNoteId!=null?picks.existingNoteId:null);
  (picks.actions||[]).forEach(function(a,n){
    var src=(r.actions||[])[a.i]||{};
    var title=String(a.title||src.title||'').trim().slice(0,300);if(!title)return;
    var o=a.owner||{kind:'none'};
    var t={id:env.firstTaskId+n,title:title,notes:(src.notes?src.notes+'\n':'')+'From the meeting: '+(m.title||'Meeting')+' ('+day+')',priority:'Medium',status:'Not Started',smartList:'Task Intake',
      startDate:'',endDate:'',due:a.due||'',startTime:'',endTime:'',estimatedMins:0,actualMins:0,energy:'medium',context:'',location:'Anywhere',pi:'Process',recurring:'None',
      projectId:picks.projectId!=null&&picks.projectId!==''?picks.projectId:null,project:picks.projectName||'',linkedGoalId:null,assignedTo:null,delegatedTo:null,
      snoozeUntil:'',reminder:'',myDay:false,isWorkTask:true,tags:['meeting'],scope:{personal:false,business:true},subtasks:[],linkedNoteIds:noteId!=null?[noteId]:[],
      predecessorIds:[],comments:[],meetingId:m.id,createdBy:env.meName||'',createdAt:env.now,_act:a.i};
    if(o.kind==='member'&&o.userId!=null){t.assignees=[Number(o.userId)];t.assigneeNames=[o.name];t.primaryAssigneeId=Number(o.userId);t.assignedTo=o.name;}
    else if(o.kind==='outside'&&o.name){t.delegatedTo=o.name;}
    out.tasks.push(t);
  });
  if(out.note)out.note.linkedTaskIds=out.tasks.map(function(t){return t.id;});
  (picks.decisions||[]).forEach(function(i){var d=(r.decisions||[])[i];if(d&&d.text)out.decisions.push({i:i,title:String(d.text).slice(0,500),by:d.by||'',date:day});});
  (picks.risks||[]).forEach(function(i){var k=(r.risks||[])[i];if(k&&k.text)out.risks.push({i:i,title:String(k.text).slice(0,500)});});
  return out;
}

// ── loading ─────────────────────────────────────────────────────────────────
function mtLoad(force){
  if(MT.loading)return MT.loading;
  if(MT.loaded&&!force)return Promise.resolve(MT.list);
  MT.loading=_trpc('meetings.list',{}).then(function(r){
    MT.list=(r&&Array.isArray(r.meetings))?r.meetings:[];MT.loaded=true;MT.err='';
    try{if(typeof invalidateSearchIndex==='function')invalidateSearchIndex();}catch(_){}
    _mtNoticeCheck();
  }).catch(function(e){MT.err=String(e&&e.message||e);}).then(function(){MT.loading=null;_mtArm();if(_mtOnPage())mtRender();return MT.list;});
  return MT.loading;
}
function _mtOnPage(){return typeof curScreen!=='undefined'&&curScreen==='meetings';}
function _mtWorkingIds(){var ids=MT.list.filter(function(m){return MT_WORKING[m.status];}).map(function(m){return m.id;});return ids.slice(0,50);}
function _mtArm(){
  var need=_mtWorkingIds().length>0;
  if(need&&!MT.timer)MT.timer=setInterval(_mtPoll,3000);
  if(!need&&MT.timer){clearInterval(MT.timer);MT.timer=null;}
}
function _mtPoll(){
  if(document.visibilityState!=='visible')return;
  var ids=_mtWorkingIds();if(!ids.length){_mtArm();return;}
  // on another page there is no progress to show, only the alert at the end: ask less often
  if(!_mtOnPage()&&Date.now()-(MT.polledAt||0)<15000)return;
  MT.polledAt=Date.now();
  _trpc('meetings.status',{ids:ids}).then(function(r){
    var changed=false;
    ((r&&r.meetings)||[]).forEach(function(s){var m=MT.list.find(function(x){return x.id===s.id;});if(m&&m.status!==s.status)changed=true;});
    if(!changed)return;
    return mtLoad(true).then(function(){if(MT.open!=null)return _mtLoadDetail(MT.open);});
  }).catch(function(){});
}
function _mtLoadDetail(id){
  return _trpc('meetings.get',{id:id}).then(function(r){
    if(MT.open!==id)return;
    MT.detail=r||null;
    if(r&&r.meeting){var i=MT.list.findIndex(function(x){return x.id===id;});if(i>=0)MT.list[i]=r.meeting;}
    _mtArm();if(_mtOnPage()){mtRender();_mtShowHit();}
  }).catch(function(e){if(MT.open===id){MT.detail={error:String(e&&e.message||e)};if(_mtOnPage())mtRender();}});
}
function _mtSpeech(){
  return _trpc('meetings.speech',{}).then(function(r){MT.speech=r||null;return MT.speech;}).catch(function(){MT.speech=null;return null;});
}

// ── "a meeting is ready" (-350) ─────────────────────────────────────────────
// A meeting that finished (or could not be written up) since this browser last looked gets a toast
// and stays in the bell for 7 days. lu_mt_seen:<my id> = {"12":{s:'r'|'f',at:ms}}; the first look on
// a browser records what is already there with at 0 (old news). Same idea as lu_share_seen (-345).
var MT_BELL_MS=7*864e5;
function _mtMe(){var n=Number(typeof D!=='undefined'&&D.creds&&D.creds.userId);return n>0?n:0;}
function _mtSeen(){try{var v=JSON.parse(localStorage.getItem('lu_mt_seen:'+_mtMe())||'null');return v&&typeof v==='object'&&!Array.isArray(v)?v:null;}catch(_){return null;}}
/** What is new in the list, and the map to keep. A meeting still being worked on is not recorded, so
 *  it is new when it finishes; one that left the list stays recorded, so undoing a delete is not
 *  news; one already filed was opened somewhere else. Pure. */
function _mtNewIn(list,old,now){
  var next={},fresh=[];
  Object.keys(old||{}).sort(function(a,b){return b-a;}).slice(0,1000).forEach(function(k){next[k]=old[k];});
  (list||[]).forEach(function(m){
    if(m.status!=='ready'&&m.status!=='failed')return;
    var s=m.status==='ready'?'r':'f',was=next[m.id];
    if(was&&(was.s==='r'||was.s===s))return;
    var isOld=!old||!!(m.applied&&m.applied.at);
    next[m.id]={s:s,at:isOld?0:now};
    if(!isOld)fresh.push(m);
  });
  return {next:next,fresh:fresh};
}
function _mtNoticeOn(){return !(D.prefs&&D.prefs.notifications&&D.prefs.notifications.meetingAlerts===false);}
function _mtNoticeId(m){return 'mt-'+m.id+(m.status==='failed'?'-f':'');}
function _mtNoticeTitle(m){return m.status==='failed'?'A meeting could not be written up':m.source==='hedy'?'New meeting from Hedy':'Your meeting is ready';}
function _mtNoticeText(m){return '“'+String(m.title||'Meeting').slice(0,80)+'”'+(m.status==='failed'&&m.error?': '+m.error:'');}
function _mtNoticeCheck(){
  try{
    if(!_mtMe())return;
    var r=_mtNewIn(MT.list,_mtSeen(),Date.now());
    try{localStorage.setItem('lu_mt_seen:'+_mtMe(),JSON.stringify(r.next));}catch(_){}
    r.fresh.forEach(function(m){
      if(_mtOnPage()&&MT.open===m.id)_mtNoticeRead(m.id);
      else{if(!MT.hold.length)MT.holdAt=Date.now();MT.hold.push(m.id);}
    });
    _mtNoticeFlush();
    if(r.fresh.length)_mtBell();
  }catch(e){console.warn('[meetings] notice',e);}
}
/** The toast. Several arriving together (the last 30 days from Hedy) are told once, when the last one
 *  is done or after three minutes. On the Meetings page the list itself shows them. */
function _mtNoticeFlush(){
  if(!MT.hold.length)return;
  if(_mtWorkingIds().length&&Date.now()-MT.holdAt<180000)return;
  var ms=MT.hold.map(function(id){return MT.list.find(function(m){return m.id===id;});}).filter(Boolean);
  MT.hold=[];
  if(!ms.length||_mtOnPage()||!_mtNoticeOn()||typeof toast!=='function')return;
  if(typeof isInQuietHours==='function'&&isInQuietHours())return;
  if(ms.length===1){var m=ms[0];toast({type:m.status==='failed'?'warning':'info',title:'🎙 '+_mtNoticeTitle(m),msg:_mtNoticeText(m),duration:12000,actions:[{label:'Open',primary:true,onClick:function(){mtGo(m.id);}}]});}
  else toast({type:'info',title:'🎙 '+ms.length+' meetings are ready',msg:ms.slice(0,3).map(_mtNoticeText).join(' · '),duration:12000,actions:[{label:'Show',primary:true,onClick:function(){nav('meetings');}}]});
}
function _mtNoticeItems(now){
  if(!_mtNoticeOn())return [];
  var seen=_mtSeen()||{};
  return MT.list.filter(function(m){var s=seen[m.id];return (m.status==='ready'||m.status==='failed')&&s&&s.at&&now-s.at<MT_BELL_MS;}).map(function(m){
    return {id:_mtNoticeId(m),type:m.status==='failed'?'warning':'info',icon:'🎙',title:_mtNoticeTitle(m),body:_mtNoticeText(m),time:typeof _shareAgo==='function'?_shareAgo(seen[m.id].at):'',read:false,action:function(){toggleNotifPanel();mtGo(m.id);}};
  });
}
function _mtNoticeRead(id){try{if(typeof markNotifsReadInStorage==='function')markNotifsReadInStorage(['mt-'+id,'mt-'+id+'-f']);}catch(_){}}
function _mtBell(){try{if(typeof updateSidebarBadges==='function')updateSidebarBadges();}catch(_){}}
/** Every few minutes while the app is open: has anything changed? Only then is the list read again. */
function _mtWatch(){
  if(document.visibilityState!=='visible'||!_mtMe())return Promise.resolve();
  MT.watchedAt=Date.now();
  _mtNoticeFlush();
  if(!MT.loaded)return mtLoad();
  return _trpc('meetings.stamp',{}).then(function(r){
    var s=r&&r.stamp;if(!s||s===MT.stamp)return;
    return mtLoad(true).then(function(){if(!MT.err)MT.stamp=s;});
  }).catch(function(){});
}
/** Open one meeting from anywhere in the app. */
function mtGo(id){
  var here=_mtOnPage();
  if(!here&&typeof nav==='function')nav('meetings');
  setTimeout(function(){mtOpen(Number(id));},here?0:250);
}
/** The meetings as rows of the main search (top bar and Ctrl+K): title, summary, people, project, kind.
 *  Oldest first, so a meeting that arrives while results are on screen goes at the end and the
 *  row numbers those results hold stay right. */
function _mtSearchItems(){
  return MT.list.slice().sort(function(a,b){return a.id-b.id;}).map(function(m){
    var pn=m.projectId!=null?_mtProjectName(m.projectId):'';
    return {type:'Meeting',icon:'🎙',label:m.title||'Meeting',meta:[_mtWhen(m.at),_mtLen(m.durationSec),pn].filter(Boolean).join(' · '),
      tags:(m.attendees||[]).join(' ')+' '+_mtTypeLabel(m.sessionType)+(m.source==='hedy'?' Hedy':''),body:m.summary||'',action:function(){mtGo(m.id);}};
  });
}

// ── the page ────────────────────────────────────────────────────────────────
function mtRender(){
  var main=document.getElementById('meetings-main');if(!main)return;
  _mtCss();
  var keep=typeof _keepFocus==='function'?_keepFocus:function(fn){fn();};
  keep(function(){main.innerHTML=MT.open!=null?_mtDetailHtml():_mtListHtml();});
}
function _mtListHtml(){
  var q=MT.q.trim().toLowerCase();
  var rows=MT.list.filter(function(m){return !q||(String(m.title||'')+' '+String(m.summary||'')+' '+(m.attendees||[]).join(' ')).toLowerCase().indexOf(q)>=0;});
  var working=MT.list.filter(function(m){return MT_WORKING[m.status];}).length;
  var sub=MT.list.length?MT.list.length+' meeting'+(MT.list.length===1?'':'s')+(working?' · '+working+' being worked on':''):'Turn a transcript or a recording into notes, tasks and a follow-up';
  var head='<div class="ph-r" style="margin-bottom:6px;gap:8px;flex-wrap:wrap"><div><h1 style="font-size:22px;font-weight:700;display:inline-flex;align-items:center;gap:8px">'+_icon('users',22,'var(--page-accent)')+'Meetings</h1><div class="mt-sub">'+esc(sub)+'</div></div>'+
    '<div class="mt-acts">'+(MT.list.length?'<input class="inp" type="search" data-mt="q" aria-label="Search meetings" placeholder="Search meetings" value="'+esc(MT.q)+'" style="height:32px;width:200px;font-size:12px">':'')+
    '<button type="button" class="btn btn-s" style="height:32px;font-size:12px" title="Bring in your Hedy sessions, and keep Hedy briefed"'+_act('mtHedy',[])+'>🔗 Hedy</button>'+
    '<button type="button" class="btn btn-s" style="height:32px;font-size:12px" title="Recap and prep emails"'+_act('mtEmails',[])+'>✉ Emails</button>'+
    '<button type="button" class="btn btn-p" style="height:32px;font-size:12px"'+_act('mtNew',[])+'>＋ Add a meeting</button></div></div>';
  head+=_mtAskHtml()+_mtUpcomingHtml();
  if(!MT.loaded&&!MT.err)return head+'<div class="mt-wait"><span class="lu-skel rows" role="status" aria-label="Loading"><i></i><i></i><i></i><i></i></span></div>';
  if(!MT.list.length){
    return head+'<div class="mt-card" style="margin-top:14px;text-align:center;padding:28px 18px">'+
      '<div style="display:inline-flex;margin-bottom:8px">'+_icon('users',40,'var(--page-accent)')+'</div>'+
      '<h3 style="font-size:16px;margin-bottom:6px">No meetings yet</h3>'+
      '<p style="max-width:520px;margin:0 auto 14px;color:var(--t2)">Add a meeting after it ends: paste the transcript from Teams, Zoom or Meet, upload the transcript file, or upload a recording. LevelUp writes the summary, picks out who agreed to do what, and drafts the follow-up. You choose what to file.</p>'+
      '<button type="button" class="btn btn-p" style="height:34px"'+_act('mtNew',[])+'>＋ Add a meeting</button>'+
      (MT.err?'<p style="margin-top:14px;color:var(--t2);font-size:12px">Your meetings could not be loaded just now. <button type="button" class="btn btn-s" style="height:26px;font-size:11px"'+_act('mtReload',[])+'>Try again</button></p>':'')+'</div>';
  }
  var list=rows.map(function(m){
    var meta=[_mtWhen(m.at),_mtLen(m.durationSec),_mtTypeLabel(m.sessionType)].filter(Boolean).join(' · ');
    var pn=m.projectId!=null?_mtProjectName(m.projectId):'';
    return '<div class="mt-row"'+_act('mtOpen',[m.id])+'><div class="g"><div class="t">'+esc(m.title||'Meeting')+'</div><div class="m">'+esc(meta)+(pn?' · '+esc(pn):'')+'</div>'+
      (m.status==='failed'&&m.error?'<div class="p">'+esc(m.error)+'</div>':(m.summary?'<div class="p">'+esc(m.summary)+'</div>':''))+'</div>'+
      '<div style="display:flex;gap:6px;align-items:center;flex:none">'+(m.source==='hedy'?'<span class="mt-chip" title="Brought in from Hedy">Hedy</span>':'')+_mtStatusChip(m)+(m.applied&&m.applied.at?'<span class="mt-chip ok">Filed</span>':'')+'</div></div>';
  }).join('');
  return head+'<div class="mt-list">'+(list||'<div class="mt-card" style="text-align:center;color:var(--t2)">No meeting matches “'+esc(MT.q)+'”.</div>')+'</div>';
}
function mtReload(){MT.loaded=false;MT.err='';mtRender();mtLoad(true);}
function mtOpen(id){MT.open=id;MT.detail=null;MT.tab='summary';MT.tq='';MT.hit=null;_mtNoticeRead(id);_mtBell();mtRender();_mtLoadDetail(id);}
function mtBack(){MT.open=null;MT.detail=null;mtRender();mtLoad(true);}
function mtTab(t){MT.tab=t;mtRender();}

function _mtDetailHtml(){
  var back='<button type="button" class="btn btn-s" style="height:28px;font-size:12px"'+_act('mtBack',[])+'>← All meetings</button>';
  var d=MT.detail;
  if(!d)return back+'<div class="mt-wait" style="margin-top:12px"><span class="lu-skel rows" role="status" aria-label="Loading"><i></i><i></i><i></i><i></i></span></div>';
  if(d.error||!d.meeting)return back+'<div class="mt-warn" style="margin-top:12px">'+esc(d.error||'This meeting could not be opened.')+'</div>';
  var m=d.meeting,r=d.result,busy=!!MT_WORKING[m.status];
  var pn=m.projectId!=null?_mtProjectName(m.projectId):'';
  var meta='<div class="mt-meta"><span>'+esc(_mtWhen(m.at))+'</span>'+(_mtLen(m.durationSec)?'<span>· '+esc(_mtLen(m.durationSec))+'</span>':'')+
    '<span><label class="sr-only" for="mt-type" style="position:absolute;left:-9999px">Kind of meeting</label><select id="mt-type" class="inp" data-mt="type" style="height:28px;font-size:12px;width:auto;padding:0 26px 0 8px;line-height:26px"'+(busy?' disabled':'')+'>'+MT_TYPES.map(function(t){return '<option value="'+t[0]+'"'+(t[0]===m.sessionType?' selected':'')+'>'+esc(t[1])+'</option>';}).join('')+'</select></span>'+
    (m.eventRef?'<span class="mt-chip">📅 '+esc(m.eventRef.title)+'</span>':'')+(pn?'<span class="mt-chip">📁 '+esc(pn)+'</span>':'')+_mtStatusChip(m)+'</div>';
  var acts='<div class="mt-acts">'+
    (r&&!busy?'<button type="button" class="btn btn-p" style="height:30px;font-size:12px"'+_act('mtApplyOpen',[])+'>File into LevelUp</button><button type="button" class="btn btn-s" style="height:30px;font-size:12px"'+_act('mtEmailRecap',[])+'>✉ Email me the recap</button>':'')+
    (!busy&&d.transcript&&d.transcript.length?'<button type="button" class="btn btn-s" style="height:30px;font-size:12px"'+_act('mtSpeakers',[])+'>Name the speakers</button><button type="button" class="btn btn-s" style="height:30px;font-size:12px"'+_act('mtRerun',[])+'>Read it again</button>':'')+
    '<button type="button" class="btn btn-s" style="height:30px;font-size:12px"'+_act('mtDelete',[m.id])+'>Delete</button></div>';
  var head=back+'<div class="mt-head"><h2>'+esc(m.title||'Meeting')+' <button type="button" class="btn btn-s" style="height:24px;font-size:11px;vertical-align:middle" aria-label="Rename this meeting"'+_act('mtRename',[])+'>Rename</button></h2>'+acts+'</div>'+meta;
  if(m.status==='failed'){
    return head+'<div class="mt-warn"><b>This meeting didn’t finish.</b><br>'+esc(m.error||'Something went wrong.')+'<div style="margin-top:10px"><button type="button" class="btn btn-p" style="height:30px;font-size:12px"'+_act('mtRerun',[])+'>Try again</button></div></div>'+(d.extra?_mtHedyHtml(d.extra):'')+(d.transcript&&d.transcript.length?_mtTranscriptHtml(d,m):'');
  }
  if(busy||!r){
    var what=m.status==='transcribing'?'Turning the recording into text. A one-hour recording takes about a minute.':m.status==='analyzing'?'Reading the meeting and writing it up…':(m.source==='audio'?'Waiting for the recording to finish uploading…':'Waiting to start…');
    return head+'<div class="mt-wait" role="status"><span class="mt-spin" aria-hidden="true"></span>'+esc(what)+'<div class="mt-sub" style="margin-top:6px">You can leave this page; it carries on.</div></div>';
  }
  var tabs=[['summary','Summary'],['actions','Action items'+(r.actions.length?' ('+r.actions.length+')':'')],['decisions','Decisions'+(r.decisions.length||r.risks.length?' ('+(r.decisions.length+r.risks.length)+')':'')],['transcript','Transcript'],['followup','Follow-up']];
  if(d.extra)tabs.push(['hedy','Hedy’s notes']);
  var bar='<div class="mt-tabs" role="tablist">'+tabs.map(function(t){return '<button type="button" role="tab" class="mt-tab" aria-selected="'+(MT.tab===t[0])+'"'+_act('mtTab',[t[0]])+'>'+esc(t[1])+'</button>';}).join('')+'</div>';
  var body='';
  var ap=m.applied||{};
  if(MT.tab==='summary'){
    body='<div class="mt-card"><h3>Summary</h3><p class="mt-pre">'+esc(r.summary||'No summary was written.')+'</p></div>'+
      (r.keyPoints.length?'<div class="mt-card"><h3>Key points</h3><ul>'+r.keyPoints.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ul></div>':'')+
      (r.questions.length?'<div class="mt-card"><h3>Open questions</h3><ul>'+r.questions.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ul></div>':'')+
      (r.minutes?'<div class="mt-card"><h3>Detailed notes</h3><div class="mt-md">'+renderMd(r.minutes)+'</div></div>':'')+
      '<button type="button" class="btn btn-s" style="height:28px;font-size:12px"'+_act('mtCopy',['summary'])+'>Copy the notes</button>';
  }else if(MT.tab==='actions'){
    body='<div class="mt-card"><h3>Who agreed to do what</h3>'+(r.actions.length?r.actions.map(function(a,i){
      var filed=(ap.actions||[]).indexOf(i)>=0;
      return '<div class="mt-act"><div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600;overflow-wrap:anywhere">'+esc(a.title)+'</div><div class="w">'+esc([a.owner?_mtSpeaker(a.owner,m.speakers):'No owner named',a.due?'by '+a.due:'',a.notes||''].filter(Boolean).join(' · '))+'</div></div>'+(filed?'<span class="mt-chip ok">Filed as a task</span>':'')+'</div>';
    }).join(''):'<p style="color:var(--t2)">Nobody agreed to do anything in this meeting.</p>')+'</div>'+
      (r.actions.length?'<button type="button" class="btn btn-p" style="height:30px;font-size:12px"'+_act('mtApplyOpen',[])+'>Make tasks from these…</button>':'');
  }else if(MT.tab==='decisions'){
    body='<div class="mt-card"><h3>Decisions</h3>'+(r.decisions.length?'<ul>'+r.decisions.map(function(x){return '<li>'+esc(x.text)+(x.by?' <span style="color:var(--t2)">('+esc(x.by)+')</span>':'')+'</li>';}).join('')+'</ul>':'<p style="color:var(--t2)">No decisions were made.</p>')+'</div>'+
      '<div class="mt-card"><h3>Risks and worries</h3>'+(r.risks.length?'<ul>'+r.risks.map(function(x){return '<li>'+esc(x.text)+'</li>';}).join('')+'</ul>':'<p style="color:var(--t2)">None were raised.</p>')+'</div>';
  }else if(MT.tab==='transcript'){
    body=_mtTranscriptHtml(d,m);
  }else if(MT.tab==='hedy'){
    body=_mtHedyHtml(d.extra);
  }else{
    var f=r.followUp||{subject:'',body:''};
    body=(f.subject||f.body)?'<div class="mt-card"><h3>'+esc(f.subject||'Follow-up')+'</h3><pre class="mt-pre">'+esc(f.body||'')+'</pre></div>'+
      '<div class="mt-acts"><button type="button" class="btn btn-p" style="height:30px;font-size:12px"'+_act('mtDraft',[])+'>Save as a draft in Mail</button><button type="button" class="btn btn-s" style="height:30px;font-size:12px"'+_act('mtCopy',['followup'])+'>Copy</button></div>'+
      '<p class="mt-sub" style="margin-top:8px">LevelUp never sends this. A draft waits in Mail → Drafts for you to address, check and send.</p>'
      :'<div class="mt-card"><p style="color:var(--t2)">No follow-up email was written for this kind of meeting.</p></div>';
  }
  return head+bar+'<div role="tabpanel">'+body+'</div>';
}
function _mtTranscriptHtml(d,m){
  var q=MT.tq.trim().toLowerCase();
  var segs=(d.transcript||[]).filter(function(s){return !q||String(s.text||'').toLowerCase().indexOf(q)>=0||_mtSpeaker(s.speaker,m.speakers).toLowerCase().indexOf(q)>=0;});
  // opened from a quote (-356): that line is marked, and shown even when it is far down
  var hit=q?-1:_mtHitLine(segs),from=hit>=1500?hit-50:0;
  var player=m.hasAudio?'<div class="mt-card"><h3>Recording</h3><audio controls preload="none" style="width:100%" src="/api/meetings/'+Number(m.id)+'/audio"></audio><div style="margin-top:8px"><button type="button" class="btn btn-s" style="height:26px;font-size:11px"'+_act('mtDropAudio',[])+'>Delete the recording</button> <span class="mt-sub">The transcript and notes stay.</span></div></div>':'';
  return player+'<div class="mt-card"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px"><h3 style="margin:0;flex:1">Transcript</h3>'+
    '<input class="inp" type="search" data-mt="tq" aria-label="Search the transcript" placeholder="Search the transcript" value="'+esc(MT.tq)+'" style="height:28px;width:200px;font-size:12px">'+
    '<button type="button" class="btn btn-s" style="height:28px;font-size:12px"'+_act('mtCopy',['transcript'])+'>Copy</button></div>'+
    (segs.length?segs.slice(from,from+1500).map(function(s,i){return '<div class="mt-turn'+(from+i===hit?' hit':'')+'"><div class="who">'+esc(_mtSpeaker(s.speaker,m.speakers)||'—')+((s.t||s.end)?'<small>'+_mtClock(s.t)+'</small>':'')+'</div><div class="said">'+esc(s.text)+'</div></div>';}).join('')+(segs.length>1500?'<p class="mt-sub">Showing 1,500 of '+segs.length.toLocaleString()+' turns. Search to find another.</p>':'')
      :'<p style="color:var(--t2)">'+(q?'Nothing in the transcript matches.':'There is no transcript.')+'</p>')+'</div>';
}

// ── questions across meetings (-356) ────────────────────────────────────────
// "What did we decide about the launch?" The server picks the meetings that matter, the AI answers
// from them, and every source and quote is checked there against the real transcript. The conversation
// lives in this tab only (MT.ask); nothing of it is stored. The answer is drawn as plain text with
// lists, bold and numbered marks: never links or pictures, whatever was said in a meeting.
var MT_ASK_EX=['What did we decide in my last few meetings?','What did I promise to do, and for whom?','Which questions are still open?'];
function _mtAskInline(s,sources){
  return esc(s).replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>').replace(/\[(\d{1,3})\]/g,function(all,n){
    var src=(sources||[]).find(function(x){return x.n===Number(n);});
    return src?'<button type="button" class="mt-cite" title="'+esc(src.title)+'" aria-label="'+esc('Source '+src.n+': '+src.title)+'"'+_act('mtGo',[src.id])+'>'+src.n+'</button>':'';
  });
}
function _mtAskText(text,sources){
  var out=[],li=[];
  function flush(){if(li.length){out.push('<ul>'+li.join('')+'</ul>');li=[];}}
  String(text||'').split(/\n+/).forEach(function(l){
    l=l.trim();if(!l)return;
    var b=/^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(l);
    if(b)li.push('<li>'+_mtAskInline(b[1],sources)+'</li>');
    else{flush();out.push('<p>'+_mtAskInline(l.replace(/^#{1,6}\s+/,''),sources)+'</p>');}
  });
  flush();return out.join('');
}
function _mtAskMatches(list){
  return '<div class="mt-src">'+list.map(function(m){return '<button type="button" class="mt-hit"'+_act('mtGo',[m.id])+'><b>'+esc(m.title)+'</b> <span>'+esc(_mtWhen(m.at))+'</span>'+(m.text?'<i>'+esc(m.text)+'</i>':'')+'</button>';}).join('')+'</div>';
}
function _mtAskTurn(t,i){
  var h='<div class="mt-ans"><div class="q">'+esc(t.q)+'</div>',r=t.res;
  if(t.err)return h+'<p class="mt-sub">'+esc(t.err)+'</p></div>';
  if(!r)return h+'<p role="status"><span class="mt-spin" aria-hidden="true"></span>Looking through your meetings…</p></div>';
  if(!r.ai){
    return h+(r.matches.length?'<p>LevelUp’s AI couldn’t write an answer just now. These meetings mention it:</p>'+_mtAskMatches(r.matches)
      :'<p>'+(r.total?'LevelUp’s AI couldn’t write an answer just now, and no meeting has those words. Try again in a minute, or ask it with other words.':'There is no finished meeting to look through yet.')+'</p>')+'</div>';
  }
  h+=_mtAskText(r.answer,r.sources);
  if(r.found&&!r.sources.length)h+='<p class="mt-sub">LevelUp couldn’t match this answer to a meeting, so check it before you rely on it.</p>';
  if(r.quotes.length)h+='<div class="mt-quotes">'+r.quotes.map(function(q){return '<button type="button" class="mt-quote" title="Show this in the transcript"'+_act('mtGoLine',[q.id,q.text])+'>“'+esc(q.text)+'” <span>'+esc([q.who,q.t?_mtClock(q.t):''].filter(Boolean).join(' · '))+' ['+q.n+']</span></button>';}).join('')+'</div>';
  if(r.sources.length)h+='<div class="mt-src">'+r.sources.map(function(s){return '<button type="button" class="mt-hit"'+_act('mtGo',[s.id])+'><b>'+s.n+'. '+esc(s.title)+'</b> <span>'+esc(_mtWhen(s.at))+'</span></button>';}).join('')+'</div>';
  if(!r.found&&r.matches.length)h+='<p class="mt-sub">Meetings with some of those words:</p>'+_mtAskMatches(r.matches);
  return h+'<div class="ft"><span>'+esc(r.read<r.total?'Read '+r.read+' of your '+r.total+' meetings, picked for this question':'Read all '+r.total+' of your meetings')+'</span><button type="button" class="btn btn-s" style="height:24px;font-size:11px"'+_act('mtAskCopy',[i])+'>Copy</button></div></div>';
}
function _mtAskHtml(){
  if(!MT.list.some(function(m){return m.status==='ready';}))return '';
  var a=MT.ask;
  return '<section class="mt-ask" aria-label="Ask your meetings"><div class="mt-ask-r"><label for="mt-ask-q">Ask your meetings</label>'+
    '<input class="inp" id="mt-ask-q" data-mt="ask" maxlength="500" autocomplete="off" placeholder="'+(a.turns.length?'Ask a follow-up question':'What did we decide about…?')+'" value="'+esc(a.q)+'">'+
    '<button type="button" class="btn btn-p"'+(a.busy?' disabled':'')+_act('mtAsk',[])+'>Ask</button></div>'+
    (a.turns.length?'':'<div class="mt-ask-ex">'+MT_ASK_EX.map(function(x){return '<button type="button" class="btn btn-s"'+_act('mtAsk',[x])+'>'+esc(x)+'</button>';}).join('')+'</div>')+
    '<div aria-live="polite">'+a.turns.map(_mtAskTurn).reverse().join('')+'</div>'+
    (a.turns.length&&!a.busy?'<button type="button" class="btn btn-s" style="height:26px;font-size:11px;margin-top:8px"'+_act('mtAskClear',[])+'>Clear</button>':'')+'</section>';
}
/** Ask what is typed, or the question given. The last few turns go along, so "and who does that?" works. */
function mtAsk(text){
  var a=MT.ask,q=String(text||a.q||'').replace(/\s+/g,' ').trim().slice(0,500);
  if(a.busy)return Promise.resolve();
  if(q.length<2){var el=document.getElementById('mt-ask-q');if(el)el.focus();return Promise.resolve();}
  var hist=a.turns.filter(function(t){return t.res&&t.res.ai;}).slice(-3).map(function(t){return {q:t.q,a:String(t.res.answer||'').slice(0,6000),ids:t.res.sources.map(function(s){return s.id;}).slice(0,20)};});
  var turn={q:q,res:null,err:''};
  a.turns.push(turn);a.turns=a.turns.slice(-20);a.q='';a.busy=true;
  if(_mtOnPage())mtRender();
  return _trpc('meetings.ask',{question:q,history:hist},'mutation').then(function(r){
    if(!r||!Array.isArray(r.sources))throw new Error('The answer could not be read. Try again.');
    turn.res=r;
  }).catch(function(e){turn.err=String(e&&e.message||e);}).then(function(){a.busy=false;if(_mtOnPage()&&MT.open==null)mtRender();});
}
function mtAskClear(){MT.ask={q:'',turns:[],busy:false};mtRender();var el=document.getElementById('mt-ask-q');if(el)el.focus();}
function mtAskCopy(i){
  var t=MT.ask.turns[i],r=t&&t.res;if(!r)return;
  var text=t.q+'\n\n'+String(r.answer||'').replace(/\*\*/g,'')+(r.sources.length?'\n\n'+r.sources.map(function(s){return '['+s.n+'] '+s.title+' ('+_mtWhen(s.at)+')';}).join('\n'):'');
  try{navigator.clipboard.writeText(text).then(function(){_mtToast('Copied','The answer and its meetings are on the clipboard.','success');},function(){_mtToast('Could not copy','Select the text and copy it instead.','error');});}catch(_){_mtToast('Could not copy','Select the text and copy it instead.','error');}
}
/** From anywhere in the app (Ctrl+K, the assistant): the Meetings page, with the question asked or ready to type. */
function mtAskGo(q){
  MT.open=null;MT.detail=null;
  if(_mtOnPage())mtRender();else if(typeof nav==='function')nav('meetings');
  mtLoad().then(function(){
    if(q)return mtAsk(q);
    setTimeout(function(){var el=document.getElementById('mt-ask-q');if(el)el.focus();},60);
  });
}
/** Open a meeting at the line a quote comes from. */
function mtGoLine(id,text){
  mtOpen(Number(id));
  MT.tab='transcript';MT.hit={text:String(text||''),shown:false};mtRender();
}
function _mtSquash(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
function _mtHitLine(segs){
  var w=MT.hit&&_mtSquash(MT.hit.text);if(!w)return -1;
  return segs.findIndex(function(s){return _mtSquash(s.text).indexOf(w)>=0;});
}
function _mtShowHit(){
  if(!MT.hit||MT.hit.shown)return;
  var el=document.querySelector('#meetings-main .mt-turn.hit');if(!el)return;
  MT.hit.shown=true;
  // only the page scrolls: scrollIntoView would also push the whole app up, top bar and all
  var box=el.parentElement;
  while(box&&box!==document.body&&!(box.scrollHeight>box.clientHeight+1&&/auto|scroll/.test(getComputedStyle(box).overflowY)))box=box.parentElement;
  if(!box||box===document.body)box=document.scrollingElement;
  var b=el.getBoundingClientRect(),top=box===document.scrollingElement?0:box.getBoundingClientRect().top;
  box.scrollTop+=b.top-top-(box.clientHeight-b.height)/2;
}

// ── Hedy (-349): a person's own Hedy account, both ways ────────────────────
// Finished Hedy sessions arrive on this page (source "hedy"); optionally a background note (About me
// + the next meeting's prep brief) is kept at Hedy for its live suggestions. The key never comes back
// from the server. Everything here is the person's own: nobody else in the workspace sees it.
var MT_HEDY={st:null,busy:'',msg:'',preview:null};
var MT_HEDY_SECTIONS=[['identity','Who I am'],['experience','Experience'],['goals','Goals'],['work','Work in progress'],['people','People'],['workflow','How I work'],['recent','Lately'],['style','How to help me'],['money','Money (round numbers)'],['mail','Email contacts and subjects']];
function mtHedy(){
  _mtCss();MT_HEDY.msg='';MT_HEDY.preview=null;
  _mtModal('<div id="mt-hedy-body"><h2>Hedy</h2><div class="mt-wait"><span class="lu-skel rows" role="status" aria-label="Loading"><i></i><i></i></span></div></div>',true,'Connect Hedy');
  _trpc('meetingSources.status',{}).then(function(r){MT_HEDY.st=r;_mtHedyPaint();}).catch(function(e){MT_HEDY.st={connected:false};MT_HEDY.msg=String(e&&e.message||e);_mtHedyPaint();});
}
function _mtHedyWhen(ms){return ms?_mtWhen(ms):'not yet';}
function _mtHedyPaint(){
  var el=document.getElementById('mt-hedy-body');if(!el)return;
  var s=MT_HEDY.st||{connected:false},b=MT_HEDY.busy;
  var close='<button type="button" class="btn btn-s" style="height:26px;font-size:11px"'+_act('mtCloseModal',[])+'>✕ Close</button>';
  var msg=MT_HEDY.msg?'<div class="mt-warn" role="status" style="margin:0 0 12px">'+esc(MT_HEDY.msg)+'</div>':'';
  if(!s.connected){
    el.innerHTML='<h2>Connect Hedy '+close+'</h2>'+msg+
      '<p class="hint" style="margin:-4px 0 12px">Hedy listens to your meetings live. Connected, every Hedy session you finish appears here, written up by LevelUp like a pasted transcript, ready to file into tasks and notes. If you want, LevelUp also keeps Hedy briefed: who you are (from About me) and, before a meeting that has history, its prep brief.</p>'+
      '<ol class="mt-steps"><li>In Hedy, turn on <b>Cloud Sync</b> (needs Hedy Pro).</li><li>In Hedy: <b>Settings → Automation &amp; Data → API Access → Generate New API Key</b>, and copy it.</li><li>Paste it here. It is stored encrypted and only used for your own account.</li></ol>'+
      '<div class="f"><label for="mt-hedy-key">Hedy API key</label><input id="mt-hedy-key" class="inp" type="password" autocomplete="off" spellcheck="false" placeholder="Paste the key"></div>'+
      '<div class="f" style="max-width:260px"><label for="mt-hedy-region">Where your Hedy account is</label><select id="mt-hedy-region" class="inp"><option value="us">United States (most accounts)</option><option value="eu">Europe</option></select></div>'+
      '<div class="acts"><button type="button" class="btn btn-s"'+_act('mtCloseModal',[])+'>Cancel</button><button type="button" class="btn btn-p"'+(b?' disabled':'')+_act('mtHedyConnect',[])+'>'+(b==='connect'?'Checking the key…':'Connect')+'</button></div>';
    return;
  }
  var st=s.settings||{},secs=st.sections||[];
  var amOff=typeof AM!=='undefined'&&AM.data&&!AM.data.enabled;
  var pv=MT_HEDY.preview?'<div class="f"><label for="mt-hedy-pv">What Hedy gets ('+MT_HEDY.preview.chars.toLocaleString()+' of '+MT_HEDY.preview.max.toLocaleString()+' characters)</label><textarea id="mt-hedy-pv" class="inp" rows="10" readonly>'+esc(MT_HEDY.preview.title+'\n\n'+MT_HEDY.preview.content)+'</textarea></div>':'';
  el.innerHTML='<h2>Hedy '+close+'</h2>'+msg+
    '<div class="mt-card" style="margin-bottom:12px"><div><b>Connected</b>'+(s.account?': '+esc(s.account):'')+' · '+(s.region==='eu'?'Europe':'United States')+'</div>'+
      '<div class="mt-sub">Last looked for new sessions: '+esc(_mtHedyWhen(s.lastSyncAt))+' · '+(s.webhook?'new sessions arrive as soon as Hedy finishes them':'LevelUp looks for new sessions every 15 minutes')+'</div>'+
      (s.lastError?'<div class="mt-sub" style="color:var(--red)">'+esc(s.lastError)+'</div>':'')+
      '<div class="acts" style="justify-content:flex-start;margin-top:8px"><button type="button" class="btn btn-s"'+(b?' disabled':'')+_act('mtHedySync',[false])+'>'+(b==='sync'?'Looking…':'Look for new sessions')+'</button><button type="button" class="btn btn-s"'+(b?' disabled':'')+_act('mtHedySync',[true])+'>'+(b==='back'?'Bringing them in…':'Bring in the last 30 days')+'</button></div></div>'+
    '<div class="f"><label class="mt-chk"><input type="checkbox" id="mt-hedy-import"'+(st.import?' checked':'')+'><span><b>Bring my Hedy sessions into Meetings</b>. Each is written up by LevelUp’s AI (using the workspace’s AI allowance), with Hedy’s own recap and to-dos alongside. Nothing is filed until you press File into LevelUp.</span></label></div>'+
    '<div class="f"><label class="mt-chk"><input type="checkbox" id="mt-hedy-send"'+(st.sendContext?' checked':'')+'><span><b>Send background to Hedy</b>: one note LevelUp keeps up to date at Hedy, with the parts of About me ticked below and, about an hour before a calendar meeting that has history, its prep brief. Hedy uses it for its live suggestions. It leaves LevelUp for Hedy only while this is on; switching it off removes the note from Hedy.</span></label></div>'+
    (amOff?'<p class="hint" style="margin:-6px 0 10px">About me is switched off, so Hedy would get only prep briefs. <a href="#"'+_act('aboutMeOpen',[])+'>Open About me</a></p>':'')+
    '<fieldset class="mt-fs"><legend>Parts of About me that may go to Hedy</legend>'+MT_HEDY_SECTIONS.map(function(x){return '<label class="mt-chk sm"><input type="checkbox" data-hedy-sec="'+x[0]+'"'+(secs.indexOf(x[0])>=0?' checked':'')+'><span>'+esc(x[1])+'</span></label>';}).join('')+'</fieldset>'+
    '<div class="f"><label class="mt-chk"><input type="checkbox" id="mt-hedy-default"'+(st.isDefault?' checked':'')+'><span>Use it for <b>every</b> Hedy session (Hedy’s default context). Otherwise you pick “LevelUp — …” in Hedy when you start one.</span></label></div>'+
    (s.brief?'<p class="hint">Right now the note also holds the brief for <b>'+esc(s.brief.title)+'</b>.</p>':'')+pv+
    '<div class="acts" style="flex-wrap:wrap"><button type="button" class="btn btn-s"'+(b?' disabled':'')+_act('mtHedyDisconnect',[])+'>Disconnect</button><button type="button" class="btn btn-s"'+(b?' disabled':'')+_act('mtHedyPreview',[])+'>'+(b==='preview'?'Loading…':'Preview what Hedy gets')+'</button>'+
      (st.sendContext?'<button type="button" class="btn btn-s"'+(b?' disabled':'')+_act('mtHedySendNow',[])+'>'+(b==='send'?'Sending…':'Send it now')+'</button>':'')+
      '<button type="button" class="btn btn-p"'+(b?' disabled':'')+_act('mtHedySave',[])+'>'+(b==='save'?'Saving…':'Save')+'</button></div>';
}
function _mtHedyRun(kind,p,ok){
  MT_HEDY.busy=kind;MT_HEDY.msg='';_mtHedyPaint();
  return p.then(function(r){if(r&&typeof r==='object'&&'connected' in r)MT_HEDY.st=r;if(ok)ok(r);})
    .catch(function(e){MT_HEDY.msg=String(e&&e.message||e);})
    .finally(function(){MT_HEDY.busy='';_mtHedyPaint();});
}
function mtHedyConnect(){
  var k=String(_mtVal('mt-hedy-key')||'').trim();if(k.length<10){MT_HEDY.msg='Paste the API key from Hedy first.';_mtHedyPaint();return;}
  _mtHedyRun('connect',_trpc('meetingSources.connect',{key:k,region:_mtVal('mt-hedy-region')||'us'},'mutation'),function(r){
    MT_HEDY.msg=r.note||'';_mtToast('Hedy is connected','New sessions will appear here. Use “Bring in the last 30 days” for earlier ones.','success');});
}
function mtHedySync(back){
  _mtHedyRun(back?'back':'sync',_trpc(back?'meetingSources.backfill':'meetingSources.syncNow',back?{days:30}:{},'mutation'),function(r){
    var n=r.added||0,u=r.updated||0,w=r.waiting||0;
    if(r.error)MT_HEDY.msg=r.error;
    else _mtToast(n?'Brought in '+n+' session'+(n===1?'':'s'):u?'Brought '+u+' session'+(u===1?'':'s')+' up to date':'Nothing new from Hedy',
      (n||u?'Being written up now. ':'')+(w?(w===1?'One session looks':w+' sessions look')+' unfinished. LevelUp takes in a session once it’s over.':''),'success');
    if(n||u)mtLoad(true);});
}
function _mtHedyForm(){
  var g=function(id){var e=document.getElementById(id);return !!(e&&e.checked);};
  var secs=[].slice.call(document.querySelectorAll('#mt-hedy-body [data-hedy-sec]')).filter(function(x){return x.checked;}).map(function(x){return x.getAttribute('data-hedy-sec');});
  return {import:g('mt-hedy-import'),sendContext:g('mt-hedy-send'),isDefault:g('mt-hedy-default'),sections:secs};
}
function mtHedySave(){
  var f=_mtHedyForm();
  if(f.sendContext&&(f.sections.indexOf('money')>=0||f.sections.indexOf('mail')>=0)&&!confirm('Money and email go to Hedy too? They leave LevelUp for Hedy while “Send background” is on.'))return;
  _mtHedyRun('save',_trpc('meetingSources.settings',f,'mutation'),function(){MT_HEDY.preview=null;_mtToast('Saved',f.sendContext?'Hedy is kept up to date':'Nothing is sent to Hedy','success');});
}
function mtHedyPreview(){_mtHedyRun('preview',_trpc('meetingSources.previewContext',{}),function(r){MT_HEDY.preview=r;});}
function mtHedySendNow(){_mtHedyRun('send',_trpc('meetingSources.sendContextNow',{},'mutation'),function(){_mtToast('Sent to Hedy','The note “LevelUp — …” is up to date in Hedy','success');});}
function mtHedyDisconnect(){
  if(!confirm('Disconnect Hedy? LevelUp removes its webhook and its note from Hedy. Meetings already brought in stay here.'))return;
  _mtHedyRun('disconnect',_trpc('meetingSources.disconnect',{},'mutation'),function(r){MT_HEDY.msg=r.note||'';_mtToast('Hedy is disconnected','','success');});
}
/** Hedy's own notes on a Hedy meeting: recap, highlights, to-dos, minutes. */
function _mtHedyHtml(x){
  if(!x)return '';
  var h=(x.highlights||[]).map(function(i){return '<li>'+(i.at!=null?'<small>'+_mtClock(i.at)+'</small> ':'')+'<b>'+esc(i.title||'')+'</b>'+(i.quote?'<div class="mt-q">“'+esc(i.quote)+'”</div>':'')+(i.idea?'<div class="mt-sub">'+esc(i.idea)+'</div>':'')+'</li>';}).join('');
  var t=(x.todos||[]).map(function(i){return '<li>'+(i.done?'✓ ':'')+esc(i.text)+(i.due?' <small>(due '+esc(i.due)+')</small>':'')+'</li>';}).join('');
  return '<p class="mt-sub" style="margin:0 0 10px">What Hedy wrote itself. LevelUp’s own write-up is in the other tabs; only that is filed when you press File into LevelUp.</p>'+
    (x.recap?'<div class="mt-card"><h3>Hedy’s recap</h3><p class="mt-pre">'+esc(x.recap)+'</p></div>':'')+
    (t?'<div class="mt-card"><h3>Hedy’s to-dos</h3><ul>'+t+'</ul></div>':'')+
    (h?'<div class="mt-card"><h3>Highlights</h3><ul class="mt-hl">'+h+'</ul></div>':'')+
    (x.minutes?'<div class="mt-card"><h3>Hedy’s minutes</h3><pre class="mt-pre">'+esc(x.minutes)+'</pre></div>':'')||'<div class="mt-card"><p style="color:var(--t2)">Hedy sent no notes of its own for this session.</p></div>';
}

// ── dialogs ─────────────────────────────────────────────────────────────────
function _mtModal(html,wide,label){
  mtCloseModal();
  var ov=document.createElement('div');ov.id='mt-modal';
  ov.innerHTML='<div class="mt-dlg'+(wide?' wide':'')+'" role="dialog" aria-modal="true" aria-label="'+esc(label||'Meeting')+'">'+html+'</div>';
  ov.addEventListener('mousedown',function(e){ov._down=e.target===ov;});
  ov.addEventListener('mouseup',function(e){if(e.target===ov&&ov._down&&!ov._busy)mtCloseModal();ov._down=false;});
  document.body.appendChild(ov);
  var first=ov.querySelector('input:not([type=hidden]),textarea,select,button');if(first)try{first.focus();}catch(_){}
  return ov;
}
function mtCloseModal(){var ov=document.getElementById('mt-modal');if(ov&&ov.parentNode)ov.parentNode.removeChild(ov);MT.form=null;}
function _mtVal(id){var e=document.getElementById(id);return e?String(e.value||''):'';}

function _mtDayEvents(day){
  try{
    if(typeof _calLocalEventsOn!=='function')return [];
    return _calLocalEventsOn(_pd(day)).filter(function(e){return e&&e.title&&!e._ghost;}).slice(0,40);
  }catch(_){return [];}
}
function _mtEventOptions(day,sel){
  var evs=_mtDayEvents(day);
  return '<option value="">Not linked to an event</option>'+evs.map(function(e){
    var t=typeof e.hour==='number'?String(e.hour).padStart(2,'0')+':'+String(e.minute||0).padStart(2,'0')+' ':'';
    return '<option value="'+esc(String(e.id))+'"'+(sel!=null&&String(sel)===String(e.id)?' selected':'')+'>'+esc(t+e.title)+'</option>';
  }).join('');
}
/** Open the Add a meeting dialog. pre = {eventId, date, title, projectId, mode}. */
function mtNew(pre){
  pre=pre||{};
  _mtCss();
  var now=new Date();
  var day=pre.date||_ymd(now);
  var hm=String(now.getHours()).padStart(2,'0')+':'+String(Math.floor(now.getMinutes()/5)*5).padStart(2,'0');
  if(pre.eventId!=null){var ev=_mtDayEvents(day).find(function(e){return String(e.id)===String(pre.eventId);});if(ev&&typeof ev.hour==='number')hm=String(ev.hour).padStart(2,'0')+':'+String(ev.minute||0).padStart(2,'0');}
  var mode=pre.mode||'paste';
  var html='<h2>Add a meeting <button type="button" class="btn btn-s" style="height:26px;font-size:11px"'+_act('mtCloseModal',[])+'>✕ Close</button></h2>'+
    '<div class="modes" role="group" aria-label="How to add it">'+[['paste','Paste a transcript'],['file','Upload a transcript file'],['audio','Upload a recording']].map(function(x){return '<button type="button" class="btn btn-s" style="height:30px;font-size:12px" data-mode="'+x[0]+'" aria-pressed="'+(mode===x[0])+'"'+_act('mtNewMode',[x[0]])+'>'+x[1]+'</button>';}).join('')+'</div>'+
    '<div id="mt-new-src"></div>'+
    '<div class="f"><label for="mt-new-title">Name of the meeting</label><input id="mt-new-title" class="inp" maxlength="200" placeholder="Leave empty and LevelUp names it" value="'+esc(pre.title||'')+'"></div>'+
    '<div class="f2"><div class="f"><label for="mt-new-date">Day</label><input id="mt-new-date" class="inp" type="date" data-mt="newdate" value="'+esc(day)+'"></div>'+
    '<div class="f"><label for="mt-new-time">Time</label><input id="mt-new-time" class="inp" type="time" value="'+esc(hm)+'"></div></div>'+
    '<div class="f2"><div class="f"><label for="mt-new-type">Kind of meeting</label><select id="mt-new-type" class="inp">'+MT_TYPES.map(function(t){return '<option value="'+t[0]+'">'+esc(t[1])+'</option>';}).join('')+'</select></div>'+
    '<div class="f"><label for="mt-new-proj">Project</label><select id="mt-new-proj" class="inp"><option value="">No project</option>'+_mtProjects().map(function(p){return '<option value="'+esc(String(p.id))+'"'+(pre.projectId!=null&&String(pre.projectId)===String(p.id)?' selected':'')+'>'+esc(p.name||'(untitled project)')+'</option>';}).join('')+'</select></div></div>'+
    '<div class="f"><label for="mt-new-ev">Calendar event</label><select id="mt-new-ev" class="inp" data-mt="newev">'+_mtEventOptions(day,pre.eventId)+'</select></div>'+
    '<div id="mt-new-msg" class="hint" role="status"></div>'+
    '<div class="acts"><button type="button" class="btn btn-s"'+_act('mtCloseModal',[])+'>Cancel</button><button type="button" class="btn btn-p" id="mt-new-go"'+_act('mtNewSave',[])+'>Add the meeting</button></div>';
  _mtModal(html,false,'Add a meeting');
  MT.form={mode:mode,file:null};   // after _mtModal: opening a dialog closes the one before it, and that clears the form
  _mtNewSrc();
  var first=document.getElementById(mode==='paste'?'mt-new-text':'mt-new-file');if(first)try{first.focus();}catch(_){}
  if(mode==='audio'&&!MT.speech)_mtSpeech().then(function(){if(MT.form&&MT.form.mode==='audio')_mtNewSrc();});
}
function mtNewMode(mode){
  if(!MT.form)return;
  MT.form.mode=mode;MT.form.file=null;
  Array.prototype.forEach.call(document.querySelectorAll('#mt-modal .modes .btn'),function(b){b.setAttribute('aria-pressed',String(b.getAttribute('data-mode')===mode));});
  _mtNewSrc();
  if(mode==='audio')_mtSpeech().then(function(){if(MT.form&&MT.form.mode==='audio')_mtNewSrc();});
}
function _mtNewSrc(){
  var box=document.getElementById('mt-new-src');if(!box||!MT.form)return;
  var mode=MT.form.mode,h='';
  if(mode==='paste'){
    h='<div class="f"><label for="mt-new-text">Transcript</label><textarea id="mt-new-text" class="inp" placeholder="Paste the whole transcript here. Lines like “Dana: we should ship on Friday” keep who said what."></textarea>'+
      '<div class="hint">In Teams, Zoom and Meet, open the meeting’s transcript and copy it, or download it and use “Upload a transcript file”.</div></div>';
  }else if(mode==='file'){
    h='<div class="f"><label for="mt-new-file">Transcript file</label><input id="mt-new-file" class="inp" type="file" data-mt="newfile" accept=".vtt,.srt,.txt,.md,.docx,text/vtt,text/plain">'+
      '<div class="hint">A .vtt, .srt, .txt or .docx file, as Teams, Zoom and Meet give you.</div></div>';
  }else{
    var s=MT.speech,ok=!!(s&&s.available),left=s&&s.minutes?s.minutes.left:null;
    h='<div class="f"><label for="mt-new-file">Recording</label><input id="mt-new-file" class="inp" type="file" data-mt="newfile" accept="audio/*,video/*,.m4a,.mp3,.wav,.mp4,.mov,.webm,.ogg,.aac,.flac"'+(ok&&left!==0?'':' disabled')+'>'+
      '<div class="hint">'+(!s?'Checking whether recordings can be turned into text…'
        :!ok?'Recordings can’t be turned into text yet: no speech-to-text key is set up. An owner or admin can add one in Settings → AI Features. Meanwhile, paste or upload a transcript.'
        :left===0?'This workspace has used its '+Number(s.minutes.cap).toLocaleString()+' meeting minutes for this month. Paste or upload a transcript instead.'
        :'An audio or video file, up to '+Number(s.maxUploadMb||500)+' MB. An audio-only file uploads much faster than a video.'+(left!=null?' '+Number(left).toLocaleString()+' of '+Number(s.minutes.cap).toLocaleString()+' minutes left this month.':''))+'</div></div>'+
      '<div class="f"><label class="mt-chk" for="mt-new-consent"><input id="mt-new-consent" type="checkbox"><span>Everyone in this recording agreed to be recorded. (In some places the law requires it.)</span></label></div>'+
      '<div class="f"><label class="mt-chk" for="mt-new-keep"><input id="mt-new-keep" type="checkbox"><span>Keep the recording so I can listen again. Left unticked, it is deleted as soon as it has been turned into text.</span></label></div>'+
      '<div id="mt-new-bar" class="bar" hidden><i></i></div>';
  }
  box.innerHTML=h;
}
function _mtMsg(t){var e=document.getElementById('mt-new-msg');if(e)e.textContent=t||'';}
function _mtReadText(file){return new Promise(function(res,rej){var r=new FileReader();r.onload=function(){res(String(r.result||''));};r.onerror=function(){rej(new Error('That file could not be read.'));};r.readAsText(file);});}
function _mtReadB64(file){return new Promise(function(res,rej){var r=new FileReader();r.onload=function(){var s=String(r.result||'');res(s.slice(s.indexOf(',')+1));};r.onerror=function(){rej(new Error('That file could not be read.'));};r.readAsDataURL(file);});}
function _mtFileType(file){var t=String(file.type||'').toLowerCase();if(/^(audio|video)\//.test(t))return t;var ext=String(file.name||'').toLowerCase().split('.').pop();return MT_EXT_TYPE[ext]||'application/octet-stream';}
function _mtUpload(id,file,onProgress){
  return new Promise(function(res,rej){
    var x=new XMLHttpRequest();
    x.open('PUT','/api/meetings/'+Number(id)+'/audio?name='+encodeURIComponent(String(file.name||'recording').slice(0,180)));
    x.withCredentials=true;
    x.setRequestHeader('Content-Type',_mtFileType(file));
    x.upload.onprogress=function(e){if(e.lengthComputable&&onProgress)onProgress(e.loaded/e.total);};
    x.onload=function(){var j=null;try{j=JSON.parse(x.responseText);}catch(_){j=null;}
      if(x.status>=200&&x.status<300&&j&&j.ok)res();else rej(new Error((j&&j.error)||'The upload did not work ('+x.status+'). Try again.'));};
    x.onerror=function(){rej(new Error('The upload was interrupted. Check your connection and try again.'));};
    x.send(file);
  });
}
async function mtNewSave(){
  var f=MT.form;if(!f)return;
  var go=document.getElementById('mt-new-go'),ov=document.getElementById('mt-modal');
  var day=_mtVal('mt-new-date')||_ymd(),hm=_mtVal('mt-new-time')||'09:00';
  var at=_pd(day);at.setHours(Number(hm.split(':')[0])||0,Number(hm.split(':')[1])||0,0,0);
  var evId=_mtVal('mt-new-ev'),ev=evId?_mtDayEvents(day).find(function(e){return String(e.id)===evId;}):null;
  var proj=_mtVal('mt-new-proj');
  var input={title:_mtVal('mt-new-title').trim(),at:at.getTime(),sessionType:_mtVal('mt-new-type')||'general',source:f.mode,
    eventRef:ev?{id:String(ev.id),title:String(ev.title||'').slice(0,300),date:day}:null,
    projectId:proj===''?null:(isFinite(Number(proj))&&String(Number(proj))===proj?Number(proj):proj),
    attendees:ev&&Array.isArray(ev.attendees)?ev.attendees.map(function(a){return String(a).slice(0,120);}).slice(0,40):[]};
  if(!input.title&&ev)input.title=String(ev.title||'').slice(0,200);
  try{
    if(f.mode==='paste'){
      input.text=_mtVal('mt-new-text');
      if(input.text.trim().length<40){_mtMsg('Paste the transcript first (a few lines at least).');return;}
    }else if(f.mode==='file'){
      if(!f.file){_mtMsg('Choose the transcript file first.');return;}
      if(f.file.size>25*1024*1024){_mtMsg('That file is too big for a transcript. If it is a recording, use “Upload a recording”.');return;}
      input.fileName=String(f.file.name||'').slice(0,200);
      if(/\.docx$/i.test(f.file.name||''))input.docxBase64=await _mtReadB64(f.file);else input.text=await _mtReadText(f.file);
    }else{
      if(!f.file){_mtMsg('Choose the recording first.');return;}
      var max=((MT.speech&&MT.speech.maxUploadMb)||500)*1048576;
      if(f.file.size>max){_mtMsg('That recording is too big (the most is '+Math.round(max/1048576)+' MB). An audio-only file is much smaller than a video.');return;}
      var c=document.getElementById('mt-new-consent');
      if(!c||!c.checked){_mtMsg('Tick the box to confirm that everyone in the recording agreed to be recorded.');return;}
      input.consent=true;input.keepAudio=!!(document.getElementById('mt-new-keep')||{}).checked;input.fileName=String(f.file.name||'').slice(0,200);
    }
    if(go)go.disabled=true;if(ov)ov._busy=true;
    _mtMsg(f.mode==='audio'?'Starting the upload…':'Adding…');
    var r=await _trpc('meetings.create',input,'mutation');
    if(f.mode==='audio'&&r&&r.id){
      var bar=document.getElementById('mt-new-bar');if(bar)bar.hidden=false;
      try{
        await _mtUpload(r.id,f.file,function(p){var i=bar&&bar.querySelector('i');if(i)i.style.width=Math.round(p*100)+'%';_mtMsg('Uploading… '+Math.round(p*100)+'%. Keep this window open.');});
      }catch(e){
        // nothing arrived: don't leave an empty meeting behind
        try{await _trpc('meetings.remove',{id:r.id},'mutation');await _trpc('meetings.purge',{id:r.id},'mutation');}catch(_){}
        throw e;
      }
    }
    mtCloseModal();
    if(typeof curScreen!=='undefined'&&curScreen!=='meetings'&&typeof nav==='function')nav('meetings');
    await mtLoad(true);
    if(r&&r.id)mtOpen(r.id);
  }catch(e){
    _mtMsg(String(e&&e.message||e));
    if(go)go.disabled=false;if(ov)ov._busy=false;
  }
}

function mtRename(){
  var m=MT.detail&&MT.detail.meeting;if(!m)return;
  _mtModal('<h2>Rename this meeting</h2><div class="f"><label for="mt-rn">Name</label><input id="mt-rn" class="inp" maxlength="200" value="'+esc(m.title||'')+'"></div><div class="acts"><button type="button" class="btn btn-s"'+_act('mtCloseModal',[])+'>Cancel</button><button type="button" class="btn btn-p"'+_act('mtRenameSave',[])+'>Save</button></div>',false,'Rename this meeting');
}
function mtRenameSave(){
  var m=MT.detail&&MT.detail.meeting;if(!m)return;
  var title=_mtVal('mt-rn').trim();if(!title)return;
  mtCloseModal();
  _trpc('meetings.update',{id:m.id,title:title},'mutation').then(function(r){if(r&&r.meeting&&MT.detail){MT.detail.meeting=r.meeting;var i=MT.list.findIndex(function(x){return x.id===m.id;});if(i>=0)MT.list[i]=r.meeting;}mtRender();}).catch(function(e){_mtToast('Not renamed',String(e&&e.message||e),'error');});
}
function _mtSetType(type){
  var m=MT.detail&&MT.detail.meeting;if(!m||m.sessionType===type)return;
  _trpc('meetings.update',{id:m.id,sessionType:type},'mutation').then(function(r){
    if(r&&r.meeting&&MT.detail)MT.detail.meeting=r.meeting;
    if(typeof toast==='function')toast({type:'info',title:'Kind of meeting changed',msg:'Read it again to write it up as a '+_mtTypeLabel(type).toLowerCase()+'.',duration:8000,actions:[{label:'Read it again',primary:true,onClick:function(){mtRerun();}}]});
    mtRender();
  }).catch(function(e){_mtToast('Not changed',String(e&&e.message||e),'error');});
}
function mtRerun(){
  var m=MT.detail&&MT.detail.meeting;if(!m)return;
  _trpc('meetings.rerun',{id:m.id},'mutation').then(function(){return mtLoad(true);}).then(function(){return _mtLoadDetail(m.id);}).catch(function(e){_mtToast('Could not start',String(e&&e.message||e),'error');});
}
function mtDelete(id){
  var m=MT.list.find(function(x){return x.id===id;});
  _trpc('meetings.remove',{id:id},'mutation').then(function(){
    MT.open=null;MT.detail=null;
    return mtLoad(true);
  }).then(function(){
    if(typeof toast==='function')toast({type:'info',title:'Meeting deleted',msg:(m&&m.title?'“'+String(m.title).slice(0,60)+'” ':'')+'It stays in the trash for 30 days.',duration:8000,actions:[{label:'Undo',primary:true,onClick:function(){_trpc('meetings.restore',{id:id},'mutation').then(function(){return mtLoad(true);}).catch(function(){});}}]});
  }).catch(function(e){_mtToast('Not deleted',String(e&&e.message||e),'error');});
}
function mtDropAudio(){
  var m=MT.detail&&MT.detail.meeting;if(!m)return;
  _trpc('meetings.dropAudio',{id:m.id},'mutation').then(function(){_mtToast('Recording deleted','The transcript and notes are still here.');return _mtLoadDetail(m.id);}).catch(function(e){_mtToast('Not deleted',String(e&&e.message||e),'error');});
}
function mtSpeakers(){
  var d=MT.detail;if(!d||!d.meeting)return;
  var names=[];(d.transcript||[]).forEach(function(s){if(s.speaker&&names.indexOf(s.speaker)<0)names.push(s.speaker);});
  if(!names.length){_mtToast('No speakers to name','This transcript doesn’t say who was speaking.');return;}
  var map=d.meeting.speakers||{};
  var html='<h2>Name the speakers</h2><p class="hint" style="margin:0 0 10px">Give each voice its real name. A teammate’s name, spelled as on their account, lets tasks go to them. LevelUp then reads the meeting again with the names.</p>'+
    names.slice(0,30).map(function(n,i){
      var sample=((d.transcript||[]).find(function(s){return s.speaker===n;})||{}).text||'';
      return '<div class="f"><label for="mt-sp-'+i+'">'+esc(n)+' <span style="font-weight:400">— “'+esc(String(sample).slice(0,70))+'…”</span></label><input id="mt-sp-'+i+'" class="inp" maxlength="80" data-sp="'+esc(n)+'" list="mt-sp-names" value="'+esc(map[n]||'')+'" placeholder="'+esc(n)+'"></div>';
    }).join('')+
    '<datalist id="mt-sp-names">'+_mtMembers().map(function(x){return '<option value="'+esc(x.name)+'">';}).join('')+'</datalist>'+
    '<div class="acts"><button type="button" class="btn btn-s"'+_act('mtCloseModal',[])+'>Cancel</button><button type="button" class="btn btn-p"'+_act('mtSpeakersSave',[])+'>Save and read again</button></div>';
  _mtModal(html,false,'Name the speakers');
}
function mtSpeakersSave(){
  var m=MT.detail&&MT.detail.meeting;if(!m)return;
  var map={};
  Array.prototype.forEach.call(document.querySelectorAll('#mt-modal input[data-sp]'),function(i){var v=String(i.value||'').trim();if(v)map[i.getAttribute('data-sp')]=v.slice(0,80);});
  mtCloseModal();
  _trpc('meetings.update',{id:m.id,speakers:map},'mutation').then(function(){return _trpc('meetings.rerun',{id:m.id},'mutation');}).then(function(){return mtLoad(true);}).then(function(){return _mtLoadDetail(m.id);}).catch(function(e){_mtToast('Not saved',String(e&&e.message||e),'error');});
}
function mtCopy(what){
  var d=MT.detail;if(!d||!d.meeting)return;
  var m=d.meeting,r=d.result||{},text='';
  if(what==='summary')text='# '+(m.title||'Meeting')+'\n\n'+_mtNoteMd(m,r);
  else if(what==='followup')text=(r.followUp&&r.followUp.subject?'Subject: '+r.followUp.subject+'\n\n':'')+((r.followUp&&r.followUp.body)||'');
  else text=(d.transcript||[]).map(function(s){var w=_mtSpeaker(s.speaker,m.speakers);return (w?w+': ':'')+s.text;}).join('\n');
  var done=function(){_mtToast('Copied');};
  try{if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,function(){_mtToast('Not copied','Your browser would not allow it.','error');});return;}}catch(_){}
  var ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.left='-9999px';document.body.appendChild(ta);ta.select();
  try{document.execCommand('copy');done();}catch(_){_mtToast('Not copied','Your browser would not allow it.','error');}
  document.body.removeChild(ta);
}
async function mtDraft(){
  var d=MT.detail;if(!d||!d.meeting||!d.result)return;
  var f=d.result.followUp||{};
  try{
    var ov=await _trpc('mail.overview',{});
    var senders=(ov&&ov.senders)||[];
    if(!senders.length){_mtToast('No account to write from','Connect a mail account in Settings → Accounts, or use Copy.');return;}
    var html=esc(String(f.body||'')).replace(/\r?\n/g,'<br>');
    var tz='UTC';try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';}catch(_){}
    var r=await _trpc('mail.draftSave',{acct:senders[0].acct,to:'',cc:'',bcc:'',subject:String(f.subject||d.meeting.title||'Follow-up').slice(0,300),html:html,tz:tz},'mutation');
    if(r&&r.id)await _trpc('meetings.setApplied',{id:d.meeting.id,draftId:Number(r.id)},'mutation').catch(function(){});
    if(typeof toast==='function')toast({type:'success',title:'Draft saved in Mail',msg:'Open Mail → Drafts to address it, check it and send.',duration:8000,actions:[{label:'Open Mail',primary:true,onClick:function(){if(typeof nav==='function')nav('mail');}}]});
  }catch(e){_mtToast('Draft not saved',String(e&&e.message||e),'error');}
}

// ── File into LevelUp ───────────────────────────────────────────────────────
function mtApplyOpen(){
  var d=MT.detail;if(!d||!d.meeting||!d.result)return;
  var m=d.meeting,r=d.result,ap=m.applied||{};
  var members=_mtMembers(),me=_mtMeName();
  var haveNote=ap.noteId!=null&&(D.notes||[]).some(function(n){return String(n.id)===String(ap.noteId);});
  var pmOk=typeof pmNew==='function'&&typeof pmPut==='function';
  var ownerSel=function(i,a){
    var o=_mtOwnerMatch(_mtSpeaker(a.owner,m.speakers),members,me);
    var opts='<option value="none"'+(o.kind==='none'?' selected':'')+'>Nobody yet</option><option value="me"'+(o.kind==='me'?' selected':'')+'>Me</option>'+
      members.filter(function(x){return String(x.name).trim().toLowerCase()!==String(me).trim().toLowerCase();}).map(function(x){return '<option value="u:'+Number(x.userId)+'"'+(o.kind==='member'&&Number(o.userId)===Number(x.userId)?' selected':'')+'>'+esc(x.name)+'</option>';}).join('')+
      (o.kind==='outside'?'<option value="x:'+esc(o.name)+'" selected>'+esc(o.name)+' (not in LevelUp)</option>':'');
    return '<select class="inp o" id="mt-ap-o-'+i+'" aria-label="Who does it" style="height:30px;font-size:12px">'+opts+'</select>';
  };
  var acts=r.actions.map(function(a,i){
    if((ap.actions||[]).indexOf(i)>=0)return '';
    return '<div class="ap-row"><input type="checkbox" class="mt-ap-a" data-i="'+i+'" id="mt-ap-a-'+i+'" checked aria-label="Make this a task"><input class="inp" id="mt-ap-t-'+i+'" aria-label="Task" maxlength="300" style="height:30px;font-size:12px" value="'+esc(a.title)+'">'+ownerSel(i,a)+
      '<input class="inp d" id="mt-ap-d-'+i+'" type="date" aria-label="Due" style="height:30px;font-size:12px" value="'+esc(a.due||'')+'"></div>';
  }).join('');
  var newDec=r.decisions.map(function(_,i){return i;}).filter(function(i){return (ap.decisions||[]).indexOf(i)<0;});
  var newRisk=r.risks.map(function(_,i){return i;}).filter(function(i){return (ap.risks||[]).indexOf(i)<0;});
  var html='<h2>File into LevelUp <button type="button" class="btn btn-s" style="height:26px;font-size:11px"'+_act('mtCloseModal',[])+'>✕ Close</button></h2>'+
    '<p class="hint" style="margin:0 0 10px">Choose what to keep. Nothing is made until you press the button, and what you already filed is not offered again.</p>'+
    '<div class="f"><label for="mt-ap-proj">Project</label><select id="mt-ap-proj" class="inp"><option value="">No project</option>'+_mtProjects().map(function(p){return '<option value="'+esc(String(p.id))+'"'+(m.projectId!=null&&String(m.projectId)===String(p.id)?' selected':'')+'>'+esc(p.name||'(untitled project)')+'</option>';}).join('')+'</select></div>'+
    '<label class="mt-chk" for="mt-ap-note"><input type="checkbox" id="mt-ap-note"'+(haveNote?' disabled':' checked')+'><span>'+(haveNote?'A meeting note was already made.':'A meeting note with the summary, decisions and detailed notes'+(m.eventRef?', linked to the calendar event':''))+'</span></label>'+
    (acts?'<div class="ap-sec">Tasks</div>'+acts+'<p class="hint">A teammate chosen here gets the task in their own LevelUp. Someone not in LevelUp is noted on the task as the person you are waiting on.</p>':'')+
    (newDec.length?'<label class="mt-chk" for="mt-ap-dec" style="margin-top:12px"><input type="checkbox" id="mt-ap-dec"'+(pmOk?' checked':' disabled')+'><span>'+newDec.length+' decision'+(newDec.length===1?'':'s')+' into the project’s decision log (needs a project)</span></label>':'')+
    (newRisk.length?'<label class="mt-chk" for="mt-ap-risk" style="margin-top:8px"><input type="checkbox" id="mt-ap-risk"'+(pmOk?' checked':' disabled')+'><span>'+newRisk.length+' risk'+(newRisk.length===1?'':'s')+' into the project’s risk log (needs a project)</span></label>':'')+
    '<div id="mt-ap-msg" class="hint" role="status"></div>'+
    '<div class="acts"><button type="button" class="btn btn-s"'+_act('mtCloseModal',[])+'>Cancel</button><button type="button" class="btn btn-p" id="mt-ap-go"'+_act('mtApplyRun',[])+'>File these</button></div>';
  _mtModal(html,true,'File into LevelUp');
}
async function mtApplyRun(){
  var d=MT.detail;if(!d||!d.meeting||!d.result)return;
  var m=d.meeting,r=d.result,ap=m.applied||{};
  var say=function(t){var e=document.getElementById('mt-ap-msg');if(e)e.textContent=t||'';};
  var projVal=_mtVal('mt-ap-proj');
  var proj=projVal===''?null:_mtProjects().find(function(p){return String(p.id)===projVal;})||null;
  var members=_mtMembers();
  var noteBox=document.getElementById('mt-ap-note');
  var picks={note:!!(noteBox&&noteBox.checked&&!noteBox.disabled),actions:[],decisions:[],risks:[],projectId:proj?proj.id:null,projectName:proj?(proj.name||''):'',existingNoteId:ap.noteId!=null?ap.noteId:null};
  Array.prototype.forEach.call(document.querySelectorAll('#mt-modal .mt-ap-a:checked'),function(c){
    var i=Number(c.getAttribute('data-i'));var ov=_mtVal('mt-ap-o-'+i),owner={kind:'none'};
    if(ov==='me')owner={kind:'me'};
    else if(ov.indexOf('u:')===0){var mem=members.find(function(x){return String(x.userId)===ov.slice(2);});if(mem)owner={kind:'member',userId:Number(mem.userId),name:mem.name};}
    else if(ov.indexOf('x:')===0)owner={kind:'outside',name:ov.slice(2)};
    picks.actions.push({i:i,title:_mtVal('mt-ap-t-'+i),due:_mtVal('mt-ap-d-'+i),owner:owner});
  });
  var decBox=document.getElementById('mt-ap-dec'),riskBox=document.getElementById('mt-ap-risk');
  var wantDec=!!(decBox&&decBox.checked&&!decBox.disabled),wantRisk=!!(riskBox&&riskBox.checked&&!riskBox.disabled);
  if((wantDec||wantRisk)&&!proj){say('Choose a project for the decisions and risks, or untick them.');return;}
  if(wantDec)picks.decisions=r.decisions.map(function(_,i){return i;}).filter(function(i){return (ap.decisions||[]).indexOf(i)<0;});
  if(wantRisk)picks.risks=r.risks.map(function(_,i){return i;}).filter(function(i){return (ap.risks||[]).indexOf(i)<0;});
  if(!picks.note&&!picks.actions.length&&!picks.decisions.length&&!picks.risks.length){say('Nothing is ticked.');return;}
  var go=document.getElementById('mt-ap-go');if(go)go.disabled=true;
  try{
    if(!Array.isArray(D.notes))D.notes=[];if(!Array.isArray(D.tasks))D.tasks=[];
    var folder=null;try{folder=(typeof _noteFolders==='function'?_noteFolders():[]).find(function(f){return /meeting/i.test(f.name||'');})||null;}catch(_){folder=null;}
    var built=_mtBuildApply(m,r,picks,{now:new Date().toISOString(),meName:_mtMeName(),noteId:nextId(D.notes),firstTaskId:nextId(D.tasks),folderId:folder?folder.id:null});
    if(built.note){
      var md=built.note._md;delete built.note._md;
      D.notes.push(built.note);
      if(typeof _noteSetMd==='function')_noteSetMd(built.note,md);else built.note.body=md;
    }
    built.tasks.forEach(function(t){delete t._act;D.tasks.push(t);});
    if(built.tasks.length&&picks.existingNoteId!=null&&!built.note){
      var old=D.notes.find(function(n){return String(n.id)===String(picks.existingNoteId);});
      if(old){old.linkedTaskIds=(old.linkedTaskIds||[]).concat(built.tasks.map(function(t){return t.id;}));}
    }
    if(built.note||(built.tasks.length&&picks.existingNoteId!=null))save('notes');
    if(built.tasks.length)save('tasks');
    var pmIds=[];
    if((built.decisions.length||built.risks.length)&&proj&&typeof pmNew==='function'){
      if(typeof pmLoad==='function')await pmLoad();
      var key='p:'+proj.id,from='From the meeting: '+(m.title||'Meeting');
      for(var i=0;i<built.decisions.length;i++){var x=built.decisions[i];var rec=await pmPut(pmNew('decision',key,{title:x.title,status:'approved',data:{decidedBy:x.by||'',date:x.date,rationale:from}}));if(rec&&rec.id)pmIds.push(String(rec.id));}
      for(var j=0;j<built.risks.length;j++){var k=built.risks[j];var rr=await pmPut(pmNew('risk',key,{title:k.title,status:'open',data:{category:'',probability:3,impact:3,owner:'',response:'',mitigation:'',trend:'',source:from}}));if(rr&&rr.id)pmIds.push(String(rr.id));}
    }
    var res=await _trpc('meetings.setApplied',{id:m.id,noteId:built.note?built.note.id:undefined,taskIds:built.tasks.map(function(t){return t.id;}),pmIds:pmIds,
      actions:picks.actions.map(function(a){return a.i;}),decisions:built.decisions.map(function(x){return x.i;}),risks:built.risks.map(function(x){return x.i;})},'mutation').catch(function(){return null;});
    if(res&&res.applied){m.applied=res.applied;var li=MT.list.find(function(x){return x.id===m.id;});if(li)li.applied=res.applied;}
    mtCloseModal();
    var parts=[];if(built.note)parts.push('a note');if(built.tasks.length)parts.push(built.tasks.length+' task'+(built.tasks.length===1?'':'s'));if(built.decisions.length)parts.push(built.decisions.length+' decision'+(built.decisions.length===1?'':'s'));if(built.risks.length)parts.push(built.risks.length+' risk'+(built.risks.length===1?'':'s'));
    var noteId=built.note?built.note.id:null;
    if(typeof toast==='function')toast({type:'success',title:'Filed into LevelUp',msg:parts.join(', ')+'.',duration:8000,actions:noteId!=null?[{label:'Open the note',primary:true,onClick:function(){if(typeof nav==='function')nav('notes');setTimeout(function(){if(typeof showNoteInEditor==='function')showNoteInEditor(noteId);},200);}}]:[]});
    mtRender();
  }catch(e){
    say('Something was not filed: '+String(e&&e.message||e));
    if(go)go.disabled=false;
  }
}
/** From a calendar event's window: add this meeting's transcript or recording. */
function mtNewFromEvent(evId,day){
  if(typeof closeModal==='function')closeModal();
  var title='';
  try{var hit=typeof _findCalEventById==='function'?_findCalEventById(evId):null;if(hit&&hit.ev)title=String(hit.ev.title||'');}catch(_){}
  mtNew({eventId:evId,date:day||_ymd(),title:title});
}

// ── Before and after a meeting (-348): the prep brief and the emails ────────
// The brief is built on the server from this person's own earlier meetings,
// tasks and notes (meetings.prep); nothing is stored. The emails go only to
// the person (prefs.meetings: recapEmail, prepEmail {enabled, minutes}).
var MT_PREP={ev:null,projectId:null,res:null,err:'',busy:false};
var MT_LEADS=[15,30,60,120];
function _mtAttendees(e){return (Array.isArray(e&&e.attendees)?e.attendees:[]).map(function(a){return typeof a==='string'?a:(a&&(a.name||a.displayName||a.email))||'';}).map(function(s){return String(s).trim().slice(0,160);}).filter(Boolean).slice(0,40);}
function _mtHm(e){return e&&typeof e.hour==='number'?String(e.hour).padStart(2,'0')+':'+String(e.minute||0).padStart(2,'0'):'';}
function _mtTimed(e){return !!(e&&typeof e.hour==='number'&&!e.isAllDay&&!e._cont);}
/** Timed events from now to the end of the day after tomorrow, for "Coming up". */
function _mtUpcoming(now){
  now=now||new Date();
  var out=[],nowMin=now.getHours()*60+now.getMinutes();
  for(var k=0;k<3;k++){
    var day=_ymd(new Date(now.getFullYear(),now.getMonth(),now.getDate()+k));
    _mtDayEvents(day).forEach(function(e){
      if(!_mtTimed(e))return;
      var s=e.hour*60+(e.minute||0);
      if(k===0&&s<nowMin-30)return;   // over (one that started under half an hour ago still shows)
      out.push({ev:e,day:day,start:_mtHm(e),sort:k*1440+s});
    });
  }
  out.sort(function(a,b){return a.sort-b.sort;});
  return out.slice(0,6);
}
function _mtDayWord(day){
  var t=_ymd(),d=new Date();d.setDate(d.getDate()+1);
  if(day===t)return 'Today';if(day===_ymd(d))return 'Tomorrow';
  try{return _pd(day).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});}catch(_){return day;}
}
function _mtUpcomingHtml(){
  var up=_mtUpcoming();if(!up.length)return '';
  return '<div class="mt-up" aria-label="Coming up"><div class="mt-up-h">Coming up <span>· a brief from your earlier meetings, tasks and notes</span></div>'+up.map(function(u){
    return '<div class="mt-up-r"><span class="w">'+esc(_mtDayWord(u.day)+' '+u.start)+'</span><span class="t">'+esc(u.ev.title)+'</span>'+
      '<button type="button" class="btn btn-s" style="height:26px;font-size:11px" aria-label="'+esc('Prep brief for '+u.ev.title)+'"'+_act('mtPrep',[String(u.ev.id),u.day])+'>📋 Prep</button></div>';
  }).join('')+'</div>';
}
function _mtFindEvent(evId,day){
  var e=_mtDayEvents(day).find(function(x){return String(x.id)===String(evId);});
  if(!e)try{var hit=typeof _findCalEventById==='function'?_findCalEventById(evId):null;if(hit&&hit.ev)e=hit.ev;}catch(_){}
  return e||null;
}
/** The brief for one calendar event (evId on day). */
function mtPrep(evId,day){
  _mtCss();
  day=day||_ymd();
  var e=_mtFindEvent(evId,day);
  if(!e){_mtToast('That event could not be found','It may have been moved or deleted.','error');return;}
  var ev={id:String(e.id),title:String(e.title||'Meeting').slice(0,300),date:day,attendees:_mtAttendees(e)};
  if(_mtTimed(e))ev.start=_mtHm(e);
  var pid=e.projectId!=null&&e.projectId!==''?e.projectId:null;
  MT_PREP={ev:ev,projectId:pid,res:null,err:'',busy:true};
  _mtPrepPaint();
  _trpc('meetings.prep',{event:ev,projectId:pid},'mutation').then(function(r){
    if(MT_PREP.ev!==ev)return;MT_PREP.res=r;MT_PREP.busy=false;_mtPrepPaint();
  }).catch(function(err){
    if(MT_PREP.ev!==ev)return;MT_PREP.err=String(err&&err.message||err||'The brief could not be made.');MT_PREP.busy=false;_mtPrepPaint();
  });
}
/** From a calendar event's window. */
function mtPrepFromEvent(evId,day){if(typeof closeModal==='function')closeModal();mtPrep(evId,day);}
function mtPrepRetry(){var p=MT_PREP;if(p&&p.ev)mtPrep(p.ev.id,p.ev.date);}
function _mtPrepPaint(){_mtModal(_mtPrepHtml(),true,'Prep brief');}
function _mtPrepHtml(){
  var p=MT_PREP,ev=p.ev;
  var close='<button type="button" class="btn btn-s" style="height:26px;font-size:11px"'+_act('mtCloseModal',[])+'>✕ Close</button>';
  var h='<h2><span style="min-width:0;overflow-wrap:anywhere">📋 Prep: '+esc(ev.title)+'</span> '+close+'</h2><div class="hint" style="margin:-8px 0 12px">'+esc(_mtDayWord(ev.date)+(ev.start?' · '+ev.start:''))+'</div>';
  if(p.busy)return h+'<div class="mt-pp-wait" role="status"><span class="mt-pp-spin" aria-hidden="true"></span>Looking through your earlier meetings, tasks and notes…</div>';
  if(p.err)return h+'<div class="mt-pp-warn" role="alert">'+esc(p.err)+'</div><div class="acts"><button type="button" class="btn btn-p"'+_act('mtPrepRetry',[])+'>Try again</button></div>';
  var r=p.res||{},b=r.brief||{};
  if(b.empty)return h+'<p style="font-size:13px;line-height:1.6">Nothing earlier was found for this meeting: no earlier meeting with the same name or people, and no project with open work.</p>'+
    '<p class="hint">After this meeting, add its transcript on the Meetings page. The next brief for it will start from there.</p><div class="acts">'+close+'</div>';
  var sec=function(t,l){return l&&l.length?'<div class="mt-pp-s"><h3>'+esc(t)+'</h3><ul>'+l.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ul></div>':'';};
  var src=[];
  if(r.meetings&&r.meetings.length)src.push('<div class="mt-pp-s"><h3>Earlier meetings</h3><div class="mt-pp-src">'+r.meetings.map(function(m){return '<button type="button" class="btn btn-s" style="height:26px;font-size:11px"'+_act('mtPrepOpen',[m.id])+'>'+esc(m.title+' · '+_ymd(new Date(Number(m.at)||0)))+'</button>';}).join('')+'</div></div>');
  var also=[];if(r.openTasks&&r.openTasks.length)also.push(r.openTasks.length+' open task'+(r.openTasks.length===1?'':'s'));if(r.notes&&r.notes.length)also.push(r.notes.length+' note'+(r.notes.length===1?'':'s'));
  return h+(b.headline?'<p class="mt-pp-head">'+esc(b.headline)+'</p>':'')+
    sec('Last time',b.lastTime)+sec('Still open',b.openItems)+sec('Questions to ask',b.questions)+sec('Suggested agenda',b.agenda)+src.join('')+
    '<p class="hint">'+esc('From your own LevelUp'+(r.project?' and the project '+r.project.name:'')+(also.length?' ('+also.join(', ')+')':'')+'. Only you see this.')+
    (b.ai?'':' Written without AI (it isn’t set up, or today’s allowance is used up), so these are the facts as they stand.')+'</p>'+
    '<div class="acts"><button type="button" class="btn btn-s"'+_act('mtPrepCopy',[])+'>Copy</button><button type="button" class="btn btn-p"'+_act('mtPrepSave',[])+'>Save as a note</button></div>';
}
function mtPrepOpen(id){
  mtCloseModal();
  mtGo(id);
}
function mtPrepCopy(){
  var md=MT_PREP.res&&MT_PREP.res.markdown;if(!md)return;
  try{navigator.clipboard.writeText(md).then(function(){_mtToast('Copied','The brief is on the clipboard.','success');},function(){_mtToast('Could not copy','Select the text and copy it instead.','error');});}catch(_){_mtToast('Could not copy','Select the text and copy it instead.','error');}
}
/** The brief as a meeting note, linked to the event (and the project). */
function _mtPrepNote(ev,md,project,env){
  var n={id:env.noteId,title:('Prep — '+ev.title+' — '+ev.date).slice(0,300),body:'',bodyHtml:'',noteType:'Meeting',para:'Resource',source:'Meeting prep',tags:['meeting','prep'],
    updated:env.now,starred:false,meetings:[{id:ev.id,title:ev.title,date:ev.date}],linkedTaskIds:[],createdBy:env.meName||'',createdAt:env.now};
  if(env.folderId!=null)n.folderId=env.folderId;
  if(project&&project.id!=null)n.linkedProjectIds=[project.id];
  return n;
}
function mtPrepSave(){
  var p=MT_PREP,r=p.res;if(!r||!r.markdown||!p.ev)return;
  if(!Array.isArray(D.notes))D.notes=[];
  var folder=null;try{folder=(typeof _noteFolders==='function'?_noteFolders():[]).find(function(f){return /meeting/i.test(f.name||'');})||null;}catch(_){folder=null;}
  var n=_mtPrepNote(p.ev,r.markdown,r.project,{noteId:nextId(D.notes),now:new Date().toISOString(),meName:_mtMeName(),folderId:folder?folder.id:null});
  D.notes.push(n);
  if(typeof _noteSetMd==='function')_noteSetMd(n,r.markdown);else n.body=r.markdown;
  save('notes');
  mtCloseModal();
  var id=n.id;
  if(typeof toast==='function')toast({type:'success',title:'Saved as a note',msg:n.title,duration:8000,actions:[{label:'Open the note',primary:true,onClick:function(){if(typeof nav==='function')nav('notes');setTimeout(function(){if(typeof showNoteInEditor==='function')showNoteInEditor(id);},200);}}]});
}
function mtEmailRecap(){
  var d=MT.detail;if(!d||!d.meeting)return;
  _trpc('meetings.emailRecap',{id:d.meeting.id},'mutation').then(function(){_mtToast('Recap sent','It is on its way to your own email address.','success');})
    .catch(function(e){_mtToast('The recap was not sent',String(e&&e.message||e),'error');});
}
function _mtMailPrefs(){
  var p=(D.prefs&&D.prefs.meetings)||{},pe=p.prepEmail||{};
  return {recap:p.recapEmail!==false,prep:pe.enabled===true,minutes:MT_LEADS.indexOf(Number(pe.minutes))>=0?Number(pe.minutes):30};
}
function mtEmails(){
  _mtCss();
  var c=_mtMailPrefs();
  var html='<h2>Meeting emails <button type="button" class="btn btn-s" style="height:26px;font-size:11px"'+_act('mtCloseModal',[])+'>✕ Close</button></h2>'+
    '<p class="hint" style="margin:-4px 0 14px">These go only to you, at your own address. LevelUp never emails the other people in a meeting.</p>'+
    '<div class="f"><label class="mt-chk"><input type="checkbox" id="mt-em-recap"'+(c.recap?' checked':'')+'><span><b>Email me the recap</b> when a meeting is ready: the summary, decisions, action items and open questions.</span></label></div>'+
    '<div class="f"><label class="mt-chk"><input type="checkbox" id="mt-em-prep"'+(c.prep?' checked':'')+'><span><b>Email me a prep brief</b> before meetings on my calendar that have something behind them: earlier meetings with the same name or people, open tasks or notes.</span></label></div>'+
    '<div class="f" style="max-width:240px"><label for="mt-em-min">How long before</label><select id="mt-em-min" class="inp">'+MT_LEADS.map(function(m){return '<option value="'+m+'"'+(m===c.minutes?' selected':'')+'>'+(m<60?m+' minutes':m/60+' hour'+(m===60?'':'s'))+' before</option>';}).join('')+'</select></div>'+
    '<p class="hint">A brief is written by AI, so each one uses a little of the workspace’s AI allowance. Meetings with nothing behind them get no email.</p>'+
    '<div class="acts"><button type="button" class="btn btn-s"'+_act('mtCloseModal',[])+'>Cancel</button><button type="button" class="btn btn-p"'+_act('mtEmailsSave',[])+'>Save</button></div>';
  _mtModal(html,false,'Meeting emails');
}
function mtEmailsSave(){
  var g=function(id){var e=document.getElementById(id);return !!(e&&e.checked);};
  D.prefs=D.prefs||{};
  var m=Object.assign({},D.prefs.meetings||{});
  m.recapEmail=g('mt-em-recap');
  m.prepEmail={enabled:g('mt-em-prep'),minutes:Number(_mtVal('mt-em-min'))||30};
  D.prefs.meetings=m;
  save('prefs');
  mtCloseModal();
  _mtToast('Saved',(m.recapEmail?'Recaps on':'Recaps off')+' · '+(m.prepEmail.enabled?'prep briefs '+m.prepEmail.minutes+' minutes before':'no prep briefs'),'success');
}

// ── Settings → AI Features: the speech-to-text key ──────────────────────────
// Settings (app-part2.js renderSettingsHTML) leaves an empty, hidden
// #mt-speech-card; this file fills it whenever Settings is drawn (an observer
// on #settings-main, set up in the wiring below). The key itself never comes
// back from the server: only whether one is saved, and a masked hint.
var MT_KEY={cfg:null,at:0,loading:false};
function _mtSpeechMount(){
  var e=document.getElementById('mt-speech-card');
  if(!e||e.getAttribute('data-on'))return;
  e.setAttribute('data-on','1');e.hidden=false;e.innerHTML=_mtSpeechCardInner();
  _mtSpeechCfgLoad(false);
}
function _mtSpeechCardInner(){
  var c=MT_KEY.cfg;
  var h='<h4 style="font-size:12px;font-weight:600;margin-bottom:6px">🎙 Meeting transcription (Deepgram)</h4>'+
    '<div style="font-size:11px;color:var(--t2);margin-bottom:8px;line-height:1.5">Turns a meeting recording into text on the Meetings page. Pasting or uploading a transcript needs no key.</div>';
  if(!c)return h+'<span class="lu-skel one" role="status" aria-label="Loading"><i></i></span>';
  var st=c.configured?'<span style="color:var(--ok)">✓ This workspace’s own key'+(c.hint?' · <code style="font-size:11px">'+esc(c.hint)+'</code>':'')+' — recordings are not limited</span>'
    :c.shared?'<span style="color:var(--ok)">✓ Ready — on LevelUp’s shared key'+(c.minutes?': '+Number(c.minutes.left).toLocaleString()+' of '+Number(c.minutes.cap).toLocaleString()+' minutes left this month':'')+'</span>'
    :'<span style="color:var(--warn)">⚠ Not set up: recordings can’t be turned into text yet</span>';
  h+='<div style="font-size:11px;margin-bottom:8px">'+st+'</div>';
  if(c.canEdit){
    h+='<div style="display:flex;gap:6px;flex-wrap:wrap"><label for="mt-speech-key" style="position:absolute;left:-9999px">Deepgram key</label>'+
      '<input id="mt-speech-key" class="inp" type="password" autocomplete="off" spellcheck="false" maxlength="512" placeholder="'+(c.configured?'Paste a new key to replace '+esc(c.hint||'the saved key'):'Deepgram API key')+'" style="flex:1;min-width:140px;font-size:11px">'+
      '<button type="button" class="btn btn-p" style="height:30px;font-size:11px"'+_act('mtSpeechSave',[false])+'>'+(c.configured?'Replace':'Save')+'</button>'+
      (c.configured?'<button type="button" class="btn btn-s" style="height:30px;font-size:11px"'+_act('mtSpeechSave',[true])+'>Clear</button>':'')+
      (c.available?'<button type="button" class="btn btn-s" style="height:30px;font-size:11px"'+_act('mtSpeechTest',[])+'>⚡ Test</button>':'')+'</div>'+
      '<div style="font-size:11px;color:var(--t2);margin-top:4px">Get a key at console.deepgram.com. It is checked with Deepgram before it is saved.</div>';
  }else if(c.available){
    h+='<button type="button" class="btn btn-s" style="height:30px;font-size:11px"'+_act('mtSpeechTest',[])+'>⚡ Test</button>';
  }
  return h+'<div id="mt-speech-msg" role="status" style="font-size:11px;margin-top:4px;color:var(--t2)"></div>';
}
function _mtSpeechPaint(msg){
  var e=document.getElementById('mt-speech-card');if(e)e.innerHTML=_mtSpeechCardInner();
  var m=document.getElementById('mt-speech-msg');if(m&&msg)m.textContent=msg;
}
function _mtSpeechCfgLoad(force,msg){
  if(MT_KEY.loading)return;
  if(MT_KEY.cfg&&!force&&Date.now()-MT_KEY.at<60000)return;
  MT_KEY.loading=true;
  _trpc('aiSettings.speechGet',{}).then(function(r){MT_KEY.cfg=r||null;MT_KEY.at=Date.now();}).catch(function(){}).then(function(){MT_KEY.loading=false;_mtSpeechPaint(msg);});
}
function mtSpeechSave(clear){
  var key=clear?'':_mtVal('mt-speech-key').trim();
  var m=document.getElementById('mt-speech-msg');
  if(!clear&&!key){if(m)m.textContent='Paste the key first.';return;}
  if(m)m.textContent=clear?'Removing…':'Checking with Deepgram…';
  _trpc('aiSettings.speechSet',{key:key},'mutation').then(function(r){
    MT.speech=null;
    _mtSpeechCfgLoad(true,clear?'Removed.':(r&&r.checked?'Saved — Deepgram accepted the key.':'Saved. Deepgram could not be reached to check it.'));
  }).catch(function(e){var x=document.getElementById('mt-speech-msg');if(x)x.textContent=String(e&&e.message||e);});
}
function mtSpeechTest(){
  var m=document.getElementById('mt-speech-msg');if(m)m.textContent='Asking Deepgram…';
  _trpc('aiSettings.speechTest',{},'mutation').then(function(r){var x=document.getElementById('mt-speech-msg');if(x)x.textContent='✓ Deepgram accepted the key'+(r&&r.source==='platform'?' (LevelUp’s shared key).':'.');})
    .catch(function(e){var x=document.getElementById('mt-speech-msg');if(x)x.textContent=String(e&&e.message||e);});
}

// ── wiring ──────────────────────────────────────────────────────────────────
(function(){
  _mtCss();
  try{SM.meetings='s-meetings';}catch(_){}
  try{if(typeof PAGE_ACCENT_DEFAULTS==='object')PAGE_ACCENT_DEFAULTS.meetings='#0ea5e9';}catch(_){}
  if(!document.getElementById('s-meetings')){
    var div=document.createElement('div');div.className='scr';div.id='s-meetings';
    div.innerHTML='<div class="bg"><nav class="sb" data-sb></nav><main class="mn" id="meetings-main"></main></div>';
    var near=document.getElementById('s-mail');
    if(near&&near.parentNode)near.parentNode.insertBefore(div,near.nextSibling);else (document.querySelector('.app')||document.body).appendChild(div);
  }
  try{
    var tpl=document.getElementById('sb-tpl');
    if(tpl&&tpl.content&&!tpl.content.querySelector('.si[data-n="meetings"]')){
      var after=tpl.content.querySelector('.si[data-n="mail"]');
      var row='<div class="si" data-n="meetings" title="Meetings: a transcript or a recording becomes notes, tasks and a follow-up"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v1a7 7 0 0 1-14 0v-1"/><path d="M12 18v4"/><path d="M8 22h8"/></svg><span class="l">Meetings</span></div>';
      if(after)after.insertAdjacentHTML('afterend',row);
    }
  }catch(_){}
  try{if(typeof LU_PAGES!=='undefined'&&Array.isArray(LU_PAGES)&&!LU_PAGES.some(function(p){return p.id==='meetings';})){var i=LU_PAGES.findIndex(function(p){return p.id==='mail';});LU_PAGES.splice(i>=0?i+1:LU_PAGES.length,0,{id:'meetings',label:'Meetings',group:'comms',nav:true,core:false,rail:false});}}catch(_){}
  // Wherever Mail is offered by a detail level or a role preset, Meetings is too.
  try{[typeof LU_LEVELS!=='undefined'?LU_LEVELS:[],typeof LU_PRESETS!=='undefined'?LU_PRESETS:[]].forEach(function(list){(Array.isArray(list)?list:[]).forEach(function(x){if(x&&Array.isArray(x.pages)&&x.pages.indexOf('mail')>=0&&x.pages.indexOf('meetings')<0)x.pages.push('meetings');});});}catch(_){}
  if(typeof renderScreen==='function'){
    var orig=renderScreen;
    window.renderScreen=function(s){var r=orig.apply(this,arguments);if(s==='meetings'){try{mtRender();mtLoad(true);}catch(e){console.error('[meetings] render failed',e);}}return r;};
  }
  try{if(typeof curScreen!=='undefined'&&curScreen&&typeof initSidebars==='function')initSidebars(curScreen);}catch(_){}
  if(typeof _cmdpActions==='function'){
    var oc=_cmdpActions;
    window._cmdpActions=function(){var list=oc();try{
      // ("Go to Meetings" is added for every page in LU_PAGES; only the action is ours)
      list.unshift({id:'mt-new',group:'Create',icon:'🎙',title:'Add a meeting (transcript or recording)',run:function(){mtNew();}});
      list.unshift({id:'mt-ask',group:'Create',icon:'💬',title:'Ask your meetings a question',run:function(){mtAskGo();}});
    }catch(_){}return list;};
  }
  // The bell and the main search know about meetings (-350).
  if(typeof buildNotifs==='function'){
    var on=buildNotifs;
    window.buildNotifs=function(){var list=on.apply(this,arguments)||[];try{
      var snoozed=getSnoozedNotifs(),mine=_mtNoticeItems(Date.now()).filter(function(n){return !snoozed[n.id];});
      list.unshift.apply(list,mine);
    }catch(_){}return list;};
  }
  if(typeof buildSearchIndex==='function'){
    var os=buildSearchIndex;
    window.buildSearchIndex=function(){var items=os.apply(this,arguments);try{
      if(!MT.loaded&&_mtMe())mtLoad(); // the first search before the list is here: it is there for the next letter
      items.push.apply(items,_mtSearchItems());
    }catch(_){}return items;};
  }
  setInterval(_mtWatch,3*60*1000);
  (function start(n){if(_mtMe()){_mtWatch();return;}if(n<240)setTimeout(function(){start(n+1);},5000);})(0);
  // The calendar event window gains "Add transcript or recording".
  if(typeof openCalEvent==='function'){
    var oe=openCalEvent;
    window.openCalEvent=function(id){var r=oe.apply(this,arguments);try{
      var mc=document.getElementById('modal-content');
      var notes=mc&&Array.prototype.find.call(mc.querySelectorAll('button'),function(b){return /openMeetingNote/.test(b.getAttribute('onclick')||'');});
      if(notes&&!mc.querySelector('[data-mt-ev]')){
        var hit=typeof _findCalEventById==='function'?_findCalEventById(id):null;
        var day=(hit&&hit.ev&&hit.ev.dateStr)||_ymd();
        var b=document.createElement('button');b.type='button';b.className=notes.className;b.style.cssText=notes.style.cssText;b.setAttribute('data-mt-ev','1');
        b.setAttribute('data-act','mtNewFromEvent');b.setAttribute('data-a',JSON.stringify([String(id),day]));
        b.title='Turn this meeting’s transcript or recording into notes, tasks and a follow-up';b.textContent='🎙 Add transcript';
        notes.parentNode.insertBefore(b,notes.nextSibling);
        var pb=document.createElement('button');pb.type='button';pb.className=notes.className;pb.style.cssText=notes.style.cssText;pb.setAttribute('data-mt-prep','1');
        pb.setAttribute('data-act','mtPrepFromEvent');pb.setAttribute('data-a',JSON.stringify([String(id),day]));
        pb.title='What happened the last times, what is still open, and what to ask';pb.textContent='📋 Prep brief';
        b.parentNode.insertBefore(pb,b.nextSibling);
      }
    }catch(_){}return r;};
  }
  // ?meeting=<id> (the recap email) opens that meeting; ?meeting=prep (the prep email) the page
  try{
    var q=new URLSearchParams(location.search),dl=q.get('meeting');
    if(dl&&(/^\d+$/.test(dl)||dl==='prep')){
      q.delete('meeting');history.replaceState(null,'',location.pathname+(q.toString()?'?'+q:'')+location.hash);
      var tries=0,go=function(){
        if(++tries>600)return;
        if(!(typeof D!=='undefined'&&D.creds&&D.creds.userId)||typeof nav!=='function'){setTimeout(go,500);return;}
        nav('meetings');if(dl!=='prep')setTimeout(function(){mtOpen(Number(dl));},300);
      };
      setTimeout(go,800);
    }
  }catch(_){}
  // inputs (no inline handlers): search boxes, the kind of meeting, the add dialog's fields
  document.addEventListener('input',function(e){
    var t=e.target,k=t&&t.getAttribute&&t.getAttribute('data-mt');
    if(k==='q'){MT.q=t.value;mtRender();}
    else if(k==='tq'){MT.tq=t.value;mtRender();}
    else if(k==='ask')MT.ask.q=t.value;
  });
  document.addEventListener('change',function(e){
    var t=e.target,k=t&&t.getAttribute&&t.getAttribute('data-mt');
    if(k==='type')_mtSetType(t.value);
    else if(k==='newfile'){if(MT.form)MT.form.file=(t.files&&t.files[0])||null;_mtMsg('');}
    else if(k==='newdate'){var sel=document.getElementById('mt-new-ev');if(sel)sel.innerHTML=_mtEventOptions(t.value||_ymd(),null);}
    else if(k==='newev'){
      var day=_mtVal('mt-new-date')||_ymd(),ev=_mtDayEvents(day).find(function(x){return String(x.id)===t.value;});
      if(ev){var ti=document.getElementById('mt-new-title');if(ti&&!ti.value.trim())ti.value=String(ev.title||'').slice(0,200);
        var tm=document.getElementById('mt-new-time');if(tm&&typeof ev.hour==='number')tm.value=String(ev.hour).padStart(2,'0')+':'+String(ev.minute||0).padStart(2,'0');}
    }
  });
  document.addEventListener('keydown',function(e){
    if(e.key==='Enter'&&!e.isComposing&&e.target&&e.target.id==='mt-ask-q'){e.preventDefault();mtAsk();return;}
    if(e.key!=='Escape')return;
    var ov=document.getElementById('mt-modal');
    if(ov&&!ov._busy){e.stopPropagation();mtCloseModal();}
  },true);
  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState!=='visible')return;
    if(_mtOnPage()&&MT.loaded)mtLoad(true);
    else if(Date.now()-MT.watchedAt>60000)_mtWatch();
  });
  // Settings → AI Features: fill the speech-to-text card each time Settings is drawn.
  try{
    var sm=document.getElementById('settings-main');
    if(sm&&typeof MutationObserver!=='undefined')new MutationObserver(function(){_mtSpeechMount();}).observe(sm,{childList:true,subtree:true});
    _mtSpeechMount();
  }catch(_){}
})();
