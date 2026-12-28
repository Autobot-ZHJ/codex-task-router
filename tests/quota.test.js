'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeQuota}=require('../src/quota');
const win=(usedPercent,windowDurationMins,resetsAt=1798223560)=>({usedPercent,windowDurationMins,resetsAt});
test('actual primary and secondary remaining windows',()=>{
 const data=normalizeQuota({rateLimits:{limitId:'codex',planType:'plus',primary:win(1,300),secondary:win(34,10080)},accountId:'not-for-ui'});
 assert.equal(data.plan,'plus');
 assert.deepEqual(data.windows.map(w=>[w.label,w.remaining,w.resetsAt]),[['5 小时',99,1798223560],['7 天',66,1798223560]]);
 assert.equal(Object.hasOwn(data,'accountId'),false);
});
test('prefer explicit codex pool and skip missing window',()=>{
 const data=normalizeQuota({rateLimits:{limitId:'other',primary:win(5,300)},rateLimitsByLimitId:{codex:{planType:'plus',primary:null,secondary:win(0,10080)}}});
 assert.equal(data.windows.length,1);assert.equal(data.windows[0].remaining,100);
});
test('zero remaining is not confused with unavailable',()=>{
 assert.equal(normalizeQuota({rateLimits:{primary:win(100,300)}}).windows[0].remaining,0);
});
test('invalid percentages are omitted, not fabricated',()=>{
 assert.throws(()=>normalizeQuota({rateLimits:{primary:win(null,300),secondary:win(-1,10080)}}),/unavailable/i);
 assert.throws(()=>normalizeQuota({rateLimits:{primary:win(101,300)}}),/unavailable/i);
});
test('missing reset or window duration is represented without inventing values',()=>{
 const w=normalizeQuota({rateLimits:{primary:{usedPercent:20}}}).windows[0];assert.equal(w.resetsAt,null);assert.equal(w.label,'短周期');
});
test('do not report another provider as Codex subscription',()=>{
 assert.throws(()=>normalizeQuota({rateLimits:{limitId:'other',primary:win(5,300)}}),/unavailable/i);
});
test('decimal remaining and explicit weekly detection',()=>{
 const w=normalizeQuota({rateLimits:{secondary:win(23.4,10080)}}).windows[0];assert.equal(w.remaining,76.6);assert.equal(w.label,'7 天');
});
