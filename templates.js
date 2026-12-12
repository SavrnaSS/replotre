/* Replotre Templates — motion-template renderer, on-device subject segmentation, template panel and gallery.
 * Rendering happens on the preview canvas (and therefore in browser export). Claude plans copy and timing
 * on the server (/api/projects/:id/template); without it the shared catalog lays templates out locally. */
(()=>{
'use strict';
const Catalog=window.ReplotreTemplateCatalog;
const E=()=>window.ReplotreEditor;
const Cloud=()=>window.ReplotreCloud;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp=(n,a=0,b=1)=>Math.min(b,Math.max(a,n));
const ease=t=>{t=clamp(t);return 1-Math.pow(1-t,3)};
const easeBack=t=>{t=clamp(t);const c=1.6;return 1+(c+1)*Math.pow(t-1,3)+c*Math.pow(t-1,2)};
const ico=(n,s)=>window.ReplotreIco?window.ReplotreIco(n,s):'';
const FONT_STACK={
 serif:"'Playfair Display','Didot','Bodoni 72','Bodoni MT',Georgia,'Times New Roman',serif",
 sans:"'Helvetica Neue','Inter',Arial,sans-serif",
 condensed:"'Bebas Neue','Oswald',Impact,'Haettenschweiler','Arial Narrow Bold','Arial Narrow',sans-serif",
 script:"'Snell Roundhand','Apple Chancery','Brush Script MT','Segoe Script',cursive",
 mono:"'SF Mono',Menlo,Consolas,'Courier New',monospace"};
// canvas text only uses a web font once it has loaded: ask for the condensed one up front (Glow List captions and numbers)
try{document.fonts?.load?.('400 48px "Bebas Neue"')}catch{}
const FONT_WEIGHT={serif:700,sans:800,condensed:400,script:400,mono:600};
const font=(kind,size,{weight,italic}={})=>`${italic?'italic ':''}${weight??FONT_WEIGHT[kind]??700} ${Math.max(1,Math.round(size))}px ${FONT_STACK[kind]||FONT_STACK.sans}`;
const POS_Y={top:.15,upper:.29,center:.5,lower:.7,bottom:.83};
// A caption dragged on the preview stores its own height (y, 0–1); otherwise the named position decides.
const posY=e=>Number.isFinite(e?.y)?e.y:POS_Y[e?.position]??POS_Y.lower;
const rgba=(hex,a)=>{const n=parseInt(String(hex||'#ffffff').slice(1),16);return `rgba(${n>>16&255},${n>>8&255},${n&255},${clamp(a)})`};
const supportsLetterSpacing='letterSpacing' in CanvasRenderingContext2D.prototype;
function spaced(c,v){if(supportsLetterSpacing)c.letterSpacing=v}
function rr(c,x,y,w,h,r){c.beginPath();if(c.roundRect)c.roundRect(x,y,w,h,r);else c.rect(x,y,w,h)}
function envelope(lt,dur,inT=.45,outT=.32){return {p:ease(lt/inT),a:clamp(Math.min(lt/inT*1.6,(dur-lt)/outT))}}
function fitSize(c,lines,kind,maxW,maxSize,opts){let s=maxSize;for(let i=0;i<8;i++){c.font=font(kind,s,opts);const widest=Math.max(...lines.map(l=>c.measureText(l).width),1);if(widest<=maxW)break;s*=maxW/widest*.98}return s}
function wrap(c,text,maxW,maxLines=3){const out=[];for(const para of String(text||'').split('\n')){let line='';for(const word of para.split(/\s+/).filter(Boolean)){const test=line?line+' '+word:word;if(c.measureText(test).width>maxW&&line){out.push(line);line=word}else line=test}if(line)out.push(line)}return out.slice(0,maxLines)}
const cleanWord=w=>String(w).toLowerCase().replace(/[^a-z0-9'’-]/g,'');

/* ---------- On-device subject segmentation (MediaPipe selfie segmenter, vendored) ---------- */
const Seg={status:'idle',segmenter:null,mask:null,maskCtx:null,tmp:null,tmpCtx:null,key:'',lastTs:0,lastRun:0,version:0,seen:false,error:'',listeners:new Set()};
async function loadSegmenter(){
 if(Seg.status!=='idle')return;Seg.status='loading';notifySeg();
 try{
  const vision=await import('/vendor/mediapipe/vision_bundle.mjs');
  const files=await vision.FilesetResolver.forVisionTasks('/vendor/mediapipe/wasm');
  const opts=delegate=>({baseOptions:{modelAssetPath:'/vendor/mediapipe/selfie_segmenter.tflite',delegate},runningMode:'VIDEO',outputCategoryMask:false,outputConfidenceMasks:true});
  // WebKit's GPU path tends to hand back empty masks, so Safari runs the (small) selfie model on the CPU
  const webkit=/^((?!chrome|chromium|crios|fxios|edg|android).)*safari/i.test(navigator.userAgent||'');
  Seg.copyFrames=webkit;
  try{if(webkit)throw 0;Seg.segmenter=await vision.ImageSegmenter.createFromOptions(files,opts('GPU'))}catch{Seg.segmenter=await vision.ImageSegmenter.createFromOptions(files,opts('CPU'))}
  Seg.status='ready';
 }catch(e){console.warn('Subject segmentation unavailable',e);Seg.status='failed';Seg.error=String(e?.message||e)}
 notifySeg();E()?.redraw?.();
}
function notifySeg(){for(const fn of Seg.listeners)fn(Seg.status);document.querySelectorAll('[data-seg-status]').forEach(el=>{el.dataset.segStatus=Seg.status;el.textContent=segShort();el.title=segLabel()})}
const segShort=()=>({idle:'Depth on demand',loading:'Loading depth…',ready:'Depth ready',failed:'Depth unavailable'}[Seg.status]);
const segLabel=()=>({idle:'Depth layer loads when a template needs it',loading:'Loading on-device depth layer…',ready:'Depth layer ready · runs on this device',failed:'Depth layer unavailable in this browser — elements sit in front'}[Seg.status]);
/** Run segmentation for the current frame. Returns a canvas whose alpha is the person mask in source pixel space. */
function segment(src,key,playing){
 if(Seg.status!=='ready'||!src)return Seg.status==='ready'&&Seg.mask&&Seg.key?Seg.mask:null;
 const now=performance.now();
 if(key===Seg.key&&Seg.mask)return Seg.mask;
 if(playing&&now-Seg.lastRun<30&&Seg.mask)return Seg.mask;
 const iw=src.videoWidth||src.naturalWidth||src.width,ih=src.videoHeight||src.naturalHeight||src.height;if(!iw||!ih)return null;
 try{
  Seg.lastTs=Math.max(Seg.lastTs+1,Math.round(now));Seg.lastRun=now;
  // WebKit can't hand a <video> straight to MediaPipe (the mask comes back solid): give it a small canvas copy of the frame
  let input=src;if(Seg.copyFrames&&src.tagName==='VIDEO'){const L=256,fw=Math.round(iw/Math.max(iw,ih)*L),fh=Math.round(ih/Math.max(iw,ih)*L);if(!Seg.frame||Seg.frame.width!==fw||Seg.frame.height!==fh){Seg.frame=document.createElement('canvas');Seg.frame.width=fw;Seg.frame.height=fh;Seg.frameCtx=Seg.frame.getContext('2d',{willReadFrequently:true})}Seg.frameCtx.drawImage(src,0,0,fw,fh);input=Seg.frame}
  const result=Seg.segmenter.segmentForVideo(input,Seg.lastTs);const m=result?.confidenceMasks?.[0];
  if(!m){result?.close?.();return Seg.mask}
  const mw=m.width,mh=m.height,data=m.getAsFloat32Array();
  if(!Seg.tmp||Seg.tmp.width!==mw||Seg.tmp.height!==mh){Seg.tmp=document.createElement('canvas');Seg.tmp.width=mw;Seg.tmp.height=mh;Seg.tmpCtx=Seg.tmp.getContext('2d');Seg.img=Seg.tmpCtx.createImageData(mw,mh)}
  const px=Seg.img.data;for(let i=0,j=0;i<data.length;i++,j+=4){const v=data[i],a=v<=.3?0:v>=.7?255:Math.round((v-.3)/.4*255);px[j]=px[j+1]=px[j+2]=255;px[j+3]=a}
  Seg.tmpCtx.putImageData(Seg.img,0,0);result.close?.();
  const long=Math.min(512,Math.max(iw,ih)),sw=Math.round(iw/Math.max(iw,ih)*long),sh=Math.round(ih/Math.max(iw,ih)*long);
  if(!Seg.mask||Seg.mask.width!==sw||Seg.mask.height!==sh){Seg.mask=document.createElement('canvas');Seg.mask.width=sw;Seg.mask.height=sh;Seg.maskCtx=Seg.mask.getContext('2d')}
  Seg.maskCtx.clearRect(0,0,sw,sh);Seg.maskCtx.filter='blur(1.2px)';Seg.maskCtx.drawImage(Seg.tmp,0,0,sw,sh);Seg.maskCtx.filter='none';
  Seg.key=key;Seg.version++;return Seg.mask;
 }catch(e){console.warn('Segmentation frame failed',e);Seg.error=String(e?.message||e);return Seg.mask}
}
function drawGeom(c,img,g,sw,sh){c.save();if(g.flip){c.translate(g.w,0);c.scale(-1,1)}c.drawImage(img,0,0,sw||g.iw,sh||g.ih,g.flip?g.w-g.x-g.dw:g.x,g.y,g.dw,g.dh);c.restore()}
let cutCanvas=null;
function subjectCutout(info,mask){
 const {w,h}=info;if(!cutCanvas)cutCanvas=document.createElement('canvas');if(cutCanvas.width!==w||cutCanvas.height!==h){cutCanvas.width=w;cutCanvas.height=h}
 const c=cutCanvas.getContext('2d');c.globalCompositeOperation='source-over';c.filter='none';c.clearRect(0,0,w,h);
 // video first, then keep only the person with the mask (destination-in): WebKit ignores source-in when the source is a <video>
 c.filter=info.filter&&info.filter!=='none'?info.filter:'none';drawGeom(c,info.src,info.geom);c.filter='none';
 c.globalCompositeOperation='destination-in';drawGeom(c,mask,info.geom,mask.width,mask.height);c.globalCompositeOperation='source-over';
 return cutCanvas;
}

/* ---------- Global treatments ---------- */
const noiseTiles=[];
function noiseTile(i){if(noiseTiles[i])return noiseTiles[i];const n=document.createElement('canvas');n.width=n.height=160;const c=n.getContext('2d'),img=c.createImageData(160,160);for(let k=0;k<img.data.length;k+=4){const v=Math.random()<.5?0:255;img.data[k]=img.data[k+1]=img.data[k+2]=v;img.data[k+3]=Math.random()*70}c.putImageData(img,0,0);return noiseTiles[i]=n}
let scanTile=null;
function drawWash(c,s,w,h,alpha){if(alpha<=.001)return;const g=c.createRadialGradient(w*.5,h*.34,h*.05,w*.5,h*.5,h*.8);g.addColorStop(0,rgba(s.washA,alpha));g.addColorStop(1,rgba(s.washB,Math.min(1,alpha*1.05)));c.fillStyle=g;c.fillRect(0,0,w,h)}
function drawVignette(c,s,w,h){if(s.vignette<=.01)return;const g=c.createRadialGradient(w/2,h/2,Math.min(w,h)*.32,w/2,h/2,Math.hypot(w,h)*.56);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,`rgba(0,0,0,${(s.vignette*.72).toFixed(3)})`);c.fillStyle=g;c.fillRect(0,0,w,h)}
function drawLeak(c,s,w,h,t){if(s.leak<=.01)return;c.save();c.globalCompositeOperation='lighter';for(let i=0;i<2;i++){const x=w*(.15+.7*(.5+.5*Math.sin(t*.23+i*2.1))),y=h*(.2+.6*(.5+.5*Math.cos(t*.17+i*1.3))),r=Math.max(w,h)*(.45+.1*i);const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,`rgba(255,${150+i*40},${80+i*20},${(s.leak*.22).toFixed(3)})`);g.addColorStop(1,'rgba(255,120,60,0)');c.fillStyle=g;c.fillRect(0,0,w,h)}c.restore()}
function drawFlicker(c,s,w,h,t){if(!s.flicker)return;const f=.1+.06*Math.sin(t*7.3)*Math.sin(t*3.7+1)+.03*Math.sin(t*17.1);const g=c.createRadialGradient(w*.18,h*.92,0,w*.18,h*.92,h*.75);g.addColorStop(0,`rgba(255,170,90,${clamp(f).toFixed(3)})`);g.addColorStop(1,'rgba(255,140,60,0)');c.save();c.globalCompositeOperation='lighter';c.fillStyle=g;c.fillRect(0,0,w,h);c.restore()}
function drawGrain(c,s,w,h,t,playing){if(s.grain<=.01)return;const tile=noiseTile(playing?Math.floor(t*24)%4:0);c.save();c.globalAlpha=s.grain*.55;const p=c.createPattern(tile,'repeat');c.fillStyle=p;c.translate((t*977)%160,(t*613)%160);c.fillRect(-160,-160,w+320,h+320);c.restore()}
function drawScanlines(c,s,w,h){if(!s.scanlines)return;if(!scanTile){scanTile=document.createElement('canvas');scanTile.width=4;scanTile.height=4;const k=scanTile.getContext('2d');k.fillStyle='rgba(0,0,0,.28)';k.fillRect(0,0,4,1)}c.save();c.fillStyle=c.createPattern(scanTile,'repeat');c.fillRect(0,0,w,h);c.restore()}
function drawLetterbox(c,s,w,h,t){if(s.letterbox<=.001)return;const bar=h*s.letterbox*ease(t/.8);c.fillStyle='#000';c.fillRect(0,0,w,bar);c.fillRect(0,h-bar,w,bar)}

/* ---------- Elements ---------- */
function glassPanel(c,info,x,y,w,h,r,{tint=.14,dark=false,frost=true}={}){
 c.save();rr(c,x,y,w,h,r);c.clip();
 if(frost&&info.src&&info.geom&&(info.template.style.backdrop<.5)){c.filter=`blur(${Math.round(Math.max(8,info.w*.028))}px) ${info.filter&&info.filter!=='none'?info.filter:''}`.trim();drawGeom(c,info.src,{...info.geom,x:info.geom.x-6,y:info.geom.y-6,dw:info.geom.dw+12,dh:info.geom.dh+12});c.filter='none'}
 c.fillStyle=dark?`rgba(12,12,16,${.42+tint})`:`rgba(255,255,255,${tint})`;c.fillRect(x,y,w,h);
 const g=c.createLinearGradient(x,y,x+w*.6,y+h);g.addColorStop(0,'rgba(255,255,255,.22)');g.addColorStop(.45,'rgba(255,255,255,.03)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(x,y,w,h);
 c.restore();c.save();rr(c,x+.5,y+.5,w-1,h-1,r);c.strokeStyle='rgba(255,255,255,.34)';c.lineWidth=Math.max(1,info.w/540);c.stroke();c.restore();
}
function textShadow(c,info,strength=1){const s=info.template.style;c.shadowColor=s.glow>.05?rgba(s.accent,.55*s.glow+.25):'rgba(0,0,0,.45)';c.shadowBlur=(s.glow>.05?28*s.glow:14)*info.w/540*strength;c.shadowOffsetY=s.glow>.05?0:2*info.w/540}

const R={
 headline(c,e,lt,info){const {w,h}=info,s=info.template.style,{a}=envelope(lt,e.duration);if(a<=0)return;
  const kind=s.font,minimal=e.variant==='minimal',outline=e.variant==='outline',emph=new Set(e.emphasis);
  const text=(s.font==='condensed'||minimal)?e.text.toUpperCase():e.text;
  c.save();c.globalAlpha*=a;c.textBaseline='alphabetic';spaced(c,minimal?`${Math.round(w*.018)}px`:'0px');
  c.font=font(kind,h*.1);let lines=wrap(c,text,w*.84,3);const maxSize=(lines.length>1?h*.085:h*.115)*(minimal?.55:1);
  const size=fitSize(c,lines,kind,w*.86,maxSize);c.font=font(kind,size);lines=wrap(c,text,w*.88,3);
  const lh=size*(kind==='condensed'?.98:1.08),total=lines.length*lh,cy=h*posY(e),safe=h*(.06+info.template.style.letterbox),subH=e.sub?size*1.05:0;
  let top=cy-total/2+size*.8;if(info.headY!=null)top=info.headY+size*.3-(lines.length-1)*lh;// last line sits ~40% behind the head
  else if(info.faceSafeY!=null&&e.behind)top=Math.max(top,info.faceSafeY-total/2+size*.8);// close-up: in front, below the face
  top=Math.max(top,safe+subH+size*.8);top=Math.min(top,h-safe-total+size*.8);
  if(e.sub){c.save();spaced(c,'0px');const ss=Math.max(10,size*(minimal?.5:.26));c.font=font('sans',ss,{weight:500});c.textAlign='center';c.fillStyle=rgba(s.ink,.92);textShadow(c,info,.6);const sa=ease((lt-.05)/.5);c.globalAlpha*=sa;c.fillText(e.sub,w/2,top-size*.95-(1-sa)*ss*.6);c.restore()}
  let wi=0;
  lines.forEach((line,li)=>{const words=line.split(' ');const widths=words.map(wd=>{const ac=emph.has(cleanWord(wd))&&s.accentFont!==kind;c.font=ac?font(s.accentFont,size*(s.accentFont==='script'?1.05:1),{italic:s.accentFont==='serif'}):font(kind,size);return c.measureText(wd).width});
   const gap=c.measureText(' ').width,lineW=widths.reduce((x,y)=>x+y,0)+gap*(words.length-1);let x=w/2-lineW/2;const y=top+li*lh;
   words.forEach((wd,i)=>{const t=clamp((lt-.12-wi*.085)/.42),wa=ease(t);wi++;if(wa<=0){x+=widths[i]+gap;return}
    const ac=emph.has(cleanWord(wd));c.save();c.globalAlpha*=wa;c.font=ac&&s.accentFont!==kind?font(s.accentFont,size*(s.accentFont==='script'?1.05:1),{italic:s.accentFont==='serif'}):font(kind,size);c.textAlign='left';
    const dy=(1-wa)*size*.38;textShadow(c,info,e.behind&&s.backdrop>.5?.5:1);
    if(outline&&li%2===1){c.lineWidth=Math.max(1.5,size*.035);c.strokeStyle=ac?s.accent:s.ink;c.shadowBlur=0;c.strokeText(wd,x,y+dy)}else{c.fillStyle=ac?s.accent:s.ink;c.fillText(wd,x,y+dy)}
    c.restore();x+=widths[i]+gap});
  });
  c.restore()},
 keyword(c,e,lt,info){const {w,h}=info,s=info.template.style,{a}=envelope(lt,e.duration,.3,.3);if(a<=0)return;const items=e.items.length?e.items:[e.text||'BOLD'];
  const beats=(e.beats||[]).filter(b=>b>=e.start&&b<=info.time);const idx=Math.max(0,beats.length-1)%items.length;const since=beats.length?info.time-beats[beats.length-1]:lt;const word=items[idx].toUpperCase();
  const punch=1+.14*Math.exp(-since*11),kind=s.font==='script'?'condensed':s.font;c.save();c.globalAlpha*=a;c.textAlign='center';c.textBaseline='middle';
  const size=fitSize(c,[word],kind,w*.92,h*.24);c.font=font(kind,size);
  // Measure the real glyphs (fallback fonts differ a lot in cap height) so placement and the kicker never collide.
  const m=c.measureText(word),asc=m.actualBoundingBoxAscent||size*.38,desc=m.actualBoundingBoxDescent||size*.38,gh=asc+desc;
  const subS=e.sub?Math.max(10,size*.16):0,safe=h*(.05+s.letterbox)+(e.sub?subS*1.6:0);
  let cy=h*posY(e);
  if(info.headY!=null)cy=info.headY-gh*.6+asc;// head covers the lower ~40% of the letters
  else if(info.faceSafeY!=null&&e.behind)cy=Math.max(cy,info.faceSafeY);// close-up: in front, below the face
  cy=Math.max(cy,safe+asc*(1+.14));
  c.translate(w/2,cy);c.scale(punch,punch);textShadow(c,info,1.2);c.fillStyle=s.accent;c.fillText(word,0,0);c.restore();
  if(e.sub){c.save();c.globalAlpha*=a;c.textAlign='center';c.textBaseline='alphabetic';c.font=font('sans',subS,{weight:600});c.fillStyle=s.ink;textShadow(c,info,.6);c.fillText(e.sub,w/2,cy-asc*1.14-subS*.55);c.restore()}},
 glassCard(c,e,lt,info){const {w,h}=info,s=info.template.style,{a,p}=envelope(lt,e.duration,.6,.35);if(a<=0)return;
  const cw=w*.8,ts=w*.068;c.font=font(s.font==='condensed'?'condensed':'serif',ts);const lines=wrap(c,e.text,cw*.84,3);const ch=ts*1.25*lines.length+(e.sub?ts*1.1:0)+ts*1.4;
  const x=(w-cw)/2,y=h*posY(e)-ch/2+(1-p)*h*.05;c.save();c.globalAlpha*=a;glassPanel(c,info,x,y,cw,ch,w*.045);
  c.textAlign='center';c.textBaseline='alphabetic';let ty=y+ts*1.35;if(e.sub){c.save();spaced(c,`${Math.round(w*.006)}px`);c.font=font('sans',ts*.36,{weight:600});c.fillStyle=rgba(s.accent,.95);c.fillText(e.sub.toUpperCase(),w/2,ty-ts*.25);c.restore();ty+=ts*.85}
  c.font=font(s.font==='condensed'?'condensed':'serif',ts);c.fillStyle=s.ink;lines.forEach((l,i)=>c.fillText(l,w/2,ty+i*ts*1.25));c.restore()},
 phoneCard(c,e,lt,info){const {w,h}=info,s=info.template.style,{a,p}=envelope(lt,e.duration,.7,.35);if(a<=0)return;
  const pw=Math.min(w*.58,h*.3),ph=Math.min(pw*1.9,h*.5),x=(w-pw)/2,y=h*posY(e)-ph/2+(1-easeBack(lt/.8))*h*.06;
  c.save();c.globalAlpha*=a;c.translate(w/2,y+ph/2);c.scale(.94+.06*p,.94+.06*p);c.translate(-w/2,-(y+ph/2));
  glassPanel(c,info,x,y,pw,ph,pw*.13,{tint:.1,dark:e.variant==='minimal'});
  c.fillStyle='rgba(0,0,0,.55)';rr(c,x+pw*.36,y+pw*.05,pw*.28,pw*.065,pw*.04);c.fill();
  const pad=pw*.1;c.fillStyle=rgba(s.ink,.85);c.beginPath();c.arc(x+pad+pw*.03,y+pw*.2,pw*.03,0,7);c.fill();
  c.font=font('sans',pw*.055,{weight:600});c.textAlign='left';c.fillText(e.sub||'Notes',x+pad+pw*.09,y+pw*.215);
  c.fillStyle=rgba(s.ink,.9);rr(c,x+pw-pad-pw*.18,y+pw*.17,pw*.18,pw*.07,pw*.035);c.fill();
  const shown=Math.floor(Math.max(0,lt-.35)*22),full=e.text||'',txt=full.slice(0,shown),ts=pw*.13;
  const kind=s.font==='script'?'serif':s.font;c.font=font(kind,ts);let lines=wrap(c,full,pw*.8,4);const size=fitSize(c,lines,kind,pw*.8,ts);c.font=font(kind,size);lines=wrap(c,full,pw*.82,4);
  let remaining=txt.length;c.textAlign='center';c.fillStyle=s.ink;const ty=y+ph*.42-(lines.length-1)*size*.55;
  lines.forEach((l,i)=>{if(remaining<=0)return;const part=l.slice(0,remaining);remaining-=l.length+1;c.fillText(part,x+pw/2,ty+i*size*1.1);if(remaining<=0&&Math.floor(info.time*2.4)%2===0){const mw=c.measureText(part).width;c.fillRect(x+pw/2+mw/2+2,ty+i*size*1.1-size*.75,Math.max(1.5,size*.06),size*.85)}});
  const by=y+ph*.78,prog=clamp(lt/(e.duration*.9));c.strokeStyle=rgba(s.ink,.3);c.lineWidth=Math.max(1,pw*.012);c.beginPath();c.moveTo(x+pad,by);c.lineTo(x+pw-pad,by);c.stroke();
  c.strokeStyle=s.ink;c.beginPath();c.moveTo(x+pad,by);c.lineTo(x+pad+(pw-pad*2)*prog,by);c.stroke();c.fillStyle=s.ink;c.beginPath();c.arc(x+pad+(pw-pad*2)*prog,by,pw*.025,0,7);c.fill();
  c.restore()},
 captions(c,e,lt,info){e=capSynced(e);const {w,h}=info,s=info.template.style,t=info.time;if(e.design==='street')return streetTrack(c,e,info);const groups=captionGroups(e);if(!groups.length)return;
  const g=groups.find(x=>t>=x.start&&t<x.end+.12);
  if(!g){if(info.playing||info.exporting||!editHolding()||!(e.design||e.variant==='pill'||e.variant==='pillword'))return;
   const n=groups.reduce((b,x)=>Math.abs(x.start-t)<Math.abs(b.start-t)?x:b,groups[0]),lw=n.words.at(-1);return pillCaption(c,e,n,{...info,time:lw[1]+Math.min(.3,lw[2]*.8)})}
  if(e.design||e.variant==='pill'||e.variant==='pillword'||e.variant==='standard'||e.variant==='stack')return pillCaption(c,e,g,info);const emph=new Set(e.emphasis);const v=e.variant==='standard'?'minimal':e.variant;
  const base=w*(v==='box'||v==='outline'?.075:.058),upper=v==='box'||v==='outline';c.save();c.textBaseline='middle';
  const fontFor=(wd,active)=>{const ac=emph.has(cleanWord(wd));if(v==='script'&&ac)return font(s.accentFont==='script'?'script':'serif',base*1.35,{italic:s.accentFont!=='script'});return font(v==='minimal'?'sans':'sans',base*(active&&v!=='minimal'?1.06:1),{weight:v==='minimal'?600:900})};
  const words=g.words.map(([wd,ws,wdur])=>({wd:upper?wd.toUpperCase():wd,ws,active:t>=ws&&t<ws+Math.max(wdur,.12),spoken:t>=ws}));
  const widths=words.map(x=>{c.font=fontFor(x.wd,x.active);return c.measureText(x.wd).width});const gap=base*.28;
  const rows=[];let row=[],rw=0;words.forEach((x,i)=>{if(rw+widths[i]>w*.84&&row.length){rows.push({row,rw:rw-gap});row=[];rw=0}row.push(i);rw+=widths[i]+gap});if(row.length)rows.push({row,rw:rw-gap});
  const lh=base*1.45,cy=h*posY(e)-(rows.length-1)*lh/2,appear=ease((t-g.start)/.18);c.globalAlpha*=appear;
  if(v==='script'){const widest=Math.max(...rows.map(r=>r.rw));c.save();c.fillStyle='rgba(20,14,16,.42)';rr(c,w/2-widest/2-base*.7,cy-lh*.62,widest+base*1.4,rows.length*lh+lh*.24,base*.5);c.fill();c.strokeStyle='rgba(255,255,255,.18)';c.stroke();c.restore()}
  rows.forEach((r,ri)=>{let x=w/2-r.rw/2;const y=cy+ri*lh;r.row.forEach(i=>{const x0=x,ww=widths[i],it=words[i],ac=emph.has(cleanWord(it.wd));c.font=fontFor(it.wd,it.active);c.textAlign='left';
    const pop=it.active?1+.08*Math.exp(-(t-it.ws)*14):1;c.save();c.translate(x0+ww/2,y);c.scale(pop,pop);c.translate(-(x0+ww/2),-y);
    if(v==='box'&&it.active){c.fillStyle=s.accent;rr(c,x0-base*.18,y-base*.62,ww+base*.36,base*1.24,base*.22);c.fill();c.fillStyle='#111';c.fillText(it.wd,x0,y+base*.04)}
    else{let fill=s.ink,alpha=1;if(v==='karaoke'){fill=it.spoken?s.accent:s.ink;alpha=it.spoken?1:.62}else if(v==='minimal'){alpha=it.active?1:.82}if(ac&&v!=='karaoke')fill=s.accent;
     c.globalAlpha*=alpha;if(v!=='script'){c.lineJoin='round';c.lineWidth=v==='outline'?Math.max(2,base*.08):Math.max(2,base*.16);c.strokeStyle=v==='outline'?fill:'rgba(0,0,0,.72)';if(v==='outline'){c.strokeText(it.wd,x0,y);if(it.active){c.fillStyle=fill;c.fillText(it.wd,x0,y)}}else{c.strokeText(it.wd,x0,y);c.fillStyle=fill;c.fillText(it.wd,x0,y)}}else{c.shadowColor='rgba(0,0,0,.5)';c.shadowBlur=base*.3;c.fillStyle=ac?s.accent:fill;c.fillText(it.wd,x0,y)}}
    c.restore();x+=ww+gap})});
  c.restore()},
 steps(c,e,lt,info){const {w,h}=info,s=info.template.style,{a,p}=envelope(lt,e.duration,.5,.35);if(a<=0)return;const items=e.items.length?e.items:['One','Two','Three'];
  const pw=w*.86,ph=w*.3,x=(w-pw)/2,y=h*posY(e)-ph/2+(1-p)*h*.03;c.save();c.globalAlpha*=a;glassPanel(c,info,x,y,pw,ph,w*.035,{dark:true,tint:.08});
  const pad=pw*.1,ly=y+ph*.48,n=items.length,prog=ease(clamp((lt-.3)/(e.duration*.75)));c.font=font('sans',w*.026,{weight:700});spaced(c,`${Math.round(w*.003)}px`);c.textAlign='left';c.fillStyle=rgba(s.ink,.7);c.fillText((e.text||'THE PLAN').toUpperCase(),x+pad*.6,y+ph*.2);spaced(c,'0px');
  c.lineWidth=Math.max(1.5,w*.004);c.strokeStyle=rgba(s.ink,.22);c.beginPath();c.moveTo(x+pad,ly);c.lineTo(x+pw-pad,ly);c.stroke();c.strokeStyle=s.ink;c.beginPath();c.moveTo(x+pad,ly);c.lineTo(x+pad+(pw-pad*2)*prog,ly);c.stroke();
  items.forEach((label,i)=>{const nx=x+pad+(pw-pad*2)*(n===1?0:i/(n-1)),reached=prog>=(n===1?0:i/(n-1))-.001,current=reached&&(i===n-1||prog<(i+1)/(n-1));
   c.fillStyle=reached?s.ink:'rgba(255,255,255,.18)';c.beginPath();c.arc(nx,ly,w*(current?.016:.011),0,7);c.fill();if(current){c.strokeStyle=rgba(s.accent,.6);c.lineWidth=2;c.beginPath();c.arc(nx,ly,w*.026,0,7);c.stroke()}
   c.textAlign=i===0?'left':i===n-1?'right':'center';c.font=font('sans',w*(current?.03:.026),{weight:current?800:500});c.fillStyle=rgba(s.ink,reached?1:.5);c.fillText(label,nx+(i===0?-w*.01:i===n-1?w*.01:0),ly+ph*.3)});
  c.restore()},
 counter(c,e,lt,info){const {w,h}=info,s=info.template.style,{a,p}=envelope(lt,e.duration,.45,.3);if(a<=0)return;const tw=w*.38,th=w*.36,x=w*.94-tw,y=h*posY(e)-th/2+(1-p)*w*.04;
  c.save();c.globalAlpha*=a;glassPanel(c,info,x,y,tw,th,w*.03,{dark:true,tint:.06});c.textAlign='center';c.fillStyle=rgba(s.ink,.75);c.font=font('sans',w*.026,{weight:600});if(e.sub)c.fillText(e.sub,x+tw/2,y+th*.2);
  const val=Math.round((e.value||0)*ease(clamp((lt-.2)/1.1)));c.fillStyle=s.ink;c.font=font('condensed',th*.55);c.textBaseline='middle';c.fillText(`${val}${e.text||''}`,x+tw/2,y+th*.6);c.restore()},
 chips(c,e,lt,info){const {w,h}=info,s=info.template.style;const items=e.items.length?e.items:['Idea'];const out=clamp((e.duration-lt)/.3);if(out<=0)return;
  c.save();c.font=font('sans',w*.034,{weight:700});c.textBaseline='middle';const ch=w*.075;let y=h*posY(e)-(items.length-1)*ch*.62;
  items.forEach((it,i)=>{const t=ease((lt-i*.22)/.45);if(t<=0){y+=ch*1.25;return}const tw=c.measureText(it).width,pw=tw+ch*1.05,x=w*.06-(1-t)*w*.3;c.save();c.globalAlpha*=t*out;glassPanel(c,info,x,y-ch/2,pw,ch,ch/2,{dark:true,tint:.06,frost:false});
   c.fillStyle=s.accent;c.beginPath();c.arc(x+ch*.42,y,ch*.11,0,7);c.fill();c.fillStyle=s.ink;c.textAlign='left';c.fillText(it,x+ch*.68,y+1);c.restore();y+=ch*1.25});c.restore()},
 streaks(c,e,lt,info){const {w,h}=info,s=info.template.style,{a}=envelope(lt,e.duration,.8,.5);if(a<=0)return;const cx=w/2,cy=h*.5,t=info.time;c.save();c.globalAlpha*=a;c.globalCompositeOperation='lighter';c.lineCap='round';
  for(let k=0;k<4;k++){const rx=w*(.36+k*.05),ry=h*(.09+k*.025),rot=-.5+k*.42+Math.sin(t*.3+k)*.08,head=t*(1.1+k*.18)+k*1.7,len=2.2;
   for(let i=0;i<26;i++){const f=i/26,a0=head-len*f,a1=head-len*(f+1/26);c.strokeStyle=k%2?`rgba(255,255,255,${(.5*(1-f)).toFixed(3)})`:rgba(s.accent,.85*(1-f));c.lineWidth=w*(.012-.009*f);c.beginPath();const p0=[cx+Math.cos(a0)*rx,cy+Math.sin(a0)*ry],p1=[cx+Math.cos(a1)*rx,cy+Math.sin(a1)*ry];const r=(p)=>[cx+(p[0]-cx)*Math.cos(rot)-(p[1]-cy)*Math.sin(rot),cy+(p[0]-cx)*Math.sin(rot)+(p[1]-cy)*Math.cos(rot)];const q0=r(p0),q1=r(p1);c.moveTo(q0[0],q0[1]);c.lineTo(q1[0],q1[1]);c.stroke()}}
  for(let i=0;i<34;i++){const ang=i*2.399+t*(.2+(i%5)*.05),rad=w*(.18+((i*37)%100)/100*.34),tw=.5+.5*Math.sin(t*3+i);c.fillStyle=`rgba(255,255,255,${(tw*.8).toFixed(3)})`;c.beginPath();c.arc(cx+Math.cos(ang)*rad,cy+Math.sin(ang)*rad*.55,w*.004*(1+tw),0,7);c.fill()}
  c.restore()},
 lowerThird(c,e,lt,info){const {w,h}=info,s=info.template.style,{a}=envelope(lt,e.duration,.6,.35);if(a<=0)return;const x=w*.07,y=h*posY(e),grow=ease(lt/.35),slide=ease((lt-.15)/.5);
  c.save();c.globalAlpha*=a;c.fillStyle=s.accent;c.fillRect(x,y-w*.05*grow,Math.max(2,w*.007),w*.1*grow);c.save();c.beginPath();c.rect(x+w*.012,y-w*.08,w*.9,w*.16);c.clip();
  const off=(1-slide)*-w*.5;c.textAlign='left';c.textBaseline='alphabetic';textShadow(c,info,.7);c.fillStyle=s.ink;c.font=font(s.font==='script'?'serif':s.font,w*.055);c.fillText(e.text,x+w*.03+off,y+w*.005);
  if(e.sub){spaced(c,`${Math.round(w*.005)}px`);c.font=font('sans',w*.026,{weight:600});c.fillStyle=s.accent;c.fillText(e.sub.toUpperCase(),x+w*.03+off,y+w*.045)}c.restore();c.restore()},
 cta(c,e,lt,info){const {w,h}=info,s=info.template.style,{a,p}=envelope(lt,e.duration,.5,.3);if(a<=0)return;c.save();c.globalAlpha*=a;const label=(e.text||'Learn more')+'  ›';c.font=font('sans',w*.042,{weight:800});const tw=c.measureText(label).width,bw=tw+w*.12,bh=w*.11,pulse=1+.03*Math.sin(info.time*4.2);
  const cy=h*posY(e);c.translate(w/2,cy+(1-easeBack(lt/.6))*w*.08);c.scale(pulse*(.8+.2*p),pulse*(.8+.2*p));c.shadowColor=rgba(s.accent,.6);c.shadowBlur=w*.05;c.fillStyle=s.accent;rr(c,-bw/2,-bh/2,bw,bh,bh/2);c.fill();c.shadowBlur=0;c.fillStyle='#111';c.textAlign='center';c.textBaseline='middle';c.fillText(label,0,1);c.restore()},
 badge(c,e,lt,info){const {w,h}=info,s=info.template.style,{a,p}=envelope(lt,e.duration,.5,.3);if(a<=0)return;const r=w*.042,x=w*.22,y=h*posY(e)-h*.07+Math.sin(info.time*1.6)*r*.25;c.save();c.globalAlpha*=a;c.translate(x,y);c.scale(easeBack(p),easeBack(p));
  c.fillStyle=rgba(s.accent,.9);c.shadowColor=rgba(s.accent,.5);c.shadowBlur=r;c.beginPath();c.arc(0,0,r,0,7);c.fill();c.shadowBlur=0;c.fillStyle='#2a1420';c.font=font('sans',r*1.3,{weight:500});c.textAlign='center';c.textBaseline='middle';c.fillText(e.text||'+',0,r*.05);c.restore()},
 flash(c,e,lt,info){const t=info.time;let best=1e9;for(const b of e.beats||[]){const d=t-b;if(d>=0&&d<best)best=d}if(best>.2)return;c.save();c.fillStyle=`rgba(255,255,255,${((1-best/.2)*.6).toFixed(3)})`;c.fillRect(0,0,info.w,info.h);c.restore()},
 quote(c,e,lt,info){const {w,h}=info,s=info.template.style,{a,p}=envelope(lt,e.duration,.7,.4);if(a<=0)return;const cw=w*.82,ts=w*.06;c.font=font('serif',ts,{italic:true,weight:500});const lines=wrap(c,`${e.text}`,cw*.8,5);const ch=lines.length*ts*1.3+ts*3.2+(e.sub?ts:0);
  const x=(w-cw)/2,y=h*posY(e)-ch/2+(1-p)*h*.04;c.save();c.globalAlpha*=a;glassPanel(c,info,x,y,cw,ch,w*.04);c.fillStyle=s.accent;c.font=font('serif',ts*2.6);c.textAlign='left';c.fillText('“',x+cw*.07,y+ts*2.3);
  c.fillStyle=s.ink;c.font=font('serif',ts,{italic:true,weight:500});c.textAlign='center';const shown=ease((lt-.2)/.8);lines.forEach((l,i)=>{c.save();c.globalAlpha*=clamp(shown*lines.length-i);c.fillText(l,w/2,y+ts*2.5+i*ts*1.3);c.restore()});
  if(e.sub){c.font=font('sans',ts*.45,{weight:600});c.fillStyle=rgba(s.accent,.95);c.fillText(e.sub,w/2,y+ch-ts*.9)}c.restore()},
 dateStamp(c,e,lt,info){const {w,h}=info,s=info.template.style,{a}=envelope(lt,e.duration,.3,.3);if(a<=0)return;const d=new Date(),mon=d.toLocaleString('en-US',{month:'short'}).toUpperCase();
  const text=e.text||`${mon} ${String(d.getDate()).padStart(2,'0')} ${d.getFullYear()}`;const top=e.position==='top'||e.position==='upper';const lb=h*s.letterbox;c.save();c.globalAlpha*=a;c.font=font('mono',w*.04,{weight:700});c.textBaseline='alphabetic';
  c.fillStyle='#ffb347';c.shadowColor='rgba(255,140,40,.7)';c.shadowBlur=w*.015;c.textAlign=top?'left':'right';const x=top?w*.06:w*.94,y=top?lb+h*.07:h-lb-h*.05;c.fillText(text,x,y);
  if(e.sub){c.font=font('mono',w*.028,{weight:600});c.fillText(e.sub.toUpperCase(),x,y+(top?w*.05:-w*.055))}if(e.variant!=='minimal'&&Math.floor(info.time*1.6)%2===0){c.textAlign=top?'right':'left';c.fillStyle='#ff4040';c.shadowColor='rgba(255,40,40,.7)';c.fillText('● REC',top?w*.94:w*.06,y)}c.restore()}
};
const groupCache=new WeakMap();
/* Highlight captions: bold white uppercase lines, one word set in an accent-coloured pill.
   pill:     the phrase's key word (a transcript keyword, else its strongest word) gets the pill, on its own line,
             and the pill pops on the instant that word is spoken.
   pillword: the pill jumps to each word as it is spoken.
   Text colour on the pill is picked for contrast, sizes follow the frame (vertical or widescreen), and nothing here
   needs segmentation or any network call, so it costs nothing beyond drawing text. */
const CAP_SKIP=new Set(['the','and','but','that','this','with','from','have','just','your','you','are','was','were','they','them','then','than','what','when','its','it’s',"it's",'our','for','not','all','can','will','into','out','about','been','very','really','like','some','because','recently','actually','literally','basically','going','gonna','there','their','here','where','which','would','could','should','yeah','okay','so','a','an','i','im',"i'm",'to','of','in','on','at','is','it','my','me','we','he','she','do','be','if','or','as','by','up','um','uh']);
function heroIndex(words,emph){let best=-1,score=2;words.forEach(([wd],i)=>{const k=cleanWord(wd);if(!k)return;const sc=(emph.has(k)?100:0)+(CAP_SKIP.has(k)?-50:0)+Math.min(k.length,10);if(sc>score){score=sc;best=i}});return best}
const lum=hex=>{const n=parseInt(String(hex).slice(1),16);if(!Number.isFinite(n))return 1;const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(n>>16&255)+.7152*f(n>>8&255)+.0722*f(n&255)};
/* Caption designs: every template has its own typography, highlight and motion, all drawn by one renderer.
   Layout never collapses: lines wrap to the frame, shrink when a single word is too wide, keep room for highlight
   boxes between lines, and the block is clamped inside the frame (and above any letterbox). */
const CAP_DESIGNS={
 pop:{label:'Pop highlight',case:'upper',font:'sans',weight:900,text:'stroke',hi:'pill',motion:'pop',heroBreak:true},
 jump:{label:'Gliding highlight',case:'upper',font:'sans',weight:900,text:'stroke',hi:'pill',motion:'slide',follow:true,bounce:true},
 slab:{label:'Slab',case:'upper',font:'sans',weight:900,text:'plain',line:'slab',hi:'box',motion:'pop',tilt:-2,heroBreak:true},
 karaoke:{label:'Karaoke fill',case:'upper',font:'sans',weight:900,text:'stroke',hi:'fill',dim:.5,follow:true},
 sticker:{label:'Sticker',case:'lower',font:'sans',weight:900,text:'sticker',hi:'tag',motion:'pop',tilt:-1.5,heroBreak:true},
 tall:{label:'Tall underline',case:'upper',font:'condensed',weight:700,text:'shadow',hi:'underline',motion:'wipe',align:'left',size:1.12,heroBreak:true},
 neon:{label:'Neon',case:'upper',font:'condensed',weight:700,text:'glow',hi:'glow',motion:'flicker',follow:true,size:1.06},
 single:{label:'One word',case:'upper',font:'sans',weight:900,text:'plain',hi:'invert',motion:'pop',reveal:'single',size:1.9,follow:true},
 marker:{label:'Highlighter pen',case:'upper',font:'condensed',weight:700,text:'shadow',hi:'marker',motion:'wipe',size:1.06,heroBreak:true},
 soft:{label:'Soft serif',case:'lower',font:'serif',weight:600,italic:true,text:'softglow',hi:'text',motion:'fade',size:1.05},
 type:{label:'Typewriter',case:'sentence',font:'mono',weight:700,text:'shadow',hi:'underline',motion:'wipe',reveal:'letter',size:.86},
 cinema:{label:'Subtitle bar',case:'sentence',font:'sans',weight:600,text:'plain',line:'bar',hi:'text',size:.8},
 clean:{label:'Fine outline',case:'sentence',font:'sans',weight:700,text:'shadow',hi:'outline',motion:'pop',size:.92},
 bubble:{label:'Chat bubble',case:'sentence',font:'sans',weight:800,text:'dark',line:'bubble',hi:'pill',motion:'pop',size:.9},
 street:{label:'Street bold',case:'none',font:'sans',weight:800,text:'plain',hi:'text',motion:'pop',size:.8},
 glow:{label:'Glow list',case:'none',font:'condensed',weight:400,text:'plain',hi:'text',motion:'pop',size:.8},
 label:{label:'Paper label',case:'none',font:'sans',weight:700,text:'plain',hi:'text',motion:'pop',size:.7},
 editorial:{label:'Editorial',case:'none',font:'sans',weight:600,text:'shadow',hi:'text',motion:'fade',size:.72,heroBreak:true}
};
const BOXY=new Set(['pill','box','tag','invert','outline']);
function designFor(e){return CAP_DESIGNS[e.design]||(e.variant==='pillword'?CAP_DESIGNS.jump:CAP_DESIGNS.pop)}
/* Live editing: while paused, an edit replays the phrase under the playhead (a quick run-through to the current moment)
   so changes are seen animating, and for a moment the nearest phrase is shown even when the playhead sits between captions. */
const EDIT={pulse:-1e9,touched:-1e9,hold:null};const PULSE_S=.7,HOLD_MS=2400;
const editPhase=()=>Math.min(1,(performance.now()-EDIT.pulse)/1000/PULSE_S);
const editHolding=()=>performance.now()-EDIT.touched<HOLD_MS;
function editPulse(replay){EDIT.touched=performance.now();clearTimeout(EDIT.hold);EDIT.hold=setTimeout(()=>E()?.redraw?.(),HOLD_MS+30);
 if(!replay||E()?.isPlaying?.()||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const first=editPhase()>=1;EDIT.pulse=performance.now();
 if(first){const tick=()=>{E()?.redraw?.();if(editPhase()<1)requestAnimationFrame(tick)};requestAnimationFrame(tick)}}
const ALT_WEIGHT={sans:900,serif:700,condensed:400,script:400,mono:700};
/* Editorial captions (Lavender Editorial): compact white words that appear as they are spoken, the key word on its own
   line, larger and in the accent colour. Natural case, so English, Hindi and Hinglish read exactly as spoken. */
/* Paper label captions (Paper Archive): each phrase sits whole in a small white rounded label with bold black type,
   popping in with a slight overshoot and a tiny tilt settle; it leaves with a quick fade. */
function labelCaption(c,e,g,info){const {w,h}=info,s=info.template.style,t=info.time,settle=!info.playing&&!info.exporting;
 // white paper labels, tilted a touch one way then the other like pieces stuck on a collage; the key word (or a figure) gets a gold
 // block swept in behind it the moment it is said
 const words=g.words.map(([wd])=>String(wd).trim()).filter(Boolean);if(!words.length)return;const txt=words.join(' ');
 const start=g.words[0][1],endT=g.words.at(-1)[1]+g.words.at(-1)[2],outK=clamp((t-endT-.05)/.12);if(outK>=1)return;
 const emph=new Set((e.emphasis||[]).map(x=>String(x).toLowerCase())),key=x=>String(x).toLowerCase().replace(/[^\p{L}\p{N}%'’-]/gu,''),weak=/^(someone|something|anyone|anything|everyone|everything|somebody|people|person|thing|things|really|actually|because|about|their|there|these|those|would|could|should|being|going|doing|always|never)$/;
 // one gold word per label at most: a figure first, else the longest key word
 const cand=g.words.map(([wd])=>key(wd)).filter(k=>k&&(/\d/.test(k)||(emph.has(k)&&k.length>=4&&!weak.test(k)))),pickK=cand.find(k=>/\d/.test(k))||cand.sort((a,b)=>b.length-a.length)[0],isK=x=>!!pickK&&key(x)===pickK;
 let fs=Math.min(w,h*.75)*.05*(info.capScale||1);const F=sz=>`700 ${Math.max(1,Math.round(sz))}px 'Inter','Helvetica Neue',Arial,sans-serif`;
 c.save();c.font=F(fs);let tw=c.measureText(txt).width;const maxW=w*.82;if(tw+fs*1.3>maxW){fs*=maxW/(tw+fs*1.3);c.font=F(fs);tw=c.measureText(txt).width}
 const px=fs*.62,py=fs*.42,bw=tw+px*2,bh=fs+py*2,cx=w/2,cy=h*(posY(e)??.8),side=(Math.round(start*7)%2?1:-1);
 const k=settle?1:clamp((t-start+.02)/.2),sc=settle?1:.82+.18*easeBack(k),rot=side*.014+(settle?0:(1-ease(clamp(k*1.4)))*-.06*side);
 c.globalAlpha*=clamp(k*3)*(1-outK);c.translate(cx,cy+outK*fs*.4);c.rotate(rot);c.scale(sc,sc);
 c.shadowColor='rgba(0,0,0,.32)';c.shadowBlur=fs*.55;c.shadowOffsetY=fs*.1;c.fillStyle='#ffffff';rr(c,-bw/2,-bh/2,bw,bh,fs*.32);c.fill();c.shadowColor='transparent';
 c.save();rr(c,-bw/2,-bh/2,bw,bh,fs*.32);c.clip();c.globalAlpha*=.16;c.globalCompositeOperation='multiply';c.drawImage(paperTexture(Math.max(8,Math.round(bw)),Math.max(8,Math.round(bh)),215),-bw/2,-bh/2,bw,bh);c.restore();
 const sp=c.measureText(' ').width;let x=-tw/2;c.textAlign='left';c.textBaseline='middle';const ink=s.ink&&s.ink!=='#ffffff'?s.ink:'#111111';
 words.forEach((wd,i)=>{const ww=c.measureText(wd).width;if(isK(wd)){const at=g.words[i]?.[1]??start,hk=settle?1:easeOut(clamp((t-at+.04)/.18));if(hk>0){c.fillStyle=s.accent||'#c99a2e';const pd=fs*.14;c.beginPath();c.moveTo(x-pd,-fs*.56);c.lineTo(x-pd+(ww+pd*2)*hk,-fs*.6);c.lineTo(x-pd+(ww+pd*2)*hk,fs*.56);c.lineTo(x-pd,fs*.6);c.closePath();c.fill()}}
  c.fillStyle=ink;c.fillText(wd,x,fs*.04);x+=ww+sp});c.restore()}
/* Glow List captions: the key word(s) of each phrase set big in peach condensed capitals with a warm glow; the small connecting words in
   white above (before it) and below (after it), each appearing as it is said. The big words slam in from a little larger; when a second big
   word joins, the line slides to centre. A numbered point or a card on screen takes the place of the caption. */
const GLOW_WEAK=/^(someone|something|anyone|anything|people|thing|things|really|actually|because|about|their|there|these|those|would|could|should|being|going|doing|agar|aapne|aapko|aapki|aapka|apne|apni|unke|jaise|kaise|kyunki|lekin|matlab|wala|wali|hota|hoti|karna|karte|sakti|sakta|raha|rahi|liye|nahi|nahin|aisa|esa|aise|recently|called|this|that|with|from|have|will|your|just|want|apply|chahiye|tumhe|tumko|lagta|kuch|bahut|sabhi|jisme|jismein|milegi|milega)$/;
function glowCaption(c,e,g,info){const {w,h}=info,t=info.time,settle=!info.playing&&!info.exporting,els=info.template.elements;
 if(els.some(x=>(x.kind==='gnumber'||x.kind==='gcards')&&!x.off&&t>=x.start-.02&&t<x.start+x.duration-(x.kind==='gcards'?.4:0)))return;
 const W=g.words.filter(x=>String(x[0]).trim());if(!W.length)return;const endT=W.at(-1)[1]+W.at(-1)[2],outK=settle?0:clamp((t-endT-.08)/.06);if(outK>=1)return;// it cuts out, as in a fast edit
 const emph=new Set((e.emphasis||[]).map(x=>String(x).toLowerCase())),key=x=>String(x).toLowerCase().replace(/[^\p{L}\p{N}%'’-]/gu,''),num=x=>/\d/.test(key(x)),ok=x=>{const k=key(x);return k.length>=4&&!GLOW_WEAK.test(k)};
 // the big span: a figure (with the word after it), else a key word, else the longest real word
 let a=W.findIndex(x=>num(x[0]));if(a<0){let best=-1;W.forEach((x,i)=>{const k=key(x[0]);if(ok(x[0])&&(best<0||(emph.has(k)&&!emph.has(key(W[best][0])))||(emph.has(k)===emph.has(key(W[best][0]))&&k.length>key(W[best][0]).length)))best=i});a=best<0?W.length-1:best}
 // no real key word in this phrase: it stays small, in peach, centred on one line
 const keyish=W.some(x=>num(x[0])||(ok(x[0])&&(emph.has(key(x[0]))||key(x[0]).length>=7)));
 if(!keyish&&W.length>1){const S0=Math.min(w,h*.75)*(info.capScale||1),fs0=S0*.05,cy0=h*(Number.isFinite(e.y)?e.y:.64);c.save();c.globalAlpha*=1-outK;c.font=`700 ${Math.round(fs0)}px 'Plus Jakarta Sans','Inter','Helvetica Neue',Arial,sans-serif`;
  const txt=W.map(x=>String(x[0])),wsm=txt.map(x=>c.measureText(x).width),gap=c.measureText(' ').width,tw=wsm.reduce((p,q)=>p+q,0)+gap*(wsm.length-1);let x=w/2-tw/2;
  W.forEach((wd,i)=>{if(settle||t>=wd[1]-.03){const kk=settle?1:clamp((t-wd[1]+.03)/.22),e2=easeOut(kk);c.save();c.textAlign='left';c.textBaseline='alphabetic';c.lineJoin='round';c.lineWidth=fs0*.16;c.strokeStyle='rgba(40,20,10,.75)';c.globalAlpha*=clamp(kk*2);const yy=cy0+(1-e2)*fs0*.6;c.strokeText(txt[i],x,yy);c.fillStyle='#f8d6b8';c.fillText(txt[i],x,yy);c.restore()}x+=wsm[i]+gap});c.restore();return}
 let b=a;if(W[a+1]&&(num(W[a][0])||(ok(W[a+1][0])&&(emph.has(key(W[a+1][0]))||key(W[a+1][0]).length>=5))))b=a+1;if(W.length===1)a=b=0;
 const pre=W.slice(0,a),big=W.slice(a,b+1),post=W.slice(b+1),S=Math.min(w,h*.75)*(info.capScale||1),cy=h*(Number.isFinite(e.y)?e.y:.64);
 let fb=S*.15;const FB=sz=>`400 ${Math.round(sz)}px ${FONT_STACK.condensed}`,FS=sz=>`600 ${Math.round(sz)}px 'Plus Jakarta Sans','Inter','Helvetica Neue',Arial,sans-serif`;
 c.save();c.font=FB(fb);const bigTxt=big.map(x=>String(x[0]).toUpperCase().replace(/[.,!?;:]+$/,'')),sp=fb*.22;let ws=bigTxt.map(x=>c.measureText(x).width),bw=ws.reduce((p,q)=>p+q,0)+sp*(ws.length-1);
 if(bw>w*.86){const k=w*.86/bw;fb*=k;c.font=FB(fb);ws=bigTxt.map(x=>c.measureText(x).width);bw=ws.reduce((p,q)=>p+q,0)+sp*(ws.length-1)}
 const fs=Math.max(S*.036,fb*.27),seen=x=>settle||t>=x[1]-.03,k=x=>settle?1:clamp((t-x[1]+.03)/.18);
 c.globalAlpha*=1-outK;c.textBaseline='alphabetic';
 // big words sit in their final places from the start; each rises into place as it is said, from dim brown and blurred to bright peach
 const x0=w/2-bw/2;let x=x0;const RISE=.3;
 big.forEach((wd,i)=>{const cx=x+ws[i]/2;x+=ws[i]+sp;if(!seen(wd))return;const kk=settle?1:clamp((t-wd[1]+.03)/RISE),e2=easeOut(kk),dy=(1-e2)*fb*(.42+i*.16);
  c.save();c.font=FB(fb);c.textAlign='center';
  if(kk<1)for(let j=2;j>=1;j--){c.globalAlpha=(1-e2)*.22;c.fillStyle='#b98a6c';c.fillText(bigTxt[i],cx,cy+dy+j*fb*.09*(1-e2))}// vertical motion blur
  c.globalAlpha=.4+.6*e2;c.fillStyle='rgba(66,32,14,.62)';c.fillText(bigTxt[i],cx+fb*.026,cy+dy+fb*.036);// hard drop shadow
  c.fillStyle='#8c6650';c.fillText(bigTxt[i],cx,cy+dy);
  const gr=c.createLinearGradient(0,cy+dy-fb*.75,0,cy+dy);gr.addColorStop(0,'#ffeedf');gr.addColorStop(1,'#f4c7a3');c.globalAlpha=e2;c.shadowColor='rgba(0,0,0,.25)';c.shadowBlur=fb*.12;c.fillStyle=gr;c.fillText(bigTxt[i],cx,cy+dy);c.shadowColor='transparent';c.lineJoin='round';c.lineWidth=fb*.03;c.strokeStyle=gr;c.strokeText(bigTxt[i],cx,cy+dy);c.restore()});// a touch heavier, like the reference's bold condensed
 // small words: before the key words above them, from their left edge; after them below, starting under their right half. Each floats up
 // from grey to white as it is said, a little staggered
 const small=(arr,y,x1)=>{if(!arr.length)return;c.font=FS(fs);const txt=arr.map(x=>String(x[0])),wsm=txt.map(x=>c.measureText(x).width),gap=c.measureText(' ').width,tw=wsm.reduce((p,q)=>p+q,0)+gap*(wsm.length-1);
  let x=Math.max(w*.05,Math.min(x1,w*.95-tw));arr.forEach((wd,i)=>{if(seen(wd)){const kk=settle?1:clamp((t-wd[1]+.03)/.22),e2=easeOut(kk);c.save();c.textAlign='left';c.shadowColor='rgba(0,0,0,.5)';c.shadowBlur=fs*.35;c.shadowOffsetY=fs*.06;
   c.globalAlpha=clamp(kk*2.5);c.fillStyle='#a7a7a7';c.fillText(txt[i],x,y+(1-e2)*fs*.7);c.globalAlpha=e2;c.fillStyle='#ffffff';c.fillText(txt[i],x,y+(1-e2)*fs*.7);c.restore()}x+=wsm[i]+gap})};
 small(pre,cy-fb*.84,big.length?x0+fs*.2:w/2-fb);small(post,cy+fs*1.3,big.length?x0+bw*.42:w/2-fb);c.restore()}
const GEO_STACK="'Plus Jakarta Sans','Poppins','Inter','Helvetica Neue',Arial,sans-serif";
/* Editorial captions (Lavender Editorial): clean geometric white type at chest height. Each word arrives with a short
   horizontal motion-blur smear and its letters brighten left to right as it is spoken; the key word drops to a bigger
   second line in the violet gradient; a single-line phrase gets a glowing lilac swoosh drawn under it; the phrase
   blurs out to the right when it ends. */
function editorialCaption(c,e,g,info){const {w,h}=info,s=info.template.style,emph=new Set(e.emphasis),t=info.time,settle=!info.playing&&!info.exporting;// exports animate too; only a paused preview shows settled words
 const tidy=x=>String(x).replace(/[,;:"“”]+$/g,'').replace(/^["“]+/,'');
 const words=g.words.map(([wd,ws,d])=>({label:tidy(wd),ws,d})).filter(x=>x.label);if(!words.length)return;
 let pi=words.length>1?heroIndex(g.words,emph):0;const unit=Math.min(w,h*.75)*.058*(info.capScale||1),big=unit*1.5;
 // short plain phrases stay on one line (and get the swoosh); a key word that opens the phrase hands the big line to a later word
 if(words.length>1&&words.length<=4&&!g.words.some(([wd])=>emph.has(cleanWord(wd))))pi=-1;
 else if(pi===0&&words.length>=3){const r=heroIndex(g.words.slice(1),emph);if(r>=0)pi=r+1}
 const fS=sz=>`600 ${Math.max(1,Math.round(sz))}px ${GEO_STACK}`,fB=sz=>`700 ${Math.max(1,Math.round(sz))}px ${GEO_STACK}`;
 const L1=pi>0?words.slice(0,pi):[],L2=pi>=0?words.slice(pi):words,two=L1.length>0;const lines=[L1,L2].filter(l=>l.length);
 const maxW=w*.86,gap=unit*.26;let k=1;
 // the second line is the big one (when there are two); a lone line keeps the base size except for its key word
 const bigOf=(li,it)=>two?li===1:words.indexOf(it)===pi&&words.length>1;
 const measure=()=>lines.map((l,li)=>{let x=0;return l.map(it=>{const B=bigOf(lines.length===2?li:(two?1:0),it);c.font=B?fB(big*k):fS(unit*k);const ww=c.measureText(it.label).width;const o={it,x,ww,B,hero:words.indexOf(it)===pi};x+=ww+gap*k*(B?1.15:1);return o})});
 let L=measure();const widest=()=>Math.max(...L.map(l=>{const z=l.at(-1);return z.x+z.ww}));if(widest()>maxW){k=maxW/widest()*.98;L=measure()}
 const heights=L.map(l=>l.some(o=>o.B)?big*1.15*k:unit*1.32*k),total=heights.reduce((a,b)=>a+b,0);
 let top=h*(posY(e)??.5)-total/2;top=Math.max(unit,Math.min(top,h-unit-total));
 const start=words[0].ws,endT=words.at(-1).ws+words.at(-1).d,outK=clamp((t-endT-.02)/.16);if(outK>=1)return;
 c.save();if(introCover.at===t&&introCover.k>0)c.globalAlpha*=1-introCover.k;const capA=c.globalAlpha;c.textBaseline='middle';c.textAlign='left';
 const smearOut=outK*unit*1.2;
 let y=top;L.forEach((l,li)=>{const lw=l.at(-1).x+l.at(-1).ww,x0=w/2-lw/2,yy=y+heights[li]/2;
  for(const o of l){const age=t-o.it.ws+.03;if(age<0&&!settle)continue;if(settle&&age<0)continue;
   const inK=settle?1:ease(clamp(age/.16)),sweep=settle?1:clamp(age/Math.max(.12,Math.min(.32,o.it.d*.9)));
   c.font=o.B?fB(big*k):fS(unit*k);const X=x0+o.x,smear=(1-inK)*unit*(o.hero?1.6:.9);
   let fill=s.ink||'#ffffff';if(o.hero&&words.length>1){const gr=c.createLinearGradient(X,0,X+o.ww,0);gr.addColorStop(0,mixHex(s.accent,'#5b21b6',.25));gr.addColorStop(1,mixHex(s.accent,'#ffffff',.45));fill=gr}
   const base=c.globalAlpha*(1-outK);
   // motion-blur smear: ghost copies trailing from the left on the way in, to the right on the way out
   const ghosts=(smear>.5||smearOut>.5)?4:0;for(let gI=ghosts;gI>=1;gI--){const off=-smear*gI/ghosts+smearOut*gI/ghosts;c.globalAlpha=base*inK*.18;c.fillStyle=fill;c.fillText(o.it.label,X+off-smear*.2,yy)}
   // letters brighten left to right as the word is spoken
   c.shadowColor='rgba(0,0,0,.45)';c.shadowBlur=unit*.35;c.shadowOffsetY=unit*.04;c.fillStyle=fill;
   const chars=[...o.it.label];let cx=X-smear*.2+smearOut;for(let q=0;q<chars.length;q++){const cw=c.measureText(chars[q]).width,lit=clamp(sweep*chars.length*1.15-q);c.globalAlpha=base*inK*(.38+.62*lit);c.fillText(chars[q],cx,yy);cx+=cw}
   c.shadowColor='transparent'}
  // the swoosh under a single-line phrase of three words or more: one smooth tapered ribbon of light whose glowing head
  // follows the words as they are spoken, a faint echo just below, then the tail chases the head away
  if(lines.length===1&&l.length>=3&&!L.some(r=>r.some(o=>o.B))){
   const sx=x0+lw*.1,ex=x0+lw*1.04,last=l.at(-1).it,doneT=last.ws+Math.max(.12,last.d);
   // how far along the line the speech is: the right edge of the word being said, eased inside it
   let reach=0;for(const o of l){const st=o.it.ws-.04;if(t<st)break;const k=ease(clamp((t-st)/Math.max(.12,o.it.d)));reach=(o.x+o.ww*k)/lw}
   const hk=settle?1:clamp(t>=doneT?reach+(1-reach)*ease(clamp((t-doneT)/.22)):reach*1.02),
    life=Math.max(1.1,Math.min(1.8,endT-start)),tk=settle?0:easeInOut(clamp((t-start-.1-life)/.45));
   if(hk>.005&&tk<hk){const P0=[sx,yy+unit*.98],P1=[sx+(ex-sx)*.33,yy+unit*1.22],P2=[sx+(ex-sx)*.7,yy+unit*.8],P3=[ex,yy+unit*.66];
    const bz=u=>{const m=1-u;return [m*m*m*P0[0]+3*m*m*u*P1[0]+3*m*u*u*P2[0]+u*u*u*P3[0],m*m*m*P0[1]+3*m*m*u*P1[1]+3*m*u*u*P2[1]+u*u*u*P3[1]]};
    const lilac=mixHex(s.accent,'#ffffff',.5),deep=mixHex(s.accent,'#5b21b6',.25);c.save();
    const ribbon=(off,wMax,alpha)=>{const N=48,top=[],bot=[];for(let q=0;q<=N;q++){const u=tk+(hk-tk)*q/N,f=q/N,[x,y]=bz(u),[x2,y2]=bz(Math.min(1,u+.002)),dx=x2-x||1e-6,dy=y2-y,dl=Math.hypot(dx,dy)||1,nx=-dy/dl,ny=dx/dl;
       // thin at the tail, full near the head, rounded off at the very tip
       const wv=wMax*(.12+.88*Math.pow(f,1.4))*(f>.94?Math.sqrt(Math.max(0,(1-f)/.06))*.6+.4:1)/2;top.push([x+nx*wv,y+ny*wv+off]);bot.push([x-nx*wv,y-ny*wv+off])}
      const [tx,ty]=bz(tk),[hx,hy]=bz(hk),g=c.createLinearGradient(tx,ty,hx,hy);g.addColorStop(0,`rgba(139,92,246,0)`);g.addColorStop(.35,deep);g.addColorStop(.75,lilac);g.addColorStop(1,'#ffffff');
      c.globalAlpha=capA*(1-outK)*alpha;c.fillStyle=g;c.beginPath();top.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));for(let i=bot.length-1;i>=0;i--)c.lineTo(...bot[i]);c.closePath();c.fill()};
    c.shadowColor=mixHex(s.accent,'#8b5cf6',.3);c.shadowBlur=unit*.7;ribbon(0,unit*.15,1);c.shadowBlur=0;ribbon(0,unit*.05,.9);// glow pass + crisp core
    c.shadowColor=s.accent;c.shadowBlur=unit*.25;ribbon(unit*.2,unit*.055,.42);c.shadowBlur=0;
    // the head: a soft glow and a small turning sparkle while it travels
    const moving=!settle&&hk<.995&&tk===0;if(moving){const [hx,hy]=bz(hk),gl=c.createRadialGradient(hx,hy,0,hx,hy,unit*.6);gl.addColorStop(0,'rgba(255,255,255,.95)');gl.addColorStop(.3,'rgba(221,210,255,.5)');gl.addColorStop(1,'rgba(139,92,246,0)');
     c.globalAlpha=capA*(1-outK);c.fillStyle=gl;c.beginPath();c.arc(hx,hy,unit*.6,0,7);c.fill();const r=unit*.26,ro=t*5;c.fillStyle='#fff';c.beginPath();for(let q=0;q<8;q++){const a2=ro+q*Math.PI/4,rq=q%2?r*.2:r;c.lineTo(hx+Math.cos(a2)*rq,hy+Math.sin(a2)*rq)}c.closePath();c.fill()}
    // sparks shed behind the head, drifting down and fading (seeded per word so they don't flicker)
    if(!settle&&tk===0)for(let q=0;q<6;q++){const u=(q+.5)/6;if(u>hk)continue;const bornAt=start+u*(doneT-start),age=t-bornAt;if(age<0||age>.6)continue;const [px,py]=bz(u),pa=1-age/.6;
     c.globalAlpha=capA*(1-outK)*pa*.85;c.fillStyle=q%2?'#ffffff':lilac;c.beginPath();c.arc(px+Math.sin(q*2.3)*unit*.2*age,py+unit*.5*age,unit*(.045+.03*(q%3))*pa,0,7);c.fill()}
    c.restore()}}
  // a skip / play key word gets a violet play-to-end icon after it
  const hk=l.find(o=>o.hero&&o.B);if(hk&&/^(skip|skipping|play|watch|watching|video|videos|fast|forward)$/i.test(hk.it.label)){const ia=settle?1:ease(clamp((t-hk.it.ws-.08)/.2));if(ia>0){
   const sz=big*k*.52,ix=x0+hk.x+hk.ww+gap*k*.6+(1-ia)*sz*.6,iy=yy;c.save();c.globalAlpha*=ia*(1-outK);const gr=c.createLinearGradient(ix,0,ix+sz,0);gr.addColorStop(0,mixHex(s.accent,'#5b21b6',.2));gr.addColorStop(1,mixHex(s.accent,'#ffffff',.4));
   c.fillStyle=gr;c.beginPath();c.moveTo(ix,iy-sz*.55);c.lineTo(ix+sz*.8,iy);c.lineTo(ix,iy+sz*.55);c.closePath();c.fill();c.fillStyle='#fff';c.fillRect(ix+sz*.9,iy-sz*.55,Math.max(2,sz*.14),sz*1.1);c.restore()}}
  y+=heights[li]});
 // a phrase about time gets a progress slider under it: the knob travels as the words are said
 if(L.length===2&&words.some(o=>/^(time|years?|months?|days?|hours?|minutes?|weeks?|waqt|saal|progress|journey)$/i.test(o.label))){const lw=Math.max(...L.map(r=>r.at(-1).x+r.at(-1).ww))*1.05,sx=w/2-lw/2,sy=top+total+unit*.55;
  const appear=settle?1:ease(clamp((t-start)/.25)),pk=settle?.8:ease(clamp((t-start)/Math.max(.4,endT-start))),kx=sx+lw*pk;c.save();c.globalAlpha*=appear*(1-outK);c.lineCap='round';c.lineWidth=Math.max(1.5,unit*.07);
  c.strokeStyle='rgba(255,255,255,.85)';c.beginPath();c.moveTo(kx,sy);c.lineTo(sx+lw,sy);c.stroke();const g2=c.createLinearGradient(sx,0,kx,0);g2.addColorStop(0,mixHex(s.accent,'#5b21b6',.2));g2.addColorStop(1,s.accent);c.strokeStyle=g2;c.beginPath();c.moveTo(sx,sy);c.lineTo(kx,sy);c.stroke();
  c.shadowColor='rgba(255,255,255,.9)';c.shadowBlur=unit*.5;c.fillStyle='#fff';c.beginPath();c.arc(kx,sy,unit*.24,0,7);c.fill();c.shadowColor='transparent';c.strokeStyle='rgba(120,110,140,.6)';c.lineWidth=Math.max(1,unit*.03);c.beginPath();c.arc(kx,sy,unit*.13,0,7);c.stroke();c.restore()}
 c.restore()}
const mixHex=(a,b,k)=>{const p=x=>[parseInt(x.slice(1,3),16),parseInt(x.slice(3,5),16),parseInt(x.slice(5,7),16)];try{const A=p(a),B=p(b);return `rgb(${A.map((v,i)=>Math.round(v+(B[i]-v)*k)).join(',')})`}catch{return a}};
/* ---------- Street Bold ----------
   Captions: a stacked block high in the frame. The small words are white and light up as they are said; the key word is huge,
   heavy and lowercase in lime or red, and whips in from the side with motion blur. A negation draws a red strike through it. */
const ST_LIME='#e6e21a',ST_RED='#ff2a1f',ST_FONT="'Plus Jakarta Sans','Inter','Helvetica Neue',Arial,sans-serif";
const ST_WEAK=/^(every|even|only|still|really|always|sure|okay|they|they're|theyre|them|you|you're|we|we're|our|his|her|she|him|are|was|were|the|and|but|for|who|what|when|then|than|way|also|very|much|more|some|into|onto|over|ki|ke|ka|hai|hain|aur|toh|bhi)$/;
const ST_NEG=/^(not|never|no|don['’]?t|isn['’]?t|aren['’]?t|won['’]?t|can['’]?t|didn['’]?t|doesn['’]?t|nahi|nahin|mat)$/i;
const stCanv=new Map();function stCanvas(k,w,h){let cv=stCanv.get(k);if(!cv){cv=document.createElement('canvas');stCanv.set(k,cv)}if(cv.width!==w||cv.height!==h){cv.width=Math.max(1,w);cv.height=Math.max(1,h)}return cv}
function stBlurred(info){const {src,geom:g,w,h}=info;if(!src||!g)return null;const sw=Math.max(8,Math.round(w/14)),sh=Math.max(8,Math.round(h/14)),cv=stCanvas('blur',sw,sh),x=cv.getContext('2d');x.drawImage(src,g.x/14,g.y/14,g.dw/14,g.dh/14);return cv}
/* The caption track: each sentence is told in two places at once. Its first phrase sits high, just above the head (behind
   the person when they can be cut out), the next one lands on the chest in front of them, and the two stay up together;
   a third phrase takes the top place again. A new sentence clears both. */
const stPlanCache=new WeakMap();
function streetPlan(e){let p=stPlanCache.get(e);if(p)return p;const G=captionGroups(e),all=e.words||[];p=[];let sent=-1,k=0;
 G.forEach((g,i)=>{const i0=all.indexOf(g.words[0]),prev=i0>0?all[i0-1]:null,fresh=i===0||!prev||/[.!?]$/.test(prev[0])||g.words[0][1]-(prev[1]+prev[2])>.45;
  if(fresh){sent++;k=0}else k++;p.push({g,sent,k,slot:k%2,fresh:k===0})});
 p.forEach((x,i)=>{const lw=x.g.words.at(-1),endT=lw[1]+lw[2],same=p.slice(i+1).filter(y=>y.sent===x.sent),repl=same.find(y=>y.slot===x.slot),last=same.at(-1)||x,ll=last.g.words.at(-1),sEnd=ll[1]+ll[2],nextS=p.find(y=>y.sent===x.sent+1);
  // gone when its place is taken, or when the sentence ends (with a smear straight into the next one, else a fade)
  x.until=repl?repl.g.start:nextS&&nextS.g.start-sEnd<.5?Math.max(nextS.g.start,sEnd+.12):Math.min(sEnd+.45,nextS?nextS.g.start:1e9);x.smear=!!repl||!!(nextS&&nextS.g.start-sEnd<.5);x.endT=endT});
 /* pacing from the speech itself: a phrase starts arriving a beat before its first word (when there is a gap) so it lands on the
    word, never after it; fast talk gets quicker entrances, reveals and exits; a short phrase with time to breathe is big, a long
    one said quickly is smaller so it reads at a glance */
 p.forEach(x=>{x.last=!p.some(y=>y.sent===x.sent&&y.k>x.k)});
 p.forEach((x,i)=>{const w0=x.g.words[0],i0=all.indexOf(w0),prev=i0>0?all[i0-1]:null,gapB=prev?w0[1]-(prev[1]+prev[2]):1;
  x.lead=clamp(gapB*.5,0,.14);const before=p.find(y=>y!==x&&y.until===x.g.start);if(before&&x.lead>0)before.until=Math.max(before.g.start+.2,before.until-x.lead);
  const show=Math.max(.2,x.until-(x.g.start-x.lead)),speak=Math.max(.2,x.endT-x.g.start),chars=x.g.words.reduce((s2,q)=>s2+String(q[0]).length,0)+x.g.words.length-1,avgW=speak/x.g.words.length;
  x.size=clamp(1.12-Math.max(0,chars-10)*.022,.7,1.12)*clamp(.82+.18*Math.min(1,show/1.4),.82,1);
  x.inDur=clamp(.22*Math.min(1,speak/1.1),.09,.22);x.wDur=clamp(.16*Math.min(1,avgW/.3),.07,.16);x.outDur=clamp(Math.min(.13,(x.until-x.endT)*.9),.06,.13)});
 stPlanCache.set(e,p);return p}
/* Layout: every phrase is measured once (real letter heights, so lines sit tight without touching), then placed where it is
   clear of everything else on screen: the other phrase, the call card, the followers list, the edges of the frame. A phrase
   keeps the place it got for its whole life, so nothing jumps; if no place is free it shrinks to fit. */
const stMeasCache=new WeakMap(),stIconPos=new WeakMap();let stLay={t:-1,rects:[]};
function streetMeasure(c,e,x,info,flat=false){const {w,h}=info,acc=info.template?.style?.accent,key0=`${w}x${h}:${info.capScale||1}:${acc}:${(e.emphasis||[]).join(',')}`;
 const kk=key0+(e.stack===false||flat?':ns':''),hit=(stMeasCache.get(x)||{})[kk];if(hit)return hit;const g=x.g;
 const W=g.words.filter(q=>String(q[0]).trim());if(!W.length)return null;
 const emph=new Set((e.emphasis||[]).map(q=>String(q).toLowerCase())),key=q=>String(q).toLowerCase().replace(/[^\p{L}\p{N}%'’-]/gu,''),num=q=>/\d/.test(key(q)),ok=q=>{const k=key(q);return k.length>=3&&!GLOW_WEAK.test(k)&&!ST_WEAK.test(k)};
 let a=W.findIndex(q=>num(q[0]));if(a<0)a=W.findIndex(q=>ok(q[0])&&emph.has(key(q[0])));if(a<0)a=W.findIndex(q=>ok(q[0])&&key(q[0]).length>=4);if(a<0)a=W.findIndex(ok);if(a<0)a=W.length-1;
 let b2=-1;if(W.length>=3)W.forEach((q,i)=>{if(i>a&&b2<0&&ok(q[0])&&(emph.has(key(q[0]))||key(q[0]).length>=6))b2=i});
 const clean=q=>String(q).replace(/[.,!?;:"“”]+$/g,'').replace(/^["“]+/,'');const neg=W.findIndex(q=>ST_NEG.test(key(q[0])));
 const lone=W.length===1&&key(W[a][0]).length<=7&&!num(W[a][0]);
 const LIME=/^#[0-9a-f]{6}$/i.test(acc||'')?acc:ST_LIME;// your accent colour leads; red is the second voice
 const col=lone?'#ffffff':neg>=0?LIME:(Math.round(g.start*7)%3===1?ST_RED:LIME);
 const S=Math.min(w,h*.75)*(info.capScale||1),fs=S*.088*(x.size||1),bigBase=S*.2*(x.size||1);
 /* the power stack (the top phrase of a sentence, as in the reference): every strong word on its own line, each scaled to a width,
    growing down the stack: the key word large in colour, the middle ones big and white, the last one a giant pale word that
    nearly fills the frame (and tucks behind the head); the little linking words stay thin */
 const strong=W.map((q,i)=>i).filter(i=>ok(W[i][0])||num(W[i][0]));
 const stack=!flat&&e.stack!==false&&x.slot===0&&!lone&&W.length>=2&&W.length<=5&&strong.length>=2&&strong.includes(a);
 let bigSet=new Set([a,...(b2>=0?[b2]:[])]),giant=-1;
 if(stack){const others=strong.filter(i=>i!==a),last=others.at(-1);const keep=[a,last,...others.filter(i=>i!==last).slice(0,1)];bigSet=new Set(keep);giant=Math.max(...keep)===a?-1:Math.max(...keep);b2=-1}
 const toks=W.map((q,i)=>({x:q,i,big:bigSet.has(i),role:i===a?'key':i===giant?'giant':bigSet.has(i)?(stack?'mid':'b2'):'small',txt:clean(q[0])})),lines=[];for(const k of toks){const L=lines.at(-1);if(!k.big&&L&&!L.big)L.ws.push(k);else lines.push({big:k.big,role:k.role,ws:[k]})}
 c.save();
 for(const L of lines){if(L.big){c.font=`800 ${Math.round(bigBase)}px ${ST_FONT}`;const nw=Math.max(1,c.measureText(L.ws[0].txt).width);
   if(stack){const tgt=L.role==='giant'?.88:L.role==='key'?(giant<0?.8:.64):.5;L.fs=Math.min(S*.4,bigBase*w*tgt/nw)}else L.fs=bigBase*Math.min(1,w*.86/nw)}else L.fs=fs;
  c.font=L.big?`800 ${Math.round(L.fs)}px ${ST_FONT}`:`300 ${Math.round(L.fs)}px ${ST_FONT}`;L.font=c.font;L.sp=c.measureText(' ').width*(L.big?1:1.1);L.wd=L.ws.map(k=>c.measureText(k.txt).width);L.tw=L.wd.reduce((s2,v)=>s2+v,0)+L.sp*(L.ws.length-1);
  // how far the letters of this line really reach above and below the baseline
  const m=c.measureText(L.ws.map(k=>k.txt).join(' '));L.asc=Number.isFinite(m.actualBoundingBoxAscent)&&m.actualBoundingBoxAscent>0?m.actualBoundingBoxAscent:L.fs*.74;L.desc=Number.isFinite(m.actualBoundingBoxDescent)?Math.max(0,m.actualBoundingBoxDescent):L.fs*.2}
 c.restore();
 // a lone short word after the big one sits flush right ("show / up"); everything else is flush left
 const bw=Math.max(...lines.map(L=>L.tw)),n=lines.length;lines.forEach((L,li)=>{L.x=li===n-1&&li>0&&!L.big&&L.ws.length===1&&lines[li-1].big?bw-L.tw:0});
 // a stack is set tight, the lines nearly touching; in a stack every line is centred
 if(stack)lines.forEach(L=>{L.x=(bw-L.tw)/2});
 const gap=stack?S*.004:S*.012;let y=0;lines.forEach((L,li)=>{y+=(li?gap:0)+L.asc;L.base=y;y+=L.desc});const total=y;
 const fit=Math.min(1,w*.92/Math.max(1,bw),h*(stack?.44:.34)/Math.max(1,total));// never wider than the frame, never taller than a third of it (a stack a little more)
 const m={W,a,b2,neg,num:num(W[a][0]),col,S,lines,bw,total,fit,stack};const cm=stMeasCache.get(x)||{};cm[kk]=m;stMeasCache.set(x,cm);return m}
const stOverlap=(r,q)=>Math.max(0,Math.min(r.x+r.w,q.x+q.w)-Math.max(r.x,q.x))*Math.max(0,Math.min(r.y+r.h,q.y+q.h)-Math.max(r.y,q.y));
// where the cards sit (matching how they are drawn), with a little breathing room
function streetObstacles(info,a,b,withText=true){const {w,h}=info,S=Math.min(w,h),pad=S*.03,out=[];
 for(const e of info.template.elements){if(e.off||e.type!=='scene'||e.start>=b||e.start+e.duration<=a)continue;
  if(e.kind==='scall'||e.kind==='slist'){const r=stCardRect(e.kind,info);out.push({x:r.x-pad-(e.kind==='slist'?r.w*.08:0),y:r.y-pad,w:r.w+pad*2+(e.kind==='slist'?r.w*.08:0),h:r.h+pad*2+(e.kind==='slist'?h*.03:0)})}}
 if(withText)for(const z of stTextZones(info,a,b))out.push(z);
 return out}
/* Where the speaker's face is (from the person cut-out), shared by everything that must not cover it */
let stHead=null;const stHeadNow=info=>stHead&&Math.abs(stHead.t-info.time)<.8?stHead.y:null;
/* The call card and followers list make room for the face: above the head when it fits (smaller if needed), otherwise
   beside or below it. Drawing and caption placement both use this. */
function stCardRect(kind,info){const {w,h}=info,S=Math.min(w,h),hd=stHeadNow(info);
 if(kind==='scall'){const cw=Math.min(w*.5,S*.52),chh=cw*1.02,dx=w/2-cw/2,dy=h*.1;if(hd==null)return {x:dx,y:dy,w:cw,h:chh,sc:1,dx,dy};
  const room=hd-h*.05;if(room>=chh*.55){const sc=Math.min(1,room/chh),y=Math.max(h*.025,Math.min(dy,hd-h*.02-chh*sc));return {x:w/2-cw*sc/2,y,w:cw*sc,h:chh*sc,sc,dx,dy}}
  const sc=.52;return {x:w*.97-cw*sc,y:clamp(hd+h*.02,h*.03,h*.8),w:cw*sc,h:chh*sc,sc,dx,dy}}
 const pw=w*.56,ph=h*.44,dx=w*.97-pw,dy=h*.05;if(hd==null)return {x:dx,y:dy,w:pw,h:ph,sc:1,dx,dy};
 const room=hd-h*.07;if(room>=ph*.5){const sc=Math.min(1,room/ph);return {x:w*.97-pw*sc,y:dy,w:pw*sc,h:ph*sc,sc,dx,dy}}
 const sc=.58;return {x:w*.97-pw*sc,y:clamp(hd+h*.24,h*.05,h*.9-ph*sc),w:pw*sc,h:ph*sc,sc,dx,dy}}
/* Text already burnt into the footage (its own subtitles, titles, screen text): each video is sampled once in the background
   at a dozen moments, rows that hold outlined bright text in enough of them become a zone the captions keep out of. */
const stZones=new Map();let stZoneVer=0;
function stTextRows(px,W,H){const out=new Uint8Array(H),lum=i=>px[i]*.3+px[i+1]*.59+px[i+2]*.11;
 for(let r=0;r<H;r++){let tr=0,br=0,prev=lum(r*W*4);for(let x=1;x<W;x++){const l=lum((r*W+x)*4);if((prev>200&&l<90)||(prev<90&&l>200))tr++;if(l>200)br++;prev=l}
  out[r]=tr>=8&&br>=W*.06&&br<=W*.55?1:0}
 const sm=new Uint8Array(H);for(let r=0;r<H;r++)sm[r]=out[r]&&((r>0&&out[r-1])||(r<H-1&&out[r+1]))?1:0;
 let r0=-1;for(let r=0;r<=H;r++){const o=r<H&&sm[r];if(o&&r0<0)r0=r;if(!o&&r0>=0){if(r-r0>H*.13)for(let k=r0;k<r;k++)sm[k]=0;r0=-1}}return sm}
async function stScan(url,co,z){try{const v=document.createElement('video');v.muted=true;v.playsInline=true;v.preload='auto';if(co)v.crossOrigin=co;v.src=url;
  await new Promise((res,rej)=>{v.onloadeddata=res;v.onerror=rej;setTimeout(rej,20000)});const d=v.duration||0;if(!(d>0))throw 0;
  const W=72,H=128,cv=document.createElement('canvas');cv.width=W;cv.height=H;const x=cv.getContext('2d',{willReadFrequently:true}),N=Math.max(6,Math.min(72,Math.round(d/.5)));z.samples=[];
  for(let i=0;i<N;i++){const tt=Math.min(d-.05,d*(i+.5)/N);v.currentTime=tt;await new Promise(r=>{const f=()=>{v.removeEventListener('seeked',f);r()};v.addEventListener('seeked',f);setTimeout(r,3000)});
   x.drawImage(v,0,0,W,H);z.samples.push({t:tt,rows:stTextRows(x.getImageData(0,0,W,H).data,W,H)})}
  z.H=H;v.removeAttribute('src');v.load()}catch{z.samples=[]}z.done=true;stZoneVer++;window.ReplotreTemplates?.rerender?.()}
// the text near this moment only (a screen recording later in the same clip does not push captions around now)
function stTextZones(info,a=info.time,b=info.time){const v=info.src,g=info.geom;if(!v||!g||v.tagName!=='VIDEO')return [];const url=v.currentSrc||v.src;if(!url)return [];
 let z=stZones.get(url);if(!z){z={done:false};stZones.set(url,z);stScan(url,v.crossOrigin,z)}if(!z.done||!z.samples?.length)return [];
 const off=(v.currentTime||0)-info.time,sa=a+off-2,sb=b+off+2,near=z.samples.filter(q=>q.t>=sa&&q.t<=sb);if(!near.length)return [];
 const H=z.H,on=new Uint8Array(H);for(const q of near)for(let r=0;r<H;r++)if(q.rows[r])on[r]=1;
 const out=[];let r0=-1;for(let r=0;r<=H;r++){const o=r<H&&on[r];if(o&&r0<0)r0=r;if(!o&&r0>=0){if(r-r0>=2){const ya=Math.max(0,r0-3)/H,yb=Math.min(H,r+3)/H;/* padded: text that moves between samples is still covered */out.push({x:0,y:g.y+ya*g.dh,w:info.w,h:(yb-ya)*g.dh,text:true})}r0=-1}}
 // a punch-in during this phrase moves the footage's own text: follow it (same zoom and centre as the punch-in)
 const mid=(a+b)/2,zm=(info.template?.elements||[]).find(e=>e.kind==='gzoom'&&!e.off&&mid>=e.start&&mid<e.start+e.duration);
 if(zm){const hd=stHeadNow(info),z=Math.min(1.3,Math.max(1.04,+zm.value||1.14))*1.006,py=hd!=null?clamp(hd+info.h*.1,info.h*.2,info.h*.55):info.h*.36;for(const r of out){r.y=py+(r.y-py)*z;r.h*=z}}
 return out.filter(r=>r.y<info.h&&r.y+r.h>0)}
function streetPlace(e,x,m,slot,info,taken){const {w,h}=info,top0=h*.035,bot=h*.86,gap=m.S*.03;
 // the head: found this frame, else recently, else the last place it was seen (a talking head barely moves)
 const hd=info.headY??stHeadNow(info)??stHead?.y??null,LL=m.lines.at(-1),BL=m.lines.filter(L=>L.big).at(-1)||LL,lastH=Math.max(LL.asc+LL.desc,(BL.asc+BL.desc)*.75),obs=streetObstacles(info,x.g.start,x.until);
 // the first phrase tucks behind the head: the head covers the lower part of its last line (about 40%, never more than 55%,
 // so it still reads); a phrase in front keeps off the face
 // only while the speaker is really being cut out over the words (depth passes); otherwise the words would just cover the head
 const tuck=slot===0&&hd!=null&&!Number.isFinite(e.y)&&e.behind&&info.headY!=null&&!!(info.behindPass||info.frontPass);
 const guard=sc=>tuck?[{x:w*.2,y:hd+lastH*sc*.65,w:w*.6,h:h*.4}]:hd!=null?[{x:w*.26,y:hd-h*.012,w:w*.48,h:h*.23}]:[];// in front: off the whole head, hair included
 const rect=(y,sc)=>{const bw=m.bw*sc*1.05,bh=m.total*sc*1.05;return {x:clamp(w/2-bw/2,w*.04,Math.max(w*.04,w*.96-bw)),y,w:bw+w*.03,h:bh}};
 const prefFor=sc=>{let p0;if(slot===0){const fixed=Number.isFinite(e.y)?h*e.y-m.total*sc/2:null;p0=fixed??(hd!=null?hd+lastH*sc*.4-m.total*sc:h*.2-m.total*sc/2)}else p0=(hd!=null?clamp(hd+h*.3,h*.52,h*.78):h*.63)-m.total*sc/2;return clamp(p0,top0,bot-m.total*sc)};
 // tucking behind the head matters more than size: that phrase may shrink further to keep its place
 for(const sc0 of tuck?[1,.88,.76,.66,.58]:[1,.88,.76]){const sc=sc0*m.fit,tot=m.total*sc*1.05,all=[...obs,...guard(sc),...taken],pref=prefFor(sc);
  const fits=r=>r.y>=top0-1&&r.y+r.h<=bot+1&&all.every(q=>stOverlap(r,q)<=1);
  // the preferred place, then just below or above anything in the way, nearest first
  const cands=[pref];for(const q of all){const gq=q.text?m.S*.008:gap;cands.push(q.y+q.h+gq,q.y-gq-tot)}const sorted=[...new Set(cands.map(v=>Math.round(clamp(v,top0,bot-tot))))].sort((p,q)=>Math.abs(p-pref)-Math.abs(q-pref));
  for(const y of sorted){const r=rect(y,sc);if(fits(r))return {x:r.x,y,sc,r,o:0,behind:tuck&&y+m.total*sc<=hd+lastH*sc*.7+2}}
  // a head too high to tuck behind (a close-up): try the phrase as a front one instead, off the face
  if(tuck&&sc0===.58){const fg=[{x:w*.28,y:hd-h*.02,w:w*.44,h:h*.24}],all2=[...obs,...fg,...taken],ok2=r=>r.y>=top0-1&&r.y+r.h<=bot+1&&all2.every(q=>stOverlap(r,q)<=1);
   const c2=[top0,...all2.flatMap(q=>[q.y+q.h+gap,q.y-gap-tot])].map(v=>Math.round(clamp(v,top0,bot-tot))).sort((p,q)=>Math.abs(p-pref)-Math.abs(q-pref));for(const y of c2){const r=rect(y,sc);if(ok2(r))return {x:r.x,y,sc,r,o:0,behind:false}}}}
 // nothing free: the spot with the least overlap, at the smallest size
 const sc=.76*m.fit,all=[...obs,...guard(sc),...taken],pref=prefFor(sc);let best=null;for(let y=top0;y<=bot-m.total*sc;y+=h*.02){const r=rect(y,sc),ov=all.reduce((s2,q)=>s2+stOverlap(r,q),0),o=ov+Math.abs(y-pref)*.01;if(!best||o<best.o)best={x:r.x,y,sc,r,o,ov,behind:tuck&&y+m.total*sc<=hd+lastH*sc*.6+2}}return best}
const stPlaceCache=new WeakMap();
function streetTrack(c,e,info){const t=info.time,settle=!info.playing&&!info.exporting;const P=streetPlan(e);if(!P.length)return;
 let live=P.filter(x=>t>=x.g.start-(x.lead||0)-.02&&t<x.until);
 if(!live.length&&settle){// paused between phrases: show the nearest one, finished
  const n=P.reduce((b,x)=>Math.abs(x.g.start-t)<Math.abs(b.g.start-t)?x:b,P[0]);if(Math.abs(n.g.start-t)<1.2)live=[n]}
 // the top phrase is placed first, then the chest one around it; an older phrase keeps its place and the new one works around it
 live=[...live].sort((p,q)=>p.g.start-q.g.start);const taken=[],placed=[];let obsNow=null;
 for(const x of live){const m=streetMeasure(c,e,x,info);if(!m)continue;
  // keep the place a phrase was given (only the head may nudge it a little), so nothing jumps while it is up
  const hk=info.headY==null?null:Math.round(info.headY/(info.h*.04)),mode=hk==null?'n':'d',base=`${info.w}x${info.h}:${mode}:${stZoneVer}`,ck=`${base}:${hk}:${taken.map(r=>Math.round(r.y)).join(',')}`;
  // one remembered place per mode (with and without the speaker cut out), so a frame rendered before the cut-out is ready doesn't move it
  let ent=stPlaceCache.get(x);if(!ent){ent={};stPlaceCache.set(x,ent)}let pl=ent[mode];
  // a phrase already up stays where it is: when another leaves, or the head moves a little (the tracking follows it), unless something now sits in its way
  if(pl&&pl.k!==ck&&pl.base===base&&pl.p&&(hk==null||pl.hk==null||Math.abs(hk-pl.hk)<=2)&&taken.every(r=>stOverlap(pl.p.r,r)<=1)&&(obsNow||(obsNow=streetObstacles(info,t,t+.01))).every(r=>stOverlap(pl.p.r,r)<=1))pl.k=ck;
  if(!pl||pl.k!==ck){let p2=streetPlace(e,x,m,x.slot,info,taken),m2=m;
   // a power stack that finds no clean spot (smaller included) gives way to the compact layout for this phrase
   if(m.stack&&p2&&p2.o>0){const mf=streetMeasure(c,e,x,info,true),pf=mf&&streetPlace(e,x,mf,x.slot,info,taken);if(pf&&(pf.o===0||pf.o<p2.o)){p2=pf;m2=mf}}
   pl={k:ck,base,hk,p:p2,m:m2,hy:info.headY??null};ent[mode]=pl}
  const mm=pl.m||m;
  let p=pl.p;if(!p)continue;
  // no clear place left: the newest phrase wins and whatever it would land on gives way
  if(p.o>0&&placed.length){const keep=[];for(const q of placed)if(stOverlap(q.p.r,p.r)<=1)keep.push(q);if(keep.length<placed.length){placed.length=0;placed.push(...keep);taken.length=0;taken.push(...keep.map(q=>q.p.r));
    const p2=streetPlace(e,x,mm,x.slot,info,taken);pl={k:`${base}:${hk}:${taken.map(r=>Math.round(r.y)).join(',')}`,p:p2,m:mm,base,hk,hy:info.headY??null};ent[mode]=pl;p=p2;if(!p)continue}}
  taken.push(p.r);placed.push({x,m:mm,p,hy:pl.hy})}
 /* tracked to the speaker: the words move with the person across the frame (and the tucked phrase rides with the head up and down),
    smoothly, as far as they can without touching a card, burnt-in text or the other phrase */
 if(info.headX!=null&&placed.length){const {w,h}=info,obsNow=streetObstacles(info,t,t+.01),done=[];
  for(const q of placed){const r0=q.p.r,want=clamp((info.headX-w/2)*.8,-w*.3,w*.3),dy=q.p.behind&&q.hy!=null&&info.headY!=null?clamp(info.headY-q.hy,-h*.05,h*.05):0;let best=null;
   for(const f of [1,.66,.33,0]){const nx=clamp(r0.x+want*f,w*.03,Math.max(w*.03,w*.97-r0.w)),r={...r0,x:nx,y:r0.y+dy};if([...obsNow,...done].every(o=>stOverlap(r,o)<=1)){best=r;break}}
   if(!best)best={...r0};done.push(best);if(best.x!==r0.x||best.y!==r0.y)q.p={...q.p,x:q.p.x+(best.x-r0.x),y:q.p.y+(best.y-r0.y),r:best}}}
 // the frosted plate is decided on what is under the words right now
 if(placed.length){const on=obsNow||(obsNow=streetObstacles(info,t,t+.01));for(const q of placed){const ov=on.reduce((s2,o)=>s2+stOverlap(q.p.r,o),0);if(ov!==q.p.ov)q.p={...q.p,ov}}}
 if(info.src)stLay={t,w:info.w,h:info.h,pass:info.behindPass?'behind':info.frontPass?'front':'normal',rects:placed.map(q=>({...q.p.r,slot:q.x.slot,behind:!!q.p.behind,ov:q.p.ov||0})),obs:streetObstacles(info,t,t+.01),head:info.headY??stHeadNow(info)};
 for(const {x,m,p} of placed){// the top phrase goes behind the person, the chest one in front (when the person can be cut out)
  const front=!p.behind;if(front&&info.behindPass)continue;if(!front&&info.frontPass)continue;streetBlock(c,e,x,m,p,info)}}
const stTexCache=new Map();let stTexScratch=null;
const stHash=s2=>{let hh=2166136261;for(const ch of String(s2))hh=Math.imul(hh^ch.charCodeAt(0),16777619);return hh>>>0};
const stRand=seed=>()=>{seed=(Math.imul(seed^(seed>>>15),2246822507)+0x9e3779b9)>>>0;return seed/4294967296};
function stTexWord(c,txt,L,fill,shine){const tr=c.getTransform(),sx=clamp(Math.hypot(tr.a,tr.b),.4,3),key=`${txt}|${L.font}|${fill}|${Math.round(sx*8)}`,live=shine<1;
 if(!live&&stTexCache.has(key))return stTexCache.get(key);
 c.save();c.font=L.font;const wd=c.measureText(txt).width;c.restore();const pad=L.fs*.12,asc=L.asc*1.2+pad,desc=L.desc*1.3+pad,W2=Math.ceil((wd+pad*2)*sx),H2=Math.ceil((asc+desc)*sx);
 const cv=live?(stTexScratch||(stTexScratch=document.createElement('canvas'))):document.createElement('canvas');cv.width=W2;cv.height=H2;const x=cv.getContext('2d');x.scale(sx,sx);x.font=L.font;x.textBaseline='alphabetic';
 let f=fill;if(live){const gr=x.createLinearGradient(pad,asc-L.fs*.7,pad+wd,asc),bp=-.12+1.24*shine;gr.addColorStop(0,fill);gr.addColorStop(clamp(bp-.06),fill);gr.addColorStop(clamp(bp),'#fffde8');gr.addColorStop(clamp(bp+.06),fill);gr.addColorStop(1,fill);f=gr}
 x.fillStyle=f;x.fillText(txt,pad,asc);x.globalCompositeOperation='source-atop';const R=stRand(stHash(txt)),bw=wd+pad*2,bh=asc+desc;
 // dry-brush streaks across the letters, a soft light from the top, and fine grain
 for(let q=0;q<22;q++){const cx=R()*bw,cy=R()*bh,rr=L.fs*(.12+R()*.32),dk=R()<.6,gr=x.createRadialGradient(cx,cy,0,cx,cy,rr);gr.addColorStop(0,dk?`rgba(0,0,0,${(.08+R()*.12).toFixed(3)})`:`rgba(255,255,255,${(.07+R()*.1).toFixed(3)})`);gr.addColorStop(1,'rgba(0,0,0,0)');x.fillStyle=gr;x.fillRect(cx-rr,cy-rr,rr*2,rr*2)}
 x.lineCap='round';for(let q=0;q<12;q++){const xx=R()*bw,yy=R()*bh,ln=L.fs*(.2+R()*.6),an=-.5+R()*.35;x.strokeStyle=R()<.5?`rgba(0,0,0,${(.06+R()*.08).toFixed(3)})`:`rgba(255,255,255,${(.05+R()*.08).toFixed(3)})`;x.lineWidth=L.fs*(.02+R()*.05);x.beginPath();x.moveTo(xx,yy);x.quadraticCurveTo(xx+Math.cos(an)*ln*.5,yy+Math.sin(an)*ln*.5+L.fs*.04,xx+Math.cos(an)*ln,yy+Math.sin(an)*ln);x.stroke()}
 const lg=x.createLinearGradient(0,0,0,bh);lg.addColorStop(0,'rgba(255,255,255,.16)');lg.addColorStop(.55,'rgba(255,255,255,0)');lg.addColorStop(1,'rgba(0,0,0,.14)');x.fillStyle=lg;x.fillRect(0,0,bw,bh);
 for(let q=0;q<Math.round(bw*bh/(L.fs*L.fs)*90);q++){x.fillStyle=R()<.5?'rgba(0,0,0,.22)':'rgba(255,255,255,.18)';const r=L.fs*(.004+R()*.009);x.fillRect(R()*bw,R()*bh,r,r)}
 const out={cv,x:-pad,y:-asc,w:bw,h:bh};if(!live){if(stTexCache.size>60)stTexCache.delete(stTexCache.keys().next().value);stTexCache.set(key,out)}return out}
/* hand-drawn white line doodles that draw themselves on as the word is said: a house around home words, twinkling sparkles around
   strong words, a hand-drawn underline under the word that closes some sentences */
const ST_HOME=/^(home|homes|house|houses|housing|property|properties|listing|listings|apartment|apartments|condo|condos|villa|ghar|makaan|flat|flats)$/i;
const ST_SPARK=/^(sell|sells|selling|sold|best|more|want|everything|free|new|win|wins|money|million|millions|billion|grow|growth|viral|top|first|love|amazing|huge|perfect|dream|dreams|success|rich|famous|thousands|hazaar|hazaaron|lakhs|crore|crores|followers|brand|brands|deals|paid|bigger|better|fast|faster|easy|secret|magic|results)$/i;
function stDoodleKind(e,x,m){if(x.doodle!==undefined)return x.doodle;const {W,a,neg}=m,clean=i=>String(W[i]?.[0]||'').replace(/[^\p{L}\p{N}]/gu,'');let d=null;
 const hi=W.findIndex((q,i)=>ST_HOME.test(clean(i)));
 if(hi>=0)d={k:'house',i:hi};else if(m.num||neg>=0)d=null;else if(a>=0&&ST_SPARK.test(clean(a)))d={k:'spark',i:a};
 else if(a>=0&&x.last&&x.sent%2===1&&clean(a).length>=4)d={k:'line',i:a};else if(a>=0&&x.fresh&&stHash(clean(a))%5===0)d={k:'spark',i:a};
 x.doodle=d;return d}
function stDoodles(c,e,x,m,boxes,info,settle){const d=stDoodleKind(e,x,m);if(!d)return;const kb=boxes.find(q=>q.i===d.i);if(!kb)return;const t=info.time,t0=m.W[d.i][1]+.04,S=m.S;
 const k=settle?1:clamp((t-t0)/.42);if(k<=0)return;const ek=easeOut(k);
 c.save();c.strokeStyle='#ffffff';c.fillStyle='#ffffff';c.lineCap='round';c.lineJoin='round';c.lineWidth=Math.max(1.5,S*.0075);c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=S*.008;
 const poly=(pts,kk)=>{let L2=0;const seg=[];for(let q=1;q<pts.length;q++){const l=Math.hypot(pts[q][0]-pts[q-1][0],pts[q][1]-pts[q-1][1]);seg.push(l);L2+=l}let left=L2*kk;c.beginPath();c.moveTo(...pts[0]);
  for(let q=1;q<pts.length&&left>0;q++){const l=seg[q-1],f=Math.min(1,left/l);c.lineTo(pts[q-1][0]+(pts[q][0]-pts[q-1][0])*f,pts[q-1][1]+(pts[q][1]-pts[q-1][1])*f);left-=l}c.stroke()};
 if(d.k==='house'){// an outline house drawn over the end of the word, slightly crooked like a marker sketch
  const hh=kb.h*1.35,hw=hh*.95,cx=kb.x+kb.w-hw*.32,by=kb.y+kb.h*1.12,lx=cx-hw/2,rx=cx+hw/2,wy=by-hh*.58,ay=by-hh*1.02;
  c.translate(cx,by);c.rotate(-.035);c.translate(-cx,-by);
  poly([[lx+hw*.04,by],[lx,wy],[cx,ay],[rx,wy+hh*.02],[rx-hw*.02,by],[lx+hw*.04,by+hh*.01]],ek);
  if(k>.75)poly([[rx-hw*.3,wy-hh*.2],[rx-hw*.3,wy-hh*.36],[rx-hw*.17,wy-hh*.36],[rx-hw*.17,wy-hh*.1]],clamp((k-.75)/.25))}
 else if(d.k==='line'){// a quick marker underline with a little flick at the end
  const y0=kb.y+kb.h*1.06,x0=kb.x-kb.w*.03,x1=kb.x+kb.w*1.04,pts=[];for(let q=0;q<=24;q++){const f=q/24;pts.push([x0+(x1-x0)*f,y0+Math.sin(f*Math.PI)*kb.h*.06-f*kb.h*.05])}pts.push([x1-kb.w*.1,y0+kb.h*.04]);
  c.strokeStyle=m.col;c.lineWidth=Math.max(2,S*.011);poly(pts,ek)}
 else{// twinkling sparkles: four-point stars and little plus marks around the word, popping in one after another
  const R=stRand(stHash(m.W[d.i][0])),spots=[[-.06,-.2],[1.04,-.05],[.84,1.05],[.3,1.12],[.62,-.28]].map(([u,v])=>[kb.x+kb.w*(u+(R()-.5)*.06),kb.y+kb.h*(v+(R()-.5)*.08),R()]);
  spots.forEach(([px,py,r],q)=>{const kq=settle?1:clamp((t-t0-q*.06)/.22);if(kq<=0)return;const tw=settle?1:.75+.25*Math.sin((t-t0)*9+q*1.7),sz=S*(.016+r*.014)*easeOut(kq)*(kq<1?1+.4*Math.sin(kq*Math.PI):1)*tw;
   c.save();c.translate(px,py);c.rotate((t-t0)*.8*(q%2?1:-1)+r);if(q%2===0){c.beginPath();for(let s3=0;s3<4;s3++){const an=s3*Math.PI/2;c.lineTo(Math.cos(an)*sz,Math.sin(an)*sz);c.quadraticCurveTo(Math.cos(an+Math.PI/4)*sz*.16,Math.sin(an+Math.PI/4)*sz*.16,Math.cos(an+Math.PI/2)*sz,Math.sin(an+Math.PI/2)*sz)}c.fill()}
   else{c.lineWidth=Math.max(1.2,S*.005);c.beginPath();c.moveTo(-sz*.8,0);c.lineTo(sz*.8,0);c.moveTo(0,-sz*.8);c.lineTo(0,sz*.8);c.stroke();c.beginPath();c.arc(sz*1.1,-sz*1.1,sz*.12,0,7);c.fill()}c.restore()})}
 c.restore()}
function stBurst(c,kb,kk,col,S,word){const cx=kb.x+kb.w/2,cy=kb.y+kb.h*.55,ek=easeOut(kk),fade=1-kk,R=stRand(stHash(word)+7);
 c.save();c.globalCompositeOperation='lighter';const rr=Math.max(kb.w*.62,kb.h)*(.55+.6*ek),gr=c.createRadialGradient(cx,cy,0,cx,cy,rr);gr.addColorStop(0,col);gr.addColorStop(1,'rgba(0,0,0,0)');
 c.globalAlpha*=.42*fade*fade;c.translate(cx,cy);c.scale(1,.55);c.translate(-cx,-cy);c.fillStyle=gr;c.beginPath();c.arc(cx,cy,rr,0,7);c.fill();c.restore();
 c.save();c.strokeStyle='#ffffff';c.lineCap='round';c.lineWidth=Math.max(1.2,S*.0055);c.globalAlpha*=fade;
 for(let q=0;q<12;q++){const an=q/12*Math.PI*2+(R()-.5)*.35,ox=Math.cos(an),oy=Math.sin(an)*.62,r1=kb.w*.5+kb.h*.15+ek*kb.h*(.5+R()*.4),ln=kb.h*(.18+R()*.22)*(1-ek*.7);
  if(Math.abs(oy)>.45&&q%2)continue;c.beginPath();c.moveTo(cx+ox*r1,cy+oy*r1*(kb.h/kb.w+.6));c.lineTo(cx+ox*(r1+ln),cy+oy*(r1+ln)*(kb.h/kb.w+.6));c.stroke()}
 c.restore()}
function streetBlock(c,e,x,m,p,info){const {w,h}=info,t=info.time,settle=!info.playing&&!info.exporting,g=x.g;const {W,a,b2,neg,col,S,lines,bw,total}=m;
 const fresh=x.fresh,oD=x.outDur||.13,outK=settle?0:clamp((t-(x.until-oD))/oD);if(outK>=1)return;const smear=x.smear,wD=x.wDur||.16;
 c.save();
 const life=clamp((t-g.start)/Math.max(.6,x.until-g.start)),drift=settle?0:life*w*.03,grow=p.sc*(1+(settle?0:life*.04));
 const inK=settle||!fresh?1:easeOut(clamp((t-(g.start-(x.lead||0))+.03)/(x.inDur||.22))),slide=(1-inK)*-w*.8;
 const ox=p.x+drift+slide+(smear?outK*outK*w*.3:0),oy=p.y+(smear?outK*outK*h*.06:0);
 /* nowhere clear to go (a screen recording full of text): the words get a frosted plate, the footage behind them blurred and
    darkened, sized to the words already up, so they read cleanly instead of tangling with the text underneath */
 if(p.ov>Math.max(S*S*.002,(p.r?.w||0)*(p.r?.h||0)*.08)&&info.src&&info.geom){const vb=[];for(const L of lines){let xx=L.x;L.ws.forEach((k,j)=>{if(fresh||settle||t>=k.x[1]-.06)vb.push({x:xx,y:L.base-L.asc,r:xx+L.wd[j],b:L.base+L.desc});xx+=L.wd[j]+L.sp})}
  if(vb.length){const G=grow*(1-outK*.12),X=bx=>ox+bw*p.sc/2+(bx-bw/2)*G,Y=by=>oy+by*G,pad=S*.028;
  const rx=X(Math.min(...vb.map(q=>q.x)))-pad,rr=X(Math.max(...vb.map(q=>q.r)))+pad,ry=Y(Math.min(...vb.map(q=>q.y)))-pad*.7,rb=Y(Math.max(...vb.map(q=>q.b)))+pad*.7;
  const fa=(settle?1:clamp((t-(g.start-(x.lead||0)))/.18))*(1-outK),g2=info.geom,rw=rr-rx,rh=rb-ry;
  if(fa>0&&rw>0&&rh>0){c.save();c.globalAlpha*=fa;c.beginPath();c.roundRect?c.roundRect(rx,ry,rw,rh,S*.03):c.rect(rx,ry,rw,rh);c.clip();try{c.filter=`blur(${Math.round(S*.022)}px)`;c.drawImage(info.src,g2.x,g2.y,g2.dw,g2.dh)}catch{}c.filter='none';
   c.fillStyle='rgba(12,12,14,.5)';c.fillRect(rx,ry,rw,rh);c.restore();c.save();c.globalAlpha*=fa*.5;c.strokeStyle='rgba(255,255,255,.22)';c.lineWidth=1;c.beginPath();c.roundRect?c.roundRect(rx+.5,ry+.5,rw-1,rh-1,S*.03):c.rect(rx,ry,rw,rh);c.stroke();c.restore()}}}
 c.translate(ox+bw*p.sc/2,oy);c.scale(grow*(1-outK*.12),grow*(1-outK*.12));c.translate(-bw/2,0);c.globalAlpha*=clamp(inK*2.5)*(1-outK*(smear?.7:1));
 const shadow=()=>{c.shadowColor='rgba(0,0,0,.28)';c.shadowBlur=S*.016;c.shadowOffsetY=S*.004};
 const speedX=fresh&&inK<1?(1-inK):0,speedO=smear?outK:0;
 const smearCopies=fn=>{if(speedX>.04)for(let k=1;k<=6;k++){c.save();c.globalAlpha*=.12*speedX;c.translate(-k*w*.05*speedX,0);fn();c.restore()}
  if(speedO>.04)for(let k=1;k<=6;k++){c.save();c.globalAlpha*=.12*speedO;c.translate(-k*w*.045*speedO,-k*h*.01*speedO);fn();c.restore()}};
 // the key word lands with an impact: a bloom of its colour and speed streaks bursting out behind it
 if(e.doodles!==false&&a>=0&&!settle&&W[a]){const kk=(t-W[a][1]+.03)/.36;if(kk>0&&kk<1){let kb=null;for(const L of lines){let xx=L.x;L.ws.forEach((k,j)=>{if(k.i===a)kb={x:xx,y:L.base-L.asc,w:L.wd[j],h:L.asc+L.desc};xx+=L.wd[j]+L.sp})}if(kb)stBurst(c,kb,kk,col,S,W[a][0])}}
 const boxes=[];
 lines.forEach(L=>{const base=L.base;c.font=L.font;let xx=L.x;
  L.ws.forEach((k,j)=>{const said=settle||t>=k.x[1]-.06,rk=settle?1:clamp((t-k.x[1]+.06)/wD);
   /* the hero words of a phrase tucked behind the speaker rise up from behind the head as they are said: hidden until then,
      they shoot up through a mask at their own baseline (so they come out from behind the head, which stays in front), overshoot
      a touch and settle, with a vertical blur on the way up */
   const emerge=!!p.behind&&L.big&&e.emerge!==false&&!settle,ek=emerge?clamp((t-(k.x[1]-.12))/.36):1;
   if(emerge&&ek<=0){xx+=L.wd[j]+L.sp;return}
   const vis=emerge?1:fresh?1:rk;if(vis<=0){xx+=L.wd[j]+L.sp;return}
   const riseE=emerge?(1-easeBack(ek))*(L.asc+L.desc)*1.12:0;
   const rise=emerge?riseE:fresh?0:(1-easeOut(rk))*L.fs*.45,isKey=k.i===a,fill=!(said||emerge)?'rgba(228,228,228,.55)':isKey?col:k.role==='giant'?'rgba(229,227,223,.95)':k.i===b2?'rgba(240,240,240,.82)':'#ffffff';
   const pk=isKey&&!settle?clamp((t-k.x[1]+.04)/.2):1,punch=isKey&&pk<1&&pk>0?1+.07*Math.sin(pk*Math.PI):1;
   // as the key word is said a light band sweeps across it
   const shine=isKey&&said&&!settle?clamp((t-k.x[1]+.02)/.38):1;let fillK=fill;if(shine<1){const gw=L.wd[j],gr=c.createLinearGradient(0,-L.fs*.7,gw,0),bp=-.12+1.24*shine;gr.addColorStop(0,fill);gr.addColorStop(clamp(bp-.06),fill);gr.addColorStop(clamp(bp),'#fffde8');gr.addColorStop(clamp(bp+.06),fill);gr.addColorStop(1,fill);fillK=gr}
   // the coloured key word is brushed: paint streaks and grain inside the letters, as in hand-made edits
   const tex=isKey&&(said||emerge)&&e.texture!==false;
   const draw=tex?()=>{const im=stTexWord(c,k.txt,L,fill,shine);c.drawImage(im.cv,im.x,im.y,im.w,im.h)}:()=>{c.fillStyle=fillK;c.fillText(k.txt,0,0)};
   const masked=emerge&&ek<1;if(masked){c.save();c.beginPath();c.rect(xx-L.fs,base+L.desc+L.fs*.04-L.fs*20,L.wd[j]+L.fs*2,L.fs*20);c.clip()}
   c.save();c.globalAlpha*=clamp(vis*1.6);c.translate(xx+L.wd[j]/2,base+rise);c.scale(punch,punch);c.translate(-L.wd[j]/2,0);c.textAlign='left';c.textBaseline='alphabetic';
   if(!emerge&&!fresh&&rk<1){for(let q=1;q<=3;q++){c.save();c.globalAlpha*=.18*(1-rk);c.translate(0,q*L.fs*.09*(1-rk));draw();c.restore()}}
   if(masked&&ek<.7){const sp=1-ek/.7;for(let q=1;q<=4;q++){c.save();c.globalAlpha*=.16*sp;c.translate(0,q*L.fs*.11*sp);draw();c.restore()}}
   smearCopies(draw);shadow();draw();c.restore();if(masked)c.restore();
   boxes.push({i:k.i,x:xx,y:base-L.asc,w:L.wd[j],h:L.asc+L.desc});xx+=L.wd[j]+L.sp})});
 if(m.num){const kb=boxes.find(q=>q.i===a);const mk=settle?1:clamp((t-W[a][1]-.08)/.4);if(kb&&mk>0){const cx2=kb.x+kb.w/2,cy2=kb.y+kb.h/2,rx=kb.w*.62+S*.02,ry=kb.h*.72+S*.01,a0=-2.5,span=Math.PI*2*1.12*easeOut(mk);
   c.save();c.strokeStyle=ST_RED;c.lineWidth=Math.max(2,S*.012);c.lineCap='round';c.shadowColor='rgba(0,0,0,.25)';c.shadowBlur=S*.008;c.beginPath();for(let q=0;q<=48;q++){const an=a0+span*q/48,wob=1+.04*Math.sin(an*3+1)+.05*q/48;const px2=cx2+Math.cos(an)*rx*wob,py2=cy2+Math.sin(an)*ry*wob-q/48*ry*.12;q?c.lineTo(px2,py2):c.moveTo(px2,py2)}c.stroke();c.restore()}}
 if(e.doodles!==false)stDoodles(c,e,x,m,boxes,info,settle);
 // the sounds of the words: a swish as a sentence slides in, a punch as the key word lands, a marker or bells with the doodles, a slash for the strike
 if(SFX.win&&!settle){const id=(e.id||'cap')+':'+g.start.toFixed(2);if(fresh)sfxAt(info,g.start-(x.lead||0),'swish',.55,{dir:1},id+'in');
  if(p.behind&&e.emerge!==false)for(const L of lines)if(L.big&&W[L.ws[0].i])sfxAt(info,W[L.ws[0].i][1]-.12,'swish',.5,{dur:.22,dir:-1},id+'e'+L.ws[0].i);
  if(a>=0&&W[a])sfxAt(info,W[a][1],'hit',x.slot===0?.85:.6,null,id+'k');if(neg>=0&&W[neg])sfxAt(info,W[neg][1],'slash',.7,null,id+'n');if(m.num&&W[a])sfxAt(info,W[a][1]+.08,'scribble',.55,{dur:.35},id+'r');
  const dd=e.doodles!==false?x.doodle:null;if(dd&&W[dd.i])sfxAt(info,W[dd.i][1]+.04,dd.k==='spark'?'twinkle':'scribble',dd.k==='spark'?.6:.55,{dur:dd.k==='house'?.42:.3},id+'d')}
 if(neg>=0){const sk=settle?1:clamp((t-W[neg][1])/.3);const tgt=boxes.filter(q=>q.i===a||(q.i>=neg&&q.i<=a)||(q.i<=neg&&q.i>=a));if(sk>0&&tgt.length){
   const x1=Math.min(...tgt.map(q=>q.x))-S*.01,y1=Math.min(...tgt.map(q=>q.y)),x2=Math.max(...tgt.map(q=>q.x+q.w))+S*.01,y2=Math.max(...tgt.map(q=>q.y+q.h));
   c.save();c.shadowColor='rgba(0,0,0,.3)';c.shadowBlur=S*.01;c.strokeStyle=ST_RED;c.lineCap='round';c.lineWidth=Math.max(2,S*.011);
   const k1=clamp(sk*2),k2=clamp(sk*2-1);c.beginPath();c.moveTo(x1,y1);c.lineTo(x1+(x2-x1)*k1,y1+(y2-y1)*k1);c.stroke();if(k2>0){c.beginPath();c.moveTo(x2,y1);c.lineTo(x2+(x1-x2)*k2,y1+(y2-y1)*k2);c.stroke()}c.restore()}}
 c.restore()}
function streetCaption(c,e,g,info){const x=streetPlan(e).find(q=>q.g===g);if(!x)return;const m=streetMeasure(c,e,x,info);if(!m)return;const p=streetPlace(e,x,m,x.slot,info,[]);if(p)streetBlock(c,e,x,m,p,info)}

/* ---------- Speech sync: caption words land on the voice, not on the transcript's guess.
   Whisper's word times drift (often late by a tenth of a second or more). Each clip's sound is decoded once in the browser,
   where syllables start is found from bursts of speech energy, the transcript's overall delay is measured against them, and
   every word is snapped onto the burst where it really starts. Captions then draw from the synced words. ---------- */
const SYNC={audio:new Map(),derived:new WeakMap(),ver:0};
function syncAudio(url){let a=SYNC.audio.get(url);if(a)return a;a={state:'loading'};SYNC.audio.set(url,a);
 (async()=>{try{const r=await fetch(url,{credentials:/^(blob|data):/.test(url)?undefined:'same-origin'});if(!r.ok)throw Error('fetch');if((+r.headers.get('content-length')||0)>160e6)throw Error('big');
   const AC=window.OfflineAudioContext||window.webkitOfflineAudioContext;if(!AC)throw Error('no audio');const SR=16000,oc=new AC(1,SR,SR),au=await oc.decodeAudioData(await r.arrayBuffer());if(au.duration>1500)throw Error('long');
   const n=au.length,ch=au.numberOfChannels,x=new Float32Array(n);for(let k=0;k<ch;k++){const d=au.getChannelData(k);for(let i=0;i<n;i++)x[i]+=d[i]/ch}
   const sr=au.sampleRate,hop=Math.round(sr*.01),F=Math.floor(n/hop),L=new Float32Array(F);let prev=0;
   for(let f=0;f<F;f++){let e2=0;for(let i=f*hop;i<(f+1)*hop;i++){const v=x[i]-.95*prev;prev=x[i];e2+=v*v}L[f]=10*Math.log10(e2/hop+1e-10)}
   const sm=new Float32Array(F);for(let f=0;f<F;f++)sm[f]=(L[Math.max(0,f-1)]+L[f]+L[Math.min(F-1,f+1)])/3;
   const sorted=Float32Array.from(sm).sort(),floor=sorted[Math.floor(F*.12)]||-80,on=new Float32Array(F);
   // an onset: the level jumps above the last few tenths, and the sound is clearly above the room noise
   for(let f=5;f<F;f++){if(sm[f]<floor+9)continue;const back=(sm[f-5]+sm[f-4]+sm[f-3])/3;on[f]=Math.max(0,sm[f]-back)}
   const nz=[...on].filter(v=>v>0).sort((p2,q)=>p2-q);Object.assign(a,{state:'ready',on,lvl:sm,floor,hop:hop/sr,thr:nz[Math.floor(nz.length*.55)]||3})}
  catch(err){a.state='none';a.err=String(err?.message||err)}SYNC.ver++;try{E()?.redraw?.()}catch{}})();return a}
const syncClipDur=c=>Math.max(.1,(c.out-c.in)/(c.speed||1));
function syncToSource(clips,t){let acc=0;for(const c of clips){const d=syncClipDur(c);if(t<acc+d-1e-6||c===clips.at(-1))return {c,s:c.in+Math.max(0,Math.min(t,acc+d)-acc)*(c.speed||1),sp:c.speed||1,acc};acc+=d}return null}
function capSynced(e){if(!e||!Array.isArray(e.words)||!e.words.length||e.sync===false)return e;const d=SYNC.derived.get(e);if(d&&d.ver===SYNC.ver)return d.out;
 let out=e;try{out=syncWords(e)}catch(err){console.warn('caption sync',err)}SYNC.derived.set(e,{ver:SYNC.ver,out});return out}
function syncWords(e){const ed=E();if(!ed?.snapshot||!ed?.media)return e;const clips=(ed.snapshot().clips||[]),media=ed.media();if(!clips.length)return e;
 const W=e.words.map(w=>[...w]),bySrc=new Map();
 W.forEach((w,i)=>{const p=syncToSource(clips,w[1]+Math.min(.04,(w[2]||.1)/2));if(!p||p.c.kind&&p.c.kind!=='video')return;const m=media.find(q=>q.id===p.c.mediaId);if(!m?.url||m.kind&&m.kind!=='video'&&m.kind!=='audio')return;
  const s0=p.c.in+Math.max(0,w[1]-p.acc)*p.sp;let g=bySrc.get(m.url);if(!g){g=[];bySrc.set(m.url,g)}g.push({i,s:s0,e:s0+(w[2]||.1)*p.sp,sp:p.sp})});
 let changed=false;
 for(const [url,list] of bySrc){const a=syncAudio(url);if(a.state!=='ready'||list.length<3)continue;const {on,hop,thr}=a,F=on.length;
  const peak=(s,r)=>{const f=Math.round(s/hop);let b=0;for(let k=Math.max(0,f-r);k<=Math.min(F-1,f+r);k++)if(on[k]>b)b=on[k];return b};
  // the transcript's overall delay: the shift that puts the most word starts on onsets
  const score=d=>list.reduce((s2,q)=>s2+Math.min(thr*3,peak(q.s+d,3)),0);let best=0,bs=score(0);const s0=bs;
  for(let d=-.45;d<=.3001;d+=.01){const v=score(d);if(v>bs){bs=v;best=d}}if(bs<s0*1.08||Math.abs(best)<.025)best=0;
  // then each word onto its own onset, if a clear one is near
  let last=-1;for(const q of list){let s2=q.s+best;const f=Math.round(s2/hop);let bf=-1,bv=thr*.8;for(let k=Math.max(0,f-9);k<=Math.min(F-1,f+9);k++){const wgt=on[k]*(1-Math.abs(k-f)/14);if(wgt>bv){bv=wgt;bf=k}}
   if(bf>=0)s2=bf*hop-.015;s2=Math.max(s2,last+.05);last=s2;const dt=(s2-q.s)/q.sp;if(Math.abs(dt)>.008){const w=W[q.i];w[1]=+Math.max(0,w[1]+dt).toFixed(3);changed=true}}}
 if(!changed)return e;
 for(let i=0;i<W.length;i++){const nx=W[i+1];if(nx)W[i][2]=+Math.max(.06,Math.min(W[i][2]||.2,nx[1]-W[i][1]-.01)).toFixed(3)}
 return {...e,words:W}}
const STREET_SCENES=new Set(['scall','sreel','sghost','slist','sicon','swhip','srim']);
const ST_NAMES=['jason.m','emily.carter','the.daniels.family','mike_rodriguez','sara.nguyen','alex.parker','dana.reed','chris_hill','maya.lopez','ryan.cole','nina.brooks','omar.k'];
// colour shots for the reel strip when no picture was chosen: small painted scenes (sea at sunset, a city at dusk, a pool, palms, night lights)
const stShots=new Map();function stShot(i){let cv=stShots.get(i);if(cv)return cv;cv=document.createElement('canvas');cv.width=320;cv.height=200;const x=cv.getContext('2d'),W=320,H=200;
 const sky=(a,b,y=H)=>{const g=x.createLinearGradient(0,0,0,y);g.addColorStop(0,a);g.addColorStop(1,b);x.fillStyle=g;x.fillRect(0,0,W,y)};
 switch(i%5){
  case 0:sky('#ff9a5a','#ffd39a',H*.62);x.fillStyle='#fff3c4';x.beginPath();x.arc(W*.62,H*.5,22,0,7);x.fill();sky2();function sky2(){const g=x.createLinearGradient(0,H*.6,0,H);g.addColorStop(0,'#2b6c9c');g.addColorStop(1,'#123a5a');x.fillStyle=g;x.fillRect(0,H*.6,W,H*.4);x.fillStyle='rgba(255,220,160,.6)';for(let k=0;k<8;k++)x.fillRect(W*.55+Math.sin(k)*12,H*.64+k*8,28-k*2,2)}break;
  case 1:sky('#2a3d78','#e88a7a');x.fillStyle='#141b33';for(let k=0;k<14;k++){const bw=14+(k*37)%18,bh=40+(k*53)%90;x.fillRect(k*24,H-bh,bw,bh)}x.fillStyle='#ffd77a';for(let k=0;k<60;k++)x.fillRect((k*53)%W,H-10-(k*29)%90,2,3);break;
  case 2:sky('#bfe6ff','#eaf7ff',H*.35);x.fillStyle='#e9e1d2';x.fillRect(0,H*.35,W,H*.65);const p=x.createLinearGradient(0,H*.45,0,H);p.addColorStop(0,'#28c3d4');p.addColorStop(1,'#0b8aa8');x.fillStyle=p;x.fillRect(W*.12,H*.48,W*.76,H*.42);x.strokeStyle='rgba(255,255,255,.5)';x.lineWidth=2;for(let k=0;k<5;k++){x.beginPath();x.moveTo(W*.15,H*(.55+k*.07));x.bezierCurveTo(W*.4,H*(.52+k*.07),W*.6,H*(.58+k*.07),W*.85,H*(.55+k*.07));x.stroke()}break;
  case 3:sky('#7cc4f0','#e4f4ff',H*.7);x.fillStyle='#3d8a3a';x.fillRect(0,H*.7,W,H*.3);x.strokeStyle='#5b4632';x.lineWidth=5;for(const px of [70,200,270]){x.beginPath();x.moveTo(px,H);x.quadraticCurveTo(px+8,H*.5,px+4,H*.25);x.stroke();x.fillStyle='#2f7a2c';for(let k=0;k<6;k++){x.save();x.translate(px+4,H*.25);x.rotate(k*1.05);x.beginPath();x.ellipse(22,0,24,6,0,0,7);x.fill();x.restore()}}break;
  default:sky('#0d0f24','#3a1f4a');for(let k=0;k<40;k++){x.fillStyle=['#ff5a7a','#ffd36a','#6ad7ff','#fff'][k%4];x.globalAlpha=.8;x.beginPath();x.arc((k*71)%W,H*.4+((k*37)%(H*.55)),2+(k%3),0,7);x.fill()}x.globalAlpha=1;x.fillStyle='#090a14';x.fillRect(0,H*.88,W,H*.12)}
 stShots.set(i,cv);return cv}
function drawStreet(c,e,t,info){const {w,h}=info,D=e.duration,S=Math.min(w,h),src=info.src,g=info.geom;
 const inOut=(a=.2,b=.2)=>clamp(t/a)*(1-clamp((t-(D-b))/b));
 if(e.kind==='srim')return;// drawn with the person cut-out (see drawUnder)
 if(e.kind==='swhip'){// a transition on the cut: a whip pan (everything smears sideways, then the new moment snaps in from the other side)
  // or a zoom blur (the frame rushes toward you and lands); after either, the new shot lands with a small settle and shake
  const WD=Math.min(D,.36),cv=c.canvas,p=clamp(t/WD),k=t<WD?Math.sin(Math.PI*p):0,q=D>WD?clamp((t-WD)/(D-WD)):1;if(k<.02&&q>=1)return;
  const tmp=stCanvas('whip',cv.width,cv.height),x=tmp.getContext('2d');x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,tmp.width,tmp.height);x.fillStyle='#000';x.fillRect(0,0,tmp.width,tmp.height);
  if(src&&g){const m=c.getTransform();x.setTransform(m.a,m.b,m.c,m.d,m.e,m.f);x.drawImage(src,g.x,g.y,g.dw,g.dh);x.setTransform(1,0,0,1,0,0)}x.drawImage(cv,0,0);
  const W2=cv.width,H2=cv.height;c.save();c.setTransform(1,0,0,1,0,0);
  if(k<.02){const s2=1+.055*(1-q)*(1-q),sh=Math.sin(q*34)*(1-q)*W2*.008,sv=Math.cos(q*29)*(1-q)*H2*.004;c.drawImage(tmp,W2/2-W2*s2/2+sh,H2/2-H2*s2/2+sv,W2*s2,H2*s2);c.restore();return}
  const dir=(e.dir===-1?-1:1);
  if((+e.value||0)===1){const N=9;for(let i=0;i<=N;i++){const z=1+k*.32*(i/N);c.globalAlpha=i===0?1:.16;c.drawImage(tmp,W2/2-W2*z/2,H2/2-H2*z/2,W2*z,H2*z)}
   c.globalAlpha=k*.18;c.fillStyle='#fff';c.fillRect(0,0,W2,H2)}
  else{const shift=(p<.5?p*2:(p-1)*2)*W2*.42*dir,N=10;c.fillStyle='#000';c.fillRect(0,0,W2,H2);
   for(let i=0;i<N;i++){const o=shift+(i/(N-1)-.5)*k*W2*.38*dir;c.globalAlpha=i===0?1:.2;c.drawImage(tmp,o,0);c.drawImage(tmp,o-W2*Math.sign(o||1),0)}
   c.globalAlpha=k*.1;c.fillStyle='#fff';c.fillRect(0,0,W2,H2)}
  // a warm light leak rides across with the move
  {const lx=dir>0?W2*(1.1-1.2*p):W2*(-.1+1.2*p),lg=c.createRadialGradient(lx,H2*.4,0,lx,H2*.4,W2*.75);lg.addColorStop(0,'rgba(255,190,110,.85)');lg.addColorStop(.35,'rgba(255,120,60,.35)');lg.addColorStop(1,'rgba(255,80,40,0)');
   c.globalCompositeOperation='screen';c.globalAlpha=k*.7;c.fillStyle=lg;c.fillRect(0,0,W2,H2);c.globalCompositeOperation='source-over'}
  c.restore();return}
 if(e.kind==='sreel'){// the world turns black and white; a ring of colour shots turns behind you like a carousel
  const k=inOut(.25,.3);if(k<=0)return;
  if(info.frontPass)return;
  if(src&&g){c.save();c.drawImage(src,g.x,g.y,g.dw,g.dh);c.globalCompositeOperation='saturation';c.globalAlpha=k;c.fillStyle='#808080';c.fillRect(0,0,w,h);c.globalCompositeOperation='source-over';c.globalAlpha=k*.14;c.fillStyle='#000';c.fillRect(0,0,w,h);c.restore()}
  const n=7,ent=easeOut(clamp(t/.6)),ex=clamp((t-(D-.3))/.3),R=w*.46*(.3+.7*ent)*(1+ex*.4),cx=w/2,cy=h*.43,ch0=h*.15,cw0=ch0*1.55,spin=t*.75+(1-ent)*2.6,imgs=e.images||[],depth=!!info.behindPass,picks=imgs.filter(Boolean);
  const cards=[];for(let i=0;i<n;i++){const th=i*Math.PI*2/n+spin,z=Math.cos(th);cards.push({i,th,z,x:cx+R*Math.sin(th)})}cards.sort((a,b)=>a.z-b.z);
  for(const cd of cards){const sc=.58+.42*(cd.z+1)/2,wf=.22+.78*Math.abs(Math.cos(cd.th)),cw=cw0*sc,ch=ch0*sc;
   const fade=depth?1:(cd.z>0?clamp((Math.abs(cd.x-cx)-w*.1)/(w*.14)):1);if(fade<=0)continue;
   const id=picks.length?picks[cd.i%picks.length]:null,im=id?glowImage(id):null,pic=im&&im.complete&&im.naturalWidth?im:stShot(cd.i);
   c.save();c.globalAlpha*=k*fade*(.5+.5*(cd.z+1)/2)*(1-ex);c.translate(cd.x,cy+(1-sc)*ch0*.25);c.transform(wf,Math.sin(cd.th)*-.16*(cd.z>0?1:-1),0,1,0,0);
   c.shadowColor='rgba(0,0,0,.45)';c.shadowBlur=S*.03;c.shadowOffsetY=S*.01;c.fillStyle='#fff';rr(c,-cw/2-2,-ch/2-2,cw+4,ch+4,S*.014);c.fill();c.shadowColor='transparent';
   rr(c,-cw/2,-ch/2,cw,ch,S*.012);c.clip();const pw=pic.naturalWidth||pic.width,ph=pic.naturalHeight||pic.height,s2=Math.max(cw/pw,ch/ph);c.drawImage(pic,-pw*s2/2,-ph*s2/2,pw*s2,ph*s2);
   if(cd.z<0){c.fillStyle=`rgba(0,0,0,${-cd.z*.35})`;c.fillRect(-cw/2,-ch/2,cw,ch)}// the far side is in shade
   const gl=c.createLinearGradient(-cw/2,-ch/2,cw/2,ch/2);gl.addColorStop(0,'rgba(255,255,255,0)');gl.addColorStop(.45+.3*Math.sin(cd.th),'rgba(255,255,255,.22)');gl.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=gl;c.fillRect(-cw/2,-ch/2,cw,ch);c.restore()}
  return}
 if(e.kind==='sghost'){// a giant pale figure behind you ("4 to 8"); its numbers count up as it lands, the joining word small between
  if(info.frontPass)return;const k=inOut(.18,.25);if(k<=0)return;const ck=easeOut(clamp(t/.7)),sc=1.22-.22*easeOut(clamp(t/.4))+.04*clamp(t/D);
  const parts=String(e.text||'10').split(/\s+/).slice(0,3).map(p=>{const m=p.match(/^([₹$]?)(\d[\d,]*)(\.\d+)?(.*)$/);if(!m||ck>=1)return p;const v=+m[2].replace(/,/g,'');return m[1]+Math.round(v*ck).toLocaleString('en-US')+(m[3]&&ck>=1?m[3]:'')+m[4]});
  const fin=String(e.text||'10').split(/\s+/).slice(0,3),big=S*.44,sm=S*.085;
  c.save();const meas=fin.map((p,i)=>{c.font=`800 ${Math.round(i===1&&fin.length===3?sm:big)}px ${ST_FONT}`;return c.measureText(p).width});let tw=meas.reduce((s2,v)=>s2+v,0)+S*.03*(fin.length-1);const fit=Math.min(1,w*.94/tw);
  c.translate(w/2,h*.22);c.scale(sc*fit,sc*fit);c.globalAlpha*=k*(info.behindPass?.82:.62);c.textBaseline='middle';let x=-tw/2;
  parts.forEach((p,i)=>{const small=i===1&&fin.length===3;c.font=`800 ${Math.round(small?sm:big)}px ${ST_FONT}`;c.textAlign='center';c.fillStyle=small?'#ffffff':'rgba(238,236,232,.9)';c.shadowColor='rgba(0,0,0,.45)';c.shadowBlur=S*.045;c.fillText(p,x+meas[i]/2,small?-big*.02:0);x+=meas[i]+S*.03});
  c.restore();return}
 if(e.kind==='slist'){// the frame goes soft and a followers list slides in, tilted: the count ticks up, new followers drop in at
  // the top with a highlight, and a red "+ new followers" badge pops beside it
  const k=inOut(.3,.3);if(k<=0)return;
  if(!info.frontPass){const b=stBlurred(info);if(b){c.save();c.globalAlpha*=k*(info.behindPass?1:.55);c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';c.drawImage(b,0,0,w,h);c.restore()}if(info.behindPass)return}
  const LR=stCardRect('slist',info);c.save();c.translate(LR.x,LR.y);c.scale(LR.sc,LR.sc);c.translate(-LR.dx,-LR.dy);// where it makes room for the face
  const pw=w*.56,ph=h*.44,ent=easeBack(clamp(t/.45)),ex=clamp((t-(D-.3))/.3),base=Math.max(10,+String(e.sub||'1248').replace(/\D/g,'')||1248),gain=Math.round(base*.32),cnt=base+Math.round(gain*easeOut(clamp((t-.3)/(D-.6))));
  c.save();c.globalAlpha*=clamp(t/.15)*(1-ex);c.translate(w*.97-pw+(1-ent)*w*.6+ex*w*.3,h*.05);c.transform(1,-.07,0,1,0,0);c.rotate(.04*(1-ent)+.02);
  c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=S*.05;c.shadowOffsetY=S*.015;c.fillStyle='#ffffff';rr(c,0,0,pw,ph,pw*.05);c.fill();c.shadowColor='transparent';c.save();rr(c,0,0,pw,ph,pw*.05);c.clip();
  const f=pw*.05,F=(wt,sz)=>`${wt} ${Math.round(f*sz)}px 'Inter',Arial,sans-serif`;c.fillStyle='#111';c.textBaseline='middle';c.textAlign='center';c.font=F(700,1.05);const handle=String(e.text||'@yourbrand').slice(0,24);c.fillText(handle,pw/2,f*1.5);
  c.fillStyle='#3897f0';c.beginPath();c.arc(pw/2+c.measureText(handle).width/2+f*.75,f*1.5,f*.42,0,7);c.fill();c.strokeStyle='#fff';c.lineWidth=f*.13;c.lineCap='round';c.beginPath();c.moveTo(pw/2+c.measureText(handle).width/2+f*.55,f*1.52);c.lineTo(pw/2+c.measureText(handle).width/2+f*.7,f*1.68);c.lineTo(pw/2+c.measureText(handle).width/2+f*.98,f*1.33);c.stroke();
  hitRec(c,info,e,'text',null,pw*.1,f*.8,pw*.8,f*1.4,handle,'Handle');
  c.font=F(600,.72);const tabs=[`${cnt.toLocaleString('en-US')} followers`,'412 following','Subscriptions'];tabs.forEach((s2,i)=>{c.fillStyle=i===0?'#111':'#8a8a90';c.fillText(s2,pw*(.2+i*.31),f*3)});c.fillStyle='#111';c.fillRect(pw*.05,f*3.7,pw*.3,f*.12);
  c.fillStyle='#efeff2';rr(c,pw*.05,f*4.4,pw*.9,f*1.5,f*.4);c.fill();c.fillStyle='#9a9aa0';c.textAlign='left';c.font=F(500,.8);c.fillText('Search',pw*.1,f*5.15);
  c.fillStyle='#111';c.font=F(700,.8);c.fillText('All followers',pw*.05,f*6.8);
  c.save();c.beginPath();c.rect(0,f*7.6,pw,ph-f*7.6);c.clip();const rowH=f*2.3,step=.42,ins=Math.max(0,Math.floor((t-.35)/step)+1),fr=t<.35?1:((t-.35)/step)%1,push=(1-easeOut(clamp(fr*3)))*rowH;
  for(let r=0;r<10;r++){const ry=f*7.8+r*rowH-(r>0?push:0)-(r===0?0:0),idx=((ins-r)%ST_NAMES.length+ST_NAMES.length*4)%ST_NAMES.length,nm=ST_NAMES[idx],fresh=r===0&&ins>0,ra=fresh?easeOut(clamp(fr*3)):1;if(ry>ph)break;
   c.save();c.globalAlpha*=ra;if(fresh){c.fillStyle=`rgba(255,236,120,${.55*(1-clamp(fr*1.2))})`;c.fillRect(0,ry-f*.25,pw,rowH)}
   const av=c.createLinearGradient(pw*.05,ry,pw*.05+f*1.6,ry+f*1.6);av.addColorStop(0,`hsl(${(idx*47)%360} 55% 70%)`);av.addColorStop(1,`hsl(${(idx*47+40)%360} 55% 45%)`);c.fillStyle=av;c.beginPath();c.arc(pw*.05+f*.8,ry+f*.8,f*.8*(fresh?.6+.4*easeBack(clamp(fr*3)):1),0,7);c.fill();
   c.fillStyle='#111';c.font=F(700,.72);c.fillText(nm,pw*.05+f*2,ry+f*.5);c.fillStyle='#8a8a90';c.font=F(500,.62);c.fillText(fresh?'Followed you · now':nm.replace(/[._]/g,' ').replace(/\b\w/g,m=>m.toUpperCase()),pw*.05+f*2,ry+f*1.2);
   c.fillStyle=fresh?'#3897f0':'#efeff2';rr(c,pw*.72,ry+f*.3,pw*.23,f*1.05,f*.3);c.fill();c.fillStyle=fresh?'#fff':'#111';c.textAlign='center';c.font=F(600,.62);c.fillText(fresh?'Follow back':'Remove',pw*.835,ry+f*.84);c.textAlign='left';c.restore()}
  c.restore();c.restore();
  // the badge
  const bk=easeBack(clamp((t-.5)/.35));if(bk>0){const bx=-pw*.04,by=ph*.62,txt=`+${(cnt-base).toLocaleString('en-US')} new followers`;c.font=F(800,.85);const bw=c.measureText(txt).width+f*2.6,bh=f*1.7;
   c.save();c.translate(bx+bw/2,by);c.rotate(-.06);c.scale(bk,bk);c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=S*.02;c.fillStyle=ST_RED;rr(c,-bw/2,-bh/2,bw,bh,bh/2);c.fill();c.shadowColor='transparent';
   c.fillStyle='#fff';c.beginPath();c.arc(-bw/2+f*1.1,0,f*.35,0,7);c.fill();c.beginPath();c.ellipse(-bw/2+f*1.1,f*.62,f*.55,f*.32,0,Math.PI,0);c.fill();c.textAlign='left';c.textBaseline='middle';c.fillText(txt,-bw/2+f*2,f*.04);c.restore()}
  c.restore();c.restore();return}
 if(e.kind==='scall'){// an incoming call grows out of a pill at the top: frosted card, caller, decline and a pulsing accept; a hand
  // taps accept and it turns into a live call with a running timer and a voice wave
  const ent=easeBack(clamp(t/.4)),ex=clamp((t-(D-.28))/.28),cw=Math.min(w*.5,S*.52),chh=cw*1.02,x=w/2-cw/2,y=h*.1,tapT=Math.min(1.05,D*.55),on=t>=tapT,ok=clamp((t-tapT)/.25);
  const CR=stCardRect('scall',info);c.save();c.translate(CR.x,CR.y);c.scale(CR.sc,CR.sc);c.translate(-CR.dx,-CR.dy);// where it makes room for the face
  c.save();c.globalAlpha*=clamp(t/.12)*(1-ex);c.translate(w/2,y);c.scale(.3+.7*ent-ex*.4,.3+.7*ent-ex*.4);c.translate(-w/2,-y);
  c.save();c.shadowColor='rgba(0,0,0,.4)';c.shadowBlur=S*.05;c.shadowOffsetY=S*.015;c.fillStyle='rgba(60,60,66,.55)';rr(c,x,y,cw,chh,cw*.12);c.fill();c.restore();
  c.save();rr(c,x,y,cw,chh,cw*.12);c.clip();const b=stBlurred(info);if(b){c.globalAlpha*=.9;c.drawImage(b,0,0,w,h)}c.globalAlpha=1;c.fillStyle=on?`rgba(${Math.round(40-20*ok)},${Math.round(40+30*ok)},${Math.round(46-10*ok)},.45)`:'rgba(40,40,46,.42)';c.fillRect(x,y,cw,chh);c.restore();
  c.strokeStyle='rgba(255,255,255,.14)';c.lineWidth=1;rr(c,x,y,cw,chh,cw*.12);c.stroke();
  const ax=w/2,ay=y+chh*.24,ar=cw*.14;
  if(!on){for(let r=0;r<2;r++){const ph2=((t*1.3)+r*.5)%1;c.strokeStyle=`rgba(255,255,255,${.35*(1-ph2)})`;c.lineWidth=cw*.008;c.beginPath();c.arc(ax,ay,ar*(1+ph2*.6),0,7);c.stroke()}}// it rings
  const ph=e.images?.[0]?glowImage(e.images[0]):null;if(ph&&ph.complete&&ph.naturalWidth){c.save();c.beginPath();c.arc(ax,ay,ar,0,7);c.clip();const s3=Math.max(ar*2/ph.naturalWidth,ar*2/ph.naturalHeight);c.drawImage(ph,ax-ph.naturalWidth*s3/2,ay-ph.naturalHeight*s3/2,ph.naturalWidth*s3,ph.naturalHeight*s3);c.restore()}
  else{const ag=c.createLinearGradient(ax,ay-ar,ax,ay+ar);ag.addColorStop(0,'#d9dade');ag.addColorStop(1,'#9fa1a8');c.fillStyle=ag;c.beginPath();c.arc(ax,ay,ar,0,7);c.fill();
  c.fillStyle='rgba(255,255,255,.9)';c.beginPath();c.arc(ax,ay-ar*.22,ar*.34,0,7);c.fill();c.save();c.beginPath();c.arc(ax,ay,ar,0,7);c.clip();c.beginPath();c.ellipse(ax,ay+ar*.78,ar*.62,ar*.5,0,0,7);c.fill();c.restore()}
  c.strokeStyle=on?'#34c759':'rgba(255,255,255,.7)';c.lineWidth=cw*.012;c.beginPath();c.arc(ax,ay,ar+cw*.012,0,7);c.stroke();
  c.fillStyle='#ffffff';c.textAlign='center';c.textBaseline='middle';c.font=`700 ${Math.round(cw*.085)}px 'Inter',Arial,sans-serif`;const nm=String(e.text||'New client').slice(0,18);c.fillText(nm,ax,y+chh*.5);hitRec(c,info,e,'text',null,x,y+chh*.43,cw,chh*.14,nm,'Caller');
  c.fillStyle='rgba(255,255,255,.7)';c.font=`500 ${Math.round(cw*.062)}px 'Inter',Arial,sans-serif`;
  if(!on)c.fillText(String(e.sub||'Incoming Call').slice(0,24),ax,y+chh*.6);else{const sec=Math.floor((t-tapT)*1+1);c.fillStyle='#7dffa0';c.fillText(`Connected · 0:${String(sec).padStart(2,'0')}`,ax,y+chh*.6)}
  const br=cw*.085,by=y+chh*.8;
  if(!on||ok<1){c.save();c.globalAlpha*=1-ok;const pulse=1+.08*Math.sin(t*9);
   c.fillStyle='#ff3b30';c.beginPath();c.arc(w/2-cw*.22,by,br,0,7);c.fill();c.strokeStyle='#fff';c.lineWidth=br*.18;c.lineCap='round';c.beginPath();c.moveTo(w/2-cw*.22-br*.36,by-br*.36);c.lineTo(w/2-cw*.22+br*.36,by+br*.36);c.moveTo(w/2-cw*.22+br*.36,by-br*.36);c.lineTo(w/2-cw*.22-br*.36,by+br*.36);c.stroke();
   c.save();c.translate(w/2+cw*.22,by);c.globalAlpha*=.35*(1-((t*1.6)%1));c.fillStyle='#34c759';c.beginPath();c.arc(0,0,br*(1+((t*1.6)%1)*.7),0,7);c.fill();c.restore();
   c.save();c.translate(w/2+cw*.22,by);const press=t>tapT-.06&&t<tapT+.08?.86:1;c.scale(pulse*press,pulse*press);c.fillStyle='#34c759';c.beginPath();c.arc(0,0,br,0,7);c.fill();c.rotate(Math.sin(t*22)*.18*clamp((t-.5)*3));
   c.strokeStyle='#fff';c.lineCap='round';c.lineWidth=br*.24;c.beginPath();c.arc(0,br*.32,br*.48,Math.PI*1.18,Math.PI*1.82);c.stroke();c.restore();c.restore()}
  if(on){c.save();c.globalAlpha*=ok;c.fillStyle='#7dffa0';const nb=11;for(let i=0;i<nb;i++){const hh=br*(.25+.75*Math.abs(Math.sin(t*9+i*1.7))*Math.sin(Math.PI*(i+.5)/nb));rr(c,w/2-cw*.3+i*cw*.6/nb,by-hh/2,cw*.03,hh,cw*.015);c.fill()}c.restore()}
  // the hand that taps accept
  const hk=clamp((t-(tapT-.45))/.4);if(hk>0&&t<tapT+.45){const hx=w/2+cw*.22+(1-easeOut(hk))*cw*.5,hy=by+br*.25+(1-easeOut(hk))*chh*.5,s2=br*1.6;c.save();c.globalAlpha*=1-clamp((t-tapT-.2)/.25);c.translate(hx,hy);if(t>tapT-.06&&t<tapT+.08)c.scale(.9,.9);
   c.fillStyle='#fff';c.strokeStyle='#111';c.lineWidth=s2*.05;c.beginPath();c.moveTo(0,0);c.lineTo(0,s2*.62);c.lineTo(s2*.15,s2*.48);c.lineTo(s2*.26,s2*.7);c.lineTo(s2*.35,s2*.66);c.lineTo(s2*.24,s2*.44);c.lineTo(s2*.42,s2*.44);c.closePath();c.fill();c.stroke();
   if(t>=tapT){const rp=clamp((t-tapT)/.35);c.strokeStyle=`rgba(255,255,255,${1-rp})`;c.lineWidth=s2*.06;c.beginPath();c.arc(0,0,s2*(.15+rp*.6),0,7);c.stroke()}c.restore()}
  c.restore();c.restore();return}
 if(e.kind==='sicon'){// a glossy 3D icon for what was just named bounces in beside the words, with a little burst
  const ent=easeBack(clamp(t/.35)),ex=clamp((t-(D-.22))/.22);if(ent<=0)return;const s=S*.19,ty=String(e.text||'calendar');
  // beside the words: to the right of the phrase, else its left, else above it; never on top of text or a card
  let x=w*.75,y=h*.17;{const rects=stLay.t===info.time?stLay.rects:[],obs=streetObstacles(info,e.start,e.start+D),hs=s*.62,box=(cx,cy)=>({x:cx-hs,y:cy-hs,w:hs*2,h:hs*2}),ok2=b=>b.x>=w*.02&&b.x+b.w<=w*.98&&b.y>=h*.03&&b.y+b.h<=h*.9&&[...rects,...obs].every(q=>stOverlap(b,q)<=1);
   const r=rects.slice().sort((p,q)=>p.y-q.y)[0];const cands=r?[[r.x+r.w+hs*.9,r.y+hs],[r.x-hs*.9,r.y+hs],[r.x+r.w-hs,r.y-hs*1.1],[r.x+hs,r.y-hs*1.1],[r.x+r.w+hs*.9,r.y+r.h-hs]]:[];cands.push([w*.75,h*.17],[w*.25,h*.17],[w*.78,h*.5]);
   const kk=`${w}x${h}`,old=stIconPos.get(e);if(old&&old.k===kk&&t>.05){x=old.x;y=old.y}else{const f=cands.find(([cx,cy])=>ok2(box(cx,cy)));if(f){x=f[0];y=f[1]}stIconPos.set(e,{k:kk,x,y})}}
  c.save();c.globalAlpha*=clamp(t/.1)*(1-ex);c.translate(x,y);
  const bk=clamp(t/.45);if(bk<1){c.save();c.strokeStyle=ST_LIME;c.lineCap='round';c.lineWidth=s*.04;for(let i=0;i<8;i++){const an=i*Math.PI/4+.3,r1=s*(.6+.5*easeOut(bk)),r2=r1+s*.18*(1-bk);c.globalAlpha*=1;c.beginPath();c.moveTo(Math.cos(an)*r1,Math.sin(an)*r1);c.lineTo(Math.cos(an)*r2,Math.sin(an)*r2);c.stroke()}c.restore()}
  c.rotate(-.18+.1*Math.sin(t*3)-(1-ent)*.6);c.scale(ent*(1-ex*.4),ent*(1-ex*.4));c.translate(0,Math.sin(t*4)*s*.03);
  stIcon(c,ty,s);c.restore();return}
}
// the icons: each a small glossy object with a darker side for depth
function stIcon(c,ty,s){const hi=(x0,y0,x1,y1)=>{const g=c.createLinearGradient(x0,y0,x1,y1);g.addColorStop(0,'rgba(255,255,255,.55)');g.addColorStop(.5,'rgba(255,255,255,0)');return g};
 const drop=()=>{c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=s*.18;c.shadowOffsetY=s*.06},nodrop=()=>{c.shadowColor='transparent'};
 if(ty==='house'){drop();c.fillStyle='#b8b2aa';c.beginPath();c.moveTo(-s*.38+s*.06,-s*.02+s*.06);c.lineTo(s*.38+s*.06,-s*.02+s*.06);c.lineTo(s*.38+s*.06,s*.46+s*.06);c.lineTo(-s*.38+s*.06,s*.46+s*.06);c.fill();nodrop();
  c.fillStyle='#fbf8f2';c.fillRect(-s*.38,-s*.02,s*.76,s*.48);c.fillStyle='#e0160b';c.beginPath();c.moveTo(-s*.5,0);c.lineTo(0,-s*.46);c.lineTo(s*.5,0);c.closePath();c.fill();c.fillStyle='#9e1208';c.beginPath();c.moveTo(-s*.5,0);c.lineTo(s*.5,0);c.lineTo(s*.5,s*.06);c.lineTo(-s*.5,s*.06);c.fill();
  c.fillStyle=hi(0,-s*.46,0,0);c.beginPath();c.moveTo(-s*.5,0);c.lineTo(0,-s*.46);c.lineTo(s*.5,0);c.fill();c.fillStyle='#7a4b2a';rr(c,-s*.09,s*.18,s*.18,s*.28,s*.03);c.fill();c.fillStyle='#8fd3ff';rr(c,s*.14,s*.1,s*.15,s*.13,s*.02);c.fill();rr(c,-s*.29,s*.1,s*.15,s*.13,s*.02);c.fill();return}
 if(ty==='money'){for(let i=2;i>=0;i--){c.save();c.translate(i*s*.05,-i*s*.06);c.rotate(-.12+i*.08);if(i===2)drop();c.fillStyle=i===0?'#3fae5a':'#2f8c47';rr(c,-s*.46,-s*.24,s*.92,s*.48,s*.05);c.fill();nodrop();c.strokeStyle='rgba(255,255,255,.35)';c.lineWidth=s*.02;rr(c,-s*.4,-s*.18,s*.8,s*.36,s*.04);c.stroke();
   if(i===0){c.fillStyle='#d8f5df';c.beginPath();c.arc(0,0,s*.13,0,7);c.fill();c.fillStyle='#1f6e35';c.font=`800 ${Math.round(s*.2)}px ${ST_FONT}`;c.textAlign='center';c.textBaseline='middle';c.fillText('$',0,s*.01)}c.restore()}
  c.save();c.translate(s*.3,s*.24);drop();c.fillStyle='#b8860b';c.beginPath();c.ellipse(s*.02,s*.03,s*.2,s*.2,0,0,7);c.fill();nodrop();const cg=c.createRadialGradient(-s*.06,-s*.06,s*.02,0,0,s*.2);cg.addColorStop(0,'#fff3a8');cg.addColorStop(1,'#e8b520');c.fillStyle=cg;c.beginPath();c.arc(0,0,s*.2,0,7);c.fill();
  c.fillStyle='#a8770a';c.font=`800 ${Math.round(s*.22)}px ${ST_FONT}`;c.textAlign='center';c.textBaseline='middle';c.fillText('$',0,s*.01);c.restore();return}
 if(ty==='growth'){drop();c.fillStyle='#d9d4cf';rr(c,-s/2+s*.06,-s/2+s*.08,s,s,s*.2);c.fill();nodrop();c.fillStyle='#ffffff';rr(c,-s/2,-s/2,s,s,s*.2);c.fill();
  const bars=[.28,.45,.62,.84];bars.forEach((v,i)=>{const bx=-s*.34+i*s*.18,bh=s*.7*v;const bg=c.createLinearGradient(0,s*.36-bh,0,s*.36);bg.addColorStop(0,'#4ade6a');bg.addColorStop(1,'#1f9d44');c.fillStyle=bg;rr(c,bx,s*.36-bh,s*.12,bh,s*.02);c.fill()});
  c.strokeStyle='#e0160b';c.lineWidth=s*.06;c.lineCap='round';c.lineJoin='round';c.beginPath();c.moveTo(-s*.36,s*.12);c.lineTo(-s*.08,-s*.06);c.lineTo(s*.06,s*.02);c.lineTo(s*.34,-s*.3);c.stroke();c.fillStyle='#e0160b';c.beginPath();c.moveTo(s*.4,-s*.38);c.lineTo(s*.2,-s*.34);c.lineTo(s*.36,-s*.18);c.closePath();c.fill();return}
 if(ty==='heart'){const hp=()=>{c.beginPath();c.moveTo(0,s*.38);c.bezierCurveTo(-s*.55,0,-s*.42,-s*.42,0,-s*.18);c.bezierCurveTo(s*.42,-s*.42,s*.55,0,0,s*.38);c.closePath()};
  c.save();c.translate(s*.05,s*.06);drop();c.fillStyle='#9e1208';hp();c.fill();c.restore();nodrop();const hg=c.createLinearGradient(0,-s*.4,0,s*.4);hg.addColorStop(0,'#ff6a5a');hg.addColorStop(1,'#e0160b');c.fillStyle=hg;hp();c.fill();
  c.fillStyle='rgba(255,255,255,.5)';c.beginPath();c.ellipse(-s*.2,-s*.18,s*.09,s*.05,-.6,0,7);c.fill();return}
 if(ty==='phone'){drop();c.fillStyle='#0b0b0d';rr(c,-s*.27+s*.05,-s*.48+s*.06,s*.54,s*.96,s*.1);c.fill();nodrop();c.fillStyle='#1b1b1f';rr(c,-s*.27,-s*.48,s*.54,s*.96,s*.1);c.fill();
  const sg=c.createLinearGradient(0,-s*.42,0,s*.42);sg.addColorStop(0,'#6a5cff');sg.addColorStop(1,'#ff5aa8');c.fillStyle=sg;rr(c,-s*.23,-s*.42,s*.46,s*.84,s*.07);c.fill();c.fillStyle='#000';rr(c,-s*.07,-s*.4,s*.14,s*.04,s*.02);c.fill();
  c.fillStyle='rgba(255,255,255,.9)';rr(c,-s*.18,-s*.18,s*.36,s*.12,s*.04);c.fill();rr(c,-s*.18,-s*.02,s*.28,s*.1,s*.04);c.fill();c.fillStyle=ST_RED;c.beginPath();c.arc(s*.25,-s*.44,s*.1,0,7);c.fill();c.fillStyle='#fff';c.font=`800 ${Math.round(s*.12)}px ${ST_FONT}`;c.textAlign='center';c.textBaseline='middle';c.fillText('1',s*.25,-s*.435);return}
 if(ty==='camera'){drop();c.fillStyle='#0b0b0d';rr(c,-s*.46+s*.05,-s*.28+s*.06,s*.92,s*.6,s*.1);c.fill();nodrop();c.fillStyle='#232327';rr(c,-s*.46,-s*.28,s*.92,s*.6,s*.1);c.fill();c.fillStyle='#232327';rr(c,-s*.2,-s*.38,s*.3,s*.14,s*.04);c.fill();
  const lg=c.createRadialGradient(-s*.04,-s*.04,s*.02,0,0,s*.2);lg.addColorStop(0,'#9fd8ff');lg.addColorStop(.5,'#1d4f8a');lg.addColorStop(1,'#0a1a33');c.fillStyle='#55555c';c.beginPath();c.arc(0,s*.02,s*.24,0,7);c.fill();c.fillStyle=lg;c.beginPath();c.arc(0,s*.02,s*.18,0,7);c.fill();
  c.fillStyle='rgba(255,255,255,.6)';c.beginPath();c.arc(-s*.06,-s*.04,s*.04,0,7);c.fill();c.fillStyle=ST_RED;c.beginPath();c.arc(s*.34,-s*.17,s*.045,0,7);c.fill();return}
 // calendar
 const day=String(new Date().getDate());drop();c.fillStyle='#9e1208';rr(c,-s/2+s*.06,-s/2+s*.08,s,s,s*.2);c.fill();nodrop();
 const pg=c.createLinearGradient(0,-s/2,0,s/2);pg.addColorStop(0,'#ffffff');pg.addColorStop(1,'#e8e4e0');c.fillStyle=pg;rr(c,-s/2,-s/2,s,s,s*.2);c.fill();
 c.save();rr(c,-s/2,-s/2,s,s,s*.2);c.clip();const tg=c.createLinearGradient(0,-s/2,0,-s/2+s*.34);tg.addColorStop(0,'#ff5a4a');tg.addColorStop(1,'#e0160b');c.fillStyle=tg;c.fillRect(-s/2,-s/2,s,s*.34);c.fillStyle='rgba(255,255,255,.35)';c.fillRect(-s/2,-s/2,s,s*.06);c.restore();
 c.fillStyle='#5a0a05';for(const rx of [-.22,.22]){c.beginPath();c.arc(rx*s,-s*.33,s*.045,0,7);c.fill();c.fillStyle='#d9d4cf';rr(c,rx*s-s*.025,-s*.46,s*.05,s*.16,s*.025);c.fill();c.fillStyle='#5a0a05'}
 c.fillStyle='#1b1b1b';c.textAlign='center';c.textBaseline='middle';c.font=`800 ${Math.round(s*.4)}px ${ST_FONT}`;c.fillText(day,0,s*.14)}
function pillCaption(c,e,g,info){if(e.design==='street')return streetCaption(c,e,g,info);if(e.design==='glow')return glowCaption(c,e,g,info);if(e.design==='editorial')return editorialCaption(c,e,g,info);if(e.design==='label')return labelCaption(c,e,g,info);const D=designFor(e),{w,h}=info,s=info.template.style,emph=new Set(e.emphasis),follow=!!D.follow;
 let t=info.time;if(!info.playing&&!info.exporting){const k=editPhase();if(k<1)t=g.start-.02+(t-g.start+.02)*ease(k)}
 // The Font picker overrides the design's own typeface; the design keeps its weight/italic only with its own face.
 const kind=FONT_STACK[e.font]?e.font:(D.font||'sans'),own=kind===(D.font||'sans'),caseMode=kind==='script'&&D.case==='upper'?'sentence':D.case;
 const fnt=sz=>font(kind,sz,{weight:own?(D.weight||900):ALT_WEIGHT[kind],italic:own&&!!D.italic});
 const tidy=x=>String(x).replace(/[,.;:"“”]+$/g,'').replace(/^["“]+/,'');
 const cased=(x,i)=>caseMode==='upper'?x.toUpperCase():caseMode==='lower'?x.toLowerCase():(i===0?x.charAt(0).toUpperCase()+x.slice(1):x);
 let words=g.words.map(([wd,ws,d],i)=>({label:cased(tidy(wd),i),ws,d:Math.max(d,.12)})).filter(x=>x.label);if(!words.length)return;
 let cur=-1;for(let i=0;i<words.length;i++)if(t>=words[i].ws-.03)cur=i;
 let pi=follow?cur:heroIndex(g.words,emph);
 if(D.reveal==='single'){if(cur<0)return;words=[words[cur]];cur=0;pi=0}
 const boxy=BOXY.has(D.hi),pad=i=>boxy&&(follow||i===pi)?1:0;
 let unit=Math.min(w,h*.75)*.084*(D.size||1)*(info.capScale||1)*(kind==='script'?1.18:1);const maxW=w*(D.align==='left'?.84:.88);let wid=[],lines=[];
 // Line breaks: every way of splitting the phrase (it is at most a few words) is scored, preferring fewer lines,
 // even line lengths, no stranded short word ("1" alone on a line) and, for hero designs, the key word starting a line.
 const heroWant=!!D.heroBreak&&!follow&&pi>0&&words.length>2;
 const layout=()=>{c.font=fnt(unit);wid=words.map(x=>c.measureText(x.label).width);const gap=unit*.3,px=unit*.3,n=words.length,ww=i=>wid[i]+pad(i)*px*2;
  const split=br=>{const ls=[];let L=[],lw=0;for(let i=0;i<n;i++){if(L.length&&br(i)){ls.push({idx:L,w:lw});L=[];lw=0}lw+=(L.length?gap:0)+ww(i);L.push(i)}if(L.length)ls.push({idx:L,w:lw});return ls};
  if(n>8){let lw=0;lines=split(i=>{const b=lw>0&&lw+gap+ww(i)>maxW;lw=b?ww(i):lw+(lw?gap:0)+ww(i);return b});return}
  let best=null,bc=Infinity;
  for(let m=0;m<1<<(n-1);m++){const br=i=>i>0&&(m>>(i-1)&1),ls=split(br),ws=ls.map(l=>l.w),widest=Math.max(...ws);
   let cost=ls.length*.35+(widest>maxW?10+widest/maxW:0)+(ls.length>3?4:0);
   if(ls.length>1){cost+=(widest-Math.min(...ws))/maxW*.5;for(const l of ls)if(l.idx.length===1&&wid[l.idx[0]]<maxW*.3&&!(heroWant&&l.idx[0]===pi))cost+=1.2}
   if(heroWant&&!br(pi))cost+=.5;if(cost<bc){bc=cost;best=ls}}
  lines=best};
 layout();
 // Never collapse: a line that still doesn't fit (one long word) shrinks the whole caption; so does a 4th line.
 for(let k=0;k<2;k++){const widest=Math.max(...lines.map(l=>l.w));if(widest>maxW){unit*=maxW/widest*.98;layout()}else if(lines.length>3){unit*=.85;layout()}else break}
 const gap=unit*.3,px=unit*.3,lined=D.line&&D.line!=='none',lh=unit*(lined?1.72:1.48),total=lines.length*lh,letter=h*(s.letterbox||0);
 let top=h*(posY(e)??.7)-total/2;top=Math.max(letter+unit*.7,Math.min(top,h-letter-unit*.7-total));
 const appear=ease((t-g.start)/.16),out=Math.max(0,Math.min(1,(t-(words.at(-1).ws+words.at(-1).d)-.05)/.1)),dark=lum(s.accent)>.45,ink=D.text==='dark'?'#151515':(s.ink||'#ffffff');
 // Word positions (stable for the whole phrase, so highlights can move between words).
 const pos=[];lines.forEach((l,li)=>{let x=D.align==='left'?w*.08:w/2-l.w/2;const y=top+li*lh+lh/2;for(const i of l.idx){const ww=wid[i]+pad(i)*px*2;pos[i]={x,y,w:ww,tx:x+pad(i)*px,li};x+=ww+gap}});
 c.save();c.globalAlpha*=appear*(1-out);c.textBaseline='middle';c.textAlign='left';c.lineJoin='round';c.font=fnt(unit);
 const cx=w/2,cy=top+total/2,sc=(D.motion==='fade'?1:.93+.07*appear);c.translate(cx,cy);if(D.tilt)c.rotate(D.tilt*Math.PI/180);c.scale(sc,sc);c.translate(-cx,-cy);
 // Line backgrounds.
 if(lined)lines.forEach(l=>{const a=pos[l.idx[0]],b=pos[l.idx.at(-1)],x0=a.x-unit*.42,x1=b.x+b.w+unit*.42,y=a.y;c.save();
  if(D.line==='bubble'){c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=unit*.5;c.shadowOffsetY=unit*.08;c.fillStyle='#ffffff';rr(c,x0,y-unit*.74,x1-x0,unit*1.48,unit*.74);c.fill()}
  else if(D.line==='bar'){c.fillStyle='rgba(0,0,0,.58)';rr(c,x0,y-unit*.7,x1-x0,unit*1.4,unit*.14);c.fill()}
  else{c.fillStyle='rgba(8,8,10,.7)';rr(c,x0,y-unit*.74,x1-x0,unit*1.48,unit*.1);c.fill()}c.restore()});
 // The highlight for word pi, behind its text.
 const settle=!!info.exporting,H=pi>=0&&pos[pi]?pos[pi]:null,since=H?(settle?9:Math.max(0,t-words[pi].ws)):0,lit=H&&(follow||t>=words[pi].ws-.03),wipe=ease(since/.18);
 let hx=H?.x,hw=H?.w;if(H&&D.motion==='slide'&&pi>0&&pos[pi-1]?.li===H.li&&since<.14){const k=ease(since/.14),P=pos[pi-1];hx=P.x+(H.x-P.x)*k;hw=P.w+(H.w-P.w)*k}
 const hy=H?H.y-(D.bounce?unit*.16*Math.exp(-since*12):0):0,pop=D.motion==='pop'||D.motion==='slide'?1+.1*Math.exp(-since*14):1;
 if(lit&&D.hi!=='fill'&&D.hi!=='text'&&D.hi!=='glow'){c.save();c.translate(hx+hw/2,hy);c.scale(pop,pop);
  if(D.motion==='flicker')c.globalAlpha*=since<.22&&Math.sin(since*80)<0?.35:1;
  if(s.glow>.3){c.shadowColor=s.accent;c.shadowBlur=unit*.9*s.glow}else{c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=unit*.35;c.shadowOffsetY=unit*.06}
  c.fillStyle=D.hi==='invert'?'#ffffff':s.accent;c.strokeStyle=s.accent;
  if(D.hi==='pill'){rr(c,-hw/2,-unit*.66,hw,unit*1.32,unit*.28);c.fill()}
  else if(D.hi==='box'||D.hi==='invert'){rr(c,-hw/2,-unit*.68,hw,unit*1.36,unit*.06);c.fill()}
  else if(D.hi==='tag'){c.rotate(-4*Math.PI/180);rr(c,-hw/2,-unit*.68,hw,unit*1.36,unit*.3);c.fill();c.shadowColor='transparent';c.lineWidth=unit*.12;c.strokeStyle='#ffffff';c.stroke()}
  else if(D.hi==='outline'){c.shadowColor='transparent';c.lineWidth=Math.max(1.5,unit*.09);rr(c,-hw/2,-unit*.64,hw,unit*1.28,unit*.22);c.stroke()}
  else if(D.hi==='underline'){c.shadowColor='transparent';c.fillStyle=s.accent;rr(c,-hw/2,unit*.42,hw*wipe,unit*.17,unit*.08);c.fill()}
  else if(D.hi==='marker'){c.shadowColor='transparent';c.globalAlpha*=.92;c.transform(1,0,-.18,1,0,0);rr(c,-hw/2-unit*.12,-unit*.5,(hw+unit*.24)*wipe,unit*1.02,unit*.16);c.fill()}
  c.restore()}
 // Text.
 const base=(label,x,y,fill)=>{c.save();
  if(D.text==='stroke'){c.shadowColor='rgba(0,0,0,.55)';c.shadowBlur=unit*.3;c.shadowOffsetY=unit*.05;c.lineWidth=unit*.17;c.strokeStyle='rgba(0,0,0,.82)';c.strokeText(label,x,y);c.shadowColor='transparent'}
  else if(D.text==='sticker'){c.shadowColor=s.accent;c.shadowOffsetX=unit*.09;c.shadowOffsetY=unit*.11;c.lineWidth=unit*.28;c.strokeStyle='#1b1b1b';c.strokeText(label,x,y);c.shadowColor='transparent'}
  else if(D.text==='glow'){c.shadowColor=s.accent;c.shadowBlur=unit*.7;c.lineWidth=Math.max(1,unit*.06);c.strokeStyle=s.accent;c.strokeText(label,x,y)}
  else if(D.text==='softglow'){c.shadowColor='rgba(255,196,150,.55)';c.shadowBlur=unit*.8}
  else if(D.text==='shadow'){c.shadowColor='rgba(0,0,0,.62)';c.shadowBlur=unit*.45;c.shadowOffsetY=unit*.06}
  else if(D.text==='plain'&&!lined){c.shadowColor='rgba(0,0,0,.5)';c.shadowBlur=unit*.25}
  c.fillStyle=fill;c.fillText(label,x,y);c.restore()};
 words.forEach((it,i)=>{const P=pos[i];if(!P)return;let label=it.label;
  if(D.reveal==='letter'){if(i>cur)return;if(i===cur&&!settle){const n=Math.ceil(label.length*Math.min(1,(t-it.ws)/Math.min(.28,it.d)));label=label.slice(0,Math.max(1,n))}}
  const spoken=t>=it.ws-.03,isHi=i===pi&&lit;c.save();if(D.dim&&!spoken)c.globalAlpha*=D.dim;
  let y=P.y,fill=ink;
  if(isHi){if(D.bounce)y=hy;
   if(boxy&&D.hi!=='outline'){fill=D.hi==='invert'?'#111111':(dark?'#111111':'#ffffff');c.save();c.translate(hx+hw/2,y);c.scale(pop,pop);if(D.hi==='tag')c.rotate(-4*Math.PI/180);c.fillStyle=fill;c.fillText(label,-hw/2+px+(P.tx-P.x-px),unit*.04);c.restore();c.restore();return}
   if(D.hi==='marker')fill=dark?'#111111':'#ffffff';
   if(D.hi==='text'||D.hi==='outline')fill=s.accent;
   if(D.hi==='glow'){c.save();c.shadowColor=s.accent;c.shadowBlur=unit*1.1;if(D.motion==='flicker'&&since<.22&&Math.sin(since*80)<0)c.globalAlpha*=.4;c.fillStyle=s.accent;c.fillText(label,P.tx,y);c.fillText(label,P.tx,y);c.restore();c.restore();return}}
  if(D.hi==='fill'&&spoken&&i===cur){base(label,P.tx,y,ink);const pr=settle?1:Math.min(1,(t-it.ws)/Math.max(.12,it.d));c.save();c.beginPath();c.rect(P.tx-2,y-unit,(wid[i]+4)*pr,unit*2);c.clip();c.fillStyle=s.accent;c.fillText(label,P.tx,y);c.restore();c.restore();return}
  base(label,P.tx,y,fill);c.restore()});
 c.restore()}
function captionGroups(e){let g=groupCache.get(e);if(g)return g;g=[];let cur=null;
 const W=e.words||[],lastOfPhrase=i=>i===W.length-1||W[i][3]===1||W[i+1][1]-(W[i][1]+W[i][2])>.55||/[.!?]$/.test(W[i][0]);
 W.forEach((wd,i)=>{const [text,t,d]=wd;const full=cur&&cur.words.length>=4&&!(cur.words.length===4&&lastOfPhrase(i)&&String(text).length<=8);// a lone last word joins the phrase before it
  if(!cur||t-cur.end>.55||full||cur.words.at(-1)[3]===1||/[.!?]$/.test(cur.words.at(-1)[0])){cur={start:t,end:t+d,words:[]};g.push(cur)}cur.words.push(wd);cur.end=t+d});
 if(!g.length&&e.text){const words=e.text.split(/\s+/).filter(Boolean),step=e.duration/Math.max(1,words.length);for(let i=0;i<words.length;i+=4){const ws=words.slice(i,i+4).map((x,k)=>[x,e.start+(i+k)*step,step*.9]);g.push({start:ws[0][1],end:ws.at(-1)[1]+step,words:ws})}}
 groupCache.set(e,g);return g}

/* ---------- Theme scenes (Lavender Editorial) ----------
   Drawn from the recipe's palette, never the caption style, so changing caption colours leaves the scenes intact.
   The presenter keeps moving inside every graphic: the live source frame is redrawn into the card each frame. */
const THEME_PAL=id=>Catalog.THEME_RECIPES?.[id]?.palette||{violet:'#8b5cf6',violetDeep:'#6d3ef0',lilac:'#c9b8ff',paper:'#fbfaff',ink:'#1d1a24',charcoal:'#17161b'};
const COVER_SCENES=new Set(['player','search']);
// scenes that carry the spoken words themselves: the running captions step aside while they are on screen
const CAPTION_QUIET=new Set(['steps','player','search','list','statement','question','title','emph']);
const normW=x=>String(x||'').toLowerCase().replace(/[^\p{L}\p{N}%'’-]/gu,'');
function wrapLines(c,words,maxW,fontFor){const lines=[];let cur=[],cw=0;for(const wd of words){c.font=fontFor(wd);const ww=c.measureText(wd+' ').width;if(cur.length&&cw+ww>maxW){lines.push(cur);cur=[];cw=0}cur.push(wd);cw+=ww}if(cur.length)lines.push(cur);return lines}
// draws words centred on several lines; emphasised words in violet and heavier
function drawWrapped(c,text,P,cx,cy,size,maxW,{em=[],color,a=1,weight=700,lift=0,lineH=1.12,emColor}={}){const ems=new Set(em.map(normW)),words=String(text||'').split(/\s+/).filter(Boolean);if(!words.length)return 0;
 const fontFor=wd=>font('sans',size,{weight:ems.has(normW(wd))?Math.min(900,weight+100):weight});let lines=wrapLines(c,words,maxW,fontFor);
 while(lines.length>4&&size>8){size*=.88;lines=wrapLines(c,words,maxW,fontFor)}
 const lh=size*lineH,top=cy-lh*(lines.length-1)/2;c.save();c.globalAlpha*=a;c.textBaseline='middle';c.textAlign='left';
 lines.forEach((ln,li)=>{const ws=ln.map(wd=>{c.font=fontFor(wd);return c.measureText(wd).width}),sp=size*.26,tot=ws.reduce((n,x)=>n+x,0)+sp*(ln.length-1);let x=cx-tot/2;
  ln.forEach((wd,k)=>{c.font=fontFor(wd);c.fillStyle=ems.has(normW(wd))?(emColor||P.violet):(color||P.ink);c.fillText(wd,x,top+li*lh+lift);x+=ws[k]+sp})});c.restore();return lh*lines.length}
// full frame → rounded card on paper, then back out to full frame at the end
function coverFrame(t,D,card,w,h,IN=.45,OUT=.55){const full={x:0,y:0,w,h},L=(A,B,k)=>({x:A.x+(B.x-A.x)*k,y:A.y+(B.y-A.y)*k,w:A.w+(B.w-A.w)*k,h:A.h+(B.h-A.h)*k});
 if(t<IN){const k=easeInOut(t/IN);return {paper:k,rect:L(full,card,k),rad:w*.035*k,a:0}}if(t>D-OUT){const k=easeInOut((t-(D-OUT))/OUT);return {paper:1-k,rect:L(card,full,k),rad:w*.035*(1-k),a:0}}
 return {paper:1,rect:card,rad:w*.035,a:Math.min(ease((t-IN)/.3),clamp((D-OUT-t)/.2))}}
function paperBg(c,P,w,h,a,dark){if(a<=0)return;c.save();c.globalAlpha=a;c.fillStyle=dark?P.charcoal:P.paper;c.fillRect(0,0,w,h);c.globalAlpha=a*(dark?.22:.55);c.fillStyle=dark?P.violet:P.lilac;c.beginPath();c.ellipse(w*1.02,h*.02,w*.42,h*.16,0,0,7);c.fill();c.globalAlpha=a*(dark?.14:.35);c.beginPath();c.ellipse(-w*.05,h*1.0,w*.4,h*.14,0,0,7);c.fill();c.restore()}
function presenterCard(c,info,f,w){if(f.rect.h<2)return;c.save();c.shadowColor='rgba(40,20,90,.28)';c.shadowBlur=w*.05;c.shadowOffsetY=w*.015;c.fillStyle='#fff';rr(c,f.rect.x,f.rect.y,f.rect.w,f.rect.h,f.rad);c.fill();c.restore();drawPresenter(c,info,f.rect.x,f.rect.y,f.rect.w,f.rect.h,f.rad)}
let heroShine=null,stepsFrost=null,stepsFrost2=null;
function drawScene2(c,e,t,info,P){const {w,h}=info,D=e.duration;
 if(e.kind==='steps'){// full-screen "blueprint" moment: a white wave wipes over the video into a dark grid with drifting violet/white glows,
  // a portrait card floats in the middle, each step's gem appears and its letters fade in out of order when said;
  // at the end the card dims and the whole scene whips up (motion blur) back to the video
  const S=Math.min(w,h),items=(e.items||[]).slice(0,6),n=items.length;if(!n)return;
  const oq=x=>1-Math.pow(1-clamp(x),4),io=x=>{x=clamp(x);return x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2};
  const W1=.24,W2=.48,OUT=.5,xo=clamp((t-(D-OUT))/OUT),dim=clamp(xo/.3),whip=io((xo-.25)/.75);if(whip>=1)return;
  const at=i=>Math.max(+(e.beats?.[i])||0,W2+.15+i*.2),lt=i=>t-at(i);
  const seed=[...String(e.id||'s')].reduce((a,ch)=>a*31+ch.charCodeAt(0)>>>0,11),rnd=k=>{const x=Math.sin(seed*.0013+k*12.9898)*43758.5453;return x-Math.floor(x)};
  const scene=(oy,al)=>{if(al<=0)return;c.save();c.globalAlpha*=al;c.translate(0,oy);
   // background: near-black, fine grid, a violet glow drifting in from the top left, a soft white glow bottom right
   c.fillStyle='#060509';c.fillRect(0,-2,w,h+4);
   const cell=w/11;c.strokeStyle='rgba(255,255,255,.055)';c.lineWidth=Math.max(1,S*.0015);c.beginPath();for(let x=cell*.5;x<w;x+=cell){c.moveTo(x,0);c.lineTo(x,h)}for(let y=cell*.5;y<h;y+=cell){c.moveTo(0,y);c.lineTo(w,y)}c.stroke();
   const glow=(x,y,rx,ry,stops)=>{c.save();c.translate(x,y);c.scale(1,ry/rx);const g=c.createRadialGradient(0,0,0,0,0,rx);stops.forEach(([o,col])=>g.addColorStop(o,col));c.fillStyle=g;c.beginPath();c.arc(0,0,rx,0,7);c.fill();c.restore()};
   const dr=clamp(t/D);glow(w*.02+dr*w*.06,h*.1+dr*h*.05,S*.36,S*.5,[[0,'rgba(124,40,255,1)'],[.6,'rgba(118,45,240,.95)'],[1,'rgba(124,58,237,0)']]);
   glow(w*.98-dr*w*.05,h*.8-dr*h*.04,S*.3,S*.42,[[0,'rgba(255,255,255,1)'],[.55,'rgba(236,228,255,.92)'],[1,'rgba(201,184,255,0)']]);
   // the card
   let tf=S*.1,fs=S*.06;const head0=String(e.text||'').trim();c.font=font('sans',tf,{weight:700});let hW=c.measureText(head0).width;c.font=font('sans',fs,{weight:500});let iW=Math.max(...items.map(x=>c.measureText(String(x)).width));
   const want=Math.max(hW,iW+fs*1.5),maxIn=w*.8-S*.12;if(want>maxIn){const k=maxIn/want;tf*=k;fs*=k;hW*=k;iW*=k}
   const pad=S*.055,cw=clamp(Math.max(hW,iW+fs*1.5)+pad*2,S*.5,w*.8),row=fs*1.62,ch=pad*.95+tf*1.2+n*row+Math.max(cw*.3,S*.16),cx=(w-cw)/2,rad=S*.04;
   const ck=oq((t-W1)/.5),float=Math.sin(info.time*1.4)*S*.004,top=h*.46-ch/2+float+(1-ck)*S*.03,sc=1.05-.05*ck;
   c.save();c.globalAlpha*=clamp((t-W1)/.18);c.translate(w/2,top+ch/2);c.scale(sc,sc);c.translate(-w/2,-(top+ch/2));
   c.shadowColor='rgba(0,0,0,.5)';c.shadowBlur=S*.06;c.shadowOffsetY=S*.015;c.fillStyle='#fff';rr(c,cx,top,cw,ch,rad);c.fill();c.shadowColor='transparent';
   c.save();rr(c,cx,top,cw,ch,rad);c.clip();
   // lavender curve in the lower left, faint italic initial in the lower right
   {const g=c.createLinearGradient(cx,top+ch,cx+cw*.6,top+ch*.45);g.addColorStop(0,'rgba(214,198,255,.95)');g.addColorStop(1,'rgba(240,234,255,0)');c.fillStyle=g;c.beginPath();c.arc(cx+cw*.95,top+ch*.15,cw*1.05,Math.PI*.55,Math.PI*1.02);c.lineTo(cx-1,top+ch+1);c.closePath();c.fill()}
   const initial=(String(e.text||'').match(/\b(?!How\b)([A-Z])[A-Za-z]+/)||[])[1]||String(e.text||'S').trim().charAt(0).toUpperCase();
   c.font=font('serif',Math.max(cw*.5,S*.3),{weight:700,italic:true});c.fillStyle='rgba(23,22,27,.09)';c.textAlign='right';c.textBaseline='alphabetic';c.fillText(initial.toLowerCase(),cx+cw-pad*.6,top+ch-pad*.5);c.textAlign='left';c.textBaseline='middle';c.restore();
   // heading: violet gradient
   const head=head0;c.font=font('sans',tf,{weight:700});const hw=c.measureText(head).width,hs=Math.min(1,(cw-pad*2)/Math.max(1,hw));c.font=font('sans',tf*hs,{weight:700});
   const hg=c.createLinearGradient(cx+pad,0,cx+pad+hw*hs,0);hg.addColorStop(0,P.violetDeep||'#6d28d9');hg.addColorStop(1,P.lilac);c.fillStyle=hg;c.fillText(head,cx+pad,top+pad*.9+tf*.55);
   // steps: the gem first, then the letters fade in out of order
   items.forEach((it,i)=>{const l=lt(i);if(l<=0)return;const ry=top+pad*.9+tf*1.25+i*row+row*.5,gx=cx+pad+fs*.45,gr=fs*.45,gk=oq(l/.25);
    c.save();c.globalAlpha*=gk;const gg=c.createLinearGradient(gx-gr,ry-gr,gx+gr,ry+gr);gg.addColorStop(0,P.lilac);gg.addColorStop(1,P.violetDeep||P.violet);c.fillStyle=gg;c.beginPath();c.arc(gx,ry,gr,0,7);c.fill();
     // a cube seen from its corner: a lighter top face and three white edges meeting in the middle
     const q=gr*.62,pt=a=>[gx+Math.cos(a)*q,ry+Math.sin(a)*q],up=-Math.PI/2,ul=up-Math.PI*2/3+Math.PI/3,ur=up+Math.PI/3;
     c.fillStyle='rgba(255,255,255,.35)';c.beginPath();c.moveTo(gx,ry);c.lineTo(...pt(Math.PI*7/6));c.lineTo(...pt(up));c.lineTo(...pt(-Math.PI/6));c.closePath();c.fill();
     c.strokeStyle='#fff';c.lineWidth=Math.max(1.2,gr*.14);c.lineCap='round';c.beginPath();[Math.PI*7/6,-Math.PI/6,Math.PI/2].forEach(a=>{c.moveTo(gx,ry);c.lineTo(...pt(a))});c.stroke();c.restore();
    const txt=String(it);c.font=font('sans',fs,{weight:500});const x0=gx+gr+fs*.45,tw=c.measureText(txt).width,fit=Math.min(1,(cx+cw-pad*.7-x0)/Math.max(1,tw));if(fit<1)c.font=font('sans',fs*fit,{weight:500});
    c.fillStyle=P.ink||'#111018';const base=c.globalAlpha;let x=x0;[...txt].forEach((ch2,k)=>{const a=clamp((l-.12-rnd(i*40+k)*.45)/.18);if(a>0){c.globalAlpha=base*a;c.fillText(ch2,x,ry)}x+=c.measureText(ch2).width});c.globalAlpha=base});
   // the end: the card dims before the whip
   if(dim>0){c.fillStyle=`rgba(20,18,28,${.38*dim})`;rr(c,cx,top,cw,ch,rad);c.fill()}
   c.restore();c.restore()};
  c.save();c.textBaseline='middle';c.textAlign='left';
  if(t<W1){// the wave rises over the video
   const k=io(t/W1),edge=h*(1.05-1.15*k);scene(0,0);c.save();c.beginPath();c.moveTo(0,h);for(let x=0;x<=w;x+=w/24)c.lineTo(x,edge+Math.sin(x/w*Math.PI*2.2+t*9)*h*.035);c.lineTo(w,h);c.closePath();
   const g=c.createLinearGradient(0,edge-h*.05,0,edge+h*.12);g.addColorStop(0,'rgba(139,92,246,.95)');g.addColorStop(.35,'rgba(221,210,255,1)');g.addColorStop(1,'#ffffff');c.fillStyle=g;c.fill();c.restore();
  }else{
   if(whip>0){for(let g=4;g>=1;g--)scene(-whip*h*1.1+g*h*.05*Math.sin(whip*Math.PI),.16*(1-whip));scene(-whip*h*1.1,1-whip*.6)}else scene(0,1);
   if(t<W2){// the white band keeps going up and off, uncovering the scene
    const k=io((t-W1)/(W2-W1)),edge=h*(1.05-1.2*k);c.save();c.beginPath();c.moveTo(0,-2);c.lineTo(0,edge);for(let x=0;x<=w;x+=w/24)c.lineTo(x,edge+Math.sin(x/w*Math.PI*2.2+t*9)*h*.035);c.lineTo(w,-2);c.closePath();
     const g=c.createLinearGradient(0,edge-h*.1,0,edge+h*.04);g.addColorStop(0,'#ffffff');g.addColorStop(.7,'rgba(221,210,255,1)');g.addColorStop(1,'rgba(139,92,246,.9)');c.fillStyle=g;c.globalAlpha*=1-clamp((k-.85)/.15);c.fill();c.restore()}
  }
  c.restore();return}
 if(e.kind==='hero'){// one huge word behind the speaker, in the theme's look: lilac glow, white-to-lilac letters on a violet offset,
  // the line-and-dot label above; three entrances and three matching exits, a slow push-in and a gentle float while it holds
  const word=String(e.text||'').toUpperCase().trim();if(!word)return;const behind=!!info.behindPass,anim=[0,1,2].includes(e.anim)?e.anim:0;
  const XD=.5,xo=clamp((t-(D-XD))/XD);if(xo>=1)return;const xe=ease(xo);
  const land=w>h*.9;
  let fs=w*.3;c.save();c.font=font('sans',fs,{weight:900});fs=Math.min(fs*(w*(behind?.92:.86))/Math.max(1,c.measureText(word).width),h*(behind?(land?.28:.19):.11));c.font=font('sans',fs,{weight:900});
  const chars=[...word],ws=chars.map(ch=>c.measureText(ch).width),track=-fs*.02,total=ws.reduce((n,x)=>n+x,0)+track*(chars.length-1),n=chars.length;
  const cy=behind&&info.headY!=null?clamp(info.headY+fs*.5,h*.14+fs*.5,h*.42):behind?h*.25:h*.09+fs*.55;
  const sc=1+.045*ease(clamp(t/D))+(anim===1?xe*.06:0);
  c.translate(w/2,cy);c.scale(sc,sc);c.translate(-w/2,-cy);c.textBaseline='middle';c.textAlign='left';c.lineJoin='round';
  // letter positions: tracking closes in (style 2) and opens out again on its exit
  const spread=anim===1?((1-ease(clamp(t/.7)))+xe*.8)*fs*.5:0,tot=total+spread*(n-1),x0=w/2-tot/2,pos=[];{let x=x0;for(let i=0;i<n;i++){pos.push(x);x+=ws[i]+track+spread}}
  const hold=clamp(t/.9)*(1-xe),fl=i=>Math.sin(info.time*2.1+i*.7)*fs*.012*hold;// gentle float once it has landed
  const fillG=c.createLinearGradient(0,cy-fs*.5,0,cy+fs*.5);fillG.addColorStop(0,'#ffffff');fillG.addColorStop(.55,'#f1ecff');fillG.addColorStop(1,P.lilac);
  const off=fs*.034;
  const letter=(ch,x,y,al)=>{if(al<=0)return;c.save();c.globalAlpha*=al;c.fillStyle=P.violetDeep||P.violet;c.fillText(ch,x+off,y+off);c.fillStyle=fillG;c.fillText(ch,x,y);c.restore()};
  const enter=ease(clamp(t/.55)),vis=enter*(1-(anim===1?xe:0));
  // sparkle dust drifting up around the word (seeded per element so it never jumps), and a lens streak as it lands
  {const seed=[...String(e.id||word)].reduce((a,ch)=>a*31+ch.charCodeAt(0)>>>0,7),rnd=k=>{const x=Math.sin(seed*.001+k*12.9898)*43758.5453;return x-Math.floor(x)};const da=enter*(1-xe);
   if(da>0)for(let k=0;k<16;k++){const life=(t*.35+rnd(k))%1,px=x0+tot*(rnd(k+40)*1.1-.05),py=cy+fs*(.5-life*1.3)+Math.sin(t*2+k)*fs*.04,tw=.5+.5*Math.sin(t*6+k*1.7),r=fs*(.012+rnd(k+80)*.02);
    c.save();c.globalAlpha*=da*tw*Math.sin(life*Math.PI)*.9;c.fillStyle=k%3?P.lilac:'#ffffff';if(k%4===0){c.translate(px,py);c.rotate(t);c.beginPath();for(let q=0;q<4;q++){c.rotate(Math.PI/2);c.moveTo(0,0);c.quadraticCurveTo(r*.4,r*.4,0,r*3)}c.fill()}else{c.beginPath();c.arc(px,py,r,0,7);c.fill()}c.restore()}
   const st=clamp((t-.12)/.5);if(st>0&&st<1){const sx=x0-fs+(tot+fs*2)*ease(st),sg=c.createLinearGradient(sx-tot*.35,0,sx+tot*.05,0);sg.addColorStop(0,'rgba(201,184,255,0)');sg.addColorStop(.85,'rgba(255,255,255,.75)');sg.addColorStop(1,'rgba(255,255,255,0)');
    c.save();c.globalAlpha*=Math.sin(st*Math.PI);c.fillStyle=sg;c.fillRect(sx-tot*.35,cy-fs*.035,tot*.4,fs*.07);c.restore()}}
  // lilac glow behind the word (the theme's wash, focused)
  {const ga=.32*enter*(1-xe);if(ga>0){c.save();c.translate(w/2,cy);c.scale(1,(fs*1.1)/(tot*.62));const g=c.createRadialGradient(0,0,0,0,0,tot*.62);g.addColorStop(0,`rgba(201,184,255,${ga})`);g.addColorStop(.55,`rgba(139,92,246,${ga*.35})`);g.addColorStop(1,'rgba(139,92,246,0)');c.fillStyle=g;c.fillRect(-tot*.62,-tot*.62,tot*1.24,tot*1.24);c.restore()}}
  if(anim===0){
   // enter: outlines rise letter by letter, then the fill sweeps in behind a violet edge; exit: the fill sweeps off to the right, the outlines fade
   const wipeIn=ease(clamp((t-.3)/.55)),wipeOut=xe,rise=i=>ease(clamp((t-i*.035)/.4));
   c.lineWidth=Math.max(1.5,fs*.028);c.strokeStyle=P.lilac;
   chars.forEach((ch,i)=>{const k=rise(i);if(k<=0)return;c.save();c.globalAlpha*=k*(1-clamp(xo*1.4-.4));c.strokeText(ch,pos[i],cy+(1-k)*fs*.35+fl(i));c.restore()});
   if(wipeIn>0&&wipeOut<1){const L=x0-fs*.12,W2=tot+fs*.3;c.save();c.beginPath();c.rect(L+W2*wipeOut,cy-fs*1.5,W2*(wipeIn-wipeOut),fs*3);c.clip();
    chars.forEach((ch,i)=>letter(ch,pos[i],cy+(1-rise(i))*fs*.35+fl(i),1));c.restore();
    const edge=wipeIn<1?L+W2*wipeIn:wipeOut>0?L+W2*wipeOut:null;if(edge!=null){const eg=c.createLinearGradient(edge-fs*.28,0,edge,0);eg.addColorStop(0,'rgba(139,92,246,0)');eg.addColorStop(1,P.violet);c.save();c.fillStyle=eg;c.globalAlpha*=.6;c.fillRect(edge-fs*.28,cy-fs*.56,fs*.28,fs*1.12);c.restore()}}
  }else if(anim===1){
   // enter: letters scale in from the centre outwards as the tracking closes, then a light band passes; exit: tracking opens, letters fade
   const mid=(n-1)/2,kin=i=>ease(clamp((t-Math.abs(i-mid)*.05)/.45));
   chars.forEach((ch,i)=>{const k=kin(i);if(k<=0)return;const cx=pos[i]+ws[i]/2,s2=.6+.4*k;c.save();c.translate(cx,cy+fl(i));c.scale(s2,s2);letter(ch,-ws[i]/2,0,k*(1-clamp(xo*1.6-Math.abs(i-mid)/n)));c.restore()});
   const sh=clamp((t-.75)/.6);if(sh>0&&sh<1){// the band only lights the letters: glyph mask on a reused offscreen canvas
    const m=heroShine||(heroShine=document.createElement('canvas'));if(m.width!==c.canvas.width||m.height!==c.canvas.height){m.width=c.canvas.width;m.height=c.canvas.height}
    const mc=m.getContext('2d'),T=c.getTransform(),bx=x0-fs+(tot+fs*2)*ease(sh);mc.setTransform(1,0,0,1,0,0);mc.globalCompositeOperation='source-over';mc.clearRect(0,0,m.width,m.height);
    mc.setTransform(T);mc.font=c.font;mc.textBaseline='middle';mc.textAlign='left';mc.fillStyle='#fff';chars.forEach((ch,i)=>{const k=kin(i),cx=pos[i]+ws[i]/2;mc.save();mc.translate(cx,cy+fl(i));mc.scale(.6+.4*k,.6+.4*k);mc.fillText(ch,-ws[i]/2,0);mc.restore()});
    mc.globalCompositeOperation='source-in';const bg=mc.createLinearGradient(bx-fs*.5,0,bx+fs*.5,0);bg.addColorStop(0,'rgba(255,255,255,0)');bg.addColorStop(.5,'rgba(255,255,255,.95)');bg.addColorStop(1,'rgba(255,255,255,0)');mc.fillStyle=bg;mc.fillRect(bx-fs*.5,cy-fs,fs,fs*2);
    c.save();c.setTransform(1,0,0,1,0,0);c.drawImage(m,0,0);c.restore()}
  }else{
   // enter: the word slides up out of a violet line, trailed by two lilac outline echoes; exit: it sinks back into the line
   const base=cy+fs*.5,echo=ease(clamp((t-.25)/.6))*(1-xe),up=i=>ease(clamp((t-i*.025)/.5))*(1-ease(clamp(xo*1.3-i/n*.3)));
   c.save();c.beginPath();c.rect(-w,-h,w*3,base+fs*.08+h);c.clip();
   c.lineWidth=Math.max(1.2,fs*.022);
   for(const [j,al] of [[2,.3],[1,.55]]){const dy=-j*fs*.42*echo;if(echo<=0)break;c.strokeStyle=P.lilac;c.save();c.globalAlpha*=al*echo;chars.forEach((ch,i)=>c.strokeText(ch,pos[i],cy+dy+fl(i)));c.restore()}
   chars.forEach((ch,i)=>letter(ch,pos[i],cy+(1-up(i))*fs*1.15+fl(i),1));c.restore();
   const lnIn=ease(clamp(t/.35)),ln=Math.max(lnIn*(1-clamp((t-.7)/.4)),xe>0?Math.sin(Math.PI*clamp(xo*1.1)):0);if(ln>0){c.save();c.fillStyle=P.violet;c.globalAlpha*=ln;c.fillRect(w/2-tot/2*lnIn,base+fs*.06,tot*lnIn,Math.max(2,fs*.03));c.restore()}
  }
  // the theme's line-and-dot label above the word: a dot, the label, then a thin line that draws out to the word's edge
  {const kin=ease(clamp((t-.35)/.5)),kout=ease(clamp(xo*1.5));const ka=kin*(1-kout);if(ka>0){
   const ky=cy-fs*.66,dotR=Math.max(2.5,fs*.05),lab=String(e.sub||'').toUpperCase().trim(),ks=Math.max(10,fs*.17);
   c.save();c.font=font('sans',ks,{weight:700});c.textBaseline='middle';c.textAlign='left';
   const lx=x0+fs*.04,tx=lx+dotR*2.6,tw=lab?c.measureText(lab).width+ks*.03*lab.length:0,ls=tx+tw+(lab?ks*.7:0),le=x0+tot-fs*.04;
   c.globalAlpha*=ka;c.fillStyle=P.violet;c.beginPath();c.arc(lx+dotR,ky,dotR*(.6+.4*kin),0,7);c.fill();
   if(lab){c.fillStyle='#ffffff';let x=tx;for(const ch of lab){c.fillText(ch,x,ky);x+=c.measureText(ch).width+ks*.03}}
   const lineK=ease(clamp((t-.55)/.6))*(1-kout);if(lineK>0&&le>ls){c.strokeStyle=P.lilac;c.lineWidth=Math.max(1,fs*.012);c.beginPath();c.moveTo(ls,ky);c.lineTo(ls+(le-ls)*lineK,ky);c.stroke();c.fillStyle=P.lilac;c.beginPath();c.arc(ls+(le-ls)*lineK,ky,Math.max(1.5,fs*.022),0,7);c.fill()}
   c.restore()}}
  c.restore();return}
 if(e.kind==='list'){// footage on top, the list card below; each row arrives when it is said
  const f=coverFrame(t,D,{x:w*.07,y:h*.08,w:w*.86,h:h*.28},w,h);paperBg(c,P,w,h,f.paper);presenterCard(c,info,f,w);if(f.a<=0)return;
  const items=e.items.slice(0,6),bx=w*.07,by=h*.4,bw=w*.86,rowH=Math.min(h*.085,h*.44/Math.max(3,items.length+1)),bh=rowH*(items.length+1)+h*.03;
  c.save();c.globalAlpha=f.a;c.fillStyle='#fff';c.shadowColor='rgba(40,20,90,.16)';c.shadowBlur=w*.05;c.shadowOffsetY=w*.012;rr(c,bx,by+(1-f.a)*h*.02,bw,bh,w*.04);c.fill();c.restore();
  c.save();c.globalAlpha=f.a;c.textBaseline='middle';c.textAlign='left';c.font=font('sans',rowH*.42,{weight:800});c.fillStyle=P.violet;c.fillText(String(e.text||'').toUpperCase(),bx+w*.06,by+h*.015+rowH*.5);
  c.fillStyle=P.lilac;c.fillRect(bx+w*.06,by+h*.015+rowH*.92,bw-w*.12,Math.max(1,w*.002));c.restore();
  items.forEach((it,i)=>{const at=(e.beats?.[i]??(.6+i*.6)),k=ease(clamp((t-at+.12)/.3));if(k<=0)return;const y=by+h*.015+rowH*(i+1.5),x=bx+w*.06;
   c.save();c.globalAlpha=f.a*k;c.translate((1-k)*w*.05,0);const r=rowH*.26;c.fillStyle=P.violet;c.beginPath();c.arc(x+r,y,r,0,7);c.fill();c.fillStyle='#fff';c.font=font('sans',r*1.15,{weight:800});c.textAlign='center';c.textBaseline='middle';c.fillText(String(i+1),x+r,y+r*.04);
   c.textAlign='left';c.fillStyle=P.ink;let fs=rowH*.4;c.font=font('sans',fs,{weight:600});const maxW=bw-w*.12-r*3;while(c.measureText(it).width>maxW&&fs>8){fs*=.92;c.font=font('sans',fs,{weight:600})}c.fillText(it,x+r*2.8,y);c.restore()});return}
 if(e.kind==='carry'){// the list folds into small chips that ride the top of the frame for a moment
  const a=Math.min(ease(t/.25),clamp((D-t)/.35));if(a<=0)return;const items=e.items.slice(0,4);c.save();c.globalAlpha=a;c.textBaseline='middle';c.textAlign='left';const fs=w*.034,ph=fs*2;let x=w*.06,y=h*.07;
  for(const [i,it] of items.entries()){c.font=font('sans',fs,{weight:600});const tw=c.measureText(it).width+ph*1.2;if(x+tw>w*.94){x=w*.06;y+=ph*1.25}const k=ease(clamp((t-i*.08)/.3));c.globalAlpha=a*k;
   c.fillStyle='rgba(255,255,255,.94)';rr(c,x,y-(1-k)*ph*.5,tw,ph,ph/2);c.fill();c.fillStyle=P.violet;c.beginPath();c.arc(x+ph*.45,y+ph/2-(1-k)*ph*.5,ph*.13,0,7);c.fill();c.fillStyle=P.ink;c.fillText(it,x+ph*.75,y+ph/2-(1-k)*ph*.5);x+=tw+fs*.5}c.restore();return}
 if(e.kind==='statement'){// the main idea, large, with the presenter still talking in a card above it
  const f=coverFrame(t,D,{x:w*.25,y:h*.1,w:w*.5,h:h*.3},w,h);paperBg(c,P,w,h,f.paper);presenterCard(c,info,f,w);if(f.a<=0)return;
  drawWrapped(c,e.text,P,w/2,h*.6,w*.085,w*.82,{em:e.emphasis,a:f.a,lift:(1-f.a)*h*.015});return}
 if(e.kind==='question'){// dark explainer panel: the question, then the answer the speaker gives
  const f=coverFrame(t,D,{x:w*.3,y:h*.66,w:w*.4,h:h*.24},w,h);paperBg(c,P,w,h,f.paper,true);presenterCard(c,info,f,w);if(f.a<=0)return;
  c.save();c.globalAlpha=f.a;c.fillStyle=P.violet;c.font=font('sans',w*.2,{weight:900});c.textAlign='center';c.textBaseline='middle';c.globalAlpha=f.a*.9;c.fillText('?',w/2,h*.13);c.restore();
  const qh=drawWrapped(c,e.text,P,w/2,h*.3,w*.074,w*.84,{color:'#ffffff',a:f.a,weight:800,lift:(1-f.a)*h*.015});
  if(e.sub){const sa=f.a*ease(clamp((t-1.1)/.35));drawWrapped(c,e.sub,P,w/2,h*.3+qh/2+h*.075,w*.046,w*.8,{color:P.lilac,a:sa,weight:500})}return}
 if(e.kind==='title'){// closing title over the dimmed presenter, with a large cropped duplicate of the same words behind it
  const a=Math.min(ease(t/.4),clamp((D-t)/.25));if(a<=0)return;const words=String(e.text||'').split(/\s+/).filter(Boolean);if(!words.length)return;
  c.save();c.globalAlpha=a*.72;const g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,'rgba(23,22,27,.25)');g.addColorStop(.5,P.violetDeep);g.addColorStop(1,'rgba(23,22,27,.6)');c.fillStyle=g;c.fillRect(0,0,w,h);c.restore();
  const big=words.reduce((x,y)=>y.length>=x.length?y:x).toUpperCase();c.save();c.globalAlpha=a*.16;c.fillStyle='#fff';c.font=font('sans',w*.42,{weight:900});c.textAlign='left';c.textBaseline='middle';c.fillText(big,-w*.08-(t*w*.02),h*.5);c.restore();
  const cut=Math.ceil(words.length/2),l1=words.slice(0,cut).join(' '),l2=words.slice(cut).join(' '),k=ease(clamp((t-.15)/.45));
  c.save();c.globalAlpha=a;c.textAlign='center';c.textBaseline='middle';let fs=w*.11;c.font=font('sans',fs,{weight:800});while(Math.max(c.measureText(l1).width,c.measureText(l2).width)>w*.86&&fs>10){fs*=.92;c.font=font('sans',fs,{weight:800})}
  c.fillStyle='#fff';c.fillText(l1,w/2,h*.47-fs*.55+(1-k)*fs*.4);if(l2){c.fillStyle=P.lilac;c.fillText(l2,w/2,h*.47+fs*.6+(1-k)*fs*.7)}c.restore();return}
 if(e.kind==='emph'){// one action word, huge, with a violet underline sweeping in
  const a=Math.min(ease(t/.18),clamp((D-t)/.22));if(a<=0)return;const word=String(e.text||'').toUpperCase(),k=ease(clamp(t/.35));
  c.save();c.globalAlpha=a*.35;c.fillStyle='#000';c.fillRect(0,0,w,h);c.restore();c.save();c.globalAlpha=a;c.textAlign='center';c.textBaseline='middle';let fs=w*.2*(1.15-.15*k);c.font=font('sans',fs,{weight:900});while(c.measureText(word).width>w*.86&&fs>10){fs*=.92;c.font=font('sans',fs,{weight:900})}
  const tw=c.measureText(word).width,y=h*.5;c.fillStyle='#fff';c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=w*.03;c.fillText(word,w/2,y);c.shadowBlur=0;
  const ug=c.createLinearGradient(w/2-tw/2,0,w/2+tw/2,0);ug.addColorStop(0,P.violetDeep);ug.addColorStop(1,P.lilac);c.fillStyle=ug;rr(c,w/2-tw/2,y+fs*.52,tw*ease(clamp((t-.12)/.35)),fs*.09,fs*.045);c.fill();
  if(e.sub){c.font=font('sans',w*.045,{weight:500});c.fillStyle='rgba(255,255,255,.88)';c.fillText(e.sub,w/2,y-fs*.72)}c.restore();return}
 if(e.kind==='rows'){// the same item stacking up ("Mistake / Mistake / Mistake"), each crossed out
  const a=clamp((D-t)/.3);if(a<=0)return;const n=Math.min(4,e.items.length||3),rh=h*.055,rw=w*.6,x=w*.2,y0=h*.16;
  for(let i=0;i<n;i++){const k=ease(clamp((t-i*.22)/.28));if(k<=0)continue;const y=y0+i*rh*1.3;c.save();c.globalAlpha=a*k;c.translate(0,(1-k)*rh*.6);
   c.fillStyle='rgba(255,255,255,.95)';c.shadowColor='rgba(40,20,90,.25)';c.shadowBlur=w*.03;rr(c,x,y,rw,rh,rh/2);c.fill();c.shadowBlur=0;
   const r=rh*.3,cx=x+rh*.5,cy=y+rh/2;c.fillStyle=P.violet;c.beginPath();c.arc(cx,cy,r,0,7);c.fill();c.strokeStyle='#fff';c.lineWidth=Math.max(1.5,r*.28);c.lineCap='round';c.beginPath();c.moveTo(cx-r*.42,cy-r*.42);c.lineTo(cx+r*.42,cy+r*.42);c.moveTo(cx+r*.42,cy-r*.42);c.lineTo(cx-r*.42,cy+r*.42);c.stroke();
   c.fillStyle=P.ink;c.font=font('sans',rh*.42,{weight:600});c.textAlign='left';c.textBaseline='middle';c.fillText(e.items[i]||e.text,x+rh*1.05,cy);c.restore()}return}
 if(e.kind==='path'){// a dashed route drawn from a box to a target, a dot travelling along it
  const a=Math.min(ease(t/.2),clamp((D-t)/.3));if(a<=0)return;const p=easeInOut(clamp((t-.1)/(D-.6))),x0=w*.16,y0=h*.3,x1=w*.84,y1=h*.14,cx1=w*.35,cy1=h*.05,cx2=w*.6,cy2=h*.38;
  const B=(u,a0,a1,a2,a3)=>(1-u)**3*a0+3*(1-u)**2*u*a1+3*(1-u)*u*u*a2+u**3*a3;c.save();c.globalAlpha=a;c.lineCap='round';c.setLineDash([w*.018,w*.016]);c.lineWidth=Math.max(2,w*.006);c.strokeStyle='rgba(255,255,255,.95)';c.shadowColor='rgba(0,0,0,.3)';c.shadowBlur=w*.01;
  c.beginPath();c.moveTo(x0,y0);for(let i=1;i<=40;i++){const u=i/40*p;c.lineTo(B(u,x0,cx1,cx2,x1),B(u,y0,cy1,cy2,y1))}c.stroke();c.setLineDash([]);
  const bs=w*.07;c.fillStyle='#fff';rr(c,x0-bs/2,y0-bs/2,bs,bs,bs*.18);c.fill();c.strokeStyle=P.violet;c.lineWidth=Math.max(1.5,w*.004);c.beginPath();c.moveTo(x0-bs/2,y0-bs*.12);c.lineTo(x0+bs/2,y0-bs*.12);c.moveTo(x0,y0-bs/2);c.lineTo(x0,y0-bs*.12);c.stroke();
  const tk=ease(clamp((p-.85)/.15));c.fillStyle='#fff';c.beginPath();c.arc(x1,y1,w*.04*(.6+.4*tk),0,7);c.fill();c.fillStyle=P.violet;c.beginPath();c.arc(x1,y1,w*.022*(.6+.4*tk),0,7);c.fill();
  const dx=B(p,x0,cx1,cx2,x1),dy=B(p,y0,cy1,cy2,y1);c.shadowColor=P.violet;c.shadowBlur=w*.03;c.fillStyle=P.lilac;c.beginPath();c.arc(dx,dy,w*.016,0,7);c.fill();c.restore();return}
}
function drawPresenter(c,info,x,y,w,h,r,focus=.4){const W=info.w,H=info.h;c.save();rr(c,x,y,w,h,r);c.clip();
 const k=Math.max(w/W,h/H),hv=h/k/2/H,fy=Math.min(1-hv,Math.max(hv,focus));c.translate(x+w/2,y+h/2);c.scale(k,k);c.translate(-W/2,-H*fy);
 if(info.src&&info.geom){const g=info.geom;c.filter=info.filter&&info.filter!=='none'?info.filter:'none';if(g.flip){c.translate(W,0);c.scale(-1,1)}c.drawImage(info.src,0,0,g.iw,g.ih,g.flip?W-g.x-g.dw:g.x,g.y,g.dw,g.dh)}
 else{const bg=c.createLinearGradient(0,0,0,H);bg.addColorStop(0,'#3b2f7a');bg.addColorStop(1,'#120f24');c.fillStyle=bg;c.fillRect(0,0,W,H);let sil=silCache.get(`${W}x${H}`);if(!sil){sil=silhouette(W,H);silCache.set(`${W}x${H}`,sil)}c.drawImage(sil,0,0)}
 c.restore()}
function sceneLabel(c,e,P,x,y,size,a){const words=String(e.text||'').split(/\s+/).filter(Boolean);if(!words.length)return;const em=new Set(e.emphasis||[]);
 const parts=words.map(wd=>{const hero=em.has(wd.toLowerCase().replace(/[^\p{L}\p{N}%'’-]/gu,''));c.font=font('sans',hero?size*1.3:size,{weight:hero?700:500});return {wd,hero,ww:c.measureText(wd).width}});
 const gap=size*.3,total=parts.reduce((n,p)=>n+p.ww,0)+gap*(parts.length-1);let cx=x-total/2;c.save();c.globalAlpha*=a;c.textBaseline='alphabetic';c.textAlign='left';
 for(const p of parts){c.font=font('sans',p.hero?size*1.3:size,{weight:p.hero?700:500});c.fillStyle=p.hero?P.violet:P.ink;c.fillText(p.wd,cx,y+(1-a)*size*.4);cx+=p.ww+gap}c.restore()}
/* ---------- Paper Archive scenes ---------- */
const easeOut=x=>1-Math.pow(1-clamp(x),3),easeIn=x=>Math.pow(clamp(x),3);
const GLOW_SCENES=new Set(['gnumber','gcards','gflare','gzoom','gfollow']);
const PAPER_SCENES=new Set(['ptitle','pcollage','pintro','pend','pstamp','pnote','pstrips','pdoodle','poutline','ptear']);
const paperCache=new Map();
/* The theme's dark paper: a scanned worn charcoal sheet (folds, specks, a halftone patch). Until it has loaded, the drawn paper stands in. */
let paperReady=0;const CHARCOAL=typeof Image!=='undefined'?(()=>{const im=new Image();im.decoding='async';im.onload=()=>{paperCache.clear();paperReady=1};im.src='/assets/textures/charcoal-paper.jpg';return im})():null;
// a sheet of dark crumpled paper (seeded, so it never flickers): speckle, creases and soft blotches
function paperTexture(w,h,tone=28){const key=`${w}x${h}:${tone}:${paperReady}`;let cv=paperCache.get(key);if(cv)return cv;cv=document.createElement('canvas');cv.width=Math.max(1,Math.round(w));cv.height=Math.max(1,Math.round(h));const c=cv.getContext('2d');
 if(paperReady&&tone<=60&&CHARCOAL?.naturalWidth){// the scanned sheet, cover-fitted (a wide frame crops it; it is never stretched); darker tones dim it a touch
  const iw=CHARCOAL.naturalWidth,ih=CHARCOAL.naturalHeight,sc=Math.max(cv.width/iw,cv.height/ih),dw=iw*sc,dh=ih*sc;c.drawImage(CHARCOAL,(cv.width-dw)/2,(cv.height-dh)/2,dw,dh);
  if(tone<28){c.fillStyle=`rgba(0,0,0,${(28-tone)/40})`;c.fillRect(0,0,cv.width,cv.height)}else if(tone>28){c.fillStyle=`rgba(255,255,255,${Math.min(.3,(tone-28)/120)})`;c.globalCompositeOperation='screen';c.fillRect(0,0,cv.width,cv.height);c.globalCompositeOperation='source-over'}
  paperCache.set(key,cv);if(paperCache.size>8)paperCache.delete(paperCache.keys().next().value);return cv}
 let sd=7;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};c.fillStyle=`rgb(${tone},${tone},${tone})`;c.fillRect(0,0,cv.width,cv.height);
 for(let i=0;i<26;i++){const x=rnd()*cv.width,y=rnd()*cv.height,r=(.15+rnd()*.5)*Math.max(cv.width,cv.height),g=c.createRadialGradient(x,y,0,x,y,r),l=rnd()<.5;g.addColorStop(0,l?'rgba(255,255,255,.05)':'rgba(0,0,0,.18)');g.addColorStop(1,'rgba(0,0,0,0)');c.fillStyle=g;c.fillRect(0,0,cv.width,cv.height)}
 c.lineCap='round';for(let i=0;i<70;i++){let x=rnd()*cv.width,y=rnd()*cv.height,a=rnd()*Math.PI*2;const n=3+Math.floor(rnd()*5),light=rnd()<.55;c.strokeStyle=light?`rgba(255,255,255,${.03+rnd()*.06})`:`rgba(0,0,0,${.15+rnd()*.25})`;c.lineWidth=.6+rnd()*1.6;c.beginPath();c.moveTo(x,y);
  for(let k=0;k<n;k++){a+=(rnd()-.5)*1.2;const L=(.03+rnd()*.12)*cv.width;x+=Math.cos(a)*L;y+=Math.sin(a)*L;c.lineTo(x,y)}c.stroke()}
 const id=c.getImageData(0,0,cv.width,cv.height),d=id.data;for(let i=0;i<d.length;i+=4){const n=(rnd()-.5)*26;d[i]+=n;d[i+1]+=n;d[i+2]+=n}c.putImageData(id,0,0);
 if(paperCache.size>6)paperCache.delete(paperCache.keys().next().value);paperCache.set(key,cv);return cv}
// a torn horizontal edge at y (jagged, two frequencies), as a list of points across the width
function tornLine(w,y,amp,seed){const pts=[];let sd=seed*9301+49297;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};const n=Math.max(24,Math.round(w/9));for(let i=0;i<=n;i++){const x=w*i/n;pts.push([x,y+Math.sin(i*.37+seed)*amp*.5+(rnd()-.5)*amp])}return pts}
function drawTornBand(c,w,y,amp,seed,tone=28){// paper above the torn edge, with a light fibrous fringe along it
 const pts=tornLine(w,y,amp,seed),tex=paperTexture(w,c.canvas.height/(c.getTransform?.().d||1),tone);c.save();c.beginPath();c.moveTo(0,-2);pts.forEach(([x,yy])=>c.lineTo(x,yy));c.lineTo(w,-2);c.closePath();
 c.shadowColor='rgba(0,0,0,.55)';c.shadowBlur=amp*2.5;c.shadowOffsetY=amp*.6;c.fillStyle='#1c1c1c';c.fill();c.shadowColor='transparent';c.clip();c.drawImage(tex,0,0,w,tex.height);c.restore();
 c.save();c.strokeStyle='rgba(235,232,225,.85)';c.lineWidth=Math.max(1,amp*.28);c.lineJoin='round';c.beginPath();pts.forEach(([x,yy],i)=>{const o=amp*.18*Math.sin(i*1.7+seed);i?c.lineTo(x,yy+o):c.moveTo(x,yy+o)});c.stroke();
 c.strokeStyle='rgba(255,255,255,.35)';c.lineWidth=Math.max(1,amp*.12);c.beginPath();pts.forEach(([x,yy],i)=>{const o=amp*.35+amp*.25*Math.sin(i*2.3+seed*2);i?c.lineTo(x,yy+o):c.moveTo(x,yy+o)});c.stroke();c.restore()}
// the top of the speaker's head, from the person cutout (null without one): where a halo sits
let headProbe={key:'',v:null};
function headTop(info){const cut=info.cut;if(!cut)return null;const key=`${info.srcKey||''}:${Math.round(info.time*10)}`;if(headProbe.key===key)return headProbe.v;
 const G=40,H2=72;let k=headTop.cv;if(!k){k=headTop.cv=document.createElement('canvas');k.width=G;k.height=H2}const x=k.getContext('2d',{willReadFrequently:true});x.clearRect(0,0,G,H2);x.drawImage(cut,0,0,G,H2);
 const d=x.getImageData(0,0,G,H2).data,on=(i,y)=>d[(y*G+i)*4+3]>140;
 // climb from the shoulders: follow the body's centre upward, past the neck, and stop where the head ends; something
 // that touches the head but is much wider (a card or screen behind it) ends the climb instead of being taken for hair
 let y0=-1;for(let y=H2-1;y>=H2*.4;y--){let n=0;for(let i=0;i<G;i++)if(on(i,y))n++;if(n>=G*.18){y0=y;break}}
 let v=null;if(y0>=0){let cx=G/2,minW=G,gap=0,top=-1;for(let y=y0;y>=0;y--){let n=0,sx=0,l=G,r=-1;const lo=Math.max(0,Math.round(cx-G*.24)),hi=Math.min(G-1,Math.round(cx+G*.24));
   for(let i=lo;i<=hi;i++)if(on(i,y)){n++;sx+=i;l=Math.min(l,i);r=Math.max(r,i)}
   if(n<2){if(++gap>=2)break;continue}gap=0;const wd=r-l+1;if(y<y0-H2*.08&&minW<G*.3&&wd>Math.max(minW*2.6,G*.42))break;minW=Math.min(minW,Math.max(3,wd));cx=cx*.7+(sx/n)*.3;top=y}
  if(top>=0&&top<y0-H2*.05)v={x:(cx+.5)/G*info.w,y:top/H2*info.h}}
 headProbe={key,v};return v}
// a torn paper edge profile: big irregular chunks plus fine fibre jitter (seeded, 0..1 across the width)
const tearCache=new Map();
function tearProfile(seed,n=90){let p=tearCache.get(seed);if(p)return p;let sd=seed*7919+13;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};p=[];let u=0,lvl=(rnd()-.5)*2;
 while(u<=1.0001){const len=.04+rnd()*.1,next=(rnd()-.5)*2;const steps=Math.max(2,Math.round(len*n));for(let i=0;i<steps&&u<=1.0001;i++){const f=i/steps;p.push([u,lvl+(next-lvl)*f*f*(3-2*f)+(rnd()-.5)*.35]);u+=1/n}lvl=next}
 tearCache.set(seed,p);return p}
// a band of dark crumpled paper hanging from the top, its torn bottom edge at edgeY(u) (u = 0..1 across the frame)
/* Living paper: the scan never sits still. Like stop-motion film it steps about 10 times a second: each step the sheet weaves a hair,
   its exposure flickers, fresh dust, specks and the odd hair or scratch land on it; a soft light drifts slowly across. Only the paper
   moves, so text and graphics on top stay steady. */
let paperT=0;
function livingPaper(c,w,h,tone=28,drift=0){const A=c.globalAlpha,S=Math.min(w,h),st=Math.floor(paperT*10),r=n=>{const x=Math.sin(st*127.1+n*311.7)*43758.5453;return x-Math.floor(x)};
 const z=1.03+drift*.02,ox=(r(1)-.5)*S*.004+Math.sin(paperT*.23)*S*.01*drift,oy=(r(2)-.5)*S*.004+Math.cos(paperT*.19)*S*.008*drift;
 c.drawImage(paperTexture(w,h,tone),-w*(z-1)/2+ox,-h*(z-1)/2+oy,w*z,h*z);
 c.save();const f=(r(3)-.5)*.09;c.fillStyle=f<0?`rgba(0,0,0,${-f})`:`rgba(255,250,235,${f*.6})`;c.fillRect(0,0,w,h);
 // a slow light drifting over the sheet
 const lx=w*(.5+.4*Math.sin(paperT*.17)),ly=h*(.4+.3*Math.cos(paperT*.13)),gr=c.createRadialGradient(lx,ly,0,lx,ly,S*.9);gr.addColorStop(0,'rgba(255,248,230,.07)');gr.addColorStop(1,'rgba(255,248,230,0)');c.fillStyle=gr;c.fillRect(0,0,w,h);
 // this step's dust: fine specks, a few larger flecks, sometimes a hair or a thin vertical scratch
 c.fillStyle='rgba(240,236,226,.75)';for(let i=0;i<34;i++){const x=r(10+i)*w,y=r(60+i)*h,sz=S*(.0008+r(110+i)*r(160+i)*.004);c.globalAlpha=A*(.25+r(210+i)*.6);c.fillRect(x,y,sz,sz)}
 c.globalAlpha=A*.5;for(let i=0;i<3;i++){const x=r(300+i)*w,y=r(320+i)*h,R2=S*(.002+r(340+i)*.004);c.beginPath();c.ellipse(x,y,R2,R2*.6,r(360+i)*3,0,7);c.fill()}
 if(r(400)<.35){c.globalAlpha=A*.4;c.strokeStyle='rgba(235,231,220,.8)';c.lineWidth=Math.max(.6,S*.0012);c.beginPath();const x=r(401)*w,y=r(402)*h;c.moveTo(x,y);c.bezierCurveTo(x+S*.03,y-S*.02,x+S*.05,y+S*.03,x+S*.08*(r(403)-.3),y+S*.05);c.stroke()}
 if(r(410)<.22){c.globalAlpha=A*.18;c.fillStyle='#efeadc';c.fillRect(r(411)*w,0,Math.max(1,S*.0014),h)}
 c.restore()}
function drawRipBand(c,w,h,edgeY,amp,seed,tone=28){const prof=tearProfile(seed),pts=prof.map(([u,v])=>[u*w,edgeY(u)+v*amp]),tex=paperTexture(w,h,tone);
 c.save();c.beginPath();c.moveTo(-2,-2);pts.forEach(([x,y])=>c.lineTo(x,y));c.lineTo(w+2,-2);c.closePath();c.shadowColor='rgba(0,0,0,.6)';c.shadowBlur=amp*2.2;c.shadowOffsetY=amp*.7;c.fillStyle='#1c1c1c';c.fill();c.shadowColor='transparent';
 c.clip();livingPaper(c,w,h,tone);c.restore();
 // the torn fringe: a ragged strip of lighter paper fibres just under the edge
 c.save();c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));for(let i=pts.length-1;i>=0;i--){const [x,y]=pts[i];c.lineTo(x,y+amp*(.35+.45*Math.abs(Math.sin(i*1.31+seed))))}c.closePath();c.fillStyle='rgba(226,222,212,.9)';c.fill();
 c.strokeStyle='rgba(255,255,255,.5)';c.lineWidth=Math.max(1,amp*.08);c.beginPath();pts.forEach(([x,y],i)=>{const o=amp*(.5+.4*Math.sin(i*2.7+seed*3));i?c.lineTo(x,y+o):c.moveTo(x,y+o)});c.stroke();c.restore()}
// newspaper print (columns of text lines and a few headline letters), used on crumpled paper pieces
const newsprintCv={};
function newsprint(ink='#000'){if(newsprintCv[ink])return newsprintCv[ink];const cv=document.createElement('canvas');cv.width=cv.height=512;const c=cv.getContext('2d');let sd=3;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};
 c.fillStyle=ink;for(let col=0;col<4;col++){const x0=12+col*126;let y=14;while(y<500){if(rnd()<.025){c.font=`700 ${16+rnd()*10|0}px Georgia,serif`;c.fillText(['THE','NEWS','DAILY','TIMES','OF'][rnd()*5|0],x0,y+18);y+=26;continue}
  const lw=90+rnd()*24;c.globalAlpha=.5+rnd()*.5;c.fillRect(x0,y,lw*(rnd()<.15?.5:1),2);c.globalAlpha=1;y+=6}}newsprintCv[ink]=cv;return cv}
// one crumpled sheet: an irregular polygon with faceted shading, creases and newsprint
function drawCrumple(c,R,seed,light){let sd=seed*48271+11;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};const M=11,vs=[];for(let i=0;i<M;i++){const a=i/M*Math.PI*2+(rnd()-.5)*.4,r=R*(.62+rnd()*.42);vs.push([Math.cos(a)*r,Math.sin(a)*r])}
 const cx=(rnd()-.5)*R*.3,cy=(rnd()-.5)*R*.3,base=light?218:44;c.save();c.beginPath();vs.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.shadowColor='rgba(0,0,0,.55)';c.shadowBlur=R*.12;c.shadowOffsetY=R*.04;c.fillStyle=`rgb(${base},${base},${base})`;c.fill();c.shadowColor='transparent';c.clip();
 for(let i=0;i<M;i++){const a=vs[i],b=vs[(i+1)%M],m=[(a[0]+b[0])/2*(.55+rnd()*.3),(a[1]+b[1])/2*(.55+rnd()*.3)],v=base+(rnd()-.5)*(light?50:46);
  [[a,m],[m,b]].forEach(([p1,p2])=>{const vv=Math.max(0,Math.min(255,v+(rnd()-.5)*24));c.fillStyle=`rgb(${vv|0},${vv|0},${vv|0})`;c.beginPath();c.moveTo(cx,cy);c.lineTo(...p1);c.lineTo(...p2);c.closePath();c.fill()})}
 if(!light&&paperReady){c.globalAlpha=.62;const pt=paperTexture(256,456,28),ox=((seed*97)%200)-100;c.drawImage(pt,-R*1.2+ox*R/400,-R*1.6,R*2.4,R*3.2);c.globalAlpha=1}// the scanned charcoal paper, its facets showing through
 c.globalAlpha=light?.38:.1;c.globalCompositeOperation=light?'multiply':'screen';const np2=newsprint(light?'#000':'#fff'),tile=R*1.1;for(let ty=-R;ty<R;ty+=tile)for(let tx=-R;tx<R;tx+=tile)c.drawImage(np2,tx,ty,tile,tile);c.globalCompositeOperation='source-over';c.globalAlpha=1;
 c.lineWidth=Math.max(1,R*.012);for(let i=0;i<M;i+=2){c.strokeStyle=light?'rgba(0,0,0,.18)':'rgba(255,255,255,.14)';c.beginPath();c.moveTo(cx,cy);c.lineTo(vs[i][0]*.95,vs[i][1]*.95);c.stroke()}c.restore();
 if(!light){c.save();c.strokeStyle='rgba(225,222,214,.55)';c.lineWidth=Math.max(1,R*.018);c.beginPath();vs.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.stroke();c.restore()}}
const bandMemo=new Map(),haloMemo=new Map();
/* The speaker as a paper cut-out: stone-toned black and white with a print texture, a thin white cut edge all round, and torn paper
   edges where the body runs off the frame (cached per video frame). */
let stickerCv=null,stickerKey=null;
function tornRect(W2,H2,ins,amp,seed){const pts=[],side=(x0,y0,x1,y1,sd)=>{const nx=y1-y0,ny=x0-x1,L=Math.hypot(nx,ny)||1;tearProfile(sd,60).forEach(([u,v])=>{if(u>1)return;pts.push([x0+(x1-x0)*u+nx/L*v*amp,y0+(y1-y0)*u+ny/L*v*amp])})};
 side(ins,ins,W2-ins,ins,seed);side(W2-ins,ins,W2-ins,H2-ins,seed+1);side(W2-ins,H2-ins,ins,H2-ins,seed+2);side(ins,H2-ins,ins,ins,seed+3);return pts}
function sticker(cut,key){const W2=cut.width,H2=cut.height;if(stickerCv&&key&&stickerKey===key&&stickerCv.width===W2)return stickerCv;if(!stickerCv||stickerCv.width!==W2||stickerCv.height!==H2){stickerCv=document.createElement('canvas');stickerCv.width=W2;stickerCv.height=H2}
 const x=stickerCv.getContext('2d'),R2=Math.max(2,W2*.006);x.globalAlpha=1;x.globalCompositeOperation='source-over';x.clearRect(0,0,W2,H2);
 for(let i=0;i<12;i++){const a=i/12*Math.PI*2;x.drawImage(cut,Math.cos(a)*R2,Math.sin(a)*R2)}x.globalCompositeOperation='source-in';x.fillStyle='#f4f1ea';x.fillRect(0,0,W2,H2);
 // the person, toned: grey, a touch of contrast, warm stone and a printed-paper grain
 const tmp=sticker.tmp||(sticker.tmp=document.createElement('canvas'));tmp.width=W2;tmp.height=H2;const y=tmp.getContext('2d');y.globalAlpha=1;y.globalCompositeOperation='source-over';y.drawImage(cut,0,0);
 y.globalCompositeOperation='saturation';y.fillStyle='#808080';y.fillRect(0,0,W2,H2);y.globalCompositeOperation='soft-light';y.globalAlpha=.5;y.drawImage(tmp,0,0);y.globalAlpha=.22;y.globalCompositeOperation='color';y.fillStyle='#b9a582';y.fillRect(0,0,W2,H2);
 y.globalAlpha=.45;y.globalCompositeOperation='soft-light';y.drawImage(paperTexture(W2,H2,150),0,0,W2,H2);
 y.globalAlpha=1;y.globalCompositeOperation='destination-in';y.drawImage(cut,0,0);x.globalCompositeOperation='source-over';x.drawImage(tmp,0,0);
 // where the body meets the frame edge: a torn paper edge with a white fibre fringe instead of a straight cut
 const tr=tornRect(W2,H2,W2*.014,W2*.009,71);x.globalCompositeOperation='destination-in';x.beginPath();tr.forEach(([px,py],i)=>i?x.lineTo(px,py):x.moveTo(px,py));x.closePath();x.fill();
 x.globalCompositeOperation='source-atop';x.strokeStyle='#f4f1ea';x.lineWidth=R2*2.4;x.lineJoin='round';x.stroke();x.globalCompositeOperation='source-over';stickerKey=key;return stickerCv}
/* Cut-out collage: the footage drops away under dark paper (or the title's paper has already covered it), the speaker flips up into place
   as a paper cut-out that keeps breathing (a slow push-in and sway, lit from behind), a halo lands on their head, the list types itself
   beside them on strips, and at the end the paper tears down the middle: the halves peel away left and right, shedding shards, as the
   footage zooms back in underneath. Without a cutout the frame itself becomes a black-and-white print pinned to the paper. */
function collage(c,e,t,info,P){const {w,h,S,D,seed}=P,src=info.src,g=info.geom,OUT=.55,ex=clamp((t-(D-OUT))/OUT);
 let d=c;if(ex>0){const a=c.getTransform?.().a||1,off=collage.off||(collage.off=document.createElement('canvas')),W2=Math.round(w*a),H2=Math.round(h*a);if(off.width!==W2||off.height!==H2){off.width=W2;off.height=H2}d=off.getContext('2d');d.setTransform(a,0,0,a,0,0);d.clearRect(0,0,w,h)}
 collageBody(d,e,t,info,P,ex);
 if(ex>0){const k=ex*ex*(3-2*ex),amp=S*.035,seam=tearProfile(seed+77,70).filter(([u])=>u<=1).map(([u,v])=>[w*.5+v*amp+Math.sin(u*5+seed)*S*.02,u*h]);
  // the footage underneath, zooming down from close to full frame
  if(src&&g){const z=1+(1-easeOut(ex))*.28;c.drawImage(src,w/2-(w/2-g.x)*z,h/2-(h/2-g.y)*z,g.dw*z,g.dh*z)}
  const piece=(dir)=>{c.save();const px=dir<0?0:w,ang=dir*k*.3;c.translate(px,h*.5);c.rotate(ang);c.translate(dir*k*w*.62-px,-h*.5);c.beginPath();c.moveTo(px,-2);seam.forEach(([x,y])=>c.lineTo(x,y));c.lineTo(px,h+2);c.closePath();
   c.shadowColor='rgba(0,0,0,.6)';c.shadowBlur=S*.05*Math.min(1,ex*4);c.fillStyle='#1c1c1c';c.fill();c.shadowColor='transparent';c.save();c.clip();c.drawImage(d.canvas,0,0,w,h);c.restore();
   c.strokeStyle='rgba(235,231,222,.9)';c.lineWidth=Math.max(1,S*.006);c.beginPath();seam.forEach(([x,y],i)=>{const o=dir*S*.004*(1+Math.sin(i*2.3));i?c.lineTo(x+o,y):c.moveTo(x+o,y)});c.stroke();c.restore()};
  piece(-1);piece(1);
  c.save();c.translate(w/2,0);c.rotate(Math.PI/2);drawShards(c,h,w,S,()=>0,u=>D-OUT+.04+u*.12,t,seed+55,28);c.restore()}}
function collageBody(c,e,t,info,P,ex){const {w,h,S,D,seed}=P,cut=info.cut,src=info.src,g=info.geom,amp=S*.03;
 const hand=!!info.template?.elements?.some(x=>x.kind==='ptitle'&&!x.off&&Math.abs(x.start+x.duration-e.start)<.06);
 c.save();
 // the paper drifts very slowly, which gives the still background some depth
 paperT=info.time;livingPaper(c,w,h,28,1);
 drawPaperDust(c,w,S,()=>h,info.time,seed+9,paperReady?.55:1);
 // 1. the footage slides down out of frame (with motion blur) as the torn paper edge sweeps down after it
 const dp=hand?1:clamp(t/.42),drop=dp*dp*(3-2*dp)*dp;
 if(dp<1){if(src&&g){const off=drop*h*1.05,v=dp*S*.08;for(let j=2;j>=0;j--){c.globalAlpha=j?.28/j:1;c.drawImage(src,g.x,g.y+off-j*v,g.dw,g.dh)}c.globalAlpha=1}
  drawRipBand(c,w,h,u=>drop*h*1.05+(1-u)*amp*1.5,amp,seed%991+7);drawShards(c,w,h,S,u=>drop*h*1.05,u=>.05+u*.1,t,seed+13,22)}
 // 2. the speaker flips up from below as a cut-out and lands; then breathes: a slow push-in and a slight sway
 const hd=cut?headTop(info):null,k=.8,rp=clamp((t-(hand?-.08:.22))/(hand?.5:.55)),eb=easeBack(rp);let H=null;
 if(cut&&hd){const st=sticker(cut,info.srcKey||''),dy=clamp(h*.3-(h+(hd.y-h)*k),-h*.03,0),tx=w/2-hd.x*k,ty=h-h*k+dy,push=1+.045*clamp(t/Math.max(1,D)),sway=Math.sin(info.time*.9+seed)*.01*clamp(rp);
  let headY=hd.y*k+ty;{const m=haloMemo.get('c'+e.id);if(m&&Math.abs(info.time-m.t)<.25){headY=Math.abs(headY-m.y)<h*.12&&info.playing?m.y+(headY-m.y)*.25:m.y}haloMemo.set('c'+e.id,{y:headY,t:info.time})}
  const pose=r=>{const b=easeBack(clamp(r));return {lift:(1-b)*h*.72,rot:(1-b)*-.3+sway,sx:.25+.75*easeOut(clamp(r*1.5))}};
  const put=(al,r)=>{const q=pose(r),air=1-clamp(r*1.2);c.save();c.globalAlpha=al;c.translate(w/2,h+q.lift);c.rotate(q.rot);c.scale(q.sx*push,push);c.translate(-w/2,-h);
   c.shadowColor='rgba(0,0,0,.55)';c.shadowBlur=S*(.025+.07*air);c.shadowOffsetY=S*(.012+.06*air);c.shadowOffsetX=S*.01*air;c.drawImage(st,tx,ty,w*k,h*k);c.restore()};
  // a soft light behind the head separates the cut-out from the dark paper
  if(rp>0){const q=pose(rp),ry=(headY-h)*push,hx=w/2-ry*Math.sin(q.rot),hy=h+q.lift+ry*Math.cos(q.rot);c.save();c.globalAlpha=.16*clamp(rp)*(1-ex);const gr=c.createRadialGradient(hx,hy+S*.12,0,hx,hy+S*.12,S*.55);gr.addColorStop(0,'rgba(255,244,222,1)');gr.addColorStop(1,'rgba(255,244,222,0)');c.fillStyle=gr;c.fillRect(0,0,w,h);c.restore()}
  if(rp<1&&rp>0)[.12,.06].forEach((dd,i)=>put(.18+i*.1,rp-dd));if(rp>0)put(1,rp);
  const q=pose(rp),ry=(headY-h)*push;H={x:w/2-ry*Math.sin(q.rot),y:h+q.lift+ry*Math.cos(q.rot),k:k*push}}
 else if(src&&g&&rp>0){// no person to cut out (a screen recording, b-roll): the frame becomes an instant photo pinned to the paper with tape.
  // It is cropped to a photo, toned black and white, keeps playing with a slow push-in, and slaps down from below with a settling wobble.
  const cw=Math.min(w*.8,h*.5),ph=cw*1.12,b=cw*.045,bb=cw*.2,PW=cw+b*2,PH=ph+b+bb,cx=w/2,cy=h*.46,
   land=clamp((t-(hand?-.08:.22)-(hand?.5:.55))/.6),wob=Math.sin(land*Math.PI*3)*(1-land)*.04,
   rot=-.045+(1-eb)*-.45+wob+Math.sin(info.time*.8+seed)*.006,lift=(1-eb)*h*.75,sc=1+(1-eb)*.18,air=1-clamp(rp*1.2);
  c.save();c.translate(cx,cy+lift);c.rotate(rot);c.scale(sc,sc);
  // the print: a deckled white card with a lifting shadow
  const deck=tornRect(PW,PH,0,cw*.004,93).map(([x,y])=>[x-PW/2,y-PH/2]);const path=()=>{c.beginPath();deck.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath()};
  path();c.shadowColor='rgba(0,0,0,.6)';c.shadowBlur=S*(.03+.08*air);c.shadowOffsetY=S*(.015+.07*air);c.shadowOffsetX=S*.01;c.fillStyle='#efebe2';c.fill();c.shadowColor='transparent';
  c.save();path();c.clip();c.globalAlpha=.35;c.globalCompositeOperation='multiply';c.drawImage(paperTexture(Math.round(PW),Math.round(PH),205),-PW/2,-PH/2,PW,PH);c.restore();
  // the photo: the live frame cropped to fit, black and white with a warm tone, vignette and grain, pushing in slowly
  const px=-PW/2+b,py=-PH/2+b;c.save();c.beginPath();c.rect(px,py,cw,ph);c.clip();c.fillStyle='#111';c.fillRect(px,py,cw,ph);
  const z=1.04+.06*clamp(t/Math.max(1,D)),fit=Math.max(cw/g.dw,ph/g.dh)*z,dw=g.dw*fit,dh=g.dh*fit;c.drawImage(src,px+(cw-dw)/2,py+(ph-dh)*.35,dw,dh);
  c.globalCompositeOperation='saturation';c.fillStyle='#808080';c.fillRect(px,py,cw,ph);c.globalCompositeOperation='color';c.globalAlpha=.2;c.fillStyle='#b9a582';c.fillRect(px,py,cw,ph);
  c.globalCompositeOperation='soft-light';c.globalAlpha=.55;c.drawImage(paperTexture(Math.round(cw),Math.round(ph),140),px,py,cw,ph);c.globalCompositeOperation='source-over';c.globalAlpha=1;
  const vg=c.createRadialGradient(px+cw/2,py+ph*.45,cw*.25,px+cw/2,py+ph*.45,cw*.85);vg.addColorStop(0,'rgba(0,0,0,0)');vg.addColorStop(1,'rgba(0,0,0,.55)');c.fillStyle=vg;c.fillRect(px,py,cw,ph);
  c.strokeStyle='rgba(0,0,0,.25)';c.lineWidth=1;c.strokeRect(px+.5,py+.5,cw-1,ph-1);c.restore();
  // a light sheen across the glossy photo, and the label typed on the wide bottom border
  {const sh=c.createLinearGradient(px,py,px+cw,py+ph);const sp=((info.time*.15)%1.6)-.3;sh.addColorStop(clamp(sp-.12),'rgba(255,255,255,0)');sh.addColorStop(clamp(sp),'rgba(255,255,255,.1)');sh.addColorStop(clamp(sp+.12),'rgba(255,255,255,0)');c.save();c.beginPath();c.rect(px,py,cw,ph);c.clip();c.fillStyle=sh;c.fillRect(px,py,cw,ph);c.restore()}
  const label=String(e.text||'').trim()||'';if(label){const fs=Math.round(cw*.055),n=Math.floor(label.length*clamp((t-.6)/Math.max(.3,label.length*.05)));c.font=`500 ${fs}px ${FONT_STACK.mono}`;c.fillStyle='#2a2722';c.textAlign='center';c.textBaseline='middle';c.fillText(label.slice(0,n),0,PH/2-bb*.5)}
  // two strips of masking tape over the top corners, with torn ends
  const tape=(x,y,r)=>{const tw=cw*.3,th=cw*.075;c.save();c.translate(x,y);c.rotate(r);c.beginPath();const z2=[[-tw/2,-th/2],[tw/2,-th/2]];c.moveTo(-tw/2,-th/2);c.lineTo(tw/2,-th/2);for(let i=0;i<=4;i++)c.lineTo(tw/2+(i%2?-th*.12:0),-th/2+th*i/4);c.lineTo(-tw/2,th/2);for(let i=4;i>=0;i--)c.lineTo(-tw/2+(i%2?th*.12:0),-th/2+th*i/4);c.closePath();
   c.shadowColor='rgba(0,0,0,.25)';c.shadowBlur=S*.006;c.fillStyle='rgba(222,212,184,.82)';c.fill();c.shadowColor='transparent';c.globalAlpha=.25;c.globalCompositeOperation='multiply';c.clip();c.drawImage(paperTexture(Math.round(tw),Math.round(th),180),-tw/2,-th/2,tw,th);c.restore()};
  const tk=clamp((t-(hand?.35:.65))/.18);if(tk>0){c.save();c.globalAlpha=tk;tape(-PW/2+cw*.06,-PH/2+cw*.01,-.62+(1-tk)*.3);tape(PW/2-cw*.06,-PH/2+cw*.01,.6-(1-tk)*.3);c.restore()}
  c.restore();
  // the halo hovers over the photo's top edge (there is no head to rest on); strips land across the photo's lower right
  const tp=-PH/2*sc;H={x:cx-tp*Math.sin(rot),y:cy+lift+tp*Math.cos(rot)-S*.08,k:.75,sx:cx+PW*.08,sy:cy+lift+ph*.05}}
 // 3. the halo tumbles onto the head, then sparkles once it lands
 const cue=+e.value||.9;if(H&&t>cue){const pose=haloPose(H.x,H.y-S*.03,t-cue+.3,1e3,info.time,S);pose.rx*=H.k*1.05;pose.ry*=H.k*1.05;drawHalo(c,pose,'all',info.time,S);
  const sp=t-cue-.55;if(sp>0&&sp<.8){for(let q=0;q<7;q++){const a=q*.9+seed,r=S*(.1+.08*((q*37)%5)/5),px=H.x+Math.cos(a)*r*1.4,py=H.y+S*.06+Math.sin(a)*r*.7,tw=Math.sin(clamp((sp-q*.05)/.5)*Math.PI);if(tw<=0)continue;
   c.save();c.globalAlpha=tw;c.fillStyle='#fffdf2';c.shadowColor='rgba(255,246,214,.9)';c.shadowBlur=S*.012;const R3=S*.012*tw;c.beginPath();for(let m=0;m<8;m++){const aa=m*Math.PI/4,rr=m%2?R3*.22:R3;c.lineTo(px+Math.cos(aa)*rr,py+Math.sin(aa)*rr)}c.closePath();c.fill();c.restore()}}}
 // 4. the list: typewriter strips beside the head, each slapped down when it is said
 const items=(e.items||[]).slice(0,4);if(items.length&&H){const fs=S*.046,mono=FONT_STACK.mono;c.font=`500 ${Math.round(fs)}px ${mono}`;c.textBaseline='middle';c.textAlign='left';
  items.forEach((it,i)=>{const at=Number.isFinite(e.beats?.[i])?e.beats[i]:cue+.8+i*.6,l=t-at;if(l<0)return;const txt=String(it),tw2=c.measureText(txt).width,pw=fs*.3,bw=tw2+pw*2,bh=fs*1.3,
    x=clamp((H.sx??H.x+S*.13)+S*(i%2?.04:0),w*.04,w*.96-bw),y=(H.sy??H.y+S*.06)+i*fs*2,drop2=easeOut(clamp(l/.16)),rot=(i%2?.035:-.02)+(1-drop2)*(i%2?.25:-.25),sc=1+(1-drop2)*.5,ty2=clamp((l-.05)/Math.max(.22,txt.length*.05)),n=Math.floor(txt.length*ty2);
   c.save();c.translate(x+bw/2,y);c.rotate(rot);c.scale(sc,sc);c.globalAlpha=clamp(l/.06);c.shadowColor='rgba(0,0,0,.5)';c.shadowBlur=fs*(.2+(1-drop2)*1.2);c.shadowOffsetY=fs*(.1+(1-drop2)*.6);c.fillStyle='#0d0d0d';c.fillRect(-bw/2+fs*.12,-bh/2+fs*.12,bw,bh);c.shadowColor='transparent';c.fillStyle='#f7f5ef';c.fillRect(-bw/2,-bh/2,bw,bh);
   c.fillStyle='#111';c.fillText(txt.slice(0,n),-bw/2+pw,fs*.04);if(ty2<1&&Math.floor(info.time*6)%2===0){const cxp=-bw/2+pw+c.measureText(txt.slice(0,n)).width;c.fillRect(cxp+1,-fs*.4,fs*.08,fs*.8)}c.restore()})}
 c.restore()}
/* Paper shards torn off the edge: born where the rip passes, they tumble down and out under gravity, spinning, then fade. */
function drawShards(c,w,h,S,edgeAt,born,t,seed,count=30){let sd=seed*16807+7;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};
 for(let i=0;i<count;i++){const u=rnd(),b=born(u)+rnd()*.08,l=t-b,life=.45+rnd()*.35,sz=S*(.006+rnd()*rnd()*.03),vx=(rnd()-.5)*S*.5,vy=S*(.05+rnd()*.35)*(rnd()<.25?-1:1),spin=(rnd()-.5)*14,light=rnd()<.3,flt=rnd()*6;
  if(l<0||l>life)continue;const k=l/life,x=u*w+vx*l+Math.sin(l*5+flt)*S*.012,y=edgeAt(u)+vy*l+S*.55*l*l,a=(1-k*k)*clamp(l/.05);if(y>h+sz||x<-sz||x>w+sz)continue;
  c.save();c.globalAlpha*=a;c.translate(x,y);c.rotate(spin*l+flt);c.scale(1,Math.cos(l*spin*.6+flt)*.8+.2);c.beginPath();
  const m=5;for(let q=0;q<m;q++){const aa=q/m*Math.PI*2+(rnd()-.5)*.7,rr=sz*(.5+rnd()*.6);q?c.lineTo(Math.cos(aa)*rr,Math.sin(aa)*rr):c.moveTo(Math.cos(aa)*rr,Math.sin(aa)*rr)}c.closePath();
  c.fillStyle=light?'#e9e5da':'#262626';c.fill();if(!light){c.strokeStyle='rgba(230,226,216,.75)';c.lineWidth=Math.max(.7,sz*.12);c.stroke()}c.restore()}}
/* Dust on the dark paper: fine pale specks that drift and twinkle. */
function drawPaperDust(c,w,S,edgeY,time,seed,a){let sd=seed*48271+3;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};c.save();c.fillStyle='#f4f0e6';
 for(let i=0;i<46;i++){const u=rnd(),v=rnd(),x=(u*w+time*S*.006*(rnd()-.5)*4+w)%w,y=v*edgeY(u)*.94,tw=.35+.65*Math.max(0,Math.sin(time*(1+rnd()*2)+rnd()*9)),r=S*(.0012+rnd()*rnd()*.004);
  c.globalAlpha=a*tw*(.25+rnd()*.5);c.beginPath();c.arc(x,y,r,0,7);c.fill()}c.restore()}
/* The halo's pose: over the head (followed smoothly, so it never jumps with the cutout), tossed in with a spin, then flat. */
function haloState(e,t,D,info,S,bandH){const {w,h}=info,hd=headTop(info),OUT=.42;let tx=hd?hd.x:w/2,ty=hd?hd.y-S*.035:bandH+h*.04;
 const m=haloMemo.get(e.id);if(m&&info.playing&&hd&&Math.abs(info.time-m.time)<.25){const k=clamp(Math.abs(info.time-m.time)*9);tx=m.x+(tx-m.x)*k;ty=m.y+(ty-m.y)*k}
 haloMemo.set(e.id,{x:tx,y:ty,time:info.time});if(haloMemo.size>40)haloMemo.delete(haloMemo.keys().next().value);
 return {...haloPose(tx,ty,t,D,info.time,S),tx,ty}}
function haloPose(tx,ty,t,D,time,S){const OUT=.6,sp=clamp((t-.3)/.7),ex=clamp((t-(D-OUT))/(OUT*.8)),tilt=Math.max(1-easeOut(sp),ex*ex),hk=clamp((t-.3)/.1)*(1-clamp((ex-.6)/.4)),
  rx=S*.2*(.4+.6*easeOut(sp))*(1-ex*.4),flip=Math.abs(Math.cos((1-easeOut(sp))*Math.PI*3+ex*ex*Math.PI*3)),ry=S*.032+(rx-S*.032)*tilt*flip;
 return {x:tx+(tilt-ex*ex)*S*.22+ex*ex*S*.1,y:ty+Math.sin(time*2.2)*S*.006-tilt*S*.16,rx,ry,rot:tilt*.8*Math.sin(sp*Math.PI*3+ex*4)+Math.sin(time*1.3)*.025,hk,tilt}}
/* A glowing 3D ring: part 'back' (the far half, behind the head), 'front' (the near half with its glint, sparks and the light it
   casts on the hair) or 'all'. */
function drawHalo(c,H,part,time,S,ghosts){if(H.hk<=0)return;
 if(ghosts&&H.tilt>.05)ghosts.forEach((G,i)=>{c.save();c.globalAlpha*=H.hk*H.tilt*(.32-i*.1);c.translate(G.x,G.y);c.rotate(G.rot);c.strokeStyle='#fff6dc';c.lineWidth=S*.012;c.shadowColor='rgba(255,246,214,.8)';c.shadowBlur=S*.03;c.beginPath();c.ellipse(0,0,G.rx,G.ry,0,0,7);c.stroke();c.restore()});const {x,y,rx,ry,rot}=H,a=H.hk,front=part!=='back',back=part!=='front';c.save();c.translate(x,y);c.rotate(rot);
 const arc=(a0,a1,lw,col,blur,al)=>{c.globalAlpha=a*al;c.strokeStyle=col;c.lineWidth=lw;c.shadowColor='rgba(255,246,214,.95)';c.shadowBlur=blur;c.beginPath();c.ellipse(0,0,rx,ry,0,a0,a1);c.stroke()};
 c.lineCap='round';
 if(front&&H.tilt<.5){// warm light falling on the hair just below
  c.save();c.globalAlpha=a*.22*(1-H.tilt*2);c.globalCompositeOperation='screen';const g=c.createRadialGradient(0,ry*1.6,0,0,ry*1.6,rx*.9);g.addColorStop(0,'rgba(255,240,200,.9)');g.addColorStop(1,'rgba(255,240,200,0)');c.fillStyle=g;c.scale(1,.45);c.beginPath();c.arc(0,ry*3.5,rx*.9,0,7);c.fill();c.restore()}
 if(back){arc(Math.PI,Math.PI*2,S*.008,'#f6efd8',S*.025,.7);arc(Math.PI,Math.PI*2,S*.003,'#ffffff',S*.008,.8)}
 if(front){arc(0,Math.PI,S*.014,'#fff8e6',S*.045,1);arc(0,Math.PI,S*.006,'#ffffff',S*.012,1)}
 // a glint travelling round the ring
 const ga=(time*2.4)%(Math.PI*2),inFront=ga<Math.PI;if((inFront&&front)||(!inFront&&back)){const gx=Math.cos(ga)*rx,gy=Math.sin(ga)*ry,gs=S*(inFront?.05:.03);c.globalAlpha=a*(inFront?1:.6);c.shadowBlur=0;
  const g=c.createRadialGradient(gx,gy,0,gx,gy,gs);g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.25,'rgba(255,248,220,.6)');g.addColorStop(1,'rgba(255,240,200,0)');c.fillStyle=g;c.beginPath();c.arc(gx,gy,gs,0,7);c.fill();
  if(inFront){c.fillStyle='#fff';const r=gs*.55,r2=r*.14;c.beginPath();for(let q=0;q<8;q++){const aa=q*Math.PI/4+time*1.5,rr2=q%2?r2:r;c.lineTo(gx+Math.cos(aa)*rr2,gy+Math.sin(aa)*rr2)}c.closePath();c.fill()}}
 // sparks lifting off the ring and twinkling out
 if(front&&H.tilt<.4)for(let q=0;q<7;q++){const per=1.6,ph=((time+q*per/7)%per)/per,ang=q*2.1+Math.floor((time+q*per/7)/per)*1.7,px=Math.cos(ang)*rx*1.02,py=Math.sin(ang)*ry-ph*S*.07,tw=Math.sin(ph*Math.PI)*(.6+.4*Math.sin(time*20+q));
  if(tw<=0)continue;c.globalAlpha=a*tw*.9;c.shadowColor='rgba(255,246,214,.9)';c.shadowBlur=S*.01;c.fillStyle='#fffdf2';const r=S*(.004+.004*(q%3));c.beginPath();c.moveTo(px,py-r*2.2);c.lineTo(px+r*.5,py);c.lineTo(px,py+r*2.2);c.lineTo(px-r*.5,py);c.closePath();c.fill();c.beginPath();c.moveTo(px-r*2.2,py);c.lineTo(px,py+r*.5);c.lineTo(px+r*2.2,py);c.lineTo(px,py-r*.5);c.closePath();c.fill()}
 c.restore()}// a title's band height, decided once from where the speaker's head first shows
function typeLetters(c,txt,x,y,k,spacing=0){// letters appear one after another; returns the width
 let cx=x;const chars=[...txt],n=chars.length;chars.forEach((ch,i)=>{if(i<Math.floor(k*n+1e-6))c.fillText(ch,cx,y);cx+=c.measureText(ch).width+spacing});return cx-x}
/* Glow List scenes */
function drawFlare(c,w,h,k,x0,y0,S,ring=0){// a warm light leak: an orange wash pouring in from (x0,y0), a bright core, a thin lens arc across the frame
 if(k<=0)return;c.save();c.globalCompositeOperation='screen';c.globalAlpha=Math.min(1,k);
 let g=c.createRadialGradient(x0,y0,0,x0,y0,S*1.25);g.addColorStop(0,'rgba(255,214,160,.95)');g.addColorStop(.3,'rgba(255,140,40,.8)');g.addColorStop(.65,'rgba(255,100,20,.35)');g.addColorStop(1,'rgba(255,90,0,0)');c.fillStyle=g;c.fillRect(0,0,w,h);
 c.fillStyle='rgba(255,150,70,.18)';c.fillRect(0,0,w,h);// the whole frame warms
 const ra=S*(.55+ring*.5);c.strokeStyle='rgba(255,170,90,.55)';c.lineWidth=S*.006;c.beginPath();c.arc(x0-S*.1,y0+S*.35,ra,-Math.PI*.95,-Math.PI*.15);c.stroke();
 c.strokeStyle='rgba(255,230,200,.35)';c.lineWidth=S*.0025;c.beginPath();c.arc(x0-S*.1,y0+S*.35,ra*1.04,-Math.PI*.9,-Math.PI*.2);c.stroke();
 g=c.createRadialGradient(x0,y0,0,x0,y0,S*.12);g.addColorStop(0,'rgba(255,255,245,1)');g.addColorStop(1,'rgba(255,230,200,0)');c.fillStyle=g;c.beginPath();c.arc(x0,y0,S*.12,0,7);c.fill();c.restore()}
// The glow cards' page: near-white, with a soft orange glow rising from the bottom whose ragged edge keeps changing shape,
// like light through smoke. Drawn small and scaled up, so its edges are soft on every browser (no canvas filters).
let glowBuf=null;
/* Editable text on the canvas: while the preview paints, each piece of scene text you can change records where it landed (through the
   current transform, so scaled and moving cards still line up). A double-click or double-tap there opens the inline editor. */
let sceneHits=[],sceneEditing=null;
function hitRec(c,info,e,field,row,x,y,w,h,value,label){if(info.exporting||!e?.id)return;try{const m=c.getTransform(),a=m.transformPoint(new DOMPoint(x,y)),b=m.transformPoint(new DOMPoint(x+w,y+h));
 sceneHits.push({id:e.id,field,row,x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(b.x-a.x),h:Math.abs(b.y-a.y),value:String(value??''),label})}catch{}}
function sceneTextAt(x,y){const pad=6;for(let i=sceneHits.length-1;i>=0;i--){const q=sceneHits[i];if(x>=q.x-pad&&x<=q.x+q.w+pad&&y>=q.y-pad&&y<=q.y+q.h+pad)return {...q}}return null}
// the field being edited gets a dashed outline in the preview (never in an export)
function drawEditing(c,info){if(!sceneEditing||info.exporting)return;const q=sceneHits.find(x=>x.id===sceneEditing.id&&x.field===sceneEditing.field&&x.row===sceneEditing.row);if(!q)return;
 c.save();c.setTransform(1,0,0,1,0,0);c.strokeStyle='#ff9a4d';c.lineWidth=Math.max(1.5,Math.min(info.w,info.h)*.004);c.setLineDash([6,4]);c.lineDashOffset=-(performance.now()/40)%10;rr(c,q.x-4,q.y-3,q.w+8,q.h+6,6);c.stroke();c.restore()}
/* Glow cards, showcase layout: tall rounded cards stacked down the page, a warm gradient with a slow diagonal sheen (or an image you
   chose under a warm tint), a small label and a big centred title, then a footer with the title, a tags line and a status pill.
   They rise in one after another; the one being said lifts, glows at the edge, a light sweeps across it, and a cursor taps its pill. */
const GC_FILLS=[['#2a1c12','#5b4733','#fff'],['#341405','#b0521c','#fff'],['#121214','#3a3a40','#fff'],['#f6e8d4','#dcbb8e','#2b1d12']];
function glowShowcase(c,e,t,info,CD){const {w,h}=info,S=Math.min(w,h),items=(e.items||[]).slice(0,3),n=items.length;if(!n)return;
 const beat=i=>Number.isFinite(e.beats?.[i])?Math.max(.35+i*.1,e.beats[i]):.45+i*.8,act=items.reduce((a,_,i)=>t>=beat(i)?i:a,-1);
 const gap=h*.024,cw=w*.8,chMax=cw*.74,ch=Math.min(chMax,(h*.84-gap*(n-1))/n),total=n*ch+(n-1)*gap,x0=(w-cw)/2,top=(h-total)/2-S*.02*easeInOut(clamp(t/CD)),R=Math.min(cw,ch)*.075;
 const SANS="'Plus Jakarta Sans','Inter','Helvetica Neue',Arial,sans-serif",label=String(e.text||'').trim();
 items.forEach((it,i)=>{const at=.05+i*.12,l=t-at;if(l<0)return;const k=easeOut(clamp(l/.45)),on=i===act,onK=on?easeOut(clamp((t-beat(i))/.3)):0,y=top+i*(ch+gap)+(1-k)*ch*.22;
  const lk=[0,1,2,3].includes(e.looks?.[i])?e.looks[i]:0,[cA,cB,ink]=GC_FILLS[lk],dark=lk!==3,sc=(.94+.06*k)*(1+.025*onK);
  c.save();c.globalAlpha*=clamp(l/.25);c.translate(x0+cw/2,y+ch/2);c.scale(sc,(.9+.1*k)*(1+.025*onK));c.translate(-cw/2,-ch/2);
  c.shadowColor=`rgba(60,30,5,${.28+.18*onK})`;c.shadowBlur=S*(.04+.03*onK);c.shadowOffsetY=S*(.014+.01*onK);c.fillStyle=cA;rr(c,0,0,cw,ch,R);c.fill();c.shadowColor='transparent';
  c.save();rr(c,0,0,cw,ch,R);c.clip();
  const img=glowImage(e.images?.[i]);let gr=c.createLinearGradient(0,0,cw,ch);gr.addColorStop(0,cA);gr.addColorStop(1,cB);c.fillStyle=gr;c.fillRect(0,0,cw,ch);
  if(img){const iw=img.naturalWidth,ih=img.naturalHeight,s2=Math.max(cw/iw,ch/ih)*(1+.05*clamp(l/3)),dw=iw*s2,dh=ih*s2;c.drawImage(img,cw/2-dw/2,ch/2-dh/2,dw,dh);
   gr=c.createLinearGradient(0,0,cw,ch);gr.addColorStop(0,dark?'rgba(30,18,8,.78)':'rgba(246,232,212,.8)');gr.addColorStop(1,dark?'rgba(70,50,30,.5)':'rgba(220,187,142,.55)');c.fillStyle=gr;c.fillRect(0,0,cw,ch)}
  // fine diagonal streaks drifting slowly, like brushed metal
  c.strokeStyle=dark?'rgba(255,255,255,.035)':'rgba(80,50,20,.05)';c.lineWidth=Math.max(1,S*.002);const off=(t*S*.02)%(S*.06);for(let x=-ch+off;x<cw+ch;x+=S*.06){c.beginPath();c.moveTo(x,ch);c.lineTo(x+ch*.55,0);c.stroke()}
  // the light that sweeps across as it is said
  const sw=t-beat(i);if(on&&sw>=0&&sw<.9){const sx=-cw*.4+(cw*1.8)*easeInOut(sw/.9);gr=c.createLinearGradient(sx-cw*.2,0,sx+cw*.2,ch*.3);gr.addColorStop(0,'rgba(255,255,255,0)');gr.addColorStop(.5,'rgba(255,236,210,.22)');gr.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=gr;c.fillRect(0,0,cw,ch)}
  // the footer band
  const fy=ch*.74;c.fillStyle=dark?'rgba(0,0,0,.14)':'rgba(255,255,255,.22)';c.fillRect(0,fy,cw,ch-fy);c.restore();
  if(onK>0){c.save();c.globalAlpha*=onK;c.strokeStyle='#ff9a4d';c.lineWidth=Math.max(1.5,S*.004);c.shadowColor='rgba(255,122,26,.85)';c.shadowBlur=S*.03;rr(c,0,0,cw,ch,R);c.stroke();c.restore()}
  // centre: small label, big title (up to two lines)
  const sub=dark?'rgba(255,255,255,.62)':'rgba(43,29,18,.6)',big=String(e.thumbs?.[i]||it);c.textAlign='center';c.textBaseline='middle';
  const tk=easeOut(clamp((l-.12)/.4));c.save();c.globalAlpha*=tk;c.translate(0,(1-tk)*ch*.04);
  if(label){c.fillStyle=sub;c.font=`500 ${Math.round(ch*.048)}px ${SANS}`;c.fillText(label,cw/2,ch*.24);const lw=c.measureText(label).width;hitRec(c,info,e,'text',-1,cw/2-lw/2,ch*.24-ch*.03,lw,ch*.06,e.text,'Small label')}
  let tf=ch*.095;c.font=`700 ${Math.round(tf)}px ${SANS}`;const maxW=cw*.82,wds=big.split(/\s+/),lines=[''];for(const wd of wds){const tl=(lines.at(-1)+' '+wd).trim();if(c.measureText(tl).width>maxW&&lines.at(-1)){if(lines.length===2){lines[1]+='…';break}lines.push(wd)}else lines[lines.length-1]=tl}
  c.fillStyle=ink;if(onK>0&&dark){c.shadowColor=`rgba(255,170,100,${.55*onK})`;c.shadowBlur=tf*.5}const ly=ch*(label?.36:.33);lines.forEach((L,j)=>c.fillText(L,cw/2,ly+(j-(lines.length-1)/2)*tf*1.15));{const bw=Math.max(...lines.map(L=>c.measureText(L).width));hitRec(c,info,e,'thumbs',i,cw/2-bw/2,ly-((lines.length-1)/2)*tf*1.15-tf*.6,bw,lines.length*tf*1.15+tf*.1,e.thumbs?.[i]||it,`Card ${i+1} · big centre text`)}c.restore();
  // footer: title, tags line, status pill
  const st=Math.max(0,(e.start||0)+beat(i)),lab=`${Math.floor(st/60)}:${String(Math.floor(st%60)).padStart(2,'0')}`,tags=String(e.tags?.[i]||`${String(e.sub||'your channel').toLowerCase()} · said at ${lab}`),bad=String(e.badges?.[i]||'published');
  c.textAlign='left';c.textBaseline='alphabetic';c.fillStyle=ink;c.font=`600 ${Math.round(ch*.062)}px ${SANS}`;let ft=String(it);const fMax=cw*.62;while(ft.length>3&&c.measureText(ft).width>fMax)ft=ft.slice(0,-2).trimEnd()+'…';c.fillText(ft,cw*.045,ch*.84);hitRec(c,info,e,'items',i,cw*.045,ch*.84-ch*.055,c.measureText(ft).width,ch*.07,it,`Card ${i+1} · title`);
  c.fillStyle=sub;c.font=`500 ${Math.round(ch*.042)}px ${SANS}`;let tg=tags;while(tg.length>3&&c.measureText(tg).width>cw*.62)tg=tg.slice(0,-2).trimEnd()+'…';c.fillText(tg,cw*.045,ch*.93);hitRec(c,info,e,'tags',i,cw*.045,ch*.93-ch*.038,c.measureText(tg).width,ch*.05,e.tags?.[i]||tags,`Card ${i+1} · tags line`);
  const tap=t-beat(i)-.35,pop=on&&tap>0?easeBack(clamp(tap/.3)):0;c.font=`500 ${Math.round(ch*.042)}px ${SANS}`;const pw=c.measureText(bad).width+ch*.08,ph=ch*.085,px=cw*.955-pw,py=ch*.78;
  c.save();c.translate(px+pw/2,py+ph/2);c.scale(1+.08*Math.sin(pop*Math.PI),1+.08*Math.sin(pop*Math.PI));c.fillStyle=pop>0?`rgba(255,122,26,${.25+.75*pop})`:(dark?'rgba(140,170,195,.16)':'rgba(43,29,18,.1)');rr(c,-pw/2,-ph/2,pw,ph,ph/2);c.fill();
  c.fillStyle=pop>.4?'#fff':(dark?'#a9c9e2':'#5a4632');c.textAlign='center';c.textBaseline='middle';c.fillText(bad,0,ph*.04);hitRec(c,info,e,'badges',i,-pw/2,-ph/2,pw,ph,e.badges?.[i]||bad,`Card ${i+1} · status pill`);c.restore();
  c.restore();
  // the cursor glides in and taps the pill of the card being said
  if(on){const bx=x0+(cw*.955-pw/2),by=y+ch*.78+ph*.6,mk=easeInOut(clamp((t-beat(i))/.35)),cx=bx+(1-mk)*cw*.18,cy=by+(1-mk)*ch*.3,cs=S*.06,pr=tap>0&&tap<.14?.88:1;
   c.save();c.globalAlpha*=clamp((t-beat(i))/.15);c.translate(cx,cy);c.scale(pr,pr);if(tap>0&&tap<.45){c.strokeStyle=`rgba(255,255,255,${.9*(1-tap/.45)})`;c.lineWidth=cs*.05;c.beginPath();c.arc(0,0,cs*(.1+tap*.9),0,7);c.stroke()}
   c.fillStyle='#fff';c.strokeStyle='#111';c.lineWidth=cs*.035;c.shadowColor='rgba(0,0,0,.4)';c.shadowBlur=cs*.15;c.beginPath();c.moveTo(0,0);c.lineTo(0,cs*.62);c.lineTo(cs*.15,cs*.48);c.lineTo(cs*.26,cs*.7);c.lineTo(cs*.34,cs*.66);c.lineTo(cs*.23,cs*.44);c.lineTo(cs*.42,cs*.44);c.closePath();c.fill();c.shadowColor='transparent';c.stroke();c.restore()}})}
// Images people choose for glow card rows: media ids from the project's library, loaded once, then redrawn
const glowImgs=new Map();let glowImgRev=0;
function glowImage(id){if(!id)return null;let it=glowImgs.get(id);if(!it){const m=(window.ReplotreEditor?.media?.()||[]).find(x=>x.id===id&&x.kind==='image');if(!m?.url)return null;const img=new Image();img.decoding='async';it={img,ok:false};glowImgs.set(id,it);
  img.onload=()=>{it.ok=true;glowImgRev++;try{window.ReplotreEditor?.redraw?.()}catch{}};img.onerror=()=>{glowImgs.delete(id)};img.src=m.url}return it.ok?it.img:null}
// how much of the numbered point's box the speaker covers: behind them only while most of the number still shows. Decided once
// per point (from its first frames with a cut-out), so it never jumps between behind and in front
const numHideMemo=new WeakMap();let numProbe=null;
function numHidden(cut,x,y,bw,bh,e){if(numHideMemo.has(e))return numHideMemo.get(e);if(!cut)return true;
 try{if(!numProbe)numProbe=document.createElement('canvas');numProbe.width=24;numProbe.height=16;const p=numProbe.getContext('2d',{willReadFrequently:true});p.clearRect(0,0,24,16);p.drawImage(cut,x,y,bw,bh,0,0,24,16);
  const d=p.getImageData(0,0,24,16).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i]>128)n++;const hid=n/(24*16)>.35;numHideMemo.set(e,hid);return hid}catch{return true}}
function glowPage(c,w,h,t,S){
 c.fillStyle='#fffcf7';c.fillRect(0,0,w,h);
 const bw=Math.max(16,Math.round(w/32)),bh=Math.max(28,Math.round(h/32));if(!glowBuf)glowBuf=document.createElement('canvas');if(glowBuf.width!==bw||glowBuf.height!==bh){glowBuf.width=bw;glowBuf.height=bh}
 const g=glowBuf.getContext('2d');g.clearRect(0,0,bw,bh);
 const layer=(base,amp,col,ph,sp)=>{g.beginPath();g.moveTo(0,bh);for(let i=0;i<=24;i++){const x=i/24,y=base-(1-x)*.07// higher on the left
   +amp*(Math.sin(x*7.1+t*sp+ph)*.5+Math.sin(x*13.3-t*sp*1.6+ph*2)*.3+Math.sin(x*3.2+t*sp*.7)*.4);g.lineTo(x*bw,y*bh)}g.lineTo(bw,bh);g.closePath();g.fillStyle=col;g.fill()};
 layer(.62,.06,'rgba(255,226,190,.7)',0,1.1);layer(.72,.07,'rgba(255,180,105,.75)',1.7,1.4);layer(.82,.06,'rgba(255,135,40,.85)',3.1,1.8);layer(.92,.05,'rgba(255,112,10,.95)',4.4,2.2);
 c.save();c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';c.globalAlpha=.55;c.drawImage(glowBuf,0,0,bw,bh,-w*.03,-h*.015,w*1.06,h*1.04);c.drawImage(glowBuf,0,0,bw,bh,-w*.06,h*.012,w*1.1,h*1.03);c.globalAlpha=.5;c.drawImage(glowBuf,0,0,bw,bh,w*.01,h*.025,w*1.02,h*1.0);c.restore();// twice, offset: softer
 const rg=c.createRadialGradient(w*.12,h*.08,0,w*.12,h*.08,S*.5);rg.addColorStop(0,'rgba(255,255,255,.95)');rg.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=rg;c.fillRect(0,0,w,h)}
function drawGlow(c,e,t,info){const {w,h}=info,D=e.duration,S=Math.min(w,h),src=info.src,g=info.geom;
 if(e.kind==='gzoom'){// a jump-cut punch-in: the frame cuts to a closer framing for this sentence (around the face), and back on the next
  if(!src||!g||info.hasBehind)return;const z=Math.min(1.3,Math.max(1.04,+e.value||1.14)),px=w/2,py=h*.36,drift=1+.012*clamp(t/Math.max(.5,D));c.save();c.beginPath();c.rect(0,0,w,h);c.clip();c.fillStyle='#000';c.fillRect(0,0,w,h);c.drawImage(src,px+(g.x-px)*z*drift,py+(g.y-py)*z*drift,g.dw*z*drift,g.dh*z*drift);c.restore();return}
 if(e.kind==='gfollow'){// a follow card pops up at the lower right: a live avatar of you, your call to action, a Follow button that a red box
  // draws itself around, then a hand cursor taps it and it turns into "Following"
  const inK=easeBack(clamp(t/.35)),outK=clamp((t-(D-.3))/.3),cw=Math.min(w*.7,S*.78),ch=cw*.32,x=w*.95-cw,y=h*.73,r2=ch*.36;
  c.save();c.globalAlpha*=clamp(t/.15)*(1-outK);c.translate(x+cw/2,y+ch/2+(1-inK)*ch*.6+outK*ch*.4);c.scale(.82+.18*inK,.82+.18*inK);c.translate(-cw/2,-ch/2);
  c.shadowColor='rgba(0,0,0,.45)';c.shadowBlur=S*.04;c.shadowOffsetY=S*.012;c.fillStyle='rgba(20,20,22,.94)';rr(c,0,0,cw,ch,ch*.16);c.fill();c.shadowColor='transparent';c.strokeStyle='rgba(255,255,255,.08)';c.lineWidth=1;rr(c,0,0,cw,ch,ch*.16);c.stroke();
  const ax=ch*.5,ay=ch*.5;c.save();c.beginPath();c.arc(ax,ay,r2,0,7);c.clip();c.fillStyle='#333';c.fillRect(ax-r2,ay-r2,r2*2,r2*2);if(src&&g){const z=2.6,dw=g.dw*z*(r2*2/w),dh=g.dh*z*(r2*2/w);c.drawImage(src,ax-dw/2,ay-dh*.3,dw,dh)}c.restore();
  const ring=c.createLinearGradient(ax-r2,ay-r2,ax+r2,ay+r2);ring.addColorStop(0,'#ff7a1a');ring.addColorStop(1,'#ffd27a');c.strokeStyle=ring;c.lineWidth=ch*.04;c.beginPath();c.arc(ax,ay,r2+ch*.04,0,7);c.stroke();
  const tx=ch*.98,fs=ch*.17;c.textAlign='left';c.textBaseline='middle';c.fillStyle='#ffffff';c.font=`700 ${Math.round(fs)}px 'Inter','Helvetica Neue',Arial,sans-serif`;c.fillText(String(e.text||'Follow for more'),tx,ch*.3);
  c.fillStyle='#9a9aa2';c.font=`500 ${Math.round(fs*.78)}px 'Inter',Arial,sans-serif`;let sub=String(e.sub||'');const maxW=cw-tx-ch*.15;while(sub&&c.measureText(sub).width>maxW)sub=sub.replace(/\s*\S+…?$/,'…');c.fillText(sub,tx,ch*.52);
  // the button, the red box and the tap
  const bw=cw-tx-ch*.15,bh=ch*.22,bx=tx,by=ch*.66,tap=t-1.15,pressed=tap>0,press=tap>0&&tap<.16?Math.sin(tap/.16*Math.PI)*.08:0;
  c.save();c.translate(bx+bw/2,by+bh/2);c.scale(1-press,1-press);c.fillStyle=pressed?'#2c2c30':'#ff7a1a';rr(c,-bw/2,-bh/2,bw,bh,bh*.3);c.fill();c.fillStyle='#fff';c.textAlign='center';c.font=`700 ${Math.round(bh*.55)}px 'Inter',Arial,sans-serif`;c.fillText(pressed?'Following ✓':'Follow',0,bh*.04);c.restore();
  const rk=clamp((t-.45)/.4);if(rk>0&&t<D-.5){const pad=ch*.06,px=bx-pad,py=by-pad,pw=bw+pad*2,ph=bh+pad*2,per=2*(pw+ph);c.save();c.strokeStyle='#ff3b30';c.lineWidth=Math.max(1.5,ch*.03);c.lineCap='round';c.setLineDash([per*rk,per]);rr(c,px,py,pw,ph,ph*.3);c.stroke();c.restore()}
  const ck=clamp((t-.75)/.4);if(ck>0&&t<1.9){const hx=bx+bw*.6+(1-easeOut(ck))*cw*.4,hy=by+bh*.7+(1-easeOut(ck))*ch*.8,sc=pressed&&tap<.16?.9:1;c.save();c.translate(hx,hy);c.scale(sc,sc);c.fillStyle='#ffffff';c.strokeStyle='#111';c.lineWidth=ch*.015;
   c.beginPath();c.moveTo(0,0);c.lineTo(0,ch*.3);c.lineTo(ch*.07,ch*.23);c.lineTo(ch*.12,ch*.33);c.lineTo(ch*.16,ch*.31);c.lineTo(ch*.11,ch*.21);c.lineTo(ch*.2,ch*.21);c.closePath();c.fill();c.stroke();
   if(pressed&&tap<.4){c.strokeStyle=`rgba(255,255,255,${1-tap/.4})`;c.lineWidth=ch*.02;c.beginPath();c.arc(0,0,ch*(.08+tap*.5),0,7);c.stroke()}c.restore()}
  c.restore();return}
 if(e.kind==='gflare'){// a transition flare: it builds fast to a warm peak at the cut, then decays more slowly
  const pk=.38,k=t<D*pk?easeOut(t/(D*pk)):1-easeInOut((t-D*pk)/(D*(1-pk))),T=clamp(t/D);drawFlare(c,w,h,k*1.15,w*(.62+.2*T),h*(.12+.08*T),S*1.3,T);return}
 if(e.kind==='gnumber'){// a giant outlined number pops in, then the point's name slams over it and the number steps back
  const outK=clamp((t-(D-.25))/.25),nk=easeBack(clamp(t/.3)),at=+e.value||.4,ik=clamp((t-at)/.2),cy=h*.62,num=String(e.sub||'#1');
  c.save();c.globalAlpha*=1-outK;c.translate(0,-outK*S*.03);const nx=w*.43,ny=cy-S*.02,hide=info.behindPass||info.frontPass?numHidden(info.cut,nx-S*.2,ny-S*.26,S*.4,S*.28,e):false,drawNum=hide?info.frontPass:!info.frontPass,drawWord=!info.behindPass;// with a cut-out: the number behind the speaker, the name in front
  if(!e.sub&&drawNum){// a name or figure: an outlined echo of it, stacked above and below, pops first; the solid word lands over it
   const txt=String(e.text||'').toUpperCase();let f=S*.22;c.font=`400 ${Math.round(f)}px ${FONT_STACK.condensed}`;const tw=c.measureText(txt).width;if(tw>w*.96){f*=w*.96/tw;c.font=`400 ${Math.round(f)}px ${FONT_STACK.condensed}`}
   c.textAlign='center';c.textBaseline='alphabetic';c.lineWidth=Math.max(1.2,S*.004);c.strokeStyle='#fff3e6';c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=S*.01;
   [-1,0,1].forEach(j=>{const k=easeBack(clamp((t-Math.abs(j)*.06)/.3));if(k<=0)return;c.save();c.globalAlpha*=clamp(t/.12)*(j?.35:.7)*(ik>0?1-.4*ease(ik):1);c.translate(w/2,cy+j*f*.92*k+f*.08);c.scale(.7+.3*k,.7+.3*k);c.strokeText(txt,0,0);c.restore()})}
  if(e.sub&&drawNum){let nf=S*.34;c.font=`400 ${Math.round(nf)}px ${FONT_STACK.condensed}`;const nw=c.measureText(num).width;c.save();c.translate(nx,ny);c.scale(.6+.4*nk,.6+.4*nk);c.globalAlpha*=clamp(t/.12)*(ik>0?1-.45*ease(ik):1);
  c.textAlign='center';c.textBaseline='alphabetic';c.lineWidth=Math.max(1.2,S*.0045);c.strokeStyle='#fff3e6';c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=S*.01;c.strokeText(num,0,0);c.restore()}
  if(ik>0&&drawWord){const txt=String(e.text||'').toUpperCase();let f=S*.15;c.font=`400 ${Math.round(f)}px ${FONT_STACK.condensed}`;let tw=c.measureText(txt).width;if(tw>w*.88){f*=w*.88/tw;c.font=`400 ${Math.round(f)}px ${FONT_STACK.condensed}`}
   const words=txt.split(' ');const lines=words.length>1&&c.measureText(txt).width>w*.6?words:[txt];const lh=f*.95,y0=cy-(lines.length-1)*lh*.5+f*.08;
   {const bw=Math.max(...lines.map(L=>c.measureText(L).width));hitRec(c,info,e,'text',-1,w/2-bw/2,y0-f*.85,bw,(lines.length-1)*lh+f,e.text,e.sub?`Point ${e.sub} · name`:'Slam word')}
   [1,.5,.25].forEach((gw,j)=>{const sc=1+(1-easeOut(ik))*(.6+j*.15);c.save();c.globalAlpha*=clamp(ik*2.5)*(j?gw*(1-ik):1);c.textAlign='center';c.fillStyle='#ffffff';c.shadowColor='rgba(0,0,0,.4)';c.shadowBlur=f*.15;c.shadowOffsetY=f*.03;
    lines.forEach((L,li)=>{c.save();c.translate(w/2,y0+li*lh);c.scale(sc,sc);c.fillText(L,0,0);c.shadowColor='transparent';c.lineJoin='round';c.lineWidth=f*.03;c.strokeStyle='#ffffff';c.strokeText(L,0,0);c.restore()});c.restore()})}
  c.restore();return}
 if(e.kind==='gcards'){// a glowing cream-to-orange card covers the frame (in from white, out through an orange flare); dark rows slide up one by
  // one, each a live crop of the video with a phrase that is being said and the moment it was said
  const GLOWT=.4,CD=D-GLOWT;if(t>=CD){const q=(t-CD)/GLOWT;drawFlare(c,w,h,(1-easeOut(q))*1.1,w*.08,h*.62,S*1.4,1);return}// cut back to the footage under an orange glow that fades off
  const inK=clamp(t/.18),outK=clamp((t-(CD-.32))/.32);c.save();
  glowPage(c,w,h,t,S);
  if(e.layout!=='results')glowShowcase(c,e,t,info,CD);else{// the video-results layout
  const items=(e.items||[]).slice(0,3),rh=Math.min(h*.135,w*.25),gap=rh*.19,total=items.length*rh+(items.length-1)*gap,top=h*.47-total/2,x0=w*.09,cw=w*1.05-x0;
  // the stack pushes in slowly from its left edge
  const push=1+.08*easeInOut(clamp(t/CD));c.save();c.translate(x0,h*.44);c.scale(push,push);c.translate(-x0,-h*.44);
  // which row is being said now: each row lights up from the moment its phrase starts
  const beat=i=>Number.isFinite(e.beats?.[i])?Math.max(.35+i*.1,e.beats[i]):.45+i*.8,act=items.reduce((a,_,i)=>t>=beat(i)?i:a,-1);
  // a search bar above the results types the topic, with a blinking caret, then holds it
  {const q=String(e.text||items[0]||'').trim(),sy=top-rh*.62,sh=rh*.34,sx=x0,sw=w*.9-x0,ik=easeOut(clamp(t/.3)),typed=q.slice(0,Math.round(q.length*clamp((t-.12)/.45)));
   c.save();c.globalAlpha*=ik;c.translate(0,(1-ik)*-rh*.15);c.shadowColor='rgba(120,50,0,.22)';c.shadowBlur=S*.03;c.shadowOffsetY=S*.008;c.fillStyle='#ffffff';rr(c,sx,sy,sw,sh,sh/2);c.fill();c.shadowColor='transparent';
   c.strokeStyle='rgba(255,122,26,.55)';c.lineWidth=Math.max(1,S*.003);rr(c,sx,sy,sw,sh,sh/2);c.stroke();
   const ir=sh*.2,icx=sx+sh*.55,icy=sy+sh/2;c.strokeStyle='#ff7a1a';c.lineWidth=sh*.09;c.lineCap='round';c.beginPath();c.arc(icx-ir*.2,icy-ir*.2,ir,0,7);c.stroke();c.beginPath();c.moveTo(icx+ir*.5,icy+ir*.5);c.lineTo(icx+ir*1.1,icy+ir*1.1);c.stroke();
   c.fillStyle='#1b1b1b';c.font=`600 ${Math.round(sh*.42)}px 'Inter','Helvetica Neue',Arial,sans-serif`;c.textAlign='left';c.textBaseline='middle';c.fillText(typed,sx+sh*1.05,icy+sh*.02);hitRec(c,info,e,'text',-1,sx+sh*.9,sy,sw-sh*1.6,sh,e.text||q,'Search bar text');
   if(Math.floor(t*2.4)%2===0||t<.6){const cx2=sx+sh*1.05+c.measureText(typed).width+sh*.06;c.fillStyle='#ff7a1a';c.fillRect(cx2,icy-sh*.24,Math.max(1.5,sh*.05),sh*.48)}
   c.fillStyle='#ff7a1a';c.beginPath();c.arc(sx+sw-sh*.55,icy,sh*.36,0,7);c.fill();c.fillStyle='#fff';c.textAlign='center';c.font=`700 ${Math.round(sh*.34)}px 'Inter',Arial,sans-serif`;c.fillText(String(items.length),sx+sw-sh*.55,icy+sh*.02);c.restore()}
  items.forEach((it,i)=>{const at=.06+i*.14,l=t-at;if(l<0)return;const on=i===act,onK=on?easeOut(clamp((t-beat(i))/.25)):0,said=t-beat(i);const k=easeOut(clamp(l/.35)),y=top+i*(rh+gap)+(1-k)*rh*.12;
   // each row fades up quickly from washed-out to solid, one after another
   c.save();c.globalAlpha*=.25+.75*k;
   // a video result row: a 16:9 thumbnail flush left (a live crop of this video, a bold word on it, the time it was said),
   // then the phrase as the title, a quiet meta line, the speaker's channel line with a verified tick, a description and a badge
   const R0=S*.016;c.shadowColor='rgba(120,50,0,.3)';c.shadowBlur=S*.035;c.shadowOffsetY=S*.012;c.fillStyle='#0f0f0f';rr(c,x0,y,cw,rh,R0);c.fill();c.shadowColor='transparent';
   c.strokeStyle='rgba(0,0,0,.55)';c.lineWidth=Math.max(1,S*.003);rr(c,x0,y,cw,rh,R0);c.stroke();
   if(onK>0){c.save();c.globalAlpha*=onK;c.strokeStyle='#ff7a1a';c.lineWidth=Math.max(2,S*.006);c.shadowColor='rgba(255,122,26,.9)';c.shadowBlur=S*.03;rr(c,x0,y,cw,rh,R0);c.stroke();c.restore()}// the row being said glows
   const tw=rh*1.78;c.save();rr(c,x0,y,tw,rh,R0);c.clip();c.fillStyle='#2a2a2a';c.fillRect(x0,y,tw,rh);
   const cimg=glowImage(e.images?.[i]),said0=t-beat(i),pz0=1+(i===act?.06*clamp(said0/2):0);
   if(cimg){const iw=cimg.naturalWidth,ih=cimg.naturalHeight,sc2=Math.max(tw/iw,rh/ih)*pz0,dw=iw*sc2,dh=ih*sc2;c.drawImage(cimg,x0+tw/2-dw/2,y+rh/2-dh/2,dw,dh)}// the image chosen for this row, cover-fit, with the same push
   else if(src&&g){const vw=src.videoWidth||src.width,vh=src.videoHeight||src.height,f=[.62,.9,.75][i],sw2=Math.min(vw,vw*f),sh2=Math.min(vh,sw2*rh/tw),cx3=vw*[.5,.5,.55][i],cy3=vh*.43,sx2=Math.max(0,Math.min(vw-sw2,cx3-sw2/2)),sy2=Math.max(0,Math.min(vh-sh2,cy3-sh2/2));
    // face-centred, with a slow push while it plays
    const pz=1+(on?.06*clamp(said/2):0);c.drawImage(src,sx2+sw2*(1-1/pz)/2,sy2+sh2*(1-1/pz)/2,sw2/pz,sh2/pz,x0,y,tw,rh);
    if(i===2){c.globalCompositeOperation='saturation';c.fillStyle='#808080';c.fillRect(x0,y,tw,rh);c.globalCompositeOperation='source-over'}}
   // the thumbnail's big word, in one of three thumbnail styles
   const ws=String(it).split(/\s+/).map(x=>x.replace(/[^\p{L}\p{N}'’₹%-]/gu,'')).filter(Boolean),big=(e.thumbs?.[i]||ws.filter(x=>x.length>=4&&!GLOW_WEAK.test(x.toLowerCase())).sort((p,q)=>q.length-p.length)[0]||ws[0]||'').toUpperCase(),lk=[0,1,2].includes(e.looks?.[i])?e.looks[i]:i;
   if(big){let tf=rh*.36;c.font=`400 ${Math.round(tf)}px ${FONT_STACK.condensed}`;const bw2=c.measureText(big).width;if(bw2>tw*.55){tf*=tw*.55/bw2;c.font=`400 ${Math.round(tf)}px ${FONT_STACK.condensed}`}
    const bx=lk===1?x0+tw*.06:x0+tw*.94,by=y+rh*(lk===1?.36:.5);c.textAlign=lk===1?'left':'right';c.textBaseline='middle';c.lineJoin='round';c.save();c.translate(bx,by);c.rotate(lk===0?-.05:0);{const mw=c.measureText(big).width;hitRec(c,info,e,'thumbs',i,lk===1?0:-mw,-tf*.5,mw,tf,e.thumbs?.[i]||big,`Row ${i+1} · thumbnail word`)}
    if(lk===0){const mw=c.measureText(big).width;c.fillStyle='#ff7a1a';c.fillRect(-mw-tf*.15,-tf*.5,mw+tf*.3,tf*1.0);c.fillStyle='#fff';c.fillText(big,0,tf*.04)}
    else if(lk===1){c.lineWidth=tf*.16;c.strokeStyle='#000';c.strokeText(big,0,0);c.fillStyle='#ffe14d';c.fillText(big,0,0)}
    else{c.lineWidth=tf*.14;c.strokeStyle='#d61f26';c.strokeText(big,0,0);c.fillStyle='#fff';c.fillText(big,0,0)}c.restore()}
   if(onK>0){c.save();c.globalAlpha*=onK;const bx3=x0+rh*.08,by3=y+rh*.86,bw3=rh*.035;c.fillStyle='rgba(0,0,0,.55)';rr(c,bx3-rh*.03,by3-rh*.2,bw3*4*1.6+rh*.03,rh*.24,rh*.03);c.fill();c.fillStyle='#ff7a1a';for(let k=0;k<4;k++){const hh=rh*(.05+.12*Math.abs(Math.sin(t*9+k*1.7)));c.fillRect(bx3+k*bw3*1.6,by3-hh,bw3,hh)}c.restore()}
   const st=Math.max(0,(e.start||0)+at),mm=Math.floor(st/60),ss=String(Math.floor(st%60)).padStart(2,'0'),lab=`${mm}:${ss}`;c.font=`600 ${Math.round(rh*.085)}px 'Inter',Arial,sans-serif`;const lw=c.measureText(lab).width+rh*.07;
   c.fillStyle='rgba(0,0,0,.8)';rr(c,x0+tw-lw-rh*.05,y+rh-rh*.17,lw,rh*.12,rh*.025);c.fill();c.fillStyle='#fff';c.textAlign='left';c.textBaseline='middle';c.fillText(lab,x0+tw-lw-rh*.015,y+rh-rh*.11);
   if(i===1){c.fillStyle='#ff2d2d';c.fillRect(x0,y+rh-Math.max(2,rh*.025),tw*clamp(l/1.4)*.35,Math.max(2,rh*.025))}c.restore();
   // the text side
   const tx=x0+tw+rh*.08,fsz=rh*.1,tmax=w*.97-tx;let ty=y+rh*.09;c.textAlign='left';c.textBaseline='top';
   // the title, bigger, on up to two lines; while the row is being said its words light up orange one by one
   {const tf=rh*.135;c.font=`700 ${Math.round(tf)}px 'Inter','Helvetica Neue',Arial,sans-serif`;const tws=String(it).split(' ');let lx=tx,ly=ty,ln=0;const sp=c.measureText(' ').width,nLit=on?Math.floor(clamp(said/Math.max(.6,tws.length*.28))*tws.length+.999):(i<act?tws.length:0);
    for(let k=0;k<tws.length;k++){const ww=c.measureText(tws[k]).width;if(lx+ww>tx+tmax&&lx>tx){if(ln===1){c.fillStyle='#f1f1f1';c.fillText('…',lx,ly);break}ln++;lx=tx;ly+=tf*1.18}
     c.fillStyle=k<nLit&&(on||i<act)?(on?'#ffb072':'#f1f1f1'):'#f1f1f1';if(on&&k<nLit){c.save();c.shadowColor='rgba(255,122,26,.7)';c.shadowBlur=tf*.4;c.fillStyle='#ff9a4d';c.fillText(tws[k],lx,ly);c.restore()}else c.fillText(tws[k],lx,ly);lx+=ww+sp}
    hitRec(c,info,e,'items',i,tx,ty,tmax,ly-ty+tf*1.1,it,`Row ${i+1} · title`);ty=ly+tf*1.3}
   c.fillStyle='#9a9a9a';c.font=`500 ${Math.round(fsz*.62)}px 'Inter',Arial,sans-serif`;c.fillText(`said at ${lab} • this video`,tx,ty);ty+=fsz*1.05;
   const av=fsz*.95;c.save();c.beginPath();c.arc(tx+av/2,ty+av/2,av/2,0,7);c.clip();c.fillStyle='#444';c.fillRect(tx,ty,av,av);if(src&&g){const z=3,dw=g.dw*z*(av/w),dh=g.dh*z*(av/w);c.drawImage(src,tx+av/2-dw/2,ty+av/2-dh*.3,dw,dh)}c.restore();
   c.fillStyle='#bdbdbd';c.font=`500 ${Math.round(fsz*.62)}px 'Inter',Arial,sans-serif`;c.textBaseline='middle';const cn=String(e.sub||'Your channel');c.fillText(cn,tx+av*1.3,ty+av/2);const cnw=c.measureText(cn).width;hitRec(c,info,e,'sub',-1,tx+av*1.3,ty,cnw,av,e.sub||'','Channel name');
   c.fillStyle='#aaaaaa';c.beginPath();c.arc(tx+av*1.3+cnw+fsz*.45,ty+av/2,fsz*.27,0,7);c.fill();c.strokeStyle='#0f0f0f';c.lineWidth=Math.max(1,fsz*.09);c.beginPath();c.moveTo(tx+av*1.3+cnw+fsz*.32,ty+av/2);c.lineTo(tx+av*1.3+cnw+fsz*.42,ty+av/2+fsz*.1);c.lineTo(tx+av*1.3+cnw+fsz*.6,ty+av/2-fsz*.1);c.stroke();
   ty+=av*1.35;c.textBaseline='top';
   const bdg=['4K','CC','HD'][i];c.font=`600 ${Math.round(fsz*.52)}px 'Inter',Arial,sans-serif`;const bdw=c.measureText(bdg).width+fsz*.4;c.fillStyle='#272727';rr(c,tx,ty,bdw,fsz*.75,fsz*.12);c.fill();c.fillStyle='#bdbdbd';c.textBaseline='middle';c.fillText(bdg,tx+fsz*.2,ty+fsz*.38);
   c.restore()});
  // a hand cursor glides to the row being said and taps it
  if(act>=0){const ty0=top+act*(rh+gap)+rh*.62,tx0=x0+rh*1.78*.72,prevY=act>0?top+(act-1)*(rh+gap)+rh*.62:top-rh*.3,mk=easeInOut(clamp((t-beat(act)+.25)/.3)),cxp=tx0+(1-mk)*rh*.25,cyp=prevY+(ty0-prevY)*mk,tap=t-beat(act)-.05,ch=rh*.5,sc=tap>0&&tap<.14?.88:1;
   c.save();c.translate(cxp,cyp);c.scale(sc,sc);if(tap>0&&tap<.45){c.strokeStyle=`rgba(255,255,255,${.9*(1-tap/.45)})`;c.lineWidth=ch*.04;c.beginPath();c.arc(0,0,ch*(.1+tap*.9),0,7);c.stroke()}
   c.fillStyle='#ffffff';c.strokeStyle='#111';c.lineWidth=ch*.03;c.shadowColor='rgba(0,0,0,.4)';c.shadowBlur=ch*.12;c.beginPath();c.moveTo(0,0);c.lineTo(0,ch*.62);c.lineTo(ch*.15,ch*.48);c.lineTo(ch*.26,ch*.7);c.lineTo(ch*.34,ch*.66);c.lineTo(ch*.23,ch*.44);c.lineTo(ch*.42,ch*.44);c.closePath();c.fill();c.shadowColor='transparent';c.stroke();c.restore()}
  c.restore()}
  if(inK<1){c.fillStyle=`rgba(255,255,255,${1-inK})`;c.fillRect(0,0,w,h)}
  // the way out: an orange lens ring sweeps across the card as the light builds
  if(outK>0){c.save();c.globalCompositeOperation='screen';const rx=w*(1.1-outK*.7),ry=h*.42,rr2=S*(.35+outK*.25);c.strokeStyle=`rgba(255,120,30,${.7*Math.sin(outK*Math.PI*.9)})`;c.lineWidth=S*.02;c.shadowColor='rgba(255,120,30,.8)';c.shadowBlur=S*.04;c.beginPath();c.arc(rx,ry,rr2,0,7);c.stroke();c.restore();drawFlare(c,w,h,easeIn(outK)*1.1,w*.15,h*.7,S*1.3,outK)}
  c.restore();return}}
function drawPaper(c,e,t,info,P){paperT=info.time;const {w,h}=info,D=e.duration,S=Math.min(w,h),seed=[...String(e.id||e.kind)].reduce((a,ch)=>a*31+ch.charCodeAt(0)>>>0,5);
 const rnd=k=>{const x=Math.sin(seed*.001+k*12.9898)*43758.5453;return x-Math.floor(x)},gold=P.gold||'#c99a2e';
 if(e.kind==='ptitle'&&info.behindPass)return;// drawn on top, after the speaker: its torn edge stops above their head
 if(e.kind==='ptitle'){// torn dark paper rips down over the top of the frame (left to right), shedding shards; a halo tumbles in over the
  // speaker's head and the title's letters orbit it in 3D before landing in staggered rows; the key word gets a gold block that opens from
  // a cursor bar. At the end everything reverses: the block closes, the letters lift back into orbit and scatter, the halo tumbles away
  // and the paper rips back up.
  const OUT=.6,outK=clamp((t-(D-OUT))/OUT),hd=headTop(info);
  let bandH=bandMemo.get(e.id);if(bandH==null){bandH=hd?clamp(hd.y-S*.02,h*.2,h*.42):h*.38;if(hd){bandMemo.set(e.id,bandH);if(bandMemo.size>40)bandMemo.delete(bandMemo.keys().next().value)}}
  const hand=!!info.template?.elements?.some(x=>x.kind==='pcollage'&&!x.off&&Math.abs(x.start-(e.start+D))<.06),cov=hand?easeInOut(clamp((outK-.3)/.7)):0;
  const amp=S*.03,ripOut=hand?0:clamp((outK-.45)/.55),
   edge=hand&&cov>0?(u=>{const k=easeInOut(clamp(cov*1.25-(1-u)*.25));return bandH+(h*1.06+amp*3-bandH)*k+Math.sin(info.time*1.4+u*7)*amp*.06}):u=>{const pin=clamp((t-u*.16)/.32),din=pin<1?1-Math.pow(1-pin,3)*Math.cos(pin*3.2)*(1-pin*.2):1,pout=easeInOut(clamp(ripOut*1.3-(1-u)*.3));
    return (bandH+Math.sin(info.time*1.4+u*7)*amp*.06)*din*(1-pout)+(1-din)*-amp*2-pout*amp*3};
  if(edge(0)<-amp*2&&edge(1)<-amp*2)return;
  c.save();
  // handing over to the collage: the footage slides down out of frame under the paper as it covers everything
  if(cov>0&&info.src&&info.geom){const g=info.geom,off=edge(.5)-bandH,v=S*.05*Math.sin(cov*Math.PI);for(let j=2;j>=0;j--){c.globalAlpha=j?.3/j:1;c.drawImage(info.src,g.x,g.y+off-j*v,g.dw,g.dh)}c.globalAlpha=1}
  drawRipBand(c,w,h,edge,amp,seed%997+3);if(cov>0&&cov<1)drawShards(c,w,h,S,u=>edge(u),u=>D-OUT*.9+u*.12,t,seed+21,30);
  drawPaperDust(c,w,S,edge,info.time,seed,clamp(t/.4)*(1-ripOut));
  // shards: torn off as the edge comes in, and again as it rips away
  drawShards(c,w,h,S,u=>edge(u),u=>u*.16+.12,t,seed,34);if(outK>.4)drawShards(c,w,h,S,u=>bandH,u=>D-OUT+OUT*.45+(1-u)*.18,t,seed+5,26);
  const words=String(e.text||'').trim().split(/\s+/).filter(Boolean);if(!words.length){c.restore();return}
  let top='',mid='',bot='';if(words.length===1)mid=words[0];else if(/^the$/i.test(words[0])){top=words[0];mid=words[1]||'';bot=words.slice(2).join(' ')}else if(words.length===2){mid=words[0];bot=words[1]}else{let li=1;words.forEach((x,i)=>{if(x.length>words[li].length)li=i});top=words.slice(0,li).join(' ');mid=words[li];bot=words.slice(li+1).join(' ')}
  const small=S*.058,bigF=S*.14,serif=FONT_STACK.serif,cx=w/2,top0=Math.max(h*.04,bandH*.16);
  const lines=[];if(top)lines.push({txt:top.toUpperCase(),size:small,sp:small*.42,y:top0,weight:500,ord:1,side:-1});lines.push({txt:mid.toUpperCase(),size:bigF,sp:bigF*.04,y:top0+(top?small*1.55:0)+bigF*.55,weight:800,box:true,ord:0,side:0});
  if(bot)lines.push({txt:bot.toUpperCase(),size:small,sp:small*.42,y:lines.at(-1).y+bigF*.55+small*.95,weight:500,ord:2,side:1});
  let fit=1;for(const L of lines){c.font=`${L.weight} ${Math.round(L.size)}px ${serif}`;L.w0=[...L.txt].reduce((a2,ch)=>a2+c.measureText(ch).width+L.sp,0)-L.sp;fit=Math.min(fit,w*.84/Math.max(1,L.w0+(L.box?L.size*.4:0)))}
  const HS=haloState(e,t,D,info,S,bandH),hx=HS.x,hy=HS.y;
  {const room=bandH-amp*1.6-lines[0].y+lines[0].size*fit*.6,span=lines.at(-1).y+lines.at(-1).size*fit*.6-(lines[0].y-lines[0].size*fit*.6);if(span>room){const k2=Math.max(.45,room/span),y0=lines[0].y;fit*=k2;lines.forEach(L=>L.y=y0+(L.y-y0)*k2)}}
  {const limit=hy-S*.07,bottom=L=>L.y+L.size*fit*.6;let over=bottom(lines.at(-1))-limit;if(over>0){const lift=Math.min(over,lines[0].y-h*.03);lines.forEach(L=>L.y-=lift);over-=lift;
   if(over>0){const span=bottom(lines.at(-1))-lines[0].y,k2=Math.max(.6,(span-over)/span);fit*=k2;const y0=lines[0].y;lines.forEach(L=>L.y=y0+(L.y-y0)*k2)}}}
  // staggered rows: the small line above sits toward the left edge of the key word, the one below toward its right
  const boxL=lines.find(L=>L.box),bigW=boxL.w0*fit;
  const glyphs=[];for(const L of lines){const size=L.size*fit,sp=L.sp*fit;c.font=`${L.weight} ${Math.round(size)}px ${serif}`;const chars=[...L.txt],ws=chars.map(ch=>c.measureText(ch).width),tw=ws.reduce((a2,b2)=>a2+b2+sp,0)-sp;
   let x=L.side<0?cx-bigW/2-size*.2:L.side>0?cx+bigW/2+size*.2-tw:cx-tw/2;x=clamp(x,w*.05,w*.95-tw);L.x0=x;
   chars.forEach((ch,i)=>{if(ch!==' ')glyphs.push({ch,font:c.font,x:x+ws[i]/2,y:L.y,ord:L.ord,i,box:L.box,size});x+=ws[i]+sp});L.tw=tw;L.size2=size}
  glyphs.sort((p,q)=>p.ord-q.ord||p.i-q.i);const N=glyphs.length,ocx=hx,ocy=hy-S*.12,Rx=S*.36,Ry=S*.11;
  // the gold block opens from a thin cursor bar at its left edge, and at the end closes toward its right edge
  const nBox=glyphs.filter(g=>g.box).length,boxAt=.55+nBox*.03+.12,open=easeInOut(clamp((t-boxAt-.1)/.3)),barIn=clamp((t-boxAt)/.06),close=easeInOut(clamp(outK/.35));
  if(barIn>0&&close<1){const pw=boxL.size2*.22,bx=boxL.x0-pw,full=boxL.tw+pw*2,bar=Math.max(2,boxL.size2*.07),l0=bx+(full-bar)*close,r0=bx+bar+(full-bar)*open;c.globalAlpha=barIn;c.fillStyle=gold;c.fillRect(l0,boxL.y-boxL.size2*.56,Math.max(bar,r0-l0),boxL.size2*1.08);c.globalAlpha=1}
  c.textBaseline='middle';c.textAlign='center';
  // a letter's pose: orbiting (th around the halo; behind it when sin(th)<0) or landed; at the end they lift off again and fly out
  const pose=(g,n)=>{const born=.22+n*.012;if(t<born)return null;const th=n/N*Math.PI*2+t*3.4,depth=Math.sin(th),land=easeInOut(clamp((t-(.55+n*.03))/.42)),lift=easeInOut(clamp((outK-.25-(n/N)*.25)/.4)),k=land*(1-lift);
   const fly=lift*lift,ox=ocx+Math.cos(th)*Rx*(1+fly*2.2),oy=ocy+depth*Ry*(1+fly)-fly*S*.15;
   return {x:ox+(g.x-ox)*k,y:oy+(g.y-oy)*k,depth:depth*(1-k),turn:Math.abs(Math.sin(th))*(1-k)+k,sc:(.6+.24*(depth+1))*(1-k)+k,rot:(Math.cos(th)*.5)*(1-k),a:clamp((t-born)/.15)*((.5+.5*(depth+1)/2)*(1-k)+k)*(1-clamp((lift-.7)/.3))}};
  const P2=glyphs.map(pose),drawG=(g,q)=>{c.save();c.globalAlpha*=q.a;c.font=g.font;c.translate(q.x,q.y);c.rotate(q.rot);c.scale(q.sc*(.3+.7*q.turn),q.sc);c.fillStyle='#f3efe6';c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=S*.006;c.fillText(g.ch,0,0);c.restore()};
  glyphs.forEach((g,n)=>{const q=P2[n];if(q&&q.depth<0)drawG(g,q)});// behind the halo
  const ghosts=HS.tilt>.05?[.035,.07].map(d=>haloPose(HS.tx,HS.ty,t-d,D,info.time-d,S)):null;
  drawHalo(c,HS,'all',info.time,S,ghosts);
  glyphs.forEach((g,n)=>{const q=P2[n];if(q&&q.depth>=0)drawG(g,q)});// in front of it
  c.restore();return}
 if(e.kind==='pcollage'){collage(c,e,t,info,{w,h,S,D,seed,gold});return}
 if(e.kind==='pintro'){// the video starts under dark paper: a crease, a jolt, then a ragged hole tears open from the middle and races
  // out past the corners, its fibrous rim catching the light and shards flying off it; a typed archive label sits on the paper until it goes
  const p=clamp((t-.1)/(D-.1)),k=p*p*(3-2*p),diag=Math.hypot(w,h)*.62,R=k*diag*1.15,cx=w/2+Math.sin(seed)*S*.03,cy=h*.44,jolt=t<.12?Math.sin(t*90)*S*.006*(1-t/.12):0;if(R>diag*1.12)return;
  const N=56,pts=[];let sd=seed*31+5;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};for(let i=0;i<N;i++){const a=i/N*Math.PI*2,r=R*(.78+.3*Math.sin(a*3+seed)*.5+rnd()*.28);pts.push([cx+Math.cos(a)*r*.82,cy+Math.sin(a)*r*1.05])}
  c.save();c.translate(jolt,0);c.beginPath();c.rect(-S*.05,-S*.05,w+S*.1,h+S*.1);if(R>0){c.moveTo(pts[0][0],pts[0][1]);for(let i=N-1;i>=0;i--)c.lineTo(pts[i][0],pts[i][1]);c.closePath()}
  c.save();c.clip('evenodd');livingPaper(c,w,h,28);drawPaperDust(c,w,S,()=>h,info.time,seed+3,1);
  // the typed label and a faint crease that the tear follows
  const la=1-clamp(p*3);if(la>0){c.globalAlpha=la;c.fillStyle='#e9e4d8';c.font=`500 ${Math.round(S*.034)}px ${FONT_STACK.mono}`;c.textAlign='left';c.textBaseline='top';const lab='ARCHIVE  N° 0'+(1+seed%9);c.fillText(lab.slice(0,Math.ceil(lab.length*clamp(t/.25))),w*.07,h*.06);c.globalAlpha=1}
  c.restore();
  if(R>0){// the rim: a light fibrous fringe just outside the hole, with a shadow inside it
   c.save();c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.shadowColor='rgba(0,0,0,.6)';c.shadowBlur=S*.03;c.strokeStyle='rgba(232,228,218,.92)';c.lineWidth=S*.012;c.lineJoin='round';c.stroke();c.shadowColor='transparent';
   c.strokeStyle='rgba(255,255,255,.5)';c.lineWidth=Math.max(1,S*.003);c.beginPath();pts.forEach(([x,y],i)=>{const o=1+.035*Math.sin(i*2.7);const X=cx+(x-cx)*o,Y=cy+(y-cy)*o;i?c.lineTo(X,Y):c.moveTo(X,Y)});c.closePath();c.stroke();c.restore();
   // shards thrown off the rim
   for(let i=0;i<26;i++){const a=rnd()*Math.PI*2,b0=.1+rnd()*.25,l=t-b0;if(l<0||l>.6)continue;const r0=R*.9+l*S*(.4+rnd()*.6),x=cx+Math.cos(a)*r0*.82,y=cy+Math.sin(a)*r0*1.05+S*.4*l*l,sz=S*(.006+rnd()*.016);
    c.save();c.globalAlpha=1-l/.6;c.translate(x,y);c.rotate(l*9+a);c.fillStyle=rnd()<.3?'#e9e5da':'#262626';c.beginPath();c.moveTo(-sz,-sz*.4);c.lineTo(sz*.8,-sz*.7);c.lineTo(sz,sz*.5);c.lineTo(-sz*.5,sz*.8);c.closePath();c.fill();c.restore()}}
  c.restore();return}
 if(e.kind==='pend'){// the bookend: a ragged hole of video closes in as the dark paper tears shut from every side (shards flying inward);
  // then the title is set once more in serif with the halo over it, a gold rule draws under it and "END OF FILE" types itself
  const p=clamp(t/.8),k=1-p*p*(3-2*p),diag=Math.hypot(w,h)*.62,R=k*diag*1.15,cx=w/2,cy=h*.44;
  const N=56,pts=[];let sd=seed*37+11;const rr2=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};for(let i=0;i<N;i++){const a=i/N*Math.PI*2,r=R*(.78+.15*Math.sin(a*3+seed)+rr2()*.28);pts.push([cx+Math.cos(a)*r*.82,cy+Math.sin(a)*r*1.05])}
  c.save();c.beginPath();c.rect(-S*.05,-S*.05,w+S*.1,h+S*.1);if(R>1){c.moveTo(pts[0][0],pts[0][1]);for(let i=N-1;i>=0;i--)c.lineTo(pts[i][0],pts[i][1]);c.closePath()}
  c.save();c.clip('evenodd');livingPaper(c,w,h,28);drawPaperDust(c,w,S,()=>h,info.time,seed+5,1);c.restore();
  if(R>1){c.save();c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.shadowColor='rgba(0,0,0,.6)';c.shadowBlur=S*.03;c.strokeStyle='rgba(232,228,218,.92)';c.lineWidth=S*.012;c.lineJoin='round';c.stroke();c.restore();
   for(let i=0;i<22;i++){const a=rr2()*Math.PI*2,b0=rr2()*.5,l=t-b0;if(l<0||l>.45)continue;const r0=R+(.45-l)*S*.5,x=cx+Math.cos(a)*r0*.82,y=cy+Math.sin(a)*r0*1.05,sz=S*(.006+rr2()*.014);
    c.save();c.globalAlpha=Math.min(1,l*6);c.translate(x,y);c.rotate(l*8+a);c.fillStyle=rr2()<.3?'#e9e5da':'#262626';c.fillRect(-sz,-sz*.5,sz*2,sz);c.restore()}}
  // the closing card
  const q=t-.75;if(q>0){const title=String(e.text||'').toUpperCase().trim(),fs=S*.1;c.textAlign='center';c.textBaseline='middle';
   if(title){let f=fs;c.font=`800 ${Math.round(f)}px ${FONT_STACK.serif}`;let tw=c.measureText(title).width;if(tw>w*.8){f*=w*.8/tw;c.font=`800 ${Math.round(f)}px ${FONT_STACK.serif}`;tw=c.measureText(title).width}
    const chars=[...title];let x=w/2-tw/2;chars.forEach((ch,i)=>{const cw2=c.measureText(ch).width,lk=easeBack(clamp((q-i*.025)/.3));if(lk>0){c.save();c.globalAlpha=clamp(lk*2);c.translate(x+cw2/2,h*.45+(1-lk)*-S*.06);c.scale(lk,lk);c.fillStyle='#f3efe6';c.fillText(ch,0,0);c.restore()}x+=cw2});
    const pose=haloPose(w/2,h*.45-f*.95,q+.3,1e3,info.time,S);pose.rx*=.7;pose.ry*=.7;drawHalo(c,pose,'all',info.time,S)}
   const rk=easeInOut(clamp((q-.25)/.35));if(rk>0){c.fillStyle=gold;const rw=w*.34;c.fillRect(w/2-rw/2,h*.45+fs*.75,rw*rk,Math.max(2,S*.006))}
   const lab='— END OF FILE —',n=Math.floor(lab.length*clamp((q-.4)/.4));if(n>0){c.font=`500 ${Math.round(S*.036)}px ${FONT_STACK.mono}`;c.fillStyle='#e9e4d8';c.fillText(lab.slice(0,n),w/2,h*.45+fs*1.35)}}
  c.restore();return}
 if(e.kind==='pstamp'){// a rubber stamp slams a figure onto the frame: it drops from above the lens, hits with a jolt, a dust ring and ink
  // flecks, sits slightly crooked with worn ink, then lifts away
  const txt=String(e.text||'').toUpperCase().slice(0,16);if(!txt)return;const k=clamp(t/.16),hit=t-.16,outK=easeInOut(clamp((t-(D-.32))/.32)),ink='#c8402e';
  let fs=S*.19;c.font=`800 ${Math.round(fs)}px ${FONT_STACK.serif}`;let tw=c.measureText(txt).width;if(tw>w*.6){fs*=w*.6/tw;c.font=`800 ${Math.round(fs)}px ${FONT_STACK.serif}`;tw=c.measureText(txt).width}
  const bw=tw+fs*.9,bh=fs*1.5,cx=w*.56,cy=h*.5,rot=-.13+(rnd(3)-.5)*.06;
  const sc=k<1?2.6-1.6*k*k:1+(hit<.3?Math.sin(hit*44)*.035*(1-hit/.3):0)+outK*.25;
  c.save();c.globalAlpha*=(k<1?.25+.75*k:1)*(1-outK);c.translate(cx,cy-outK*S*.08);c.rotate(rot);c.scale(sc,sc);
  if(k<1){c.shadowColor='rgba(0,0,0,.5)';c.shadowBlur=S*.06*(1-k);c.shadowOffsetY=S*.06*(1-k)}
  // a cream chip of paper under the ink, torn at the edges
  const chip=tornRect(bw*1.16,bh*1.3,0,fs*.05,seed+17).map(([x,y])=>[x-bw*.58,y-bh*.65]);c.beginPath();chip.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fillStyle='rgba(240,235,224,.94)';c.fill();c.shadowColor='transparent';
  c.strokeStyle=ink;c.lineWidth=fs*.085;c.strokeRect(-bw/2,-bh/2,bw,bh);c.lineWidth=fs*.03;c.strokeRect(-bw/2+fs*.15,-bh/2+fs*.15,bw-fs*.3,bh-fs*.3);
  c.fillStyle=ink;c.textAlign='center';c.textBaseline='middle';c.fillText(txt,0,fs*.05);
  // worn ink: specks of paper showing through
  c.fillStyle='rgba(240,235,224,.9)';for(let i=0;i<46;i++){const x=(rnd(i+seed)-.5)*bw,y=(rnd(i+70+seed)-.5)*bh,r=fs*(.008+rnd(i+140)*.03);c.beginPath();c.arc(x,y,r,0,7);c.fill()}
  c.restore();
  if(hit>0&&hit<.45){const q=hit/.45;c.save();c.globalAlpha*=(1-q)*.8;c.strokeStyle='rgba(240,235,224,.8)';c.lineWidth=S*.006*(1-q);c.beginPath();c.ellipse(cx,cy+bh*.3,bw*(.6+q*.5),bh*(.45+q*.4),rot,0,7);c.stroke();
   c.fillStyle=ink;for(let i=0;i<10;i++){const a=rnd(i+300)*Math.PI*2,r=bw*(.55+q*(.3+rnd(i+310)*.4));c.beginPath();c.arc(cx+Math.cos(a)*r,cy+Math.sin(a)*r*.6,S*(.003+rnd(i+320)*.006),0,7);c.fill()}c.restore()}
  return}
 if(e.kind==='pnote'){// a newspaper clipping slides in with the stressed statement set in serif; a gold highlighter sweeps the key word
  const txt=String(e.text||'').trim();if(!txt)return;const key=String(e.items?.[0]||'').toLowerCase().replace(/[^\p{L}\p{N}'’-]/gu,''),inK=easeBack(clamp(t/.42)),outK=clamp((t-(D-.38))/.38),oe=outK*outK;
  const fs=S*.07,lh=fs*1.22,maxW=w*.72,serif=FONT_STACK.serif;c.save();c.font=`700 ${Math.round(fs)}px ${serif}`;const words=txt.split(/\s+/),lines=[[]];let lw=0;const sp=c.measureText(' ').width;
  for(const x of words){const ww=c.measureText(x).width;if(lines.at(-1).length&&lw+sp+ww>maxW){lines.push([]);lw=0}lines.at(-1).push(x);lw+=(lines.at(-1).length>1?sp:0)+ww}
  const widths=lines.map(L=>c.measureText(L.join(' ')).width),cwid=Math.max(...widths)+fs*1.4,chh=lines.length*lh+fs*1.5,cx=w/2+(1-inK)*-w*.9+oe*w*1.1,cy=h*.53,rot=-.035+(1-inK)*-.25+oe*.2;
  c.translate(cx,cy);c.rotate(rot);
  const edge=tornRect(cwid,chh,0,fs*.08,seed+29).map(([x,y])=>[x-cwid/2,y-chh/2]),path=()=>{c.beginPath();edge.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath()};
  path();c.shadowColor='rgba(0,0,0,.5)';c.shadowBlur=S*.03;c.shadowOffsetY=S*.012;c.fillStyle='#ece7da';c.fill();c.shadowColor='transparent';
  c.save();path();c.clip();c.globalAlpha=.12;const np=newsprint('#000');c.drawImage(np,-cwid/2,-chh/2,Math.max(cwid,chh),Math.max(cwid,chh));c.globalAlpha=.3;c.globalCompositeOperation='multiply';c.drawImage(paperTexture(Math.round(cwid),Math.round(chh),205),-cwid/2,-chh/2,cwid,chh);c.restore();
  c.textBaseline='middle';c.textAlign='left';const y0=-chh/2+fs*.75+lh/2;
  lines.forEach((L,li)=>{let x=-widths[li]/2;const y=y0+li*lh;L.forEach(wd=>{const ww=c.measureText(wd).width,isK=key&&wd.toLowerCase().replace(/[^\p{L}\p{N}'’-]/gu,'')===key;
    if(isK){const hk=easeOut(clamp((t-.5)/.3));if(hk>0){c.save();c.globalAlpha=.85;c.fillStyle=gold;c.beginPath();const pd=fs*.12;c.moveTo(x-pd,y-fs*.42);c.lineTo(x-pd+(ww+pd*2)*hk,y-fs*.46);c.lineTo(x-pd+(ww+pd*2)*hk,y+fs*.42);c.lineTo(x-pd,y+fs*.46);c.closePath();c.fill();c.restore()}}
    c.fillStyle='#141414';c.fillText(wd,x,y+fs*.03);x+=ww+sp})});
  // a strip of tape holding it
  c.save();c.translate(0,-chh/2);c.rotate(.04);c.fillStyle='rgba(222,212,184,.8)';c.fillRect(-fs*1.6,-fs*.32,fs*3.2,fs*.64);c.restore();
  c.restore();return}
 if(e.kind==='pstrips'){// white paper strips with typewriter words, each pops in when said and types itself; they stack beside the speaker
  const items=(e.items||[]).slice(0,4);if(!items.length)return;const OUT=.3,outK=clamp((t-(D-OUT))/OUT),fs=S*.052,mono=FONT_STACK.mono;
  c.save();c.font=`500 ${Math.round(fs)}px ${mono}`;c.textBaseline='middle';c.textAlign='left';
  items.forEach((it,i)=>{const at=Math.max(+(e.beats?.[i])||0,i*.25),l=t-at;if(l<0)return;const txt=String(it),tw=c.measureText(txt).width,pw=fs*.32,bw=tw+pw*2,bh=fs*1.25,
    x=w*.94-bw-(i%2?fs*1.6:0)+(rnd(i)-.5)*fs*.8,y=h*.2+i*fs*2.05,dk=easeOut(clamp(l/.16)),rot=((i%2?1:-1)*.03+(rnd(i+9)-.5)*.03)+(1-dk)*(i%2?.3:-.3),ty=clamp((l-.08)/Math.max(.25,txt.length*.045));
   // each strip slaps down: it arrives big and tilted with a lifted shadow, lands flat, then types itself out
   c.save();c.globalAlpha*=clamp(l/.06)*(1-outK);c.translate(x+bw/2+outK*w*.3,y);c.rotate(rot+outK*.2);c.scale(1+(1-dk)*.5,1+(1-dk)*.5);
   c.shadowColor='rgba(0,0,0,.45)';c.shadowBlur=fs*(.3+(1-dk)*1.2);c.shadowOffsetY=fs*(.08+(1-dk)*.6);c.fillStyle='#f7f5ef';c.beginPath();
   // slightly uneven cut edges
   c.moveTo(-bw/2,-bh/2+rnd(i+1)*2);c.lineTo(bw/2,-bh/2+rnd(i+2)*2);c.lineTo(bw/2-rnd(i+3)*2,bh/2);c.lineTo(-bw/2+rnd(i+4)*2,bh/2-rnd(i+5)*2);c.closePath();c.fill();c.shadowColor='transparent';
   c.fillStyle='#141414';typeLetters(c,txt,-bw/2+pw,fs*.04,ty);if(ty<1&&Math.floor(info.time*6)%2===0){c.font=`500 ${Math.round(fs)}px ${mono}`;const cxp=-bw/2+pw+c.measureText(txt.slice(0,Math.floor(txt.length*ty))).width;c.fillRect(cxp+1,-fs*.4,fs*.08,fs*.8)}c.restore()});
  c.restore();return}
 if(e.kind==='pdoodle'){// a white question mark drawn by hand, with the question's key words typed beside it
  const OUT=.35,outK=clamp((t-(D-OUT))/OUT),k=clamp((t-.05)/.6),cx=w*.76,cy=h*.2,sz=S*.17,wob=n=>(rnd(n)-.5)*sz*.04;
  // the hook: from the left, clockwise over the top and round to just below the centre, then the stem straight down
  const pts=[],r=sz*.28,ay=cy-sz*.25;for(let i=0;i<=20;i++){const a=Math.PI*1.08+i/20*Math.PI*1.4;pts.push([cx+Math.cos(a)*r+wob(i),ay+Math.sin(a)*r+wob(i+40)])}
  pts.push([cx+wob(70),cy+sz*.1]);pts.push([cx+wob(71),cy+sz*.22]);
  let L=0;for(let i=1;i<pts.length;i++)L+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);
  c.save();c.globalAlpha*=1-outK;c.strokeStyle='#fbfaf6';c.lineWidth=S*.013;c.lineCap='round';c.lineJoin='round';c.shadowColor='rgba(0,0,0,.6)';c.shadowBlur=S*.014;
  c.setLineDash([L,L]);c.lineDashOffset=L*(1-ease(k));c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();c.setLineDash([]);
  if(k>=1){const dk=easeBack(clamp((t-.68)/.15));c.fillStyle='#fbfaf6';c.beginPath();c.arc(cx,cy+sz*.38,S*.014*dk,0,7);c.fill()}
  const fs=S*.04;c.font=`500 ${Math.round(fs)}px ${FONT_STACK.mono}`;c.fillStyle='#f3f1ea';c.textBaseline='middle';c.textAlign='left';
  (e.items||[]).slice(0,2).forEach((it,i)=>{const st=.3+i*.35;if(t<st)return;const txt=String(it),tw=c.measureText(txt).width;const x=i?cx-sz*.2:cx-sz*.45-tw,y=i?cy+sz*.75:cy-sz*.05;
   typeLetters(c,txt,x,y,clamp((t-st)/Math.max(.25,txt.length*.05)),fs*.12)});
  c.restore();return}
 if(e.kind==='poutline'){// a white hand-drawn outline traced around the speaker (needs the person cutout); it boils like a drawn line
  const cut=info.cut;if(!cut)return;const k=easeOut(clamp(t/.25))*(1-clamp((t-(D-.35))/.35));if(k<=0)return;
  const W2=cut.width,H2=cut.height;let ring=info.__ring;if(!ring||ring.width!==W2||ring.height!==H2){ring=document.createElement('canvas');ring.width=W2;ring.height=H2;info.__ring=ring}
  const r=ring.getContext('2d'),R2=Math.max(2,W2*.009),boil=Math.floor(info.time*8);r.clearRect(0,0,W2,H2);r.globalCompositeOperation='source-over';
  for(let i=0;i<12;i++){const a=i/12*Math.PI*2,j=1+((Math.sin(boil*3.1+i)*.5+.5)*.35);r.drawImage(cut,Math.cos(a)*R2*j,Math.sin(a)*R2*j)}
  r.globalCompositeOperation='destination-out';r.drawImage(cut,0,0);r.globalCompositeOperation='source-in';r.fillStyle='#ffffff';r.fillRect(0,0,W2,H2);r.globalCompositeOperation='source-over';
  c.save();c.globalAlpha*=k;c.shadowColor='rgba(255,255,255,.6)';c.shadowBlur=S*.012;c.drawImage(ring,0,0,w,h);
  // a gold echo of the line, offset and lagging a beat behind
  c.globalAlpha*=.55;c.shadowColor='transparent';c.globalCompositeOperation='source-over';const ek=easeOut(clamp((t-.12)/.3));if(ek>0){c.save();c.globalAlpha*=ek;c.translate(S*.012,S*.008);r.globalCompositeOperation='source-in';r.fillStyle=gold;r.fillRect(0,0,W2,H2);c.drawImage(ring,0,0,w,h);c.restore()}c.restore();
  // three hand-drawn emphasis marks spring out beside the head
  const hd=headTop(info);if(hd){const mk=easeOut(clamp((t-.15)/.25))*(1-clamp((t-(D-.35))/.35)),jit=Math.floor(info.time*8);c.save();c.strokeStyle='#ffffff';c.lineCap='round';c.lineWidth=S*.008;c.shadowColor='rgba(255,255,255,.5)';c.shadowBlur=S*.008;
   [-1,1].forEach(sd=>{for(let i=0;i<3;i++){const a=(-Math.PI/2)+sd*(.55+i*.33),r0=S*.13,r1=r0+S*.06*mk,j=(rnd(jit+i+sd*5)-.5)*S*.004;c.beginPath();c.moveTo(hd.x+Math.cos(a)*r0+j,hd.y+S*.07+Math.sin(a)*r0);c.lineTo(hd.x+Math.cos(a)*r1,hd.y+S*.07+Math.sin(a)*r1+j);c.globalAlpha=mk;c.stroke()}});c.restore()}
  return}
 if(e.kind==='ptear'){// crumpled paper bursts in from the left: sheets unfold and spin as they fly in until they cover the frame, then carry on off to the right
  const T=clamp(t/D),N=8,big=Math.max(w,h);c.save();
  const cover=clamp((T-.38)/.1)*(1-clamp((T-.62)/.1));if(cover>0){c.globalAlpha=cover;livingPaper(c,w,h,22);c.globalAlpha=1}
  for(let j=0;j<N;j++){const a0=j*.045,p=clamp((T-a0)/.42),q=clamp((T-.6-j*.025)/.34);if(p<=0||q>=1)continue;const pe=1-Math.pow(1-p,3),qe=q*q;
   const sx=-w*(.25+rnd(j)*.3),sy=h*(.15+rnd(j+20)*.7),ex=w*(.12+((j*.37)%1)*.76),ey=h*((j+.5)/N)+(rnd(j+40)-.5)*h*.08;
   const x=sx+(ex-sx)*pe+qe*w*1.5,y=sy+(ey-sy)*pe-qe*h*.1*(rnd(j+60)-.5),R=big*(.1+.22*pe)*(1+.2*rnd(j+80)),rot=(rnd(j+5)-.5)*2.4*(1-pe)+(rnd(j+7)-.5)*.5+qe*(rnd(j+9)-.5)*1.5;
   c.save();c.translate(x,y);c.rotate(rot);c.scale(1,.75+.25*pe);drawCrumple(c,R,seed+j*31,j%4===2);c.restore()}
  c.restore();return}
}
let introCover={at:-1,k:0};// how much of the frame the intro's white wipe covers right now (captions fade under it)
R.scene=function(c,e,lt,info){if(e.off)return;const {w,h}=info,P=THEME_PAL(e.theme),D=e.duration,t=lt;
 if(GLOW_SCENES.has(e.kind))return drawGlow(c,e,t,info);
 if(STREET_SCENES.has(e.kind))return drawStreet(c,e,t,info);
 if(PAPER_SCENES.has(e.kind))return drawPaper(c,e,t,info,P);
 if(e.kind==='intro'){introCover={at:info.time,k:0};// opening: a tight violet duotone of the speaker with white light sweeps, a curved white wipe with a lavender ring,
  // then a cut to full colour that eases out from a close zoom with motion blur. Captions keep playing on top.
  const k=Math.max(D,1.25)/1.25,T=t/k,src=info.src&&info.geom?info.src:null,cx=w*.5,cy=h*.46,deep=P.violetDeep||'#6d28d9';if(T>=1.25)return;
  const vid=(z,al=1)=>{if(!src)return;c.save();c.globalAlpha*=al;c.translate(cx,cy);c.scale(z,z);c.translate(-cx,-cy);try{drawGeom(c,src,info.geom)}catch{}c.restore()};
  const band=(y0,y1,tilt,al,soft)=>{c.save();c.globalAlpha*=al;const g=c.createLinearGradient(0,y0,0,y1);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(soft,'rgba(255,255,255,1)');g.addColorStop(1,'rgba(255,255,255,1)');
   c.fillStyle=g;c.beginPath();c.moveTo(-w*.1,y0+tilt);c.quadraticCurveTo(w*.5,y0-tilt*.6,w*1.1,y0-tilt);c.lineTo(w*1.1,y1+h);c.lineTo(-w*.1,y1+h);c.closePath();c.fill();
   const e2=c.createLinearGradient(0,y0-h*.04,0,y0+h*.06);e2.addColorStop(0,'rgba(139,92,246,0)');e2.addColorStop(.5,'rgba(167,139,250,.75)');e2.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=e2;c.fillRect(-w*.1,y0-tilt-h*.05,w*1.2,h*.14);c.restore()};
  c.save();
  if(T<.47){// phase A: tight violet duotone
   const z=2.25-.35*clamp(T/.47);
   if(src){vid(z);c.globalCompositeOperation='color';c.fillStyle=deep;c.fillRect(0,0,w,h);c.globalCompositeOperation='multiply';c.fillStyle='rgba(124,58,237,.55)';c.fillRect(0,0,w,h);c.globalCompositeOperation='screen';c.fillStyle='rgba(109,40,217,.55)';c.fillRect(0,0,w,h);c.globalCompositeOperation='source-over'}
   else{const g=c.createLinearGradient(0,0,w,h);g.addColorStop(0,deep);g.addColorStop(1,P.violet);c.fillStyle=g;c.fillRect(0,0,w,h)}
   // a soft white light at the bottom edge at the very start
   if(T<.1)band(h*.92,h*1.05,-h*.05,1-T/.1,.6);
   // a diagonal flash across the frame
   if(T>.05&&T<.15){const f=(T-.05)/.1;c.save();c.globalAlpha*=Math.sin(f*Math.PI);c.translate(w*(-.3+f*1.6),h*.5);c.rotate(-.42);const g=c.createLinearGradient(-w*.45,0,w*.45,0);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(.35,'rgba(237,233,254,.85)');g.addColorStop(.5,'#ffffff');g.addColorStop(.65,'rgba(237,233,254,.85)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(-w*.45,-h,w*.9,h*2);c.restore()}
   // a glowing curved band rises from the bottom and sinks back
   if(T>.16&&T<.3){const f=(T-.16)/.14;band(h*(1.02-.2*Math.sin(f*Math.PI)),h*1.1,h*.05,.95,.45)}
   // the curved white wipe takes the whole frame
   if(T>.3){const f=easeInOut(clamp((T-.3)/.14));introCover.k=clamp((f-.55)/.4);band(h*(1.08-1.3*f),h*1.2,h*.08*(1-f),1,.25)}
  }else{// phase B: full colour, easing out of a close zoom with a fading motion blur
   const f=clamp((T-.47)/.78),zk=1-Math.pow(1-f,3),z=1.45-.45*zk,blur=1-clamp(f/.55);
   if(src){c.fillStyle='#000';c.fillRect(0,0,w,h);if(blur>0){for(let g=3;g>=1;g--)vid(z*(1+.035*g*blur),.22*blur);vid(z,1-.35*blur)}else vid(z)}
   // the white hold with a lavender ring, dissolving into the picture
   const wk=1-clamp((T-.47)/.12);introCover.k=wk;if(wk>0){c.save();c.globalAlpha*=wk;c.fillStyle='#fff';c.fillRect(0,0,w,h);
    c.translate(w*.78,h*.93);c.scale(1,.34);c.lineWidth=w*.07;const rg=c.createLinearGradient(-w*.5,0,w*.5,0);rg.addColorStop(0,'rgba(196,181,253,0)');rg.addColorStop(.4,'rgba(167,139,250,.85)');rg.addColorStop(1,'rgba(221,214,254,.4)');c.strokeStyle=rg;c.shadowColor=P.violet;c.shadowBlur=w*.08;c.beginPath();c.arc(0,0,w*.42,0,7);c.stroke();c.restore()}
   if(!src&&wk<=0){c.restore();return}
  }
  c.restore();return}
 if(e.kind==='outro'){introCover={at:info.time,k:0};// closing: a curved white wipe with a lavender ring covers the last moment, it opens on a tight violet duotone
  // of the speaker that keeps pushing in, light sweeps cross it, and a soft white glow rises to finish
  const k=D/1.25,T=t/k,src=info.src&&info.geom?info.src:null,cx=w*.5,cy=h*.46,deep=P.violetDeep||'#6d28d9';if(T>=1.25)return;
  const vid=z=>{if(!src)return;c.save();c.translate(cx,cy);c.scale(z,z);c.translate(-cx,-cy);try{drawGeom(c,src,info.geom)}catch{}c.restore()};
  const band=(y0,y1,tilt,al,soft)=>{c.save();c.globalAlpha*=al;const g=c.createLinearGradient(0,y0,0,y1);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(soft,'rgba(255,255,255,1)');g.addColorStop(1,'rgba(255,255,255,1)');
   c.fillStyle=g;c.beginPath();c.moveTo(-w*.1,y0+tilt);c.quadraticCurveTo(w*.5,y0-tilt*.6,w*1.1,y0-tilt);c.lineTo(w*1.1,y1+h);c.lineTo(-w*.1,y1+h);c.closePath();c.fill();
   const e2=c.createLinearGradient(0,y0-h*.04,0,y0+h*.06);e2.addColorStop(0,'rgba(139,92,246,0)');e2.addColorStop(.5,'rgba(167,139,250,.75)');e2.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=e2;c.fillRect(-w*.1,y0-tilt-h*.05,w*1.2,h*.14);c.restore()};
  const ring=al=>{c.save();c.globalAlpha*=al;c.translate(w*.78,h*.93);c.scale(1,.34);c.lineWidth=w*.07;const rg=c.createLinearGradient(-w*.5,0,w*.5,0);rg.addColorStop(0,'rgba(196,181,253,0)');rg.addColorStop(.4,'rgba(167,139,250,.85)');rg.addColorStop(1,'rgba(221,214,254,.4)');c.strokeStyle=rg;c.shadowColor=P.violet;c.shadowBlur=w*.08;c.beginPath();c.arc(0,0,w*.42,0,7);c.stroke();c.restore()};
  c.save();
  if(T<.36){// the wipe rises over whatever is on screen
   const f=easeInOut(clamp(T/.3));band(h*(1.08-1.3*f),h*1.2,h*.08*(1-f),1,.25);introCover.k=clamp((f-.55)/.4);if(T>.26)ring(clamp((T-.26)/.08))}
  else{// tight violet duotone, pushing in
   const f=clamp((T-.36)/.89),z=1.5+.8*easeInOut(f);
   if(src){c.fillStyle='#000';c.fillRect(0,0,w,h);vid(z);c.globalCompositeOperation='color';c.fillStyle=deep;c.fillRect(0,0,w,h);c.globalCompositeOperation='multiply';c.fillStyle='rgba(124,58,237,.55)';c.fillRect(0,0,w,h);c.globalCompositeOperation='screen';c.fillStyle='rgba(109,40,217,.55)';c.fillRect(0,0,w,h);c.globalCompositeOperation='source-over'}
   else{const g=c.createLinearGradient(0,0,w,h);g.addColorStop(0,deep);g.addColorStop(1,P.violet);c.fillStyle=g;c.fillRect(0,0,w,h)}
   // the white hold dissolving into the violet
   const wk=1-clamp((T-.36)/.12);introCover.k=wk;if(wk>0){c.save();c.globalAlpha*=wk;c.fillStyle='#fff';c.fillRect(0,0,w,h);c.restore();ring(wk)}
   // a diagonal flash, a glowing band, then the closing light from the bottom
   if(T>.6&&T<.72){const q=(T-.6)/.12;c.save();c.globalAlpha*=Math.sin(q*Math.PI);c.translate(w*(1.3-q*1.6),h*.5);c.rotate(.42);const g=c.createLinearGradient(-w*.45,0,w*.45,0);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(.35,'rgba(237,233,254,.85)');g.addColorStop(.5,'#ffffff');g.addColorStop(.65,'rgba(237,233,254,.85)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(-w*.45,-h,w*.9,h*2);c.restore()}
   if(T>.8&&T<.98){const q=(T-.8)/.18;band(h*(1.02-.2*Math.sin(q*Math.PI)),h*1.1,h*.05,.9,.45)}
   if(T>1.02){const q=ease(clamp((T-1.02)/.23));band(h*(1.05-.35*q),h*1.15,-h*.05,q,.6)}
  }
  c.restore();return}
 if(e.kind==='line'){const fade=Math.min(clamp(t/.18),clamp((D-t)/.18));if(fade<=0)return;const cap=info.template.elements.find(x=>x.type==='captions'),y=h*((posY(cap)??.5)+.075),x0=w*.2,x1=w*.8,p=easeInOut(clamp((t-.15)/(D-.4))),xd=x0+(x1-x0)*p;
  c.save();c.globalAlpha=fade;c.lineCap='round';c.lineWidth=Math.max(1.5,w*.004);c.strokeStyle='rgba(255,255,255,.55)';c.beginPath();c.moveTo(x0,y);c.lineTo(x1,y);c.stroke();
  const gr=c.createLinearGradient(x0,0,xd,0);gr.addColorStop(0,P.violetDeep);gr.addColorStop(1,P.lilac);c.strokeStyle=gr;c.lineWidth=Math.max(2,w*.006);c.beginPath();c.moveTo(x0,y);c.lineTo(xd,y);c.stroke();
  c.shadowColor=P.violet;c.shadowBlur=w*.03;c.fillStyle='#ffffff';c.beginPath();c.arc(xd,y,w*.017,0,7);c.fill();c.shadowBlur=0;c.lineWidth=Math.max(1,w*.003);c.strokeStyle=P.lilac;c.beginPath();c.arc(xd,y,w*.026,0,7);c.stroke();c.restore();return}
 if(!COVER_SCENES.has(e.kind))return drawScene2(c,e,t,info,P);
 // player/search: full frame → card on paper → (optional) thin strip with the follow-up line → portrait from the right → full frame
 const IN=.45,OUT=.6,hasSub=!!e.sub&&D>3,stripAt=hasSub?D-OUT-1.25:Infinity,stripEnd=stripAt+.32;
 const card={x:w*.07,y:h*.28,w:w*.86,h:h*.4},full={x:0,y:0,w,h},strip={x:w*.07,y:h*.5-h*.006,w:w*.86,h:h*.012},portrait={x:w*.3,y:h*.2,w:w*.4,h:h*.56};
 const lerpR=(A,B,k)=>({x:A.x+(B.x-A.x)*k,y:A.y+(B.y-A.y)*k,w:A.w+(B.w-A.w)*k,h:A.h+(B.h-A.h)*k});
 let paper=1,rect=card,rad=w*.035,show=true;
 if(t<IN){const k=easeInOut(t/IN);paper=k;rect=lerpR(full,card,k);rad=w*.035*k}
 else if(t>=stripAt&&t<stripEnd){rect=lerpR(card,strip,easeInOut((t-stripAt)/(stripEnd-stripAt)));rad=Math.min(w*.035,rect.h/2)}
 else if(t>=stripEnd&&t<D-OUT){rect=strip;rad=strip.h/2}
 else if(t>=D-OUT){const k=(t-(D-OUT))/OUT;if(k<.5){const q=easeInOut(k/.5);rect={...portrait,x:portrait.x+(w*1.05-portrait.x)*(1-q)};rad=w*.05;show=true}else{const q=easeInOut((k-.5)/.5);rect=lerpR(portrait,full,q);rad=w*.05*(1-q);paper=1-q}}
 c.save();c.globalAlpha=paper;c.fillStyle=P.paper;c.fillRect(0,0,w,h);
 // soft lavender corner shapes on the paper
 c.globalAlpha=paper*.55;c.fillStyle=P.lilac;c.beginPath();c.ellipse(w*1.02,h*.02,w*.42,h*.16,0,0,7);c.fill();c.globalAlpha=paper*.35;c.beginPath();c.ellipse(-w*.05,h*1.0,w*.4,h*.14,0,0,7);c.fill();c.restore();
 if(show&&rect.h>1){c.save();c.shadowColor='rgba(40,20,90,.28)';c.shadowBlur=w*.05;c.shadowOffsetY=w*.015;c.fillStyle='#fff';rr(c,rect.x,rect.y,rect.w,rect.h,rad);c.fill();c.restore();
  if(rect.h>h*.03)drawPresenter(c,info,rect.x,rect.y,rect.w,rect.h,rad);else{c.save();const gr=c.createLinearGradient(rect.x,0,rect.x+rect.w,0);gr.addColorStop(0,P.violetDeep);gr.addColorStop(1,P.lilac);c.fillStyle=gr;rr(c,rect.x,rect.y,rect.w,rect.h,rad);c.fill();c.restore()}}
 const labelA=t<IN?0:Math.min(ease((t-IN)/.3),t<stripAt?1:1-clamp((t-stripAt)/.15),1-clamp((t-(D-OUT))/.18));
 if(e.kind==='search'&&labelA>0){const by=card.y-h*.085,bh=h*.058;c.save();c.globalAlpha=labelA;c.fillStyle='#fff';c.shadowColor='rgba(40,20,90,.18)';c.shadowBlur=w*.04;rr(c,card.x,by,card.w,bh,bh/2);c.fill();c.shadowBlur=0;c.lineWidth=Math.max(1,w*.003);c.strokeStyle=P.lilac;c.stroke();
  const ix=card.x+bh*.55,iy=by+bh/2;c.strokeStyle=P.violet;c.lineWidth=Math.max(1.5,w*.005);c.beginPath();c.arc(ix,iy-bh*.04,bh*.17,0,7);c.stroke();c.beginPath();c.moveTo(ix+bh*.12,iy+bh*.09);c.lineTo(ix+bh*.25,iy+bh*.22);c.stroke();
  const txt=String(e.text||''),n=Math.ceil(txt.length*clamp((t-IN)/Math.max(.4,txt.length*.06)));c.font=font('sans',bh*.4,{weight:500});c.fillStyle=P.ink;c.textBaseline='middle';c.textAlign='left';c.fillText(txt.slice(0,n)+((t*2|0)%2&&n<txt.length?'|':''),ix+bh*.45,iy);c.restore()}
 else if(labelA>0)sceneLabel(c,e,P,w/2,card.y+card.h+h*.07,w*.062,labelA);
 if(hasSub&&t>=stripAt+.18&&t<D-OUT){const a=Math.min(ease((t-stripAt-.18)/.25),clamp((D-OUT-t)/.15));sceneLabel(c,{text:e.sub,emphasis:[String(e.sub).split(/\s+/).at(-1).toLowerCase().replace(/[^\p{L}\p{N}%'’-]/gu,'')]},P,w/2,h*.5-h*.03,w*.055,a)}
};
const easeInOut=t=>{t=clamp(t);return t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2};
// Captions dragged sideways on the preview store their centre (x, 0–1): the whole caption shifts, in preview and export alike.
{const draw=R.captions;R.captions=function(c,e,lt,info){if(e.off)return;if(info.template?.elements?.some(x=>x.type==='scene'&&!x.off&&CAPTION_QUIET.has(x.kind)&&info.time>=x.start+(x.kind==='emph'?0:.3)&&info.time<x.start+x.duration-(x.kind==='emph'?0:.35)))return;if(e.design==='street')return draw.call(this,c,e,lt,Number.isFinite(e.scale)&&Math.abs(e.scale-1)>1e-3?{...info,capScale:(info.capScale||1)*e.scale}:info);const dx=Number.isFinite(e.x)&&Math.abs(e.x-.5)>1e-3,sc=Number.isFinite(e.scale)&&Math.abs(e.scale-1)>1e-3;if(!dx&&!sc)return draw.call(this,c,e,lt,info);c.save();if(dx)c.translate((e.x-.5)*info.w,0);if(sc){const cx=info.w/2,cy=posY(e)*info.h;c.translate(cx,cy);c.scale(e.scale,e.scale);c.translate(-cx,-cy)}try{return draw.call(this,c,e,lt,info)}finally{c.restore()}}}
/* ---------- Frame composition ---------- */
const BEHIND_OK=new Set(['headline','keyword','glassCard','phoneCard']);
// an intro saved before the full opening existed (0.55s) still plays its whole 1.25s sequence
const spanOf=e=>e.kind==='intro'?Math.max(e.duration,1.25):e.duration;
function active(t,info){return t.elements.filter(e=>info.time>=e.start&&info.time<e.start+spanOf(e))}
const hiddenCache=new Map();
/** Fraction of the element's text band covered by the person; decided once per element so text never flickers between layers. */
function tooHidden(e,cut,info){const key=`${templateRevision}:${e.id}:${e.start}:${e.position}`;if(hiddenCache.has(key))return hiddenCache.get(key);
 const {w,h}=info,cy=h*(posY(e)??.5),half=h*(e.type==='keyword'?.1:e.type==='headline'?.065:.14);
 const y0=Math.max(0,Math.round(cy-half)),bh=Math.max(1,Math.min(h-y0,Math.round(half*2))),x0=Math.round(w*.12),bw=Math.round(w*.76);
 let covered=0,total=0;try{const d=cut.getContext('2d').getImageData(x0,y0,bw,bh).data;for(let i=3;i<d.length;i+=4*7){total++;if(d[i]>110)covered++}}catch{return false}
 const hide=total>0&&covered/total>.5;hiddenCache.set(key,hide);if(hiddenCache.size>200)hiddenCache.delete(hiddenCache.keys().next().value);return hide}
/* Head-aware depth: find where the person's head starts so big text can sit just behind it (the head covers the lower
   part of the letters, the rest stays readable). Low fuel: the cutout is shrunk to a 48-px-wide probe (~4k pixels),
   read at most every half second of timeline time, and the result is eased so the text never jitters. */
let probeCv=null;const headState=new Map();
let lastPersonPeak=1,lastPersonCover=0;// share of the widest row the person covers in the last probe; 1 until we know better
function probeHead(cut,info){
 const PW=48,PH=Math.max(24,Math.round(PW*info.h/info.w));if(!probeCv)probeCv=document.createElement('canvas');if(probeCv.width!==PW||probeCv.height!==PH){probeCv.width=PW;probeCv.height=PH}
 const p=probeCv.getContext('2d',{willReadFrequently:true});p.clearRect(0,0,PW,PH);p.drawImage(cut,0,0,PW,PH);let d;try{d=p.getImageData(0,0,PW,PH).data}catch{return null}
 const x0=Math.round(PW*.2),x1=Math.round(PW*.8),need=Math.max(4,Math.round((x1-x0)*.13));// head-wide, so a raised arm or hat brim doesn't count
 const tx0=Math.round(PW*.06),tx1=Math.round(PW*.94),rows=new Float32Array(PH);let top=null;// rows: share of the text's width the person covers
 for(let y=0;y<PH;y++){let n=0,m=0;for(let x=tx0;x<tx1;x++)if(d[(y*PW+x)*4+3]>140){m++;if(x>=x0&&x<x1)n++}rows[y]=m/(tx1-tx0);if(top==null&&n>=need)top=y/PH*info.h}
 let peak=0;for(let y=0;y<PH;y++)if(rows[y]>peak)peak=rows[y];lastPersonPeak=peak;let sum=0;for(let y=0;y<PH;y++)sum+=rows[y];lastPersonCover=sum/PH;if(peak>.12&&lastPersonCover<.9)Seg.seen=true;
 if(top==null||top>=info.h*.72)return null;
 // where the head is across the frame: the middle of the person in the rows just under the top of the head
 const r0=Math.round(top/info.h*PH),r1=Math.min(PH-1,r0+Math.max(2,Math.round(PH*.08)));let sx=0,sn=0;for(let y=r0;y<=r1;y++)for(let x=tx0;x<tx1;x++)if(d[(y*PW+x)*4+3]>140){sx+=x;sn++}
 return {top,rows,cx:sn?(sx/sn+.5)/PW*info.w:null}}
/** Share of a horizontal band [y0,y1] (canvas px) the person covers, from the last probe. */
function bandCover(rows,y0,y1,h){const n=rows.length,a=Math.max(0,Math.floor(y0/h*n)),b=Math.min(n-1,Math.ceil(y1/h*n));let s=0,k=0;for(let i=a;i<=b;i++){s+=rows[i];k++}return k?s/k:0}
function headY(cut,info){
 const key=info.srcKey?String(info.srcKey).split(':')[0].replace(/\d+$/,''):'clip',st=headState.get(key),t=info.time;
 if(!st||Math.abs(t-st.t)>.5||st.target==null&&st.seg!==Seg.version){const p=probeHead(cut,info),target=p?p.top:null;const near=st&&Math.abs(t-st.t)<1.2&&st.y!=null&&target!=null;
  const tx=p?p.cx:null,next={t,target,tx,rows:p?p.rows:null,y:near?st.y:target,x:near&&st.x!=null?st.x:tx,seg:Seg.version,peak:lastPersonPeak,cover:lastPersonCover};headState.set(key,next);if(headState.size>24)headState.delete(headState.keys().next().value)}
 const cur=headState.get(key);info.personPeak=cur.peak;info.personCover=cur.cover;if(cur.target==null)return null;
 const mv=(info.playing||info.exporting);cur.y=mv&&cur.y!=null?cur.y+(cur.target-cur.y)*.2:cur.target;if(cur.tx!=null)cur.x=mv&&cur.x!=null?cur.x+(cur.tx-cur.x)*.16:cur.tx;return {y:cur.y,x:cur.x,rows:cur.rows}}
/* Where big text goes: tucked behind the head when the letters stay readable there (the person covers at most about a
   third of the text band), otherwise in front at chest height so the face stays clear. Decided once per element and
   clip, so text never jumps between layers mid-shot. */
const modeCache=new Map();
function depthMode(e,head,info){const key=`${templateRevision}:${e.id}:${String(info.srcKey||'').split(':')[0].replace(/\d+$/,'')}`;if(modeCache.has(key))return modeCache.get(key);
 const {h}=info,gh=h*(e.type==='keyword'?.19:.1),safe=h*(.09+(info.template.style.letterbox||0));
 let y0=head.y-gh*.6;if(y0<safe)y0=safe;const above=(head.y-y0)/gh;
 // The head covering the lower part of the letters is the look. What matters is the strip above the head line:
 // if an arm, a hat or another person blocks the tops of the letters there, the word can't be read behind them.
 const upper=head.rows&&head.y-y0>2?bandCover(head.rows,y0,head.y-1,h):0;
 const m=above>=.45&&upper<=.22?'behind':'front';modeCache.set(key,m);if(modeCache.size>200)modeCache.delete(modeCache.keys().next().value);return m}
/** Under-layer: backdrop, elements behind the subject, the subject cutout, then front elements. Called before user text layers. */
/* ---------- Sound design: every move of the theme gets its own sound, made right here with Web Audio (no audio files).
   Cues come from the theme's own timing (scenes, caption entrances, key words, doodles) and are scheduled a beat ahead so
   they land on the frame. While exporting they go into the same audio the recording captures. ---------- */
const SFX={ctx:null,own:false,ext:null,out:null,noise:null,win:null,prev:null,fired:new Set(),vol:0};
function sfxAttach(ctx,dest){if(!ctx)return;if(SFX.ctx&&SFX.ctx!==ctx){try{SFX.master.disconnect()}catch{}if(SFX.own)try{SFX.ctx.close()}catch{}SFX.ctx=null}SFX.ext={ctx,dest};sfxEnsure()}
function sfxEnsure(){if(SFX.ctx)return SFX.ctx;let ctx=SFX.ext?.ctx;SFX.own=!ctx;if(!ctx){const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return null;try{ctx=new AC()}catch{return null}}
 SFX.ctx=ctx;const comp=ctx.createDynamicsCompressor();comp.threshold.value=-16;comp.knee.value=8;comp.ratio.value=5;comp.attack.value=.002;comp.release.value=.18;const g=ctx.createGain();g.gain.value=.9;comp.connect(g);g.connect(ctx.destination);if(SFX.ext?.dest)g.connect(SFX.ext.dest);SFX.out=comp;SFX.master=g;
 const n=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate),d=n.getChannelData(0);let b=0;for(let i=0;i<d.length;i++){const wv=Math.random()*2-1;b=.97*b+.03*wv;d[i]=wv*.7+b*2.2}SFX.noise=n;return ctx}
const sfxEnv=(ctx,t,a,peak,dec)=>{const g=ctx.createGain();g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(Math.max(.0002,peak),t+a);g.gain.exponentialRampToValueAtTime(.0001,t+a+dec);return g};
const sfxNoise=(ctx,t,dur)=>{const n=ctx.createBufferSource();n.buffer=SFX.noise;n.loop=true;n.start(t,Math.random()*.6);n.stop(t+dur+.08);return n};
const sfxOsc=(ctx,type,f0,f1,t,dur)=>{const o=ctx.createOscillator();o.type=type;o.frequency.setValueAtTime(f0,t);if(f1!==f0)o.frequency.exponentialRampToValueAtTime(f1,t+dur);o.start(t);o.stop(t+dur+.08);return o};
const sfxFilt=(ctx,type,f,q=1)=>{const b=ctx.createBiquadFilter();b.type=type;b.frequency.value=f;b.Q.value=q;return b};
const sfxPan=(ctx,v)=>{if(!ctx.createStereoPanner)return ctx.createGain();const p=ctx.createStereoPanner();p.pan.value=v;return p};
const chain=(...n)=>{for(let i=0;i<n.length-1;i++)n[i].connect(n[i+1]);return n.at(-1)};
const SOUNDS={
 // air rushing past, panned across with the move
 whoosh(ctx,t,v,o={}){const d=o.dur||.42,bp=sfxFilt(ctx,'bandpass',260,1.1);bp.frequency.setValueAtTime(240,t);bp.frequency.exponentialRampToValueAtTime(3400,t+d*.55);bp.frequency.exponentialRampToValueAtTime(650,t+d);
  const g=ctx.createGain();g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.85*v,t+d*.52);g.gain.exponentialRampToValueAtTime(.0001,t+d);const p=sfxPan(ctx,0);if(p.pan){const L=o.dir<0?.75:-.75;p.pan.setValueAtTime(L,t);p.pan.linearRampToValueAtTime(-L,t+d)}
  chain(sfxNoise(ctx,t,d),bp,g,p,SFX.out);chain(sfxOsc(ctx,'sine',180,70,t+d*.35,d*.6),sfxEnv(ctx,t+d*.35,.02,.22*v,d*.55),SFX.out)},
 // a light swish as words slide in
 swish(ctx,t,v,o={}){const d=o.dur||.2,hp=sfxFilt(ctx,'bandpass',1800,.8);hp.frequency.setValueAtTime(900,t);hp.frequency.exponentialRampToValueAtTime(5200,t+d);const p=sfxPan(ctx,o.dir<0?.4:-.4);if(p.pan)p.pan.linearRampToValueAtTime(o.dir<0?-.3:.3,t+d);chain(sfxNoise(ctx,t,d),hp,sfxEnv(ctx,t,d*.45,.32*v,d*.55),p,SFX.out)},
 // the key word lands: a deep punch, a body and a crisp click on top
 hit(ctx,t,v){chain(sfxOsc(ctx,'sine',165,44,t,.28),sfxEnv(ctx,t,.004,.95*v,.34),SFX.out);chain(sfxOsc(ctx,'triangle',240,120,t,.1),sfxEnv(ctx,t,.003,.22*v,.12),SFX.out);
  chain(sfxNoise(ctx,t,.06),sfxFilt(ctx,'highpass',2600,.7),sfxEnv(ctx,t,.001,.38*v,.045),SFX.out);chain(sfxNoise(ctx,t,.25),sfxFilt(ctx,'lowpass',700,.7),sfxEnv(ctx,t,.006,.18*v,.22),SFX.out)},
 // a punch-in: a low whoomp
 boom(ctx,t,v){chain(sfxOsc(ctx,'sine',96,30,t,.75),sfxEnv(ctx,t,.012,.85*v,.75),SFX.out);chain(sfxNoise(ctx,t,.6),sfxFilt(ctx,'lowpass',320,.8),sfxEnv(ctx,t,.03,.34*v,.55),SFX.out)},
 // something pops onto the screen
 pop(ctx,t,v){chain(sfxOsc(ctx,'sine',380,1250,t,.07),sfxEnv(ctx,t,.003,.5*v,.12),SFX.out);chain(sfxOsc(ctx,'triangle',900,2100,t,.05),sfxEnv(ctx,t,.002,.13*v,.07),SFX.out)},
 // sparkles: three little bells
 twinkle(ctx,t,v){[2637,3520,4186,5274].forEach((f,i)=>{const tt=t+i*.05;chain(sfxOsc(ctx,'sine',f,f,tt,.4),sfxEnv(ctx,tt,.003,.1*v*(1-i*.15),.36),sfxPan(ctx,(i%2?.35:-.35)),SFX.out)})},
 // a marker drawing: quick scratchy strokes
 scribble(ctx,t,v,o={}){const d=o.dur||.4,n=7;for(let i=0;i<n;i++){const tt=t+i*d/n,f=1500+Math.random()*1700;chain(sfxNoise(ctx,tt,.06),sfxFilt(ctx,'bandpass',f,2.8),sfxEnv(ctx,tt,.006,.3*v*(.7+Math.random()*.3),.04),SFX.out)}},
 // a red strike-through slashes across
 slash(ctx,t,v){const bp=sfxFilt(ctx,'bandpass',900,1.6);bp.frequency.setValueAtTime(900,t);bp.frequency.exponentialRampToValueAtTime(5200,t+.16);chain(sfxNoise(ctx,t,.18),bp,sfxEnv(ctx,t,.004,1.4*v,.16),SFX.out)},
 // an original two-bar phone chime
 ring(ctx,t,v){[[1318.5,0],[1568,.08],[1975.5,.16],[1568,.3],[1975.5,.38]].forEach(([f,dt])=>{const tt=t+dt;chain(sfxOsc(ctx,'triangle',f,f,tt,.2),sfxEnv(ctx,tt,.004,.24*v,.18),SFX.out);chain(sfxOsc(ctx,'sine',f*2,f*2,tt,.12),sfxEnv(ctx,tt,.003,.05*v,.1),SFX.out)})},
 // a finger taps the screen
 tap(ctx,t,v){chain(sfxNoise(ctx,t,.03),sfxFilt(ctx,'bandpass',3400,1.4),sfxEnv(ctx,t,.001,.5*v,.022),SFX.out);chain(sfxOsc(ctx,'sine',1900,850,t,.045),sfxEnv(ctx,t,.001,.22*v,.05),SFX.out)},
 // a counter ticking
 tick(ctx,t,v){chain(sfxOsc(ctx,'square',3100,2900,t,.012),sfxFilt(ctx,'highpass',1800,.7),sfxEnv(ctx,t,.0008,.07*v,.014),SFX.out)},
 // a light shimmer (rim light)
 shimmer(ctx,t,v){chain(sfxNoise(ctx,t,.7),sfxFilt(ctx,'highpass',5200,.7),sfxEnv(ctx,t,.22,.16*v,.45),SFX.out);SOUNDS.twinkle(ctx,t+.08,v*.6)}};
function sfxPlay(name,delay,v,o){const ctx=sfxEnsure();if(!ctx||!SOUNDS[name]||v<=.001)return;if(ctx.state==='suspended')ctx.resume().catch(()=>{});try{SOUNDS[name](ctx,ctx.currentTime+.012+Math.max(0,delay),Math.min(1.5,v),o)}catch(err){console.warn('sfx',name,err)}}
const SFX_AHEAD=.06;
// once per drawn frame of the real timeline: which stretch of time the sounds may fire in now
function sfxTick(info){if(!info.src)return;// thumbnails and previews (no footage) never make a sound, nor disturb the timing
 const s=+info.template?.style?.sfx||0;if(!s||!(info.playing||info.exporting)){SFX.prev=null;SFX.win=null;return}
 const t=info.time;if(SFX.prev!=null&&t===SFX.prev&&SFX.win)return;if(SFX.prev==null||t<SFX.prev||t-SFX.prev>.35){SFX.prev=t;SFX.win=null;SFX.fired.clear();return}
 // from the last frame (so a cue raised as the words first appear is never missed) to a beat ahead of this one; each cue sounds once
 SFX.win={a:SFX.prev-.001,b:t+SFX_AHEAD,t};SFX.prev=t;SFX.vol=s;
 const at=(t0,name,v,o,id)=>sfxAt(info,t0,name,v,o,id);
 for(const e of info.template.elements){if(e.off||e.type!=='scene'||!STREET_SCENES.has(e.kind)&&e.kind!=='gzoom')continue;const S0=e.start,D=e.duration,id=e.id||e.kind+S0;if(S0>t+2||S0+D<t-.5)continue;
  if(e.kind==='swhip')at(S0,'whoosh',1,{dir:e.dir==='left'?-1:1,dur:.45},id);
  else if(e.kind==='gzoom')at(S0,'boom',.75,null,id);
  else if(e.kind==='sicon'){at(S0+.02,'pop',.9,null,id);at(S0+.14,'twinkle',.5,null,id+'t')}
  else if(e.kind==='sreel'){at(S0,'whoosh',.55,{dur:.6,dir:-1},id);at(S0+.3,'pop',.35,null,id+'p')}
  else if(e.kind==='sghost'){at(S0,'boom',.55,null,id);for(let k=0;k<11;k++)at(S0+.05+k*.062,'tick',.6,null,id+'k'+k)}
  else if(e.kind==='slist'){at(S0,'swish',.8,{dur:.3},id);for(let k=0,tt=S0+.32;tt<S0+D-.4&&k<40;k++,tt+=.11)at(tt,'tick',.35,null,id+'k'+k);at(S0+.8,'pop',.55,null,id+'a');at(S0+1.45,'pop',.5,null,id+'b')}
  else if(e.kind==='scall'){const tapT=Math.min(1.05,D*.55);at(S0+.02,'pop',.45,null,id);for(let k=0,tt=S0+.14;tt<S0+tapT-.2&&k<4;k++,tt+=.62)at(tt,'ring',.85,null,id+'r'+k);at(S0+tapT,'tap',.9,null,id+'tap');at(S0+tapT+.06,'pop',.35,null,id+'on')}
  else if(e.kind==='srim')at(S0,'shimmer',.7,null,id)}}
function sfxAt(info,t0,name,v,o,id){const W=SFX.win;if(!W||!info.src||info.time!==W.t||!(t0>W.a&&t0<=W.b))return;const key=`${id}@${t0.toFixed(3)}:${name}`;if(SFX.fired.has(key))return;SFX.fired.add(key);if(SFX.fired.size>600)SFX.fired.clear();
 sfxPlay(name,t0-info.time,v*SFX.vol*1.6,o)}
function drawUnder(c,info){if(!info.exporting)sceneHits=[];sfxTick(info);
 const t=info.template;if(!t)return;const s=t.style,{w,h}=info,els=active(t,info);
 const needsDepth=t.needsSubject||els.some(e=>e.behind);
 // a theme with a hero word: warm up the person cutout before its moment so the word is behind them from the first frame
 if((needsDepth||t.elements.some(e=>(e.kind==='hero'||e.kind==='poutline'||e.kind==='ptitle'||e.kind==='pcollage')&&!e.off))&&Seg.status==='idle')loadSegmenter();
 const mask=needsDepth&&info.src&&info.geom?segment(info.src,info.srcKey,info.playing):null;
 const depth=!!mask;
 c.save();c.globalAlpha=clamp(1-(info.fade||0));
 drawWash(c,s,w,h,depth?Math.max(s.backdrop,s.wash):s.wash+s.backdrop*.12);
 drawLeak(c,s,w,h,info.time);drawFlicker(c,s,w,h,info.time);
 const cut=depth?subjectCutout(info,mask):null;info.cut=cut;
 // Occlusion-aware depth: text behind the person only stays behind while it can still be read.
 info.personPeak=null;info.personCover=null;const big=depth?els.filter(e=>e.behind&&(e.type==='headline'||e.type==='keyword'||e.kind==='hero'||e.type==='captions'&&e.design==='street')):[],head=big.length?headY(cut,info):null;
 const mode=e=>head?depthMode(e,head,info):null;
 // a hero word only plays while a person is on screen: on a cut to a screen recording or b-roll it steps aside
 // only once the cutout has proven it finds people here (some browsers return empty masks): otherwise the word stays
 const noPerson=e=>e.kind==='hero'&&depth&&!head&&Seg.seen&&info.personPeak!=null&&info.personPeak<.04;
 // a mask that covers (nearly) the whole frame is a broken cutout (seen in Safari): pasting it back would hide everything behind it
 const bogus=depth&&info.personCover!=null&&info.personCover>.9;
 const behind=depth&&!bogus?els.filter(e=>e.behind&&(BEHIND_OK.has(e.type)||e.type==='scene'&&(e.kind==='hero'||e.kind==='poutline'||e.kind==='ptitle'||e.kind==='gnumber'||e.kind==='sghost'||e.kind==='sreel'||e.kind==='slist'||e.kind==='srim')&&!e.off||e.type==='captions'&&e.design==='street'&&!e.off)&&((e.type!=='headline'&&e.type!=='keyword')||(head?mode(e)==='behind':!tooHidden(e,cut,info)))):[];
info.hasBehind=behind.length>0;if(head)stHead={t:info.time,y:head.y,x:head.x};
 // a punch-in while something sits behind the person: zoom the frame first, then paste the person back at the same zoom
 const zm=behind.length&&info.src&&info.geom?els.find(e=>e.kind==='gzoom'&&!e.off):null;let zz=0;const zpx=w/2,zpy=head?clamp(head.y+h*.1,h*.2,h*.55):h*.36;// the zoom centres on the face when we can find it
 if(zm){const lt=info.time-zm.start;zz=Math.min(1.3,Math.max(1.04,+zm.value||1.14))*(1+.012*clamp(lt/Math.max(.5,zm.duration)));const g=info.geom;c.save();c.fillStyle='#000';c.fillRect(0,0,w,h);c.drawImage(info.src,zpx+(g.x-zpx)*zz,zpy+(g.y-zpy)*zz,g.dw*zz,g.dh*zz);c.restore();if(head)head.y=zpy+(head.y-zpy)*zz}
 for(const e of behind){info.headY=head&&(e.type==='headline'||e.type==='keyword'||e.kind==='hero'||e.type==='captions')?head.y:null;info.headX=head&&e.type==='captions'?head.x:null;info.behindPass=true;R[e.type]?.(c,e,info.time-e.start,info)}info.headY=null;info.headX=null;info.behindPass=false;
 const rim=depth&&!bogus&&cut?els.find(e=>e.kind==='srim'&&!e.off):null;
 if(rim){const lt=info.time-rim.start,k=clamp(lt/.15)*(1-clamp((lt-(rim.duration-.35))/.35))*(.75+.25*Math.sin(lt*10)),S2=Math.min(w,h);if(k>0){c.save();if(zz){c.translate(zpx,zpy);c.scale(zz,zz);c.translate(-zpx,-zpy)}const m=c.getTransform(),off=w*2;
  const tint=/^#[0-9a-f]{6}$/i.test(s.accent||'')?s.accent:'#e6e21a',rgb=[1,3,5].map(i=>parseInt(tint.slice(i,i+2),16));
  for(const [blur,al,col] of [[S2*.06,.75,`rgba(${rgb.join(',')},`],[S2*.016,.95,'rgba(255,255,255,']]){c.shadowColor=col+(al*k)+')';c.shadowBlur=blur*m.a;c.shadowOffsetX=off*m.a;c.shadowOffsetY=0;c.drawImage(cut,-off,0)}c.restore()}}
 // words tucked behind the speaker get a soft shadow from them, only where the words are (no halo anywhere else)
 if(depth&&!bogus&&cut&&stLay.t===info.time&&stLay.rects.some(r=>r.behind)){const S2=Math.min(w,h),off=w*2;c.save();c.beginPath();for(const r of stLay.rects)if(r.behind)c.rect(r.x-S2*.04,r.y-S2*.04,r.w+S2*.08,r.h+S2*.08);c.clip();
  if(zz){c.translate(zpx,zpy);c.scale(zz,zz);c.translate(-zpx,-zpy)}const m=c.getTransform();c.shadowColor='rgba(0,0,0,.38)';c.shadowBlur=S2*.035*m.a;c.shadowOffsetX=off*m.a;c.shadowOffsetY=S2*.01*m.d;c.drawImage(cut,-off,0);c.restore()}
 if(depth&&!bogus&&(behind.length||s.backdrop>.01)){c.save();c.globalAlpha=clamp(1-(info.fade||0));if(zz){c.translate(zpx,zpy);c.scale(zz,zz);c.translate(-zpx,-zpy)}c.drawImage(cut,0,0);c.restore()}
 // the near half of things that wrap around the speaker (the title's halo)
 for(const e of behind)if(e.kind==='ptitle'||e.kind==='gnumber'||e.kind==='slist'){info.frontPass=true;R.scene(c,e,info.time-e.start,info);info.frontPass=false}
  else if(e.type==='captions'){info.frontPass=true;info.headY=head?head.y:null;info.headX=head?head.x:null;R.captions(c,e,info.time-e.start,info);info.frontPass=false;info.headY=null;info.headX=null}
 drawVignette(c,s,w,h);
 const outroOn=els.some(e=>e.kind==='outro'&&!e.off),rank=e=>e.kind==='gzoom'?-1:e.kind==='swhip'?9:e.kind==='sreel'||e.kind==='sghost'||e.kind==='slist'?-.5:e.kind==='intro'?0:e.kind==='outro'?2:outroOn&&e.type==='captions'?3:1;
 for(const e of [...els].sort((x,y)=>rank(x)-rank(y)))if(!behind.includes(e)&&e.type!=='flash'&&!noPerson(e)){info.faceSafeY=head&&e.behind&&mode(e)==='front'?h*.6:null;R[e.type]?.(c,e,info.time-e.start,info)}info.faceSafeY=null;drawEditing(c,info);
 c.restore();
}
/** Over-layer: film treatments that sit on top of everything, including the user's own text layers. */
function drawOver(c,info){const t=info.template;if(!t)return;const s=t.style,{w,h}=info;c.save();c.globalAlpha=1;
 for(const e of active(t,info))if(e.type==='flash')R.flash(c,e,info.time-e.start,info);
 drawScanlines(c,s,w,h);drawGrain(c,s,w,h,info.time,info.playing||info.exporting);drawLetterbox(c,s,w,h,info.time);c.restore()}
/** A key that changes whenever the template layer would paint differently (used by the preview's paint cache). */
function frameKey(info){const t=info.template;if(!t)return '';const animated=t.elements.some(e=>info.time>=e.start-.05&&info.time<e.start+spanOf(e)+.05)||t.style.grain>0||t.style.flicker||t.style.leak>0;return `${templateRevision}:${Seg.version}:${paperReady}:${glowImgRev}:${animated?Math.round(info.time*60):'s'}`}
let templateRevision=0;

/* ---------- Thumbnails & previews (real renderer over a stand-in subject) ---------- */
function silhouette(w,h,tone='#151214'){const k=document.createElement('canvas');k.width=w;k.height=h;const c=k.getContext('2d');c.fillStyle=tone;
 c.beginPath();c.ellipse(w*.5,h*.47,w*.13,h*.085,0,0,7);c.fill();c.beginPath();c.moveTo(w*.44,h*.53);c.lineTo(w*.56,h*.53);c.lineTo(w*.58,h*.6);c.bezierCurveTo(w*.86,h*.63,w*.95,h*.72,w*.98,h);c.lineTo(w*.02,h);c.bezierCurveTo(w*.05,h*.72,w*.14,h*.63,w*.42,h*.6);c.closePath();c.fill();
 const g=c.createLinearGradient(w*.3,0,w*.75,0);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(1,'rgba(255,220,200,.14)');c.globalCompositeOperation='source-atop';c.fillStyle=g;c.fillRect(0,0,w,h);return k}
const silCache=new Map();
// Gallery motion preview only (never applied to a project): a neutral sample line so a theme's scenes can be seen.
const THEME_SAMPLE='I used to spend all my time watching videos looking for an answer and now I skip the guesswork'.split(' ').map((w,i)=>({w,t:+(.6+i*.4).toFixed(2),d:.34}));
const PAPER_SAMPLE='The Halo Effect makes us assume people are smart, kind, and successful. But why?'.split(' ').map((w,i)=>({w,t:+(.3+i*.5).toFixed(2),d:.42}));
const STREET_SAMPLE='You know that agent who sells way more than you? They are not actually better. They just show up every week on video and call 4 to 8 clients.'.split(' ').map((w,i)=>({w,t:+(.3+i*.3).toFixed(2),d:.26}));
const GLOW_SAMPLE='These 2 skills change your life. Number one is communication, speak clearly every day. Number two is negotiation.'.split(' ').map((w,i)=>({w,t:+(.3+i*.42).toFixed(2),d:.36}));
function previewInstance(def){if(def.theme)return Catalog.build(def.id,{duration:8,words:(def.theme==='paper-archive'?PAPER_SAMPLE:def.theme==='glow-list'?GLOW_SAMPLE:def.theme==='street-bold'?STREET_SAMPLE:THEME_SAMPLE).filter(w=>w.t<7.8)});const t=Catalog.build(def.id,{duration:8,title:def.thumb.kicker||'',words:[],beats:[0,.5,1,1.5,2,2.5,3,3.5,4,4.5,5,5.5,6,6.5,7,7.5],script:'make every moment count and keep showing up'});
 for(const e of t.elements){if((e.type==='headline'||e.type==='keyword')&&def.thumb.word){if(e.type==='keyword')e.items=[def.thumb.word.toUpperCase(),'BOLD','LOUD'];else e.text=def.thumb.word}if(e.type==='phoneCard'&&def.thumb.word&&def.id==='motion-deck')e.text=def.thumb.word}
 return t}
function paintPreview(canvas,def,time,instance){const w=canvas.width,h=canvas.height,c=canvas.getContext('2d'),t=instance||previewInstance(def);c.save();c.clearRect(0,0,w,h);
 const bg=c.createLinearGradient(0,0,w*.3,h);bg.addColorStop(0,'#5d5a63');bg.addColorStop(.55,'#2b2a31');bg.addColorStop(1,'#141318');c.fillStyle=bg;c.fillRect(0,0,w,h);
 c.fillStyle='rgba(255,255,255,.05)';for(let i=0;i<6;i++)c.fillRect(w*(.08+i*.16),h*.08,w*.06,h*.55);
 let sil=silCache.get(`${w}x${h}`);if(!sil){sil=silhouette(w,h);silCache.set(`${w}x${h}`,sil)}
 const info={w,h,time,template:t,src:null,geom:null,filter:'none',playing:true,exporting:false,fade:0};const s=t.style,els=active(t,info);
 drawWash(c,s,w,h,Math.max(s.backdrop,s.wash));drawLeak(c,s,w,h,time);drawFlicker(c,s,w,h,time);
 const behind=els.filter(e=>e.behind&&BEHIND_OK.has(e.type));for(const e of behind)R[e.type](c,e,time-e.start,info);
 c.drawImage(sil,0,0);drawVignette(c,s,w,h);for(const e of els)if(!behind.includes(e)&&e.type!=='flash')R[e.type](c,e,time-e.start,info);
 drawOver(c,{...info,playing:false});c.restore()}

/* ---------- Panel ---------- */
const ui={tryText:'',tryAccent:null,tryFont:null,pendingTune:null,filter:'all',query:'',busy:null,brief:'',claudeOn:true,status:null,statusLoaded:false,selected:null,editSession:false,open:{look:true,effects:false,elements:true,refit:false},aiOpen:false,view:(()=>{try{return localStorage.getItem('replotre_tpl_view')||'grid'}catch{return 'grid'}})()};
const FILTERS=[['all','All'],['key','Key word'],['word','Each word'],['vertical','Vertical'],['wide','Widescreen']];
const inFilter=(d,f)=>f==='all'||(f==='key'&&d.caption!=='pillword')||(f==='word'&&d.caption==='pillword')||(f==='vertical'&&d.ratio==='9:16')||(f==='wide'&&d.ratio!=='9:16');
async function loadStatus(){if(ui.statusLoaded)return ui.status;ui.statusLoaded=true;try{const r=await fetch('/api/status',{credentials:'same-origin'});ui.status=await r.json()}catch{ui.status={}}rerender();return ui.status}
const claudeReady=()=>!!ui.status?.claude&&!!Cloud()?.isConnected?.();
function claudeHint(){if(!Cloud()?.isConnected?.())return 'Sign in to let AI pick the key words and colours from your footage.';if(ui.status?.claudeIssue==='key-rejected')return 'AI is unavailable right now. Captions still follow your speech and highlight its key words.';if(!ui.status?.claude)return 'AI styling is not set up on this server yet. Captions still follow your speech and highlight its key words.';return `AI reads your transcript and sampled frames, then picks the key words to highlight and a colour that suits the footage.`}
let panelRoot=null;
function rerender(){if(panelRoot&&panelRoot.isConnected&&panelRoot.querySelector('.tpl-panel'))renderPanel(panelRoot);if(activeHost?.isConnected)renderActive(activeHost)}
/* The in-use captions editor lives in the right panel's Properties tab (app.js gives it a host). */
let activeHost=null;
function renderActive(host){if(!host)return;activeHost=host;queueMicrotask(()=>paintStreetIcons(host));bind(host);const t=E()?.template?.get?.();
 const active=document.activeElement,keep=active&&host.contains(active)&&active.dataset.tplBrief?`[data-tpl-brief="${active.dataset.tplBrief}"]`:null;
 host.hidden=!t;host.innerHTML=t?activeMarkup(t):'';mountSwatches(host);
 if(keep){const el=host.querySelector(keep);if(el){el.focus({preventScroll:true});const n=el.value.length;el.setSelectionRange?.(n,n)}}}
function inUseMarkup(t){const d=Catalog.get(t.id),label=d?designLabel(d):(CAP_DESIGNS[t.elements.find(e=>e.type==='captions')?.design]?.label||'Custom');
 return `<div class="tpl-inuse">${d?`<span class="tpl-inuse-swatch" style="--bg:${esc(d.thumb?.bg||'#1b1c1e')}"><canvas class="mt-cap" data-tpl="${esc(d.id)}" data-live="1" aria-hidden="true"></canvas></span>`:`<span class="tpl-inuse-swatch tpl-active-custom">${ico('wand-sparkles')}</span>`}
  <div class="tpl-inuse-text"><span>In use · ${esc(label)}</span><strong>${esc(t.name)}</strong></div>
  <button class="tpl-inuse-edit" type="button" data-tpl-action="edit-in-props" title="Edit colours, font and words in Properties">${ico('sliders-horizontal')}<span>Edit</span></button></div>`}
const PREVIEW_BASE='/assets/templates/',PV='?v=3';// bump when previews are re-rendered
function previewMarkup(d){const poster=PREVIEW_BASE+(d.preview?.poster||`${d.id}.jpg`)+PV,video=PREVIEW_BASE+(d.preview?.video||`${d.id}.mp4`)+PV;
 return `<img class="tpl-poster" src="${esc(poster)}" alt="" loading="lazy" decoding="async" width="360" height="640"><video class="tpl-video" data-tpl-video="${esc(d.id)}" data-src="${esc(video)}" poster="${esc(poster)}" muted loop playsinline preload="none" disablepictureinpicture disableremoteplayback aria-hidden="true" tabindex="-1"></video><span class="tpl-preview-progress" aria-hidden="true"><i></i></span>`}
const PT_GLYPH='<span class="tpl-pt-ring" aria-hidden="true"></span><svg class="tpl-pt-icon" viewBox="0 0 24 24" aria-hidden="true"><path class="tpl-pt-play" d="M7.6 4.6v14.8a1.2 1.2 0 0 0 1.84 1.02l11.6-7.4a1.2 1.2 0 0 0 0-2.04L9.44 3.58A1.2 1.2 0 0 0 7.6 4.6z"/><g class="tpl-pt-pause"><rect x="5.4" y="4.4" width="5" height="15.2" rx="1.6"/><rect x="13.6" y="4.4" width="5" height="15.2" rx="1.6"/></g></svg>';
const ratioWord=r=>r==='16:9'?'Landscape':r==='4:5'?'Portrait':r==='1:1'?'Square':'Vertical';
const applyLabel=(d,current)=>ui.busy===d.id?'<span class="tpl-spin"></span>Fitting…':d.theme?(current?'Re-apply':'Apply'):current?'Re-apply':'Use';
/* Caption-style chip: the highlight in the template's own colour, so every card reads as a caption style. */
const capKind=d=>d.theme?{tag:'THEME',label:'Theme',long:'Captions plus scenes timed to your words'}:d.caption==='pillword'?{tag:'WORD',label:'Each word',long:'Highlight on each spoken word'}:{tag:'KEY',label:'Key word',long:'Key word of each line highlighted'};
function capChip(d,withLabel=true){const a=/^#[0-9a-f]{6}$/i.test(d.style?.accent||'')?d.style.accent:'#e2ab77',n=parseInt(a.slice(1),16),dark=(.299*(n>>16&255)+.587*(n>>8&255)+.114*(n&255))>150,k=capKind(d);
 return `<span class="tpl-cap" title="${esc(designLabel(d))} captions · ${esc(k.long)}"><i style="--a:${a};--ai:${dark?'#111':'#fff'}">${k.tag}</i>${withLabel?`<span>${esc(designLabel(d))}</span>`:''}</span>`}
function designLabel(d){return CAP_DESIGNS[d?.design]?.label||'Captions'}
function cardMarkup(d,big=false){const current=E()?.template?.get?.()?.id===d.id;
 return `<article class="tpl-card${big?' tpl-card-big':''}${current?' is-current':''}" data-tpl="${esc(d.id)}" data-ratio="${esc(d.ratio)}" draggable="true" title="Tap to apply, or drag onto the video to swap styles">
 <div class="tpl-thumb tpl-swatch" style="--bg:${esc(d.thumb?.bg||'#1b1c1e')}"><canvas class="mt-cap" data-tpl="${esc(d.id)}" aria-hidden="true"></canvas>
  <button class="tpl-open" type="button" data-tpl-action="detail" data-id="${esc(d.id)}" aria-label="Preview ${esc(d.name)}: ${esc(d.desc)}"></button>
  <div class="tpl-badges" aria-hidden="true"><span class="tpl-ratio" title="${ratioWord(d.ratio)} ${esc(d.ratio)}">${esc(d.ratio)}</span>${d.needsSubject?`<span class="tpl-depth" title="Type goes behind the person">${ico('layers')}<b>Depth</b></span>`:''}${current?`<span class="tpl-inuse-badge" title="In use">${ico('check')}<b>In use</b></span>`:''}</div>
  <div class="tpl-overlay"><div class="tpl-overlay-text"><strong>${esc(d.name)}</strong>${current?'<em class="tpl-on">In use</em>':d.tag?`<em>${esc(d.tag)}</em>`:''}</div>
   <button class="tpl-apply" type="button" data-tpl-action="apply" data-id="${esc(d.id)}" ${ui.busy?'disabled':''} aria-label="${current?'Re-apply':'Use'} ${esc(d.name)}">${applyLabel(d,current)}</button></div>
 </div>
 <div class="tpl-under"><strong>${esc(d.name)}</strong>${capChip(d,designLabel(d).toLowerCase()!==String(d.name).toLowerCase())}</div>
 ${big?`<div class="tpl-info"><p>${esc(d.desc)}</p></div>`:`<div class="tpl-meta"><div class="tpl-meta-head"><strong>${esc(d.name)}</strong>${current?'<em class="tpl-on">In use</em>':d.tag?`<em>${esc(d.tag)}</em>`:''}</div><p>${esc(d.desc)}</p><div class="tpl-meta-foot"><span class="tpl-meta-tags">${capChip(d)}${d.ratio!=='9:16'?`<span>${esc(d.ratio)}</span>`:''}${d.needsSubject?`<span>${ico('layers')}Depth</span>`:''}</span><button class="tpl-apply tpl-apply-list" type="button" data-tpl-action="apply" data-id="${esc(d.id)}" ${ui.busy?'disabled':''} aria-label="${current?'Re-apply':'Use'} ${esc(d.name)}">${applyLabel(d,current)}</button></div></div>`}</article>`}
function section(key,title,body,extra=''){const open=ui.open[key];return `<section class="tpl-sec${open?' is-open':''}" data-sec="${key}"><button type="button" class="tpl-sec-head" data-tpl-action="toggle-sec" data-sec="${key}" aria-expanded="${open}"><span>${title}</span>${extra}<i aria-hidden="true">${ico('chevron-down')}</i></button>${open?`<div class="tpl-sec-body">${body}</div>`:''}</section>`}
function activeMarkup(t){const types=Catalog.ELEMENT_TYPES;const s=t.style;const d=Catalog.get(t.id);const capEl=t.elements.find(e=>e.type==='captions'),curFont=capEl?(capEl.font||designFor(capEl).font||'sans'):s.font;
 const FONT_SAMPLE={serif:'Aa',sans:'Aa',condensed:'AA',script:'Aa',mono:'Aa'};
 const look=`<div class="tpl-swatches">${[['accent','Accent'],['ink','Text'],['washA','Backdrop']].map(([k,l])=>`<label class="tpl-swatch" title="${l} colour"><span class="tpl-swatch-dot" style="--c:${s[k]}"><input type="color" value="${s[k]}" data-tpl-style="${k}" aria-label="${l} colour"></span><span>${l}</span></label>`).join('')}</div>
  <div class="tpl-fonts" role="radiogroup" aria-label="Font">${Catalog.FONTS.map(f=>`<button type="button" role="radio" aria-checked="${f===curFont}" data-tpl-action="font" data-value="${f}" title="${f[0].toUpperCase()+f.slice(1)}"><span style="font-family:${esc(FONT_STACK[f])};font-weight:${FONT_WEIGHT[f]}${f==='script'?';font-style:italic':''}">${FONT_SAMPLE[f]}</span><small>${f==='condensed'?'Bold':f[0].toUpperCase()+f.slice(1)}</small></button>`).join('')}</div>`;
 const fx=`<div class="tpl-ranges">${[['backdrop','Backdrop',100],['wash','Colour wash',100],['vignette','Vignette',100],['grain','Grain',100],['glow','Glow',100],['leak','Light leak',100],['letterbox','Letterbox',20],...(s.sfx!=null&&(t.theme?.id==='street-bold'||s.sfx>0)?[['sfx','Sound effects',100]]:[])].map(([k,l,max])=>`<label class="tpl-range"><span>${l}</span><input type="range" min="0" max="${max}" value="${Math.round(s[k]*100)}" data-tpl-style="${k}" style="--fill:${(Math.round(s[k]*100)/max*100).toFixed(1)}%"><output>${Math.round(s[k]*100)}</output></label>`).join('')}</div>
  <div class="tpl-toggles"><label class="tpl-pill-check"><input type="checkbox" data-tpl-style="flicker" ${s.flicker?'checked':''}><span>Candle flicker</span></label><label class="tpl-pill-check"><input type="checkbox" data-tpl-style="scanlines" ${s.scanlines?'checked':''}><span>Scanlines</span></label></div>`;
 const els=`<ol class="tpl-els">${t.elements.map((e,i)=>elementMarkup(e,i)).join('')}</ol>
  ${t.elements.some(e=>e.type==='captions')?'':`<label class="tpl-add"><span>${ico('plus')} Add captions</span><select data-tpl-action="add-element" aria-label="Add element"><option value="">Choose…</option>${types.filter(x=>x!=='scene').map(x=>`<option value="${x}">${x.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase())}</option>`).join('')}</select></label>`}`;
 const refit=`<div class="tpl-refit"><textarea rows="2" maxlength="400" placeholder="${t.theme?'Optional direction, e.g. highlight product names, fewer hero words, bigger captions':'Optional direction, e.g. highlight product names, softer colours'}" data-tpl-brief="refit">${esc(t.brief||'')}</textarea><button class="tpl-claude" type="button" data-tpl-action="refit" ${claudeReady()&&t.id!=='custom'&&!ui.busy?'':'disabled'}>${ui.busy&&ui.busy===t.id?'<span class="tpl-spin"></span>Refitting…':`${ico('sparkles')} Refine with AI`}</button>${claudeReady()?'':`<p class="tpl-hint">${esc(claudeHint())}</p>`}</div>`;
 return `<section class="tpl-active" aria-label="Captions in use">
 <div class="tpl-active-head">${d?`<span class="tpl-active-thumb tpl-active-swatch" style="--bg:${esc(d.thumb?.bg||'#1b1c1e')}"><canvas class="mt-cap" data-tpl="${esc(d.id)}" data-live="1" aria-hidden="true"></canvas></span>`:`<span class="tpl-active-thumb tpl-active-custom">${ico('wand-sparkles')}</span>`}
  <div class="tpl-active-title"><span class="tpl-kicker">In use · ${esc(d?designLabel(d):(CAP_DESIGNS[t.elements.find(e=>e.type==='captions')?.design]?.label||'Custom'))}${t.engine==='claude'?' · AI':''}</span><strong>${esc(t.name)}</strong>${t.needsSubject?`<span class="tpl-seg" data-seg-status="${Seg.status}" title="${esc(segLabel())}">${esc(segShort())}</span>`:''}</div>
  <button class="tpl-icon" type="button" data-tpl-action="remove" title="Remove captions" aria-label="Remove captions">${ico('trash-2')}</button></div>
 ${txStripMarkup()}${section('look','Look',look)}${section('effects','Effects',fx)}${section('elements',t.elements.some(e=>e.type==='scene')?'Captions & scenes':'Captions',els)}${claudeReady()&&t.id!=='custom'?section('refit','Refine with AI',refit):''}
 </section>`}
function elementMarkup(e,i){const open=ui.selected===e.id;const hasText=!['streaks','flash'].includes(e.type);const hasItems=['steps','chips','keyword'].includes(e.type)||(e.type==='scene'&&SCENE_ITEMS.has(e.kind)&&e.kind!=='gcards');
 const total=Math.max(.1,E()?.template?.context?.().duration||e.start+e.duration),a=Math.min(100,e.start/total*100),w=Math.max(2,Math.min(100-a,e.duration/total*100));
 const title=e.type==='captions'?(e.off?'Captions hidden':e.words?.length?`${e.words.length} timed words`:'Waiting for transcript'):e.type==='scene'?`${SCENE_LABEL[e.kind]||'Scene'}${e.text?` · “${e.text}”`:''}${e.off?' · hidden':''}`:(e.text||e.items.join(' · ')||ELEMENT_LABEL[e.type]);
 return `<li class="tpl-el${open?' is-open':''}${e.type==='captions'&&!e.words?.length?' is-empty':''}" data-el="${i}"><button class="tpl-el-row" type="button" data-tpl-action="select-element" data-index="${i}" aria-expanded="${open}"><span class="tpl-el-ico" aria-hidden="true">${ico(EL_ICON[e.type]||'layers')}</span><span class="tpl-el-main"><span class="tpl-el-text">${esc(title)}</span><span class="tpl-el-sub">${esc(ELEMENT_LABEL[e.type]||e.type)}${e.behind?' · Behind':''} · ${e.start.toFixed(1)}–${(e.start+e.duration).toFixed(1)}s</span><span class="tpl-el-span" aria-hidden="true"><i style="left:${a.toFixed(1)}%;width:${w.toFixed(1)}%"></i></span></span><span class="tpl-el-chev" aria-hidden="true">${ico('chevron-down')}</span></button>
 ${open?`<div class="tpl-el-edit">
  ${e.type==='captions'&&!e.words?.length?`<p class="tpl-el-note">Captions appear once the clip is transcribed (Insights → Transcribe) or a script is added. Then re-apply the template.</p>`:''}
  ${e.type==='scene'||e.type==='captions'?`<label class="tpl-el-check"><input type="checkbox" ${e.off?'':'checked'} data-tpl-el="show" data-index="${i}"> ${e.type==='captions'?'Show captions':'Show this scene'}</label>`:''}
  ${hasText&&e.type!=='captions'&&!(e.type==='scene'&&!SCENE_TEXT.has(e.kind))?`<label>${e.type==='scene'&&(e.kind==='list'||e.kind==='steps')?'Heading':e.type==='scene'&&e.kind==='title'?'Title (both layers)':'Text'}<input type="text" maxlength="160" value="${esc(e.text)}" data-tpl-el="text" data-index="${i}"></label>`:''}
  ${['headline','keyword','glassCard','phoneCard','lowerThird','quote','counter','dateStamp'].includes(e.type)||(e.type==='scene'&&SCENE_SUB.has(e.kind))?`<label>${e.type==='scene'?(e.kind==='question'?'Answer line':e.kind==='emph'||e.kind==='hero'?'Line above':'Follow-up line'):'Small line'}<input type="text" maxlength="90" value="${esc(e.sub)}" data-tpl-el="sub" data-index="${i}"></label>`:''}
  ${e.type==='scene'&&e.kind==='gcards'?glowCardsEditor(e,i):''}${e.type==='scene'&&STREET_EDIT.has(e.kind)?streetEditor(e,i):''}
  ${hasItems?`<label>Items <small>comma separated</small><input type="text" value="${esc(e.items.join(', '))}" data-tpl-el="items" data-index="${i}"></label>`:''}
  ${['headline','captions'].includes(e.type)||(e.type==='scene'&&['player','search','statement'].includes(e.kind))?`<label>Accent words<input type="text" value="${esc(e.emphasis.join(', '))}" data-tpl-el="emphasis" data-index="${i}"></label>`:''}
  ${e.type==='counter'?`<label>Count to<input type="number" value="${e.value}" data-tpl-el="value" data-index="${i}"></label>`:''}
  <div class="tpl-el-grid"><label>Start<input type="number" step="0.1" min="0" value="${e.start}" data-tpl-el="start" data-index="${i}"></label><label>Length<input type="number" step="0.1" min="0.3" value="${e.duration}" data-tpl-el="duration" data-index="${i}"></label>
  <label>Position<select data-tpl-el="position" data-index="${i}">${Catalog.POSITIONS.map(p=>`<option ${p===e.position?'selected':''}>${p}</option>`).join('')}</select></label>
  ${['captions','headline','phoneCard','dateStamp'].includes(e.type)?`<label>Style<select data-tpl-el="variant" data-index="${i}">${Catalog.VARIANTS.map(p=>`<option value="${p}" ${p===e.variant?'selected':''}>${VARIANT_LABEL[p]||p}</option>`).join('')}</select></label>`:''}</div>
  ${BEHIND_OK.has(e.type)||e.type==='captions'&&e.design==='street'?`<label class="tpl-check"><input type="checkbox" ${e.behind?'checked':''} data-tpl-el="behind" data-index="${i}"> Place behind the person</label>`:''}
  ${e.type==='captions'?`<label class="tpl-check"><input type="checkbox" ${e.sync!==false?'checked':''} data-tpl-el="sync" data-index="${i}"> Sync words to the voice</label>`:''}
  ${e.type==='captions'&&e.design==='street'?`<label class="tpl-check"><input type="checkbox" ${e.doodles!==false?'checked':''} data-tpl-el="doodles" data-index="${i}"> Hand-drawn doodles and key-word impact burst</label><label class="tpl-check"><input type="checkbox" ${e.texture!==false?'checked':''} data-tpl-el="texture" data-index="${i}"> Brushed texture on the key word</label><label class="tpl-check"><input type="checkbox" ${e.stack!==false?'checked':''} data-tpl-el="stack" data-index="${i}"> Power stack (big words stacked, growing to a giant last word)</label><label class="tpl-check"><input type="checkbox" ${e.emerge!==false?'checked':''} data-tpl-el="emerge" data-index="${i}"> Big words rise from behind the head</label>`:''}
  <div class="tpl-el-actions"><button type="button" data-tpl-action="seek-element" data-index="${i}">${ico('play')} Preview</button><button type="button" data-tpl-action="delete-element" data-index="${i}">${ico('trash-2')} Remove</button></div>
 </div>`:''}</li>`}
/* Street Bold editors: the call card's caller, status line and photo; the followers list's handle and starting count; the
   ghost figure; which 3D icon pops; and up to five of your own pictures for the carousel (upload, drop or pick from the library). */
const STREET_EDIT=new Set(['scall','slist','sghost','sicon','sreel']);
const ST_ICONS=[['calendar','Calendar'],['house','House'],['money','Money'],['growth','Growth chart'],['heart','Heart'],['phone','Phone'],['camera','Camera']];
function streetEditor(e,i){const imgs=(E()?.media?.()||[]).filter(m=>m.kind==='image'),url=id=>imgs.find(m=>m.id===id)?.url||'';
 const slot=(r,label)=>{const mid=e.images?.[r]||'',u=url(mid),open=ui.gcPick===`${e.id}:${r}`;
  return `<li class="st-slot"><div class="gc-thumb st-thumb${u?' has-img':''}" data-gc-drop data-index="${i}" data-row="${r}" title="Drop an image here">${u?`<img src="${esc(u)}" alt="">`:`<span>${ico('image')}<small>${esc(label)}</small></span>`}</div>
   <div class="st-acts"><label class="gc-btn gc-up" title="Upload">${ico('image')}<input type="file" accept="image/*" hidden data-gc-upload data-index="${i}" data-row="${r}"><span class="sr-only">Upload</span></label>
    <button type="button" class="gc-btn${open?' is-on':''}" data-tpl-action="gc-pick" data-index="${i}" data-row="${r}" ${imgs.length?'title="From the library"':'disabled title="No images in this project yet"'} aria-label="From the library">${ico('grid')}</button>
    ${mid?`<button type="button" class="gc-btn" data-tpl-action="gc-live" data-index="${i}" data-row="${r}" title="Remove" aria-label="Remove picture">${ico('x')}</button>`:''}</div>
   ${open?`<div class="gc-lib" role="listbox" aria-label="Images in this project">${imgs.map(m=>`<button type="button" role="option" aria-selected="${m.id===mid}" class="${m.id===mid?'is-on':''}" data-tpl-action="gc-set" data-media="${esc(m.id)}" data-index="${i}" data-row="${r}" title="${esc(m.name||'Image')}"><img src="${esc(m.url)}" alt="${esc(m.name||'')}" loading="lazy"></button>`).join('')}</div>`:''}</li>`};
 const txt=(label,key,max,ph,val)=>`<label>${label}<input type="text" maxlength="${max}" placeholder="${esc(ph)}" value="${esc(val??e[key]??'')}" data-tpl-el="${key}" data-index="${i}"></label>`;
 if(e.kind==='scall')return `<div class="st-ed">${txt('Caller','text',18,'New client')}${txt('Status line','sub',24,'Incoming Call')}<p class="st-note">Caller photo</p><ul class="st-slots">${slot(0,'Photo')}</ul></div>`;
 if(e.kind==='slist')return `<div class="st-ed">${txt('Handle','text',24,'@yourbrand')}${txt('Followers to start from','sub',9,'1248')}</div>`;
 if(e.kind==='sghost')return `<div class="st-ed">${txt('Big figure','text',14,'4 to 8')}</div>`;
 if(e.kind==='sicon'){const cur=ST_ICONS.some(([v])=>v===e.text)?e.text:'calendar';return `<div class="st-ed"><div class="st-icons" role="radiogroup" aria-label="Icon">${ST_ICONS.map(([v,l])=>`<button type="button" role="radio" aria-checked="${v===cur}" class="${v===cur?'is-on':''}" data-tpl-action="st-icon" data-value="${v}" data-index="${i}" title="${l}"><canvas class="st-ico" data-st-ico="${v}" width="72" height="72" aria-hidden="true"></canvas><span>${l}</span></button>`).join('')}</div></div>`}
 if(e.kind==='sreel')return `<div class="st-ed"><p class="st-note">Your shots in the carousel <small>empty ones use painted scenes</small></p><ul class="st-slots st-five">${[0,1,2,3,4].map(r=>slot(r,`Shot ${r+1}`)).join('')}</ul></div>`;
 return ''}
// small live previews of each icon in the picker
function paintStreetIcons(root){root?.querySelectorAll?.('canvas[data-st-ico]').forEach(cv=>{const c=cv.getContext('2d');c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,cv.width,cv.height);c.translate(cv.width/2,cv.height/2);stIcon(c,cv.dataset.stIco,cv.width*.62)})}
/* Glow cards editor: the search text, the channel name, then one block per row: its image (upload, drop, pick from the library,
   or the live video), its title, the word on its thumbnail and that word's style; rows can be added (up to 3), moved and removed. */
const GC_LOOKS=[['-1','Auto'],['0','Orange box'],['1','Yellow, black edge'],['2','White, red edge']];
const GC_FILL_LABELS=[['0','Warm brown'],['1','Ember'],['2','Charcoal'],['3','Cream']];
function glowCardsEditor(e,i){const imgs=(E()?.media?.()||[]).filter(m=>m.kind==='image'),url=id=>imgs.find(m=>m.id===id)?.url||'',show=e.layout!=='results';
 const rows=e.items.map((title,r)=>{const mid=e.images?.[r]||'',u=url(mid),open=ui.gcPick===`${e.id}:${r}`,lk=String([0,1,2,3].includes(e.looks?.[r])?e.looks[r]:show?0:-1);
  const opts=show?GC_FILL_LABELS:GC_LOOKS,lkv=show&&lk==='-1'?'0':lk;
  return `<li class="gc-row" data-row="${r}">
   <div class="gc-thumb${u?' has-img':''}${show?' is-show':''}" data-gc-drop data-index="${i}" data-row="${r}" title="Drop an image here">${u?`<img src="${esc(u)}" alt="">`:`<span>${ico(show?'image':'film')}<small>${show?'Gradient':'Live video'}</small></span>`}<b class="gc-num">${r+1}</b></div>
   <div class="gc-fields">
    <label>Title<input type="text" maxlength="70" value="${esc(title)}" data-gc="title" data-index="${i}" data-row="${r}"></label>
    <div class="gc-pair"><label>${show?'Big centre text':'Thumbnail word'}<input type="text" maxlength="${show?60:24}" placeholder="${show?'Same as title':'Auto'}" value="${esc(e.thumbs?.[r]||'')}" data-gc="word" data-index="${i}" data-row="${r}"></label>
    <label>${show?'Card colour':'Word style'}<select data-gc="look" data-index="${i}" data-row="${r}">${opts.map(([v,l])=>`<option value="${v}" ${v===lkv?'selected':''}>${l}</option>`).join('')}</select></label></div>
    ${show?`<div class="gc-pair"><label>Tags line<input type="text" maxlength="60" placeholder="Auto: channel · time" value="${esc(e.tags?.[r]||'')}" data-gc="tags" data-index="${i}" data-row="${r}"></label>
    <label>Status pill<input type="text" maxlength="24" placeholder="published" value="${esc(e.badges?.[r]||'')}" data-gc="badge" data-index="${i}" data-row="${r}"></label></div>`:''}
    <div class="gc-acts"><label class="gc-btn gc-up">${ico('image')} Upload<input type="file" accept="image/*" hidden data-gc-upload data-index="${i}" data-row="${r}"></label>
     <button type="button" class="gc-btn${open?' is-on':''}" data-tpl-action="gc-pick" data-index="${i}" data-row="${r}" ${imgs.length?'':'disabled title="No images in this project yet"'}>${ico('grid')} Library</button>
     ${mid?`<button type="button" class="gc-btn" data-tpl-action="gc-live" data-index="${i}" data-row="${r}">${ico(show?'x':'film')} ${show?'No image':'Live'}</button>`:''}
     <span class="gc-move"><button type="button" class="gc-ico" data-tpl-action="gc-move" data-dir="-1" data-index="${i}" data-row="${r}" ${r?'':'disabled'} aria-label="Move up">↑</button><button type="button" class="gc-ico" data-tpl-action="gc-move" data-dir="1" data-index="${i}" data-row="${r}" ${r<e.items.length-1?'':'disabled'} aria-label="Move down">↓</button><button type="button" class="gc-ico" data-tpl-action="gc-del" data-index="${i}" data-row="${r}" ${e.items.length>1?'':'disabled'} aria-label="Remove row">${ico('trash-2')}</button></span></div>
    ${open?`<div class="gc-lib" role="listbox" aria-label="Images in this project">${imgs.map(m=>`<button type="button" role="option" aria-selected="${m.id===mid}" class="${m.id===mid?'is-on':''}" data-tpl-action="gc-set" data-media="${esc(m.id)}" data-index="${i}" data-row="${r}" title="${esc(m.name||'Image')}"><img src="${esc(m.url)}" alt="${esc(m.name||'')}" loading="lazy"></button>`).join('')}</div>`:''}
   </div></li>`}).join('');
 return `<div class="gc-ed">
  <div class="gc-layout" role="radiogroup" aria-label="Card style">${[['showcase','Showcase cards'],['results','Video results']].map(([v,l])=>`<button type="button" role="radio" aria-checked="${(show?'showcase':'results')===v}" class="${(show?'showcase':'results')===v?'is-on':''}" data-tpl-action="gc-layout" data-value="${v}" data-index="${i}"><i class="gc-lay gc-lay-${v}" aria-hidden="true"></i>${l}</button>`).join('')}</div>
  <div class="gc-pair"><label>${show?'Small label':'Search bar text'}<input type="text" maxlength="160" placeholder="${show?'Above every title':'The topic'}" value="${esc(e.text)}" data-tpl-el="text" data-index="${i}"></label>
  <label>Channel name<input type="text" maxlength="90" placeholder="Your channel" value="${esc(e.sub)}" data-tpl-el="sub" data-index="${i}"></label></div>
  <ol class="gc-rows">${rows}</ol>
  ${e.items.length<3?`<button type="button" class="gc-add" data-tpl-action="gc-add" data-index="${i}">${ico('plus')} Add a ${show?'card':'row'}</button>`:''}
  <p class="gc-tip">${show?'Drop an image on a card to use it as its background (it gets a warm tint so the text stays readable).':'Drop an image on a thumbnail, upload one, or pick from your library. Rows without an image use your live video.'}</p></div>`}
// keep the per-row arrays in step with the titles
function gcRows(e){const n=e.kind==='sreel'?5:e.kind==='scall'?1:e.items.length;for(const k of ['thumbs','images','looks','tags','badges']){const a=Array.isArray(e[k])?e[k].slice(0,n):[];while(a.length<n)a.push(k==='looks'?-1:'');e[k]=a}return e}
function gcSetImage(i,r,id){editTemplate(t=>{const e=t.elements[i];if(!e)return;gcRows(e);e.images[r]=id||'';e.edited=true},{label:id?'Card image':'Card back to live video',final:true});ui.gcPick=null;rerender()}
async function gcUpload(i,r,file){if(!file)return;if(!/^image\//.test(file.type||'')){E().notify?.('Choose an image file (JPG, PNG, WebP or GIF)');return}
 const th=panelRoot?.querySelector(`.gc-thumb[data-index="${i}"][data-row="${r}"]`);th?.classList.add('is-busy');
 try{const id=await E().importImage(file);gcSetImage(i,r,id);E().notify?.('Image added to the card')}catch(err){th?.classList.remove('is-busy');E().notify?.(err?.message||'Couldn’t add that image')}}
const AI_IDEAS=['Neon night drive','Warm film look','Bold creator captions','Plum studio, serif titles','Keyword behind me on the beat'];
function aiMarkup(){const ready=claudeReady(),signedIn=!!Cloud()?.isConnected?.();
 if(!ready&&signedIn)return '';if(!ready)return `<section class="tpl-ai tpl-ai-locked"><span class="tpl-ai-mark" aria-hidden="true">${ico('sparkles')}</span><div class="tpl-ai-copy"><strong>Design with AI</strong><small>${signedIn?(ui.status?.claudeIssue==='key-rejected'?'AI unavailable right now':'Not set up on this server'):'Sign in to unlock'}</small></div>
  ${signedIn?`<span class="tpl-ai-info" tabindex="0" role="note" aria-label="${esc(claudeHint())}" title="${esc(claudeHint())}">${ico('circle-help')}</span>`:`<button class="tpl-ai-signin" type="button" data-tpl-action="sign-in">Sign in</button>`}</section>`;
 if(!ui.aiOpen&&!ui.brief&&ui.busy!=='custom')return `<button class="tpl-ai tpl-ai-collapsed" type="button" data-tpl-action="ai-open"><span class="tpl-ai-mark" aria-hidden="true">${ico('sparkles')}</span><span class="tpl-ai-placeholder">Describe a caption style for AI…</span><span class="tpl-ai-kbd" aria-hidden="true">${ico('arrow-up')}</span></button>`;
 return `<section class="tpl-ai tpl-ai-open"><div class="tpl-ai-bar"><span class="tpl-ai-mark" aria-hidden="true">${ico('sparkles')}</span>
  <textarea rows="1" maxlength="400" data-tpl-brief="create" aria-label="Describe a caption style for AI" placeholder="e.g. bold yellow, one word at a time">${esc(ui.brief)}</textarea>
  <button class="tpl-ai-go" type="button" data-tpl-action="create" ${ui.busy?'disabled':''} aria-label="Design with AI">${ui.busy==='custom'?'<span class="tpl-spin"></span>':ico('arrow-up')}</button></div>
  ${ui.brief?'':`<div class="tpl-ai-ideas" role="group" aria-label="Ideas">${AI_IDEAS.map(x=>`<button type="button" data-tpl-action="ai-idea" data-value="${esc(x)}">${esc(x)}</button>`).join('')}</div>`}
  <div class="tpl-ai-meta"><label class="tpl-switch" title="When you add a caption style, AI picks the key words and colour for your footage"><input type="checkbox" data-tpl-action="toggle-claude" ${ui.claudeOn?'checked':''}><span></span>AI key words</label></div></section>`}
function renderPanel(root){panelRoot=root;queueMicrotask(()=>paintStreetIcons(root));loadStatus();const t=E()?.template?.get?.();
 stopHover();disposePreviews(root);
 const active=document.activeElement,refocus=active&&root.contains(active)?(active.dataset.tplBrief?`[data-tpl-brief="${active.dataset.tplBrief}"]`:active.matches?.('.tpl-search input')?'.tpl-search input':null):null;
 root.innerHTML=`<div class="tpl-panel">
 <div class="tpl-top"><label class="tpl-search">${ico('search')}<input type="search" value="${esc(ui.query)}" placeholder="Search styles" aria-label="Search caption styles" autocomplete="off"></label>
  <button class="tpl-gallery-btn" type="button" data-tpl-action="gallery" aria-label="Show all caption styles" title="Show all">${ico('maximize')}</button></div>
 ${aiMarkup()}
 ${t?inUseMarkup(t):''}
 <div class="tpl-browse"><div class="tpl-browse-head"><span>${t?'Change style':'Styles'}</span><small class="tpl-count" role="status"></small><div class="tpl-view" role="group" aria-label="Layout"><button type="button" data-tpl-action="view" data-value="grid" aria-pressed="${ui.view==='grid'}" title="Grid">${ico('grid')}</button><button type="button" data-tpl-action="view" data-value="list" aria-pressed="${ui.view==='list'}" title="List">${ico('list')}</button></div></div>${filterMarkup(ui.filter)}</div>
 <div class="tpl-grid${ui.view==='list'?' is-list':''}">${Catalog.TEMPLATES.map(d=>cardMarkup(d)).join('')}</div>
 <p class="tpl-empty" hidden>No caption styles match. <button type="button" data-tpl-action="clear-search">Clear search</button></p></div>`;
 applyPanelFilter(root,false);paintThumbs(root);mountSwatches(root);
 if(refocus){const el=root.querySelector(refocus);if(el){el.focus({preventScroll:true});if(el.setSelectionRange){const n=el.value.length;el.setSelectionRange(n,n)}}}
 autosize(root.querySelector('[data-tpl-brief="create"]'))}
function matchesQuery(d,q){if(!q)return true;q=q.toLowerCase();return (d.name+' '+d.desc+' '+(d.needsSubject?'depth behind':'')).toLowerCase().includes(q)}
function applyPanelFilter(root=panelRoot,reconcile=true){if(!root)return;let n=0;root.querySelectorAll('.tpl-grid .tpl-card').forEach(card=>{const d=Catalog.get(card.dataset.tpl);card.hidden=!(d&&inFilter(d,ui.filter)&&matchesQuery(d,ui.query));if(!card.hidden)n++});
 const c=root.querySelector('.tpl-count');if(c)c.textContent=n===Catalog.TEMPLATES.length?`${n}`:`${n} of ${Catalog.TEMPLATES.length}`;const empty=root.querySelector('.tpl-empty');if(empty)empty.hidden=n>0;
 root.querySelectorAll('[data-tpl-action="filter"]').forEach(b=>{const on=b.dataset.value===ui.filter;b.classList.toggle('is-on',on);b.setAttribute('aria-pressed',String(on))});if(reconcile)reconcilePreviews()}
function autosize(ta){if(!ta)return;ta.style.height='auto';ta.style.height=Math.min(ta.scrollHeight,120)+'px'}
function filterMarkup(value,gallery=false){return `<div class="tpl-filters" role="group" aria-label="Filter caption styles">${FILTERS.map(([v,l])=>`<button type="button" aria-pressed="${value===v}" class="${value===v?'is-on':''}" data-tpl-action="${gallery?'gallery-filter':'filter'}" data-value="${v}">${l}</button>`).join('')}</div>`}

/* ---------- Detail sheet: big preview, what's inside, apply ---------- */
const VARIANT_LABEL={pill:'Key-word highlight',pillword:'Word-by-word highlight',box:'Box',karaoke:'Karaoke',minimal:'Minimal',outline:'Outline'};
const SCENE_LABEL={srim:'Rim light',scall:'Incoming call',sreel:'Colour reel',sghost:'Ghost number',slist:'Followers list',sicon:'Calendar pop',swhip:'Whip pan',steps:'Steps card',hero:'Hero word',intro:'Opening sweep',ptitle:'Title card',gzoom:'Punch-in zoom',gfollow:'Follow card',gnumber:'Numbered point',gcards:'Glow cards',gflare:'Orange flare',pcollage:'Cut-out collage',pintro:'Paper opening',pend:'Paper ending',pstamp:'Number stamp',pnote:'News clipping',pstrips:'Word strips',pdoodle:'Question doodle',poutline:'Person outline',ptear:'Torn paper',outro:'Closing sweep',player:'Player card',search:'Search card',line:'Time line',list:'List card',carry:'List chips',statement:'Main idea',emph:'Emphasis word',rows:'Stacked rows',question:'Question panel',path:'Dashed path',title:'Closing title'};
const SCENE_TEXT=new Set(['gfollow','gnumber','ptitle','pstamp','pnote','steps','hero','player','search','list','statement','emph','rows','question','title']),SCENE_SUB=new Set(['player','search','emph','question','hero']),SCENE_ITEMS=new Set(['gcards','list','carry','rows','steps','pstrips','pdoodle','pcollage']);
const ELEMENT_LABEL={scene:'Scene',headline:'Kinetic headline',keyword:'Beat keyword',glassCard:'Frosted card',phoneCard:'Phone card',captions:'Captions',steps:'Progress steps',counter:'Counter',chips:'Tag chips',streaks:'Light streaks',lowerThird:'Lower third',cta:'Call to action',badge:'Badge',flash:'Beat flash',quote:'Pull quote',dateStamp:'Date stamp'};
const EL_ICON={scene:'sparkles',headline:'type',keyword:'zap',glassCard:'layout',phoneCard:'monitor-play',captions:'captions',steps:'sliders-horizontal',counter:'grid',chips:'link',streaks:'sparkles',lowerThird:'overlay',cta:'mouse-pointer-2',badge:'plus',flash:'zap',quote:'pencil',dateStamp:'film'};
/* Detail sheet: plain-language traits of the design, and a live "Try it" (your words, colour, typeface on the swatch). */
const HI_LABEL={pill:'Rounded pill',box:'Solid box',fill:'Colour fill',tag:'Tilted tag',underline:'Underline',glow:'Neon glow',invert:'Inverted box',marker:'Highlighter',text:'Coloured word',outline:'Outline'};
function traits(d){const D=CAP_DESIGNS[d.design]||CAP_DESIGNS.pop;
 const motion=D.reveal==='letter'?'Types out':D.reveal==='single'?'One word at a time':{pop:'Pops in',slide:'Glides word to word',wipe:'Wipes in',flicker:'Flickers on',fade:'Soft fade'}[D.motion]||(D.hi==='fill'?'Fills as spoken':'Steady subtitle');
 const type=D.font==='condensed'?'Tall condensed':D.font==='serif'?(D.italic?'Serif italic':'Serif'):D.font==='mono'?'Typewriter mono':(D.weight||900)>=850?'Heavy sans':'Clean sans';
 return [['Highlight',`${HI_LABEL[D.hi]||'Accent'} · ${D.follow?'each word':'key word'}`],['Motion',motion],['Type',`${type} · ${D.case==='upper'?'CAPS':D.case==='lower'?'lowercase':'Sentence case'}`],['Best for',`${ratioWord(d.ratio)} ${d.ratio}`]]}
function tryAccents(d){return [...new Set([d.style.accent,'#c6f432','#ffd60a','#ff3d8b','#2f7bff','#ff6b2c','#ffffff'].map(c=>c.toLowerCase()))].slice(0,7)}
function refreshTry(){const el=document.querySelector('.tpl-detail');if(!el)return;const d=Catalog.get(el.dataset.id);if(!d)return;
 for(const it of SW.items.values())if(it.cv.dataset.detail&&it.cv.isConnected){const sp=swatchSpec(it.cv.dataset.tpl,'detail');if(sp){it.sp=sp;it.state=0;it.t0=performance.now()/1000;paintSwatch(it)}}
 el.querySelectorAll('[data-tpl-action="try-accent"]').forEach(b=>{const on=b.dataset.value===(ui.tryAccent||d.style.accent).toLowerCase();b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1});
 el.querySelectorAll('[data-tpl-action="try-font"]').forEach(b=>{const on=b.dataset.value===(ui.tryFont||'');b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1});
 placeSegInd(el);const rs=el.querySelector('.tpl-try-reset');if(rs)rs.hidden=!(ui.tryAccent||ui.tryFont||ui.tryText);
 const custom=el.querySelector('[data-tpl-try="accent"]');if(custom&&document.activeElement!==custom)custom.value=ui.tryAccent||d.style.accent;
 el.querySelector('.tpl-try-custom')?.style.setProperty('--c',ui.tryAccent&&!tryAccents(d).includes(ui.tryAccent)?ui.tryAccent:'');
 const clr=el.querySelector('[data-tpl-action="try-clear"]');if(clr)clr.hidden=!ui.tryText;const note=el.querySelector('.tpl-try-note');if(note)note.hidden=!(ui.tryAccent||ui.tryFont)}
// Typeface row: a highlight that slides to the chosen option (and follows the grid when it wraps on phones).
function placeSegInd(root){const g=root?.querySelector('.tpl-try-fonts');if(!g)return;const ind=g.querySelector('.tpl-seg-ind'),b=g.querySelector('[aria-checked="true"]');if(!ind||!b)return;
 ind.style.transform=`translate3d(${b.offsetLeft}px,${b.offsetTop}px,0)`;ind.style.width=`${b.offsetWidth}px`;ind.style.height=`${b.offsetHeight}px`;
 if(!g._ro){g._ro=new ResizeObserver(()=>{g.classList.add('no-anim');placeSegInd(root);requestAnimationFrame(()=>g.classList.remove('no-anim'))});g._ro.observe(g)}}
function pulseSwatch(){const t=document.querySelector('.tpl-detail .tpl-detail-media .tpl-thumb');t?.animate?.([{transform:'scale(.985)'},{transform:'scale(1)'}],{duration:260,easing:'cubic-bezier(.2,.8,.2,1)'})}
// Arrow keys move through a radio group (colours, typefaces) instead of switching styles.
function radioKeys(e){const g=e.target.closest?.('.tpl-detail [role="radiogroup"]');if(!g||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))return false;
 const items=[...g.querySelectorAll('[role="radio"]')],i=items.indexOf(e.target.closest('[role="radio"]'));if(i<0)return false;e.preventDefault();
 const n=e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowRight'||e.key==='ArrowDown'?1:-1)+items.length)%items.length;items[n].focus();items[n].click();return true}
function onTryInput(ev){const t=ev.target;if(t.dataset.tplTry==='text'){ui.tryText=t.value.replace(/\s+/g,' ').slice(0,60);refreshTry()}else if(t.dataset.tplTry==='accent'){ui.tryAccent=t.value.toLowerCase();refreshTry()}}
function detailMarkup(d){const current=E()?.template?.get?.()?.id===d.id;const inside=[...new Set((Catalog.build(d.id,{duration:12,title:'Preview'})?.elements||[]).map(e=>e.type))];
 const list=visibleIds(),i=list.indexOf(d.id);const ready=claudeReady()&&ui.claudeOn;
 return `<div class="tpl-detail-backdrop" data-tpl-action="close-detail"></div>
 <section class="tpl-detail-sheet" role="dialog" aria-modal="true" aria-labelledby="tplDetailTitle" tabindex="-1">
  <div class="tpl-detail-media"><article class="tpl-card tpl-card-detail" data-tpl="${esc(d.id)}"><div class="tpl-thumb tpl-swatch" style="--bg:${esc(d.thumb?.bg||'#1b1c1e')}"><canvas class="mt-cap" data-tpl="${esc(d.id)}" data-detail="1" aria-hidden="true"></canvas><span class="tpl-detail-badge">${esc(designLabel(d))}</span></div></article></div>
  <div class="tpl-detail-info">
   <div class="tpl-detail-top"><span class="tpl-kicker">${esc(capKind(d).label)} captions · ${esc(d.ratio)}</span><div class="tpl-detail-nav"><span class="tpl-detail-count" aria-label="Style ${i+1} of ${list.length}">${i+1}<i>/</i>${list.length}</span>
    <button class="tpl-round" type="button" data-tpl-action="detail-step" data-step="-1" aria-label="Previous style" ${i<=0?'disabled':''}>${ico('chevron-down')}</button>
    <button class="tpl-round" type="button" data-tpl-action="detail-step" data-step="1" aria-label="Next style" ${i>=list.length-1?'disabled':''}>${ico('chevron-down')}</button>
    <button class="tpl-round" type="button" data-tpl-action="close-detail" aria-label="Close preview">${ico('x')}</button></div></div>
   <h2 id="tplDetailTitle">${esc(d.name)}${d.tag?` <em>${esc(d.tag)}</em>`:''}</h2>
   <p class="tpl-detail-desc">${esc(d.desc)}</p>
   ${d.needsSubject?`<p class="tpl-detail-note">${ico('layers')}<span>Text sits behind the person. Separation runs on this device, so no frames are uploaded.</span></p>`:''}
   <dl class="tpl-traits">${traits(d).map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
   <section class="tpl-try" aria-label="Try this style">
    <div class="tpl-try-head"><h3>Try it</h3><button type="button" class="tpl-try-reset" data-tpl-action="try-reset" ${ui.tryAccent||ui.tryFont||ui.tryText?'':'hidden'}>${ico('rotate-ccw')}Reset</button></div>
    <label class="tpl-try-text">${ico('type')}<input type="text" maxlength="60" placeholder="Type a line to preview it in ${esc(d.name)}" value="${esc(ui.tryText)}" data-tpl-try="text" aria-label="Preview text" autocomplete="off" spellcheck="false"><button type="button" data-tpl-action="try-clear" aria-label="Clear preview text" ${ui.tryText?'':'hidden'}>${ico('x')}</button></label>
    <div class="tpl-try-row" role="radiogroup" aria-label="Highlight colour">${tryAccents(d).map(c=>`<button type="button" role="radio" class="tpl-try-dot" style="--c:${c};--ck:${lum(c)>.45?'#111':'#fff'}" data-tpl-action="try-accent" data-value="${c}" aria-checked="${c===(ui.tryAccent||d.style.accent).toLowerCase()}" tabindex="${c===(ui.tryAccent||d.style.accent).toLowerCase()?0:-1}" title="${c===d.style.accent.toLowerCase()?'Original colour':c}" aria-label="Highlight ${c}${c===d.style.accent.toLowerCase()?' (original)':''}"></button>`).join('')}<label class="tpl-try-dot tpl-try-custom" title="Any colour"><input type="color" value="${esc(ui.tryAccent||d.style.accent)}" data-tpl-try="accent" aria-label="Custom highlight colour"></label></div>
    <div class="tpl-try-fonts" role="radiogroup" aria-label="Typeface"><i class="tpl-seg-ind" aria-hidden="true"></i>${[['','Original'],...Catalog.FONTS.map(f=>[f,f==='condensed'?'Bold':f[0].toUpperCase()+f.slice(1)])].map(([f,l])=>`<button type="button" role="radio" data-tpl-action="try-font" data-value="${f}" aria-checked="${(ui.tryFont||'')===f}" tabindex="${(ui.tryFont||'')===f?0:-1}" title="${f?l:`The style's own typeface (${esc(traits(d)[2][1].split(' · ')[0])})`}"${f?` style="font-family:${esc(FONT_STACK[f])};font-weight:${f==='sans'?800:FONT_WEIGHT[f]}"`:''}>${l}</button>`).join('')}</div>
    <p class="tpl-try-note" ${ui.tryAccent||ui.tryFont?'':'hidden'}>${ico('check')}Your colour and typeface are used when you add this style.</p>
   </section>
   <div class="tpl-detail-actions"><button class="tpl-primary" type="button" data-tpl-action="apply" data-from="detail" data-id="${esc(d.id)}" ${ui.busy?'disabled':''}>${ui.busy===d.id?'<span class="tpl-spin"></span>Fitting…':d.theme?`${ico('sparkles')} ${current?'Re-apply to my video':'Apply to my video'}`:`${ready?ico('sparkles')+' ':''}${current?'Re-apply':'Add captions'}${ready?' with AI':''}`}</button>${d.theme?`<button class="tpl-secondary" type="button" data-tpl-action="apply-graphics" data-id="${esc(d.id)}" ${ui.busy?'disabled':''} title="Adds the scenes and keeps the captions you have now">${ico('sparkles')} Graphics only · keep my captions</button>`:''}
   <p class="tpl-hint">${esc(d.theme?'Free: laid out from your own words, no Fuel used. Scenes appear only where your speech gives them a reason.':ready?'AI picks the key words to highlight from your transcript.':'Captions follow your speech and highlight its key words.')}<span class="tpl-keys"><kbd>←</kbd><kbd>→</kbd> browse</span></p></div>
  </div></section>`}
function visibleIds(){const scope=document.querySelector('.tpl-gallery')||panelRoot;const cards=scope?[...scope.querySelectorAll('.tpl-card[data-tpl]:not([hidden])')].filter(c=>!c.closest('.tpl-detail')):[];const ids=cards.map(c=>c.dataset.tpl);return ids.length?ids:Catalog.TEMPLATES.map(t=>t.id)}
function openDetail(id){const d=Catalog.get(id);if(!d)return;let el=document.querySelector('.tpl-detail');const fresh=!el;
 if(fresh){el=document.createElement('div');el.className='tpl-detail';el._opener=document.activeElement;document.body.appendChild(el);el.addEventListener('click',onClick);
  el._inert=[...document.body.children].filter(n=>n!==el&&!n.inert);for(const n of el._inert)n.inert=true;el._overflow=document.body.style.overflow;document.body.style.overflow='hidden';
  const onKey=e=>{e.stopPropagation();if(radioKeys(e))return;if(e.key==='Escape'){e.preventDefault();closeDetail()}else if(e.key==='ArrowRight'||e.key==='ArrowLeft'){if(/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName))return;e.preventDefault();stepDetail(e.key==='ArrowRight'?1:-1)}
   else if(e.key==='Tab'){const b=[...el.querySelectorAll('button:not(:disabled)')].filter(x=>x.getClientRects().length),f=b[0],l=b.at(-1);if(e.shiftKey&&document.activeElement===f){e.preventDefault();l?.focus()}else if(!e.shiftKey&&document.activeElement===l){e.preventDefault();f?.focus()}}};
  document.addEventListener('keydown',onKey,true);el._onKey=onKey}
 if(el.dataset.id!==id){ui.tryAccent=null;ui.tryFont=null}if(fresh)el.addEventListener('input',onTryInput);
 disposePreviews(el);el.dataset.id=id;el.innerHTML=detailMarkup(d);el.querySelector('.tpl-try-fonts')?.classList.add('no-anim');requestAnimationFrame(()=>{placeSegInd(el);requestAnimationFrame(()=>el.querySelector('.tpl-try-fonts')?.classList.remove('no-anim'))});paintThumbs(el);mountSwatches(el);
 const entry=previewEntries.get(el.querySelector('video[data-tpl-video]'));if(entry){entry.manual=true;entry.ratio=1;reconcilePreviews()}
 (el.querySelector('.tpl-primary')||el.querySelector('.tpl-detail-sheet')).focus({preventScroll:true})}
function stepDetail(step){const el=document.querySelector('.tpl-detail');if(!el)return;const ids=visibleIds(),i=ids.indexOf(el.dataset.id),next=ids[i+step];if(next)openDetail(next)}
function closeDetail(){const el=document.querySelector('.tpl-detail');if(!el)return;disposePreviews(el);document.removeEventListener('keydown',el._onKey,true);for(const n of el._inert||[])n.inert=false;document.body.style.overflow=el._overflow||'';el.remove();if(el._opener?.isConnected)el._opener.focus({preventScroll:true});reconcilePreviews()}

/* Keep decoding bounded and never fetch video for a card that has not been seen. */
const previewRoots=new Map(),previewEntries=new WeakMap();
const previewMotion=matchMedia('(prefers-reduced-motion:reduce)'),previewNarrow=matchMedia('(max-width:700px)');
function disposePreviews(root){const session=previewRoots.get(root);if(!session)return;session.observer?.disconnect();for(const entry of session.entries){entry.wanted=false;entry.request=(entry.request||0)+1;entry.video.pause();previewEntries.delete(entry.video)}previewRoots.delete(root);if(hoverAnim&&!hoverAnim.card.isConnected)hoverAnim=null}
function syncPreviewButton(entry){const {video,card}=entry,playing=!video.paused&&!video.ended,button=card.querySelector('.tpl-preview-toggle'),name=Catalog.get(video.dataset.tplVideo)?.name||'Template';
 card.classList.toggle('is-playing',playing);if(!button)return;button.setAttribute('aria-label',entry.failed?'Preview unavailable':`${playing?'Pause':'Play'} ${name} preview`);button.setAttribute('aria-pressed',String(playing))}
function setPreviewPlayback(entry,play){if(entry.wanted===play)return;entry.wanted=play;const v=entry.video,request=entry.request=(entry.request||0)+1;
 if(!play){v.pause();return}if(!v.getAttribute('src'))v.src=v.dataset.src;
 v.play().catch(()=>{if(!entry.wanted||entry.request!==request)return;entry.wanted=false;entry.blocked=true;syncPreviewButton(entry)})}
function reconcilePreviews(){const gallery=document.querySelector('.tpl-detail')||document.querySelector('.tpl-gallery'),candidates=[];
 for(const [root,session] of previewRoots){if(!root.isConnected||session.entries.every(entry=>!root.contains(entry.video))){disposePreviews(root);continue}
  for(const entry of session.entries){const eligible=!document.hidden&&entry.ratio>.15&&!entry.card.hidden&&!entry.failed&&!entry.hold&&(!gallery||root===gallery);
   if(eligible&&(entry.manual||(!previewMotion.matches&&!navigator.connection?.saveData&&!entry.blocked)))candidates.push(entry);
   else setPreviewPlayback(entry,false)}}
 candidates.sort((a,b)=>Number(b.manual)-Number(a.manual)||Number(b.hovered)-Number(a.hovered)||b.ratio-a.ratio);
 const limit=previewNarrow.matches?1:3;for(let i=0;i<candidates.length;i++)setPreviewPlayback(candidates[i],i<limit)}
function paintThumbs(root){disposePreviews(root);const entries=[];
 for(const video of root.querySelectorAll('video[data-tpl-video]')){const card=video.closest('.tpl-card'),entry={video,card,ratio:0,wanted:false,hold:false,manual:false,blocked:false,failed:false,hovered:false};entries.push(entry);previewEntries.set(video,entry);
  video.addEventListener('loadeddata',()=>card.classList.add('is-ready'));
  video.addEventListener('playing',()=>{card.classList.add('is-ready');syncPreviewButton(entry)});
  video.addEventListener('pause',()=>syncPreviewButton(entry));
  video.addEventListener('timeupdate',()=>{card.querySelector('.tpl-preview-toggle')?.style.setProperty('--p',video.duration?(video.currentTime/video.duration).toFixed(4):0);const progress=card.querySelector('.tpl-preview-progress i');if(progress)progress.style.transform=`scaleX(${video.duration?clamp(video.currentTime/video.duration):0})`});
  video.addEventListener('error',()=>{entry.failed=true;entry.wanted=false;video.pause();card.classList.remove('is-ready');const button=card.querySelector('.tpl-preview-toggle');if(button){button.disabled=true;button.setAttribute('aria-label','Preview unavailable')}reconcilePreviews()},{once:true})}
 const observer='IntersectionObserver' in window?new IntersectionObserver(changes=>{for(const change of changes){const entry=previewEntries.get(change.target);if(entry)entry.ratio=change.isIntersecting?change.intersectionRatio:0}reconcilePreviews()},{threshold:[0,.15,.35,.6,1]}):null;
 previewRoots.set(root,{entries,observer});for(const entry of entries){if(observer)observer.observe(entry.video);else entry.ratio=1}reconcilePreviews()}
function togglePreview(card){const entry=previewEntries.get(card.querySelector('video[data-tpl-video]'));if(!entry||entry.failed)return;
 const play=entry.video.paused;entry.hold=!play;entry.manual=play;entry.blocked=false;
 if(play){for(const session of previewRoots.values())for(const other of session.entries)if(other!==entry)other.manual=false}reconcilePreviews()}
document.addEventListener('visibilitychange',reconcilePreviews);
previewMotion.addEventListener('change',reconcilePreviews);previewNarrow.addEventListener('change',reconcilePreviews);navigator.connection?.addEventListener('change',reconcilePreviews);
// Panels can be closed or switched by the editor without another template render.
const previewCleanup=new MutationObserver(()=>{if(previewRoots.size)reconcilePreviews()});
previewCleanup.observe(document.body,{childList:true});
const previewPanel=document.getElementById('assetContent');if(previewPanel)previewCleanup.observe(previewPanel,{childList:true});
let hoverAnim=null;
function startHover(card){if(hoverAnim?.card===card)return;stopHover();const video=card.querySelector('video[data-tpl-video]'),entry=previewEntries.get(video);if(!entry)return;entry.hovered=true;hoverAnim={card,video};reconcilePreviews()}
function stopHover(){if(!hoverAnim)return;const entry=previewEntries.get(hoverAnim.video);if(entry)entry.hovered=false;hoverAnim=null;reconcilePreviews()}

/* ---------- Gallery modal ---------- */
function openGallery(){closeGallery();const opener=document.activeElement,el=document.createElement('div');el.className='tpl-gallery';el.innerHTML=`<div class="tpl-gallery-backdrop" data-tpl-action="close-gallery"></div><section class="tpl-gallery-sheet" role="dialog" aria-modal="true" aria-labelledby="tplGalleryTitle" tabindex="-1">
 <header><div><span class="tpl-kicker">Caption styles</span><h2 id="tplGalleryTitle">Find your caption style.</h2><p>Each style plays like speech. Open one for the details, or use it straight away.</p></div>
 <div class="tpl-gallery-nav"><button class="tpl-round" type="button" data-tpl-action="close-gallery" aria-label="Close gallery">${ico('x')}</button></div></header>
 <div class="tpl-gallery-toolbar">${filterMarkup('all',true)}<span class="tpl-gallery-count" role="status">${Catalog.TEMPLATES.length} caption styles</span></div>
 <div class="tpl-gallery-row">${Catalog.TEMPLATES.map(d=>cardMarkup(d,true)).join('')}</div></section>`;
 document.body.appendChild(el);mountSwatches(el);el.addEventListener('click',onClick);el.addEventListener('pointerover',onOver);el.addEventListener('pointerout',onOut);
 el.addEventListener('focusin',onOver);el.addEventListener('focusout',onOut);
 el._opener=opener;el._overflow=document.body.style.overflow;document.body.style.overflow='hidden';
 el._inert=[...document.body.children].filter(node=>node!==el&&!node.inert);for(const node of el._inert)node.inert=true;
 const onKey=e=>{if(document.querySelector('.tpl-detail'))return;e.stopPropagation();if(e.key==='Escape'){e.preventDefault();closeGallery()}
  else if(e.key==='Tab'){const buttons=[...el.querySelectorAll('button:not(:disabled)')].filter(b=>b.getClientRects().length),first=buttons[0],last=buttons.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}};
 document.addEventListener('keydown',onKey,true);el._onKey=onKey;paintThumbs(el);el.querySelector('.tpl-round')?.focus()}
function closeGallery(){const el=document.querySelector('.tpl-gallery');if(!el)return;stopHover();disposePreviews(el);document.removeEventListener('keydown',el._onKey,true);document.body.style.overflow=el._overflow||'';for(const node of el._inert||[])node.inert=false;el.remove();if(el._opener?.isConnected)el._opener.focus({preventScroll:true});reconcilePreviews()}
function filterGallery(value){const gallery=document.querySelector('.tpl-gallery');if(!gallery)return;
 gallery.querySelectorAll('[data-tpl-action="gallery-filter"]').forEach(button=>{const on=button.dataset.value===value;button.classList.toggle('is-on',on);button.setAttribute('aria-pressed',String(on))});
 let count=0;gallery.querySelectorAll('.tpl-card').forEach(card=>{card.hidden=!inFilter(Catalog.get(card.dataset.tpl),value);if(!card.hidden)count++});gallery.querySelector('.tpl-gallery-count').textContent=`${count} caption style${count===1?'':'s'}`;reconcilePreviews()}


/* ---------- Working animation: the preview shows caption work the way it shows the AI Director's ---------- */
const FX=()=>E()?.fx;
function fxCaptions(name,{ai=false,accent}={}){return FX()?.start({kinds:['caption'],rows:['text'],text:'word by word',accent,chips:[['CC',name],...(ai?[['✦','AI fit']]:[])]})}
/* ---------- Automatic transcription for captions and speech-synced headlines ---------- */
const tx={running:false,total:0,done:0,progress:0,error:'',for:null};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const needsSpeech=t=>!!t&&t.elements.some(e=>e.type==='captions'&&!e.words?.length);
function speechAssets(){const media=new Map((E().media()||[]).map(m=>[m.id,m]));return [...new Set(E().snapshot().clips.filter(c=>c.kind==='video'&&c.mediaId).map(c=>c.mediaId))].filter(id=>{const a=media.get(id)?.analysis;return !a?.transcribed&&a?.hasAudio!==false})}
const canTranscribe=()=>!!Cloud()?.isConnected?.()&&!!ui.status?.transcription;
async function ensureTranscripts(auto=true){const t=E().template.get();if(tx.running)return;if(!t||!canTranscribe())return FX()?.cancel();const need=speechAssets();
 if(!need.length){if(needsSpeech(t)){if(!FX()?.active?.())fxCaptions(t.name,{accent:t.style?.accent});FX()?.set('apply','Timing every word',.85);await refreshFromTranscript();FX()?.done('Captions synced');FX()?.end(['text'])}return}
 const C=Cloud(),pid=C.project().id;Object.assign(tx,{running:true,total:need.length,done:0,progress:0,error:'',for:t.id});rerender();
 if(!FX()?.active?.())fxCaptions(t.name,{accent:t.style?.accent});FX()?.set('analyze','Transcribing speech',.4);
 for(const id of need){try{await C.api(`/api/projects/${pid}/assets/${id}/analysis`,{method:'POST',body:{kind:'transcribe'}})}catch(e){if(e.status!==409)tx.error=e.message}}
 const t0=Date.now();
 while(Date.now()-t0<300000&&!tx.error){await wait(2500);let r;try{r=await C.api(`/api/projects/${pid}/intelligence`)}catch{continue}
  const by=new Map(r.analyses.map(a=>[a.assetId,a])),tasks=r.tasks.filter(k=>need.includes(k.assetId)&&k.kind==='transcribe');
  tx.done=need.filter(id=>by.get(id)?.transcribed).length;const active=tasks.filter(k=>k.status==='running'||k.status==='queued');
  tx.progress=Math.round((tx.done+active.reduce((n,k)=>n+(k.progress||0)/100,0))/need.length*100);updateTxStrip();FX()?.set('analyze',`Transcribing speech · ${tx.progress}%`,.4+.42*tx.progress/100);
  if(tx.done===need.length)break;
  const failed=tasks.filter(k=>k.status==='failed');if(failed.length&&!active.length&&tx.done+failed.length>=need.length){tx.error=failed[0].error||'Transcription failed';break}}
 tx.running=false;
 if(tx.done>0&&E().template.get()?.id===tx.for){FX()?.set('apply','Timing every word',.9);await refreshFromTranscript();FX()?.done('Captions synced');FX()?.end(['text'])}
 else{FX()?.cancel();if(tx.error&&!auto)E().notify(tx.error)}
 rerender()}
/** Re-lay the template with the transcript: captions get word timings; local layouts also get speech-synced headlines. Style edits are kept. */
async function refreshFromTranscript(){const cur=E().template.get();if(!cur||cur.id==='custom'||!Catalog.get(cur.id))return;const C=Cloud();
 try{await C.saveNow?.();const r=await C.api(`/api/projects/${C.project().id}/template`,{method:'POST',body:{mode:'apply',templateId:cur.id,engine:'local',brief:''}});
  const fresh=r.template;if(!fresh?.elements?.length)return;let next;
  if(cur.engine==='claude'){const caps=fresh.elements.filter(e=>e.type==='captions');next={...cur,elements:cur.elements.map(e=>e.type==='captions'?{...e,words:(caps.find(c=>Math.abs(c.start-e.start)<1)||caps[0])?.words||e.words}:e)}}
  else if(Catalog.get(cur.id)?.theme)next={...mergeTheme(cur,fresh),style:cur.style,grade:cur.grade,engine:cur.engine};
  else{const cc=cur.elements.find(e=>e.type==='captions');next={...fresh,style:cur.style,grade:cur.grade,engine:cur.engine,elements:fresh.elements.map(e=>e.type==='captions'&&cc?{...e,...['y','x','scale'].reduce((o,k)=>Number.isFinite(cc[k])?{...o,[k]:cc[k]}:o,{}),...(cc.off?{off:true}:{})}:e)};
   // theme graphics on top of another caption style ("Graphics only"): lay the scenes out again from the same transcript
   if(cur.theme&&Catalog.get(cur.theme.id)){try{const g=await C.api(`/api/projects/${C.project().id}/template`,{method:'POST',body:{mode:'apply',templateId:cur.theme.id,engine:'local',brief:''}});next=mergeTheme(next,g.template,{graphicsOnly:true})}catch{next={...next,elements:[...next.elements,...cur.elements.filter(e=>e.type==='scene')],theme:cur.theme}}}}
  E().template.set(Catalog.sanitize(next),'Captions synced to speech');templateRevision++;E().notify(`Captions and headlines synced to ${r.grounding?.words||'your'} spoken words`)}
 catch(e){E().notify(e.message||'Could not sync captions')}}
function txStripMarkup(){const t=E()?.template?.get?.();if(!t)return '';
 if(tx.running)return `<div class="tpl-tx is-running" role="status"><span class="tpl-spin"></span><div><strong>Transcribing speech</strong><small>Captions and headlines sync when it finishes</small><span class="tpl-tx-bar"><i style="width:${Math.max(4,tx.progress)}%"></i></span></div></div>`;
 if(!needsSpeech(t))return '';
 if(canTranscribe()&&speechAssets().length)return `<div class="tpl-tx${tx.error?' is-error':''}"><span class="tpl-tx-ico">${ico(tx.error?'alert-triangle':'captions')}</span><div><strong>${tx.error?'Transcription failed':'Captions need speech'}</strong><small title="${esc(tx.error||'')}">${tx.error?'The speech service didn\'t respond. Retry in a moment.':'Transcribe once and every word gets timed'}</small></div><button type="button" class="tpl-tx-go" data-tpl-action="transcribe">${tx.error?'Retry':'Transcribe'}</button></div>`;
 return `<div class="tpl-tx"><span class="tpl-tx-ico">${ico('captions')}</span><div><strong>Captions need speech</strong><small>${!Cloud()?.isConnected?.()?'Sign in to transcribe your clip automatically':ui.status?.transcription?'This clip has no speech to caption':'Speech transcription is not set up on this server'}</small></div></div>`}
function updateTxStrip(){const el=panelRoot?.querySelector('.tpl-tx');if(!el)return rerender();const bar=el.querySelector('.tpl-tx-bar i');if(bar)bar.style.width=Math.max(4,tx.progress)+'%'}

/* ---------- Actions ---------- */
function timelineCtx(){const st=E().template.context();return st}
/* Re-applying a theme keeps your work: scenes you edited, moved or hid stay (fresh scenes that would collide with them are
   dropped), and your caption position, size and look carry over. "Graphics only" adds the theme's scenes and keeps your current
   captions as they are (or adds hidden ones when there are none, so the transcript still drives the scenes). */
const SINGLE_SCENES=new Set(['intro','outro','list','carry','statement','question','title']);
function mergeTheme(cur,fresh,{graphicsOnly=false}={}){if(!fresh)return fresh;const fs=fresh.elements.filter(e=>e.type==='scene'),tid=fresh.theme?.id;
 const keep=(cur?.elements||[]).filter(e=>e.type==='scene'&&(e.edited||e.off)&&(cur.theme?.id||'')===(tid||''));const ov=(a,b)=>a.start<b.start+b.duration&&b.start<a.start+a.duration;
 const scenes=[...keep,...fs.filter(f=>!keep.some(k=>k.kind===f.kind&&(ov(k,f)||SINGLE_SCENES.has(f.kind))||(!k.off&&k.kind!=='intro'&&f.kind!=='intro'&&ov(k,f))))].sort((a,b)=>a.start-b.start);
 const curCaps=(cur?.elements||[]).filter(e=>e.type==='captions');
 if(graphicsOnly){if(curCaps.length)return {...cur,elements:[...cur.elements.filter(e=>e.type!=='scene'),...scenes],theme:fresh.theme};
  return {...fresh,elements:[...fresh.elements.filter(e=>e.type==='captions').map(e=>({...e,off:true})),...scenes]}}
 const sameTheme=cur&&cur.id===fresh.id,cc=curCaps[0];
 const caps=fresh.elements.filter(e=>e.type==='captions').map(e=>{if(!cc)return e;const o={...e};for(const k of ['y','x','scale'])if(Number.isFinite(cc[k]))o[k]=cc[k];if(cc.off)o.off=true;if(sameTheme)for(const k of ['position','font','size','textColor','highlightColor','backdropColor','emphasis'])if(cc[k]!==undefined)o[k]=cc[k];return o});
 return {...fresh,...(sameTheme?{style:cur.style,grade:cur.grade}:{}),elements:[...caps,...scenes]}}
async function applyTemplate(id,{graphicsOnly=false}={}){const d=Catalog.get(id);if(!d||ui.busy)return;const ctx=timelineCtx();if(!ctx.duration)return E().notify('Add footage to the timeline before adding captions');
 const cloud=Cloud()?.isConnected?.();
 const ai=!!(cloud&&ui.claudeOn&&claudeReady()&&!d.theme);fxCaptions(d.name,{ai,accent:d.style?.accent});FX()?.set('plan',d.theme?'Laying out your edit':ai?'AI fitting captions':'Styling captions',.22);
 if(cloud){ui.busy=id;rerender();refreshGallery();try{await Cloud().saveNow?.();const pid=Cloud().project().id;const r=await Cloud().api(`/api/projects/${pid}/template`,{method:'POST',body:{mode:'apply',templateId:id,engine:!d.theme&&ui.claudeOn&&claudeReady()?'claude':'local',brief:''}});
   const cur=E().template.get();commit(d.theme?mergeTheme(cur,r.template,{graphicsOnly}):r.template,graphicsOnly?`Added ${d.name} graphics`:`Applied ${d.name}${r.engine==='claude'?' with AI':''}`,r);}
  catch(e){E().notify(e.message||'Captions could not be added');if(e.status!==401&&e.status!==429){commit(d.theme?mergeTheme(E().template.get(),Catalog.build(id,ctx),{graphicsOnly}):Catalog.build(id,ctx),`Applied ${d.name} (local layout)`)}else FX()?.cancel()}
  finally{ui.busy=null;rerender();refreshGallery()}return}
 commit(d.theme?mergeTheme(E().template.get(),Catalog.build(id,ctx),{graphicsOnly}):Catalog.build(id,ctx),graphicsOnly?`Added ${d.name} graphics`:`Applied ${d.name}`)}
async function claudeRun(mode,brief){if(!claudeReady())return E().notify(claudeHint());const cur=E().template.get();ui.busy=mode==='create'?'custom':cur?.id;rerender();
 fxCaptions(mode==='create'?'New style':cur?.name||'Captions',{ai:true,accent:mode==='create'?undefined:cur?.style?.accent});FX()?.set('plan',mode==='create'?'AI designing captions':'AI refining captions',.3);
 try{await Cloud().saveNow?.();const pid=Cloud().project().id;const r=await Cloud().api(`/api/projects/${pid}/template`,{method:'POST',body:{mode,templateId:mode==='apply'?cur?.id:null,brief,engine:'claude'}});commit(r.template,mode==='create'?`AI designed “${r.template.name}”`:`AI refined ${r.template.name}`,r)}
 catch(e){FX()?.cancel();E().notify(e.message||'AI could not finish this request')}finally{ui.busy=null;rerender()}}
/* ---------- Drag a style onto the video to swap it ----------
   Smart swap: your captions keep their words and timing (including any you fixed by hand), only the look changes,
   instantly and without AI credits. Your own colour grading is kept unless it was the old style's grade.
   With no captions yet, dropping works like tapping: the style is applied and your speech is captioned. */
function currentWords(t){const out=[];for(const e of t?.elements||[])if(e.type==='captions'&&Array.isArray(e.words))for(const [w,st,d] of e.words)out.push({w,t:st,d});return out.sort((a,b)=>a.t-b.t)}
function swapInstance(id){const d=Catalog.get(id),cur=E().template.get(),words=currentWords(cur);if(!d||!words.length)return null;
 const inst=Catalog.build(id,{...timelineCtx(),words});if(!inst)return null;
 // a height you dragged the captions to carries over to the new style
 const ce=cur?.elements?.find(e=>e.type==='captions');for(const e of inst.elements)if(e.type==='captions'){if(Number.isFinite(ce?.y))e.y=ce.y;if(Number.isFinite(ce?.x))e.x=ce.x;if(Number.isFinite(ce?.scale))e.scale=ce.scale}
 // a theme's scenes stay when only the caption style changes (captions are styled independently of the scenes)
 if(!d.theme&&cur?.elements?.some(e=>e.type==='scene')){inst.elements=[...inst.elements,...cur.elements.filter(e=>e.type==='scene')];if(cur.theme)inst.theme=cur.theme}
 return inst}
function gradeIsTemplate(cur){const g=cur?.grade||{brightness:100,contrast:100,saturation:100,warmth:0};const clips=E().snapshot?.()?.clips||[];return clips.every(c=>(c.brightness??100)===g.brightness&&(c.contrast??100)===g.contrast&&(c.saturation??100)===g.saturation&&(c.warmth??0)===g.warmth)}
function swapStyle(id,opts={}){const d=Catalog.get(id),cur=E().template.get();if(!d)return;
 if(cur?.id===id){E().notify(`${d.name} is already your caption style`);return}
 const inst=swapInstance(id);if(!inst){applyTemplate(id);return}
 const keepGrade=!!cur&&!gradeIsTemplate(cur);
 E().template.set(Catalog.sanitize(inst),`Swapped to ${d.name} · kept your ${currentWords(inst).length} words${keepGrade?' and colour':''}`,{keepGrade});ui.selected=null;templateRevision++;closeDetail?.();closeGallery();
 rerender();refreshGallery?.();if(!opts.quiet)window.dispatchEvent(new CustomEvent('replotre:edit-captions'))}
{let dragId=null,over=null,tried=null;
 const zones='.preview-section,.timeline-section,.tpl-inuse,.tpl-active';
 const hint=()=>{let h=document.querySelector('.tpl-drop-hint');if(!h){h=document.createElement('div');h.className='tpl-drop-hint';h.setAttribute('aria-hidden','true');document.querySelector('.preview-section')?.appendChild(h)}return h};
 const clear=()=>{document.body.classList.remove('is-dragging-style');document.querySelector('.tpl-gallery')?.classList.remove('is-drag-hidden');document.querySelectorAll('.is-style-drop').forEach(z=>z.classList.remove('is-style-drop'));if(tried){E().template.preview(null);tried=null}over=null;const h=document.querySelector('.tpl-drop-hint');if(h)h.classList.remove('is-on')};
 document.addEventListener('dragstart',e=>{const card=e.target.closest?.('.tpl-card[data-tpl]');if(!card||card.closest('.tpl-detail'))return;dragId=card.dataset.tpl;e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('application/x-replotre-style',dragId);e.dataTransfer.setData('text/plain',Catalog.get(dragId)?.name||dragId);
  const th=card.querySelector('.tpl-thumb');if(th)e.dataTransfer.setDragImage(th,th.clientWidth/2,th.clientHeight/2);document.body.classList.add('is-dragging-style');document.querySelector('.tpl-gallery')?.classList.add('is-drag-hidden')});
 document.addEventListener('dragover',e=>{if(!dragId)return;const z=e.target.closest?.(zones);if(!z){if(over){over.classList.remove('is-style-drop');over=null;if(tried){E().template.preview(null);tried=null}hint().classList.remove('is-on')}return}
  e.preventDefault();e.dataTransfer.dropEffect='copy';if(over!==z){over?.classList.remove('is-style-drop');over=z;z.classList.add('is-style-drop')}
  const d=Catalog.get(dragId),cur=E().template.get(),h=hint(),has=currentWords(cur).length;
  h.innerHTML=`<b>${cur?.id===dragId?`${esc(d.name)} is already in use`:`Drop to ${has?'swap to':'apply'} ${esc(d.name)}`}</b><span>${cur?.id===dragId?'Pick another style':has?'Keeps your words and timing · no AI credits':'Captions your speech in this style'}</span>`;h.classList.add('is-on');
  // try it on: the preview shows the new look under your cursor before you let go
  if(has&&tried!==dragId&&cur?.id!==dragId){const inst=swapInstance(dragId);if(inst){E().template.preview(Catalog.sanitize(inst));tried=dragId}}});
 document.addEventListener('drop',e=>{if(!dragId)return;const z=e.target.closest?.(zones);const id=dragId;dragId=null;if(!z){clear();return}e.preventDefault();tried=null;clear();swapStyle(id)});
 document.addEventListener('dragend',()=>{dragId=null;clear()});
}
function commit(instance,label,res){if(!instance)return;const clean=Catalog.sanitize(instance);if(!clean)return;
 const tune=ui.pendingTune;ui.pendingTune=null;if(tune&&tune.id===clean.id){if(tune.accent)clean.style.accent=tune.accent;if(tune.font){clean.style.font=tune.font;for(const e of clean.elements)if(e.type==='captions')e.font=tune.font}}E().template.set(clean,label);ui.selected=null;templateRevision++;
 if(clean.needsSubject&&Seg.status==='idle')loadSegmenter();
 // A short headline and, at most, Claude's first sentence: the full design notes don't belong over the preview.
 if(res?.message){const first=(String(res.message).match(/^.*?[.!?](?=\s|$)/)?.[0]||String(res.message)).trim(),short=first.length>96?first.slice(0,first.lastIndexOf(' ',93)).replace(/[,;:]$/,'')+'…':first;E().notify(label,short)}
 closeDetail();closeGallery();rerender();
 // Show the new style's editor (colours, font, words) in the right panel's Properties tab.
 window.dispatchEvent(new CustomEvent('replotre:edit-captions'));
 if(needsSpeech(clean)&&canTranscribe()){FX()?.set('analyze','Preparing speech',.36);setTimeout(()=>ensureTranscripts(true),300)}
 else{FX()?.done(needsSpeech(clean)?'Style applied':'Captions ready');FX()?.end(['text'])}}
function refreshGallery(){for(const scope of document.querySelectorAll('.tpl-gallery,.tpl-detail'))scope.querySelectorAll('[data-tpl-action="apply"]').forEach(btn=>{const d=Catalog.get(btn.dataset.id);if(!d)return;btn.disabled=!!ui.busy;if(btn.classList.contains('tpl-primary')){if(ui.busy===d.id)btn.innerHTML='<span class="tpl-spin"></span>Fitting…'}else btn.innerHTML=applyLabel(d,E()?.template?.get?.()?.id===d.id)})}
function editTemplate(fn,{label='Edit captions',final=false}={}){const t=E().template.get();if(!t)return;if(!ui.editSession){E().template.begin(label);ui.editSession=true}const next=structuredClone(t);fn(next);E().template.touch(Catalog.sanitize(next)||t);templateRevision++;editPulse(final);refreshLive();if(final){ui.editSession=false;E().template.commit()}}
/* The in-use swatches draw the live, edited style (colours, font), not the catalog original. */
let liveRaf=0;function refreshLive(){if(liveRaf)return;liveRaf=requestAnimationFrame(()=>{liveRaf=0;for(const it of SW.items.values())if(it.cv.dataset.live&&it.cv.isConnected){const sp=swatchSpec(it.cv.dataset.tpl,true);if(sp){it.sp=sp;paintSwatch(it)}}})}
function onClick(ev){const a=ev.target.closest('[data-tpl-action]');if(!a)return;const act=a.dataset.tplAction,idx=Number(a.dataset.index);
 if(a.tagName==='SELECT'||a.type==='checkbox')return;
 switch(act){
  case 'gc-pick':{const k=`${E().template.get()?.elements[idx]?.id}:${a.dataset.row}`;ui.gcPick=ui.gcPick===k?null:k;rerender();break}
  case 'gc-set':gcSetImage(idx,Number(a.dataset.row),a.dataset.media);break;
  case 'st-icon':editTemplate(t=>{const e=t.elements[idx];if(!e)return;e.text=a.dataset.value;e.edited=true},{label:'Icon',final:true});rerender();break;
  case 'gc-layout':editTemplate(t=>{const e=t.elements[idx];if(!e)return;e.layout=a.dataset.value==='results'?'results':'showcase';e.looks=[];e.edited=true},{label:'Card style',final:true});rerender();break;
  case 'gc-live':gcSetImage(idx,Number(a.dataset.row),'');break;
  case 'gc-move':{const r=Number(a.dataset.row),d=Number(a.dataset.dir);editTemplate(t=>{const e=t.elements[idx];if(!e)return;gcRows(e);const j=r+d;if(j<0||j>=e.items.length)return;for(const k of ['items','thumbs','images','looks','tags','badges','beats'])if(Array.isArray(e[k])&&e[k].length>Math.max(r,j))[e[k][r],e[k][j]]=[e[k][j],e[k][r]];e.edited=true},{label:'Move card row',final:true});ui.gcPick=null;rerender();break}
  case 'gc-del':{const r=Number(a.dataset.row);editTemplate(t=>{const e=t.elements[idx];if(!e||e.items.length<2)return;gcRows(e);for(const k of ['items','thumbs','images','looks','tags','badges','beats'])if(Array.isArray(e[k]))e[k].splice(r,1);e.edited=true},{label:'Remove card row',final:true});ui.gcPick=null;rerender();break}
  case 'gc-add':editTemplate(t=>{const e=t.elements[idx];if(!e||e.items.length>=3)return;gcRows(e);e.items.push('Your title here');e.thumbs.push('');e.images.push('');e.looks.push(-1);e.tags.push('');e.badges.push('');if(Array.isArray(e.beats))e.beats.push(Math.min(e.duration-.6,(e.beats.at(-1)||0)+.8));e.edited=true},{label:'Add card row',final:true});rerender();break;
  case 'apply-graphics':ev.stopPropagation();applyTemplate(a.dataset.id,{graphicsOnly:true});break;
  case 'apply':ev.stopPropagation();ui.pendingTune=a.dataset.from==='detail'&&(ui.tryAccent||ui.tryFont)?{id:a.dataset.id,accent:ui.tryAccent,font:ui.tryFont}:null;applyTemplate(a.dataset.id);break;
  case 'try-accent':ui.tryAccent=a.dataset.value===Catalog.get(document.querySelector('.tpl-detail')?.dataset.id)?.style.accent.toLowerCase()?null:a.dataset.value;refreshTry();pulseSwatch();break;
  case 'try-font':ui.tryFont=a.dataset.value||null;refreshTry();pulseSwatch();break;
  case 'try-reset':{ui.tryAccent=null;ui.tryFont=null;ui.tryText='';const i=document.querySelector('[data-tpl-try="text"]');if(i)i.value='';refreshTry();pulseSwatch();break}
  case 'try-clear':{ui.tryText='';const i=document.querySelector('[data-tpl-try="text"]');if(i){i.value='';i.focus()}refreshTry();break}
  case 'preview':ev.stopPropagation();togglePreview(a.closest('.tpl-card'));break;
  case 'filter':ui.filter=a.dataset.value;applyPanelFilter();break;
  case 'clear-search':ui.query='';ui.filter='all';{const inp=panelRoot?.querySelector('.tpl-search input');if(inp)inp.value=''}applyPanelFilter();break;
  case 'detail':ev.stopPropagation();openDetail(a.dataset.id);break;
  case 'transcribe':tx.error='';ensureTranscripts(false);break;
  case 'font':editTemplate(t=>{t.style.font=a.dataset.value;for(const e of t.elements)if(e.type==='captions')e.font=a.dataset.value},{label:'Caption font',final:true});rerender();break;
  case 'ai-open':ui.aiOpen=true;rerender();requestAnimationFrame(()=>panelRoot?.querySelector('[data-tpl-brief="create"]')?.focus());break;
  case 'ai-idea':ui.brief=a.dataset.value;ui.aiOpen=true;rerender();requestAnimationFrame(()=>{const t=panelRoot?.querySelector('[data-tpl-brief="create"]');if(t){t.focus();t.setSelectionRange(t.value.length,t.value.length)}});break;
  case 'sign-in':Cloud()?.openAccount?.();break;
  case 'view':{ui.view=a.dataset.value==='list'?'list':'grid';try{localStorage.setItem('replotre_tpl_view',ui.view)}catch{}const g=panelRoot?.querySelector('.tpl-grid');g?.classList.toggle('is-list',ui.view==='list');panelRoot?.querySelectorAll('[data-tpl-action="view"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===ui.view)));reconcilePreviews();break}
  case 'close-detail':closeDetail();break;
  case 'detail-step':stepDetail(Number(a.dataset.step));break;
  case 'toggle-sec':{const k=a.dataset.sec;ui.open[k]=!ui.open[k];rerender();break}
  case 'gallery-filter':filterGallery(a.dataset.value);break;
  case 'gallery':openGallery();break;case 'close-gallery':closeGallery();break;
  case 'create':{const brief=(document.querySelector('[data-tpl-brief="create"]')?.value||'').trim();ui.brief=brief;if(!brief)return E().notify('Describe the look you want first');claudeRun('create',brief);break}
  case 'refit':{const brief=(document.querySelector('[data-tpl-brief="refit"]')?.value||'').trim();claudeRun('apply',brief);break}
  case 'remove':E().template.set(null,'Removed captions');ui.selected=null;rerender();break;
  case 'edit-in-props':window.dispatchEvent(new CustomEvent('replotre:edit-captions'));break;
  case 'select-element':{const e=E().template.get()?.elements[idx];ui.selected=ui.selected===e?.id?null:e?.id;rerender();if(e&&ui.selected)E().template.seek(e.start+Math.min(.6,e.duration/2));break}
  case 'seek-element':{const e=E().template.get()?.elements[idx];if(e)E().template.seek(e.start+.05,true);break}
  case 'delete-element':editTemplate(t=>t.elements.splice(idx,1),{label:'Remove template element',final:true});ui.selected=null;rerender();break;
 }}
function onChange(ev){const el=ev.target;const final=ev.type==='change';
 if(el.matches('.tpl-search input')){ui.query=el.value.trim();applyPanelFilter();return}
 if(el.matches('[data-tpl-brief="create"]')){ui.brief=el.value;autosize(el);el.closest('.tpl-ai')?.classList.toggle('has-text',!!el.value.trim());return}
if(el.type==='color')el.parentElement?.style.setProperty('--c',el.value);
 if(el.type==='range')el.style.setProperty('--fill',`${((el.value-el.min)/(el.max-el.min)*100).toFixed(1)}%`);
 if(el.matches('[data-tpl-action="toggle-claude"]')){ui.claudeOn=el.checked;return}
 if(el.matches('[data-tpl-action="add-element"]')){const type=el.value;if(!type)return;const ctx=timelineCtx(),now=E().template.playhead();editTemplate(t=>{const d=Math.min(4,Math.max(.5,ctx.duration-now));const base={type,start:Math.max(0,Math.min(now,ctx.duration-.5)),duration:type==='captions'||type==='streaks'?ctx.duration-now:d,text:{headline:'Your headline',keyword:'',glassCard:'A thought worth keeping',phoneCard:'Type something',lowerThird:'Your name',cta:'Learn more',badge:'+',quote:'Say the important thing.',counter:'',dateStamp:''}[type]||'',sub:'',items:type==='steps'?['Start','Build','Ship']:type==='chips'?['Idea','Draft']:type==='keyword'?['BOLD','LOUD']:[],emphasis:[],value:type==='counter'?10:0,behind:false,position:'center',variant:type==='captions'?'box':'minimal'};if(type==='keyword'||type==='flash')base.beats=Catalog.beatsIn({beats:[]},base.start,base.start+base.duration,.6);if(type==='captions')base.text=ctx.script?.slice(0,160)||'Your words appear here as captions';base.id=`tpl_${Date.now().toString(36)}`;t.elements.push(base);ui.selected=base.id},{label:`Add ${type}`,final:true});rerender();return}
 const sk=el.dataset.tplStyle;if(sk){editTemplate(t=>{let v;if(el.type==='checkbox')v=el.checked;else if(el.type==='range')v=Number(el.value)/100;else v=el.value;t.style[sk]=v;if(sk==='washA'){const n=parseInt(v.slice(1),16),f=x=>Math.round(x*.3).toString(16).padStart(2,'0');t.style.washB=`#${f(n>>16&255)}${f(n>>8&255)}${f(n&255)}`}},{label:'Template style',final});const out=el.parentElement?.querySelector('output');if(out)out.textContent=el.value;if(sk==='sfx'&&final&&Number(el.value)>0)sfxPlay('hit',0,Number(el.value)/100*1.6);return}
 if(el.matches('[data-gc-upload]')){if(final&&el.files?.[0]){const f=el.files[0];el.value='';gcUpload(Number(el.dataset.index),Number(el.dataset.row),f)}return}
 const gk=el.dataset.gc;if(gk){const i=Number(el.dataset.index),r=Number(el.dataset.row);if(gk==='look'&&!final)return;editTemplate(t=>{const e=t.elements[i];if(!e)return;gcRows(e);if(gk==='title'){e.items[r]=el.value.trim()||e.items[r]}else if(gk==='word')e.thumbs[r]=el.value.trim();else if(gk==='tags')e.tags[r]=el.value.trim();else if(gk==='badge')e.badges[r]=el.value.trim();else if(gk==='look')e.looks[r]=Number(el.value);e.edited=true},{label:'Edit card row',final});return}
 const ek=el.dataset.tplEl;if(ek){const i=Number(el.dataset.index);editTemplate(t=>{const e=t.elements[i];if(!e)return;if(ek==='items'||ek==='emphasis')e[ek]=el.value.split(',').map(x=>x.trim()).filter(Boolean);else if(ek==='behind')e.behind=el.checked;else if(ek==='doodles'||ek==='texture'||ek==='stack'||ek==='emerge'||ek==='sync'){if(el.checked)delete e[ek];else e[ek]=false}else if(ek==='show'){if(el.checked)delete e.off;else e.off=true}else if(['start','duration','value'].includes(ek)){const n=Number(el.value);if(Number.isFinite(n))e[ek]=n}else e[ek]=el.value;if(ek==='text'&&e.type==='keyword'&&!e.items.length)e.items=[el.value];if(e.type==='scene')e.edited=true},{label:'Edit template element',final});
  if(final&&['start','duration','position','variant','behind'].includes(ek))rerender();return}}
function onOver(ev){if(ev.pointerType==='touch')return;const card=ev.target.closest?.('.tpl-card');if(card&&card!==hoverAnim?.card)startHover(card)}
function onOut(ev){const card=ev.target.closest?.('.tpl-card');if(card&&!card.contains(ev.relatedTarget))stopHover()}
function bind(root){if(root._tplBound)return;root._tplBound=true;root.addEventListener('keydown',e=>{if(e.key==='Escape'&&e.target.matches?.('[data-tpl-brief="create"]')&&!e.target.value.trim()){e.preventDefault();ui.aiOpen=false;ui.brief='';rerender();panelRoot?.querySelector('[data-tpl-action="ai-open"]')?.focus();return}if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.target.matches?.('[data-tpl-brief="create"],[data-tpl-brief="refit"]')){e.preventDefault();e.target.closest('.tpl-ai,.tpl-refit')?.querySelector('[data-tpl-action="create"],[data-tpl-action="refit"]')?.click()}});root.addEventListener('click',onClick);root.addEventListener('input',onChange);root.addEventListener('change',onChange);root.addEventListener('pointerover',onOver);root.addEventListener('pointerout',onOut);root.addEventListener('focusin',onOver);root.addEventListener('focusout',onOut);
 // drop an image on a glow card thumbnail
 root.addEventListener('dragover',e=>{const th=e.target.closest?.('[data-gc-drop]');if(!th||![...(e.dataTransfer?.types||[])].includes('Files'))return;e.preventDefault();th.classList.add('is-drop')});
 root.addEventListener('dragleave',e=>{const th=e.target.closest?.('[data-gc-drop]');if(th&&!th.contains(e.relatedTarget))th.classList.remove('is-drop')});
 root.addEventListener('drop',e=>{const th=e.target.closest?.('[data-gc-drop]');if(!th)return;e.preventDefault();th.classList.remove('is-drop');const f=[...(e.dataTransfer?.files||[])].find(x=>/^image\//.test(x.type));if(f)gcUpload(Number(th.dataset.index),Number(th.dataset.row),f);else E().notify?.('Drop an image file')})}

let lastConnected=null;window.addEventListener('replotre:cloud',()=>{const c=!!Cloud()?.isConnected?.();if(c!==lastConnected){lastConnected=c;rerender()}});
/* ---------- Template captions for MP4 export ----------
   The server can't run this renderer, so the studio draws each distinct caption state once at export size, crops all
   of them to one shared strip and sends the PNGs with a timeline of [from, to, image] segments. States are sampled
   just after each change (the pop-in has settled), so the MP4 shows exactly what the preview shows. */
async function captionSprites({resolution=720,range=null}={}){
 const snap=E()?.snapshot?.();const t=snap?.template&&Catalog.sanitize(snap.template);if(!t)return null;
 const els=t.elements.filter(e=>e.type==='captions'&&!e.off&&(e.words?.length||e.text));if(!els.length)return null;
 // same frame as the server render (src/render.mjs frameSize): the short side is the resolution, 9:16 at 1080p is 1080×1920
 const S0=resolution===1080?1080:720,R0={'9:16':9/16,'16:9':16/9,'1:1':1,'4:5':4/5}[snap.aspect]||9/16,W=R0<1?S0:Math.round(S0*R0/2)*2,H=R0<1?Math.round(S0/R0/2)*2:S0;
 const total=(snap.clips||[]).reduce((n,c)=>n+Math.max(0,(c.out-c.in)/(c.speed||1)),0),start=Math.max(0,range?.start||0),end=Math.min(total,range?.end??total);if(!(end-start>.1))return null;
 try{await document.fonts?.ready}catch{}
 const cuts=new Set([start,end]);
 for(const e of els){cuts.add(e.start);cuts.add(e.start+e.duration);for(const g of captionGroups(e)){cuts.add(g.start);cuts.add(g.end+.12);for(const [,ws] of g.words)cuts.add(Math.max(g.start,ws-.03))}}
 const times=[...cuts].map(x=>+x.toFixed(3)).filter(x=>x>=start&&x<=end).sort((a,b)=>a-b).filter((x,i,a)=>i===0||x-a[i-1]>.02);
 const cv=document.createElement('canvas');cv.width=W;cv.height=H;const c=cv.getContext('2d',{willReadFrequently:true});
 const draw=time=>{c.clearRect(0,0,W,H);const info={w:W,h:H,time,template:t,clip:null,src:null,geom:null,filter:'none',playing:false,exporting:true,fade:0};let any=false;
  for(const e of els)if(time>=e.start&&time<e.start+e.duration){R.captions(c,e,time-e.start,info);any=true}return any};
 const box=()=>{const d=c.getImageData(0,0,W,H).data;let x0=W,y0=H,x1=-1,y1=-1;for(let y=0;y<H;y+=2){const row=y*W*4;for(let x=0;x<W;x+=2)if(d[row+x*4+3]>2){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y}}return x1<0?null:[x0,y0,x1,y1]};
 const spans=[];for(let i=0;i<times.length-1;i++){const a=times[i],b=times[i+1];spans.push([a,b,Math.min(a+.24,(a+b)/2)])}
 // Pass 1: which spans show anything, and the strip that holds all of them.
 let U=null;const shown=[];for(const sp of spans){if(!draw(sp[2]))continue;const bb=box();if(!bb)continue;shown.push(sp);U=U?[Math.min(U[0],bb[0]),Math.min(U[1],bb[1]),Math.max(U[2],bb[2]),Math.max(U[3],bb[3])]:bb}
 if(!U)return null;
 const pad=6,x=Math.max(0,U[0]-pad),y=Math.max(0,U[1]-pad),w=Math.min(W,U[2]+pad+2)-x,h=Math.min(H,U[3]+pad+2)-y;
 const strip=document.createElement('canvas');strip.width=w;strip.height=h;const sc=strip.getContext('2d');
 const png=()=>strip.toDataURL('image/png').slice(22);const images=[png()],index=new Map([[images[0],0]]),segments=[];
 // Pass 2: crop each state to the strip; identical states share one image.
 for(const [a,b,s] of shown){draw(s);sc.clearRect(0,0,w,h);sc.drawImage(cv,x,y,w,h,0,0,w,h);const p=png();let k=index.get(p);if(k==null){k=images.length;images.push(p);index.set(p,k)}
  const prev=segments.at(-1),A=+(a-start).toFixed(3),B=+(b-start).toFixed(3);if(prev&&prev[2]===k&&Math.abs(prev[1]-A)<.001)prev[1]=B;else segments.push([A,B,k])}
 return {x,y,w,h,images,segments}}
/* ---------- Caption swatches (Media panel tiles) ----------
   A tile shows the caption style itself, not footage: the template's sample line drawn by the real caption renderer
   on a small canvas, playing like speech. Low cost by design: one shared 10 Hz check, a tile repaints only when its
   highlight changes (a few times per loop), only while on screen and the tab is visible; reduced motion = one frame. */
const SW={items:new Map(),io:null,ro:null,timer:null,still:false};
function swatchSpec(id,live){const d=Catalog.get(id);if(!d)return null;const tryWords=live==='detail'&&ui.tryText.trim()?ui.tryText.trim().split(/\s+/).slice(0,8):null;
 const words=tryWords||`${d.thumb?.kicker||''} ${d.thumb?.word||''}`.trim().split(/\s+/).filter(Boolean).slice(-4);if(!words.length)words.push('CAPTIONS');
 const step=.42,start=.35,ws=words.map((w,i)=>({w,t:+(start+i*step).toFixed(3),d:+(step*.88).toFixed(3)}));
 const inst=Catalog.build(id,{duration:12,words:ws});if(inst)inst.elements=inst.elements.filter(x=>x.type==='captions');// a sample shows the captions only (a theme's scenes would hide them)
 const e=inst?.elements?.[0];if(!e)return null;
 e.position='center';e.emphasis=[cleanWord(tryWords?tryWords.reduce((b,w)=>{const k=cleanWord(w);return k&&!CAP_SKIP.has(k)&&k.length>cleanWord(b).length?w:b},tryWords.at(-1)):(d.thumb?.word||words.at(-1)))];
 if(live==='detail'){if(ui.tryAccent)inst.style={...inst.style,accent:ui.tryAccent};if(ui.tryFont)e.font=ui.tryFont}
 const L=live&&E()?.template?.get?.();if(L&&L.id===id){inst.style={...inst.style,...L.style};const lc=L.elements.find(x=>x.type==='captions');if(lc){e.variant=lc.variant;if(lc.design)e.design=lc.design;if(lc.font)e.font=lc.font}}
 const marks=ws.map(x=>x.t),end=ws.at(-1).t+ws.at(-1).d-.02;return {inst,e,marks,end,loop:end+1.5}}
function swatchState(sp,tau){let i=-1;for(let k=0;k<sp.marks.length;k++)if(tau>=sp.marks[k])i=k;return i}
/* The sample caption is drawn on a virtual 360×640 frame. Wherever a style puts its words on that frame (top, middle, around
   a face), the area they finally cover is measured once and that area is fitted into the tile, so every style shows. */
let swOff=null;
function swatchDraw(c,sp,time){const info={w:360,h:640,time,template:sp.inst,clip:null,src:null,geom:null,filter:'none',playing:false,exporting:true,fade:0,capScale:1.4};try{R.captions(c,sp.e,time-sp.e.start,info)}catch{}}
function swatchBox(sp){if(sp.box!==undefined)return sp.box;const Z=.5;swOff||=document.createElement('canvas');swOff.width=180;swOff.height=320;const c=swOff.getContext('2d',{willReadFrequently:true});
 let x0=1e9,y0=1e9,x1=-1,y1=-1;for(const tt of [sp.marks[0]+.26,sp.end]){c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,180,320);c.setTransform(Z,0,0,Z,0,0);swatchDraw(c,sp,Math.min(tt,sp.end));
  const d=c.getImageData(0,0,180,320).data;for(let y=0;y<320;y++)for(let x=0;x<180;x++)if(d[(y*180+x)*4+3]>24){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y}}
 sp.box=x1<0?null:{x:x0/Z,y:y0/Z,w:(x1-x0+1)/Z,h:(y1-y0+1)/Z};return sp.box}
function paintSwatch(it){const {cv,sp}=it,c=cv.getContext('2d'),W=cv.width,H=cv.height;if(!W||!H)return;c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,W,H);
 const i=it.state<0?sp.marks.length-1:it.state,time=Math.min(sp.marks[i]+.26,sp.end),b=swatchBox(sp);
 // fit the area the words cover into the tile (with a margin); without one, the old fixed framing
 let s,ox,oy;if(b){s=Math.min(W*.84/b.w,H*.78/b.h,Math.min(W/300,H/170));ox=W/2-(b.x+b.w/2)*s;oy=H/2-(b.y+b.h/2)*s}else{s=Math.min(W/340,H/200);ox=(W-360*s)/2;oy=H/2-320*s}
 c.setTransform(s,0,0,s,ox,oy);swatchDraw(c,sp,time);c.setTransform(1,0,0,1,0,0)}
function sizeSwatch(it){const r=it.cv.getBoundingClientRect(),dpr=Math.min(2,devicePixelRatio||1),w=Math.round(r.width*dpr),h=Math.round(r.height*dpr);if(w&&h&&(it.cv.width!==w||it.cv.height!==h)){it.cv.width=w;it.cv.height=h;paintSwatch(it)}}
function tickSwatches(){if(document.visibilityState!=='visible')return;const now=performance.now()/1000;
 for(const it of SW.items.values()){if(!it.cv.isConnected){SW.items.delete(it.cv);continue}if(!it.visible||SW.still)continue;
  const tau=(now-it.t0)%it.sp.loop,st=swatchState(it.sp,tau);if(st!==it.state){it.state=st;paintSwatch(it)}}
 if(!SW.items.size){clearInterval(SW.timer);SW.timer=null}}
function mountSwatches(root){if(!root)return;SW.still=matchMedia('(prefers-reduced-motion: reduce)').matches;
 SW.io||=new IntersectionObserver(es=>{for(const e of es){const it=SW.items.get(e.target);if(it)it.visible=e.isIntersecting}},{rootMargin:'40px 0px'});
 SW.ro||=new ResizeObserver(es=>{for(const e of es){const it=SW.items.get(e.target);if(it)sizeSwatch(it)}});
 root.querySelectorAll('canvas.mt-cap[data-tpl]').forEach((cv,k)=>{if(SW.items.has(cv))return;const sp=swatchSpec(cv.dataset.tpl,cv.dataset.detail?'detail':!!cv.dataset.live);if(!sp)return;
  const it={cv,sp,state:SW.still?-1:0,visible:false,t0:performance.now()/1000-k*.37};SW.items.set(cv,it);SW.io.observe(cv);SW.ro.observe(cv);sizeSwatch(it)});
 if(!SW.timer&&SW.items.size)SW.timer=setInterval(tickSwatches,100)}
window.ReplotreTemplates={streetLayout:()=>stLay,syncedWords:()=>{const t=E()?.template?.get?.(),e=t?.elements?.find(x=>x.type==='captions');const o=e&&capSynced(e);return o?{words:o.words,orig:e.words,state:[...SYNC.audio.entries()].map(([u,a])=>[u.slice(0,60),a.state,a.err])}:null},sfxAttach,sfxPreview:(n,v=1)=>sfxPlay(n,0,v),swapStyle,sceneTextAt,setEditing:x=>{sceneEditing=x||null},captionLines:()=>{const t=E()?.template?.get?.();if(!t)return [];const out=[];t.elements.forEach((e,ei)=>{if(e.type!=='captions'||e.off||!e.words?.length)return;for(const g of captionGroups(e)){const i0=e.words.indexOf(g.words[0]);if(i0>=0)out.push({ei,i0,n:g.words.length,start:g.start,end:g.end,text:g.words.map(w=>w[0]).join(' ')})}});return out.sort((a,b)=>a.start-b.start)},
 // theme scenes for the timeline's G1 row, and opening one of them in Properties
 sceneBlocks(){const t=E()?.template?.get?.();return (t?.elements||[]).map((e,i)=>({e,i})).filter(x=>x.e.type==='scene').map(({e,i})=>({i,id:e.id,kind:e.kind,label:SCENE_LABEL[e.kind]||'Scene',text:e.text||'',start:e.start,end:e.start+e.duration,off:!!e.off,edited:!!e.edited}))},
 selectElement(i){const e=E().template.get()?.elements[i];if(!e)return;ui.selected=e.id;ui.open.elements=true;rerender();window.dispatchEvent(new CustomEvent('replotre:edit-captions'))},
 captionPhraseAt(time){let best=null,bd=1e9;for(const l of this.captionLines()){const d=time<l.start?l.start-time:time>l.end?time-l.end:0;if(d<bd){bd=d;best=l}}return best&&bd<1.2?best:null},captionPhrases:()=>{const t=E()?.template?.get?.();if(!t)return [];const out=[];for(const e of t.elements||[])if(e.type==='captions'&&!e.off)for(const g of captionGroups(e))out.push({start:g.start,end:Math.max(g.end,g.start+.2),text:g.words.map(w=>w[0]).join(' ')});return out.sort((a,b)=>a.start-b.start)},designLabel:id=>designLabel(Catalog.get(id)),captionSprites,mountSwatches,drawUnder,drawOver,frameKey,render:root=>{bind(root);renderPanel(root)},renderActive,openGallery,openDetail:id=>openDetail(id),segmentation:()=>Seg.status,depthDebug:()=>({head:headProbe.v,headKey:headProbe.key,cutoutAlpha:(()=>{const am=cv=>{if(!cv)return null;try{const d=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;let s=0,k=0;for(let i=3;i<d.length;i+=4*53){s+=d[i];k++}return +(s/k/255).toFixed(3)}catch(e){return 'err '+e.message}};return {tmp:am(Seg.tmp),mask:am(Seg.mask),cut:am(cutCanvas)}})(),status:Seg.status,error:Seg.error,seen:Seg.seen,version:Seg.version,peak:+lastPersonPeak.toFixed(3),cover:+lastPersonCover.toFixed(3),mask:Seg.mask?Seg.mask.width+'x'+Seg.mask.height:null}),loadDepth:loadSegmenter,
 workspace:()=>({filter:ui.filter,query:ui.query,view:ui.view}),
 restoreWorkspace:settings=>{const s=window.ReplotreWorkspaceState?.sanitize({templates:settings}).templates;if(s){ui.filter=s.filter;ui.query=s.query;ui.view=s.view}},
 invalidate:()=>{templateRevision++},rerender,_paintPreview:paintPreview,_previewInstance:previewInstance};
})();
