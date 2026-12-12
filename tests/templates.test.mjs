import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {validateProject} from '../src/core.mjs';
import {timelineContext,localTemplate,claudeTemplate,applyThemePlan} from '../src/template-ai.mjs';

const Catalog=globalThis.ReplotreTemplateCatalog;
const baseProject=()=>({projectName:'Launch day',aspect:'9:16',texts:[],music:null,clips:[
 {id:'c1',kind:'video',mediaId:'m1',in:2,out:6,speed:1},
 {id:'c2',kind:'video',mediaId:'m1',in:10,out:14,speed:2}]});
const analyses=()=>new Map([['m1',{hasAudio:true,beats:[2.5,3,3.5,11,12],scenes:[{time:4}],
 transcript:{words:[{word:'nobody',start:1,end:1.5},{word:'talks',start:2.2,end:2.6},{word:'about',start:2.7,end:3},{word:'consistency',start:3.1,end:3.9},{word:'ever',start:10.5,end:11}]},
 frames:[{index:0,time:3}],vision:{summary:'A person talking to camera in a bright kitchen.',tags:['person','kitchen']}}]]);

test('every catalog template builds a valid, renderable instance', ()=>{
 for(const t of Catalog.TEMPLATES){
  const inst=Catalog.build(t.id,{duration:12,title:'Hello there',words:[{w:'consistency',t:1,d:.4}],beats:[.5,1,1.5]});
  const caps=inst.elements.filter(e=>e.type==='captions');assert.equal(caps.length,1,t.id);assert.equal(inst.elements[0].type,'captions');assert.equal(inst.needsSubject,false);
  if(!t.theme)assert.equal(inst.elements.length,1,t.id);
  for(const e of inst.elements){assert.ok(Catalog.ELEMENT_TYPES.includes(e.type));assert.ok(e.start>=0&&e.start<12);assert.ok(e.start+e.duration<=12.001,`${t.id} ${e.type} overruns`)}
  assert.deepEqual(Catalog.sanitize(inst),inst,'sanitize is idempotent');
 }
});

test('sanitize clamps hostile input and project validation stores the clean template', ()=>{
 const dirty={id:'crimson',style:{accent:'red',backdrop:9,font:'comic'},grade:{brightness:999},elements:[{type:'script',start:0},{type:'headline',start:0,duration:2,text:'big'},{type:'captions',start:-4,duration:1e9,text:'x'.repeat(900),position:'sideways',variant:'stack'}]};
 const clean=Catalog.sanitize(dirty);
 assert.equal(clean.elements.length,1,'only captions survive');assert.equal(clean.elements[0].type,'captions');assert.equal(clean.elements[0].text.length,160);assert.equal(clean.elements[0].position,'center');assert.equal(clean.elements[0].variant,'pill');
 assert.equal(clean.style.accent,Catalog.get('crimson').style.accent);assert.equal(clean.style.backdrop,1);assert.equal(clean.needsSubject,false);assert.equal(clean.grade.brightness,140);
 const p={...baseProject(),template:dirty};validateProject(p);assert.equal(p.template.elements.length,1);
 assert.throws(()=>validateProject({...baseProject(),template:'nope'}),/Invalid template/);
});

test('timeline context maps transcript words, beats and scenes through trims and speed', ()=>{
 const ctx=timelineContext(baseProject(),analyses());
 assert.equal(ctx.duration,6);
 assert.deepEqual(ctx.words.map(w=>[w.w,w.t]),[['talks',.2],['about',.7],['consistency',1.1],['ever',4.25]]);
 assert.deepEqual(ctx.beats,[.5,1,1.5,4.5,5]);
 assert.ok(ctx.scenes.includes(4)&&ctx.scenes.includes(2));
 const local=localTemplate('crimson',ctx);
 const captions=local.template.elements.find(e=>e.type==='captions');
 assert.equal(captions.words.length,4);assert.ok(captions.emphasis.includes('consistency'),'key words get the highlight');
});

const text0=sent=>sent.body.messages[0].content.at(-1).text;
test('Claude planner sends a grounded structured-output request and grounds the reply', async()=>{
 const requests=[];
 const plan={message:'Kept your hook word behind you and timed captions to speech.',name:'Ignored for apply',
  style:{accent:'#ffd0c0',ink:'#ffffff',washA:'#901c30',washB:'#300810',backdrop:.9,wash:.2,vignette:.5,grain:.1,glow:.2,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'script'},
  grade:{brightness:102,contrast:110,saturation:95,warmth:6},
  elements:[{type:'headline',start:0,duration:3,text:'consistency',sub:'nobody talks about',items:[],emphasis:['consistency'],value:0,behind:true,position:'top',variant:'standard'},
   {type:'captions',start:0,duration:99,text:'',sub:'',items:[],emphasis:['consistency'],value:0,behind:false,position:'lower',variant:'script'},
   {type:'keyword',start:1,duration:4,text:'',sub:'',items:['SHOW','UP'],emphasis:[],value:0,behind:true,position:'upper',variant:'standard'}]};
 const server=http.createServer((req,res)=>{let body='';req.on('data',c=>body+=c);req.on('end',()=>{requests.push({url:req.url,headers:req.headers,body:JSON.parse(body)});
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'msg_test',type:'message',role:'assistant',model:'claude-opus-5-5',stop_reason:'end_turn',stop_sequence:null,
   usage:{input_tokens:10,output_tokens:10},content:[{type:'text',text:JSON.stringify(plan)}]}))})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const prev={key:process.env.ANTHROPIC_API_KEY,url:process.env.ANTHROPIC_BASE_URL};
 process.env.ANTHROPIC_API_KEY='test-key';process.env.ANTHROPIC_BASE_URL=`http://127.0.0.1:${server.address().port}`;
 try{
  const ctx=timelineContext(baseProject(),analyses());
  const result=await claudeTemplate({templateId:'crimson',mode:'apply',brief:'punchier',ctx,dataDir:'/nonexistent',useFrames:true});
  const sent=requests[0];
  assert.match(sent.url,/\/v1\/messages/);
  // applying a style is Haiku's job: low effort, thinking off, no refusal fallback (Haiku has none), cached instructions
  assert.equal(sent.body.model,'claude-haiku-5-5');
  assert.equal(sent.body.fallbacks,undefined);
  assert.equal(sent.body.output_config.format.type,'json_schema');
  assert.equal(sent.body.output_config.effort,'low');
  assert.deepEqual(sent.body.thinking,{type:'disabled'});
  assert.deepEqual(sent.body.system[0].cache_control,{type:'ephemeral',ttl:'1h'});
  assert.doesNotMatch(text0(sent),/\[\d+\.\d+\]/,'transcript goes as words; timings are attached afterwards');
  const text=sent.body.messages[0].content.at(-1).text;
  assert.match(text,/consistency/);assert.match(text,/<editor_data>/);
  assert.equal(result.engine,'claude');assert.equal(result.template.id,'crimson');assert.equal(result.template.name,'Crimson Pop');
  const cap=result.template.elements.find(e=>e.type==='captions');
  assert.equal(cap.duration,6,'clamped to the timeline');assert.equal(cap.words.length,4,'word timings come from the transcript, not the model');
  assert.ok(!result.template.elements.some(e=>e.type!=='captions'),'big-text elements from the model are dropped');
 }finally{server.close();if(prev.key===undefined)delete process.env.ANTHROPIC_API_KEY;else process.env.ANTHROPIC_API_KEY=prev.key;if(prev.url===undefined)delete process.env.ANTHROPIC_BASE_URL;else process.env.ANTHROPIC_BASE_URL=prev.url}
});

test('caption templates: one track over the whole timeline, highlight on spoken key words', ()=>{
 const words='so it does not matter how much content you post if nobody watches consistency is everything and honestly growth takes time'.split(' ').map((w,i)=>({w,t:+(.3+i*.38).toFixed(2),d:.33}));
 for(const t of Catalog.TEMPLATES){const inst=Catalog.build(t.id,{duration:9,words});const [cap]=inst.elements;
  assert.equal(cap.start,0);assert.equal(cap.duration,9);assert.equal(cap.words.length,words.length);assert.ok(['pill','pillword'].includes(cap.variant),t.id);
  for(const k of cap.emphasis)assert.ok(!['so','it','does','not','how','much','you','if','is','and'].includes(k),'fillers never get the highlight')}
 const plain=Catalog.build('interview-glow',{duration:9,title:'',words:[]});
 assert.equal(plain.elements.length,1);assert.equal(plain.elements[0].words.length,0,'waits for a transcript instead of inventing captions');
});

test('MP4 caption overlay: only well-formed PNG strips that fit the frame are accepted', async()=>{
 const {parseCaptionOverlay,frameSize}=await import('../src/render.mjs');
 const png=(w,h)=>{const b=Buffer.alloc(80);Buffer.from('89504e470d0a1a0a','hex').copy(b,0);b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);return b.toString('base64')};
 const size={...frameSize(720,'9:16'),duration:10};assert.deepEqual(frameSize(720,'9:16'),{w:720,h:1280});assert.deepEqual(frameSize(1080,'9:16'),{w:1080,h:1920});assert.deepEqual(frameSize(1080,'16:9'),{w:1920,h:1080});assert.deepEqual(frameSize(1080,'4:5'),{w:1080,h:1350});
 const ok=parseCaptionOverlay({x:10,y:400,w:300,h:120,images:[png(300,120),png(300,120)],segments:[[.3,1.5,1],[1.5,2,0]]},size);
 assert.equal(ok.images.length,2);assert.deepEqual(ok.segments[0],[.3,1.5,1]);
 assert.throws(()=>parseCaptionOverlay({x:500,y:400,w:300,h:120,images:[png(300,120)],segments:[]},size),/fit the frame/);
 assert.throws(()=>parseCaptionOverlay({x:10,y:400,w:300,h:120,images:[png(200,120)],segments:[]},size),/Invalid caption image/,'image size must match the strip');
 assert.throws(()=>parseCaptionOverlay({x:10,y:400,w:300,h:120,images:[Buffer.from('not a png at all, really not a png at all, nope nope nope nope nope').toString('base64')],segments:[]},size),/Invalid caption image/);
 assert.throws(()=>parseCaptionOverlay({x:10,y:400,w:300,h:120,images:[png(300,120)],segments:[[2,1,0]]},size),/timing/);
 assert.throws(()=>parseCaptionOverlay({x:10,y:400,w:300,h:120,images:[png(300,120)],segments:[[0,1,5]]},size),/timing/,'image index must exist');
});

const timed=(text,step=.4)=>text.split(' ').map((w,i)=>({w,t:+(.3+i*step).toFixed(2),d:step*.85}));
test('Lavender Editorial binds its scenes to the speaker’s own words',()=>{
 const a=Catalog.build('lavender-editorial',{duration:20,words:timed('And I know this because I used to spend all of my time watching videos looking for an answer this video will help you skip the mistakes')});
 const sc=a.elements.filter(e=>e.type==='scene');assert.deepEqual(a.theme,{id:'lavender-editorial',version:1});
 assert.deepEqual(sc.map(e=>e.kind).sort(),['intro','line','outro','player','rows']);assert.equal(sc.find(e=>e.kind==='rows').text,'Mistake');
 const player=sc.find(e=>e.kind==='player');assert.equal(player.text,'watching videos');assert.equal(player.sub,'looking for an answer');assert.deepEqual(player.emphasis,['videos']);
 const line=sc.find(e=>e.kind==='line');assert.ok(line.start+line.duration<=player.start+1e-6,'scenes never overlap');
 assert.equal(a.elements.find(e=>e.type==='captions').design,'editorial');
 // Hinglish stays as spoken; a search verb gives the search card
 const b=Catalog.build('lavender-editorial',{duration:20,words:timed('Main bahut time waste karta tha phir maine search kiya aur answer mil gaya')});
 assert.equal(b.elements.find(e=>e.kind==='search')?.text,'search');
 // no concrete action or time cue: only the opening and closing sweeps, no invented graphics
 const c=Catalog.build('lavender-editorial',{duration:12,words:timed('The secret is consistency and nothing else matters')});
 assert.deepEqual(c.elements.filter(e=>e.type==='scene').map(e=>e.kind),['intro','outro']);
 // without a transcript nothing is placed from demo content
 const d=Catalog.build('lavender-editorial',{duration:12,words:[]});assert.equal(d.elements.find(e=>e.type==='captions').words.length,0);
 assert.ok(!d.elements.some(e=>e.text));
 // sanitize keeps scene fields and drops unknown kinds
 const s=Catalog.sanitize({...a,elements:[...a.elements,{type:'scene',kind:'hack',start:0,duration:1},{...player,off:true}]});
 assert.equal(s.elements.filter(e=>e.kind==='hack').length,0);assert.equal(s.elements.at(-1).off,true);assert.deepEqual(Catalog.sanitize(a),a);
});

test('Lavender Editorial phase 2: list card, single idea, question and closing title come from the transcript',()=>{
 const scenes=(text,step=.36)=>{const W=text.split(' ').map((w,i)=>({w,t:+(.3+i*step).toFixed(2),d:step*.85}));return Catalog.build('lavender-editorial',{duration:W.at(-1).t+1,words:W}).elements.filter(e=>e.type==='scene')};
 const noOverlap=sc=>{const main=sc.filter(e=>!['intro','outro','carry'].includes(e.kind)).sort((a,b)=>a.start-b.start);for(let i=1;i<main.length;i++)assert.ok(main[i].start>=main[i-1].start+main[i-1].duration-1e-6,`${main[i-1].kind} overlaps ${main[i].kind}`)};
 // a three-point list said with ordinals: the card has a counted heading and one row per point, each timed to when it is said
 const a=scenes('There are three things that grew my channel. First, post every single day. Second, reply to every comment. Third, collaborate with bigger creators. Do this and you will grow.');
 const list=a.find(e=>e.kind==='list');assert.equal(list.text,'3 Things');assert.deepEqual(list.items,['Post every single day','Reply to every comment','Collaborate with bigger creators']);
 assert.equal(list.beats.length,3);assert.ok(list.beats[0]<list.beats[1]&&list.beats[1]<list.beats[2]);assert.ok(a.some(e=>e.kind==='carry'));assert.equal(a.find(e=>e.kind==='title').text,'You Will Grow');noOverlap(a);
 // a comma list under a named heading
 const b=scenes('Now, you need to learn the blueprint: content, distribution, and sales. Welcome to the attention economy and good luck out there today.');
 assert.deepEqual(b.find(e=>e.kind==='list')?.items,['Content','Distribution','Sales']);assert.equal(b.find(e=>e.kind==='list').text,'Blueprint');noOverlap(b);
 // Hinglish single idea: a statement in the speaker's own words, no list card
 const c=scenes('Dekho sabse important baat ye hai ki consistency hi asli secret hai. Agar tum roz post karoge toh algorithm tumhe push karega. Bas itna yaad rakhna, roz post karo.');
 assert.equal(c.find(e=>e.kind==='statement')?.text,'Consistency hi asli secret hai');assert.ok(!c.some(e=>e.kind==='list'));assert.equal(c.find(e=>e.kind==='title').text,'Roz Post Karo');noOverlap(c);
 // a question gets the explainer panel with the answer that follows; the closing title stays within the last 3 seconds
 const d=scenes('Why do most creators fail? Because they quit too early. Keep going and you will see results in a few months.');
 const q=d.find(e=>e.kind==='question');assert.equal(q.text,'Why do most creators fail');assert.equal(q.sub,'Because they quit too early');
 const tt=d.find(e=>e.kind==='title');assert.equal(tt.text,'Keep Going');assert.ok(tt.duration<=3.001);noOverlap(d);
});

test('hidden captions survive sanitize (Graphics only keeps the transcript without showing it)',()=>{
 const t=Catalog.build('lavender-editorial',{duration:10,words:[{w:'hello',t:1,d:.3}]});t.elements[0].off=true;
 const s=Catalog.sanitize(t);assert.equal(s.elements.find(e=>e.type==='captions').off,true);assert.deepEqual(Catalog.sanitize(s),s);
 delete t.elements[0].off;assert.equal(Catalog.sanitize(t).elements[0].off,undefined);
});

test('Lavender Editorial hero word: the name the speaker introduces, once, behind them',()=>{
 const scenes=(text,step=.36)=>{const W=text.split(' ').map((w,i)=>({w,t:+(.3+i*step).toFixed(2),d:step*.85}));return Catalog.build('lavender-editorial',{duration:W.at(-1).t+1,words:W}).elements.filter(e=>e.type==='scene')};
 const a=scenes('I recently explored this platform called Relancer jisme creators ko opportunities milegi and you can explore the gigs');
 const h=a.find(e=>e.kind==='hero');assert.equal(h.text,'RELANCER');assert.equal(h.behind,true);assert.equal(a.filter(e=>e.kind==='hero').length,1);
 assert.equal(scenes('Aaj main ek app ke baare mein bataungi jiska naam hai Notion. Ye sab organize karta hai.').find(e=>e.kind==='hero')?.text,'NOTION');
 assert.ok(!scenes('There are three things that grew my channel. First, post every single day. Second, reply to every comment.').some(e=>e.kind==='hero'),'no name, no hero');
 const s=Catalog.sanitize(Catalog.build('lavender-editorial',{duration:12,words:'this tool called Notion changed my life'.split(' ').map((w,i)=>({w,t:1+i*.4,d:.3}))}));assert.equal(s.elements.find(e=>e.kind==='hero').behind,true);
});

test('hero words: 1-3 by length, spaced out, each with its own entrance',()=>{
 const mk=(text,step=.36)=>text.split(' ').map((w,i)=>({w,t:+(.3+i*step).toFixed(2),d:step*.85}));
 const heroes=text=>{const W=mk(text);return Catalog.sanitize(Catalog.build('lavender-editorial',{duration:W.at(-1).t+1,words:W})).elements.filter(e=>e.kind==='hero').sort((a,b)=>a.start-b.start)};
 const long='I made 50,000 rupees last month from brand deals. Most creators never ask for money. The secret is a simple pitch email. I send it to ten brands every week. Within a month three of them replied with paid offers. Start today and you will see results. Here is the pitch I use. I tell them who I am, what my audience looks like and what I can make for them. Then I attach two reels that performed well and a simple price. That is it, no media kit needed.';
 const h=heroes(long);assert.ok(h.length>=2&&h.length<=3,'long video gets 2-3');assert.deepEqual(h.map(e=>e.anim),h.map((_,i)=>i%3));
 for(let i=1;i<h.length;i++)assert.ok(h[i].start-h[i-1].start>=1.4,"spaced out");
 assert.ok(h.every(e=>e.behind===true));
 assert.ok(heroes('Aaj main ek app ke baare mein bataungi jiska naam hai Notion. Ye sab organize karta hai.').length<=1,'short video gets one');
});

test('Lavender Editorial: no browser bar scene; old ones and old rails are dropped',()=>{
 const W='Most small creators struggle to find paid work. I recently found a platform called Relancer. In this website you can explore the gigs and check the requirements before you apply for anything.'.split(' ').map((w,i)=>({w,t:+(.3+i*.36).toFixed(2),d:.3}));
 const a=Catalog.sanitize(Catalog.build('lavender-editorial',{duration:W.at(-1).t+1,words:W})).elements;
 assert.ok(!a.some(e=>e.kind==='screen'),'no browser bar');
 const old=Catalog.sanitize({...Catalog.build('lavender-editorial',{duration:12,words:[]}),elements:[{type:'scene',kind:'screen',start:2,duration:2.8,theme:'lavender-editorial',text:'relancer'},{type:'scene',kind:'rail',start:0,duration:12,theme:'lavender-editorial'}]});
 assert.equal(old.elements.length,0);
});

test('Lavender Editorial steps card: three or more actions in a row become a checklist timed to the words',()=>{
 const build=(text,step=.36)=>{const W=text.split(' ').map((w,i)=>({w,t:+(.3+i*step).toFixed(2),d:step*.85}));return {W,sc:Catalog.sanitize(Catalog.build('lavender-editorial',{duration:W.at(-1).t+1,words:W})).elements.filter(e=>e.type==='scene')}};
 const {W,sc}=build('Getting paid gigs is simple now. Sign up with your Instagram, pick a brief you like, record the reel, then submit it and withdraw your money every week.');
 const st=sc.find(e=>e.kind==='steps');assert.ok(st,'steps card');assert.ok(st.items.length>=3&&st.items.length<=4);assert.match(st.items[0],/^Sign up/);
 assert.equal(st.beats.length,st.items.length);assert.ok(st.beats.every((b,i)=>!i||b>=st.beats[i-1]),'items in spoken order');
 assert.ok(!build('I love cooking pasta on sundays with my family and friends.').sc.some(e=>e.kind==='steps'),'no actions, no card');
});

test('Lavender Editorial closes with the outro over the last 1.25s; a scene running into it ends just after the wipe covers it',()=>{
 const words=[];let t=.4;for(const w of 'so here is the thing you need to know about growing on this platform today and every day after that okay'.split(' ')){words.push({w,t,d:.3});t+=.42}
 const c=Catalog.build('lavender-editorial',{duration:12,aspect:'9:16',words});const sc=c.elements.filter(e=>e.type==='scene'),o=sc.find(e=>e.kind==='outro');
 assert.ok(o);assert.equal(o.start,10.75);assert.equal(o.duration,1.25);
 for(const e of sc)if(e!==o&&e.kind!=='intro')assert.ok(e.start+e.duration<=o.start+.8+1e-6||e.start+e.duration-e.start<1.2,`${e.kind} runs past the wipe`);
 const short=Catalog.build('lavender-editorial',{duration:5,aspect:'9:16',words:words.slice(0,8)});assert.ok(!short.elements.some(e=>e.kind==='outro'));
});

test('Refine with AI on a theme: decisions are applied to the layout and grounded in the transcript',()=>{
 const text='So I recently found a platform called Relancer where creators get paid. In this website you can explore the gigs then check the requirements then search by brand and apply for 12000 rupees every month okay';
 const words=text.split(' ').map((w,i)=>({w,t:+(.4+i*.42).toFixed(2),d:.35})),ctx={duration:words.at(-1).t+1.6,aspect:'9:16',words,vision:[]};
 const base=Catalog.build('lavender-editorial',ctx);const steps0=base.elements.find(e=>e.kind==='steps');assert.ok(steps0,'steps card to refine');
 const t=applyThemePlan(structuredClone(base),{accent:'#7c3aed',captionPosition:'lower',captionSize:1.2,emphasis:['relancer','gigs','tumhe','banana','paid'],
  heroWords:['Relancer','12000','banana'],steps:{keep:true,heading:'Relancer',items:['Explore gigs','Check requirements','Search brands','Apply']},opening:true,closing:false},ctx);
 const cap=t.elements.find(e=>e.type==='captions');assert.deepEqual(cap.emphasis,['relancer','gigs','paid'],'only words that were said');assert.equal(cap.position,'lower');assert.equal(cap.scale,1.2);
 assert.equal(t.style.accent,'#7c3aed');assert.ok(!t.elements.some(e=>e.kind==='outro'),'closing removed');assert.ok(t.elements.some(e=>e.kind==='intro'));
 const h=t.elements.filter(e=>e.kind==='hero');assert.ok(h.length>=1&&h.length<=2);assert.ok(!h.some(e=>e.text==='BANANA'),'never a word that was not said');
 for(const e of h){const others=t.elements.filter(x=>x.type==='scene'&&!['intro','outro','hero'].includes(x.kind));assert.ok(!others.some(x=>e.start<x.start+x.duration&&e.start+e.duration>x.start),'heroes keep clear of other scenes')}
 const st=t.elements.find(e=>e.kind==='steps');assert.equal(st.text,'Relancer');assert.equal(st.items.length,4);assert.equal(st.beats.length,4);
 assert.ok(Catalog.sanitize(t).elements.length===t.elements.length,'survives sanitize');
 const none=applyThemePlan(structuredClone(base),{accent:'',captionPosition:'keep',captionSize:1,emphasis:[],heroWords:[],steps:{keep:false,heading:'',items:[]},opening:true,closing:true},ctx);
 assert.ok(!none.elements.some(e=>e.kind==='hero'||e.kind==='steps'),'removing graphics works');
});

test('Paper Archive: title, word strips, outline, doodle and torn paper all come from the speaker’s words',()=>{
 const text='The Halo Effect is a bias that is subtly influencing your thoughts. Someone with one positive trait, like being good looking, makes us assume they are intelligent, kind, and successful. But it can also work in reverse. Someone who is charismatic seems like a strong leader every single time you meet them in real life today. Why does this happen to us?';
 let t=.3;const words=text.split(' ').map(w=>{const o={w,t:+t.toFixed(2),d:.26};t+=/[.?]$/.test(w)?.55:.29;return o});
 const tp=Catalog.sanitize(Catalog.build('paper-archive',{duration:t+1.5,words}));const sc=tp.elements.filter(e=>e.type==='scene'),by=k=>sc.find(e=>e.kind===k);
 assert.deepEqual(tp.theme,{id:'paper-archive',version:1});assert.equal(tp.elements.find(e=>e.type==='captions').design,'label');
 assert.equal(by('ptitle').text,'The Halo Effect');assert.equal(by('ptitle').start,.5,'the title rips in as the opening clears');assert.equal(by('pintro').start,0,'paper opening at the very start');assert.equal(by('ptitle').behind,true);
 assert.deepEqual(by('pcollage').items,['intelligent','kind','successful']);assert.equal(by('pcollage').beats.length,3);assert.equal(by('pcollage').behind,true);
 const col=by('pcollage'),pos=words.find(x=>x.w==='positive');assert.ok(Math.abs(col.start+col.value-pos.t)<.01,'the halo lands on "positive"');assert.ok(col.beats[0]>=1&&col.duration>=3,'the collage opens before the list');
 assert.equal(by('poutline').text,'charismatic');assert.equal(by('poutline').behind,true);
 assert.ok(by('ptear'),'torn paper on the turn ("But…")');assert.ok(by('pdoodle'),'question doodle');assert.deepEqual(by('pdoodle').items,['why','happen']);
 const end=by('pend');assert.ok(end&&Math.abs(end.start+end.duration-(t+1.5))<.02,'paper ending closes the video');assert.equal(end.text,'The Halo Effect');
 assert.ok(sc.every(e=>e===end||e.start+e.duration<=end.start+.75+1e-6),'graphics finish as the ending paper covers the frame');
 const main=sc.filter(e=>e.kind!=='ptear'&&e.kind!=='pintro'&&e.kind!=='pend').sort((a,b)=>a.start-b.start);for(let i=1;i<main.length;i++)assert.ok(main[i].start>=main[i-1].start+main[i-1].duration-1e-6,`${main[i-1].kind} overlaps ${main[i].kind}`);
 // a figure gets a stamp, a stressed statement a clipping with the stressed word highlighted
 {const tx='So here is my story about growing online fast today. It started slowly with almost no views at all for months. We grew to 90% retention in a month with one change. You must never post without a hook at the start of a reel. That is the whole thing really.';let tt=.3;const ws=tx.split(' ').map(w=>{const o={w,t:+tt.toFixed(2),d:.26};tt+=/[.?]$/.test(w)?.55:.29;return o});
  const t2=Catalog.sanitize(Catalog.build('paper-archive',{duration:tt+1.5,words:ws})),f=k=>t2.elements.find(e=>e.kind===k);
  assert.equal(f('pstamp')?.text,'90%');assert.ok(f('pnote')?.text.includes('never'),'clipping holds the statement');assert.deepEqual(f('pnote').items,['never'])}
 // nothing invented without a transcript, and Lavender scenes never appear in this theme
 assert.equal(Catalog.build('paper-archive',{duration:10,words:[]}).elements.filter(e=>e.type==='scene').length,0);
 assert.ok(!sc.some(e=>['intro','outro','hero','steps'].includes(e.kind)));
});

test('Glow List: numbered points, glow cards and flares come from the speaker’s words',()=>{
 const text='These 6 skills will make your whole life sorted in 2026. The first skill is communication. If you can speak clearly, people listen to you, they trust you, and they remember you. The second skill is negotiation. Every deal you make depends on it, salary, rent, and clients.';
 let t=.3;const words=text.split(' ').map(w=>{const o={w,t:+t.toFixed(2),d:.26};t+=/[.?]$/.test(w)?.55:.29;return o});
 const tp=Catalog.sanitize(Catalog.build('glow-list',{duration:t+1.5,words})),sc=tp.elements.filter(e=>e.type==='scene'),of=k=>sc.filter(e=>e.kind===k);
 assert.equal(tp.elements.find(e=>e.type==='captions').design,'glow');
 assert.deepEqual(of('gnumber').map(e=>[e.sub,e.text]),[['#1','communication'],['#2','negotiation']]);
 assert.ok(of('gcards').length>=1&&of('gcards')[0].items.length>=2,'a glow card lists what is said after a point');
 assert.ok(of('gflare').length>=1,'a flare on a big word');
 assert.ok(of('gzoom').length>=1,'jump-cut punch-ins');const main=sc.filter(e=>e.kind!=='gflare'&&e.kind!=='gzoom').sort((a,b)=>a.start-b.start);for(let i=1;i<main.length;i++)assert.ok(main[i].start>=main[i-1].start+main[i-1].duration-1e-6,`${main[i-1].kind} overlaps ${main[i].kind}`);
 // "first" on its own is not a list
 let u=.3;const lone='At first I did not know what to do with my channel at all.'.split(' ').map(w=>{const o={w,t:+u.toFixed(2),d:.26};u+=.29;return o});
 assert.equal(Catalog.build('glow-list',{duration:u+1,words:lone}).elements.filter(e=>e.kind==='gnumber').length,0);
});

test('Glow cards keep per-row edits: thumbnail words, library images and word styles, aligned with the rows',()=>{
 const t=Catalog.sanitize({id:'glow-list',name:'Glow List',style:{},elements:[{type:'scene',kind:'gcards',theme:'glow-list',start:1,duration:3,text:'my topic',sub:'My channel',items:['First title','Second title'],thumbs:['BIG','',' extra '],images:['media_1','bad id/../x','media_3'],looks:[0,7,2]}]});
 const e=t.elements.find(x=>x.kind==='gcards');
 assert.deepEqual(e.thumbs,['BIG','']);assert.deepEqual(e.images,['media_1','']);assert.deepEqual(e.looks,[0,-1]);assert.equal(e.text,'my topic');assert.equal(e.sub,'My channel');
});

test('The studio only calls template functions that templates.js exports',async()=>{
 const fs=await import('node:fs');const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8'),tpl=fs.readFileSync(new URL('../templates.js',import.meta.url),'utf8');
 const used=[...new Set([...app.matchAll(/ReplotreTemplates\?\.(\w+)\?\.\(/g)].map(m=>m[1]))];const a=tpl.indexOf('window.ReplotreTemplates={');assert.ok(a>0);
 const body=tpl.slice(a);// the export object and what follows it: a name defined there as a key or method
 for(const k of used)assert.ok(new RegExp(`(^|[\\s{,])${k}\\s*[:,(}]`,'m').test(body),`templates.js does not export ${k}`);
});

test('Street Bold: call card, colour reel, ghost figure, followers list, calendar, whips and punch-ins come from the words',()=>{
 const text='You know that agent that sells way more than you. They are not actually better. They just show up every week on video. They cold call the seller first. We shoot the best social media content for realtors. Four to eight videos a month. And months later everybody will know who you are. So reach out today and we will talk.';
 let t=.3;const words=text.split(' ').map(w=>{const o={w,t:+t.toFixed(2),d:.24};t+=/[.?]$/.test(w)?.55:.29;return o});
 const tp=Catalog.sanitize(Catalog.build('street-bold',{duration:t+1,words})),sc=tp.elements.filter(e=>e.type==='scene'),of=k=>sc.filter(e=>e.kind===k);
 assert.equal(tp.elements.find(e=>e.type==='captions').design,'street');
 assert.ok(tp.elements.find(e=>e.type==='captions').behind,'Street captions sit behind the speaker');
 assert.equal(of('scall').length,1);assert.equal(of('scall')[0].text,'Seller');
 assert.equal(of('sreel').length,1);assert.ok(of('sreel')[0].behind);
 assert.equal(of('sghost')[0]?.text,'4 to 8');assert.ok(of('sghost')[0].behind);
 assert.equal(of('slist').length,1);assert.ok(of('slist')[0].behind);
 assert.ok(of('sicon').length>=1);assert.ok(of('swhip').length>=1);assert.ok(of('gzoom').length>=1);
 // nothing full-frame runs over a card
 for(const w of of('swhip'))for(const k of ['scall','sreel','slist'])for(const x of of(k))assert.ok(w.start>=x.start+x.duration||w.start+w.duration<=x.start);
});

test('Street Bold: the 3D icon matches what is named',()=>{
 const pick=text=>{let t=.3;const words=text.split(' ').map(w=>{const o={w,t:+t.toFixed(2),d:.24};t+=.3;return o});return Catalog.build('street-bold',{duration:t+2,words}).elements.filter(e=>e.kind==='sicon').map(e=>e.text)};
 assert.deepEqual(pick('I made good money on this one deal and it was fun for all of us'),['money']);
 assert.deepEqual(pick('we post it every week and it works for all of us here today'),['calendar']);
 assert.deepEqual(pick('people really love what we do and it works for all of us'),['heart']);
});

test('Street Bold caption switches for doodles and the brushed key word survive sanitize', ()=>{
 const t=Catalog.build('street-bold',{duration:6,words:[{w:'we',t:.3,d:.2},{w:'sell',t:.6,d:.3},{w:'homes',t:1,d:.3}]});
 const cap=t.elements.find(e=>e.type==='captions');assert.equal(cap.doodles,undefined);assert.equal(cap.texture,undefined);
 cap.doodles=false;cap.texture=false;cap.stack=false;cap.emerge=false;cap.sync=false;const back=Catalog.sanitize(t).elements.find(e=>e.type==='captions');
 assert.equal(back.doodles,false);assert.equal(back.texture,false);assert.equal(back.stack,false);assert.equal(back.emerge,false);assert.equal(back.sync,false);assert.equal(back.behind,true);
 cap.doodles=true;delete cap.texture;const on=Catalog.sanitize(t).elements.find(e=>e.type==='captions');assert.equal(on.doodles,undefined);assert.equal(on.texture,undefined);
});

test('Street Bold carries a sound-effects level that sanitize keeps and clamps; other looks have none', ()=>{
 const t=Catalog.build('street-bold',{duration:6,words:[{w:'we',t:.3,d:.2},{w:'sell',t:.6,d:.3}]});assert.equal(t.style.sfx,.7);
 t.style.sfx=.25;assert.equal(Catalog.sanitize(t).style.sfx,.25);t.style.sfx=7;assert.equal(Catalog.sanitize(t).style.sfx,1);t.style.sfx=0;assert.equal(Catalog.sanitize(t).style.sfx,0);
 delete t.style.sfx;assert.equal(Catalog.sanitize(t).style.sfx,.7,'an older Street Bold project gets the default level');
 const other=Catalog.TEMPLATES.find(x=>x.id!=='street-bold'&&x.style&&x.style.sfx==null);if(other)assert.equal(Catalog.sanitize({id:other.id,style:other.style,elements:[]}).style.sfx,undefined);
});
