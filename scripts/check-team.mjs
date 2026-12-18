// Guard: who sees which buttons on the Team page (build -329).
//
// The owner's buttons (Invite, Access, Send reset link, Remove) compare the
// signed-in account with the member list. From build -253 to -328 nothing ever
// stored the account id at sign-in, so no owner saw any of them, and every
// check passed because the tests filled the id in themselves. This one never
// touches D.creds: it signs in the way the app does (auth.me answered by a
// stand-in server) and looks at the page.
//
//   pnpm build && node scripts/check-team.mjs
import { writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveDist, openBrowser } from './lib/headless.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
let failed = 0;
const t = (name, ok, extra) => { if (!ok) failed++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (!ok && extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); };

const PEOPLE = [
  { id: 41, name: 'Jordan Ellis', email: 'jordan@work.test', role: 'admin', owner: true, lastSignedIn: '2026-12-12T10:00:00Z' },
  { id: 42, name: 'Casey Vale', email: 'casey@work.test', role: 'admin', owner: false, lastSignedIn: '2026-12-01T10:00:00Z' },
  { id: 2, name: 'Robin Ash', email: 'robin.with.a.long.address@work.test', role: 'user', owner: false, lastSignedIn: null },
  { id: 44, name: 'Robin Ash', email: 'robin2@work.test', role: 'user', owner: false, lastSignedIn: null },
];
// The old local list: its ids are its own numbering (id 2 is Casey here, Robin's account above).
const LOCAL = [{ id: 1, name: 'Core Team', members: [
  { id: 1, userId: 1, name: 'Owner', email: '', role: 'Owner', color: '#3B82F6', perms: {} },
  { id: 2, userId: null, name: 'Casey Vale', email: '', role: 'Member', color: '#EC4899', perms: {} },
  { id: 3, userId: null, name: 'Old Name', email: '', role: 'Admin', color: '#A21CAF', perms: {} },
] }];

// Runs before the app's own scripts: a stand-in server behind fetch.
const standIn = (meId) => `(()=>{
  const people=${JSON.stringify(PEOPLE)},me=people.find(p=>p.id===${meId});window.__calls=[];const shared=()=>JSON.parse(sessionStorage.getItem('photos')||'{}');
  if(!localStorage.getItem('lu_teams'))localStorage.setItem('lu_teams',${JSON.stringify(JSON.stringify(LOCAL))});
  // a file picker that always picks the same small picture
  HTMLInputElement.prototype.click=function(){if(this.type!=='file')return;const c=document.createElement('canvas');c.width=c.height=20;c.toBlob(b=>{const d=new DataTransfer();d.items.add(new File([b],'p.png',{type:'image/png'}));this.files=d.files;this.onchange();});};
  window.confirm=m=>{window.__confirm=m;return true;};
  const real=window.fetch.bind(window);
  window.fetch=async(u,i)=>{
    const p=/\\/api\\/trpc\\/([\\w.]+)/.exec(String(u&&u.url||u));if(!p)return real(u,i);
    let input;try{input=JSON.parse(i&&i.body||'{}').json;}catch(_){}
    if(i&&i.method==='POST')window.__calls.push([p[1],input]);
    const a={'auth.me':()=>({id:me.id,name:me.name,email:me.email,role:me.role,isOwner:me.owner}),'team.listMembers':()=>window.__down?null:people.filter(x=>!x.gone).map(x=>({...x,photo:shared()[x.id]||null})),
      'team.sendPasswordReset':()=>({sent:true,email:people.find(x=>x.id===input.userId).email}),'team.setRole':()=>{people.find(x=>x.id===input.userId).role=input.role;return {ok:true};},
      'team.deleteMember':()=>{people.find(x=>x.id===input.userId).gone=true;return {success:true};},'teamInvites.list':()=>[],
      'emailAuth.resetPassword':()=>({success:true}),
      'appData.sharedProjectsForMe':()=>window.__sharedProj?{ok:true,projects:window.__sharedProj}:null,
      'appData.sharedNotesForMe':()=>window.__sharedNotes?{ok:true,notes:window.__sharedNotes}:null,
      'appData.updateSharedNote':()=>({ok:true}),
      'pm.sharedProject':()=>{window.__pmAsk=decodeURIComponent(String(u&&u.url||u));window.__pmLoads=(window.__pmLoads||0)+1;return window.__sharedPm||null;},
      'pm.sharedRecordUpdate':()=>window.__pmSaveRes===undefined?{ok:true}:window.__pmSaveRes,
      'appData.sharedTasksForMe':()=>window.__shared?{ok:true,tasks:window.__shared}:null,
      'appData.sharedClustersForMe':()=>window.__sharedCl?{ok:true,clusters:window.__sharedCl}:null,
      'appData.updateSharedCluster':()=>({ok:true}),
      'appData.sharedProgramsForMe':()=>window.__sharedProg?{ok:true,programs:window.__sharedProg}:null,
      'team.uploadMemberAvatar':()=>({url:'/favicon-192.png?photo=n'+input.memberId}),
      'team.setPhoto':()=>{if(input.dataUrl!==null&&!/^data:image\\/(png|jpeg);base64,.{50}/.test(input.dataUrl))return null;const s=shared();s[input.userId]=input.dataUrl?'/favicon-192.png?photo='+input.userId:null;sessionStorage.setItem('photos',JSON.stringify(s));return {photo:s[input.userId]};}}[p[1]];
    const v=a&&a();if(/Avatar$|setPhoto/.test(p[1]))await new Promise(r=>setTimeout(r,window.__slow||0));
    return new Response(JSON.stringify(v?{result:{data:{json:v}}}:{error:{json:{message:'offline check'}}}),{status:v?200:503,headers:{'content-type':'application/json'}});
  };
})()`;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const srv = await serveDist(join(ROOT, 'dist', 'public'));
const br = await openBrowser();
const size = (w, h) => br.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 });
const shot = async (n) => { if (!shots) return; await br.evaluate(`document.querySelectorAll('body *').forEach(e=>{const c=getComputedStyle(e);if(c.position==='fixed'&&(Number(c.zIndex)>=400||e.getBoundingClientRect().height>=innerHeight-1)&&!e.querySelector('#team-main'))e.style.setProperty('display','none','important');})`); await wait(500); const r = await br.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(shots, n), Buffer.from(r.data, 'base64')); };
let script = null;
async function signIn(id) {
  if (script) await br.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script });
  await br.loadApp(srv.origin + '/robots.txt').catch(() => {});
  await br.evaluate('localStorage.clear()');
  script = (await br.send('Page.addScriptToEvaluateOnNewDocument', { source: standIn(id) })).identifier;
  await br.loadApp(srv.origin + '/');
  for (let i = 0; i < 40; i++) { if (await br.evaluate(`(_workspaceMembers||[]).length>0&&document.getElementById('login-overlay').classList.contains('hidden')`)) break; await wait(250); }
  await br.evaluate(`nav('team')`); await wait(700);
}
const look = () => br.evaluate(`(()=>{
  const cards=[...document.querySelectorAll('#team-cards > .cd')],has=(c,re)=>[...c.querySelectorAll('button')].some(b=>re.test(b.textContent));
  return {me:D.creds.userId,invite:[...document.querySelectorAll('#team-main button')].some(b=>/Invite Member/.test(b.textContent)),
    cards:cards.map(c=>{const r=c.getBoundingClientRect();return {who:c.innerText.split('\\n').find(x=>/ · .*@/.test(x))||c.innerText.slice(0,40),text:c.innerText,reset:has(c,/Send reset link/),remove:has(c,/Remove/),access:!!c.querySelector('select[id^="role-"]'),
      fits:[...c.querySelectorAll('button,select')].every(b=>{const q=b.getBoundingClientRect();return q.left>=r.left&&q.right<=r.right+0.5;})};})};})()`);
const card = (v, email) => v.cards.find((c) => c.text.includes(email)) || {};
const press = async (email, re) => { await br.evaluate(`(()=>{const c=[...document.querySelectorAll('#team-main .cd')].find(c=>c.innerText.includes(${JSON.stringify(email)}));const b=[...c.querySelectorAll('button')].find(b=>${re}.test(b.textContent));if(b)b.click();})()`); await wait(500); };

try {
  await size(1326, 900);
  await signIn(41);
  let v = await look();
  t('signing in stores the account id', v.me === 41, v.me);
  t('the owner sees Invite Member', v.invite);
  for (const p of PEOPLE.slice(1)) { const c = card(v, p.email); t(`the owner sees Access, Send reset link and Remove for ${p.email}`, c.access && c.reset && c.remove, c); }
  const own = card(v, 'jordan@work.test');
  t('not on their own card', !own.access && !own.reset && !own.remove, own);
  t('two people with one name get two cards', v.cards.filter((c) => /Robin Ash/.test(c.text)).length === 2);
  const name = v.cards.find((c) => /Old Name/.test(c.text)) || {};
  t('a name without an account has no account buttons', name.text && !name.access && !name.reset && !name.remove, name);
  t('the buttons fit in the card', v.cards.every((c) => c.fits), v.cards.filter((c) => !c.fits).map((c) => c.who));
  await shot('team-owner.png');

  // photos (-330): account 2 is Robin, number 2 in the old list is Casey
  const photo = async (email, { save = true, close = false } = {}) => {
    await br.evaluate(`[...document.querySelectorAll('#team-main .cd')].find(c=>c.innerText.includes(${JSON.stringify(email)})).querySelector('[data-act="uploadMemberAvatar"]').click()`); await wait(400);
    if (save) { await br.evaluate(`document.getElementById('avatar-crop-save-btn').click()`); if (close) await br.evaluate('closeAvatarCrop()'); await wait(700); }
  };
  const pics = () => br.evaluate(`Object.fromEntries([...document.querySelectorAll('#team-main .cd')].map(c=>[(/[\\w.]+@work\\.test/.exec(c.innerText)||/Old Name/.exec(c.innerText)||[''])[0],c.querySelector('img')?new URL(c.querySelector('img').src).search:'']).filter(x=>x[0]))`);
  const R1 = 'robin.with.a.long.address@work.test', none = { 'jordan@work.test': '', 'casey@work.test': '', [R1]: '', 'robin2@work.test': '', 'Old Name': '' };
  const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  await photo(R1); let p = await pics();
  t('a photo goes to that person and nobody else', same(p, { ...none, [R1]: '?photo=2' }), p);
  await br.evaluate(`uploadUserAvatar()`); await wait(400); await br.evaluate('closeAvatarCrop()');
  await br.evaluate('window.__slow=400'); await photo('casey@work.test', { close: true }); p = await pics();
  t('after a cancelled Profile photo, and with the window closed while it saves', same(p, { ...none, [R1]: '?photo=2', 'casey@work.test': '?photo=42' }) && !(await br.evaluate('D.creds.avatar')), p);
  await photo('Old Name'); await photo('jordan@work.test');
  const all = { ...none, [R1]: '?photo=2', 'casey@work.test': '?photo=42', 'Old Name': '?photo=n3', 'jordan@work.test': '?photo=41' };
  p = await pics(); t('your own card and a name without an account keep theirs apart', same(p, all), p);
  await br.loadApp(srv.origin + '/'); for (let i = 0; i < 40 && !(await br.evaluate('(_workspaceMembers||[]).length>0')); i++) await wait(250);
  await br.evaluate(`nav('team')`); await wait(700); p = await pics();
  t('photos are still there after a reload', same(p, all), p);
  t('the assignee pickers show the same photos', await br.evaluate(`_assigneeMembers().filter(m=>m.avatar).map(m=>m.userId+':'+m.avatar.split('=')[1]).sort().join()`) === '2:2,41:41,42:42,null:n3', await br.evaluate(`_assigneeMembers().map(m=>[m.name,m.userId,m.avatar])`));
  await br.evaluate(`[...document.querySelectorAll('#team-main .cd')].find(c=>c.innerText.includes('casey@work.test')).querySelector('[data-act="removeAvatarMember"]').click()`); await wait(400);
  t('your own photo is in the top bar', /photo=41/.test(await br.evaluate(`document.getElementById('topbar-avatar').src||''`)));
  p = await pics(); t('removing a photo removes that one', same(p, { ...all, 'casey@work.test': '' }) && await br.evaluate(`document.getElementById('avatar-crop-modal').style.display`) !== 'flex', p);

  // a photo from before -331 sits in the owner's own list until they share it
  await br.evaluate(`(()=>{const m=D.teams[0].members.find(m=>m.id===2);m.avatar='/favicon-192.png?photo=old';save('teams');renderTeam();})()`); await wait(300);
  t('a photo only the owner sees is offered for sharing', /Only you see the photos of 1 person[\s\S]*Casey Vale/.test(await br.evaluate(`(document.getElementById('photo-share')||{}).innerText||''`)) && (await pics())['casey@work.test'] === '?photo=old');
  await shot('team-share.png');
  await br.evaluate(`window.__slow=0;document.querySelector('#photo-share button').click()`); await wait(900);
  p = await pics(); t('sharing gives it to the account and clears the private copy', same(p, all) && !(await br.evaluate(`!!document.getElementById('photo-share')||D.teams[0].members.some(m=>m.id===2&&m.avatar)`)), p);

  // the rest of the app (-333): a photo wherever there used to be only initials
  const seen = (sel) => br.evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.offsetParent).map(e=>{const i=e.querySelector('img[data-ini]');return i?new URL(i.src).search.slice(7):'-'}).join()`);
  await br.evaluate(`(()=>{
    const mk=(id,title,o)=>({id,title,priority:'High',status:'Not Started',due:_todayStr,subtasks:[],tags:[],projectId:901,project:'Launch',...o});
    D.projects=[{id:901,name:'Launch',color:'#2F6FEB',status:'Active',owner:'Casey Vale',due:_todayStr,milestones:[],tasks:[]}];
    D.tasks=[mk(1,'By Casey',{assignedTo:'Casey Vale',primaryAssigneeId:42,assignees:[42]}),mk(2,'First Robin',{assignedTo:'Robin Ash',primaryAssigneeId:2}),mk(3,'Second Robin',{assignedTo:'Robin Ash',primaryAssigneeId:44}),
      mk(4,'Some Robin',{assignedTo:'Robin Ash'}),mk(5,'An old name',{assignedTo:'Old Name'}),mk(6,'Nobody here',{assignedTo:'Pat Doe'}),mk(7,'Wrong id',{assignedTo:'Pat Doe',primaryAssigneeId:42})];
    D.clusters=[{id:1,name:'Group',color:'#0E7490',owner:'Casey Vale',collaborators:['Old Name'],projectIds:[901],icon:'📁'}];
    D.goals=[{id:1,title:'Goal',icon:'🎯',pct:40,createdBy:'Casey Vale',milestones:[]}];
    window._who=t=>(_picOf(_taskPic(t)).split('photo=')[1]||'-');
  })()`);
  const whoAll = await br.evaluate('D.tasks.map(_who).join()');
  t('a name on a task gets that person’s photo, two people with one name never swap, strangers get none', whoAll === '42,2,-,-,n3,-,-', whoAll);
  const views = {};
  for (const [v, sel] of [['list', '#tasks-list [data-task-id]'], ['cards', '#tasks-list [data-task-id]'], ['board', '#tasks-list [data-drag="task"]']]) {
    await br.evaluate(`nav('tasks');setTaskView('${v}')`); await wait(700);
    views[v] = (await seen(sel)).split(',').filter((q) => q !== '-').sort().join(); await shot('pics-' + v + '.png');
  }
  t('tasks show photos as a list, as cards and on the board', Object.values(views).every((q) => q === '2,42,n3'), views);
  const on = {};
  await br.evaluate(`projView='team';nav('projects')`); await wait(700); on.workload = await br.evaluate(`[...document.querySelectorAll('#proj-main img[data-ini]')].map(i=>i.src.split('photo=')[1]).sort().join()`); await shot('pics-workload.png');
  // Workload (-334): a column for every account, not only for the names in the old list
  const work = () => br.evaluate(`JSON.stringify([...document.querySelectorAll('#proj-main > div:last-child > div')].map(c=>[c.firstElementChild.querySelectorAll('span')[0].innerText.replace(/\\s+/g,' ').trim(),[...c.querySelectorAll('.cd')].map(e=>e.firstElementChild.innerText).join('|')]))`).then(JSON.parse);
  await br.evaluate(`D.teams[0].members.push({id:9,name:'C. Vale',email:'casey@work.test',role:'Member',color:'#EC4899',perms:{}});D.tasks.push({...D.tasks[0],id:11,title:'Old spelling',assignedTo:'C. Vale',primaryAssigneeId:null,assignees:[]},{...D.tasks[0],id:8,title:'By id list',assignedTo:'',primaryAssigneeId:null,assignees:[44]},{...D.tasks[0],id:9,title:'Mine',assignedTo:'Jordan Ellis',primaryAssigneeId:null,assignees:[]},{...D.tasks[0],id:10,title:'Open',assignedTo:'',primaryAssigneeId:null,assignees:[]});projView='team';nav('projects')`); await wait(700);
  const cols = await work(), want = [['Jordan Ellis', 'Mine'], ['Casey Vale', 'By Casey|Wrong id|Old spelling'], ['Robin Ash ' + R1, 'First Robin'], ['Robin Ash robin2@work.test', 'Second Robin|By id list'], ['Old Name', 'An old name'], ['Other people', 'Some Robin|Nobody here'], ['Unassigned', 'Open']];
  t('Workload has a column for every member, and each task is in the right one', JSON.stringify(cols) === JSON.stringify(want), cols);
  await shot('workload-owner.png');
  await br.evaluate(`(async()=>{_workspaceMembers=[];renderProjects();window.__early=document.querySelectorAll('#proj-main > div:last-child > div').length;await _loadWorkspaceMembers();})()`); await wait(500);
  t('and fills in when the members arrive after the page', JSON.stringify(await work()) === JSON.stringify(want) && await br.evaluate('window.__early') >= 2, await work());
  await br.evaluate(`D.teams[0].members.pop()`);
  // teammates' project tasks (-335): project 901 is another project in Casey's own list
  await br.evaluate(`nav('team');_sharedTasksLoaded=false;D._sharedTasks=[];projView='team';nav('projects')`); await wait(500);
  t('Workload says so when the teammates’ tasks cannot load', /Could not load your teammates/.test(await br.evaluate(`document.getElementById('wl-load').textContent`)));
  await br.evaluate(`(()=>{const s=(id,from,title,o)=>({id,title,priority:'Low',status:'Not Started',due:_todayStr,subtasks:[],projectId:901,_sharedFromUserId:from,...o});
    D._sharedProjects=[{id:901,name:'Casey Plan',_sharedFromUserId:42}];
    window.__shared=[s(1,42,'Theirs, unnamed'),s(2,42,'For the first Robin',{assignees:[2],primaryAssigneeId:2}),s(3,44,'Robin by name',{assignedTo:'Robin Ash'}),s(4,42,'Finished',{status:'Done'}),
      s(5,42,'No project',{projectId:null}),s(6,42,'A subtask',{parentTaskId:1}),{...s(7,41,'Mine, delegated',{assignees:[42]}),_delegated:true}];return _loadSharedTasks();})()`); await wait(500);
  const full = Object.fromEntries(await work()), both = [full['Casey Vale'], full['Robin Ash ' + R1], full['Robin Ash robin2@work.test'], full['Other people']];
  t('teammates’ project tasks join the right columns; subtasks, loose and delegated ones do not', JSON.stringify(both) === JSON.stringify(['By Casey|Wrong id|Theirs, unnamed', 'First Robin|For the first Robin', 'Second Robin|By id list|Robin by name', 'Some Robin|Nobody here|Old spelling']), full);
  const cardText = (title) => br.evaluate(`[...document.querySelectorAll('#proj-main .cd')].find(c=>c.innerText.includes(${JSON.stringify(title)})).innerText.replace(/\\s+/g,' ')`);
  t('a teammate’s card names their own project and whose list it is in', /In Casey Vale’s list/.test(await cardText('For the first Robin')) && /Casey Plan/.test(await cardText('For the first Robin')) && !/Launch/.test(await cardText('Theirs, unnamed')) && /Launch/.test(await cardText('By Casey')) && /1 done/.test(await br.evaluate(`document.querySelectorAll('#proj-main > div:last-child > div')[1].innerText`)), await cardText('For the first Robin'));
  await shot('workload-owner.png');
  const open = (title) => br.evaluate(`[...document.querySelectorAll('#proj-main .cd')].find(c=>c.innerText.includes(${JSON.stringify(title)})).click()`);
  await open('Theirs, unnamed'); await wait(400);
  t('a teammate’s card opens their task, not mine with the same number', await br.evaluate(`document.getElementById('st-title').value+'|'+/owned by Casey Vale/.test(document.getElementById('modal-content').innerText)`) === 'Theirs, unnamed|true');
  await br.evaluate(`document.getElementById('modal-capture').classList.remove('show')`);
  await open('By Casey'); await wait(400);
  t('and my own card opens mine', /By Casey/.test(await br.evaluate(`document.getElementById('drawer-content').innerHTML`)));
  await br.evaluate(`dismissDrawer();D._sharedTasks=[];window.__shared=null;`); await wait(300);
  await br.evaluate(`projView='list';nav('projects')`); await wait(700); on.project = await br.evaluate(`[...document.querySelectorAll('#proj-main .pc-foot img[data-ini]')].map(i=>i.src.split('photo=')[1]).join()`); await shot('pics-projects.png');
  await br.evaluate(`nav('clusters')`); await wait(700); on.cluster = await br.evaluate(`[...document.querySelectorAll('#s-clusters img[data-ini]')].map(i=>i.src.split('photo=')[1]).join()`); await shot('pics-clusters.png');
  await br.evaluate(`_goalsView='team';nav('goals')`); await wait(700); on.goal = await br.evaluate(`[...document.querySelectorAll('#goals-grid img[data-ini]')].map(i=>i.src.split('photo=')[1]).join()`);
  await br.evaluate(`document.body.insertAdjacentHTML('beforeend','<div id="pk">'+buildAssigneeDropdown('zz','Casey Vale')+'</div>');_caSelect('zz','Old Name')`); on.picker = await br.evaluate(`document.querySelector('#pk .ca-trigger img').src.split('photo=')[1]+' '+document.querySelectorAll('#pk .ca-item img').length`);
  on.sheet = await br.evaluate(`(/photo=([0-9]+)/.exec(_picIn('Casey Vale','C'))||[])[1]`);
  t('so do the workload, project, cluster and goal pages and the assignee picker', on.workload === '2,41,42,n3' && on.project === '42' && on.cluster === '42,n3' && on.goal === '42' && on.picker === 'n3 4' && on.sheet === '42', on);
  await br.evaluate(`document.getElementById('pk').innerHTML='<div id="bad">'+_picIn({avatar:'/no-such-photo.png'},'C<V')+'</div>'`); await wait(500);
  t('a photo that cannot load turns into the initials', await br.evaluate(`document.getElementById('bad').innerHTML`) === 'C&lt;V');
  await br.evaluate(`(()=>{const k=_workspaceMembers;_workspaceMembers=[];document.getElementById('pk').innerHTML='<i id="late">'+_picIn({userId:42,name:'Casey Vale'},'CV')+'</i><i id="late2">'+_picIn('Pat "P" Doe','PD')+'</i>';window.__before=document.getElementById('late').textContent;_workspaceMembers=k;_picLate();})()`);
  t('a page drawn before the member list fills in its photos', await br.evaluate(`window.__before+' '+/photo=42/.test(document.getElementById('late').innerHTML)+' '+document.getElementById('late2').innerHTML`) === 'CV true PD');
  await br.evaluate(`document.getElementById('pk').remove();nav('team')`); await wait(700);

  await br.evaluate('window.__calls.length=0');
  await press('casey@work.test', '/Send reset link/');
  let calls = await br.evaluate('window.__calls.filter(c=>/^team\\./.test(c[0]))');
  t('Send reset link asks first and goes to that account', calls.length === 1 && calls[0][0] === 'team.sendPasswordReset' && calls[0][1].userId === 42 && /casey@work\.test/.test(await br.evaluate('window.__confirm')), calls);
  await br.evaluate(`(()=>{const s=document.getElementById('role-42');if(!s)return;s.value='user';s.dispatchEvent(new Event('change'));})()`); await wait(400);
  t('Access changes the account and its badge', /Member · casey/.test(card(await look(), 'casey@work.test').text || ''));
  await press('robin.with.a.long.address@work.test', '/Remove/');
  v = await look();
  t('Remove takes away that card and nobody else', !card(v, 'robin.with').text && !!card(v, 'robin2@work.test').text && !!card(v, 'casey@work.test').text, v.cards.map((c) => c.who));
  t('and leaves the old list alone', await br.evaluate(`D.teams[0].members.map(m=>m.id).join()`) === '1,2,3', await br.evaluate(`D.teams[0].members.map(m=>m.name)`));
  await br.evaluate(`showInvitePanel()`); await wait(400);
  t('Invite opens in view', await br.evaluate(`(()=>{const r=document.getElementById('inv-email').getBoundingClientRect();return r.height>0&&r.top>=0&&r.bottom<=innerHeight;})()`));

  const tab = async () => { await br.evaluate(`(()=>{nav('settings');showSetTab([...document.querySelectorAll('.si')].find(x=>x.textContent.trim()==='Teams'),'sp-7');})()`); await wait(600); return br.evaluate(`document.getElementById('set-team').innerText`); };
  let s = await tab();
  t('Settings → Teams lists the accounts', /3 members/.test(s) && /jordan@work\.test/.test(s) && /casey@work\.test/.test(s) && /robin2@work\.test/.test(s) && /Manage on the Team page/.test(s), s);
  t('and the old names apart from them', /Names without an account[\s\S]*Old Name/.test(s) && !/Names without an account[\s\S]*Casey/.test(s), s);
  await shot('settings-owner.png');
  await br.evaluate(`[...document.querySelectorAll('#set-team button')].find(b=>/Take off/.test(b.textContent)).click()`); await wait(300);
  t('an old name can be taken off', !/Old Name/.test(await br.evaluate(`document.getElementById('set-team').innerText`)) && await br.evaluate(`D.teams[0].members.length`) === 2);
  // -343: on the owner's own PM screen, a record a teammate changed from the shared project says who did it,
  // until the owner saves it again (data._sharedEdit.rev = the version that change made).
  const chg = await br.evaluate(`(()=>{const keep=PM.records;const se={by:42,at:'2026-12-17T15:00:00Z',rev:3};
    PM.records=[{id:901,kind:'risk',projectKey:'p:PX',title:'Theirs now',status:'open',data:{no:1,_rev:3,_sharedEdit:se}},
      {id:902,kind:'risk',projectKey:'p:PX',title:'Saved since',status:'open',data:{no:2,_rev:4,_sharedEdit:se}},
      {id:903,kind:'risk',projectKey:'p:PX',title:'Never shared',status:'open',data:{no:3,_rev:1}},
      {id:904,kind:'cost',projectKey:'p:PX',title:'Hotel',status:'',data:{_rev:3,amount:100,_sharedEdit:se}}].map(_pmTagRec);
    const box=document.createElement('div');box.innerHTML=_pmRaidTable('risk',pmRecs('risk','p:PX'),false);
    const rows=[...box.querySelectorAll('tr')].slice(1).map(tr=>tr.innerText.replace(/\\s+/g,' '));
    const tip=(box.querySelector('.pm-chg')||{}).title||'';
    pmRaidDialog('risk',901);const dlg=(document.querySelector('#pm-modal .pm-chg-line')||{}).textContent||'';pmCloseModal(true);
    pmRaidDialog('risk',902);const dlg2=!!document.querySelector('#pm-modal .pm-chg-line');pmCloseModal(true);
    pmCostDialog('p:PX',904);const dlg3=(document.querySelector('#pm-modal .pm-chg-line')||{}).textContent||'';pmCloseModal(true);
    PM.records=keep;return JSON.stringify({rows,tip,dlg,dlg2,dlg3});})()`).then(JSON.parse);
  t('PM screen: a record a teammate changed says who, until you save it', /Theirs now ✎ Casey/.test(chg.rows[0]) && !/✎/.test(chg.rows[1]) && !/✎/.test(chg.rows[2]) && /Changed by Casey Vale on Dec 17/.test(chg.tip), chg);
  t('and its edit window says it in full', /Changed by Casey Vale on Dec 17.*shared project/.test(chg.dlg) && !chg.dlg2 && /Changed by Casey Vale/.test(chg.dlg3), chg);
  await br.evaluate(`window.__down=true;_workspaceMembers=[];`); s = await tab();
  t('says so when the members cannot load', /Could not load the members[\s\S]*Try again/.test(s), s);

  await size(390, 844);
  await signIn(41); v = await look();
  t('the buttons fit on a phone', v.cards.some((c) => c.reset) && v.cards.every((c) => c.fits) && await br.evaluate('document.documentElement.scrollWidth') <= 390, v.cards.map((c) => c.fits));
  await br.evaluate(`document.getElementById('role-42').scrollIntoView({block:'center'})`); await shot('team-phone.png');
  await tab(); await br.evaluate(`document.getElementById('set-team').scrollIntoView({block:'start'})`); t('Settings → Teams fits on a phone', await br.evaluate('document.documentElement.scrollWidth') <= 390); await shot('settings-phone.png');

  await size(1326, 900);
  // The label waits for auth.me (window._luMe), which can land after sign-in returns: wait for it.
  const role = async () => { let r = ''; for (let i = 0; i < 24 && !r; i++) { r = await br.evaluate(`(()=>{const d=document.createElement('div');d.innerHTML=renderSettingsHTML();return d.querySelector('#prof-role').textContent;})()`); if (!r) await wait(250); } return r; };
  await signIn(42); v = await look();
  t('Profile calls an admin Admin', await role() === 'Admin', await role());
  t('an admin can remove a member, and nothing else', !v.invite && v.cards.every((c) => !c.access && !c.reset) && card(v, 'robin2@work.test').remove && !card(v, 'jordan@work.test').remove, v);
  await signIn(44); v = await look();
  p = await pics();
  t('a member sees the shared photos, not the ones in the owner’s own list', p['jordan@work.test'] === '?photo=41' && p['casey@work.test'] === '?photo=42' && p[R1] === '?photo=2' && p['Old Name'] === '', p);
  const can = () => br.evaluate(`[...document.querySelectorAll('#team-cards .cd')].filter(c=>c.querySelector('[data-act="uploadMemberAvatar"]')).map(c=>(/[\\w.]+@work\\.test/.exec(c.innerText)||['name'])[0]).sort().join()`);
  t('and can set only their own', await can() === 'name,robin2@work.test' && !(await br.evaluate(`!!document.querySelector('#team-cards [data-act="removeAvatarMember"]')`)), await can());
  await br.evaluate(`nav('settings')`); await wait(400); await br.evaluate('uploadUserAvatar()'); await wait(400); await br.evaluate(`document.getElementById('avatar-crop-save-btn').click()`); await wait(700);
  t('a Profile photo is the shared one', /photo=44/.test(await br.evaluate(`document.getElementById('prof-av').src||''`)) && (await br.evaluate(`window.__calls.filter(c=>c[0]==='team.setPhoto').map(c=>c[1].userId).join()`)) === '44');
  await shot('profile.png');
  t('and a member Member', await role() === 'Member', await role());
  await signIn(41); p = await pics(); t('and the owner sees it', p['robin2@work.test'] === '?photo=44', p);
  t('Profile calls the owner Owner', await role() === 'Owner', await role());
  await br.evaluate(`[...document.querySelectorAll('#team-cards .cd')].find(c=>c.innerText.includes('robin2@')).querySelector('[data-act="removeAvatarMember"]').click()`); await wait(400);
  await signIn(44); v = await look();
  t('the owner can take it away, and it goes from the top bar too', (await pics())['robin2@work.test'] === '' && await br.evaluate(`document.getElementById('topbar-avatar').tagName`) !== 'IMG');
  t('a member sees no buttons', !v.invite && v.cards.length >= 4 && v.cards.every((c) => !c.access && !c.reset && !c.remove), v);
  t('Settings offers a member nothing to manage', /The workspace owner invites people/.test(s = await tab()) && !/Manage on/.test(s), s);

  // -339: a project shared with me brings its tasks (with subtasks) and its notes; a portfolio brings its projects.
  await br.evaluate(`(()=>{
    window.__sharedProj=[{id:'P1',name:'Launch plan',status:'Active',_sharedFromUserId:42,assignees:[44]},{id:'P2',name:'Rollout',status:'Active',_sharedFromUserId:42,_viaPortfolio:true}];
    const s=(id,title,o)=>({id,title,priority:'Low',status:'Not Started',projectId:'P1',_sharedFromUserId:42,_viaProject:'P1',...o});
    window.__shared=[{id:'d1',title:'Mine directly',priority:'Low',status:'Not Started',_sharedFromUserId:42,assignees:[44]},s('t1','Draft the brief'),s('t2','Book the venue',{status:'Done'}),
      s('t3','A subtask',{parentTaskId:'t1',projectId:null}),s('t4','Linked one',{projectId:null,linkedProjectIds:['P1']}),s('t5','Other project',{projectId:'P2',_viaProject:'P2'})];
    window.__sharedNotes=[{id:'n1',title:'Kickoff notes',body:'x',linkedProjectIds:['P1'],_sharedFromUserId:42,_viaProject:'P1',_canEditBody:false,_readOnly:true}];
    projView='list';nav('projects');return Promise.all([_loadSharedProjects(),_loadSharedTasks(),_loadSharedNotes()]);})()`); await wait(700);
  const modalText = () => br.evaluate(`document.getElementById('modal-content').innerText.replace(/\\s+/g,' ')`);
  t('a portfolio’s project says where it came from', /Rollout.*through a shared portfolio/.test(await br.evaluate(`document.getElementById('proj-main').innerText.replace(/\\s+/g,' ')`)));
  await br.evaluate(`_openSharedProjectView(D._sharedProjects.findIndex(p=>p.id==='P1'))`); await wait(400);
  let m = await modalText();
  t('the shared project lists its tasks and notes', /Tasks 2 open of 3/i.test(m) && /Draft the brief/.test(m) && /Book the venue/.test(m) && /Linked one/.test(m) && /Notes 1/i.test(m) && /Kickoff notes/.test(m) && /👁 view/.test(m), m);
  t('but not subtasks, other projects, or what is assigned to me directly', !/A subtask|Other project|Mine directly/.test(m), m);
  // -340: and its PM workspace records, read-only (the server sends a summary).
  const pmShot = async (name) => { if (!shots) return; await br.evaluate(`try{closeDigest()}catch(_){};try{D.prefs.workspace=Object.assign(D.prefs.workspace||{},{onboarded:true});closeSetupWizard()}catch(_){};document.querySelectorAll('#lu-wiz-ov').forEach(e=>e.remove());document.querySelectorAll('.toast,#lu-toasts').forEach(e=>e.remove());(document.querySelector('#modal-content .lu-spm')||{scrollIntoView(){}}).scrollIntoView({block:'center'})`); await wait(500); writeFileSync(join(shots, name), Buffer.from((await br.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  await br.evaluate(`window.__sharedPm={ok:true,groups:[
    {kind:'risk',label:'Risks',items:[{id:1,title:'Vendor slips',status:'open',no:'R-1',fields:[{l:'Owner',v:'Pat Lee',t:'person'},{l:'Trigger date',v:'2026-12-20',t:'date'}]}]},
    {kind:'budgetline',label:'Budget',items:[{id:2,title:'Labour',status:null,no:null,fields:[{l:'Amount',v:12000,t:'money'},{l:'Reserve',v:true,t:'bool'}]}]},
    {kind:'raci',label:'RACI',items:[{id:3,title:'Design <b>x</b>',status:null,no:null,fields:[{l:'Responsible',v:'Pat Lee',t:'text'}]}]}]};
    _openSharedProjectView(D._sharedProjects.findIndex(p=>p.id==='P1'))`); await wait(600);
  m = await modalText();
  t('the shared project shows its PM records, grouped', /Project management 3 items · view only/i.test(m) && /Risks 1/.test(m) && /Budget 1/.test(m) && /RACI 1/.test(m), m);
  const ask = await br.evaluate('window.__pmAsk||""');
  t('asking the owner’s server for that project', /"ownerUserId":42/.test(ask) && /"projectId":"P1"/.test(ask), ask);
  await br.evaluate(`document.querySelectorAll('#modal-content .lu-spm-g').forEach(d=>d.open=true)`); await wait(200);
  m = await modalText();
  t('each record opens to its fields: number, people by name, money, dates', /R-1 Vendor slips open/.test(m) && /Owner Pat Lee/.test(m) && /Amount \$12,000/.test(m) && /Reserve Yes/.test(m) && /Dec 20, 2026/.test(m), m);
  t('and text from the record is shown as text', /Design <b>x<\/b>/.test(m) && await br.evaluate(`![...document.querySelectorAll('#modal-content .lu-spm-t b')].some(b=>b.textContent==='x')`), m);
  await pmShot('shared-project-pm.png');
  await br.evaluate(`window.__sharedPm=null;_openSharedProjectView(D._sharedProjects.findIndex(p=>p.id==='P1'))`); await wait(600);
  t('if they can’t be loaded it says so', /Project management could not load/i.test(await modalText()), await modalText());
  await br.evaluate(`window.__sharedPm={ok:true,groups:[]};D._sharedPrograms=[{id:'G1',name:'Portfolio',status:'Active',_sharedFromUserId:42,assignees:[44],_idx:0}];_openSharedProgramView(0)`); await wait(600);
  const ask2 = await br.evaluate('window.__pmAsk||""');
  t('a shared program asks for its own records too', /Project management none yet/i.test(await modalText()) && /"programId":"G1"/.test(ask2), [await modalText(), ask2]);
  // -342: and change them — Edit opens a form from what the server allows; Save sends only what changed.
  await br.evaluate(`window.__sharedPm={ok:true,people:[{key:'p:7',name:'Dana Client'},{key:'u:41',name:'Jordan Owner'},{key:'u:44',name:'Robin'}],groups:[
    {kind:'delegation',label:'Delegated work',items:[{id:9,title:'Collect quotes',status:'waiting',no:null,fields:[]}]},
    {kind:'risk',label:'Risks',edit:[{k:'title',l:'Title',t:'text'},{k:'status',l:'Status',t:'choice',options:[{v:'open',l:'open'},{v:'monitoring',l:'monitoring'},{v:'closed',l:'closed'}]},
      {k:'probability',l:'Probability (1–5)',t:'num',min:1,max:5},{k:'owner',l:'Owner',t:'person'},{k:'mitigation',l:'Mitigation',t:'long'},{k:'triggerDate',l:'Trigger date',t:'date'},{k:'escalated',l:'Escalated',t:'bool'}],
      items:[{id:1,title:'Vendor slips',status:'open',no:'R-1',rev:2,vals:{title:'Vendor slips',status:'open',probability:4,owner:'p:7',mitigation:'Second vendor',triggerDate:'2026-12-20'},fields:[{l:'Owner',v:'Dana Client',t:'person'}]}]}]};
    window.__pmSaveRes=undefined;D._sharedPrograms=[];_openSharedProjectView(D._sharedProjects.findIndex(p=>p.id==='P1'))`); await wait(600);
  m = await modalText();
  t('the header no longer says view only, but a kind that stays the owner’s does', /Project management 2 items(?! · view only)/i.test(m) && /Delegated work 1 · view only/.test(m) && !/Risks 1 · view only/.test(m), m);
  t('only the records that may change have an Edit button', await br.evaluate(`document.querySelectorAll('#modal-content .lu-spm-ed').length`) === 1);
  await br.evaluate(`document.querySelector('#modal-content .lu-spm-ed').click()`); await wait(300);
  const form = await br.evaluate(`(()=>{const f=document.querySelector('#modal-content .lu-spm-form');const q=s=>f.querySelector('[id$="-f-'+s+'"]');return JSON.stringify({open:!!f,title:q('title').value,status:q('status').value,prob:q('probability').value,owner:q('owner').value,ownerOpts:[...q('owner').options].map(o=>o.text),mit:q('mitigation').value,date:q('triggerDate').value,esc:q('escalated').checked,focus:document.activeElement===q('title')});})()`).then(JSON.parse);
  t('Edit opens a form filled with the record’s values, people by name', form.open && form.title === 'Vendor slips' && form.status === 'open' && form.prob === '4' && form.owner === 'p:7' && form.ownerOpts.join() === '— nobody,Dana Client,Jordan Owner,Robin' && form.mit === 'Second vendor' && form.date === '2026-12-20' && !form.esc && form.focus, form);
  await br.evaluate(`(()=>{const f=document.querySelector('#modal-content .lu-spm-form');const q=s=>f.querySelector('[id$="-f-'+s+'"]');q('status').value='monitoring';q('mitigation').value='Third vendor lined up';q('owner').value='u:44';q('escalated').checked=true;window.__calls=[];window.__pmLoads=0;f.querySelector('.btn-p').click();})()`); await wait(600);
  const sv = await br.evaluate(`(window.__calls.find(c=>c[0]==='pm.sharedRecordUpdate')||[])[1]||null`);
  t('Save sends only the changed fields, with the version it started from', sv && sv.ownerUserId === 42 && sv.id === 1 && sv.baseRev === 2 && JSON.stringify(sv.values) === JSON.stringify({ status: 'monitoring', owner: 'u:44', mitigation: 'Third vendor lined up', escalated: true }), sv);
  t('and then shows the saved records again', await br.evaluate('window.__pmLoads') === 1 && !(await br.evaluate(`!!document.querySelector('#modal-content .lu-spm-form')`)) && /Saved to Casey Vale’s project/.test(await br.evaluate('document.body.innerText')));
  await br.evaluate(`window.__calls=[];document.querySelector('#modal-content .lu-spm-ed').click()`); await wait(200);
  await br.evaluate(`document.querySelector('#modal-content .lu-spm-form .btn-p').click()`); await wait(300);
  t('saving with nothing changed sends nothing', !(await br.evaluate(`window.__calls.some(c=>c[0]==='pm.sharedRecordUpdate')`)) && !(await br.evaluate(`!!document.querySelector('#modal-content .lu-spm-form')`)));
  await br.evaluate(`document.querySelector('#modal-content .lu-spm-ed').click()`); await wait(200);
  await br.evaluate(`(()=>{const f=document.querySelector('#modal-content .lu-spm-form');f.querySelector('[id$="-f-title"]').value='  ';f.querySelector('.btn-p').click();})()`); await wait(200);
  t('an empty title is stopped in the form', /A title is needed/.test(await br.evaluate(`document.querySelector('#modal-content .lu-spm-err').textContent`)));
  await br.evaluate(`(()=>{window.__pmSaveRes=null;const f=document.querySelector('#modal-content .lu-spm-form');f.querySelector('[id$="-f-title"]').value='Vendor slips badly';f.querySelector('.btn-p').click();})()`); await wait(400);
  t('a failed save keeps the form and says so', !!(await br.evaluate(`document.querySelector('#modal-content .lu-spm-err').textContent`)) && await br.evaluate(`document.querySelector('#modal-content [id$="-f-title"]').value`) === 'Vendor slips badly');
  await pmShot('shared-pm-edit.png');
  await br.evaluate(`(()=>{window.__pmSaveRes={ok:false,conflict:true};window.__pmLoads=0;document.querySelectorAll('.toast,#lu-toasts').forEach(e=>e.remove());document.querySelector('#modal-content .lu-spm-form .btn-p').click();})()`); await wait(600);
  t('if someone saved it meanwhile, it reloads their version and says so', await br.evaluate('window.__pmLoads') === 1 && /Changed since you opened it/.test(await br.evaluate('document.body.innerText')) && !(await br.evaluate(`!!document.querySelector('#modal-content .lu-spm-form')`)));
  await br.evaluate(`document.querySelector('#modal-content .lu-spm-ed').click()`); await wait(200);
  await br.evaluate(`[...document.querySelectorAll('#modal-content .lu-spm-form .btn')].find(b=>b.textContent==='Cancel').click()`); await wait(200);
  t('Cancel closes the form', !(await br.evaluate(`!!document.querySelector('#modal-content .lu-spm-form')`)) && /Owner Dana Client/.test(await modalText()));
  await br.evaluate(`window.__pmSaveRes=undefined`);
  await br.evaluate(`D._sharedPrograms=[];_openSharedProjectView(D._sharedProjects.findIndex(p=>p.id==='P1'))`); await wait(400);
  if (shots) { await br.evaluate(`try{closeDigest()}catch(_){};try{D.prefs.workspace=Object.assign(D.prefs.workspace||{},{onboarded:true});closeSetupWizard()}catch(_){};document.querySelectorAll('#lu-wiz-ov').forEach(e=>e.remove());document.querySelectorAll('.toast,#lu-toasts').forEach(e=>e.remove())`); await wait(500); writeFileSync(join(shots, 'shared-project.png'), Buffer.from((await br.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
  await br.evaluate(`[...document.querySelectorAll('#modal-content .lu-spc-row')].find(b=>b.innerText.includes('Draft the brief')).click()`); await wait(400);
  t('a task in it opens, naming the project', await br.evaluate(`document.getElementById('st-title').value`) === 'Draft the brief' && /📁 Launch plan/.test(await modalText()), await modalText());
  await br.evaluate(`_openSharedProjectView(D._sharedProjects.findIndex(p=>p.id==='P1'))`); await wait(300);
  await br.evaluate(`[...document.querySelectorAll('#modal-content .lu-spc-row')].find(b=>b.innerText.includes('Kickoff notes')).click()`); await wait(400);
  m = await modalText();
  t('a note in it opens, saying it is shared through the project', /Kickoff notes/.test(await br.evaluate(`document.getElementById('snt-title').value`)) && /through the project 📁 Launch plan/.test(m) && !/Primary Responsible/.test(m), m);
  await br.evaluate(`_saveSharedNote(D._sharedNotes.findIndex(n=>n.id==='n1'))`); await wait(400);
  const np = await br.evaluate(`(window.__calls.filter(c=>c[0]==='appData.updateSharedNote').pop()||[])[1]||null`);
  t('and saving it does not try to change who it is assigned to', np && np.noteId === 'n1' && !('assignees' in np.patch), np);
  await br.evaluate(`document.getElementById('modal-capture').classList.remove('show');nav('tasks')`); await wait(700);
  const sec = await br.evaluate(`(document.getElementById('shared-tasks-section')||{}).innerText||''`);
  t('the task list groups a shared project’s open tasks under its name', /Mine directly[\s\S]*📁 Launch plan · shared project · 2[\s\S]*Draft the brief/.test(sec) && /📁 Rollout · shared project · 1/.test(sec), sec);
  // -344: a cluster shared with me brings its projects and the tasks filed in it.
  await br.evaluate(`(()=>{
    window.__sharedCl=[{id:7,name:'Ops area',icon:'⚙',color:'#10b981',projectIds:['P1','P3','P9'],assignees:[44],assigneeNames:['Robin'],primaryAssigneeId:44,_sharedFromUserId:42}];
    window.__sharedProj=window.__sharedProj.concat([{id:'P3',name:'Infra',status:'Active',_sharedFromUserId:42,_viaCluster:'7'}]);
    window.__shared=window.__shared.concat([{id:'cf1',title:'Filed task',priority:'Low',status:'Not Started',clusterId:7,_sharedFromUserId:42,_viaCluster:'7'},
      {id:'cf2',title:'Filed subtask',priority:'Low',status:'Not Started',parentTaskId:'cf1',_sharedFromUserId:42,_viaCluster:'7'}]);
    window.__calls=[];return Promise.all([_loadSharedClusters(),_loadSharedProjects(),_loadSharedTasks()]).then(()=>nav('clusters'));})()`); await wait(700);
  const clSec = await br.evaluate(`(document.getElementById('lu-shared-clusters')||{}).innerText||''`);
  t('Clusters shows a teammate’s shared cluster with what is in it', /Shared with you\s*1/.test(clSec) && /Ops area/.test(clSec) && /3 projects · 4 tasks · from Casey Vale/.test(clSec), clSec);
  if (shots) { await br.evaluate(`try{closeDigest()}catch(_){};document.querySelectorAll('.toast,#lu-toasts,#lu-wiz-ov').forEach(e=>e.remove());document.getElementById('lu-shared-clusters').scrollIntoView({block:'center'})`); await wait(400); writeFileSync(join(shots, 'shared-cluster-section.png'), Buffer.from((await br.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
  await br.evaluate(`document.querySelector('#lu-shared-clusters .lu-scl-card').click()`); await wait(400);
  m = await modalText();
  t('opening it lists its projects and the tasks filed in it — not subtasks', /SHARED CLUSTER owned by Casey Vale/i.test(m) && /Projects 2/i.test(m) && /Launch plan.*2 open of 3 tasks/.test(m) && /Infra.*no tasks/.test(m) && /1 more project is still loading/.test(m) && /Tasks filed in the cluster 1/i.test(m) && /Filed task/.test(m) && !/Filed subtask|Mine directly|Rollout/.test(m), m);
  if (shots) { await br.evaluate(`document.querySelectorAll('.toast,#lu-toasts').forEach(e=>e.remove())`); await wait(200); writeFileSync(join(shots, 'shared-cluster-view.png'), Buffer.from((await br.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
  await br.evaluate(`document.getElementById('scl-name').value='  ';_saveSharedCluster(0)`); await wait(200);
  t('a cluster without a name is not saved', !(await br.evaluate(`window.__calls.some(c=>c[0]==='appData.updateSharedCluster')`)));
  await br.evaluate(`document.getElementById('scl-name').value='Ops & infra';document.querySelector('#modal-content .btn-p').click()`); await wait(500);
  const cp = await br.evaluate(`(window.__calls.find(c=>c[0]==='appData.updateSharedCluster')||[])[1]||null`);
  t('Save sends the new name and who it is shared with, to the owner', cp && cp.ownerUserId === 42 && cp.clusterId === 7 && cp.patch.name === 'Ops & infra' && JSON.stringify(cp.patch.assignees) === '[44]' && !('projectIds' in cp.patch), cp);
  await br.evaluate(`_openSharedClusterView(0)`); await wait(300);
  await br.evaluate(`[...document.querySelectorAll('#modal-content .lu-spc-row')].find(b=>b.innerText.includes('Infra')).click()`); await wait(400);
  t('a project in it opens, saying it came through the cluster', /Infra/.test(await br.evaluate(`document.getElementById('sp-name').value`)) && /through the shared cluster/.test(await modalText()), await modalText());
  await br.evaluate(`document.getElementById('modal-capture').classList.remove('show');nav('tasks')`); await wait(700);
  const tsec = await br.evaluate(`(document.getElementById('shared-tasks-section')||{}).innerText||''`);
  t('the task list groups the tasks filed in a shared cluster under its name', /⚙ Ops (area|& infra) · shared cluster · 1[\s\S]*Filed task/.test(tsec), tsec);
  // the owner's side: the cluster editor can share it, and the card says so
  const clOwn = await br.evaluate(`(()=>{const keep=D.clusters;D.clusters=[{id:91,name:'Home base',icon:'🏠',color:'#3B82F6',projectIds:[]}];
    openClusterModal(91);const field=!!document.getElementById('cl-ma-ma');_maState['cl-ma']={list:[{userId:42,name:'Casey Vale',primary:true}]};saveCluster(91);
    const c=Object.assign({},D.clusters[0]);nav('clusters');const chip=(document.querySelector('#clusters-main .lu-cl-shared')||{}).textContent||'';D.clusters=keep;return JSON.stringify({field,c,chip});})()`).then(JSON.parse);
  t('the owner shares a cluster from its editor, and its card says so', clOwn.field && JSON.stringify(clOwn.c.assignees) === '[42]' && clOwn.c.primaryAssigneeId === 42 && clOwn.c.name === 'Home base' && /Shared with 1/.test(clOwn.chip), clOwn);
  // -345: something newly shared with me shows as a toast and in the bell; the first run is old news.
  const ME = await br.evaluate('D.creds.userId'), OTHER = ME === 41 ? 44 : 41;
  await br.evaluate(`document.getElementById('modal-capture').classList.remove('show');document.querySelectorAll('.toast,#lu-toasts').forEach(e=>e.remove());localStorage.removeItem('lu_share_seen:${ME}');
    window.__sharedProg=[];window.__sharedProj=[{id:'P5',name:'Old one',assignees:[${ME}],_sharedFromUserId:42}];window.__sharedCl=[]`);
  const loadAll = () => br.evaluate(`Promise.all([_loadSharedProjects(),_loadSharedPrograms(),_loadSharedClusters()]).then(()=>1)`);
  await loadAll(); await wait(300);
  let sh = await br.evaluate(`({seen:JSON.parse(localStorage.getItem('lu_share_seen:${ME}')||'null'),bell:buildNotifs().filter(n=>/^sh-/.test(n.id)).map(n=>n.id),toast:/Shared with you/.test(document.body.innerText)})`);
  t('the first time, what is already shared is recorded as old news', sh.seen && sh.seen['project:42:P5'] === 0 && !sh.bell.length && !sh.toast, sh);
  await br.evaluate(`window.__sharedCl=[{id:8,name:'Fresh <cl>',icon:'🌱',projectIds:[],assignees:[${ME}],_sharedFromUserId:42},{id:9,name:'Not mine',projectIds:[],assignees:[${OTHER}],_sharedFromUserId:42}];
    window.__sharedProj=window.__sharedProj.concat([{id:'P6',name:'Delegated',assignees:[${ME}],_delegated:true,_sharedFromUserId:${ME}}])`);
  await loadAll(); await wait(400);
  sh = await br.evaluate(`({bell:buildNotifs().filter(n=>/^sh-/.test(n.id)).map(n=>[n.id,n.body,n.time]),page:document.body.innerText,html:document.body.innerHTML.includes('Fresh <cl>')})`);
  t('a cluster newly shared with me shows a toast', /👥 Shared with you/.test(sh.page) && sh.page.includes('Casey Vale shared the cluster “Fresh <cl>” with you') && !sh.html, sh.page.slice(0, 300));
  t('and one entry in the bell — not for items that do not name me or that I delegated', JSON.stringify(sh.bell) === JSON.stringify([['sh-cluster:42:8', 'Casey Vale shared the cluster “Fresh <cl>” with you', 'Just now']]), sh.bell);
  await br.evaluate(`document.querySelectorAll('.toast,#lu-toasts').forEach(e=>e.remove());toggleNotifPanel()`); await wait(300);
  const bellTxt = await br.evaluate(`document.getElementById('notif-list').innerText`);
  t('the bell lists it', /Shared with you[\s\S]*Fresh <cl>[\s\S]*Just now/.test(bellTxt), bellTxt.slice(0, 200));
  if (shots) { await wait(300); writeFileSync(join(shots, 'share-bell.png'), Buffer.from((await br.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
  await br.evaluate(`_runNotif('sh-cluster:42:8')`); await wait(500);
  t('clicking it opens the cluster', /SHARED CLUSTER owned by Casey Vale/i.test(await modalText()) && /Fresh <cl>/.test(await br.evaluate(`document.getElementById('scl-name').value`)), await modalText());
  await br.evaluate(`document.getElementById('modal-capture').classList.remove('show');_shareDeepLink={kind:'project',o:42,id:'P5'};_shareNoticeCheck()`); await wait(400);
  t('the link in the email opens the item', /Old one/.test(await br.evaluate(`(document.getElementById('sp-name')||{}).value||''`)));
  await br.evaluate(`document.getElementById('modal-capture').classList.remove('show');_shareDeepLink={kind:'cluster',o:42,id:'99'};_shareNoticeCheck()`); await wait(300);
  t('a link to something no longer shared says so', /isn’t shared with you any more/.test(await br.evaluate('document.body.innerText')));
  await br.evaluate(`window.__sharedCl=window.__sharedCl.slice(1)`); await loadAll(); await wait(200);
  t('unshared, it leaves the bell', !(await br.evaluate(`buildNotifs().some(n=>/^sh-/.test(n.id))`)));
  const prefs = await br.evaluate(`(()=>{const a=document.createElement('div');a.className='tog on';_shareNotifPref('shareEmails',a);const b=document.createElement('div');b.className='tog on';_shareNotifPref('shareAlerts',b);
    window.__sharedCl=[{id:10,name:'Later',projectIds:[],assignees:[${ME}],_sharedFromUserId:42}];return _loadSharedClusters().then(()=>{const r={emails:D.prefs.notifications.shareEmails,alerts:D.prefs.notifications.shareAlerts,bell:buildNotifs().some(n=>/^sh-/.test(n.id)),off:!a.classList.contains('on')};
    D.prefs.notifications.shareEmails=D.prefs.notifications.shareAlerts=true;return JSON.stringify(r);});})()`).then(JSON.parse);
  t('the two switches in Settings turn the email and the alerts off', prefs.emails === false && prefs.alerts === false && !prefs.bell && prefs.off, prefs);
  await br.evaluate(`document.getElementById('notif-panel').style.display='none';document.querySelectorAll('.toast,#lu-toasts').forEach(e=>e.remove());window.__sharedProg=null;D._sharedPrograms=[]`);
  await br.evaluate(`D._sharedClusters=[];window.__sharedCl=null;document.getElementById('modal-capture').classList.remove('show')`);
  await br.evaluate(`D._sharedTasks=[];D._sharedNotes=[];D._sharedProjects=[];window.__shared=window.__sharedNotes=window.__sharedProj=null`);

  // -338: the emailed reset link (/?reset_token=…) left the teammate on "Restoring session…" for good:
  // the new-password box sits inside a wrapper that starts hidden, and nothing unhid it.
  for (const remembered of [false, true]) {
    await br.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script });
    await br.loadApp(srv.origin + '/robots.txt').catch(() => {});
    await br.evaluate(`localStorage.clear();${remembered ? `localStorage.setItem('lu_session',JSON.stringify({memberId:44,expires:Date.now()+864e5}))` : ''}`);
    script = (await br.send('Page.addScriptToEvaluateOnNewDocument', { source: standIn(44) })).identifier;
    await br.loadApp(srv.origin + '/?reset_token=tok338');
    await wait(600);
    const seen = (id) => `(e=>!!e&&e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility!=='hidden')(document.getElementById('${id}'))`;
    const r = await br.evaluate(`({spinner:${seen('login-session-check')},box:${seen('login-box-reset')},pw:${seen('reset-password')},signin:${seen('login-box-signin')}})`);
    const who = remembered ? ' (browser remembers a sign-in)' : '';
    t('a reset link shows the new-password form' + who, !r.spinner && r.box && r.pw && !r.signin, r);
    if (!remembered) await shot('reset-link.png');
    await br.evaluate(`document.getElementById('reset-password').value=document.getElementById('reset-confirm').value='new-pass-338';attemptResetPassword()`); await wait(500);
    const c = await br.evaluate(`(window.__calls.find(c=>c[0]==='emailAuth.resetPassword')||[])[1]||null`);
    t('and saving sends the token' + who, c && c.token === 'tok338' && c.newPassword === 'new-pass-338' && /Password updated/.test(await br.evaluate(`document.getElementById('reset-success').textContent`)), c);
  }
} finally { await br.close(); srv.close(); }
console.log(failed ? `\nteam check: ${failed} failed` : '\nteam check OK');
process.exit(failed ? 1 : 0);
