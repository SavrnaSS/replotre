/** Media storage: an S3-compatible bucket (Railway Storage Buckets) is the permanent home of uploads and exports;
 *  the server volume is a fast, size-limited cache of recently used files.
 *
 *  Why: a Railway volume costs $0.15/GB-month and Hobby caps it at 5 GB for the whole server, while a bucket costs
 *  $0.015/GB-month with free egress. Without bucket credentials everything stays on the volume, exactly as before,
 *  guarded so the disk can never fill up.
 *
 *  Railway bucket variables: BUCKET, ENDPOINT, REGION, ACCESS_KEY_ID, SECRET_ACCESS_KEY (S3_* / AWS_* names also work). */
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,rename,rm,stat,statfs,utimes,readdir} from 'node:fs/promises';
import {createHash,createHmac} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';

const env=(...names)=>names.map(n=>process.env[n]).find(Boolean)||'';
export function bucketConfig(){
 const bucket=env('S3_BUCKET','BUCKET','AWS_S3_BUCKET_NAME','AWS_S3_BUCKET','AWS_BUCKET_NAME'),endpoint=env('S3_ENDPOINT','ENDPOINT','AWS_ENDPOINT_URL_S3','AWS_ENDPOINT_URL'),key=env('S3_ACCESS_KEY_ID','ACCESS_KEY_ID','AWS_ACCESS_KEY_ID'),secret=env('S3_SECRET_ACCESS_KEY','SECRET_ACCESS_KEY','AWS_SECRET_ACCESS_KEY');
 if(!bucket||!endpoint||!key||!secret)return null;
 return {bucket,endpoint:endpoint.replace(/\/+$/,''),region:env('S3_REGION','REGION','AWS_REGION','AWS_DEFAULT_REGION')||'auto',key,secret,pathStyle:/^(1|true|path)$/i.test(env('S3_PATH_STYLE','S3_FORCE_PATH_STYLE'))};
}

/* ---------- minimal AWS Signature V4 (S3, unsigned payload) ---------- */
const sha=s=>createHash('sha256').update(s).digest('hex'),hmac=(k,s)=>createHmac('sha256',k).update(s).digest();
const enc=s=>encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
export function signedRequest(cfg,method,key,{headers={},query={},now=new Date()}={}){
 const base=new URL(cfg.endpoint),host=cfg.pathStyle?base.host:`${cfg.bucket}.${base.host}`;
 const canonicalPath=(cfg.pathStyle?`/${cfg.bucket}`:'')+(key?'/'+key.split('/').map(enc).join('/'):'/');
 const amz=now.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,''),day=amz.slice(0,8);
 const h={...Object.fromEntries(Object.entries(headers).map(([k,v])=>[k.toLowerCase(),String(v).trim()])),host,'x-amz-content-sha256':'UNSIGNED-PAYLOAD','x-amz-date':amz};
 const names=Object.keys(h).sort(),qs=Object.keys(query).sort().map(k=>`${enc(k)}=${enc(query[k])}`).join('&');
 const canonical=[method,canonicalPath,qs,names.map(n=>`${n}:${h[n]}\n`).join(''),names.join(';'),'UNSIGNED-PAYLOAD'].join('\n');
 const scope=`${day}/${cfg.region}/s3/aws4_request`,toSign=['AWS4-HMAC-SHA256',amz,scope,sha(canonical)].join('\n');
 const kSign=hmac(hmac(hmac(hmac('AWS4'+cfg.secret,day),cfg.region),'s3'),'aws4_request');
 h.authorization=`AWS4-HMAC-SHA256 Credential=${cfg.key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${createHmac('sha256',kSign).update(toSign).digest('hex')}`;
 delete h.host;return {url:`${base.protocol}//${host}${canonicalPath}${qs?'?'+qs:''}`,headers:h};
}

/** A time-limited GET link straight to the bucket (query-string SigV4): downloads skip the server, and bucket egress is free. */
export function presignedUrl(cfg,key,{expires=900,query={},now=new Date(),method='GET',headers={}}={}){
 const base=new URL(cfg.endpoint),host=cfg.pathStyle?base.host:`${cfg.bucket}.${base.host}`;
 const canonicalPath=(cfg.pathStyle?`/${cfg.bucket}`:'')+'/'+key.split('/').map(enc).join('/');
 const amz=now.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,''),day=amz.slice(0,8),scope=`${day}/${cfg.region}/s3/aws4_request`;
 // extra signed headers (e.g. content-length) must then be sent exactly as signed: a PUT link can't carry a different size
 const h={host,...Object.fromEntries(Object.entries(headers).map(([k,v])=>[k.toLowerCase(),String(v).trim()]))},names=Object.keys(h).sort();
 const q={...query,'X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Credential':`${cfg.key}/${scope}`,'X-Amz-Date':amz,'X-Amz-Expires':String(expires),'X-Amz-SignedHeaders':names.join(';')};
 const qs=Object.keys(q).sort().map(k=>`${enc(k)}=${enc(q[k])}`).join('&');
 const canonical=[method,canonicalPath,qs,names.map(n=>`${n}:${h[n]}\n`).join(''),names.join(';'),'UNSIGNED-PAYLOAD'].join('\n'),toSign=['AWS4-HMAC-SHA256',amz,scope,sha(canonical)].join('\n');
 const kSign=hmac(hmac(hmac(hmac('AWS4'+cfg.secret,day),cfg.region),'s3'),'aws4_request');
 return `${base.protocol}//${host}${canonicalPath}?${qs}&X-Amz-Signature=${createHmac('sha256',kSign).update(toSign).digest('hex')}`;
}

export class MediaStore{
 constructor(dataDir,{cacheBytes,reserveBytes}={}){
  this.dataDir=dataDir;this.cfg=bucketConfig();this.downloads=new Map();
  // the volume keeps this much media as a cache (when a bucket is configured) and always this much free space
  this.cacheBytes=cacheBytes??Number(process.env.MEDIA_CACHE_BYTES||2.5*1024**3);this.reserveBytes=reserveBytes??Number(process.env.DISK_RESERVE_BYTES||400*1024**2);
 }
 get remote(){return !!this.cfg}
 /** The origin browsers upload to (for the page's Content-Security-Policy). */
 get uploadOrigin(){if(!this.cfg)return '';const u=new URL(this.cfg.endpoint);return this.cfg.pathStyle?u.origin:`${u.protocol}//${this.cfg.bucket}.${u.host}`}
 local(name){return path.join(this.dataDir,name)}
 async s3(method,key,{body,headers={},length,query={}}={}){
  const r=signedRequest(this.cfg,method,key,{query,headers:{...headers,...(length!=null?{'content-length':length}:{})}});
  const res=await fetch(r.url,{method,headers:r.headers,body,...(body?{duplex:'half'}:{}),signal:AbortSignal.timeout(method==='PUT'?30*60*1000:120000)});
  if(!res.ok&&!(method==='DELETE'&&res.status===404)&&!(method==='GET'&&res.status===206)){const text=await res.text().catch(()=>'');const e=Error(`Storage ${method} failed (${res.status}) ${text.slice(0,160)}`);e.status=res.status;throw e}
  return res;
 }
 /** Copy a local file to the bucket. Resolves true when stored remotely. */
 async upload(name,mime='application/octet-stream'){
  if(!this.cfg)return false;const file=this.local(name),{size}=await stat(file);
  await this.s3('PUT',name,{body:Readable.toWeb(createReadStream(file)),length:size,headers:{'content-type':mime}});return true;
 }
 /** A local path for ffmpeg/ffprobe: served from the cache, or fetched from the bucket once (concurrent callers share it). */
 async ensureLocal(name,remote){
  const file=this.local(name);
  try{await stat(file);const t=new Date();utimes(file,t,t).catch(()=>{});return file}catch{}
  if(!remote||!this.cfg){const e=Error('This media file is missing from storage');e.status=410;throw e}
  if(!this.downloads.has(name))this.downloads.set(name,(async()=>{
   const res=await this.s3('GET',name);const size=Number(res.headers.get('content-length')||0);await this.makeRoom(size);
   await mkdir(path.dirname(file),{recursive:true});const part=`${file}.dl-${process.pid}`;
   try{await pipeline(Readable.fromWeb(res.body),createWriteStream(part,{mode:0o600}));await rename(part,file)}catch(e){await rm(part,{force:true});throw e}
   return file})().finally(()=>this.downloads.delete(name)));
  return this.downloads.get(name);
 }
 /** Stream a stored file to an HTTP response: the cached copy if present, otherwise proxied from the bucket with the same Range. */
 async openRemote(name,range){return this.s3('GET',name,{headers:range?{range}:{}})}
 /** Let browsers on our own site upload straight to the bucket (PUT through a signed link). Idempotent. */
 async ensureCors(origins){
  if(!this.cfg||!origins.length)return false;
  const want=[...new Set(origins)].sort();
  try{const r=await this.s3('GET','',{query:{cors:''}});const xml=await r.text();if(want.every(o=>xml.includes(`<AllowedOrigin>${o}</AllowedOrigin>`))&&/<AllowedMethod>PUT<\/AllowedMethod>/.test(xml))return true}catch(e){if(e.status&&e.status!==404)console.warn('[storage] reading CORS failed',e.message)}
  const body=`<?xml version="1.0" encoding="UTF-8"?><CORSConfiguration><CORSRule>${want.map(o=>`<AllowedOrigin>${o}</AllowedOrigin>`).join('')}<AllowedMethod>PUT</AllowedMethod><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>3600</MaxAgeSeconds></CORSRule></CORSConfiguration>`;
  try{await this.s3('PUT','',{query:{cors:''},body,length:Buffer.byteLength(body),headers:{'content-type':'application/xml','content-md5':createHash('md5').update(body).digest('base64')}});return true}
  catch(e){console.warn('[storage] browser uploads unavailable (CORS):',e.message);return false}
 }
 /** Size of a stored object, or null when it doesn't exist. */
 async size(key){try{const r=await this.s3('HEAD',key);return Number(r.headers.get('content-length'))}catch(e){if(e.status===404||e.status===403)return null;throw e}}
 /** Every object under a prefix as {key,modified}, page by page (ListObjectsV2). */
 async *list(prefix=''){
  if(!this.cfg)return;let token='';
  do{const query={'list-type':'2',prefix,'max-keys':'1000',...(token?{'continuation-token':token}:{})};
   const r=signedRequest(this.cfg,'GET','',{query});const res=await fetch(r.url,{headers:r.headers,signal:AbortSignal.timeout(60000)});
   if(!res.ok)throw Error(`Storage list failed (${res.status})`);const xml=await res.text();
   for(const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)){const key=/<Key>([\s\S]*?)<\/Key>/.exec(m[1])?.[1],mod=/<LastModified>([^<]+)<\/LastModified>/.exec(m[1])?.[1];
    if(key)yield {key:key.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'"),modified:Date.parse(mod)||0}}
   token=/<IsTruncated>true<\/IsTruncated>/.test(xml)?(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1]||''):'';
  }while(token);
 }
 async remove(name,remote){await rm(this.local(name),{force:true}).catch(()=>{});if(remote&&this.cfg)await this.s3('DELETE',name).catch(e=>console.warn('[storage] delete failed',name,e.message))}
 async freeBytes(){try{const s=await statfs(this.dataDir);return s.bavail*s.bsize}catch{return Infinity}}
 async diskBytes(){try{const s=await statfs(this.dataDir);return {free:s.bavail*s.bsize,total:s.blocks*s.bsize}}catch{return {free:Infinity,total:Infinity}}}
 /** Make sure `need` bytes fit while keeping the reserve free: evict cached copies that live in the bucket, oldest first. */
 async makeRoom(need=0,isRemote=()=>false){
  if(await this.freeBytes()-need>=this.reserveBytes)return true;
  if(this.cfg)await this.evict(need,isRemote);
  return await this.freeBytes()-need>=this.reserveBytes;
 }
 /** Trim the cache to cacheBytes (and further when the disk is short), never touching files not yet in the bucket. */
 async evict(need=0,isRemote=this.isRemote||(()=>false)){
  if(!this.cfg)return 0;const files=[];
  for(const dir of ['assets','renders']){const root=this.local(dir);let entries=[];try{entries=await readdir(root,{recursive:true,withFileTypes:true})}catch{continue}
   for(const e of entries){if(!e.isFile()||/\.(part|dl-\d+)$/.test(e.name))continue;const full=path.join(e.parentPath||e.path,e.name),name=path.relative(this.dataDir,full).split(path.sep).join('/');
    try{const s=await stat(full);files.push({full,name,size:s.size,used:s.mtimeMs})}catch{}}}
  let total=files.reduce((n,f)=>n+f.size,0),free=await this.freeBytes(),removed=0;
  for(const f of files.sort((a,b)=>a.used-b.used)){
   if(total<=this.cacheBytes&&free-need>=this.reserveBytes)break;
   if(this.downloads.has(f.name)||!isRemote(f.name))continue;
   await rm(f.full,{force:true}).catch(()=>{});total-=f.size;free+=f.size;removed+=f.size;
  }
  return removed;
 }
}
