/* Replotre media vault: the user's own device is the permanent home of their footage.
 *
 * Originals live in this browser (IndexedDB, free) and play from here: no server streaming, so editing costs
 * nothing in bandwidth. The server keeps only a short-lived working copy for exports and AI. When that copy has
 * been dropped, the studio re-uploads the original from here automatically the moment it's needed.
 *
 * Low-fuel by design: no hashing, one background download at a time, only while idle, never on data saver,
 * and never past the browser's storage budget. */
(()=>{'use strict';
const DB='replotre_assets_v1',STORE='files',KEEP_FREE=300*1024**2,MAX_CACHE_FILE=800*1024**2;
const urls=new Map(),keys=new Set();let dbP=null,warmP=null,persistAsked=false,queue=[],busy=false;
const open=()=>dbP||=new Promise((res,rej)=>{if(!('indexedDB' in window))return rej(Error('IndexedDB unsupported'));const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE)};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
const tx=async(mode,fn)=>{const db=await open();return new Promise((res,rej)=>{const t=db.transaction(STORE,mode),req=fn(t.objectStore(STORE));t.oncomplete=()=>res(req?.result);t.onerror=t.onabort=()=>rej(t.error||Error('Storage failed'))})};
const isCloudId=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(id);// cloud asset ids are UUIDs; local-only media keeps its own ids
async function room(bytes){try{const {quota=0,usage=0}=await navigator.storage?.estimate?.()||{};return !quota||quota-usage-bytes>KEEP_FREE}catch{return true}}
async function askPersist(){if(persistAsked)return;persistAsked=true;try{if(navigator.storage?.persisted&&!await navigator.storage.persisted())await navigator.storage.persist?.()}catch{}}
/** Load the index of what this device holds (ids only; blobs stay on disk until used). */
function warm(){return warmP||=tx('readonly',s=>s.getAllKeys()).then(k=>{for(const id of k||[])if(isCloudId(String(id)))keys.add(String(id))}).catch(()=>{})}
async function get(id){try{return await tx('readonly',s=>s.get(id))||null}catch{return null}}
/** Keep a file on this device. Resolves true when stored. */
async function put(id,file){if(!file||!await room(file.size))return false;try{await tx('readwrite',s=>s.put(file,id));keys.add(id);askPersist();return true}catch(e){console.warn('[vault] could not keep',id,e);return false}}
async function remove(ids){for(const id of [].concat(ids)){keys.delete(id);const u=urls.get(id);if(u){URL.revokeObjectURL(u);urls.delete(id)}try{await tx('readwrite',s=>s.delete(id))}catch{}}}
/** A playable local URL for an asset, or null when this device doesn't hold it. */
function peek(id){return urls.get(id)||null}
async function urlFor(id){if(urls.has(id))return urls.get(id);if(warmP)await warmP;if(!keys.has(id))return null;const b=await get(id);if(!b){keys.delete(id);return null}const u=URL.createObjectURL(b);urls.set(id,u);return u}
const has=id=>keys.has(id);
/** Create playable URLs up front for the ids this device holds, so the first paint needs no server round trip. */
async function prepare(ids){await warm();await Promise.all(ids.filter(id=>keys.has(id)).map(urlFor))}
/** Background: copy timeline media this device doesn't hold yet, one file at a time, while the page is idle. */
function cache(assets,done){
 if(navigator.connection?.saveData)return;
 for(const a of assets)if(a&&isCloudId(a.id)&&!keys.has(a.id)&&a.onServer!==false&&a.size<=MAX_CACHE_FILE&&!queue.some(q=>q.a.id===a.id))queue.push({a,done});
 pump();
}
const idle=()=>new Promise(r=>(window.requestIdleCallback||setTimeout)(r,{timeout:4000}));
async function pump(){if(busy||!queue.length)return;busy=true;
 try{while(queue.length){const {a,done}=queue.shift();await idle();if(keys.has(a.id)||!await room(a.size))continue;
  try{const r=await fetch(a.serverUrl||a.url,{credentials:'same-origin'});if(!r.ok)continue;const b=await r.blob();if(b.size!==a.size)continue;
   if(await put(a.id,new File([b],a.name||'media',{type:a.mime||b.type})))done?.(a.id)}catch{}}}
 finally{busy=false}}
async function usage(){try{const {usage=0,quota=0}=await navigator.storage?.estimate?.()||{};return {usage,quota,files:keys.size}}catch{return {usage:0,quota:0,files:keys.size}}}
warm();
window.ReplotreVault={warm,prepare,get,put,remove,peek,urlFor,has,cache,usage};
})();
