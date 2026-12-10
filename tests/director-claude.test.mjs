import test from 'node:test';
import assert from 'node:assert/strict';
import {directorContext} from '../src/director-claude.mjs';

const project={aspect:'9:16',clips:[{id:'a',kind:'video',mediaId:'m1',name:'A',in:2,out:12,speed:2},{id:'b',kind:'image',mediaId:'m2',name:'B',in:0,out:3,speed:1,look:'vivid'}],
 texts:[{id:'t1',kind:'title',text:'Hi',start:0,duration:2,position:'center',color:'#ffffff',fontSize:44,fontWeight:700}],music:null};

test('director context lays clips out on the timeline and carries the selection',()=>{
 const analyses=new Map([['m1',{analyzedAt:1,hasAudio:true,transcript:{segments:[{start:0,end:2,text:'hello there'}]},scenes:[{start:0}],silences:[],beats:[]}],['unused',{analyzedAt:1}]]);
 const c=directorContext(project,analyses,{selectedTextId:'t1',playhead:1.23456});
 assert.deepEqual(c.clips.map(x=>[x.id,x.timelineStart,x.timelineEnd]),[['a',0,5],['b',5,8]]);
 assert.equal(c.durationSeconds,8);
 assert.equal(c.selection.selectedTextId,'t1');assert.equal(c.selection.playhead,1.235);
 assert.equal(c.texts[0].text,'Hi');
 assert.deepEqual(c.footage.map(f=>f.mediaId),['m1'],'only footage used on the timeline is sent');
 assert.match(c.footage[0].transcript,/hello there/);
});

test('director context caps long content',()=>{
 const many={...project,texts:Array.from({length:200},(_,i)=>({id:'t'+i,kind:'caption',text:'x'.repeat(500),start:0,duration:1}))};
 const c=directorContext(many,new Map());
 assert.equal(c.texts.length,120);assert.equal(c.texts[0].text.length,200);
});

import {directorTier} from '../src/director-claude.mjs';
test('director routes by cost: Haiku for quick edits and questions, Sonnet for writing and footage work',()=>{
 for(const p of ['make it hello everyone','make the title pop','move the logo higher'])assert.deepEqual([directorTier(p).tier,directorTier(p).model],['fast','claude-haiku-5-5'],p);
 assert.deepEqual(directorTier('make it pop').thinking,{type:'disabled'});
 for(const p of ['what is my video about?','is this good for reels?'])assert.deepEqual([directorTier(p).tier,directorTier(p).model],['question','claude-haiku-5-5'],p);
 for(const p of ['add a catchy hook and make it feel cinematic, then trim the intro','translate the captions to Hindi','rewrite the title'])assert.equal(directorTier(p).model,'claude-sonnet-5-5',p);
 for(const p of ['remove the pauses','split at scene changes'])assert.equal(directorTier(p).model,'claude-haiku-5-5',p);
 assert.deepEqual(directorTier('rewrite the title').thinking,{type:'between_tools'});
});

import {claudeCost,claudeCredits,transcriptionCredits,creditsFor} from '../src/credits.mjs';
test('credits charge real cost, rounded up, so a maxed-out plan keeps at least half its price',()=>{
 assert.equal(claudeCredits('claude-haiku-5-5',{input_tokens:6000,output_tokens:400}),1,'a quick Haiku edit is 1 credit');
 assert.equal(claudeCredits('claude-sonnet-5-5',{input_tokens:7000,output_tokens:1200}),26);
 assert.equal(claudeCredits('claude-opus-5-5-20270101',{input_tokens:1000,output_tokens:0}),4,'dated model ids price like their family');
 assert.equal(claudeCredits('unknown-model',{input_tokens:1000}),4,'unknown models price as the most expensive');
 assert.equal(transcriptionCredits(60),6);assert.equal(transcriptionCredits(0),0);assert.equal(transcriptionCredits(5),1);
 assert.ok(Math.abs(claudeCost('claude-sonnet-5-5',{input_tokens:1e6})-2)<1e-9);
 assert.equal(creditsFor(.0010000001),2);assert.equal(creditsFor(.001),1);
 for(const [limit,yearlyMonthly] of [[200,276/12],[500,660/12]])assert.ok(limit*30*.001<=yearlyMonthly*.5,`limit ${limit} keeps 50% margin`);
});

test('director context sends the shared caption style once',()=>{
 const caps=Array.from({length:5},(_,i)=>({id:'c'+i,kind:'caption',text:'w'+i,start:i,duration:1,position:'bottom',color:'#ffffff',fontSize:30,fontWeight:800}));caps[2].color='#ffe074';
 const c=directorContext({...project,texts:[...project.texts,...caps]},new Map());
 assert.deepEqual(c.captionStyle,{position:'bottom',color:'#ffffff',fontSize:30,fontWeight:800,bg:'none',anim:'fade'});
 assert.deepEqual(c.texts.find(t=>t.id==='c0'),{id:'c0',kind:'caption',text:'w0',start:0,duration:1});
 assert.equal(c.texts.find(t=>t.id==='c2').color,'#ffe074');
 assert.equal(c.texts.find(t=>t.id==='t1').fontSize,44,'titles keep their full style');
});

import {keepTitlesOffCaptions} from '../src/director-claude.mjs';
test('a new title never lands on the captions band at the same time',()=>{
 const caps={texts:[{id:'c1',kind:'caption',text:'hi',start:0,duration:2,position:'bottom'}]};
 const a=[{type:'add_text',kind:'title',text:'Hook',start:0,duration:3,position:'bottom'}];assert.equal(keepTitlesOffCaptions(a,caps),'center');assert.equal(a[0].position,'center');
 const b=[{type:'add_text',kind:'title',text:'Hook',start:5,duration:3,position:'bottom'}];assert.equal(keepTitlesOffCaptions(b,caps),null,'no captions on screen then');
 const c=[{type:'add_text',kind:'title',text:'Hook',start:0,duration:3,position:'top'}];assert.equal(keepTitlesOffCaptions(c,caps),null,'Claude chose a free band');
 const d=[{type:'add_text',kind:'title',text:'Hook',start:0,duration:3,position:'center'}];assert.equal(keepTitlesOffCaptions(d,{texts:[],template:{elements:[{type:'captions',start:0,duration:9,position:'center'}]}}),'top');
});

import {directorTier as tierOf,directorEstimate as estimateOf} from '../src/director-claude.mjs';
test('"edit it like this" with a reference goes to Sonnet with thinking; plain placement stays fast',()=>{
 assert.equal(tierOf('make the edit like this video',{reference:true}).tier,'style');
 assert.equal(tierOf('same vibe as this one',{reference:true}).model,'claude-sonnet-5-5');
 assert.equal(tierOf('make the edit like this video').tier==='style',false,'no reference attached');
 assert.equal(tierOf('put it at the end',{reference:true}).tier,'fast');
 assert.equal(estimateOf('match this style',{reference:true}),60);
});

test('director context describes a caption style so Claude can restyle it',()=>{
 assert.equal(directorContext(project,new Map()).captionDesign,null);
 const withStyle={...project,template:{id:'interview-glow',name:'Lime Pop',style:{accent:'#c6f432',ink:'#ffffff',washA:'#000000',font:'sans'},
  elements:[{type:'captions',start:0,duration:8,position:'lower',y:.5,x:.3,scale:1.2,words:[['I',0,.4],['only',.4,.4]]}]}};
 const d=directorContext(withStyle,new Map()).captionDesign;
 assert.equal(d.name,'Lime Pop');assert.equal(d.words,2);assert.equal(d.position,.5);assert.equal(d.align,'left');assert.equal(d.size,1.2);
 assert.equal(d.highlightColor,'#c6f432');assert.ok(d.styles.some(s=>s.name==='Crimson Pop'&&s.look));
});

test('director context lists theme scenes so the Director can move or hide them',()=>{
 const themed={...project,template:{id:'lavender-editorial',name:'Lavender Editorial',theme:{id:'lavender-editorial',version:1},style:{},
  elements:[{type:'captions',start:0,duration:8,off:true,words:[['Search',1,.3]]},{type:'scene',kind:'intro',start:0,duration:.55,items:[]},{type:'scene',kind:'search',start:3.8,duration:3.6,text:'Search by brand',items:[],off:true}]}};
 const c=directorContext(themed,new Map());
 assert.equal(c.captionDesign.visible,false);assert.equal(c.theme,'lavender-editorial');assert.equal(directorContext(project,new Map()).theme,null);
 assert.deepEqual(c.themeScenes.map(s=>[s.index,s.name,s.start,s.text,s.visible]),[[0,'opening sweep',0,null,true],[1,'search card',3.8,'Search by brand',false]]);
 assert.deepEqual(directorContext(project,new Map()).themeScenes,[]);
});

test('a list of items is one request: it stays on the fast tier',async()=>{
 const {directorTier}=await import('../src/director-claude.mjs');
 assert.equal(directorTier('add a list card with three points: brands, gigs, payouts').tier,'fast');
 assert.equal(directorTier('cut the first 2 seconds, add a title, then add music').tier,'smart');
});
