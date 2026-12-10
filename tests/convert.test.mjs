import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {encodeMp4,mp4Args} from '../src/convert.mjs';

const has=bin=>{try{execFileSync(bin,['-version'],{stdio:'ignore'});return true}catch{return false}};
const ff=process.env.FFMPEG_PATH||'ffmpeg';

test('studio recordings become constant-30fps H.264/AAC MP4 with even dimensions',{skip:!has(ff)||!has('ffprobe')},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rp-convert-')),inp=path.join(dir,'in.webm'),out=path.join(dir,'out.mp4');
 try{execFileSync(ff,['-v','error','-y','-f','lavfi','-i','testsrc=size=1080x1919:rate=24','-f','lavfi','-i','sine=frequency=440','-t','1.5','-c:v','libvpx','-b:v','1M','-c:a','libopus',inp]);
  await encodeMp4(inp,out);
  const [v,a]=execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,width,height,r_frame_rate','-of','csv=p=0',out]).toString().trim().split('\n');
  assert.equal(v,'h264,1080,1918,30/1');assert.match(a,/^aac/);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('the encoder never maps more than one video stream and keeps audio optional',()=>{
 const a=mp4Args('in.webm','out.mp4');assert.ok(a.includes('0:a?'));assert.equal(a.filter(x=>x==='-map').length,2);assert.equal(a.at(-1),'out.mp4');assert.ok(a.includes('+faststart'));
});
