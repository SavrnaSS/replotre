import {createReadStream,createWriteStream} from 'node:fs';
import {open,rename,mkdir,rm,stat} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {ApiError,err,safeName,uuid,now} from './core.mjs';
import {assetPublic} from './database.mjs';
const types={
 'video/mp4':['video','.mp4'],'video/quicktime':['video','.mov'],'video/webm':['video','.webm'],
 'image/jpeg':['image','.jpg'],'image/png':['image','.png'],'image/webp':['image','.webp'],
 'audio/mpeg':['audio','.mp3'],'audio/mp4':['audio','.m4a'],'audio/x-m4a':['audio','.m4a'],
 'audio/wav':['audio','.wav'],'audio/x-wav':['audio','.wav'],'audio/ogg':['audio','.ogg'],'audio/webm':['audio','.webm']
};
function magicGood(buf,mime){if(mime==='image/jpeg')return buf[0]===0xff&&buf[1]===0xd8;if(mime==='image/png')return buf.toString('ascii',1,4)==='PNG';if(mime==='image/webp')return buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WEBP';if(mime==='video/webm'||mime==='audio/webm')return buf.subarray(0,4).toString('hex')==='1a45dfa3';if(mime==='audio/wav'||mime==='audio/x-wav')return buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WAVE';if(mime==='audio/ogg')return buf.toString('ascii',0,4)==='OggS';if(mime==='audio/mpeg')return buf.toString('ascii',0,3)==='ID3'||buf[0]===255&&(buf[1]&224)===224;if(['video/mp4','video/quicktime','audio/mp4','audio/x-m4a'].includes(mime))return buf.toString('ascii',4,8)==='ftyp';return false}
export async function probe(file){return new Promise((resolve,reject)=>{const p=spawn(process.env.FFPROBE_PATH||'ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type,width,height','-of','json',file],{stdio:['ignore','pipe','pipe']});let out='',stderr='';const t=setTimeout(()=>p.kill('SIGKILL'),15000);p.stdout.on('data',b=>out+=b.toString().slice(0,30000));p.stderr.on('data',b=>stderr+=b.toString().slice(0,1000));p.on('error',reject);p.on('close',code=>{clearTimeout(t);if(code!==0)return reject(new ApiError(422,`Unreadable media file${stderr?' (FFprobe rejected file)':''}`));try{const j=JSON.parse(out);const v=j.streams?.find(s=>s.codec_type==='video');const a=j.streams?.some(s=>s.codec_type==='audio');resolve({duration:Math.max(.1,Math.min(7200,Number(j.format?.duration)||5)),width:v?.width||0,height:v?.height||0,hasAudio:!!a,hasVideo:!!v})}catch{reject(new ApiError(422,'Unable to inspect media'))}})})}
/* ---------- Direct uploads: the browser sends the bytes straight to the bucket through a signed link ---------- */
/** Check a direct upload before any bytes move. Returns where the file will be stored. */
export function planDirectUpload({db,user,projectId,mime,size,name,maxFileBytes,maxUserBytes}){
 const t=types[String(mime||'').toLowerCase()];if(!t)err(415,'Unsupported media type');
 size=Number(size);if(!Number.isInteger(size)||size<12)err(400,'Invalid file size');if(size>maxFileBytes)err(413,'File or storage quota exceeded');
 const current=Number(db.prepare('SELECT COALESCE(SUM(size),0) size FROM assets WHERE user_id=? AND evicted=0').get(user.id).size);if(current+size>maxUserBytes)err(413,'Storage quota reached');
 if(db.prepare('SELECT COUNT(*) n FROM assets WHERE project_id=?').get(projectId).n>=120)err(413,'Maximum assets reached for this project');
 const id=uuid();return {id,mime:String(mime).toLowerCase(),kind:t[0],size,name:safeName(name||'Untitled media'),storedName:`assets/${projectId}/${id}${t[1]}`};
}
/** Validate a directly uploaded file (now in the local cache) exactly like a normal upload, then register it. */
export async function registerDirectAsset({db,user,projectId,plan,file}){
 const fd=await open(file,'r'),header=Buffer.alloc(32);let bytes=0;try{bytes=(await fd.read(header,0,32,0)).bytesRead}finally{await fd.close()}
 if(bytes<12||!magicGood(header,plan.mime))err(422,'File content does not match its media type');
 const meta=await probe(file);if(plan.kind==='video'&&!meta.hasVideo||plan.kind==='audio'&&!meta.hasAudio||plan.kind==='image'&&!meta.hasVideo)err(422,'Unexpected media stream');if(meta.duration>3600)err(413,'Maximum media duration is 1 hour');
 const asset={id:plan.id,project_id:projectId,user_id:user.id,name:plan.name,kind:plan.kind,mime:plan.mime,size:plan.size,stored_name:plan.storedName,duration:plan.kind==='image'?5:meta.duration,width:meta.width,height:meta.height,created_at:now()};
 db.prepare('INSERT INTO assets(id,project_id,user_id,name,kind,mime,size,stored_name,duration,width,height,created_at,remote) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)').run(asset.id,asset.project_id,asset.user_id,asset.name,asset.kind,asset.mime,asset.size,asset.stored_name,asset.duration,asset.width,asset.height,asset.created_at);
 return assetPublic(asset);
}
export async function receiveAsset({req,db,user,projectId,dataDir,maxFileBytes,maxUserBytes}){
 const mime=String(req.headers['content-type']||'').split(';')[0].toLowerCase();const t=types[mime];if(!t)err(415,'Unsupported media type');
 const current=Number(db.prepare('SELECT COALESCE(SUM(size),0) size FROM assets WHERE user_id=? AND evicted=0').get(user.id).size);if(current>=maxUserBytes)err(413,'Storage quota reached');
 const count=db.prepare('SELECT COUNT(*) n FROM assets WHERE project_id=?').get(projectId).n;if(count>=120)err(413,'Maximum assets reached for this project');
 const name=safeName(new URL(req.url,'http://local').searchParams.get('name')||'Untitled media');
 const id=uuid();const storedName=`assets/${projectId}/${id}${t[1]}`;const full=path.join(dataDir,storedName);const part=full+'.part';await mkdir(path.dirname(full),{recursive:true});let size=0;
 const limiter=new Transform({transform(chunk,enc,cb){size+=chunk.length;if(size>maxFileBytes||current+size>maxUserBytes)cb(new ApiError(413,'File or storage quota exceeded'));else cb(null,chunk)}});
 try{await pipeline(req,limiter,createWriteStream(part,{flags:'wx',mode:0o600}));const fd=await open(part,'r');const header=Buffer.alloc(32);let bytes=0;try{bytes=(await fd.read(header,0,32,0)).bytesRead}finally{await fd.close()}if(bytes<12||!magicGood(header,mime))err(422,'File content does not match its media type');const meta=await probe(part);if(t[0]==='video'&&!meta.hasVideo||t[0]==='audio'&&!meta.hasAudio||t[0]==='image'&&!meta.hasVideo)err(422,'Unexpected media stream');if(meta.duration>3600)err(413,'Maximum media duration is 1 hour');await rename(part,full);const asset={id,project_id:projectId,user_id:user.id,name,kind:t[0],mime,size,stored_name:storedName,duration:t[0]==='image'?5:meta.duration,width:meta.width,height:meta.height,created_at:now()};db.prepare('INSERT INTO assets(id,project_id,user_id,name,kind,mime,size,stored_name,duration,width,height,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(asset.id,asset.project_id,asset.user_id,asset.name,asset.kind,asset.mime,asset.size,asset.stored_name,asset.duration,asset.width,asset.height,asset.created_at);return assetPublic(asset);
 }catch(e){await rm(part,{force:true}).catch(()=>{});await rm(full,{force:true}).catch(()=>{});throw e}
}
/** Hybrid storage: the device sends back the original of an asset whose server copy was dropped. Same bytes count
 *  and file signature as the first upload are required, so a different file can never take its place. */
export async function restoreAsset({req,db,asset,dataDir}){
 if(Number(req.headers['content-length']||asset.size)!==asset.size)err(422,`That isn't the original “${asset.name}” (different size).`);
 const full=path.join(dataDir,asset.stored_name),part=`${full}.part`;await mkdir(path.dirname(full),{recursive:true});let size=0;
 const limiter=new Transform({transform(chunk,enc,cb){size+=chunk.length;if(size>asset.size)cb(new ApiError(422,'File is larger than the original'));else cb(null,chunk)}});
 try{await pipeline(req,limiter,createWriteStream(part,{mode:0o600}));if(size!==asset.size)err(422,'Upload was incomplete');
  const fd=await open(part,'r'),header=Buffer.alloc(32);let bytes=0;try{bytes=(await fd.read(header,0,32,0)).bytesRead}finally{await fd.close()}if(bytes<12||!magicGood(header,asset.mime))err(422,'File content does not match the original');
  await rename(part,full);db.prepare('UPDATE assets SET evicted=0,remote=0,held=1,used_at=? WHERE id=?').run(now(),asset.id);
 }catch(e){await rm(part,{force:true}).catch(()=>{});throw e}
}
/** Serve a stored upload/export: the local (cached) copy when present, else proxied from the bucket with the same Range. */
export async function streamStored(req,res,store,row,mime,filename,download=false,maxAge=60){
 const file=path.join(store.dataDir,row.stored_name);
 try{await stat(file);return streamFile(req,res,file,mime,filename,download,maxAge)}catch{}
 if(row.evicted){const e=new ApiError(410,'This file is kept on the device that uploaded it');e.code='media_offline';throw e}if(!row.remote||!store.remote)err(404,'File unavailable');
 const r=await store.openRemote(row.stored_name,req.headers.range);
 const headers={'Content-Type':mime,'Accept-Ranges':'bytes','Cache-Control':`private, max-age=${maxAge}`,'Content-Disposition':`${download?'attachment':'inline'}; filename="${safeName(filename).replace(/[^\x20-\x7e]/g,'_')}"`};
 for(const h of ['content-length','content-range'])if(r.headers.get(h))headers[h.replace(/\b\w/g,c=>c.toUpperCase())]=r.headers.get(h);
 res.writeHead(r.status===206?206:200,headers);if(req.method==='HEAD'){await r.body?.cancel();return res.end()}
 const {Readable}=await import('node:stream');Readable.fromWeb(r.body).on('error',()=>res.destroy()).pipe(res);
 // warm the cache in the background for files people are actively using
 if(!req.headers.range||/^bytes=0-/.test(req.headers.range))store.ensureLocal(row.stored_name,true).catch(()=>{});
}
export async function streamFile(req,res,file,mime,filename,download=false,maxAge=60){
 let size;try{size=(await stat(file)).size}catch{err(404,'File unavailable')}
 const range=req.headers.range;const headers={'Content-Type':mime,'Accept-Ranges':'bytes','Cache-Control':`private, max-age=${maxAge}`,'Content-Disposition':`${download?'attachment':'inline'}; filename="${safeName(filename).replace(/[^\x20-\x7e]/g,'_')}"`};
 if(range){const match=/^bytes=(\d*)-(\d*)$/.exec(range);if(!match)err(416,'Invalid range');let start=match[1]?Number(match[1]):0,end=match[2]?Number(match[2]):size-1;if(!match[1]&&match[2]){start=Math.max(0,size-Number(match[2]));end=size-1}if(start>=size||end<start||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)){res.writeHead(416,{'Content-Range':`bytes */${size}`});return res.end()}end=Math.min(end,size-1);res.writeHead(206,{...headers,'Content-Range':`bytes ${start}-${end}/${size}`,'Content-Length':end-start+1});if(req.method==='HEAD')return res.end();return createReadStream(file,{start,end}).pipe(res)}
 res.writeHead(200,{...headers,'Content-Length':size});if(req.method==='HEAD')return res.end();createReadStream(file).pipe(res);
}
