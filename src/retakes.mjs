/* Speech-aware cuts from word timings (source seconds, as Whisper returns them).
   findRetakes: a creator says a line, stumbles, and says it again. Keep the last take of each line and cut the earlier
   attempts, plus explicit restarts ("sorry, let me start again"). Pure functions so they are easy to test. */

const FILLER=new Set(['um','uh','erm','er','ah','hmm','mm','uhm']);
const norm=w=>String(w||'').toLowerCase().replace(/[’']/g,"'").replace(/[^a-z0-9']+/g,'');
const RESTART=/\b(?:let me (?:start|try|do (?:that|this|it)) (?:again|over)|start (?:that )?(?:again|over)|one more time|scratch that|take (?:two|2|three|3)|sorry,? (?:let me|i'll|i will) (?:start|redo|say|try)|i messed (?:that|it) up|wait,? (?:let me|no)|from the top|again,? from)\b/i;

/** Sentences: break on end punctuation or a pause longer than `pause` seconds. */
export function sentences(words,{pause=.7}={}){
 const out=[];let cur=[];
 const close=()=>{if(!cur.length)return;const raw=cur.map(w=>String(w.word||'').trim()).join(' ').trim();const tokens=cur.map(w=>norm(w.word)).filter(t=>t&&!FILLER.has(t));out.push({start:cur[0].start,end:cur.at(-1).end,raw,tokens});cur=[]};
 for(let i=0;i<words.length;i++){const w=words[i];if(!Number.isFinite(w?.start)||!Number.isFinite(w?.end))continue;
  if(cur.length&&w.start-cur.at(-1).end>pause)close();
  cur.push(w);if(/[.!?…]["”')\]]*$/.test(String(w.word||'').trim()))close()}
 close();return out}

function lcs(a,b){if(!a.length||!b.length)return 0;let prev=new Array(b.length+1).fill(0);for(let i=1;i<=a.length;i++){const cur=[0];for(let j=1;j<=b.length;j++)cur[j]=a[i-1]===b[j-1]?prev[j-1]+1:Math.max(prev[j],cur[j-1]);prev=cur}return prev[b.length]}
const prefix=(a,b)=>{let n=0;while(n<a.length&&n<b.length&&a[n]===b[n])n++;return n};

/** Is sentence `a` an earlier attempt at sentence `b`? */
export function isRetakeOf(a,b){const x=a.tokens,y=b.tokens;if(!x.length||!y.length)return false;
 const p=prefix(x,y);
 if(p>=3||(p>=2&&p>=.6*x.length))return true;// started the same way and restarted
 if(x.length>=4&&y.length>=4&&lcs(x,y)/Math.max(x.length,y.length)>=.6)return true;// said the same thing again
 return false}

/** Source-time ranges to cut, each [start,end]. Keeps the final take of a repeated line. */
export function findRetakes(words,{lookAhead=2,window=25,pad=.05}={}){
 const s=sentences(words),cut=new Set(),reasons=[];
 for(let i=0;i<s.length;i++){
  if(RESTART.test(s[i].raw)&&s[i].tokens.length<=12){cut.add(i);reasons.push({i,kind:'restart'});continue}
  for(let k=1;k<=lookAhead&&i+k<s.length;k++){const b=s[i+k];if(b.start-s[i].end>window)break;
   if(isRetakeOf(s[i],b)){cut.add(i);for(let m=1;m<k;m++)if(s[i+m].tokens.length<=4)cut.add(i+m);reasons.push({i,kind:'repeat',keep:i+k});break}}}
 // Merge cut sentences into ranges that run up to the next kept sentence, so the stumble's trailing pause goes too.
 const ranges=[];const idx=[...cut].sort((a,b)=>a-b);
 for(let n=0;n<idx.length;n++){let j=idx[n];const start=Math.max(0,s[j].start-pad);while(n+1<idx.length&&idx[n+1]===j+1){n++;j++}
  const end=j+1<s.length?Math.max(s[j].end,s[j+1].start-pad):s[j].end+pad;ranges.push([start,end])}
 return {ranges,count:idx.length,seconds:ranges.reduce((t,[a,b])=>t+(b-a),0),sentences:s.length}}

/** Where a quoted line was said: the best-matching run of words, as [start,end] source seconds, or null. */
export function findLine(words,line){const want=String(line||'').split(/\s+/).map(norm).filter(t=>t&&!FILLER.has(t));if(!want.length)return null;
 const toks=words.map(w=>norm(w.word));let best=null;
 for(let i=0;i<toks.length;i++){if(toks[i]!==want[0]&&toks[i]!==want[1])continue;let hit=0,j=i,k=0;
  while(j<toks.length&&k<want.length&&j-i<want.length+3){if(!toks[j]||FILLER.has(toks[j])){j++;continue}if(toks[j]===want[k]){hit++;k++;j++}else if(toks[j]===want[k+1]){k++}else j++}
  const score=hit/want.length;if(score>=.6&&(!best||score>best.score))best={score,start:words[i].start,end:words[Math.max(i,j-1)].end}}
 return best?[best.start,best.end]:null}

/** Lines worth a punch-in when Claude named none: sentences with emphasis (!, ?, numbers, "you"), spaced apart. */
export function keyLines(words,{gap=4,max=6}={}){
 const s=sentences(words).filter(x=>x.tokens.length>=3);const score=x=>(/[!?]/.test(x.raw)?2:0)+(/\d/.test(x.raw)?1.5:0)+(/\b(you|your|secret|never|always|stop|best|worst|why|how)\b/i.test(x.raw)?1:0);
 const ranked=s.map((x,i)=>({x,i,sc:score(x)})).sort((a,b)=>b.sc-a.sc||a.i-b.i),picked=[];
 for(const r of ranked){if(picked.length>=max)break;if(picked.every(p=>Math.abs(p.start-r.x.start)>=gap))picked.push(r.x)}
 // Nothing stood out: every other sentence, which is the classic talking-head jump-zoom rhythm.
 if(!picked.length)for(let i=1;i<s.length&&picked.length<max;i+=2)if(picked.every(p=>Math.abs(p.start-s[i].start)>=gap))picked.push(s[i]);
 return picked.sort((a,b)=>a.start-b.start).map(x=>[x.start,x.end])}

/** Where a goodbye at the very end starts ("thanks for watching", "see you next time", "bye"), or null.
    Only trailing sentences count, and never a call to action ("follow for more", "link in my bio"). */
const GOODBYE=/\b(?:thanks? (?:you )?(?:so much )?for watching|thank you(?: guys)?(?: so much)?|see (?:you|ya) (?:next time|soon|in the next|tomorrow|later)|bye(?:[- ]bye)?|peace out|that'?s (?:it|all) for (?:today|now|this (?:video|one))|until next time|catch you (?:later|next time)|signing off|take care)\b/i;
const CTA=/\b(?:follow|subscribe|link in (?:my )?bio|comment|save this|share this|dm me|check out|click|sign up|download)\b/i;
export function findOutro(words,{tail=12}={}){const s=sentences(words);if(!s.length)return null;const end=s.at(-1).end;let from=null;
 for(let i=s.length-1;i>=0;i--){const x=s[i];if(end-x.start>tail)break;if(GOODBYE.test(x.raw)&&!CTA.test(x.raw)&&x.tokens.length<=14)from=x.start;else break}
 return from==null||from-s[0].start<1?null:from}
