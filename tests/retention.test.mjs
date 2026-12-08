import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,existsSync,utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {openDatabase} from '../src/database.mjs';
import {initRetentionSchema,lapseSweep,lapseSchedule,accessEndedAt,retentionView,orphanSweep,retentionEmail} from '../src/retention.mjs';

const DAY=86400000,GB=1024**3;
function fixture(t){const dir=mkdtempSync(path.join(tmpdir(),'replotre-retention-')),db=openDatabase(path.join(dir,'t.sqlite'));initRetentionSchema(db);
 db.prepare('INSERT INTO users VALUES(?,?,?,?,?)').run('u','u@example.test','s','h',1);
 db.prepare('INSERT INTO projects VALUES(?,?,?,?,?,?,?)').run('p','u','P','{"clips":[],"texts":[]}',1,1,1);
 const asset=(id,held,size=1000)=>db.prepare('INSERT INTO assets(id,project_id,user_id,name,kind,mime,size,stored_name,duration,width,height,created_at,held) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,'p','u',id+'.mp4','video','video/mp4',size,`assets/p/${id}.mp4`,3,0,0,1,held);
 db.prepare("INSERT INTO renders(id,project_id,user_id,status,resolution,stored_name,created_at,updated_at) VALUES('r','p','u','completed',720,'renders/r.mp4',1,1)").run();
 t.after(()=>{try{db.close()}catch{}rmSync(dir,{recursive:true,force:true})});return {db,dir,asset};
}
const run=(db,t,{paid=false,send}={})=>{const removed=[],mail=[];return lapseSweep({db,t,subscribed:()=>paid,subscriptionRow:()=>({status:'canceled',updated_at:1000}),remove:async n=>{removed.push(n)},send:send===false?null:async m=>{mail.push(m)},origin:'https://replotre.com'}).then(r=>({...r,removed,mail}))};

test('after a plan ends, files go in order of how cheap they are to bring back',async t=>{
 const {db,asset}=fixture(t);asset('dev',1);asset('only',0);const t0=1000;
 let r=await run(db,t0+60000);
 assert.deepEqual(r.removed,['renders/r.mp4'],'exports go at once: they can be rendered again');
 assert.equal(r.mail.length,1);assert.match(r.mail[0].subject,/plan has ended/);assert.match(r.mail[0].text,/footage until/);
 r=await run(db,t0+6*DAY);assert.deepEqual(r.removed,[]);assert.equal(r.mail.length,0,'no repeat email');
 r=await run(db,t0+7*DAY+1);assert.deepEqual(r.removed,['assets/p/dev.mp4'],'device-held media after 7 days');
 r=await run(db,t0+27*DAY+1);assert.match(r.mail[0]?.subject||'',/will be removed on/,'reminder 3 days before');
 r=await run(db,t0+30*DAY+1);assert.deepEqual(r.removed,['assets/p/only.mp4']);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM assets WHERE evicted=0').get().n,0);
 assert.ok(db.prepare('SELECT 1 FROM projects WHERE id=?').get('p'),'projects always stay');
 assert.equal(retentionView(db,'u').mediaUntil,null);
});

test('the clock starts when access ended, large accounts go sooner, and resubscribing stops everything',async t=>{
 const {db,asset}=fixture(t);asset('big',0,30*GB);
 assert.equal(accessEndedAt({status:'active',current_period_end:5000},10*DAY),5000+3*DAY,'period end plus payment grace');
 assert.equal(accessEndedAt({status:'canceled',updated_at:7000},10*DAY),7000);
 assert.equal(lapseSchedule(0,30*GB).onlyDays,14);assert.equal(lapseSchedule(0,GB).onlyDays,30);
 await run(db,2000);assert.equal(retentionView(db,'u').mediaUntil,1000+14*DAY);
 const back=await run(db,3*DAY,{paid:true});assert.equal(back.resumed,1);assert.deepEqual(back.removed,[]);
 assert.equal(retentionView(db,'u'),null);assert.equal(db.prepare('SELECT evicted FROM assets').get().evicted,0);
});

test('without email configured deletion still happens on schedule',async t=>{
 const {db,asset}=fixture(t);asset('only',0);await run(db,2000,{send:false});const r=await run(db,1000+30*DAY+1,{send:false});assert.deepEqual(r.removed,['assets/p/only.mp4']);
 assert.match(retentionEmail('warn',{until:0}).html,/Choose a plan/);
});

test('orphan sweep removes unreferenced day-old files and leaves live or fresh ones',async t=>{
 const {db,dir,asset}=fixture(t);asset('live',1);mkdirSync(path.join(dir,'assets/p'),{recursive:true});mkdirSync(path.join(dir,'renders'),{recursive:true});
 const f=n=>path.join(dir,n),old=(Date.now()-2*DAY)/1000;
 for(const n of ['assets/p/live.mp4','assets/p/ghost.mp4','assets/p/x.mp4.part','renders/r.mp4','renders/gone.mp4'])writeFileSync(f(n),'x');
 for(const n of ['assets/p/live.mp4','assets/p/ghost.mp4','assets/p/x.mp4.part','renders/r.mp4','renders/gone.mp4'])utimesSync(f(n),old,old);
 writeFileSync(f('assets/p/fresh.mp4'),'x');
 const keys=[{key:'assets/p/live.mp4',modified:0},{key:'assets/p/lost.mp4',modified:0},{key:'renders/new.mp4',modified:Date.now()}],deleted=[];
 const store={remote:true,async *list(prefix){for(const k of keys)if(k.key.startsWith(prefix))yield k},s3:async(m,k)=>{deleted.push(k)}};
 const r=await orphanSweep({db,dataDir:dir,store});
 assert.deepEqual([existsSync(f('assets/p/live.mp4')),existsSync(f('renders/r.mp4')),existsSync(f('assets/p/fresh.mp4'))],[true,true,true]);
 assert.deepEqual([existsSync(f('assets/p/ghost.mp4')),existsSync(f('assets/p/x.mp4.part')),existsSync(f('renders/gone.mp4'))],[false,false,false]);
 assert.deepEqual(deleted,['assets/p/lost.mp4']);assert.deepEqual(r,{local:3,remote:1});
});
