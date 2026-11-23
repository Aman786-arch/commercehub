// Attach to an operator-owned browser. No browser creation, payment fabrication or direct settlement.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
const mode=process.argv[2]??'--help';
if(mode==='--help'){
 console.log('After hosted-test authorization only: --arm ORDER_UUID, --save, --resume or --disarm; each requires --authorize=hosted-demo-test-v1. Configure a loopback page CDP URL and the reviewed HTTPS storefront origin.');
}else{
 let socket;
 try{
  assert(['--arm','--save','--resume','--disarm'].includes(mode));
  assert(process.argv.includes('--authorize=hosted-demo-test-v1'),'HOSTED_TEST_AUTHORIZATION_REQUIRED');
  const endpoint=new URL(process.env.DEMO_E2E_CDP_URL??'');
  assert(endpoint.protocol==='ws:'&&endpoint.hostname==='127.0.0.1'&&/^\/devtools\/page\/[A-Za-z0-9-]+$/.test(endpoint.pathname)&&!endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash);
  const origin=new URL(process.env.DEMO_STOREFRONT_ORIGIN??'');assert(origin.protocol==='https:'&&origin.origin===process.env.DEMO_STOREFRONT_ORIGIN);
  socket=new WebSocket(endpoint);await new Promise((done,reject)=>{socket.addEventListener('open',done,{once:true});socket.addEventListener('error',()=>reject(Error('BROWSER_UNAVAILABLE')),{once:true});});
  let id=0;const pending=new Map();
  socket.addEventListener('message',e=>{const m=JSON.parse(e.data);const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);if(m.error)p.reject(Error('CDP_REJECTED'));else p.resolve(m.result);}});
  const call=(method,params)=>new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>{pending.delete(n);reject(Error('CDP_TIMEOUT'));},15000);pending.set(n,{resolve,reject,timer});socket.send(JSON.stringify({id:n,method,params}));});
  const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert(!r.exceptionDetails,'BROWSER_ACTION_REJECTED');return r.result.value;};
  assert(await evaluate(`location.origin===${JSON.stringify(origin.origin)}&&location.pathname==='/demo'&&!!document.querySelector('.demo-experience')`));
  const directory=new URL('../.local/demo-infra/',import.meta.url);await mkdir(directory,{recursive:true});
  if(mode==='--disarm'){
   await evaluate('(()=>{if(window.__demoE2EOriginalFetch){window.fetch=window.__demoE2EOriginalFetch;delete window.__demoE2EOriginalFetch;}return true;})()');
   console.log(JSON.stringify({normalBrowserVerificationRestored:true,paymentAttemptedByTool:false}));
  }else if(mode==='--arm'){
   const orderId=process.argv[3];assert(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId));
   const baseline=JSON.parse(await readFile(new URL(`baseline-${orderId}-private.json`,directory),'utf8'));
   assert(baseline.eligibleForCheckout&&Date.parse(baseline.expiresAt)>Date.now()+60000&&Date.now()-Date.parse(baseline.observedAt)<120000,'FRESH_ELIGIBLE_BASELINE_REQUIRED');
   await evaluate(`(async()=>{if(window.__demoE2EOriginalFetch)throw Error();if(!document.querySelector('.demo-receipt')?.textContent.includes(${JSON.stringify(orderId.slice(0,8).toUpperCase())}))throw Error();const response=await fetch('/api/demo/session',{credentials:'same-origin',cache:'no-store'});const state=await response.json();if(!response.ok||!state.session)throw Error();window.__demoE2ESession=state.session.id;window.__demoE2EActualCallback=null;window.__demoE2EOriginalFetch=window.fetch;window.fetch=function(input,init){const url=new URL(typeof input==='string'?input:input.url,location.href);if(url.origin===location.origin&&url.pathname==='/api/demo/payments/verify'&&init?.method==='POST'){const value=JSON.parse(init.body);if(value.commerceOrderId!==${JSON.stringify(orderId)})throw Error();window.__demoE2EActualCallback=value;return Promise.reject(new Error('AUTHORIZED_TEST_CALLBACK_INTERRUPTION'));}return window.__demoE2EOriginalFetch.apply(this,arguments)};return true;})()`);
   console.log(JSON.stringify({callbackInterruptionArmed:true,providerCallbackFabricated:false,paymentAttemptedByTool:false}));
  }else{
   const data=JSON.parse(await evaluate('JSON.stringify(window.__demoE2EActualCallback??null)'));
   assert(data&&/^[a-f0-9]{64}$/i.test(data.signature)&&/^pay_[A-Za-z0-9]{1,96}$/.test(data.gatewayPaymentId));
   if(mode==='--save'){
    await writeFile(new URL('callback-private.json',directory),JSON.stringify(data),{mode:0o600,flag:'wx'});
    console.log(JSON.stringify({actualCallbackSavedPrivately:true,providerCallbackFabricated:false}));
   }else{
    const saved=JSON.parse(await readFile(new URL('callback-private.json',directory),'utf8'));assert.deepEqual(data,saved);
    const result=await evaluate(`(async()=>{const actual=window.__demoE2EActualCallback,original=window.__demoE2EOriginalFetch;if(!original||!actual)throw Error();window.fetch=original;delete window.__demoE2EOriginalFetch;const response=await original('/api/demo/session',{credentials:'same-origin',cache:'no-store'});const state=await response.json();if(!response.ok||state.session?.id!==window.__demoE2ESession)throw Error();const r=await original('/api/demo/payments/verify',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','x-demo-csrf':state.session.csrfToken},body:JSON.stringify(actual)});const value=await r.json();return {httpStatus:r.status,status:['PAID','ALREADY_SETTLED','RECONCILIATION_REQUIRED'].includes(value.status)?value.status:'UNVERIFIED'};})()`);
    assert.equal(result.httpStatus,200);assert.notEqual(result.status,'UNVERIFIED');
    await writeFile(new URL('browser-verification.json',directory),JSON.stringify({actualCallbackResubmitted:true,providerCallbackFabricated:false,...result,observedAt:new Date().toISOString()}),{mode:0o600});console.log(JSON.stringify(result));
   }
  }
 }catch{console.error(JSON.stringify({status:'BLOCKED',details:'SUPPRESSED',paymentCompletionClaimed:false}));process.exitCode=1;}
 finally{socket?.close();}
}
