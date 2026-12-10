/** Low-cost transcription planning and smart caption phrasing. Pure functions: no I/O, fully unit-testable.
 *  Speech-to-text is billed per second of audio sent, so the server sends only what it must:
 *  the source ranges actually on the timeline, minus anything already transcribed, minus long silences. */
const r3=n=>Math.round(n*1000)/1000;

/** Sorted, non-overlapping [start,end] ranges; touching or nearly touching ranges join. */
export function mergeRanges(ranges,join=0){
 const v=(ranges||[]).filter(r=>Array.isArray(r)&&Number.isFinite(r[0])&&Number.isFinite(r[1])&&r[1]>r[0]).map(r=>[r[0],r[1]]).sort((a,b)=>a[0]-b[0]),out=[];
 for(const r of v){const last=out.at(-1);if(last&&r[0]<=last[1]+join)last[1]=Math.max(last[1],r[1]);else out.push(r)}
 return out;
}
/** Parts of `ranges` not covered by `minus`. Slivers under `min` seconds are dropped. */
export function subtractRanges(ranges,minus,min=.25){
 const cut=mergeRanges(minus),out=[];
 for(const [a0,b] of mergeRanges(ranges)){let a=a0;for(const [c,d] of cut){if(d<=a||c>=b)continue;if(c-a>=min)out.push([a,c]);a=Math.max(a,d);if(a>=b)break}if(b-a>=min)out.push([a,b])}
 return out;
}
export const rangesLength=ranges=>mergeRanges(ranges).reduce((n,[a,b])=>n+b-a,0);
/** Does `coverage` include all of [a,b] (with a small tolerance at the edges)? */
export const covers=(coverage,a,b,tol=.3)=>!subtractRanges([[a,b]],coverage,tol).length;

/** Which source ranges a timeline uses for one media file, padded so words cut at a clip edge are still heard whole. */
export function timelineRanges(clips,mediaId,duration,pad=1){
 return mergeRanges((clips||[]).filter(c=>c.mediaId===mediaId&&Number.isFinite(c.in)&&Number.isFinite(c.out)).map(c=>[Math.max(0,c.in-pad),Math.min(duration,c.out+pad)]),.5);
}

/** Speech spans from 20ms RMS energies of a range (times relative to the range start).
 *  The threshold adapts to the recording's noise floor, so quiet rooms and noisy streets both work.
 *  Gaps shorter than `minGap` stay in (natural pauses help recognition); every span keeps `pad` of air. */
export function speechSpans(energies,{step=.02,minGap=.7,pad=.2,minSpan=.15}={}){
 if(!energies.length)return [];
 const sorted=[...energies].sort((a,b)=>a-b),floor=sorted[Math.floor(sorted.length*.15)]||0,peak=sorted[Math.floor(sorted.length*.98)]||0;
 const threshold=Math.max(10**(-50/20),Math.min(10**(-30/20),floor*2.5,floor+(peak-floor)*.08));
 const raw=[];let start=null,quiet=0;
 for(let i=0;i<=energies.length;i++){const loud=i<energies.length&&energies[i]>threshold;
  if(loud){if(start===null)start=i;quiet=0}
  else if(start!==null){quiet++;if(quiet*step>=minGap||i===energies.length){raw.push([start*step,(i-quiet+1)*step]);start=null;quiet=0}}}
 const total=energies.length*step;
 return mergeRanges(raw.filter(([a,b])=>b-a>=minSpan).map(([a,b])=>[Math.max(0,a-pad),Math.min(total,b+pad)]),minGap/2);
}

/** Lay speech spans (absolute source seconds) end to end with a short silent joint between them.
 *  Returns the plan used to cut the audio and to map transcript times back to the source. */
export function packSpans(spans,joint=.3){
 let t=0;const pieces=[];
 for(const [a,b] of mergeRanges(spans)){pieces.push({src:a,out:t,len:b-a});t+=b-a+joint}
 return {pieces,billed:pieces.length?t-joint:0,joint};
}
/** Packed-audio time → source time. Times inside a joint snap to the nearest piece edge. */
export function unpackTime(plan,t){
 const p=plan.pieces;if(!p.length)return t;
 for(let i=0;i<p.length;i++){const x=p[i];if(t<x.out){if(!i)return x.src;const prevEnd=p[i-1].out+p[i-1].len;return t-prevEnd<x.out-t?p[i-1].src+p[i-1].len:x.src}if(t<=x.out+x.len)return x.src+(t-x.out)}
 const last=p.at(-1);return last.src+last.len;
}
export function unpackTranscript(plan,data,duration){
 const map=t=>r3(Math.min(duration,Math.max(0,unpackTime(plan,t))));
 const fix=x=>{const start=map(x.start),end=Math.max(start+.02,map(x.end));return {start,end:Math.min(duration,end)}};
 const words=(data.words||[]).filter(w=>Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.end>=w.start).map(w=>({...fix(w),word:String(w.word||'').slice(0,200)})).filter(w=>w.end>w.start);
 const segments=(data.segments||[]).filter(s=>Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.end>s.start).map(s=>({...fix(s),text:String(s.text||'').trim().slice(0,2000)})).filter(s=>s.text&&s.end>s.start);
 return {words,segments};
}
/** Fold newly transcribed parts into an existing transcript. */
export function mergeTranscript(previous,added,{coverage,language,provider,billed,skipped,sourceHash}){
 const byStart=(a,b)=>a.start-b.start;
 const words=[...(previous?.words||[]),...added.words].sort(byStart).slice(0,20000),segments=[...(previous?.segments||[]),...added.segments].sort(byStart).slice(0,3000);
 const usage=previous?.usage||{billedSeconds:0,skippedSeconds:0};
 return {text:segments.map(s=>s.text).join(' ').slice(0,100000),language:language||previous?.language||'unknown',words,segments,provider,coverage:mergeRanges(coverage,.05).map(([a,b])=>[r3(a),r3(b)]),
  usage:{billedSeconds:r3(usage.billedSeconds+billed),skippedSeconds:r3(usage.skippedSeconds+skipped)},...(sourceHash?{sourceHash}:{}),createdAt:previous?.createdAt||Date.now(),updatedAt:Date.now()};
}
/** Transcripts made before coverage tracking covered the whole source. */
export const transcriptCoverage=(t,duration)=>t?(Array.isArray(t.coverage)?t.coverage:[[0,duration]]):[];

/** Whisper's word timestamps carry no punctuation, but its segments do: line the two up so captions can break at
 *  sentence ends and keep the speaker's casing. Segment ends are also marked as natural phrase breaks. */
const norm=t=>String(t).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu,'');
export function punctuateWords(words,segments){
 const out=words.map(w=>({...w,word:String(w.word||'').trim()}));let wi=0;
 for(const seg of segments||[]){const tokens=String(seg.text||'').trim().split(/\s+/).filter(Boolean);let tj=0,last=-1;
  while(wi<out.length&&out[wi].start<seg.start-.3)wi++;
  for(let i=wi;i<out.length&&out[i].start<seg.end+.05;i++){const n=norm(out[i].word);if(!n)continue;
   for(let k=tj;k<Math.min(tokens.length,tj+4);k++)if(norm(tokens[k])===n){out[i].word=tokens[k];tj=k+1;break}
   last=i}
  if(last>=0){out[last].segEnd=true;wi=last+1}}
 return out;
}
/** Caption phrasing: break at sentence ends and natural pauses, keep lines short enough to read at a glance,
 *  and never strand a single word at the end of a sentence. */
export function phraseWords(words,{maxWords=4,maxChars=26,pause=.42,minDur=.55,strict=false}={}){
 const groups=[];let g=[];
 const len=a=>a.map(w=>w.word.trim()).join(' ').length,ends=w=>/[.!?…]["”')\]]*$/.test(w.word.trim()),soft=w=>/[,;:–—]["”')\]]*$/.test(w.word.trim());
 for(let i=0;i<words.length;i++){const w=words[i],prev=g.at(-1);
  if(prev&&(w.start-prev.end>pause||g.length>=maxWords||len([...g,w])>maxChars)){groups.push(g);g=[]}
  g.push(w);
  const next=words[i+1];
  if(ends(w)||(soft(w)||w.segEnd)&&g.length>=2||!next){groups.push(g);g=[]}
 }
 if(g.length)groups.push(g);
 // a lone word after a sentence break or pause joins its neighbour when that still reads as one line
 for(let i=groups.length-1;i>0;i--){const a=groups[i-1],b=groups[i];
  if(b.length===1&&!ends(a.at(-1))&&b[0].start-a.at(-1).end<=pause&&(strict?a.length<maxWords:a.length<maxWords+1)&&len([...a,...b])<=maxChars+(strict?0:6)){a.push(...b);groups.splice(i,1)}}
 return groups.filter(x=>x.length).map(x=>({start:x[0].start,end:Math.max(x.at(-1).end,x[0].start+minDur),text:x.map(w=>w.word.trim()).join(' ').replace(/\s+([,.!?;:…])/g,'$1')}));
}
