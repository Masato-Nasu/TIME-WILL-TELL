import test from 'node:test';
import assert from 'node:assert/strict';
import { probeGmail, probeLine, runAuthHealth } from '../src/auth-health.js';

const env = {GMAIL_CLIENT_ID:'id', GMAIL_CLIENT_SECRET:'secret', LINE_CHANNEL_ACCESS_TOKEN:'token'};
const response = (status,data) => ({ok:status>=200&&status<300,status,json:async()=>data});

test('Gmail refresh uses correct endpoint, form and no mail send', async()=>{
  assert.equal(await probeGmail(env,async()=>'refresh',async(url,opts)=>{
    assert.equal(url,'https://oauth2.googleapis.com/token');
    assert.equal(opts.method,'POST');
    assert.equal(new URLSearchParams(opts.body).get('grant_type'),'refresh_token');
    return response(200,{access_token:'test'});
  }),'ok');
});
test('Gmail invalid_grant, missing token and network failures', async()=>{
  assert.equal(await probeGmail(env,async()=>'refresh',async()=>response(400,{error:'invalid_grant'})),'reauth_required');
  assert.equal(await probeGmail(env,async()=>null,async()=>{throw Error()}),'missing_token');
  assert.equal(await probeGmail(env,async()=>'refresh',async()=>{throw Error()}),'check_failed');
});
test('LINE probe does not send a message', async()=>{
  assert.equal(await probeLine(env,async(url,opts)=>{
    assert.equal(url,'https://api.line.me/v2/bot/info');
    assert.equal(opts.headers.Authorization,'Bearer token');
    return response(200,{});
  }),'ok');
  assert.equal(await probeLine(env,async()=>response(401,{})),'token_invalid');
});
function harness() {
  let state=null, calls=0;
  const alerts=[], logs=[];
  const run=(now,gmail,line,send=true)=>runAuthHealth({
    now,load:async()=>state,save:async s=>{state=structuredClone(s)},
    checkGmail:async()=>{calls++;return gmail},checkLine:async()=>line,
    notify:async(...a)=>{alerts.push(a);return send},log:(...a)=>logs.push(a)
  });
  return {run,alerts,logs,calls:()=>calls};
}
test('daily healthy schedule, cross alerts, deduplication and dual outage', async()=>{
  const h=harness();
  await h.run(0,'ok','ok');
  assert.equal(await h.run(3600000,'ok','ok'),'skipped');
  assert.equal(h.calls(),1);
  await h.run(86400000,'reauth_required','ok');
  assert.deepEqual(h.alerts,[['line','gmail','reauth_required']]);
  await h.run(90000000,'reauth_required','ok');
  assert.equal(h.alerts.length,1);
  await h.run(93600000,'ok','token_invalid');
  assert.deepEqual(h.alerts[1],['gmail','line','token_invalid']);
  await h.run(97200000,'reauth_required','token_invalid');
  assert.equal(h.alerts.length,2);
  assert.ok(h.logs.some(x=>x[1]==='token_invalid'));
});
test('transient failure confirmation, unsuccessful alerts retried, recovery resets deduplication',async()=>{
  const h=harness();
  await h.run(0,'check_failed','ok');
  assert.equal(h.alerts.length,0);
  await h.run(3600000,'check_failed','ok',false);
  await h.run(7200000,'check_failed','ok');
  assert.equal(h.alerts.length,2);
  await h.run(10800000,'ok','ok');
  await h.run(97200000,'reauth_required','ok');
  assert.equal(h.alerts.length,3);
});
