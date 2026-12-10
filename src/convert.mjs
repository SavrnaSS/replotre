/* Studio recording → MP4.
   Theme scenes (Lavender Editorial) are drawn by the studio's renderer, so the server render can't reproduce them. For an
   MP4 of such a project the studio records exactly what Preview shows (WebM, like the WebM export) and the server only
   re-encodes it: H.264 + AAC, constant 30 fps, even dimensions, faststart. Nothing is stored: both files are deleted after. */
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {err,ApiError} from './core.mjs';

let running=0;
export const MAX_CONVERSIONS=2;
export const convertBusy=()=>running>=MAX_CONVERSIONS;

export function mp4Args(input,output){return ['-hide_banner','-nostdin','-y','-loglevel','error','-i',input,
 '-vf','fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1','-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p','-profile:v','high',
 '-c:a','aac','-b:a','160k','-ar','48000','-movflags','+faststart','-map','0:v:0','-map','0:a?',output]}

export function encodeMp4(input,output,{timeoutMs=600000}={}){return new Promise((resolve,reject)=>{
 const p=spawn(process.env.FFMPEG_PATH||'ffmpeg',mp4Args(input,output),{stdio:['ignore','ignore','pipe']});let tail='';
 const timer=setTimeout(()=>{p.kill('SIGKILL');reject(new Error('Conversion took too long'))},timeoutMs);
 p.stderr.on('data',d=>{tail=(tail+d).slice(-2000)});p.on('error',e=>{clearTimeout(timer);reject(e)});
 p.on('close',code=>{clearTimeout(timer);code===0?resolve():reject(new Error(tail.trim().split('\n').at(-1)||`ffmpeg exited ${code}`))})})}

// Streams the request body to a temp file (never more than maxBytes), converts it and streams the MP4 back.
export async function convertRecording({req,res,dir,maxBytes,filename='replotre.mp4',timeoutMs}){
 if(running>=MAX_CONVERSIONS)err(429,'The converter is busy. Try again in a minute, or export WebM.');
 const len=Number(req.headers['content-length']||0);if(len>maxBytes)err(413,'This recording is too large to convert. Export a shorter range or WebM.');
 if(!/^video\/webm\b/i.test(String(req.headers['content-type']||'')))err(415,'Send the studio recording as video/webm');
 running++;fs.mkdirSync(dir,{recursive:true});const id=randomUUID(),inp=path.join(dir,`${id}.webm`),out=path.join(dir,`${id}.mp4`);
 const clean=()=>{for(const f of [inp,out])fs.rm(f,{force:true},()=>{})};
 try{
  await new Promise((resolve,reject)=>{let n=0;const w=fs.createWriteStream(inp);
   req.on('data',c=>{n+=c.length;if(n>maxBytes){req.destroy();w.destroy();reject(new ApiError(413,'This recording is too large to convert. Export a shorter range or WebM.'))}});
   req.on('error',reject);w.on('error',reject);w.on('finish',()=>n>1024?resolve():reject(new ApiError(400,'The recording was empty')));req.pipe(w)});
  await encodeMp4(inp,out,{timeoutMs});
  const size=fs.statSync(out).size;
  await new Promise((resolve,reject)=>{res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':size,'Content-Disposition':`attachment; filename="${filename.replace(/[^\w.-]+/g,'-')}"`,'Cache-Control':'no-store'});
   const r=fs.createReadStream(out);r.on('error',reject);res.on('close',resolve);r.pipe(res)});
 }catch(e){if(e instanceof ApiError)throw e;console.warn('[convert] failed',e.message);err(500,'Could not convert this recording to MP4. Export WebM instead.')}
 finally{running--;clean()}}
