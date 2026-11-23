// Read-only capture/baseline verifier. Creates no order, capture, webhook or settlement.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { demoRuntimeConfig } from "../src/lib/demo/runtime-policy";
import { openDemoDatabase } from "../src/lib/demo/database";
import { demoGateway } from "../src/lib/demo/gateway";
import { verifyCapturedPayment } from "../src/lib/payments/verification";
import { verifyCheckoutSignature } from "../src/lib/payments/signature";
import { uuid } from "../src/lib/demo/security";

async function main(){
  const mode=process.argv[2]??"--check-config";
  if(!["--check-config","--snapshot","--verify"].includes(mode))throw Error("Invalid evidence mode.");
  if(!process.env.DEMO_DATABASE_URL){console.log(JSON.stringify({status:"UNCONFIGURED",realDatabaseVerified:false,providerCaptureVerified:false,hostedE2e:"NOT_RUN",mutationsPerformed:0}));return;}
  const config=demoRuntimeConfig();
  if(mode==="--check-config"){console.log(JSON.stringify({status:"CONFIG_VALID_NOT_CONNECTED",mutationsPerformed:0}));return;}
  const directory=new URL("../.local/demo-infra/",import.meta.url);await mkdir(directory,{recursive:true});
  const callback=mode==="--verify"?JSON.parse(await readFile(new URL("callback-private.json",directory),"utf8")):null;
  const id=mode==="--snapshot"?process.argv[3]:callback?.commerceOrderId;
  if(!uuid(id))throw Error("Owned demo order ID required.");
  const {db,close}=await openDemoDatabase(config),gateway=demoGateway(config.keyId,config.keySecret);
  try{
    const state=await db.$transaction(async tx=>{
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const order=await tx.order.findUniqueOrThrow({where:{id},include:{items:true,paymentAttempts:true}});
      if(!order.snapshotSealed||order.currency!=="INR"||order.totalMinor<100||order.totalMinor>50000||order.paymentAttempts.length!==1)throw Error("Invalid demo order.");
      const quantities=await tx.inventory.findMany({where:{variantId:{in:order.items.map(i=>i.variantId)}},select:{variantId:true,quantity:true}});
      return {order,quantities};
    },{isolationLevel:"RepeatableRead"});
    const {order,quantities}=state,attempt=order.paymentAttempts[0];
    if(!attempt.gatewayOrderId||attempt.amountMinor!==order.totalMinor||attempt.currency!=="INR")throw Error("Mapped attempt required.");
    const provider=await gateway.findOrder!(attempt.id),payments=await gateway.orderPayments(attempt.gatewayOrderId);
    if(!provider||provider.id!==attempt.gatewayOrderId||provider.amount!==order.totalMinor||provider.currency!=="INR")throw Error("Provider mapping mismatch.");
    if(mode==="--snapshot"){
      const eligible=order.status==="PENDING_PAYMENT"&&order.expiresAt>new Date()&&provider.status==="created"&&payments.length===0;
      const privateState={orderId:id,userId:order.userId,gatewayOrderId:attempt.gatewayOrderId,quantities,items:order.items.map(i=>({variantId:i.variantId,quantity:i.quantity})),expiresAt:order.expiresAt.toISOString(),baselineStatus:order.status,eligibleForCheckout:eligible,observedAt:new Date().toISOString()};
      const file=new URL(`baseline-${id}-private.json`,directory);await writeFile(file,JSON.stringify(privateState,null,2),{mode:0o600,flag:"wx"});
      console.log(JSON.stringify({mode,status:eligible?"ELIGIBLE":"STOP_RECOVERY_REQUIRED",applicationStatus:order.status,providerStatus:provider.status,payments:payments.map(p=>({status:p.status,captured:p.captured})),amountMinor:order.totalMinor,quantities:quantities.map(q=>q.quantity),mutationsPerformed:0}));return;
    }
    const baseline=JSON.parse(await readFile(new URL(`baseline-${id}-private.json`,directory),"utf8"));
    if(!baseline.eligibleForCheckout||baseline.orderId!==id||baseline.userId!==order.userId||baseline.gatewayOrderId!==attempt.gatewayOrderId||
      !/^pay_[A-Za-z0-9]{1,96}$/.test(callback.gatewayPaymentId)||!verifyCheckoutSignature(attempt.gatewayOrderId,callback.gatewayPaymentId,callback.signature,config.keySecret))throw Error("Actual callback and original baseline required.");
    const payment=await gateway.payment(callback.gatewayPaymentId);
    if(!verifyCapturedPayment({gatewayOrderId:attempt.gatewayOrderId,gatewayPaymentId:callback.gatewayPaymentId,amountMinor:order.totalMinor,currency:"INR"},payment).verified)throw Error("Actual provider capture not verified.");
    if(order.status!=="PAID"||order.paymentReference!==payment.id||!order.paymentVerifiedAt||!order.inventoryCommittedAt||attempt.gatewayPaymentId!==payment.id||attempt.status!=="CAPTURED"||!attempt.verifiedAt)throw Error("Database capture settlement mismatch.");
    for(const item of order.items){const before=baseline.quantities.find((q:{variantId:string})=>q.variantId===item.variantId),after=quantities.find(q=>q.variantId===item.variantId);if(!before||!after||before.quantity-item.quantity!==after.quantity)throw Error("Inventory changed unexpectedly; investigate other purchases.");}
    const report={status:"PARTIALLY_VERIFIED",providerCaptureVerified:true,providerSignatureVerified:true,databasePaid:true,inventoryDecrementMatches:true,webhookDashboardCorrelation:"REQUIRED",replayAndOwnership:"REQUIRE_HOSTED_HTTP_EVIDENCE",mutationsPerformed:0,observedAt:new Date().toISOString()};
    await writeFile(new URL("hosted-provider-database-report.json",directory),JSON.stringify(report,null,2),{mode:0o600});console.log(JSON.stringify(report));
  }finally{await close();}
}
main().catch(()=>{console.error(JSON.stringify({status:"BLOCKED",details:"SUPPRESSED",providerCaptureVerified:false}));process.exitCode=1;});
