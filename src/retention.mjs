/** Media retention after a subscription ends, and storage hygiene.
 *
 * Lapsed users can't open the studio or download anything, so every byte we keep for them is pure cost that only
 * pays off if they come back. Files are therefore removed in order of how cheap they are to bring back:
 *   1. exports, as soon as access ends (any export can be rendered again from the saved project);
 *   2. media the user's own device also holds, after DEVICE_DAYS (the studio re-uploads it by itself on return);
 *   3. media only the server holds, after ONLY_DAYS (fewer for large accounts), with an email when the plan ends
 *      and a reminder WARN_DAYS before.
 * Projects, timelines, transcripts and thumbnails are tiny and always kept, so a returning user finds everything in
 * place. Resubscribing at any point stops the clock.
 *
 * Orphan sweep: files on the volume or in the bucket that no database row points at (failed uploads, interrupted
 * renders, leftovers from deleted users) are removed once they're a day old. */
import {readdir,stat,rm} from 'node:fs/promises';
import path from 'node:path';
import {now} from './core.mjs';

const DAY=86400000,num=(v,d)=>Number.isFinite(Number(v))&&v!==''&&v!=null?Number(v):d;
export const retentionConfig=()=>({
 exportDays:num(process.env.LAPSED_EXPORT_DAYS,0),
 deviceDays:num(process.env.LAPSED_DEVICE_DAYS,7),
 onlyDays:num(process.env.LAPSED_KEEP_DAYS,30),
 largeOnlyDays:num(process.env.LAPSED_LARGE_KEEP_DAYS,14),
 largeBytes:num(process.env.LAPSED_LARGE_BYTES,25*1024**3),
 warnDays:num(process.env.LAPSED_WARN_DAYS,3),
 graceMs:3*DAY,// matches the payment-retry grace in effectivePlan
});

export function initRetentionSchema(db){
 db.exec('CREATE TABLE IF NOT EXISTS storage_lapses(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,lapsed_at INTEGER NOT NULL)');
 for(const [c,def] of [['notified_at','INTEGER'],['warned_at','INTEGER'],['only_bytes','INTEGER NOT NULL DEFAULT 0']])
  if(!db.prepare('PRAGMA table_info(storage_lapses)').all().some(x=>x.name===c))db.exec(`ALTER TABLE storage_lapses ADD COLUMN ${c} ${def}`);
}

/** When access actually ended, from the subscription record; the sweep may notice later than that. */
export function accessEndedAt(sub,t=now(),{graceMs}=retentionConfig()){
 if(!sub)return t;
 const ACTIVE=['active','trialing','past_due'];
 if(ACTIVE.includes(sub.status)&&sub.current_period_end)return Math.min(t,sub.current_period_end+graceMs);
 return Math.min(t,sub.updated_at||t);
}
/** The dates that apply to a lapsed account. */
export function lapseSchedule(lapsedAt,onlyBytes=0,cfg=retentionConfig()){
 const onlyDays=onlyBytes>cfg.largeBytes?Math.min(cfg.onlyDays,cfg.largeOnlyDays):cfg.onlyDays;
 const media=lapsedAt+onlyDays*DAY;
 return {exports:lapsedAt+cfg.exportDays*DAY,device:lapsedAt+cfg.deviceDays*DAY,media,warn:media-cfg.warnDays*DAY,onlyDays};
}

const fmtDate=t=>new Date(t).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function retentionEmail(kind,{until,origin='https://replotre.com'}){
 const date=fmtDate(until),link=`${origin}/studio`;
 const subject=kind==='warn'?`Your Replotre media will be removed on ${date}`:'Your Replotre plan has ended. Your work is saved';
 const lines=kind==='warn'
  ?[`Your uploaded footage on Replotre will be removed from our servers on ${date}.`,'Your projects and timelines stay saved. Pick a plan before then to keep everything exactly as it is.']
  :['Your Replotre plan has ended, so the studio is paused for now. Your projects and timelines are saved.',`We keep your uploaded footage until ${date}. Pick a plan any time before then and carry on where you left off.`];
 const text=`${subject}\n\n${lines.join('\n\n')}\n\nOpen Replotre: ${link}\n\nReplotre · replotre.com`;
 const html=`<!doctype html><html><body style="margin:0;background:#0c0d0f;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Arial,sans-serif;color:#f2eee7">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#131416;border:1px solid #26272b;border-radius:16px">
<tr><td style="padding:28px 28px 8px;font-size:20px;font-weight:800;letter-spacing:-.03em;color:#f2eee7">Replotre<span style="color:#e2ab77">.</span></td></tr>
<tr><td style="padding:8px 28px 0;font-size:21px;font-weight:600;letter-spacing:-.02em;color:#f2eee7">${esc(kind==='warn'?`Your media is kept until ${date}`:'Your work is saved')}</td></tr>
${lines.map(l=>`<tr><td style="padding:10px 28px 0;font-size:15px;line-height:1.55;color:#a8a49c">${esc(l)}</td></tr>`).join('')}
<tr><td style="padding:24px 28px 28px"><a href="${esc(link)}" style="display:inline-block;background:#e2ab77;color:#1a1410;text-decoration:none;font-weight:600;font-size:15px;padding:13px 22px;border-radius:10px">Choose a plan</a></td></tr>
</table><p style="font-size:12px;color:#56544f;margin:16px 0 0">Replotre · <a href="https://replotre.com" style="color:#77746e">replotre.com</a></p></td></tr></table></body></html>`;
 return {subject,text,html};
}

/** What a lapsed user still has, for the paywall: null while subscribed or when nothing is kept. */
export function retentionView(db,userId){
 const row=db.prepare('SELECT * FROM storage_lapses WHERE user_id=?').get(userId);if(!row)return null;
 const s=lapseSchedule(row.lapsed_at,row.only_bytes),left=db.prepare('SELECT COUNT(*) n FROM assets WHERE user_id=? AND evicted=0').get(userId).n;
 return {endedAt:row.lapsed_at,mediaUntil:left?s.media:null,projects:db.prepare('SELECT COUNT(*) n FROM projects WHERE user_id=?').get(userId).n};
}

/**
 * One pass of the lapse lifecycle. `remove(storedName,remote)` deletes a file everywhere; `send({to,subject,text,html})`
 * emails (optional). Returns a summary for logs/tests.
 */
export async function lapseSweep({db,subscribed,subscriptionRow,remove,send,origin,t=now(),cfg=retentionConfig()}){
 const out={lapsed:0,resumed:0,exports:0,device:0,media:0,emails:0};
 const users=db.prepare(`SELECT id FROM users WHERE id IN (SELECT user_id FROM assets WHERE evicted=0 UNION SELECT user_id FROM renders WHERE stored_name IS NOT NULL UNION SELECT user_id FROM storage_lapses)`).all();
 for(const {id} of users){
  let row=db.prepare('SELECT * FROM storage_lapses WHERE user_id=?').get(id);
  if(subscribed(db,id)){if(row){db.prepare('DELETE FROM storage_lapses WHERE user_id=?').run(id);out.resumed++}continue}
  const onlyBytes=db.prepare('SELECT COALESCE(SUM(size),0) n FROM assets WHERE user_id=? AND evicted=0 AND held=0').get(id).n;
  if(!row){db.prepare('INSERT INTO storage_lapses(user_id,lapsed_at,only_bytes) VALUES(?,?,?)').run(id,accessEndedAt(subscriptionRow(db,id),t,cfg),onlyBytes);row=db.prepare('SELECT * FROM storage_lapses WHERE user_id=?').get(id);out.lapsed++}
  const s=lapseSchedule(row.lapsed_at,row.only_bytes,cfg);
  if(t>=s.exports)for(const r of db.prepare('SELECT id,stored_name,remote FROM renders WHERE user_id=? AND stored_name IS NOT NULL').all(id)){await remove(r.stored_name,r.remote);db.prepare('UPDATE renders SET stored_name=NULL,remote=0 WHERE id=?').run(r.id);out.exports++}
  const evict=async rows=>{let n=0;for(const a of rows){await remove(a.stored_name,a.remote);db.prepare('UPDATE assets SET evicted=1,remote=0 WHERE id=?').run(a.id);n++}return n};
  if(t>=s.device)out.device+=await evict(db.prepare('SELECT id,stored_name,remote FROM assets WHERE user_id=? AND evicted=0 AND held=1').all(id));
  if(t>=s.media)out.media+=await evict(db.prepare('SELECT id,stored_name,remote FROM assets WHERE user_id=? AND evicted=0').all(id));
  // emails: one when the plan ends, one shortly before server-only media goes (never both on the same pass)
  const user=db.prepare('SELECT email FROM users WHERE id=?').get(id),hasMedia=db.prepare('SELECT 1 FROM assets WHERE user_id=? AND evicted=0 LIMIT 1').get(id);
  if(send&&user?.email&&hasMedia&&t<s.media){
   const kind=!row.notified_at&&t<s.warn?'ended':!row.warned_at&&t>=s.warn?'warn':null;
   if(kind){try{await send({to:user.email,...retentionEmail(kind,{until:s.media,origin})});out.emails++}catch(e){console.warn('[retention] email failed',e.message)}
    db.prepare(`UPDATE storage_lapses SET ${kind==='warn'?'warned_at':'notified_at'}=? WHERE user_id=?`).run(t,id)}}
 }
 return out;
}

/** Remove files no database row needs. `listRemote()` yields {key,modified}; local files are walked from dataDir. */
export async function orphanSweep({db,dataDir,store,t=now(),minAge=DAY,limit=2000}){
 const live=new Set([...db.prepare('SELECT stored_name n FROM assets WHERE evicted=0').all(),...db.prepare('SELECT stored_name n FROM renders WHERE stored_name IS NOT NULL').all()].map(r=>r.n));
 const busy=new Set(db.prepare("SELECT id FROM renders WHERE status IN ('queued','running')").all().map(r=>`renders/${r.id}.mp4`));
 let local=0,remote=0;
 for(const dir of ['assets','renders']){let entries=[];try{entries=await readdir(path.join(dataDir,dir),{recursive:true,withFileTypes:true})}catch{continue}
  for(const e of entries){if(!e.isFile()||local+remote>=limit)continue;const full=path.join(e.parentPath||e.path,e.name),name=path.relative(dataDir,full).split(path.sep).join('/'),base=name.replace(/\.(part|dl-\d+)$/,'');
   if(live.has(name)||busy.has(base))continue;let st;try{st=await stat(full)}catch{continue}if(t-st.mtimeMs<minAge)continue;
   if(/\.(part|dl-\d+)$/.test(name)&&live.has(base)&&t-st.mtimeMs<minAge*2)continue;
   await rm(full,{force:true}).catch(()=>{});local++}}
 if(store?.remote)for(const prefix of ['assets/','renders/']){
  for await(const o of store.list(prefix)){if(local+remote>=limit)break;if(live.has(o.key)||busy.has(o.key)||t-o.modified<minAge)continue;
   // re-check right before deleting: the file may have been restored or rendered meanwhile
   if(db.prepare('SELECT 1 FROM assets WHERE stored_name=? AND evicted=0 UNION ALL SELECT 1 FROM renders WHERE stored_name=? LIMIT 1').get(o.key,o.key))continue;
   await store.s3('DELETE',o.key).catch(()=>{});remote++}}
 return {local,remote};
}
