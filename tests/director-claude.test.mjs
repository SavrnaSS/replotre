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
