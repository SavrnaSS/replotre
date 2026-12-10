/* Replotre template catalog — shared by the studio (classic script) and the server (ESM side-effect import).
 * A template is a creative direction: a colour grade, a backdrop treatment and a set of timed motion elements.
 * build(ctx) lays the elements out against the real timeline (duration, transcript words, beats, scenes).
 * sanitize(instance) is the single validator for anything that reaches the renderer or the database. */
(function(root){
'use strict';
// Templates are caption styles only: no big titles, cards or overlays (the renderer can still draw them for old projects).
const ELEMENT_TYPES=['captions','scene'];
// Scene components a theme can place (drawn by templates.js R.scene). Each is optional, timed to the speaker's words.
const SCENE_KINDS=['intro','player','search','line'];
const FONTS=['serif','sans','condensed','script','mono'];
const POSITIONS=['top','upper','center','lower','bottom'];
const VARIANTS=['pill','pillword','box','karaoke','minimal','outline'];
const STOP=new Set('a an and are as at be been but by for from had has have he her his i if in into is it its just me my no not of on or our she so that the their them then there they this to too up us was we were what when which who will with you your yeah okay um uh like really very can do dont im its thats get got going does did doing done have having been will would could should about just thing things kind gonna wanna want know think also then than because much many more some every something anything really actually basically literally maybe sure right okay yeah well even still always never here there these those where while which whats youre theyre were said says say make made take took give gave come came went goes look looking feel felt guys tum tumhe tumko tumhara tumhari mujhe mujhko mera meri mere main mai hum humko hamara hamari humne aap aapka aapki aapko yeh ye yah woh wo vo voh hai hain tha thi the ho hoga hogi hota hoti kya kyu kyun kyon kaise kaisa kaun kab kahan jo jab tab ab bhi to toh ki ka ke ko se me mein par pe aur ya na nahi nhi nahin haan han ek kuch sab bahut bohot bohut jaise isme usme jisme isko usko unko inko unka inka iska uska jiska apna apne apni raha rahe rahi rha rhe rhi kar karo karna karte karta karti kiya kiye diya liya hua hue huye gaya gayi gaye wala wale wali bhai yaar yar matlab bas phir fir abhi accha acha theek thik sirf bilkul'.split(' '));
const hex=v=>typeof v==='string'&&/^#[0-9a-fA-F]{6}$/.test(v);
const num=(v,min,max,d)=>{const n=typeof v==='number'&&Number.isFinite(v)?v:d;return Math.min(max,Math.max(min,n))};
const str=(v,max)=>String(v??'').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,'').slice(0,max);
const pick=(v,list,d)=>list.includes(v)?v:d;
const round=n=>Math.round(n*1000)/1000;

/* ---------- Themes: versioned edit recipes ----------
   A theme is authored once as data (palette, type, caption design, scene components and the rules that place them)
   and bound to the creator's own footage and timed words each time it is applied. Nothing from a reference video is
   stored: every caption, label and claim comes from the project's transcript. Future themes use this same shape. */
const THEME_RECIPES={
 'lavender-editorial':{version:1,
  palette:{violet:'#8b5cf6',violetDeep:'#6d3ef0',lilac:'#c9b8ff',paper:'#fbfaff',ink:'#1d1a24',charcoal:'#17161b'},
  type:{caption:'sans',display:'sans'},
  captions:{design:'editorial',position:'center',maxWords:4},
  scenes:{
   intro:{dur:.55},
   // a concrete action becomes a graphic: the presenter keeps moving inside a small player (watching) or a search field (searching)
   action:{player:/^(watch(?:ing|ed)?|videos?|youtube|tutorials?|reels?|scroll(?:ing|ed)?|stream(?:ing)?|clips?|shows?|vlogs?|dekh(?:na|te|ti|ta)?|dekho)$/i,
    search:/^(search(?:ing|ed)?|googl(?:e|ing|ed)|look(?:ing)?|find(?:ing)?|answers?|research(?:ing)?|dhundh(?:na|te|ta|ti)?|khoj(?:na)?)$/i,minAt:1.2,dur:3.6},
   line:{cue:/^(time|hours?|minutes?|days?|weeks?|months?|years?|progress|percent|%|growth|steps?|level|waqt|samay|ghante|din|saal)$/i,dur:1.5,maxShare:.45}
  }}
};

const TEMPLATES=[
 {id:'lavender-editorial',name:'Lavender Editorial',tag:'Theme',ratio:'9:16',desc:'An editorial reel: compact white captions with violet key words, your footage shrinking into a player when you mention watching or searching, and a time line that tracks your words.',caption:'pill',design:'editorial',theme:'lavender-editorial',
  thumb:{bg:'linear-gradient(160deg,#7c4dff,#2a1a5e)',word:'my time',kicker:'to spend all of',font:'sans'},
  needsSubject:false,
  style:{accent:'#8b5cf6',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.18,grain:0,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:101,contrast:104,saturation:98,warmth:-4}},
 {id:'interview-glow',name:'Lime Pop',tag:'',ratio:'9:16',desc:'Bold white captions with a lime pill that pops onto the key word of every line.',caption:'pill',design:'pop',
  thumb:{bg:'linear-gradient(160deg,#3f5a12,#0d1206)',word:'FOLLOWERS',kicker:'I ONLY HAVE',font:'sans'},
  needsSubject:false,
  style:{accent:'#c6f432',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.2,grain:0,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:100,contrast:106,saturation:104,warmth:0}},
 {id:'crimson',name:'Crimson Pop',tag:'',ratio:'9:16',desc:'Captions set on dark slabs at a slight angle, with the key word in a red box.',caption:'pill',design:'slab',
  thumb:{bg:'linear-gradient(160deg,#8f1d30,#2a060d)',word:'CONTENT',kicker:'POST MORE',font:'sans'},
  needsSubject:false,
  style:{accent:'#e11d48',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.3,grain:0,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:101,contrast:108,saturation:100,warmth:4}},
 {id:'pop-captions',name:'Word Pop',tag:'',ratio:'9:16',desc:'A yellow pill glides from word to word and bounces as each one is spoken.',caption:'pillword',design:'jump',
  thumb:{bg:'linear-gradient(160deg,#f5b400,#7a4b00)',word:'NOW',kicker:'WATCH THIS',font:'sans'},
  needsSubject:false,
  style:{accent:'#ffd60a',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.2,grain:0,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:103,contrast:110,saturation:112,warmth:0}},
 {id:'beat-keyword',name:'Electric Blue',tag:'',ratio:'9:16',desc:'Karaoke style: each word fills with electric blue as it is spoken.',caption:'pillword',design:'karaoke',
  thumb:{bg:'linear-gradient(170deg,#1e3a8a,#0b1533)',word:'BOLD',kicker:'DRESSED IN',font:'sans'},
  needsSubject:false,
  style:{accent:'#2f7bff',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.3,grain:0,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:102,contrast:114,saturation:110,warmth:-6}},
 {id:'hero-float',name:'Hot Pink',tag:'',ratio:'9:16',desc:'Chunky lowercase sticker text with a hot-pink drop shadow and a tilted tag on the key word.',caption:'pill',design:'sticker',
  thumb:{bg:'linear-gradient(160deg,#b3203a,#2a040b)',word:'GLOW',kicker:'MADE TO',font:'sans'},
  needsSubject:false,
  style:{accent:'#ff3d8b',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.2,grain:0,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:104,contrast:108,saturation:114,warmth:2}},
 {id:'property-reel',name:'Cream Reel',tag:'',ratio:'9:16',desc:'Tall condensed captions, left-aligned, with a cream underline that wipes under the key word.',caption:'pill',design:'tall',
  thumb:{bg:'linear-gradient(160deg,#426c67,#101d17)',word:'HOME',kicker:'STEP INSIDE YOUR',font:'condensed'},
  needsSubject:false,
  style:{accent:'#ffe2b7',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.2,grain:0,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'condensed',accentFont:'sans'},
  grade:{brightness:102,contrast:108,saturation:105,warmth:8}},
 {id:'neon-pulse',name:'Neon Night',tag:'',ratio:'9:16',desc:'Glowing neon lettering; the spoken word flickers on in magenta.',caption:'pillword',design:'neon',
  thumb:{bg:'linear-gradient(160deg,#5b0f6b,#0b1030)',word:'LONG',kicker:'ALL NIGHT',font:'condensed'},
  needsSubject:false,
  style:{accent:'#ff3df2',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0.1,vignette:0.45,grain:0,glow:0.7,letterbox:0,leak:0,flicker:false,scanlines:false,font:'condensed',accentFont:'sans'},
  grade:{brightness:96,contrast:116,saturation:124,warmth:-18}},
 {id:'motion-deck',name:'Mono Bold',tag:'',ratio:'9:16',desc:'One big word at a time, flashed in a white box. Fast and punchy.',caption:'pillword',design:'single',
  thumb:{bg:'linear-gradient(160deg,#3a3d44,#16171b)',word:'SHORTER',kicker:'KEEP IT',font:'sans'},
  needsSubject:false,
  style:{accent:'#ffffff',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.35,grain:0.06,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:98,contrast:116,saturation:0,warmth:0}},
 {id:'editorial',name:'Highlighter',tag:'',ratio:'9:16',desc:'Condensed captions with a neon-yellow highlighter pen swiped across the key word.',caption:'pill',design:'marker',
  thumb:{bg:'linear-gradient(110deg,#454b47,#242828)',word:'MATTERS',kicker:'ONLY WHAT',font:'condensed'},
  needsSubject:false,
  style:{accent:'#e8ff5a',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.3,grain:0.08,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'condensed',accentFont:'sans'},
  grade:{brightness:100,contrast:120,saturation:14,warmth:0}},
 {id:'candlelit',name:'Candle Glow',tag:'',ratio:'9:16',desc:'Soft italic serif captions with a warm glow and the key word in peach.',caption:'pill',design:'soft',
  thumb:{bg:'linear-gradient(160deg,#7a2c5c,#1b0715)',word:'SIMPLE',kicker:'KEEP IT',font:'sans'},
  needsSubject:false,
  style:{accent:'#ffb38a',ink:'#fff7f0',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.35,grain:0,glow:0,letterbox:0,leak:0.12,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:100,contrast:104,saturation:92,warmth:20}},
 {id:'field-journal',name:'Golden Hour',tag:'',ratio:'9:16',desc:'Typewriter captions that type out letter by letter, with an amber underline on the key word.',caption:'pill',design:'type',
  thumb:{bg:'linear-gradient(110deg,#4c3b32,#b58a66)',word:'MOMENT',kicker:'LIVE IN THE',font:'sans'},
  needsSubject:false,
  style:{accent:'#ffb020',ink:'#fff4e6',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.4,grain:0.18,glow:0,letterbox:0,leak:0.3,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:103,contrast:96,saturation:88,warmth:30}},
 {id:'cinematic-wide',name:'Cinema Captions',tag:'',ratio:'16:9',desc:'Classic subtitle bar sized for widescreen, with the key word in orange.',caption:'pill',design:'cinema',
  thumb:{bg:'linear-gradient(110deg,#233a43,#5d7269)',word:'ANGLE',kicker:'A DIFFERENT',font:'sans'},
  needsSubject:false,
  style:{accent:'#ff9a3c',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.35,grain:0,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:98,contrast:112,saturation:106,warmth:10}},
 {id:'documentary',name:'Clean Sand',tag:'',ratio:'16:9',desc:'Calm sentence-case captions with a fine sand outline around the key word.',caption:'pill',design:'clean',
  thumb:{bg:'linear-gradient(110deg,#2f3a33,#7b8a72)',word:'STARTED',kicker:'WHERE IT ALL',font:'sans'},
  needsSubject:false,
  style:{accent:'#e2c77d',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.3,grain:0.08,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:100,contrast:104,saturation:90,warmth:6}},
 {id:'quote-card',name:'Mint Fresh',tag:'',ratio:'4:5',desc:'Captions in white chat bubbles, with the key word in a mint pill.',caption:'pill',design:'bubble',
  thumb:{bg:'linear-gradient(110deg,#0f5a45,#06231b)',word:'SIMPLE',kicker:'MAKE IT',font:'sans'},
  needsSubject:false,
  style:{accent:'#5ef0b5',ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.2,grain:0,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:102,contrast:104,saturation:100,warmth:0}}
];

/* ---------- Layout helpers (shared by the local planner and the server's Claude planner) ---------- */
function keywordsFrom(ctx,n=6){
 const counts=new Map(),src=(ctx.words?.length?ctx.words.map(w=>w.w):String(ctx.script||titleWords(ctx)||'').split(/\s+/));
 for(const raw of src){const w=String(raw).toLowerCase().replace(/[^a-z0-9'’-]/g,'');if(w.length<4||STOP.has(w))continue;counts.set(w,(counts.get(w)||0)+1+w.length/12)}
 return [...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,n).map(([w])=>w);
}
function titleWords(ctx){const t=String(ctx.title||'').replace(/\s+/g,' ').trim();return t&&!/^untitled/i.test(t)?t:''}
function evenBeats(start,end,step){const out=[];for(let t=start;t<end-.05;t+=step)out.push(round(t));return out}
function beatsIn(ctx,start,end,fallbackStep=.6){const b=(ctx.beats||[]).filter(t=>t>=start&&t<end);return (b.length>=2?b:evenBeats(start,end,fallbackStep)).slice(0,200)}
function captionWords(ctx,start=0,end=ctx.duration){
 if(ctx.words?.length)return ctx.words.filter(w=>w.t>=start&&w.t<end).slice(0,600).map(w=>[str(w.w,40),round(w.t),round(Math.max(.06,w.d))]);
 const text=String(ctx.script||'').trim();if(!text)return [];
 const words=text.split(/\s+/).slice(0,400),step=(end-start)/Math.max(1,words.length);
 return words.map((w,i)=>[str(w,40),round(start+i*step),round(step*.95)]);
}
const el=(type,start,duration,extra={})=>({type,start:round(Math.max(0,start)),duration:round(Math.max(.3,duration)),...extra});

/* Binding a theme to a timeline: scenes are anchored to the speaker's own words, never to fixed reference times.
   Each component is optional; nothing is placed when the transcript doesn't give it a real reason to appear. */
const cleanW=w=>String(w||'').toLowerCase().replace(/[^\p{L}\p{N}%'’-]/gu,'');
function phraseAround(words,i,max=3){const out=[];for(let k=i;k<words.length&&out.length<max;k++){const w=String(words[k].w).replace(/[.,!?;:]+$/,'');if(!w)break;out.push(w);if(/[.,!?;:]$/.test(words[k].w))break}return out}
function bindTheme(id,ctx){const R=THEME_RECIPES[id];if(!R)return [];const W=ctx.words||[],D=ctx.duration,S=R.scenes,out=[];
 out.push(el('scene',0,Math.min(S.intro.dur,D),{kind:'intro',theme:id}));
 // one action graphic: the first concrete "watching"/"searching" moment after the opening line
 const busy=[[0,S.intro.dur]],free=(a,b)=>busy.every(([x,y])=>b<=x||a>=y);
 for(let i=0;i<W.length;i++){const w=cleanW(W[i].w),t=W[i].t;if(t<S.action.minAt||t>D-2.2)continue;const kind=S.action.player.test(w)?'player':S.action.search.test(w)?'search':null;if(!kind)continue;
  const a=Math.max(0,t-.15),b=Math.min(D-.4,a+S.action.dur);if(b-a<1.6||!free(a,b))continue;
  // label: the words the speaker says from the action word (e.g. "Watching Videos"); the strongest of them is emphasised
  // the action word plus what it acts on: up to two small linking words, then the first content word ("search by brand")
  const label=[String(W[i].w).replace(/[.,!?;:]+$/,'')];if(!/[.,!?;:]$/.test(W[i].w))for(let k=i+1,links=0;k<W.length&&k<=i+3;k++){const c=cleanW(W[k].w),raw=String(W[k].w).replace(/[.,!?;:]+$/,'');if(!c||S.action.search.test(c)&&label.length>1)break;
   if(STOP.has(c)||c.length<3){if(++links>2)break;label.push(raw);if(/[.,!?;:]$/.test(W[k].w))break;continue}label.push(raw);break}
  while(label.length>1&&STOP.has(cleanW(label.at(-1))))label.pop();
  const strong=label.filter(x=>cleanW(x).length>=4&&!STOP.has(cleanW(x))).at(-1)||label.at(-1);
  // a following "looking for/searching for" phrase becomes the second beat (the strip)
  let sub='';for(let k=i+label.length;k<W.length&&W[k].t<b-.8;k++){if(S.action.search.test(cleanW(W[k].w))){sub=phraseAround(W,k,4).join(' ');break}}
  out.push(el('scene',a,b-a,{kind,theme:id,text:label.join(' '),emphasis:strong?[cleanW(strong)]:[],sub}));busy.push([a,b]);break}
 // the line-and-dot cue on a time/progress/quantity word in the first part of the video
 for(let i=0;i<W.length;i++){const w=cleanW(W[i].w),t=W[i].t;if(!S.line.cue.test(w)||t>D*S.line.maxShare||t<.4)continue;const a=Math.max(S.intro.dur,t-.9),next=Math.min(...busy.map(([x])=>x).filter(x=>x>a),D),b=Math.min(D,t+.6,next-.05);if(b-a<.8||!free(a,b))continue;
  out.push(el('scene',a,b-a,{kind:'line',theme:id,emphasis:[w]}));busy.push([a,b]);break}
 return out}

/** Every template is one caption track over the whole timeline, styled by the template; emphasis = the clip's key words. */
function captionTrack(tpl,ctx){const D=ctx.duration,R=tpl.theme&&THEME_RECIPES[tpl.theme];return [el('captions',0,D,{variant:tpl.caption||'pill',...(tpl.design?{design:tpl.design}:{}),emphasis:keywordsFrom(ctx,10),position:R?R.captions.position:tpl.ratio==='16:9'?'bottom':'lower',words:captionWords(ctx)})]}

/* ---------- Validation ---------- */
function sanitizeStyle(s,base){s=s&&typeof s==='object'?s:{};base=base||TEMPLATES[0].style;
 return {accent:hex(s.accent)?s.accent:base.accent,ink:hex(s.ink)?s.ink:base.ink,washA:hex(s.washA)?s.washA:base.washA,washB:hex(s.washB)?s.washB:base.washB,
  backdrop:num(s.backdrop,0,1,base.backdrop),wash:num(s.wash,0,1,base.wash),vignette:num(s.vignette,0,1,base.vignette),grain:num(s.grain,0,1,base.grain),glow:num(s.glow,0,1,base.glow),
  letterbox:num(s.letterbox,0,.2,base.letterbox),leak:num(s.leak,0,1,base.leak),flicker:typeof s.flicker==='boolean'?s.flicker:!!base.flicker,scanlines:typeof s.scanlines==='boolean'?s.scanlines:!!base.scanlines,
  font:pick(s.font,FONTS,base.font),accentFont:pick(s.accentFont,FONTS,base.accentFont)}}
function sanitizeGrade(g,base){g=g&&typeof g==='object'?g:{};base=base||{brightness:100,contrast:100,saturation:100,warmth:0};
 return {brightness:Math.round(num(g.brightness,60,140,base.brightness)),contrast:Math.round(num(g.contrast,60,140,base.contrast)),saturation:Math.round(num(g.saturation,0,180,base.saturation)),warmth:Math.round(num(g.warmth,-60,60,base.warmth))}}
const DESIGNS=['pop','jump','slab','karaoke','sticker','tall','neon','single','marker','soft','type','cinema','clean','bubble','editorial'];
function sanitizeElement(e,i,limit){if(!e||typeof e!=='object'||!ELEMENT_TYPES.includes(e.type))return null;
 const start=num(e.start,0,limit,0),duration=num(e.duration,.3,Math.max(.3,limit-start||.3),3);
 const out={id:str(e.id,60)||`tpl_${i}_${e.type}`,type:e.type,start:round(start),duration:round(duration),text:str(e.text,160),sub:str(e.sub,90),
  items:Array.isArray(e.items)?e.items.slice(0,8).map(x=>str(x,40)).filter(Boolean):[],emphasis:Array.isArray(e.emphasis)?e.emphasis.slice(0,16).map(x=>str(x,40).toLowerCase()).filter(Boolean):[],
  value:num(e.value,-1e6,1e6,0),behind:e.behind===true,position:pick(e.position,POSITIONS,'center'),variant:pick(e.variant==='standard'?'pill':e.variant,VARIANTS,'pill')};
 if(typeof e.design==='string'&&DESIGNS.includes(e.design))out.design=e.design;
 if(Number.isFinite(e.y))out.y=round(Math.min(.94,Math.max(.06,e.y)));
 if(Number.isFinite(e.x))out.x=round(Math.min(.85,Math.max(.15,e.x)));
 if(Number.isFinite(e.scale)&&Math.abs(e.scale-1)>1e-3)out.scale=round(Math.min(1.8,Math.max(.6,e.scale)));
 if(typeof e.font==='string'&&FONTS.includes(e.font))out.font=e.font;
 if(out.type==='scene'){if(!SCENE_KINDS.includes(e.kind))return null;out.kind=e.kind;out.theme=THEME_RECIPES[e.theme]?e.theme:'lavender-editorial';if(e.off===true)out.off=true;if(e.edited===true)out.edited=true}
 if(out.type==='keyword'&&out.items.length){const strong=out.items.filter(x=>{const w=String(x).toLowerCase().replace(/[^a-z0-9'’-]/g,'');return w.length>=3&&!STOP.has(w)});if(strong.length)out.items=strong}
 if(Array.isArray(e.beats))out.beats=e.beats.filter(t=>typeof t==='number'&&Number.isFinite(t)&&t>=0&&t<=3600).slice(0,200).map(round);
 if(Array.isArray(e.words))out.words=e.words.filter(w=>Array.isArray(w)&&(w.length===3||w.length===4)&&typeof w[1]==='number'&&typeof w[2]==='number'&&Number.isFinite(w[1])&&Number.isFinite(w[2])).slice(0,600).map(w=>{const o=[str(w[0],40),round(Math.max(0,w[1])),round(num(w[2],.02,10,.3))];if(w[3]===1)o.push(1);return o});// a 4th value of 1 marks the last word of a line the user edited
 return out}
function sanitize(t){
 if(t===null||t===undefined)return null;if(typeof t!=='object'||Array.isArray(t))return null;
 const base=TEMPLATES.find(x=>x.id===t.id);
 const elements=(Array.isArray(t.elements)?t.elements:[]).slice(0,24).map((e,i)=>sanitizeElement(e,i,3600)).filter(Boolean);
 const out={id:base?base.id:'custom',name:str(t.name,60)||base?.name||'Custom look',style:sanitizeStyle(t.style,base?.style),grade:sanitizeGrade(t.grade,base?.grade),elements,
  engine:pick(t.engine,['claude','local'],'local'),brief:str(t.brief,400),needsSubject:false};
 // which theme recipe (and version) laid out the scene elements, so a reapply can update them in place
 const th=t.theme&&typeof t.theme==='object'&&THEME_RECIPES[t.theme.id]?t.theme:null;if(th)out.theme={id:th.id,version:Math.round(num(th.version,1,999,1))};
 return out}

/** Lay a template out against the timeline context: {duration, title, words:[{w,t,d}], beats:[t], scenes:[t], script}. */
function build(id,ctx){const tpl=TEMPLATES.find(x=>x.id===id);if(!tpl)return null;
 const c={duration:Math.max(1,num(ctx?.duration,1,3600,10)),title:ctx?.title||'',words:Array.isArray(ctx?.words)?ctx.words:[],beats:Array.isArray(ctx?.beats)?ctx.beats:[],scenes:Array.isArray(ctx?.scenes)?ctx.scenes:[],script:ctx?.script||''};
 const elements=[...captionTrack(tpl,c),...(tpl.theme?bindTheme(tpl.theme,c):[])].filter(e=>e.start<c.duration).map(e=>({...e,duration:Math.min(e.duration,c.duration-e.start)}));
 return sanitize({id,name:tpl.name,style:tpl.style,grade:tpl.grade,elements,engine:'local',needsSubject:tpl.needsSubject,...(tpl.theme?{theme:{id:tpl.theme,version:THEME_RECIPES[tpl.theme].version}}:{})})}

const api={TEMPLATES,THEME_RECIPES,SCENE_KINDS,bindTheme,ELEMENT_TYPES,FONTS,POSITIONS,VARIANTS,DESIGNS,build,sanitize,sanitizeElement,keywordsFrom,captionWords,beatsIn,get:id=>TEMPLATES.find(t=>t.id===id)||null};
root.ReplotreTemplateCatalog=api;
})(typeof globalThis!=='undefined'?globalThis:window);
