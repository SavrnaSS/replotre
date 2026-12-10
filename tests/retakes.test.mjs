import test from 'node:test';
import assert from 'node:assert/strict';
import {sentences,findRetakes,findLine,keyLines,findOutro} from '../src/retakes.mjs';
import {applyOperations} from '../src/director.mjs';
import {cleanStyle} from '../src/director-claude.mjs';

// Words laid out one after another, 0.3s each with a 0.05s gap; "|" starts a new breath (1s pause).
function say(text,start=0){const out=[];let t=start;for(const part of text.split('|')){for(const w of part.trim().split(/\s+/)){out.push({word:w,start:t,end:t+.3});t+=.35}t+=1}return out}

test('a line said twice keeps the last take',()=>{
 const w=say('So the secret to growing is|So the secret to growing on Instagram is consistency.|Post every day.');
 const r=findRetakes(w);assert.equal(r.count,1);const [a,b]=r.ranges[0];
 assert.ok(a<=w[0].start&&b>=w[5].end,'the first attempt is cut');assert.ok(b<=w[6].start,'the second take stays');
});
test('a restart phrase is cut, normal speech is untouched',()=>{
 assert.equal(findRetakes(say('Today I will show you three tips.|Sorry, let me start again.|Today I will show you three easy tips.')).count,2);
 assert.equal(findRetakes(say('Hook your viewer fast.|Then explain one idea.|Finish with a call to action.')).count,0);
});
test('fillers do not stop a match, and sentences split on punctuation',()=>{
 const s=sentences(say('Um so this is it. And that is all.'));assert.equal(s.length,2);assert.deepEqual(s[0].tokens,['so','this','is','it']);
});
test('a quoted line is found in the words',()=>{
 const w=say('Most people quit after one week. That is why you never grow.');
 const at=findLine(w,'that is why you never grow');assert.ok(at&&at[0]===w[6].start);
 assert.equal(findLine(w,'completely different words here'),null);
});
test('key lines prefer emphasis and stay apart',()=>{
 const w=say('Here is the plan.|You need 3 posts a week!|Keep it simple.|Why does this work?|Because people trust habits.');
 const k=keyLines(w,{gap:2});assert.ok(k.length>=2);for(let i=1;i<k.length;i++)assert.ok(k[i][0]-k[i-1][0]>=2);
});
test('a trailing goodbye is found, a call to action is kept',()=>{
 const w=say('Post every single day for a month.|Thanks for watching, see you next time!');assert.ok(Math.abs(findOutro(w)-w[7].start)<1e-9);
 assert.equal(findOutro(say('Post every single day for a month.|Follow for more tips like this.')),null);
});

const clip={id:'c1',kind:'video',mediaId:'m1',in:0,out:12,speed:1};
const project=()=>({projectName:'Retakes',aspect:'9:16',clips:[{...clip}],texts:[],music:null,script:''});
const words=say('So the secret to growing is|So the secret to growing on Instagram is consistency.|Post every day!|Thanks for watching, bye!');
const analyses=new Map([['m1',{analyzedAt:1,hasAudio:true,duration:12,transcript:{words,segments:[],coverage:[[0,12]]}}]]);

test('remove_retakes cuts the timeline and reports what it cut',()=>{
 const r=applyOperations(project(),[{type:'remove_retakes'}],analyses);
 assert.equal(r.notes.retakes.count,1);assert.ok(r.notes.retakes.seconds>1);assert.ok(r.changed);
 assert.ok(r.data.clips[0].in>=words[5].end-.1&&r.data.clips[0].in<=words[6].start,'the timeline now starts at the kept take');
});
test('punch_in adds zoom keys inside the clip, cut_outro ends on the last strong line',()=>{
 const r=applyOperations(project(),[{type:'punch_in',lines:['post every day']}],analyses);const k=r.data.clips[0].keys;
 assert.equal(r.notes.punches,1);assert.ok(k.length>=4&&k.some(x=>x.zoom>1.1)&&k.at(-1).zoom===1);
 const o=applyOperations(project(),[{type:'cut_outro'}],analyses);assert.ok(o.notes.outro>1);assert.ok(o.data.clips[0].out<words.at(-4).start+.01);
});
test('speech steps ask for a transcript when there is none',()=>{
 for(const type of ['remove_retakes','punch_in','cut_outro'])assert.throws(()=>applyOperations(project(),[{type}],new Map([['m1',{analyzedAt:1,hasAudio:true}]])),/Transcribe/);
});
test('a saved style is cleaned to known fields and ranges',()=>{
 const s=cleanStyle({name:'Fast talking head',rules:['Jump cut every 2.4s','Captions, 3 words max',' ',7],settings:{pace:'fast',captionWords:9,speed:2,warmth:-30,evil:'x'}});
 assert.deepEqual(s.rules,['Jump cut every 2.4s','Captions, 3 words max']);assert.equal(s.settings.captionWords,6);assert.equal(s.settings.speed,1.3);assert.equal(s.settings.evil,undefined);
 assert.equal(cleanStyle({rules:[]}),null);
});

import {bigEditCredits} from '../src/credits.mjs';
test('big edits cost 55-60 credits, rising with the wait',()=>{
 assert.equal(bigEditCredits(3),55);assert.equal(bigEditCredits(8),55);assert.equal(bigEditCredits(19),58);assert.equal(bigEditCredits(30),60);assert.equal(bigEditCredits(90),60);assert.equal(bigEditCredits(NaN),60);
});

test('a punch-in on the opening line starts the clip zoomed in',()=>{
 const w=say('Stop scrolling right now!|Here is the plan.|Post every single day.');const a=new Map([['m1',{analyzedAt:1,hasAudio:true,duration:12,transcript:{words:w,segments:[],coverage:[[0,12]]}}]]);
 const r=applyOperations(project(),[{type:'punch_in',lines:['stop scrolling right now','post every single day']}],a);const k=r.data.clips[0].keys;
 assert.equal(r.notes.punches,2);assert.equal(k[0].t,0);assert.ok(k[0].zoom>1.1);for(let i=1;i<k.length;i++)assert.ok(k[i].t>k[i-1].t);
});

import {captionsForTimeline} from '../src/director.mjs';
test('a word that straddles a cut is captioned once, and a word limit is strict',()=>{
 const w=[['I',.1,.48],['only',.48,.78],['have',.78,1.22],['followers',1.22,2.28],['and',2.28,2.54],["I'm",2.54,2.88],['earning',2.88,3.3],['as',3.3,4.38],['a',4.38,4.66],['creator',4.66,4.68],['in',4.66,4.9],['India.',4.9,5.24]].map(([word,start,end])=>({word,start,end}));
 const a=new Map([['m1',{analyzedAt:1,hasAudio:true,duration:6,transcript:{words:w,segments:[{text:"I only have followers and I'm earning as a creator in India.",start:.1,end:5.24}],coverage:[[0,6]]}}]]);
 const base={id:'c',mediaId:'m1',kind:'video',name:'v',speed:1};
 const p={projectName:'x',aspect:'9:16',clips:[{...base,id:'c1',in:0,out:.84},{...base,id:'c2',in:.84,out:6}],texts:[],music:null,script:''};
 const caps=captionsForTimeline(p,a,'bold',2),all=caps.map(c=>c.text).join(' ').split(/\s+/);
 assert.equal(all.filter(x=>x==='have').length,1,'"have" appears once');
 assert.ok(caps.every(c=>c.text.split(/\s+/).length<=2),caps.map(c=>c.text).join(' | '));
});
test('a quoted punch-in zooms only the clip that says it',()=>{
 const w=say('I only have followers.|You do not need a big following.|The link is in my bio.');
 const a=new Map([['m1',{analyzedAt:1,hasAudio:true,duration:12,transcript:{words:w,segments:[],coverage:[[0,12]]}}]]);
 const cut=w[3].end+.5,p={...project(),clips:[{...clip,id:'c1',out:cut},{...clip,id:'c2',in:cut}]};
 const r=applyOperations(p,[{type:'punch_in',lines:['you do not need a big following']}],a);
 assert.equal(r.notes.punches,1);assert.ok(!r.data.clips[0].keys?.length,'the first clip is untouched');assert.ok(r.data.clips[1].keys.length>1);
});
test('a silence pass that cuts nothing keeps every clip and text id',()=>{
 const a=new Map([['m1',{analyzedAt:1,hasAudio:true,duration:12,silences:[]}]]);
 const p={...project(),texts:[{id:'t1',kind:'caption',text:'Hi there',start:1,duration:1,position:'bottom',color:'#ffffff',fontSize:30,fontWeight:800}]};
 const r=applyOperations(p,[{type:'remove_silence'}],a);
 assert.equal(r.data.clips[0].id,'c1');assert.equal(r.data.texts[0].id,'t1');
});
