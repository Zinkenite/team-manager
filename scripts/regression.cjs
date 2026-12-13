const fs = require('node:fs');
const ts = require('typescript');
const assert = require('node:assert/strict');
const storage = new Map(), writes = [], alerts = [];
const localStorage = {getItem: k=>storage.get(k), setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
function moduleFrom(path, deps) {
  const js = ts.transpileModule(fs.readFileSync(path,'utf8').replaceAll('import.meta.env.', 'env.'), {
    compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS}
  }).outputText;
  const exports = {};
  new Function('exports','require','localStorage','env','window',js)(exports,()=>deps,localStorage,{},new EventTarget());
  return exports;
}
{
const { creditedEntries, daySeconds } = moduleFrom('src/lib/format.ts',{});
const start = new Date(2026,1,1,23,55,0);
const row = { id:'1', userId:'a', startedAt:start.toISOString(), durationSeconds:1200 };
const second = { ...row, id:'2', startedAt:new Date(+start+300000).toISOString(),durationSeconds:600 };
const credit = creditedEntries([row,second],0,+start+2000000);
assert.equal(credit.length,1);
assert.equal(credit[0].durationSeconds,1200);
assert.equal(daySeconds(credit[0],start),300);
assert.equal(daySeconds(credit[0],new Date(2026,1,2)),900);
assert.equal(creditedEntries([row, {...second,userId:'b'}],0,+start+2000000).length,2);
assert.equal(creditedEntries([row],+start+200000,+start+600000)[0].durationSeconds,400);
const big=Array.from({length:1550},(_,i)=>({...row,id:String(i),startedAt:new Date(+start+i*1200000).toISOString()}));
assert.equal(creditedEntries(big,0,Infinity).length,1550);
console.log('PASS: overlap accounting, midnight split, independent members and 1,550 sessions');
}
{
const app=fs.readFileSync('src/App.tsx','utf8');
const section=app.slice(app.indexOf('  const now = Date.now();',app.indexOf('  // Tracker events tick')),app.indexOf('  const isReadyWorkspace'));
const js=ts.transpileModule(section,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const now=Date.now();
let clock=now;
const stamp=secs=>new Date(now+secs*1000).toISOString();
const teammate={userId:'bob',displayName:'Bob',appName:'godot',state:'tracking',updatedAt:stamp(0),sessionStartedAt:stamp(-100)};
const config={useMemo:f=>f(),settings:{userId:'alice'},completedEntries:[],livePresence:[teammate],status:{},sessions:[],currentUserName:'Alice',manualActive:false,manualElapsedSeconds:0,manualOwner:{current:null}};
const compute=new Function(...Object.keys(config),js+';return mergedTeamEntries;');
const get=()=>compute(...Object.values(config));
const originalNow=Date.now;Date.now=()=>clock;
assert.equal(get()[0].durationSeconds,100);
clock+=1000;
assert.equal(get()[0].durationSeconds,101);
teammate.state='inactive';assert.equal(get()[0].durationSeconds,100);
teammate.state='tracking';teammate.appName='manual';
assert.equal(get()[0].source,'manual');
config.completedEntries=[{appName:'manual',userId:'bob',startedAt:stamp(-100),endedAt:stamp(1),durationSeconds:101}];
assert.equal(get().length,1);assert.equal(get()[0].live,undefined);
config.completedEntries=[];clock+=65000;assert.equal(get().length,0);
console.log('PASS: live elapsed time, held session, manual, completion deduplication and heartbeat expiry');
Date.now=originalNow;
}
{
const app=fs.readFileSync('src/App.tsx','utf8');
const section=app.slice(app.indexOf('      const teamFilter ='),app.indexOf('        .subscribe((status, err)'));
const js=ts.transpileModule(section,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const db=moduleFrom('src/lib/supabase.ts',{});
const helpers=moduleFrom('src/lib/teamSync.ts',db);
const listeners={}, rows={};
let connected=true;
const mocks={
  ...db,...helpers, teamId:'team',userId:'alice', client:{channel:()=>({on(_,filter,handler){listeners[filter.table]=handler;return this}})},
  current:()=>connected,refresh:()=>{},touch:()=>{},outbox:{overlay:(_,rows)=>rows},
  settingsRef:{current:{}},isRecentLocalMutation:()=>true,channel:null
};
for(const name of ['LivePresence','ChatMessages','Tasks','CloudTimeEntries','Boards','Bugs','Feedback']){
  mocks['set'+name]=fn=>{rows[name]=fn(rows[name]||[])};
}
new Function(...Object.keys(mocks),js)(...Object.values(mocks));
function emit(table,id,data,eventType='INSERT'){
  const row={team_id:'team',id,...data};
  listeners[table]({eventType,new:eventType==='DELETE'?{}:row,old:{id}});
}
emit('tasks','1',{status:'todo'});
emit('tasks','1',{status:'done'},'UPDATE');
assert.equal(rows.Tasks.length,1);assert.equal(rows.Tasks[0].status,'done');
emit('tasks','1',{status:'wrong',team_id:'other'},'UPDATE');
assert.equal(rows.Tasks[0].status,'done');
emit('chat_messages','m',{user_id:'alice',body:'ok'});
emit('chat_messages','m',{user_id:'alice',body:'edited'},'UPDATE');
assert.equal(rows.ChatMessages[0].body,'edited');
emit('chat_messages','m',{},'DELETE');assert.equal(rows.ChatMessages.length,0);
emit('live_presence','p',{user_id:'bob',state:'tracking',session_started_at:'2026-02-01'});
assert.equal(rows.LivePresence[0].sessionStartedAt,'2026-02-01');
emit('time_entries','s',{user_id:'bob',duration_seconds:123});
assert.equal(rows.CloudTimeEntries[0].durationSeconds,123);
emit('boards','b',{name:'test'});assert.equal(rows.Boards[0].name,'test');
emit('bugs','i',{title:'bug'});assert.equal(rows.Bugs[0].title,'bug');
emit('feedback_items','f',{title:'test'});assert.equal(rows.Feedback[0].title,'test');
connected=false;emit('tasks','1',{},'DELETE');assert.equal(rows.Tasks.length,1);
console.log('PASS: actual subscription callbacks for all seven data streams, move/edit/delete, foreign team and disposed events');
}
{
let online = false, reject = false, user = 'alice';
const client = {auth:{getSession:async()=>({data:{session:{user:{id:user}}}})},from(table){
  const q = {update(patch){writes.push(patch);return q},data:[{id:'a'}],select(){return q},eq(){return q},order(k,opts){assert.equal(opts.ascending,false);return q},
    or(filter){assert.ok(filter.includes('created_at.lt.'));return q},
    limit(n){return online ? {data:[{id:'2',body:'new'}, {id:'1',body:'old'}]} : {error:{message:'offline'}}},
    upsert(row,opts){
      if(!online) return {error:{message:'failed to fetch'}};
      if(reject){reject=false; return {error:{code:'23503',message:'missing reference'}}}
      if(table==='chat_messages') assert.equal(opts.ignoreDuplicates,true);
      writes.push(row);return {};
    }};
  return q;
}};
const db=moduleFrom('src/lib/supabase.ts',{createClient:()=>client});
const {TeamOutbox,mergeRow}=moduleFrom('src/lib/teamSync.ts',db);
const task=db.toStudioTask({id:'a',status:'todo'});
const make=team=>new TeamOutbox('url','key','alice',team,msg=>alerts.push(msg),()=>{});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  const q=make('team');
  q.start();
  q.enqueue({table:'tasks',value:task});
  await tick();
  q.enqueue({table:'tasks',value:{...task,status:'done'}});
  q.enqueue({table:'chat_messages',value:{id:'m',teamId:'team',userId:'alice',body:'chat'}});
  await assert.rejects(db.fetchCloudChatMessages('url','key','team'));
  q.stop();
  assert.equal(make('other').overlay('tasks',[]).length,0);
  const retry=make('team');
  assert.equal(retry.overlay('tasks',[])[0].status,'done');
  online=true; user='bob';retry.start();await tick();assert.equal(writes.length,0);
  user='alice';await retry.flush();
  assert.equal(writes.length,2);
  assert.equal(writes[0].status,'done');
  assert.equal(storage.size,0);
  reject=true;retry.enqueue({table:'tasks',value:task});
  retry.enqueue({table:'chat_messages',value:{id:'m2'}});
  await tick();assert.equal(writes.at(-1).id,'m2');retry.stop();
  const result=await db.fetchCloudChatMessages('url','key','team',200,{id:'cursor',createdAt:'2026-03-02'});
  assert.deepEqual(result.map(m=>m.id),['1','2']);
  const rows=mergeRow([task],task.id,{...task,status:'done'});
  assert.equal(rows.length,1);assert.equal(rows[0].status,'done');
  assert.equal(mergeRow(rows,'a').length,0);
  assert.equal(retry.failures.length,1);
  await db.pushCloudTask('url','key','team',{...task,status:'done'},task);
  assert.deepEqual(Object.keys(writes.at(-1)).sort(),['status','updated_at']);
  console.log('PASS: offline restore, edit coalescing, team/account isolation, retry, rejected writes, idempotent chat, pagination, merge/delete');
})().catch(err=>{console.error(err);process.exit(1)});
}
