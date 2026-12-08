import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeRanges,subtractRanges,covers,timelineRanges,speechSpans,packSpans,unpackTime,unpackTranscript,mergeTranscript,punctuateWords,phraseWords} from '../src/speech.mjs';
import {transcriptionNeed} from '../src/analysis.mjs';
import {captionsForTimeline} from '../src/director.mjs';

test('range math',()=>{
 assert.deepEqual(mergeRanges([[5,6],[0,2],[1.5,3]]),[[0,3],[5,6]]);
 assert.deepEqual(subtractRanges([[0,10]],[[2,4],[8,12]]),[[0,2],[4,8]]);
 assert.deepEqual(subtractRanges([[0,10]],[[0,9.9]]),[],'slivers are ignored');
 assert.ok(covers([[0,5],[5,9]],1,8.8));assert.ok(!covers([[0,5]],1,8));
 assert.deepEqual(timelineRanges([{mediaId:'m',in:3,out:5},{mediaId:'m',in:5.2,out:7},{mediaId:'x',in:0,out:9}],'m',6.5),[[2,6.5]]);
});

test('only untranscribed timeline ranges are sent',()=>{
 const asset={duration:120};
 assert.deepEqual(transcriptionNeed(asset,null,{}),[[0,120]],'no ranges: whole file');
 assert.deepEqual(transcriptionNeed(asset,null,{ranges:[[10,20],[15,30]]}),[[10,30]]);
 assert.deepEqual(transcriptionNeed(asset,{transcript:{coverage:[[0,25]]}},{ranges:[[10,40]]}),[[25,40]],'already covered part is skipped');
 assert.deepEqual(transcriptionNeed(asset,{transcript:{words:[]}},{ranges:[[10,40]]}),[],'legacy transcripts cover the whole file');
});

test('speech spans drop long silences but keep short pauses',()=>{
 const loud=n=>Array(n).fill(.2),quiet=n=>Array(n).fill(.001);
 const e=[...quiet(100),...loud(100),...quiet(10),...loud(50),...quiet(200),...loud(50),...quiet(50)];// 20ms windows
 const spans=speechSpans(e);
 assert.equal(spans.length,2,'a 0.2s pause stays inside; a 4s silence splits');
 assert.ok(Math.abs(spans[0][0]-1.8)<.03&&Math.abs(spans[0][1]-5.4)<.03,JSON.stringify(spans));
 const total=spans.reduce((n,[a,b])=>n+b-a,0);assert.ok(total<e.length*.02*.5,'less than half the audio is billed');
});

test('packed audio maps back to source time',()=>{
 const plan=packSpans([[10,12],[30,31]],.3);
 assert.equal(plan.billed,3.3);
 assert.equal(unpackTime(plan,1),11);assert.equal(unpackTime(plan,2.5),30.2);assert.equal(unpackTime(plan,2.1),12,'joint snaps to the nearer edge');assert.equal(unpackTime(plan,2.25),30);
 const t=unpackTranscript(plan,{words:[{word:'hi',start:.5,end:.9},{word:'there',start:2.4,end:2.9}],segments:[{text:' hi there',start:.5,end:2.9}]},100);
 assert.deepEqual(t.words.map(w=>[w.start,w.end]),[[10.5,10.9],[30.1,30.6]]);
 const merged=mergeTranscript({words:[{word:'a',start:1,end:1.2}],segments:[{text:'a',start:1,end:1.2}],coverage:[[0,5]],usage:{billedSeconds:4,skippedSeconds:1}},t,{coverage:[[0,5],[9,32]],provider:'whisper-1',billed:3.3,skipped:19.7});
 assert.deepEqual(merged.coverage,[[0,5],[9,32]]);assert.equal(merged.usage.billedSeconds,7.3);assert.equal(merged.words[0].word,'a');assert.equal(merged.text,'a hi there');
});

test('captions phrase at punctuation and pauses without orphans',()=>{
 const W=(w,s,e)=>({word:w,start:s,end:e});
 const words=[W('so',0,.2),W('today',.2,.5),W('we',.5,.6),W('talk',.6,.9),W('about',.9,1.1),W('brand',1.1,1.4),W('deals',1.4,1.8),W('for',2.6,2.8),W('small',2.8,3),W('creators',3,3.5)];
 const segs=[{text:'So today we talk about brand deals.',start:0,end:1.8},{text:'For small creators!',start:2.6,end:3.5}];
 const p=phraseWords(punctuateWords(words,segs));
 assert.deepEqual(p.map(x=>x.text),['So today we talk','about brand deals.','For small creators!']);
 const one=phraseWords([W('Hello',0,.3),W('there',.3,.6),W('friends',.6,.9),W('and',.9,1),W('family',1.05,1.4)]);
 assert.ok(one.every(x=>x.text.split(' ').length>1),'no single-word orphans: '+JSON.stringify(one.map(x=>x.text)));
});

test('a clip outside the transcribed part asks for transcription instead of silently missing captions',()=>{
 const p={aspect:'9:16',clips:[{id:'c',kind:'video',mediaId:'m',name:'c',in:30,out:40,speed:1,volume:1}],texts:[],music:null};
 const info=new Map([['m',{hasAudio:true,duration:60,transcript:{words:[{word:'hi',start:1,end:2}],coverage:[[0,20]]}}]]);
 assert.throws(()=>captionsForTimeline(p,info),e=>e.status===409);
});
