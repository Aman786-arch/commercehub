// Read-only unauthenticated negative checks. No signed service request/nonce, session, order or payment is created.
import { exactOrigin } from "../src/lib/demo/config";
async function main(){
  if(!process.env.DEMO_SERVICE_ORIGIN){console.log(JSON.stringify({status:"UNCONFIGURED",httpsEndpointVerified:false,authenticDeliveryVerified:false}));return;}
  const origin=exactOrigin(process.env.DEMO_SERVICE_ORIGIN);
  const cases:[string,string,number][]=[["GET","/",404],["GET","/.env",404],["GET","/fixture",404],["GET","/api/auth/get-session",404],["GET","/session",401],["POST","/session",401],["POST","/webhooks/razorpay",401]];
  const results=[];
  for(const [method,path,expected] of cases){const r=await fetch(origin+path,{method,redirect:"manual",signal:AbortSignal.timeout(15000),...(method==="POST"?{body:"{}",headers:{"Content-Type":"application/json"}}:{})});await r.body?.cancel();if(r.status!==expected)throw Error("HTTPS boundary failed.");results.push({method,path,status:r.status});}
  console.log(JSON.stringify({status:"PASS",httpsEndpointVerified:true,authenticDeliveryVerified:false,mutationsPerformed:0,results}));
}
main().catch(()=>{console.error(JSON.stringify({status:"BLOCKED",details:"SUPPRESSED",authenticDeliveryVerified:false}));process.exitCode=1;});
