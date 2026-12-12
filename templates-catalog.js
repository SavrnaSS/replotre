/* Replotre template catalog — shared by the studio (classic script) and the server (ESM side-effect import).
 * A template is a creative direction: a colour grade, a backdrop treatment and a set of timed motion elements.
 * build(ctx) lays the elements out against the real timeline (duration, transcript words, beats, scenes).
 * sanitize(instance) is the single validator for anything that reaches the renderer or the database. */
(function(root){
'use strict';
// Templates are caption styles only: no big titles, cards or overlays (the renderer can still draw them for old projects).
const ELEMENT_TYPES=['captions','scene'];
// Scene components a theme can place (drawn by templates.js R.scene). Each is optional, timed to the speaker's words.
const SCENE_KINDS=['srim','scall','sreel','sghost','slist','sicon','swhip','gfollow','gzoom','gnumber','gcards','gflare','ptitle','pcollage','pintro','pend','pstamp','pnote','pstrips','pdoodle','poutline','ptear','intro','outro','player','search','line','list','statement','emph','rows','question','path','title','carry','hero','steps'];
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
 // Paper Archive: a mixed-media collage look: white label captions, a typed title on torn dark paper, typewriter word strips,
 // hand-drawn white doodles and torn-paper transitions, all placed from the speaker's own words
 'glow-list':{version:1,
  palette:{peach:'#f6d3b3',orange:'#ff7a1a',cream:'#fff6ea',ink:'#141414',violet:'#ff7a1a',violetDeep:'#e8600a',lilac:'#f6d3b3'},
  type:{caption:'condensed',display:'condensed'},
  captions:{design:'glow',position:'lower',maxWords:4},
  scenes:{number:{dur:1.8,min:1.5},cards:{dur:2.8,max:3,phrase:6},flare:{dur:.85,max:2,power:/^(sorted|amazing|insane|crazy|best|secret|biggest|million|money|success|successful|powerful|game|changer|life|future|rich|free|important|never|always|guaranteed|massive|huge|incredible)$/i},
   ord:{first:1,firstly:1,one:1,pehla:1,pehli:1,second:2,secondly:2,two:2,dusra:2,doosra:2,dusri:2,doosri:2,third:3,thirdly:3,three:3,teesra:3,teesri:3,fourth:4,four:4,chautha:4,chauthi:4,fifth:5,five:5,paanchva:5,panchva:5,paanchvi:5,sixth:6,six:6,chhatha:6,chhathi:6,seventh:7,seven:7,eighth:8,eight:8,ninth:9,nine:9,tenth:10,ten:10}}},
 'street-bold':{version:1,
  palette:{lime:'#e6e21a',red:'#ff2a1f',white:'#ffffff',ink:'#111111',violet:'#ff2a1f',violetDeep:'#c41208',lilac:'#e6e21a'},
  type:{caption:'sans',display:'sans'},
  captions:{design:'street',position:'upper',maxWords:4,behind:true},
  scenes:{call:{dur:1.9,max:2,gap:8,trig:/^(call|calls|calling|phone|phones|ring|rings|dial|dm|dms|text|texts|whatsapp)$/i},
   ghost:{dur:2.2,max:3,gap:4},reel:{dur:3,max:2,gap:9,trig:/^(content|video|videos|photo|photos|portfolio|shoot|shoots|shooting|clients|projects|results|reels|brands|listings|homes|properties|campaigns|designs)$/i},
   list:{dur:2.6,trig:/^(followers|follower|audience|everybody|everyone|community|subscribers|fans|network|sab|sabko)$/i},
   icon:{dur:1.4,max:3,gap:4,types:[['calendar',/^(month|months|week|weeks|year|years|day|days|later|tomorrow|calendar|schedule|daily|weekly|monthly|saal|mahine|mahina|hafte|din)$/i],
    ['house',/^(home|homes|house|houses|property|properties|listing|listings|apartment|flat|realtor|realtors|ghar)$/i],
    ['money',/^(money|cash|paid|pay|earn|earning|earnings|income|profit|revenue|dollars|rupees|salary|sales|paisa|paise|kamai|commission)$/i],
    ['growth',/^(grow|growth|growing|scale|double|increase|results|viral|boost|ranking)$/i],
    ['heart',/^(love|loved|like|likes|trust|fans|heart|care|pyaar)$/i],
    ['phone',/^(phone|text|texts|message|messages|dm|dms|whatsapp|instagram|app)$/i],
    ['camera',/^(shoot|shoots|shooting|camera|film|filming|photo|photos|record|recording)$/i]]},
   whip:{dur:.62,gap:3.6,max:6},rim:{dur:1.3,max:3,gap:5,power:/^(best|biggest|never|always|everything|secret|free|guaranteed|million|insane|crazy|massive|huge|first|only|credibility|trust|famous|known|win|winning|results)$/i},zoom:{max:6}}},
 'paper-archive':{version:1,
  palette:{gold:'#c99a2e',paper:'#f4f1ea',ink:'#111111',charcoal:'#1c1c1c',chalk:'#f5f5f0',violet:'#c99a2e',violetDeep:'#9a7420',lilac:'#e8d8a8'},
  type:{caption:'sans',display:'serif'},
  captions:{design:'label',position:'lower',maxWords:4},
  scenes:{title:{dur:3.6,within:9,kind:/^(effect|rule|law|method|principle|trick|secret|paradox|bias|mistake|problem|hack|system|framework|theory|test|habit|technique|strategy|formula|myth|truth|lesson|reason|way|mindset)$/i},
   strips:{tail:1.8,maxGap:1.6},collage:{lead:4.5,tail:1.6,halo:/^(positive|good|great|perfect|best|kind|nice|trust|trusted|beautiful|attractive|handsome|pretty|halo|angel|honest|smart|talented|gifted|likeable|likable|cool)$/i},doodle:{dur:2.6,max:2},outline:{dur:2.2,max:2,power:/^(charismatic|confident|powerful|attractive|successful|famous|rich|viral|million|millions|billion|best|secret|important|genius|smart|intelligent|beautiful|strong|perfect|huge|massive|incredible|amazing)$/i},
   intro:{dur:.9,min:3},end:{dur:1.6,min:7},stamp:{dur:1.7,max:2},note:{max:2,gap:8,trigger:/^(never|always|remember|important|secret|truth|biggest|must|nobody|everyone|everything|nothing|guaranteed|proven|mistake)$/i},
   tear:{dur:.95,max:2,pivot:/^(but|so|however|now|instead|actually|okay|ok|lekin|toh|par)$/i}}},
 'lavender-editorial':{version:1,
  palette:{violet:'#8b5cf6',violetDeep:'#6d3ef0',lilac:'#c9b8ff',paper:'#fbfaff',ink:'#1d1a24',charcoal:'#17161b'},
  type:{caption:'sans',display:'sans'},
  captions:{design:'editorial',position:'center',maxWords:4},
  scenes:{
   intro:{dur:1.25},outro:{dur:1.25,min:6},
   // a concrete action becomes a graphic: the presenter keeps moving inside a small player (watching) or a search field (searching)
   action:{player:/^(watch(?:ing|ed)?|videos?|youtube|tutorials?|reels?|scroll(?:ing|ed)?|stream(?:ing)?|clips?|shows?|vlogs?|dekh(?:na|te|ti|ta)?|dekho)$/i,
    search:/^(search(?:ing|ed)?|googl(?:e|ing|ed)|look(?:ing)?|find(?:ing)?|answers?|research(?:ing)?|dhundh(?:na|te|ta|ti)?|khoj(?:na)?)$/i,minAt:1.2,dur:3.6},
   line:{cue:/^(time|hours?|minutes?|days?|weeks?|months?|years?|progress|percent|%|growth|steps?|level|waqt|samay|ghante|din|saal)$/i,dur:1.5,maxShare:.45},
   // main idea: a real list (ordinals, or 3+ comma-separated points) becomes the card; one clear claim becomes a statement
   list:{ordinal:/^(first(?:ly)?|second(?:ly)?|third(?:ly)?|fourth(?:ly)?|fifth(?:ly)?|finally|lastly|pehla|pehli|pehle|doosra|doosri|dusra|dusri|teesra|teesri|tisra|tisri)$/i,
    heading:/^(blueprint|formula|framework|system|steps?|rules?|pillars?|things?|ways?|tips?|secrets?|keys?|habits?|parts?|stages?|levels?|ingredients?|tools?|skills?|cheez(?:ein|en)?|tarike|niyam)$/i},
   statement:{cue:/^(secret|key|rule|truth|important|matlab|asli|point|idea|lesson|zaroori|simple|reason|wajah|sach|baat)$/i,from:.08,to:.85},
   emph:{verb:/^(skip|stop|start|quit|grow|build|post|learn|save|earn|win|fix|avoid|double|triple|scale|launch|ship|focus|ruko|seekho|bachao|kamao|shuru)$/i,dur:1.3},
   rows:{noun:/^(mistakes|errors|problems|myths|tips|hacks|tricks|lessons|reasons|ideas|galtiyan|galtiyaan|problems|tarike)$/i,dur:1.9},
   path:{cue:/^(distribution|delivery|deliver|shipping|ship|journey|reach|funnel|pipeline|flow|sales|products?|customers?|audience|traffic)$/i,dur:1.8},
   // hero word: a name the speaker introduces ("a platform called Relancer", "iska naam X hai"), huge and behind them
   hero:{cue:/^(called|named|introducing|introduce|meet|presenting|naam|brand|app|tool|platform|website|channel)$/i,skip:/^(is|hai|ka|ki|ke|the|a|an|my|our|this|it|its|it's|ye|yeh|h)$/i,dur:2.6,extra:2.3,
    // words worth a hero moment when no name is introduced: money, numbers, big outcomes (English + Hinglish)
    power:/^(free|paid|money|paisa|paise|kamai|earn|earning|earnings|income|salary|secret|viral|million|millions|lakh|lakhs|crore|crores|growth|results?|followers|views|brands?|gigs?|deals?|hack|mistakes?|never|everything|opportunit(?:y|ies)|success|profit|sales|clients|famous|creators?)$/i},
   // browser bar + animated cursor: the speaker points at a website/app and says what to do there
   // steps card: three or more actions in a row ("explore the gigs, check the requirements, apply…") become a checklist
   steps:{verb:/^(explore|check|search|find|apply|create|post|upload|sign|signup|register|join|pick|choose|select|submit|send|share|download|install|open|click|tap|follow|subscribe|comment|save|earn|withdraw|record|edit|pitch|reply|browse|filter|deliver|publish)$/i,maxGap:4.5,maxSpan:12,tail:1.6},
   title:{lead:/^(welcome|this|that|thats|that's|it's|its|is|called|to|of|into|was|so|and|do|ye|yeh|hai|ko|ka|ki|bas)$/i,window:5.5}
  }}
};

const TEMPLATES=[
 {id:'glow-list',name:'Glow List',tag:'Theme',ratio:'9:16',desc:'A warm listicle reel: big peach condensed key words with small connecting words, a giant outlined number for each point you count off, glowing cream-to-orange cards that list what you say next, and orange light flares on your big moments, all placed from your words.',caption:'pill',design:'glow',theme:'glow-list',
  thumb:{bg:'linear-gradient(170deg,#fff6ea 0%,#ffd9b0 55%,#ff7a1a 100%)',word:'#1 SKILL',kicker:'glow',font:'condensed'},
  needsSubject:false,
  style:{accent:'#ff7a1a',ink:'#f6d3b3',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.16,grain:0.03,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'condensed',accentFont:'condensed'},
  grade:{brightness:102,contrast:106,saturation:104,warmth:8}},
 {id:'street-bold',name:'Street Bold',tag:'Theme',ratio:'9:16',desc:'A fast street-style reel: stacked heavy captions with one huge key word in lime or red that whips in with motion blur, red strike-throughs on what is not true, giant ghost numbers behind you, an incoming-call card, a black-and-white world with a strip of colour shots, a followers list, a 3D calendar icon on time words, whip-pan cuts and punch-ins, all placed from your words.',caption:'pill',design:'street',theme:'street-bold',
  thumb:{bg:'linear-gradient(175deg,#c9d3da 0%,#7d9a6a 55%,#3f5a2e 100%)',word:'SHOW',kicker:'they just',font:'sans'},
  needsSubject:false,
  style:{accent:'#e6e21a',sfx:0.7,ink:'#ffffff',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.12,grain:0.02,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'sans'},
  grade:{brightness:101,contrast:108,saturation:108,warmth:4}},
 {id:'paper-archive',name:'Paper Archive',tag:'Theme',ratio:'9:16',desc:'A mixed-media collage reel: white label captions, your topic typed onto torn dark paper with a glowing halo, typewriter word strips, hand-drawn doodles and torn-paper transitions, each placed where your speech calls for it.',caption:'pill',design:'label',theme:'paper-archive',
  thumb:{bg:'linear-gradient(160deg,#2a2a2a,#0e0e0e)',word:'THE IDEA',kicker:'archive',font:'serif'},
  needsSubject:false,
  style:{accent:'#c99a2e',ink:'#111111',washA:'#000000',washB:'#000000',backdrop:0,wash:0,vignette:0.24,grain:0.13,glow:0,letterbox:0,leak:0,flicker:false,scanlines:false,font:'sans',accentFont:'serif'},
  grade:{brightness:100,contrast:108,saturation:92,warmth:3}},
 {id:'lavender-editorial',name:'Lavender Editorial',tag:'Theme',ratio:'9:16',desc:'An editorial reel built from your own words: compact captions with violet key words, your footage moving into player and list cards, a question panel, emphasis words and a closing title, each placed only where your speech calls for it.',caption:'pill',design:'editorial',theme:'lavender-editorial',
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
const cap0=x=>x?x.charAt(0).toUpperCase()+x.slice(1):x;
const cleanW=w=>String(w||'').toLowerCase().replace(/[^\p{L}\p{N}%'’-]/gu,'');
function phraseAround(words,i,max=3){const out=[];for(let k=i;k<words.length&&out.length<max;k++){const w=String(words[k].w).replace(/[.,!?;:]+$/,'');if(!w)break;out.push(w);if(/[.,!?;:]$/.test(words[k].w))break}return out}
function bindTheme(id,ctx){const R=THEME_RECIPES[id];if(!R)return [];const W=ctx.words||[],D=ctx.duration,S=R.scenes,out=[];
 out.push(el('scene',0,Math.min(S.intro.dur,D),{kind:'intro',theme:id}));
 // one action graphic: the first concrete "watching"/"searching" moment after the opening line
 const busy=[[0,S.intro.dur]],free=(a,b)=>busy.every(([x,y])=>b<=x||a>=y);
 // ---- steps card (before the single-moment graphics, which it summarises): the actions the speaker walks through ----
 {const rw=w=>String(w||'').replace(/[.,!?;:]+$/,''),en=w=>/[.,!?;:]$/.test(w||''),V=S.steps.verb,isV=i=>V.test(cleanW(W[i].w))&&!/^(to|the|a)$/.test(cleanW(W[i-1]?.w||'')&&false);
  const vs=[];for(let i=0;i<W.length;i++)if(V.test(cleanW(W[i].w))&&W[i].t>S.intro.dur+.4)vs.push(i);
  // the longest run of action words with short gaps
  let best=[];for(let a=0;a<vs.length;a++){const run=[vs[a]];for(let b=a+1;b<vs.length;b++){const p=run.at(-1),q=vs[b];if(W[q].t-W[p].t>S.steps.maxGap||W[q].t-W[run[0]].t>S.steps.maxSpan)break;if(q-p<2)continue;run.push(q)}if(run.length>best.length)best=run}
  // an ordinal list ("first… second… third…") keeps the list card, which counts the points
  if(best.length>=3&&W.some(x=>S.list.ordinal.test(cleanW(x.w))&&x.t>=W[best[0]].t-4&&x.t<=W[best.at(-1)].t+1))best=[];
  if(best.length>=3){const item=k=>{const o=[rw(W[k].w)];if(!en(W[k].w))for(let j=k+1;j<W.length&&o.length<3;j++){const c=cleanW(W[j].w);if(V.test(c)||/^(and|or|then|aur|phir)$/.test(c))break;o.push(rw(W[j].w));if(en(W[j].w))break}
     while(o.length>1&&STOP.has(cleanW(o.at(-1)))&&!(o.length===2&&/^(up|in|out|on|off)$/i.test(cleanW(o[1]))))o.pop();const t=o.join(' ');return t.charAt(0).toUpperCase()+t.slice(1)};
   const name=(()=>{for(let j=1;j<W.length;j++)if(/^(called|named|naam)$/i.test(cleanW(W[j-1].w))&&/^[A-Z][A-Za-z0-9]{2,}/.test(rw(W[j].w)))return rw(W[j].w);return ''})();
   let steps=best.map(k=>({k,t:W[k].t,text:item(k)}));
   if(steps.length>4)steps=[...steps.slice(0,3),{...steps[3],text:steps.slice(3).map((x,j)=>j?x.text.charAt(0).toLowerCase()+x.text.slice(1):x.text).join(' & ')}];
   const prevEnd=Math.max(...busy.map(([,y])=>y)),a=Math.max(steps[0].t-.35,busy.length>1?prevEnd+.9:0,S.intro.dur+.1),b=Math.min(D-.15,steps.at(-1).t+S.steps.tail);
   if(steps.length>=3&&b-a>=2.5&&free(a,b)){out.push(el('scene',a,b-a,{kind:'steps',theme:id,text:name||'How it works',items:steps.map(x=>x.text.slice(0,40)),beats:steps.map(x=>+Math.max(0,x.t-a).toFixed(3))}));busy.push([a,b])}}}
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
 // ---- main idea: list card (or a single statement), then the closing title, then smaller cues ----
 const GAP=.9,room=(a,b)=>busy.every(([x,y],k)=>k===0?a>=y:b+GAP<=x||a>=y+GAP),isContent=w=>{const c=cleanW(w);return c.length>=3&&!STOP.has(c)};
 const raw=w=>String(w||'').replace(/[.,!?;:]+$/,''),ends=w=>/[.,!?;:]$/.test(w||''),cap1=x=>x?x.charAt(0).toUpperCase()+x.slice(1):x;
 const itemAt=(k,max=4)=>{const out=[];for(let j=k;j<W.length&&out.length<max;j++){const c=cleanW(W[j].w);if(!out.length&&(STOP.has(c)||c.length<2))continue;if(S.list.ordinal.test(c)&&out.length)break;out.push(raw(W[j].w));if(ends(W[j].w))break}while(out.length>1&&STOP.has(cleanW(out.at(-1))))out.pop();return out.join(' ')};
 // ---- hero words behind the speaker: first the name they introduce, more later (1-3 by length) ----
 const heroKicker=k=>{for(let j=k-1;j>=Math.max(0,k-4);j--){const c=cleanW(W[j].w);if(/^(platform|app|tool|website|site|brand|channel|startup|company|course|community|product|software|extension|page)$/.test(c))return ('the '+c).toUpperCase();if(ends(W[j].w))break}return ''};
 {const NAMEY=w=>{const r=raw(w);return r.length>=4&&/^[A-Z][a-z0-9]+[A-Za-z0-9]*$/.test(r)&&!STOP.has(cleanW(w))&&!S.action.player.test(cleanW(w))&&!S.action.search.test(cleanW(w))};
  let hi=-1;for(let i=0;i<W.length-1&&hi<0;i++){if(!S.hero.cue.test(cleanW(W[i].w))||ends(W[i].w))continue;for(let k=i+1;k<=i+3&&k<W.length;k++){const c=cleanW(W[k].w);if(S.hero.skip.test(c))continue;if(c.length>=3&&!STOP.has(c)&&(NAMEY(W[k].w)||/^(called|named|naam|introducing|meet|presenting)$/.test(cleanW(W[i].w))))hi=k;break}}
  if(hi<0)for(let i=1;i<W.length;i++)if(!ends(W[i-1].w)&&NAMEY(W[i].w)&&W[i].t>S.intro.dur+.3){hi=i;break}
  if(hi>=0){const a=Math.max(S.intro.dur+.1,W[hi].t-.2),b=Math.min(D-.2,a+S.hero.dur);if(b-a>=1.4&&room(a,b)){out.push(el('scene',a,b-a,{kind:'hero',theme:id,text:raw(W[hi].w).toUpperCase(),behind:true,anim:0,sub:heroKicker(hi)}));busy.push([a,b])}}}
 let items=[];
 // ordinal lists: "first … second … third …" (2+ in order, within 40 s)
 {const marks=[];for(let i=0;i<W.length;i++){const c=cleanW(W[i].w);if(S.list.ordinal.test(c)&&!(c==='first'&&/^(the|my|your|a)$/.test(cleanW(W[i-1]?.w))))marks.push(i)}
  if(marks.length>=2&&W[marks.at(-1)].t-W[marks[0]].t<40)items=marks.map(i=>({text:itemAt(i+1),t:W[i].t})).filter(x=>x.text)}
 // comma lists: "content, distribution, and sales" (3+ short points)
 if(items.length<2)for(let i=0;i<W.length;i++){if(!ends(W[i].w)||!/,$/.test(W[i].w))continue;let st=i;while(st>0&&!ends(W[st-1].w)&&W[i].t-W[st-1].t<1.2&&i-st<2)st--;
  const run=[{k:st,end:i}];let j=i+1;
  while(j<W.length&&run.length<6){let e=j;while(e<W.length&&!ends(W[e].w)&&e-j<2&&!/^(and|or|aur|ya)$/i.test(cleanW(W[e+1]?.w||'')))e++;
   if(/^(and|or|aur|ya)$/i.test(cleanW(W[j].w))){let f=j+1;let g=f;while(g<W.length&&!ends(W[g].w)&&g-f<2)g++;if(f<W.length)run.push({k:f,end:Math.min(g,W.length-1)});break}
   run.push({k:j,end:Math.min(e,W.length-1)});if(!/,$/.test(W[Math.min(e,W.length-1)].w))break;j=e+1}
  const cand=run.map(r=>({text:W.slice(r.k,r.end+1).map(x=>raw(x.w)).join(' '),t:W[r.k].t})).filter(x=>x.text&&x.text.split(' ').length<=3&&isContent(x.text.split(' ').at(-1)));
  if(cand.length>=3&&cand.at(-1).t-cand[0].t<8){items=cand;break}}
 if(items.length>=2){const t0=items[0].t,i0=W.findIndex(x=>x.t>=t0-1e-6);let head='';
  for(let k=i0-1;k>=0&&t0-W[k].t<6;k--){const c=cleanW(W[k].w);if(S.list.heading.test(c)){const n={two:2,three:3,four:4,five:5,six:6,do:2,teen:3,char:4,paanch:5}[cleanW(W[k-1]?.w)]||(/^\d$/.test(cleanW(W[k-1]?.w))?cleanW(W[k-1].w):'');head=(n?`${n} `:'')+cap1(raw(W[k].w));break}}
  if(!head)for(let k=i0-1;k>=0&&t0-W[k].t<3.5;k--)if(isContent(W[k].w)&&!S.list.ordinal.test(cleanW(W[k].w))){head=cap1(raw(W[k].w));break}
  const a=Math.max(S.intro.dur+.2,t0-.7),b=Math.min(D-.3,items.at(-1).t+1.5);
  if(b-a>=2&&room(a,b)){out.push(el('scene',a,b-a,{kind:'list',theme:id,text:head||`${items.length} points`,items:items.map(x=>cap1(x.text)).slice(0,8),beats:items.map(x=>+(x.t-a).toFixed(3)).slice(0,8)}));busy.push([a,b]);
   const cb=Math.min(D-.2,b+1.3);if(cb-b>.6&&free(b,cb))out.push(el('scene',b,cb-b,{kind:'carry',theme:id,items:items.map(x=>cap1(x.text)).slice(0,4)}))}}
 else{// one clear claim: the sentence from a "secret / key / matlab / baat" cue word in the middle of the video
  for(let i=0;i<W.length;i++){const t=W[i].t;if(t<D*S.statement.from||t>D*S.statement.to||!S.statement.cue.test(cleanW(W[i].w)))continue;
   // the claim is the end of the sentence holding the cue word ("consistency hi asli secret hai", "the secret is consistency")
   let e2=i;while(e2<W.length-1&&!ends(W[e2].w)&&!(W[e2+1].t-(W[e2].t+W[e2].d)>.6)&&e2-i<10)e2++;let s2=i;while(s2>0&&!ends(W[s2-1].w)&&i-s2<10)s2--;
   const ph=W.slice(Math.max(s2,e2-4),e2+1).map(x=>raw(x.w));while(ph.length>2&&STOP.has(cleanW(ph[0]))&&!S.statement.cue.test(cleanW(ph[0])))ph.shift();
   if(ph.length<2)continue;const a=Math.max(S.intro.dur+.2,t-.4),b=Math.min(D-.3,a+Math.max(2.2,ph.length*.5+1.2));if(!room(a,b))continue;
   const strong=ph.filter(isContent).sort((x,y)=>y.length-x.length)[0];out.push(el('scene',a,b-a,{kind:'statement',theme:id,text:cap1(ph.join(' ')),emphasis:strong?[cleanW(strong)]:[]}));busy.push([a,b]);break}}
 // closing title: the strongest closing phrase, as one editable text that drives both title layers
 {const lastI=W.length-1;if(lastI>=1&&W[lastI].t>D-S.title.window-1){let st=lastI;while(st>0&&!ends(W[st-1].w)&&W[lastI].t-W[st-1].t<S.title.window&&!(W[st].t-(W[st-1].t+W[st-1].d)>.6))st--;
  let ph=W.slice(st,lastI+1).map(x=>raw(x.w)).slice(-5);while(ph.length>2&&S.title.lead.test(cleanW(ph[0])))ph.shift();ph=ph.slice(-4);
  // a short opening clause of the last sentence ("Keep going, …") beats its tail ("in a few months")
  let sb=lastI;while(sb>0&&!ends(W[sb-1].w))sb--;let cl=[];for(let k=sb;k<=lastI&&cl.length<5;k++){const c=cleanW(W[k].w);if(cl.length&&/^(and|but|or|aur|toh|to)$/.test(c))break;cl.push(raw(W[k].w));if(ends(W[k].w))break}
  let at=lastI-ph.length+1;if(cl.length>=2&&cl.length<=4&&!S.title.lead.test(cleanW(cl[0]))&&!STOP.has(cleanW(cl[0]))&&cl.some(isContent)&&sb<lastI-cl.length+1){ph=cl;at=sb}
  if(ph.length>=2&&ph.some(isContent)){const a=Math.max(0,W[at].t-.1,D-3),b=D;if(b-a>=1.2&&room(a,b)){out.push(el('scene',a,b-a,{kind:'title',theme:id,text:ph.map(cap1).join(' ')}));busy.push([a,b])}}}}
 // a question the speaker poses gets the explainer panel, with the line that follows as the supporting text
 for(let i=1;i<W.length;i++){if(!/\?$/.test(W[i].w))continue;let st=i;while(st>0&&!ends(W[st-1].w)&&i-st<9)st--;const q=W.slice(st,i+1).map(x=>raw(x.w));if(q.length<3)continue;
  const nx=[];for(let k=i+1;k<W.length&&nx.length<9;k++){nx.push(raw(W[k].w));if(ends(W[k].w))break}
  const a=Math.max(S.intro.dur+.2,W[st].t-.1),b=Math.min(D-.3,(W[i+nx.length]?.t??W[i].t)+.9);if(b-a<1.6||!room(a,b))continue;
  out.push(el('scene',a,b-a,{kind:'question',theme:id,text:q.join(' '),sub:nx.join(' ')}));busy.push([a,b]);break}
 // one emphasised action verb ("skip"), stacked rows for a repeated item ("all the mistakes"), a dashed path for distribution/delivery
 const one=(test,dur,make)=>{for(let i=0;i<W.length;i++){const c=cleanW(W[i].w),t=W[i].t;if(!test(c)||t<S.intro.dur+.4||t>D-1.5)continue;const a=Math.max(0,t-.25),b=Math.min(D-.2,a+dur);if(!room(a,b))continue;out.push(el('scene',a,b-a,make(i,c)));busy.push([a,b]);return}};
 one(c=>S.emph.verb.test(c),S.emph.dur,(i,c)=>({kind:'emph',theme:id,text:raw(W[i].w),sub:[W[i-2],W[i-1]].filter(Boolean).map(x=>raw(x.w)).join(' '),emphasis:[c]}));
 one(c=>S.rows.noun.test(c),S.rows.dur,(i,c)=>{const sing=raw(W[i].w).replace(/ies$/i,'y').replace(/(?<!s)s$/i,'').replace(/iyaa?n$/i,'i');return {kind:'rows',theme:id,text:cap1(sing),items:[cap1(sing),cap1(sing),cap1(sing)]}});
 one(c=>S.path.cue.test(c),S.path.dur,(i,c)=>({kind:'path',theme:id,emphasis:[c]}));
 // the line-and-dot cue on a time/progress/quantity word in the first part of the video
 for(let i=0;i<W.length;i++){const w=cleanW(W[i].w),t=W[i].t;if(!S.line.cue.test(w)||t>D*S.line.maxShare||t<.4)continue;const a=Math.max(S.intro.dur,t-.9),next=Math.min(...busy.map(([x])=>x).filter(x=>x>a),D),b=Math.min(D,t+.6,next-.05);if(b-a<.8||!free(a,b))continue;
  out.push(el('scene',a,b-a,{kind:'line',theme:id,emphasis:[w]}));busy.push([a,b]);break}
 // ---- more hero words, in whatever room the other scenes left: names, numbers/money, power words ----
 {const max=D<14?1:D<32?2:3,heroes=()=>out.filter(e=>e.kind==='hero'),minGap=Math.max(1.4,D/(max+1)*.25);
  const cands=[];for(let i=1;i<W.length;i++){const r=raw(W[i].w),c=cleanW(W[i].w),t=W[i].t;if(t<S.intro.dur+.4||t>D-S.hero.extra-.2)continue;
   const num=/^[₹$€£]?\d[\d,.]*(?:k|K|m|M|x|X|%|\+)?$/.test(r)&&r.replace(/[^\d]/g,'').length>=2;
   const name=r.length>=4&&r.length<=12&&/^[A-Z][a-z0-9]+[A-Za-z0-9]*$/.test(r)&&!ends(W[i-1].w)&&!STOP.has(c);
   const power=S.hero.power.test(c)&&c.length>=4;if(!num&&!name&&!power)continue;
   // stronger when the speaker lands on it (end of a phrase) and when it is longer / a number
   cands.push({i,t,text:(num?r:r.toUpperCase()).slice(0,12),score:(num?3.2:name?3:2)+(ends(W[i].w)?.6:0)+Math.min(.6,c.length/20)})}
  cands.sort((a,b)=>b.score-a.score||a.t-b.t);
  for(const k of cands){const hs=heroes();if(hs.length>=max)break;const a=Math.max(S.intro.dur+.1,k.t-.2),b=Math.min(D-.2,a+S.hero.extra);if(b-a<1.4||!room(a,b))continue;
   // never the same word twice, and a breath between hero moments
   if(hs.some(h=>h.text===k.text||Math.max(a-(h.start+h.duration),h.start-b)<minGap))continue;
   out.push(el('scene',a,b-a,{kind:'hero',theme:id,text:k.text,behind:true,anim:0}));busy.push([a,b])}
  heroes().sort((x,y)=>x.start-y.start).forEach((h,n)=>h.anim=n%3)}
 // closing: the intro's language in reverse over the last moment of the video; anything still on screen
 // then ends just after the white wipe has covered it
 if(S.outro&&D>=S.outro.min){const a=round(D-S.outro.dur);
  for(const e of out)if(e.kind!=='intro'&&e.start<a&&e.start+e.duration>a+.8){const nd=a+.8-e.start;if(nd>=1.2){e.duration=round(nd);if(e.beats)e.beats=e.beats.filter(b=>b<nd)}}
  out.push(el('scene',a,round(D-a),{kind:'outro',theme:id}))}
 return out}

/** Every template is one caption track over the whole timeline, styled by the template; emphasis = the clip's key words. */
function captionTrack(tpl,ctx){const D=ctx.duration,R=tpl.theme&&THEME_RECIPES[tpl.theme];return [el('captions',0,D,{variant:tpl.caption||'pill',...(tpl.design?{design:tpl.design}:{}),emphasis:keywordsFrom(ctx,10),position:R?R.captions.position:tpl.ratio==='16:9'?'bottom':'lower',...(R?.captions.behind?{behind:true}:{}),words:captionWords(ctx)})]}

/* Paper Archive binding: every graphic comes from something the speaker actually says. */
function bindArchive(id,ctx){const R=THEME_RECIPES[id],S=R.scenes,W=ctx.words||[],D=ctx.duration,out=[],busy=[];if(!W.length)return out;
 const raw=w=>String(w||'').replace(/^["“'(]+|[.,!?;:"”')]+$/g,''),ends=w=>/[.!?]$/.test(w||''),comma=w=>/[,;]$/.test(w||''),strong=w=>{const c=cleanW(w);return c.length>=3&&!STOP.has(c)};
 const item=w=>{const c=cleanW(w);return c.length>=3&&!/^(the|and|but|you|your|this|that|with|for|are|was|were|have|has|had|they|them|its|our|out|can|not|all|any|just|like|very|really|also|then|than|who|what|when|why|how|she|her|his|him|hai|hain|aur|toh)$/.test(c)};
 const room=(a,b,gap=.35)=>busy.every(([x,y])=>b+gap<=x||a>=y+gap||(Math.abs(a-y)<1e-6&&out.some(e=>e.kind==='ptitle'&&Math.abs(e.start+e.duration-a)<1e-6))),take=(a,b)=>busy.push([a,b]);
 // 1. the title: the idea the video is about ("the halo effect"), else a name said early, else the first strong words
 {let k=-1,len=0;for(let i=0;i<W.length&&W[i].t<S.title.within;i++){const c=cleanW(W[i].w);if(S.title.kind.test(c)&&i>0&&strong(W[i-1].w)){k=cleanW(W[i-2]?.w)==='the'?i-2:i-1;len=i-k+1;break}}
  if(k<0)for(let i=1;i<W.length&&W[i].t<S.title.within;i++){const r=raw(W[i].w);if(/^[A-Z][a-z]+/.test(r)&&!ends(W[i-1].w)&&cleanW(r)!=='i'){k=i;len=1;if(W[i+1]&&/^[A-Z][a-z]+/.test(raw(W[i+1].w)))len=2;break}}
  if(k<0){const c=[];for(let i=0;i<W.length&&c.length<2&&W[i].t<6;i++){if(strong(W[i].w))c.push(i);if(ends(W[i].w)&&c.length)break}if(c.length){k=c[0];len=c.at(-1)-c[0]+1;if(len>3){len=1}}}
  if(k>=0){const words=W.slice(k,k+len).map(x=>raw(x.w)),t0=W[k].t,op=D>=S.intro.min?.5:0,a=t0<1.4?op:Math.max(op,t0-.3),b=Math.min(D,(t0<1.4?0:a)+S.title.dur);// it rips in as the opening's hole clears
   if(b-a>=1.6){out.push(el('scene',a,b-a,{kind:'ptitle',theme:id,behind:true,text:words.join(' ')}));take(a,b)}}}
 // 2. word strips: a list of qualities ("intelligent, kind and successful"), else the key words said close together
 {let best=null;for(let i=0;i<W.length;i++){if(!item(W[i].w)||!comma(W[i].w))continue;const items=[i];let j=i;
   while(j+1<W.length){const n=j+1,c=cleanW(W[n].w);if(/^(and|or|aur|ya)$/.test(c)&&W[n+1]&&item(W[n+1].w)&&W[n+1].t-W[j].t<S.strips.maxGap){items.push(n+1);j=n+1;break}
    if(item(W[n].w)&&W[n].t-W[j].t<S.strips.maxGap&&comma(W[j].w)){items.push(n);j=n;if(!comma(W[n].w))break}else break}
   if(items.length>=2&&(!best||items.length>best.length))best=items}
  const listFound=!!best;
  if(!best){const kw=keywordsFrom(ctx,8).map(x=>cleanW(x));const hits=W.map((x,i)=>[i,cleanW(x.w)]).filter(([i,c])=>kw.includes(c)&&W[i].t>3);
   for(let a=0;a<hits.length&&!best;a++){const run=[hits[a][0]];for(let b=a+1;b<hits.length&&run.length<3;b++){if(W[hits[b][0]].t-W[run[0]].t>4)break;if(!run.some(r=>cleanW(W[r].w)===hits[b][1]))run.push(hits[b][0])}if(run.length>=2)best=run}}
  // a spoken list gets the cut-out collage: the footage drops away, the speaker becomes a paper cut-out on dark paper, a halo lands on
  // their head on a word like "positive" and the list types itself beside them; the footage punches back in after the last item
  let hosted=false;if(best&&listFound){const f=best[0],l=best.at(-1);let st=f;while(st>0&&!ends(W[st-1].w)&&W[f].t-W[st-1].t<=S.collage.lead)st--;
   let a=Math.max(0,Math.min(W[st].t-.1,W[f].t-1.4));const b=Math.min(D,W[l].t+S.collage.tail);for(const [x,y] of busy)if(y>a-.35&&x<W[f].t)a=Math.max(a,y+.35);
   const tl=out.find(e=>e.kind==='ptitle'),te=tl?tl.start+tl.duration:-9;if(a-te>=0&&a-te<=1.2)a=te;// right after the title: its paper covers the frame and the collage takes over
   if(b-a>=3&&W[f].t-a>=1&&room(a,b)){let cue=-1;for(let i=st;i<f;i++)if(W[i].t>=a+.6&&S.collage.halo.test(cleanW(W[i].w))){cue=W[i].t-a;break}if(cue<0)cue=Math.max(.8,W[f].t-a-.7);
    out.push(el('scene',a,b-a,{kind:'pcollage',theme:id,behind:true,value:round(cue),items:best.map(i=>raw(W[i].w).toLowerCase()).slice(0,4),beats:best.map(i=>round(W[i].t-a)).slice(0,4)}));take(a,b);hosted=true}}
  // no list: the collage still comes once, straight after the title, on the next thing said, with its key words on the strips
  // it skips a stretch that has a figure or a stressed statement in it: those get their own stamp or clipping
  const material=(a,b)=>W.some(x=>x.t>=a&&x.t<b&&(/^[$₹]?\d[\d,.]*(%|x|k|m)?$/i.test(raw(x.w))||S.note.trigger.test(cleanW(x.w))));
  if(!hosted){const tl=out.find(e=>e.kind==='ptitle');const starts=[tl?tl.start+tl.duration:(W.find(x=>x.t>=3)||{}).t];for(let i=1;i<W.length&&starts.length<5;i++)if(ends(W[i-1].w)&&W[i].t>starts[0]+.5)starts.push(W[i].t-.1);
   for(const a of starts){if(hosted||a==null||a>=D-4)continue;{let j=W.findIndex(x=>x.t>=a),b=a;let sent=0;
    for(let i=Math.max(0,j);i<W.length&&W[i].t<a+6;i++){b=W[i].t+W[i].d;if(ends(W[i].w)&&W[i].t>=a+3.2&&++sent)break}b=Math.min(D,Math.max(a+3.6,b+.5),a+6);
    const pick=[],seen=new Set();for(let i=Math.max(0,j);i<W.length&&W[i].t<b-.9;i++){const c=cleanW(W[i].w);if(W[i].t<a+1.6||!strong(W[i].w)||c.length<4||seen.has(c))continue;seen.add(c);pick.push(i);if(pick.length>=3)break}
    if(b-a>=3.4&&room(a,b)&&!material(a,b)){let cue=-1;for(let i=Math.max(0,j);i<W.length&&W[i].t<b-1;i++)if(W[i].t>=a+.6&&S.collage.halo.test(cleanW(W[i].w))){cue=W[i].t-a;break}if(cue<0)cue=1;
     out.push(el('scene',a,b-a,{kind:'pcollage',theme:id,behind:true,value:round(cue),items:pick.map(i=>raw(W[i].w).toLowerCase()),beats:pick.map(i=>round(Math.max(cue+.7,W[i].t-a)))}));take(a,b);hosted=true}}}}
  if(best&&!hosted){const a=Math.max(0,W[best[0]].t-.25),b=Math.min(D,W[best.at(-1)].t+S.strips.tail);if(b-a>=1.6&&room(a,b)){out.push(el('scene',a,b-a,{kind:'pstrips',theme:id,items:best.map(i=>raw(W[i].w).toLowerCase()).slice(0,4),beats:best.map(i=>round(W[i].t-a)).slice(0,4)}));take(a,b)}}}
 // 4. a white hand-drawn outline around the speaker on a power word
 {let n=0;for(let i=0;i<W.length&&n<S.outline.max;i++){if(!S.outline.power.test(cleanW(W[i].w)))continue;const a=Math.max(0,W[i].t-.15),b=Math.min(D,a+S.outline.dur);
   if(room(a,b,.2)){out.push(el('scene',a,b-a,{kind:'poutline',theme:id,behind:true,text:raw(W[i].w)}));take(a,b);n++}}}
 // 3. a hand-drawn question mark over a question, with its key words typed beside it
 {let n=0,st=0;for(let i=0;i<W.length&&n<S.doodle.max;i++){if(i>0&&ends(W[i-1].w))st=i;if(!/\?$/.test(W[i].w))continue;
   const a=Math.max(0,W[st].t-.1),b=Math.min(D,Math.max(a+S.doodle.dur,W[i].t+1));const items=W.slice(st,i+1).filter(x=>strong(x.w)).map(x=>raw(x.w).toLowerCase()).slice(-2);
   if(room(a,b)){out.push(el('scene',a,b-a,{kind:'pdoodle',theme:id,items}));take(a,b);n++}}}
 // 6. a rubber stamp on a figure the speaker says ("90%", "10x", "3 steps", "2 million")
 {const unit=/^(percent|x|times|million|billion|thousand|k|steps|ways|days|years|hours|minutes|months|weeks|people|followers|views|dollars|rupees|lakh|crore|seconds|subscribers|clients|sales|brands)$/;let n=0;
  for(let i=0;i<W.length&&n<S.stamp.max;i++){const r=raw(W[i].w),c=cleanW(W[i].w);let txt='',end=i;
   if(/^[$₹]?\d[\d,.]*(%|x|k|m)?$/i.test(r)&&!/^(19|20)\d\d$/.test(r)){txt=r;const nx=W[i+1]&&cleanW(W[i+1].w);if(nx&&unit.test(nx)){txt+=' '+raw(W[i+1].w);end=i+1}}
   else if(/^(million|billion|thousand|lakh|crore|hundred)$/.test(c)&&i>0&&/^(\d|one|two|three|four|five|six|seven|eight|nine|ten|a)/.test(cleanW(W[i-1].w))){txt=raw(W[i-1].w)+' '+r}
   if(!txt||W[i].t<2.5||/^[01]$/.test(txt))continue;const a=Math.max(0,W[i].t-.08),b=Math.min(D,a+S.stamp.dur);
   if(room(a,b,.25)){out.push(el('scene',a,b-a,{kind:'pstamp',theme:id,text:txt.replace(/[.,!?;:]+$/,'')}));take(a,b);n++;i=end+2}}}
 // 7. a newspaper clipping with a statement the speaker stresses ("you must never…"), the stressed word highlighted in gold
 {let n=0,st=0,last=-99;for(let i=0;i<W.length&&n<S.note.max;i++){if(i>0&&ends(W[i-1].w))st=i;if(!ends(W[i].w)&&i<W.length-1)continue;
   const sent=W.slice(st,i+1);let ti=sent.findIndex(x=>/^(never|always|nobody|nothing|everyone|everything|secret|truth|mistake|biggest)$/.test(cleanW(x.w)));if(ti<0)ti=sent.findIndex(x=>S.note.trigger.test(cleanW(x.w)));if(ti<0||sent.length<4||sent[0].t<3||sent[0].t-last<S.note.gap)continue;
   let lo=0,hi=sent.length;if(hi>8){lo=Math.max(0,Math.min(ti-2,hi-7));hi=lo+7}const pick=sent.slice(lo,hi),a=Math.max(0,pick[0].t-.15),b=Math.min(D,Math.max(a+2.4,Math.min(a+3.8,pick.at(-1).t+1)));
   if(room(a,b,.3)){out.push(el('scene',a,b-a,{kind:'pnote',theme:id,text:pick.map(x=>raw(x.w)).join(' '),items:[raw(sent[ti].w).toLowerCase()]}));take(a,b);n++;last=sent[0].t}}}
 // 5. torn-paper transitions on the turns of the talk ("But…", "So…"), never during another graphic
 {let n=0,last=-99;for(let i=1;i<W.length&&n<S.tear.max;i++){if(!ends(W[i-1].w)||!S.tear.pivot.test(cleanW(W[i].w))||W[i].t<4||W[i].t-last<8)continue;const a=Math.max(0,W[i].t-.35),b=Math.min(D,a+S.tear.dur);
   // it may cut a graphic short once that graphic has finished revealing: the graphic then ends as the paper covers the frame
   let A=a;const ready=e=>e.start+(e.beats?.length?e.beats.at(-1)+.5:1.2);for(const e of out)if(e.start<A+S.tear.dur&&e.start+e.duration>A)A=Math.max(A,ready(e));
   const B=Math.min(D,A+S.tear.dur),hit=out.filter(e=>e.start<B+.1&&e.start+e.duration>A),ok=A<=W[i].t+.45&&B-A>=.4&&hit.every(e=>A>=ready(e)-1e-6);
   if(ok){const a=A,b=B;for(const e of hit){e.duration=round(Math.max(.3,a+.35-e.start));const bi=busy.findIndex(([x])=>Math.abs(x-e.start)<1e-6);if(bi>=0)busy[bi][1]=e.start+e.duration}
    out.push(el('scene',a,b-a,{kind:'ptear',theme:id}));take(a,b);last=W[i].t;n++}}}
 // 0. the opening: the frame starts covered in dark paper and a hole tears open from the middle to reveal the video
 // 8. the ending mirrors it: the paper closes in over the last moments and the file is stamped shut; graphics still on screen
 // then are cut short so they finish as the paper covers them
 if(D>=S.end.min){const a=D-S.end.dur,cover=a+.75;for(let i=out.length-1;i>=0;i--){const e=out[i];if(e.start>=cover-.3){out.splice(i,1);continue}if(e.start+e.duration>cover)e.duration=round(Math.max(.3,cover-e.start))}
  const tl=out.find(e=>e.kind==='ptitle');out.push(el('scene',a,S.end.dur,{kind:'pend',theme:id,text:tl?tl.text:''}))}
 if(D>=S.intro.min)out.unshift(el('scene',0,Math.min(S.intro.dur,D),{kind:'pintro',theme:id}));
 return out}

/* Glow List: a numbered point gets a giant outlined number with the point's name slammed over it; after some points a glowing card lists
   what is said next (each row a phrase with the moment it was said); orange flares mark the big words. Everything comes from the words. */
function bindGlow(id,ctx){const R=THEME_RECIPES[id],S=R.scenes,W=ctx.words||[],D=ctx.duration,out=[],busy=[];if(!W.length)return out;
 const raw=w=>String(w||'').replace(/^["“'(#]+|[.,!?;:"”')]+$/g,''),ends=w=>/[.!?]$/.test(w||''),strong=w=>{const c=cleanW(w);return c.length>=3&&!STOP.has(c)};
 const room=(a,b,gap=.25)=>busy.every(([x,y])=>b+gap<=x||a>=y+gap),take=(a,b)=>busy.push([a,b]);
 const skip=/^(skill|skills|tip|tips|step|steps|way|ways|rule|rules|point|points|thing|things|habit|habits|lesson|lessons|reason|reasons|is|hai|the|a|an|my|your|our|which|that|toh|wala|wali|hota|hoti|number|no|on|list|aata|aati|aayega|hain|ka|ki|ke|se|mein|par|ye|yeh|jo|bhi)$/;
 // 1. numbered points: "number one is…", "first…", "pehla skill hai…", "#2"
 const pts=[];for(let i=0;i<W.length;i++){const c=cleanW(W[i].w),r=String(W[i].w);let n=0,j=i;
  if(/^#\d+$/.test(r.replace(/[.,!?;:]+$/,'')))n=+r.replace(/[^0-9]/g,'');
  else if(/^(number|no|nambar|numero)$/.test(c)&&W[i+1]){const nx=cleanW(W[i+1].w);n=/^\d+$/.test(nx)?+nx:(S.ord[nx]||0);j=i+1}
  else if(S.ord[c]&&!/^(one|two|three|four|five|six|seven|eight|nine|ten)$/.test(c))n=S.ord[c];
  if(!n||n>12||(pts.length?n!==pts.at(-1).n+1:n>2))continue;// counted in orderif(pts.length&&W[i].t-pts.at(-1).t<2.2)continue;
  let k=j+1;while(k<W.length&&W[k].t-W[j].t<2.6&&(skip.test(cleanW(W[k].w))||!strong(W[k].w)))k++;if(k>=W.length||W[k].t-W[j].t>=2.6)continue;
  let item=raw(W[k].w);if(W[k+1]&&strong(W[k+1].w)&&!skip.test(cleanW(W[k+1].w))&&W[k+1].t-W[k].t<.6&&!ends(W[k].w)&&cleanW(W[k+1].w).length>=4)item+=' '+raw(W[k+1].w);
  pts.push({n,t:W[i].t,i,item,it:W[k].t})}
 if(pts.length<2)pts.length=0;// a lone "first" is just a word, not a list
 // not numbered aloud: the talk's key topics become the points (#1, #2, ...), each followed by its glowing cards, the reference's rhythm.
 // A topic is a name being introduced, a big quantity, a brand in capitals mid-sentence, or a long strong word; one per ~5.5 s
 let synth=false;if(!pts.length){const QTY=/^(\d[\d,.]*[k%]?|₹\d[\d,.]*|hazaron|hazaaron|hazar|hazaar|lakhs?|lakho|lakhon|crores?|croron|thousands?|millions?|billions?|hundreds?)$/i,INTRO=/^(called|named|naam|platform|app|website|brand|company|channel|tool)$/,COMMONCAP=/^(I|If|In|And|But|So|The|This|That|You|We|My|Our|Hi|Hello|Ok|Okay|Yes|No|Search|Also|Then|Now|Today)$/;
  const cand=[];for(let i=0;i<W.length;i++){const r=raw(W[i].w),c=cleanW(W[i].w),prevEnd=i===0||ends(W[i-1].w);let item='',sc=0;
   if(QTY.test(r)||QTY.test(c)){const nx=W[i+1];if(nx&&strong(nx.w)&&!ends(W[i].w)&&nx.t-W[i].t<.9){item=r+' '+raw(nx.w);sc=2.5}}
   else if(/^[A-Z][A-Za-z0-9]{2,}$/.test(r)&&!COMMONCAP.test(r)&&i>0&&INTRO.test(cleanW(W[i-1].w))){item=r;sc=3}
   else if(/^[A-Z][A-Za-z0-9]{2,}$/.test(r)&&!COMMONCAP.test(r)&&!prevEnd){item=r;sc=2}
   else if(strong(W[i].w)&&!skip.test(c)&&c.length>=7&&/^[a-z]+$/.test(c)){item=r;sc=1+Math.min(1,(c.length-7)/5)}
   if(item&&W[i].t>.8&&W[i].t<D-2.5)cand.push({i,t:W[i].t,item,sc})}
  const pick=[];cand.sort((a,b)=>b.sc-a.sc||a.t-b.t);const maxN=Math.min(5,Math.max(2,Math.floor(D/5.5)));
  for(const k of cand){if(pick.length>=maxN)break;if(pick.some(p=>Math.abs(p.t-k.t)<4.2))continue;pick.push(k)}
  if(pick.length>=2){pick.sort((a,b)=>a.t-b.t);pick.forEach((k,x)=>pts.push({n:x+1,t:Math.max(0,k.t-.45),i:k.i,item:k.item,it:k.t}));synth=true}}
 pts.forEach((p,x)=>{const a=Math.max(0,p.t-.1),next=pts[x+1]?pts[x+1].t-.25:D,b=Math.min(D,next,Math.max(a+S.number.min,p.it+S.number.dur-.4));if(b-a<S.number.min-.01||!room(a,b))return;
  out.push(el('scene',a,b-a,{kind:'gnumber',theme:id,behind:true,text:p.item,sub:'#'+p.n,value:round(Math.max(.25,p.it-a))}));take(a,b);p.end=b});
 // 1b. name and figure slams (any talk, list or not): a name the speaker introduces ("a platform called Reelencer", a brand in
 // capitals mid-sentence) or a big quantity ("hazaron followers", "12000 rupees") slams in huge over an outlined echo of itself
 if(!synth){const QTY=/^(\d[\d,.]*[k%]?|₹\d[\d,.]*|hazaron|hazaaron|hazar|hazaar|lakhs?|lakho|lakhon|crores?|croron|thousands?|millions?|billions?|hundreds?|sau)$/i,INTRO=/^(called|named|naam|name|platform|app|website|brand|company|channel|tool)$/,COMMONCAP=/^(I|If|In|And|But|So|The|This|That|You|We|My|Our|Hi|Hello|Ok|Okay|Yes|No|Search|Also|Then|Now|Today)$/;
  const cand=[];for(let i=0;i<W.length;i++){const r=raw(W[i].w),c=cleanW(W[i].w),prevEnd=i===0||ends(W[i-1].w);let text='',kind='';
   if(QTY.test(r)||QTY.test(c)){const nx=W[i+1];if(nx&&strong(nx.w)&&!ends(W[i].w)&&nx.t-W[i].t<.9){text=r+' '+raw(nx.w);kind='qty'}}
   else if(/^[A-Z][A-Za-z0-9]{2,}$/.test(r)&&!COMMONCAP.test(r)&&(!prevEnd||(i>0&&INTRO.test(cleanW(W[i-1].w))))){text=r;kind=i>0&&INTRO.test(cleanW(W[i-1].w))?'intro':'cap'}
   if(text)cand.push({i,t:W[i].t,text,score:kind==='intro'?3:kind==='qty'?2:1})}
  cand.sort((a,b)=>b.score-a.score||a.t-b.t);const maxN=Math.max(1,Math.round(D/9));let n=0;
  for(const k of cand){if(n>=maxN)break;const a=Math.max(0,k.t-.12),b=Math.min(D,a+S.number.dur);if(b-a<S.number.min||!room(a,b,.3)||out.some(e=>e.kind==='gnumber'&&Math.abs(e.start-a)<4))continue;
   out.push(el('scene',a,b-a,{kind:'gnumber',theme:id,text:k.text.toUpperCase(),sub:'',value:.35}));take(a,b);n++}}
 // 2. glowing cards: the phrases said right after a point (every other point, or two moments when nothing is numbered)
 const phrases=a0=>{const res=[];let cur=[],lead=0;for(let i=0;i<W.length;i++){const x=W[i];if(x.t<a0)continue;if(!res.length&&!cur.length&&i>0&&!/[.!?,;]$/.test(W[i-1].w)&&lead<3){lead++;continue}// start on a phrase boundary
  cur.push(x);if(((ends(x.w)||/[,;]$/.test(x.w))&&cur.length>=3)||cur.length>=S.cards.phrase){if(cur.some(y=>strong(y.w)&&cleanW(y.w).length>=4))res.push(cur);cur=[];if(res.length>=3)break}}return res};
 const chunks=a=>{const ws=W.filter(x=>x.t>=a+.05&&x.t<a+3.3);if(ws.length<5)return [];const n=Math.min(3,Math.max(2,Math.round(ws.length/4))),per=Math.ceil(ws.length/n),res=[];let cur=[];for(const x of ws){cur.push(x);if(cur.length>=per||(/[.!?,;]$/.test(x.w)&&cur.length>=2)){res.push(cur);cur=[]}}if(cur.length>=2)res.push(cur);return res.slice(0,3)};// rows break at punctuation where they can
 const card=(a,q='')=>{let ph=phrases(a+.05).filter(q=>q[0].t<a+S.cards.dur-.3);if(ph.length<2)ph=chunks(a);// loose talk: the next few seconds, in rows of a few words
  if(ph.length<2)return false;const nb=Math.min(D,...busy.map(([x])=>x).filter(x=>x>a+.1)),b=Math.min(D,Math.max(a+S.cards.dur,ph.at(-1).at(-1).t+.6),a+3.6,nb-.05);if(b-a<2.1||!room(a,b,0))return false;
  const b2=Math.min(D,b+.4);out.push(el('scene',a,b2-a,{kind:'gcards',theme:id,text:q,items:ph.map(q=>q.map(y=>raw(y.w)).join(' ')),beats:ph.map(q=>round(Math.max(.2,q[0].t-a)))}));take(a,b);return true};
 let made=0;pts.forEach((p,x)=>{if(made>=S.cards.max||!p.end)return;if(pts.length>3&&x%2)return;if(card(p.end+.02,String(p.item).toLowerCase()))made++});
 if(!pts.length){let last=-99;for(let i=1;i<W.length&&made<2;i++){if(!ends(W[i-1].w)||W[i].t<4||W[i].t-last<8||W[i].t>D-4)continue;if(card(W[i].t-.1)){made++;last=W[i].t}}}
 // 3. orange flares on the big words (they sit over everything and need no room)
 {let n=0,last=-99;for(let i=0;i<W.length&&n<S.flare.max;i++){if(!S.flare.power.test(cleanW(W[i].w))||W[i].t<1.5||W[i].t-last<6||W[i].t>D-1)continue;if(out.some(e=>e.kind==='gcards'&&W[i].t>e.start-.3&&W[i].t<e.start+e.duration+.3))continue;
   // it is a transition: its peak lands on the end of that sentence, where the next shot begins
   let j=i;while(j<W.length-1&&!ends(W[j].w)&&W[j+1].t-W[i].t<3)j++;const cut=W[j].t+W[j].d+.05,a=Math.max(0,cut-S.flare.dur*.38);
   if(out.some(e=>e.kind==='gcards'&&a<e.start+e.duration&&a+S.flare.dur>e.start))continue;out.push(el('scene',a,S.flare.dur,{kind:'gflare',theme:id}));last=W[i].t;n++}}
 // 3b. no big words: flares still mark the cuts, at sentence ends a few seconds apart (one early, as the reference opens with one)
 {const fl=()=>out.filter(e=>e.kind==='gflare'),want=Math.max(1,Math.min(S.flare.max+1,Math.round(D/8)));
  for(let i=0;i<W.length-1&&fl().length<want;i++){if(!ends(W[i].w))continue;const cut=W[i].t+W[i].d+.05,a=Math.max(0,cut-S.flare.dur*.38),b=a+S.flare.dur;if(cut<1.2||cut>D-1)continue;
   if(fl().some(e=>Math.abs(e.start-a)<5)||out.some(e=>(e.kind==='gcards'||e.kind==='gnumber')&&a<e.start+e.duration&&b>e.start))continue;out.push(el('scene',a,S.flare.dur,{kind:'gflare',theme:id}))}}
 // 5. a follow card when the speaker asks for it ("follow me", "subscribe", "comment below", "link in bio")
 {let n=0,last=-99;for(let i=0;i<W.length&&n<(D>40?2:1);i++){const c=cleanW(W[i].w);if(!/^(follow|subscribe|subscribed|comment|bio|share|save)$/.test(c)||W[i].t-last<15)continue;
   let st=i;while(st>0&&i-st<5&&!ends(W[st-1].w))st--;const sub=W.slice(st,Math.min(W.length,i+3)).map(x=>raw(x.w)).join(' '),a=Math.max(0,W[i].t-.35),b=Math.min(D,a+2.8);
   if(b-a>=2&&room(a,b,.1)){out.push(el('scene',a,b-a,{kind:'gfollow',theme:id,text:/subscrib/.test(c)?'Subscribe for more':/comment/.test(c)?'Tell me in the comments':/bio/.test(c)?'Link in bio':'Follow for more',sub}));take(a,b);n++;last=W[i].t}}}
 // 4. jump-cut punch-ins: every other sentence cuts to a closer framing (alternating a little closer and closer still), as a fast edit does
 {const sents=[];let st=0;for(let i=0;i<W.length;i++){if(ends(W[i].w)||i===W.length-1){sents.push([W[st].t,W[i].t+W[i].d]);st=i+1}}
  sents.forEach(([a,b],i)=>{if(i%2===0)return;const next=sents[i+1]?sents[i+1][0]:D,A=Math.max(0,a-.06),B=Math.min(D,next-.06);if(B-A<1)return;
   out.push(el('scene',A,B-A,{kind:'gzoom',theme:id,value:i%4===1?1.14:1.22}))})}
 return out}

/* Street Bold: each graphic comes from what is said. A call card where calling comes up, giant ghost numbers behind the speaker
   for figures, a black-and-white world with a strip of colour shots for the work being shown, a followers list for the audience,
   a 3D calendar for time words, whip-pan blurs on some sentence cuts and punch-ins on every other sentence. */
function bindStreet(id,ctx){const R=THEME_RECIPES[id],S=R.scenes,W=ctx.words||[],D=ctx.duration,out=[],busy=[];if(!W.length)return out;
 const raw=w=>String(w||'').replace(/^["“'(#]+|[.,!?;:"”')]+$/g,''),ends=w=>/[.!?]$/.test(w||''),strong=w=>{const c=cleanW(w);return c.length>=4&&!STOP.has(c)};
 const room=(a,b,gap=.2)=>busy.every(([x,y])=>b+gap<=x||a>=y+gap),take=(a,b)=>busy.push([a,b]);const cap=x=>x?x[0].toUpperCase()+x.slice(1):x;
 const NUMW={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,twenty:20,fifty:50,hundred:100,thousand:1000,ek:1,do:2,teen:3,char:4,chaar:4,paanch:5,das:10,sau:100};
 const isNum=w=>{const r=raw(w);return /^[₹$]?\d[\d,.]*[kKmM%x]?$/.test(r)||NUMW[cleanW(w)]!=null&&cleanW(w).length>=3};
 // 1. a call card: the caller is the person the sentence is about ("cold call the seller", "phone your clients")
 {let n=0,last=-99;for(let i=0;i<W.length&&n<S.call.max;i++){if(!S.call.trig.test(cleanW(W[i].w))||W[i].t-last<S.call.gap)continue;
   const okw=x=>strong(x.w)&&!S.call.trig.test(cleanW(x.w))&&!/^(cold|back|first|every|always|never|them|they|their|people|someone)$/i.test(cleanW(x.w)),after=W.slice(i+1,i+5).filter(okw),before=W.slice(Math.max(0,i-4),i).filter(okw).reverse(),who=after[0]||before[0],name=who?cap(raw(who.w).toLowerCase()).slice(0,18):'New client';
   const a=Math.max(0,W[i].t-.25),b=Math.min(D,a+S.call.dur);if(b-a<1.2||!room(a,b))continue;out.push(el('scene',a,b-a,{kind:'scall',theme:id,text:name}));take(a,b);n++;last=W[i].t}}
 // 2. the work being shown: the world turns black and white and a strip of colour shots slides behind the speaker
 {let n=0,last=-99;for(let i=0;i<W.length&&n<S.reel.max;i++){if(!S.reel.trig.test(cleanW(W[i].w))||W[i].t-last<S.reel.gap||W[i].t<1)continue;
   let st=i;while(st>0&&i-st<4&&!ends(W[st-1].w))st--;let en=i;while(en<W.length-1&&!ends(W[en].w))en++;const a=Math.max(0,W[st].t-.1),b=Math.min(D,a+S.reel.dur,Math.max(a+2.2,W[en].t+W[en].d+.3));if(b-a<2||!room(a,b))continue;
   out.push(el('scene',a,b-a,{kind:'sreel',theme:id,behind:true,items:['1','2','3','4','5']}));take(a,b);n++;last=W[i].t}}
 // 3. the audience: a followers list slides in over a soft-focus frame
 {let n=0;for(let i=0;i<W.length&&n<(D>40?2:1);i++){if(!S.list.trig.test(cleanW(W[i].w)))continue;const a=Math.max(0,W[i].t-.2),b=Math.min(D,a+S.list.dur);if(b-a<1.8||!room(a,b))continue;
   out.push(el('scene',a,b-a,{kind:'slist',theme:id,behind:true,text:'@yourbrand'}));take(a,b);n++}}
 // 4. figures: giant ghost numbers behind the speaker ("4 to 8", "10x", "100k")
 {let n=0,last=-99;for(let i=0;i<W.length&&n<S.ghost.max;i++){if(!isNum(W[i].w)||W[i].t-last<S.ghost.gap)continue;let txt=raw(W[i].w).toUpperCase();
   if(W[i+2]&&/^(to|se|-|or)$/i.test(cleanW(W[i+1].w))&&isNum(W[i+2].w))txt=`${raw(W[i].w)} ${cleanW(W[i+1].w)==='se'?'to':cleanW(W[i+1].w)} ${raw(W[i+2].w)}`.toUpperCase();
   txt=txt.split(' ').map(p=>NUMW[p.toLowerCase()]!=null?String(NUMW[p.toLowerCase()]):p.toLowerCase()==='to'?'to':p).join(' ');
   let a=Math.max(0,W[i].t-.15);const rl=out.find(e=>e.kind==='sreel'&&a<e.start+e.duration&&a+S.ghost.dur>e.start);if(rl&&a>rl.start)a=rl.start+rl.duration;// right after the reel
   const b=Math.min(D,a+S.ghost.dur);if(b-a<1.2||W[i].t+W[i].d<a-.6||out.some(e=>(e.kind==='slist'||e.kind==='sreel')&&a<e.start+e.duration&&b>e.start))continue;
   out.push(el('scene',a,b-a,{kind:'sghost',theme:id,behind:true,text:txt.replace(/\s+/g,' ').slice(0,14)}));n++;last=W[i].t}}
 // 5. a glossy 3D icon for what is named: a calendar for time, a house, money, a growth chart, a heart, a phone, a camera
 {let n=0,last=-99;const used=new Set();for(let i=0;i<W.length&&n<S.icon.max;i++){const ty=S.icon.types.find(([k,re])=>re.test(cleanW(W[i].w)));if(!ty||W[i].t-last<S.icon.gap||(used.has(ty[0])&&n<S.icon.max-1&&W.slice(i+1).some(x=>S.icon.types.some(([k,re])=>k!==ty[0]&&!used.has(k)&&re.test(cleanW(x.w))))))continue;
   const a=Math.max(0,W[i].t-.1),b=Math.min(D,a+S.icon.dur);
   if(out.some(e=>(e.kind==='slist'||e.kind==='scall'||e.kind==='sreel')&&a<e.start+e.duration&&b>e.start))continue;out.push(el('scene',a,b-a,{kind:'sicon',theme:id,text:ty[0]}));used.add(ty[0]);n++;last=W[i].t}}
 // a rim light pulses around the speaker on the big words
 {let n=0,last=-99;for(let i=0;i<W.length&&n<S.rim.max;i++){if(!S.rim.power.test(cleanW(W[i].w))||W[i].t-last<S.rim.gap)continue;const a=Math.max(0,W[i].t-.12);let b=Math.min(D,a+S.rim.dur);for(const e of out)if((e.kind==='sreel'||e.kind==='slist')&&e.start>a&&e.start<b)b=e.start;
   if(b-a<.8||out.some(e=>(e.kind==='sreel'||e.kind==='slist')&&a<e.start+e.duration&&b>e.start))continue;out.push(el('scene',a,b-a,{kind:'srim',theme:id,behind:true}));n++;last=W[i].t}}
 // 6. whip-pan blurs on some sentence cuts, never over a card
 {let last=-99;for(let i=0;i<W.length-1&&out.filter(e=>e.kind==='swhip').length<S.whip.max;i++){if(!ends(W[i].w))continue;const cut=(W[i].t+W[i].d+W[i+1].t)/2,a=Math.max(0,cut-.18),b=a+S.whip.dur;if(cut<1.5||cut>D-1||cut-last<S.whip.gap)continue;
   if(out.some(e=>e.kind!=='sicon'&&e.kind!=='sghost'&&a<e.start+e.duration&&b>e.start))continue;const nW=out.filter(e=>e.kind==='swhip').length;out.push(el('scene',a,S.whip.dur,{kind:'swhip',theme:id,value:nW%3===2?1:0,...(nW%2?{dir:-1}:{})}));last=cut}}
 // 7. punch-ins on every other sentence
 {const sents=[];let st=0;for(let i=0;i<W.length;i++){if(ends(W[i].w)||i===W.length-1){sents.push([W[st].t,W[i].t+W[i].d]);st=i+1}}
  let nz=0;sents.forEach(([a,b],i)=>{if(i%2===0||nz>=S.zoom.max)return;nz++;const next=sents[i+1]?sents[i+1][0]:D,A=Math.max(0,a-.04),B=Math.min(D,next-.04);if(B-A<1)return;out.push(el('scene',A,B-A,{kind:'gzoom',theme:id,value:i%4===1?1.12:1.2}))})}
 return out}

/* ---------- Validation ---------- */
function sanitizeStyle(s,base){s=s&&typeof s==='object'?s:{};base=base||TEMPLATES[0].style;
 return {accent:hex(s.accent)?s.accent:base.accent,ink:hex(s.ink)?s.ink:base.ink,washA:hex(s.washA)?s.washA:base.washA,washB:hex(s.washB)?s.washB:base.washB,
  backdrop:num(s.backdrop,0,1,base.backdrop),wash:num(s.wash,0,1,base.wash),vignette:num(s.vignette,0,1,base.vignette),grain:num(s.grain,0,1,base.grain),glow:num(s.glow,0,1,base.glow),
  letterbox:num(s.letterbox,0,.2,base.letterbox),leak:num(s.leak,0,1,base.leak),flicker:typeof s.flicker==='boolean'?s.flicker:!!base.flicker,scanlines:typeof s.scanlines==='boolean'?s.scanlines:!!base.scanlines,
  font:pick(s.font,FONTS,base.font),accentFont:pick(s.accentFont,FONTS,base.accentFont),...(s.sfx!=null||base.sfx!=null?{sfx:num(s.sfx,0,1,base.sfx??0)}:{})}}
function sanitizeGrade(g,base){g=g&&typeof g==='object'?g:{};base=base||{brightness:100,contrast:100,saturation:100,warmth:0};
 return {brightness:Math.round(num(g.brightness,60,140,base.brightness)),contrast:Math.round(num(g.contrast,60,140,base.contrast)),saturation:Math.round(num(g.saturation,0,180,base.saturation)),warmth:Math.round(num(g.warmth,-60,60,base.warmth))}}
const DESIGNS=['street','glow','label','pop','jump','slab','karaoke','sticker','tall','neon','single','marker','soft','type','cinema','clean','bubble','editorial'];
function sanitizeElement(e,i,limit){if(!e||typeof e!=='object'||!ELEMENT_TYPES.includes(e.type))return null;
 const start=num(e.start,0,limit,0),duration=num(e.duration,.3,Math.max(.3,limit-start||.3),3);
 const out={id:str(e.id,60)||`tpl_${i}_${e.type}`,type:e.type,start:round(start),duration:round(duration),text:str(e.text,160),sub:str(e.sub,90),
  items:Array.isArray(e.items)?e.items.slice(0,8).map(x=>str(x,e.kind==='gcards'?70:40)).filter(Boolean):[],emphasis:Array.isArray(e.emphasis)?e.emphasis.slice(0,16).map(x=>str(x,40).toLowerCase()).filter(Boolean):[],
  value:num(e.value,-1e6,1e6,0),behind:e.behind===true,...(e.doodles===false?{doodles:false}:{}),...(e.texture===false?{texture:false}:{}),...(e.stack===false?{stack:false}:{}),...(e.emerge===false?{emerge:false}:{}),...(e.sync===false?{sync:false}:{}),position:pick(e.position,POSITIONS,'center'),variant:pick(e.variant==='standard'?'pill':e.variant,VARIANTS,'pill')};
 if(typeof e.design==='string'&&DESIGNS.includes(e.design))out.design=e.design;
 if(Number.isFinite(e.y))out.y=round(Math.min(.94,Math.max(.06,e.y)));
 if(Number.isFinite(e.x))out.x=round(Math.min(.85,Math.max(.15,e.x)));
 if(Number.isFinite(e.scale)&&Math.abs(e.scale-1)>1e-3)out.scale=round(Math.min(1.8,Math.max(.6,e.scale)));
 if(typeof e.font==='string'&&FONTS.includes(e.font))out.font=e.font;
 if(out.type==='captions'&&e.off===true)out.off=true;
 if(out.type==='scene'){if(!SCENE_KINDS.includes(e.kind))return null;out.kind=e.kind;if(e.kind==='intro'&&e.edited!==true&&Math.abs(out.duration-.55)<.01)out.duration=round(Math.min(1.25,Math.max(.3,limit-start||.3)));out.theme=THEME_RECIPES[e.theme]?e.theme:'lavender-editorial';if(e.off===true)out.off=true;if(e.edited===true)out.edited=true;if(e.kind==='poutline'||e.kind==='pcollage'||e.kind==='sghost'||e.kind==='sreel'||e.kind==='slist'||e.kind==='srim')out.behind=true;if(e.kind==='ptitle')out.behind=e.behind!==false;if(e.kind==='hero'){out.behind=e.behind!==false;out.anim=[0,1,2].includes(e.anim)?e.anim:0}}
 if(out.type==='keyword'&&out.items.length){const strong=out.items.filter(x=>{const w=String(x).toLowerCase().replace(/[^a-z0-9'’-]/g,'');return w.length>=3&&!STOP.has(w)});if(strong.length)out.items=strong}
 // glow cards, per row: the thumbnail word, an image from the project's library (media id), the thumbnail style
 if(out.type==='scene'&&out.kind==='swhip'&&e.dir===-1)out.dir=-1;
 if(out.type==='scene'&&(out.kind==='sreel'||out.kind==='scall')&&Array.isArray(e.images))out.images=e.images.slice(0,out.kind==='scall'?1:5).map(x=>/^[\w.:-]{1,80}$/.test(String(x||''))?String(x):'');
 if(out.type==='scene'&&out.kind==='gcards'){const n=out.items.length;if(Array.isArray(e.thumbs))out.thumbs=e.thumbs.slice(0,n).map(x=>str(x,24).trim());if(Array.isArray(e.images))out.images=e.images.slice(0,n).map(x=>/^[\w.:-]{1,80}$/.test(String(x||''))?String(x):'');if(Array.isArray(e.looks))out.looks=e.looks.slice(0,n).map(x=>[0,1,2,3].includes(x)?x:-1);if(Array.isArray(e.tags))out.tags=e.tags.slice(0,n).map(x=>str(x,60).trim());if(Array.isArray(e.badges))out.badges=e.badges.slice(0,n).map(x=>str(x,24).trim());if(e.layout==='results')out.layout='results'}
 if(Array.isArray(e.beats))out.beats=e.beats.filter(t=>typeof t==='number'&&Number.isFinite(t)&&t>=0&&t<=3600).slice(0,200).map(round);
 if(Array.isArray(e.words))out.words=e.words.filter(w=>Array.isArray(w)&&(w.length===3||w.length===4)&&typeof w[1]==='number'&&typeof w[2]==='number'&&Number.isFinite(w[1])&&Number.isFinite(w[2])).slice(0,600).map(w=>{const o=[str(w[0],40),round(Math.max(0,w[1])),round(num(w[2],.02,10,.3))];if(w[3]===1)o.push(1);return o});// a 4th value of 1 marks the last word of a line the user edited
 return out}
function sanitize(t){
 if(t===null||t===undefined)return null;if(typeof t!=='object'||Array.isArray(t))return null;
 const base=TEMPLATES.find(x=>x.id===t.id);
 const elements=(Array.isArray(t.elements)?t.elements:[]).slice(0,32).map((e,i)=>sanitizeElement(e,i,3600)).filter(Boolean);
 const out={id:base?base.id:'custom',name:str(t.name,60)||base?.name||'Custom look',style:sanitizeStyle(t.style,base?.style),grade:sanitizeGrade(t.grade,base?.grade),elements,
  engine:pick(t.engine,['claude','local'],'local'),brief:str(t.brief,400),needsSubject:false};
 // which theme recipe (and version) laid out the scene elements, so a reapply can update them in place
 const th=t.theme&&typeof t.theme==='object'&&THEME_RECIPES[t.theme.id]?t.theme:null;if(th)out.theme={id:th.id,version:Math.round(num(th.version,1,999,1))};
 return out}

/** Lay a template out against the timeline context: {duration, title, words:[{w,t,d}], beats:[t], scenes:[t], script}. */
function build(id,ctx){const tpl=TEMPLATES.find(x=>x.id===id);if(!tpl)return null;
 const c={duration:Math.max(1,num(ctx?.duration,1,3600,10)),title:ctx?.title||'',words:Array.isArray(ctx?.words)?ctx.words:[],beats:Array.isArray(ctx?.beats)?ctx.beats:[],scenes:Array.isArray(ctx?.scenes)?ctx.scenes:[],script:ctx?.script||''};
 const elements=[...captionTrack(tpl,c),...(tpl.theme?(tpl.theme==='paper-archive'?bindArchive:tpl.theme==='glow-list'?bindGlow:tpl.theme==='street-bold'?bindStreet:bindTheme)(tpl.theme,c):[])].filter(e=>e.start<c.duration).map(e=>({...e,duration:Math.min(e.duration,c.duration-e.start)}));
 return sanitize({id,name:tpl.name,style:tpl.style,grade:tpl.grade,elements,engine:'local',needsSubject:tpl.needsSubject,...(tpl.theme?{theme:{id:tpl.theme,version:THEME_RECIPES[tpl.theme].version}}:{})})}

const api={TEMPLATES,THEME_RECIPES,STOP,SCENE_KINDS,bindTheme,ELEMENT_TYPES,FONTS,POSITIONS,VARIANTS,DESIGNS,build,sanitize,sanitizeElement,keywordsFrom,captionWords,beatsIn,get:id=>TEMPLATES.find(t=>t.id===id)||null};
root.ReplotreTemplateCatalog=api;
})(typeof globalThis!=='undefined'?globalThis:window);
