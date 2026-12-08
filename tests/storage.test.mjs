import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,writeFile,readFile,rm,stat,mkdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {MediaStore,signedRequest,bucketConfig} from '../src/storage.mjs';
import {streamStored} from '../src/media.mjs';

// A tiny S3 stand-in: virtual-hosted style is not resolvable locally, so the store runs path-style here.
async function fakeS3(){
 const objects=new Map(),log=[];
 const server=http.createServer(async(req,res)=>{const chunks=[];for await(const c of req)chunks.push(c);const key=decodeURIComponent(new URL(req.url,'http://x').pathname.replace(/^\/media\//,''));
  log.push([req.method,key,req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=KEY/')&&req.headers['x-amz-content-sha256']==='UNSIGNED-PAYLOAD']);
  if(req.method==='PUT'){objects.set(key,Buffer.concat(chunks));res.end();return}
  if(req.method==='DELETE'){objects.delete(key);res.writeHead(204);res.end();return}
  const o=objects.get(key);if(!o){res.writeHead(404);res.end('NoSuchKey');return}
  const m=/bytes=(\d+)-(\d*)/.exec(req.headers.range||'');if(m){const a=+m[1],b=m[2]?+m[2]:o.length-1;res.writeHead(206,{'content-length':b-a+1,'content-range':`bytes ${a}-${b}/${o.length}`});res.end(o.subarray(a,b+1));return}
  res.writeHead(200,{'content-length':o.length});res.end(o)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));return {objects,log,server,url:`http://127.0.0.1:${server.address().port}`};
}

test('bucket config reads Railway variable names; nothing configured means local-only',()=>{
 const keep={...process.env};for(const k of ['BUCKET','ENDPOINT','ACCESS_KEY_ID','SECRET_ACCESS_KEY','REGION','S3_BUCKET'])delete process.env[k];
 assert.equal(bucketConfig(),null);
 Object.assign(process.env,{BUCKET:'b-1',ENDPOINT:'https://t3.storageapi.dev/',ACCESS_KEY_ID:'k',SECRET_ACCESS_KEY:'s'});
 assert.deepEqual(bucketConfig(),{bucket:'b-1',endpoint:'https://t3.storageapi.dev',region:'auto',key:'k',secret:'s',pathStyle:false});
 const r=signedRequest(bucketConfig(),'GET','assets/p/x y.mp4',{now:new Date('2026-12-08T00:00:00Z')});
 assert.equal(r.url,'https://b-1.t3.storageapi.dev/assets/p/x%20y.mp4','virtual-hosted style, key encoded');
 assert.match(r.headers.authorization,/^AWS4-HMAC-SHA256 Credential=k\/20261208\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
 for(const k of Object.keys(process.env))if(!(k in keep))delete process.env[k];Object.assign(process.env,keep);
});

test('media lives in the bucket; the volume is a bounded cache that never drops un-uploaded files',async t=>{
 const s3=await fakeS3(),dir=await mkdtemp(path.join(os.tmpdir(),'replotre-store-'));
 t.after(async()=>{s3.server.close();await rm(dir,{recursive:true,force:true})});
 const store=new MediaStore(dir,{cacheBytes:1500,reserveBytes:0});store.cfg={bucket:'media',endpoint:s3.url,region:'auto',key:'KEY',secret:'SECRET',pathStyle:true};
 const remote=new Set();store.isRemote=n=>remote.has(n);
 await mkdir(path.join(dir,'assets/p'),{recursive:true});
 for(const n of ['a','b','c'])await writeFile(path.join(dir,`assets/p/${n}.mp4`),Buffer.alloc(1000,n));
 assert.equal(await store.upload('assets/p/a.mp4','video/mp4'),true);remote.add('assets/p/a.mp4');
 assert.equal(s3.objects.get('assets/p/a.mp4').length,1000);assert.ok(s3.log.every(l=>l[2]),'every request is SigV4-signed');
 // a and b are old, c was just used; only a is in the bucket, so only a may be evicted
 const {utimes}=await import('node:fs/promises');await utimes(path.join(dir,'assets/p/a.mp4'),1,1);await utimes(path.join(dir,'assets/p/b.mp4'),2,2);
 await store.evict();
 await assert.rejects(stat(path.join(dir,'assets/p/a.mp4')),'uploaded copy evicted');
 assert.ok(await stat(path.join(dir,'assets/p/b.mp4')),'not-yet-uploaded file kept even over budget');
 // serving an evicted file proxies the bucket with the same range
 const res=await new Promise(resolve=>{const srv=http.createServer((req,res)=>streamStored(req,res,store,{stored_name:'assets/p/a.mp4',remote:1},'video/mp4','a.mp4'));srv.listen(0,'127.0.0.1',async()=>{const r=await fetch(`http://127.0.0.1:${srv.address().port}/`,{headers:{range:'bytes=10-19'}});resolve({status:r.status,body:Buffer.from(await r.arrayBuffer()),range:r.headers.get('content-range')});srv.close()})});
 assert.deepEqual([res.status,res.body.length,res.range],[206,10,'bytes 10-19/1000']);
 // ffmpeg needs a real file: fetched back once, concurrent callers share the download
 const [f1,f2]=await Promise.all([store.ensureLocal('assets/p/a.mp4',1),store.ensureLocal('assets/p/a.mp4',1)]);
 assert.equal(f1,f2);assert.equal((await readFile(f1)).length,1000);
 await assert.rejects(store.ensureLocal('assets/p/missing.mp4',0),e=>e.status===410);
 await store.remove('assets/p/a.mp4',1);assert.ok(!s3.objects.has('assets/p/a.mp4'));
});

test('without a bucket the disk guard keeps free space for everyone',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'replotre-store-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=new MediaStore(dir,{reserveBytes:0});store.cfg=null;
 assert.equal(await store.makeRoom(1024),true);
 store.reserveBytes=Number.MAX_SAFE_INTEGER;assert.equal(await store.makeRoom(1024),false,'refuses when the volume would drop below its reserve');
});

test('export downloads get a short-lived signed link straight to the bucket',async()=>{
 const {presignedUrl}=await import('../src/storage.mjs');
 const u=new URL(presignedUrl({bucket:'b-1',endpoint:'https://t3.storageapi.dev',region:'auto',key:'k',secret:'s'},'renders/x.mp4',{expires:900,query:{'response-content-disposition':'attachment; filename="a.mp4"'},now:new Date('2026-12-08T00:00:00Z')}));
 assert.equal(u.origin+u.pathname,'https://b-1.t3.storageapi.dev/renders/x.mp4');
 assert.equal(u.searchParams.get('X-Amz-Credential'),'k/20261208/auto/s3/aws4_request');
 assert.equal(u.searchParams.get('X-Amz-Expires'),'900');assert.equal(u.searchParams.get('response-content-disposition'),'attachment; filename="a.mp4"');
 assert.match(u.searchParams.get('X-Amz-Signature'),/^[0-9a-f]{64}$/);
});

test('direct upload links lock the exact file size, and uploads are planned against plan limits',async t=>{
 const {presignedUrl}=await import('../src/storage.mjs');
 const u=new URL(presignedUrl({bucket:'b',endpoint:'https://t3.storageapi.dev',region:'auto',key:'k',secret:'s'},'assets/p/a.mp4',{method:'PUT',expires:3600,headers:{'content-length':1234}}));
 assert.equal(u.searchParams.get('X-Amz-SignedHeaders'),'content-length;host');
 const {openDatabase}=await import('../src/database.mjs');const {planDirectUpload}=await import('../src/media.mjs');
 const dir=await mkdtemp(path.join(os.tmpdir(),'replotre-direct-')),db=openDatabase(path.join(dir,'t.sqlite'));t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true})});
 db.prepare('INSERT INTO users VALUES(?,?,?,?,?)').run('u','u@example.test','s','h',1);
 const base={db,user:{id:'u'},projectId:'p',name:'a.mp4',maxFileBytes:1000,maxUserBytes:5000};
 const plan=planDirectUpload({...base,mime:'video/mp4',size:900});assert.match(plan.storedName,/^assets\/p\/[0-9a-f-]+\.mp4$/);assert.equal(plan.kind,'video');
 assert.throws(()=>planDirectUpload({...base,mime:'video/mp4',size:2000}),e=>e.status===413);
 assert.throws(()=>planDirectUpload({...base,mime:'application/pdf',size:100}),e=>e.status===415);
});
