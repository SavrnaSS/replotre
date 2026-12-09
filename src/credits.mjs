/** AI credits: one daily allowance for everything AI, charged by what each action really costs.
 *  1 credit = $0.001 of provider cost, always rounded up, so a plan's worst case is limit × 30 × $0.001 a month
 *  (Creator 200/day → $6.00, Pro 500/day → $15.00). With a full storage bucket ($0.015/GB-month: $1.50 / $4.50)
 *  that is $7.50 / $19.50 at most, about 65% margin even on yearly prices.
 *  Built-in Director edits cost nothing to run but still use 1 credit each, as one simple allowance. */
export const CREDIT_USD=.001;
// USD per million tokens: [input, output, cache read, cache write (5 min)]
const CLAUDE_RATES={
 'claude-haiku-5-5':[.10,.50,.01,.125],
 'claude-sonnet-5-5':[2,10,.10,2.5],
 'claude-opus-5-5':[4,20,.20,5],
};
const FALLBACK_RATE=CLAUDE_RATES['claude-opus-5-5'];// unknown model: price it as the most expensive
export function claudeCost(model,usage={}){
 let r=CLAUDE_RATES[Object.keys(CLAUDE_RATES).find(k=>String(model||'').startsWith(k))]||FALLBACK_RATE;
 const input=usage.input_tokens??usage.input??0,output=usage.output_tokens??usage.output??0,read=usage.cache_read_input_tokens??usage.cached??0,write=usage.cache_creation_input_tokens??usage.cacheWrite??0;
 if(r===CLAUDE_RATES['claude-haiku-5-5']&&input+read+write>100_000)r=r.map(x=>x*5);// Haiku's long-prompt rate card
 return (input*r[0]+output*r[1]+read*r[2]+write*r[3])/1e6;
}
export const creditsFor=usd=>Math.max(1,Math.ceil(usd/CREDIT_USD-1e-9));
export const claudeCredits=(model,usage)=>creditsFor(claudeCost(model,usage));
// Whisper: $0.006 per minute of audio actually sent (silences and covered parts are never sent).
export const transcriptionCredits=seconds=>seconds>0?creditsFor(seconds/60*.006):0;
// Flat prices for small OpenAI calls (gpt-4.1-mini planning, six low-detail frames for visual understanding), rounded up generously.
export const FLAT={plan:5,vision:5,edit:1};
