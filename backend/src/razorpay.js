import {moveWallet} from './wallet.js';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { prisma } from './db.js';
import { publishNotification } from './notifications.js';
import { auth, roles } from './middleware/auth.js';
import { fail, queueCancellationRefund, serial, transitionOrder } from './operations.js';
import { asyncHandler } from './utils/http.js';

export const razorpayReady = () => Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
export const newOnlinePaymentsEnabled = () => process.env.RAZORPAY_NEW_PAYMENTS_ENABLED==='true' && razorpayReady();
const amountFor = order => order.total * 100;
const providerId = prefix => z.string().regex(new RegExp('^' + prefix + '_[a-zA-Z0-9]+$'));
const signatureSchema = z.string().regex(/^[a-f0-9]{64}$/i);
export function validSignature(data, signature, secret) {
  if (!secret || !signatureSchema.safeParse(signature).success) return false;
  const expected = createHmac('sha256', secret).update(data).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
async function razorpay(path, body, extraHeaders = {}) {
  const headers = { Authorization: 'Basic ' + Buffer.from(process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET).toString('base64') };
  let response;
  try {
    response = await fetch('https://api.razorpay.com/v1' + path, {
      headers: { ...headers, ...extraHeaders, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(8000)
    });
  } catch {
    throw fail(503, 'Razorpay is temporarily unavailable. Try again from your order.');
  }
  if (!response.ok) {
    console.error('Razorpay API request rejected', { status: response.status });
    throw fail(502, 'Razorpay could not process your request. Try again from your order.');
  }
  return response.json();
}
const topUpsEnabled=()=>process.env.NODE_ENV!=='production'&&process.env.WALLET_TOPUP_ENABLED==='true'&&razorpayReady()&&process.env.RAZORPAY_KEY_ID.startsWith('rzp_test_');
export function assertWalletCapture(payment,id,row){
  if(payment.id!==id || payment.order_id!==row.gatewayOrderId || payment.amount!==row.amountPaise || payment.currency!=='INR')
    throw fail(409,'Capture does not match this top-up.');
  return payment.status==='captured' && payment.captured===true && payment.amount_refunded===0;
}
async function confirmWalletCapture(row,paymentId){
  if(process.env.NODE_ENV==='production'||!process.env.RAZORPAY_KEY_ID?.startsWith('rzp_test_'))throw fail(503,'Wallet reconciliation requires the original test account.');
  if(row.status==='CREDITED'&&row.paymentId===paymentId)return 'PAID';
  if(row.status!=='PENDING')throw fail(409,'This top-up requires review.');
  const payment=await razorpay('/payments/'+paymentId);
  if(!assertWalletCapture(payment,paymentId,row))return 'PENDING';
  return serial(async tx=>{
    const current=await tx.walletTopUp.findUniqueOrThrow({where:{id:row.id}});
    if(current.status==='CREDITED'&&current.paymentId===paymentId)return 'PAID';
    if(current.status!=='PENDING')throw fail(409,'This top-up requires review.');
    await tx.walletTopUp.update({where:{id:row.id},data:{status:'CREDITED',paymentId,creditedAt:new Date()}});
    await moveWallet(tx,{userId:row.userId,deltaPaise:row.amountPaise,reference:'topup:'+row.id,kind:'TOPUP',reason:'Money added through Razorpay'});
    return 'PAID';
  });
}
function registerWalletTopUps(app,parse){
  const base='/api/wallet/topups';
  const route=(method,path,handler)=>app[method](base+path,auth,roles('CUSTOMER'),asyncHandler(handler));
  async function own(req){
    const row=await prisma.walletTopUp.findFirst({where:{id:req.params.id,userId:req.user.id}});
    if(!row)throw fail(404,'Top-up not found.');
    return row;
  }
  route('get','',async(req,res)=>{
    const rows=await prisma.walletTopUp.findMany({where:{userId:req.user.id},orderBy:{createdAt:'desc'},take:20,
      select:{id:true,amountPaise:true,status:true,createdAt:true}});
    res.json({enabled:topUpsEnabled(),min:1000,max:500000,daily:1000000,rows});
  });
  route('post','',async(req,res)=>{
    if(!topUpsEnabled())throw fail(503,'Wallet top-ups are disabled.');
    const {amountPaise,requestKey}=parse(z.object({amountPaise:z.number().int().min(1000).max(500000),requestKey:z.uuid()}),req.body);
    const userId=req.user.id;
    const result=await serial(async tx=>{
      const previous=await tx.walletTopUp.findUnique({where:{userId_requestKey:{userId,requestKey}}});
      if(previous){if(previous.amountPaise!==amountPaise)throw fail(409,'Top-up amount changed. Start a new attempt.');return {row:previous};}
      const where={userId,createdAt:{gte:new Date(Date.now()-86400000)}};
      const recent=await tx.walletTopUp.aggregate({where,_sum:{amountPaise:true},_count:true});
      if(recent._count>=8 || (recent._sum.amountPaise||0)+amountPaise>1000000)throw fail(429,'Your rolling 24-hour top-up limit was reached.');
      return {fresh:true,row:await tx.walletTopUp.create({data:{userId,requestKey,amountPaise}})};
    });
    let row=result.row;
    if(result.fresh){
      const order=await razorpay('/orders',{amount:amountPaise,currency:'INR',receipt:'wallet_'+row.id});
      if(!providerId('order').safeParse(order.id).success||order.amount!==amountPaise||order.currency!=='INR')throw fail(502,'Unexpected gateway order details.');
      row=await prisma.walletTopUp.update({where:{id:row.id},data:{gatewayOrderId:order.id,status:'PENDING'}});
    }
    if(row.status!=='PENDING')throw fail(409,'This attempt is already credited or requires review. Check your top-up history.');
    res.json({id:row.id,orderId:row.gatewayOrderId,amount:row.amountPaise,currency:'INR',keyId:process.env.RAZORPAY_KEY_ID});
  });
  route('post','/:id/verify',async(req,res)=>{
    const row=await own(req);
    const v=parse(z.object({razorpay_order_id:providerId('order'),razorpay_payment_id:providerId('pay'),razorpay_signature:signatureSchema}),req.body);
    if(row.gatewayOrderId!==v.razorpay_order_id||!validSignature(row.gatewayOrderId+'|'+v.razorpay_payment_id,v.razorpay_signature,process.env.RAZORPAY_KEY_SECRET))
      throw fail(400,'Invalid top-up signature.');
    res.json({status:await confirmWalletCapture(row,v.razorpay_payment_id)});
  });
  route('post','/:id/reconcile',async(req,res)=>{
    const row=await own(req);
    if(row.status!=='PENDING')return res.json({status:row.status});
    if(process.env.NODE_ENV==='production'||!process.env.RAZORPAY_KEY_ID?.startsWith('rzp_test_'))throw fail(503,'Wallet reconciliation requires the original test account.');
    const payments=await razorpay('/orders/'+row.gatewayOrderId+'/payments');
    const captured=payments.items?.find(p=>p.status==='captured'&&providerId('pay').safeParse(p.id).success);
    res.json({status:captured?await confirmWalletCapture(row,captured.id):'PENDING'});
  });
}
async function confirmCaptured(paymentId, gatewayOrderId) {
  const record = await prisma.payment.findUnique({ where: { checkoutOrderId: gatewayOrderId }, include: { order: true } });
  if (!record || record.provider !== 'RAZORPAY') return null;
  if(record.status==='REFUNDED'){
    if(record.providerReference!==paymentId)throw fail(409,'Refunded order requires capture review.');
    return 'REFUNDED';
  }
  const payment = await razorpay('/payments/' + paymentId);
  if (payment.id !== paymentId || payment.order_id !== gatewayOrderId || payment.currency !== 'INR'
    || payment.amount !== amountFor(record.order)) throw fail(409, 'Payment details do not match this order.');
  if (payment.status !== 'captured') return 'PENDING';
  return serial(async tx => {
    const current = await tx.payment.findUnique({ where: { id: record.id }, include: { order: true } });
    if(current?.status==='REFUNDED'){
      if(current.providerReference!==paymentId)throw fail(409,'Refunded order requires capture review.');
      return 'REFUNDED';
    }
    if (!current) return null;
    if (current.status === 'PAID') {
      if (current.providerReference !== paymentId) throw fail(409, 'A different payment already covers this order.');
      return 'PAID';
    }
    if (current.order.status !== 'PENDING' || current.status !== 'PENDING') throw fail(409, 'This order requires payment review.');
    await tx.payment.update({ where: { id: current.id }, data: { status: 'PAID', providerReference: paymentId } });
    const order = await tx.order.update({ where: { id: current.orderId }, data: { paymentStatus: 'PAID' } });
    await queueCancellationRefund(tx, order);
    await tx.paymentResolution.create({data:{orderId:current.orderId,outcome:'CAPTURE_VERIFIED',evidence:paymentId}});
    await publishNotification(tx,current.order.userId,'Payment confirmed',current.order.orderNumber,'/track/'+current.order.orderNumber);
    return 'PAID';
  });
}
export const razorpayWebhook = asyncHandler(async (req, res) => {
  if (!razorpayReady() || !process.env.RAZORPAY_WEBHOOK_SECRET) throw fail(503, 'Payment webhook is not configured.');
  if (!Buffer.isBuffer(req.body) || !validSignature(req.body, req.get('x-razorpay-signature'), process.env.RAZORPAY_WEBHOOK_SECRET)) {
    throw fail(400, 'Invalid webhook signature.');
  }
  const eventId=createHash('sha256').update(req.body).digest('hex');
  const prior=await prisma.verifiedWebhook.findUnique({where:{id:eventId}});
  if(prior?.state==='COMPLETED')return res.json({received:true});
  let event;
  try { event=JSON.parse(req.body.toString('utf8')); } catch { throw fail(400,'Invalid webhook payload.'); }
  const kind=event?.event;
  if(typeof kind!=='string')throw fail(400,'Invalid webhook event.');
  const data={id:eventId,kind,state:'DEFERRED',retryAt:new Date()};
  if(kind==='payment.captured'){
    const payment=event.payload?.payment?.entity;
    data.entityId=providerId('pay').safeParse(payment?.id).data;
    data.gatewayOrderId=providerId('order').safeParse(payment?.order_id).data;
    if(!data.entityId||!data.gatewayOrderId)throw fail(400,'Invalid payment identifiers.');
  }else if(['refund.processed','refund.failed'].includes(kind)){
    const refund=event.payload?.refund?.entity;
    data.entityId=providerId('rfnd').safeParse(refund?.id).data;
    if(!data.entityId)throw fail(400,'Invalid refund identifier.');
    data.refundReceipt=typeof refund.receipt==='string'?refund.receipt.slice(0,100):null;
  }else return res.json({received:true});
  if(!prior)await prisma.verifiedWebhook.createMany({data:[data],skipDuplicates:true});
  const receipt=prior||await prisma.verifiedWebhook.findUniqueOrThrow({where:{id:eventId}});
  const complete=await reconcileWebhook(receipt);
  res.status(complete?200:202).json({received:true,pending:!complete});
});

async function reconcileWebhook(event){
  if(event.state==='COMPLETED')return true;
  try{
    let complete;
    if(event.kind==='payment.captured'){
      const topUp=await prisma.walletTopUp.findUnique({where:{gatewayOrderId:event.gatewayOrderId}});
      const result=topUp?await confirmWalletCapture(topUp,event.entityId):await confirmCaptured(event.entityId,event.gatewayOrderId);
      complete=result==='PAID'||result==='REFUNDED';
    }else{
      const record=await prisma.refund.findFirst({where:{OR:[{gatewayRefundId:event.entityId},
        ...(event.refundReceipt?[{id:event.refundReceipt}]:[])]}});
      if(record&&['PROCESSING','REFUNDED','FAILED'].includes(record.status)){
        const updated=await updateRefund(record.id,await razorpay('/refunds/'+event.entityId));
        complete=updated.status==='REFUNDED'||updated.status==='FAILED';
      }
    }
    await prisma.verifiedWebhook.updateMany({where:{id:event.id,state:{not:'COMPLETED'}},
      data:{state:complete?'COMPLETED':'DEFERRED',retryAt:complete?null:new Date(Date.now()+5*60000)}});
    return Boolean(complete);
  }catch(error){
    await prisma.verifiedWebhook.updateMany({where:{id:event.id,state:{not:'COMPLETED'}},
      data:{state:'FAILED',retryAt:new Date(Date.now()+5*60000)}});
    console.error('Payment event needs reconciliation',{status:error.status||500});
    return false;
  }
}

async function updateRefund(id, gateway) {
  const status={pending:'PROCESSING',processed:'REFUNDED',failed:'FAILED'}[gateway.status];
  if(!status||!providerId('rfnd').safeParse(gateway.id).success) throw fail(502,'Unexpected Razorpay refund status.');
  return serial(async tx=>{
    const refund=await tx.refund.findUniqueOrThrow({where:{id},include:{order:true}});
    const payment=await tx.payment.findFirst({where:{orderId:refund.orderId,provider:'RAZORPAY'}});
    if(!payment?.providerReference||gateway.payment_id!==payment.providerReference||gateway.amount!==refund.amount*100
      ||gateway.currency!=='INR'||
      (refund.gatewayRefundId ? refund.gatewayRefundId!==gateway.id : gateway.receipt!==refund.id)){
      throw fail(409,'Refund details do not match the order.');
    }
    if(refund.status==='REFUNDED'||refund.status==='FAILED') return refund;
    if(refund.status!=='PROCESSING') throw fail(409,'Refund was not submitted.');
    const row=await tx.refund.update({where:{id},data:{gatewayRefundId:gateway.id,providerReference:gateway.id,status}});
    if(status==='REFUNDED'){
      if(refund.returnRequestId)await tx.returnRequest.updateMany({where:{id:refund.returnRequestId,status:'RETURNED'},data:{status:'REFUNDED'}});
      const total=(await tx.refund.aggregate({where:{orderId:refund.orderId,status:'REFUNDED'},_sum:{amount:true}}))._sum.amount||0;
      if(total>=refund.order.total){
        await tx.order.update({where:{id:refund.orderId},data:{paymentStatus:'REFUNDED'}});
        await tx.payment.update({where:{id:payment.id},data:{status:'REFUNDED'}});
        await tx.returnRequest.updateMany({where:{orderId:refund.orderId,orderItemId:null,status:'RETURNED'},data:{status:'REFUNDED'}});
      }
      await publishNotification(tx,refund.order.userId,'Refund confirmed','₹'+refund.amount+' · '+refund.order.orderNumber,'/track/'+refund.order.orderNumber);
    }
    return row;
  });
}
export async function expirePaymentReservations(now=new Date(),userId){
  let released=0;
  const rows=await prisma.payment.findMany({where:{provider:'RAZORPAY',status:'PENDING',checkoutOrderId:null,
    initClaimedAt:null,reservationTracked:true,reservationExpiresAt:{lte:now},order:{status:'PENDING',...(userId?{userId}:{})}},select:{id:true,orderId:true},take:100,orderBy:{reservationExpiresAt:'asc'}});
  for(const row of rows)released+=await serial(async tx=>{
    const eligible=await tx.payment.findFirst({where:{id:row.id,status:'PENDING',initClaimedAt:null,checkoutOrderId:null,reservationTracked:true,reservationExpiresAt:{lte:now},order:{status:'PENDING',paymentStatus:'PENDING'}}});
    if(!eligible||await tx.payment.count({where:{orderId:row.orderId,provider:'RAZORPAY'}})!==1)return 0;
    await transitionOrder(tx,row.orderId,'CANCELLED','Uninitialized payment reservation expired');
    return 1;
  });
  return released;
}
async function gatewayByReceipt(order){
  const options=new URLSearchParams({receipt:order.orderNumber,count:'100'});
  const response=await razorpay('/orders?'+options);
  if(!Array.isArray(response.items)||response.items.length>=100)return null;
  const matches=response.items.filter(row=>row.receipt===order.orderNumber);
  if(matches.length!==1)return null;
  const gateway=matches[0];
  return providerId('order').safeParse(gateway.id).success&&gateway.amount===amountFor(order)&&gateway.currency==='INR'?gateway:null;
}
async function recoverGatewayOrder(payment){
  const gateway=await gatewayByReceipt(payment.order);
  if(!gateway)return null;
  return serial(async tx=>{
    const saved=await tx.payment.updateMany({where:{id:payment.id,status:'PENDING',checkoutOrderId:null,
      order:{status:'PENDING',paymentStatus:'PENDING'}},data:{checkoutOrderId:gateway.id}});
    if(saved.count){
      await tx.paymentResolution.create({data:{orderId:payment.orderId,outcome:'ASSOCIATION_RECOVERED',evidence:gateway.id}});
      return gateway.id;
    }
    const current=await tx.payment.findUnique({where:{id:payment.id}});
    return current?.status==='PENDING'&&current.checkoutOrderId===gateway.id?gateway.id:null;
  });
}

async function resolveVerifiedRefund(order,paymentId,actorId){
  if(order.status==='CANCELLED'){
    const released=await prisma.paymentResolution.findFirst({where:{orderId:order.id,outcome:'REFUNDED_RELEASE',evidence:paymentId}});
    if(released)return order;
    throw fail(409,'The cancelled order needs separate accounting review.');
  }
  const gateway=await gatewayByReceipt(order);
  if(!gateway||gateway.status!=='paid'||gateway.amount_paid!==amountFor(order))
    throw fail(409,'A unique, fully paid gateway order could not be verified.');
  const payment=await razorpay('/payments/'+paymentId);
  if(payment.id!==paymentId||payment.order_id!==gateway.id||payment.currency!=='INR'||
      payment.amount!==amountFor(order)||payment.amount_refunded!==amountFor(order)||
      payment.status!=='refunded'||payment.refund_status!=='full')
    throw fail(409,'A full provider refund could not be verified.');
  const refunds=await razorpay('/payments/'+paymentId+'/refunds?count=100');
  if(!Array.isArray(refunds.items)||refunds.items.length>=100)throw fail(409,'Refund records require manual review.');
  const processed=refunds.items.filter(row=>row.status==='processed'&&row.payment_id===paymentId&&row.currency==='INR'&&
    providerId('rfnd').safeParse(row.id).success&&Number.isSafeInteger(row.amount)&&row.amount>0);
  const unique=new Map(processed.map(row=>[row.id,row.amount]));
  if(unique.size!==processed.length||[...unique.values()].reduce((total,amount)=>total+amount,0)!==amountFor(order))
    throw fail(409,'Processed refunds do not cover the full order.');
  return serial(async tx=>{
    const current=await tx.order.findUniqueOrThrow({where:{id:order.id}});
    if(current.status==='CANCELLED'){
      const released=await tx.paymentResolution.findFirst({where:{orderId:order.id,outcome:'REFUNDED_RELEASE',evidence:paymentId}});
      if(released)return current;
      throw fail(409,'The cancelled order needs separate accounting review.');
    }
    if(!['PENDING','CONFIRMED'].includes(current.status))throw fail(409,'This order requires a fulfillment review.');
    const rows=await tx.payment.findMany({where:{orderId:order.id,provider:'RAZORPAY'}});
    const [record]=rows;
    if(rows.length!==1||record.amount!==current.total||
       (record.checkoutOrderId&&record.checkoutOrderId!==gateway.id)||
       (record.providerReference&&record.providerReference!==paymentId))throw fail(409,'Payment differs from the verified gateway records.');
    await tx.payment.update({where:{id:record.id},data:{checkoutOrderId:gateway.id,providerReference:paymentId,status:'REFUNDED'}});
    await tx.order.update({where:{id:order.id},data:{paymentStatus:'REFUNDED'}});
    await tx.paymentResolution.createMany({data:[{orderId:order.id,actorId,outcome:'PROVIDER_FULL_REFUND',evidence:paymentId},
      ...[...unique.keys()].map(id=>({orderId:order.id,actorId,outcome:'REFUND_RECORD_VERIFIED',evidence:id}))]});
    return transitionOrder(tx,order.id,'CANCELLED','Verified full Razorpay refund',actorId);
  });
}

export async function reconcilePendingPayments(now=new Date()){
  if(!razorpayReady())return {checked:0,deferred:0};
  const cutoff=new Date(now.getTime()-120000);
  const rows=await prisma.payment.findMany({where:{provider:'RAZORPAY',status:'PENDING',createdAt:{lte:cutoff},order:{status:'PENDING'},
    AND:[{OR:[{reconciliationAt:null},{reconciliationAt:{lte:new Date(now.getTime()-5*60000)}}]},
      {OR:[{initClaimedAt:{lte:cutoff}},{checkoutOrderId:{not:null}},{reservationExpiresAt:null},{reservationTracked:false}]}]},
    include:{order:true},take:20,orderBy:[{reconciliationAt:{sort:'asc',nulls:'first'}},{id:'asc'}]});
  let deferred=0;
  for(const row of rows){
    await prisma.payment.updateMany({where:{id:row.id,status:'PENDING'},data:{reconciliationAt:now}});
    try{
      const id=row.checkoutOrderId||await recoverGatewayOrder(row);
      if(!id){deferred++;continue;}
      const attempts=await razorpay('/orders/'+id+'/payments');
      const captured=attempts.items?.find(item=>item.status==='captured'&&providerId('pay').safeParse(item.id).success);
      if(captured)await confirmCaptured(captured.id,id);
      else deferred++;
    }catch(error){deferred++;console.error('Payment still needs review',{status:error.status||500});}
  }
  const events=await prisma.verifiedWebhook.findMany({where:{state:{in:['DEFERRED','FAILED']},retryAt:{lte:now}},
    take:30,orderBy:{retryAt:'asc'}});
  for(const event of events)if(!await reconcileWebhook(event))deferred++;
  const cancellations=await prisma.payment.findMany({where:{provider:'RAZORPAY',status:'REFUNDED',
    providerReference:{not:null},order:{status:{in:['PENDING','CONFIRMED']},cancellationRequestedAt:{not:null}}},
    include:{order:true},take:20,orderBy:[{reconciliationAt:{sort:'asc',nulls:'first'}},{id:'asc'}]});
  for(const payment of cancellations){
    await prisma.payment.update({where:{id:payment.id},data:{reconciliationAt:now}});
    try{await resolveVerifiedRefund(payment.order,payment.providerReference,null);}
    catch{deferred++;}
  }
  return {checked:rows.length+events.length+cancellations.length,deferred};
}

export function registerRazorpay(app, parse) {
  registerWalletTopUps(app,parse);
  app.get('/api/admin/payment-review',auth,roles('ADMIN'),asyncHandler(async(_req,res)=>{
    const rows=await prisma.payment.findMany({where:{provider:'RAZORPAY',status:{in:['PENDING','PAID','REFUNDED']},order:{status:{in:['PENDING','CONFIRMED']}},OR:[
      {initClaimedAt:{lte:new Date(Date.now()-120000)},checkoutOrderId:null},
      {order:{cancellationRequestedAt:{not:null}}},{reservationExpiresAt:null},{reservationTracked:false},
      {checkoutOrderId:{not:null},reservationExpiresAt:{lte:new Date()}}]},take:100,orderBy:{createdAt:'asc'},
      select:{id:true,status:true,checkoutOrderId:true,initClaimedAt:true,reservationExpiresAt:true,reconciliationAt:true,order:{select:{id:true,orderNumber:true,total:true}}}});
    res.json(rows);
  }));
  app.get('/api/admin/payment-events',auth,roles('ADMIN'),asyncHandler(async(_req,res)=>{
    res.json(await prisma.verifiedWebhook.findMany({where:{state:{in:['DEFERRED','FAILED']}},
      orderBy:{createdAt:'asc'},take:100,select:{id:true,kind:true,state:true,entityId:true,gatewayOrderId:true,createdAt:true,retryAt:true}}));
  }));
  app.post('/api/admin/orders/:id/payment-resolution',auth,roles('ADMIN'),asyncHandler(async(req,res)=>{
    if(!razorpayReady())throw fail(503,'Payment reconciliation is unavailable.');
    const {paymentId}=parse(z.object({paymentId:providerId('pay')}),req.body);
    const order=await prisma.order.findFirst({where:{id:req.params.id,paymentMethod:'RAZORPAY'}});
    if(!order)throw fail(404,'Online order not found.');
    res.json(await resolveVerifiedRefund(order,paymentId,req.user.id));
  }));
  app.get('/api/admin/orders/:id/payment-resolution',auth,roles('ADMIN'),asyncHandler(async(req,res)=>{
    res.json(await prisma.paymentResolution.findMany({where:{orderId:req.params.id},orderBy:{createdAt:'desc'},take:100}));
  }));
  app.post('/api/admin/orders/:id/refund-request',auth,roles('ADMIN'),asyncHandler(async(req,res)=>{
    const {amount,reason,requestKey,orderItemId}=parse(z.object({amount:z.number().int().positive(),reason:z.string().trim().min(5).max(400),
      requestKey:z.string().uuid(),orderItemId:z.string().optional()}),req.body);
    const row=await serial(async tx=>{
      const previous=await tx.refund.findUnique({where:{requestKey}});
      if(previous){
        if(previous.orderId!==req.params.id||previous.amount!==amount||previous.orderItemId!==(orderItemId||null)) throw fail(409,'Refund request key already used.');
        return previous;
      }
      const order=await tx.order.findUnique({where:{id:req.params.id},include:{items:true}});
      if(!order||order.paymentStatus!=='PAID'||!['COD','RAZORPAY'].includes(order.paymentMethod))
        throw fail(409,'Only paid Razorpay or Cash on Delivery orders can be refunded.');
      const existing=await tx.refund.findMany({where:{orderId:order.id,status:{not:'FAILED'}}});
      if(existing.reduce((sum,row)=>sum+row.amount,0)+amount>order.total) throw fail(409,'Refund exceeds the remaining paid total.');
      if(orderItemId){
        const item=order.items.find(row=>row.id===orderItemId);
        if(!item) throw fail(400,'Select an item from this order.');
        const limit=item.lineTotal-Math.ceil(order.discount*item.lineTotal/Math.max(order.subtotal,1));
        if(existing.filter(row=>row.orderItemId===orderItemId).reduce((sum,row)=>sum+row.amount,0)+amount>limit) throw fail(409,'Refund exceeds the remaining item total.');
      }
      const refund=await tx.refund.create({data:{orderId:order.id,amount,requestKey,orderItemId,reason}});
      await tx.auditLog.create({data:{userId:req.user.id,action:'REFUND_REQUESTED',entity:'Refund',entityId:refund.id}});
      return refund;
    });
    res.status(201).json(row);
  }));
  app.post('/api/admin/refunds/:id/razorpay',auth,roles('ADMIN'),asyncHandler(async(req,res)=>{
    if(!razorpayReady()) throw fail(503,'Online payments are not configured.');
    const record=await serial(async tx=>{
      const row=await tx.refund.findUnique({where:{id:req.params.id},include:{order:true}});
      if(!row||row.order.paymentMethod!=='RAZORPAY'||!['REQUESTED','PROCESSING'].includes(row.status)) throw fail(409,'Refund is unavailable for submission.');
      const payments=await tx.payment.findMany({where:{orderId:row.orderId,provider:'RAZORPAY'}});
      const [payment]=payments;
      if(payments.length!==1||payment.status!=='PAID'||!payment.providerReference||!payment.checkoutOrderId||
         payment.amount!==row.order.total) throw fail(409,'Razorpay payment capture has not been verified.');
      const reserved=(await tx.refund.aggregate({where:{orderId:row.orderId,status:{not:'FAILED'}},_sum:{amount:true}}))._sum.amount||0;
      if(reserved>payment.amount) throw fail(409,'Outstanding refunds exceed the captured amount.');
      return {...row,payment};
    });
    const paymentId=record.payment.providerReference;
    if (record.gatewayRefundId) return res.json(await updateRefund(record.id,await razorpay('/refunds/'+record.gatewayRefundId)));
    const path='/payments/'+paymentId;
    const [payment, refundList]=await Promise.all([razorpay(path),razorpay(path+'/refunds?count=100')]);
    if(payment.id!==paymentId||payment.order_id!==record.payment.checkoutOrderId||payment.currency!=='INR'||
       payment.amount!==amountFor(record.order)||!Array.isArray(refundList.items)||refundList.items.length>=100)
      throw fail(409,'Gateway payment or refunds require review.');
    const matches=refundList.items.filter(row=>row.receipt===record.id);
    if(matches.length===1&&record.status==='PROCESSING') return res.json(await updateRefund(record.id,matches[0]));
    if(matches.length||record.status==='PROCESSING') throw fail(409,'Refund needs manual review. Check Razorpay before attempting any further refund.');
    const commitments=refundList.items.filter(row=>row.status!=='failed');
    if(commitments.some(row=>row.payment_id!==paymentId||!Number.isSafeInteger(row.amount)||row.amount<=0)||
       payment.status!=='captured'||Math.max(payment.amount_refunded||0,commitments.reduce((sum,row)=>sum+row.amount,0))+
       record.amount*100>payment.amount) throw fail(409,'Refund exceeds the verified remaining amount or payment is unavailable.');
    await serial(async tx=>{
      const claimed=await tx.refund.updateMany({where:{id:record.id,status:'REQUESTED'},data:{status:'PROCESSING'}});
      if(!claimed.count) throw fail(409,'Refund submission is already in progress. Reconcile its status.');
      await tx.auditLog.create({data:{userId:req.user.id,action:'RAZORPAY_REFUND_SUBMITTED',entity:'Refund',entityId:record.id}});
    });
    const gateway=await razorpay(path+'/refund',{amount:record.amount*100,receipt:record.id},{'X-Refund-Idempotency':record.id});
    if(!providerId('rfnd').safeParse(gateway.id).success)throw fail(409,'Refund submission needs manual review.');
    res.json(await updateRefund(record.id,await razorpay('/refunds/'+gateway.id)));
  }));
  app.post('/api/admin/refunds/:id/retry',auth,roles('ADMIN'),asyncHandler(async(req,res)=>{
    if(!razorpayReady())throw fail(503,'Online refunds are unavailable.');
    const failed=await prisma.refund.findUnique({where:{id:req.params.id},include:{order:true}});
    if(failed?.status!=='FAILED'||failed.order.paymentMethod!=='RAZORPAY'||!failed.gatewayRefundId)
      throw fail(409,'Only a verified failed Razorpay refund can be retried.');
    const payments=await prisma.payment.findMany({where:{orderId:failed.orderId,provider:'RAZORPAY'}});
    const [payment]=payments;
    if(payments.length!==1||!payment.providerReference||!payment.checkoutOrderId)
      throw fail(409,'This payment requires manual review.');
    const gateway=await razorpay('/refunds/'+failed.gatewayRefundId);
    if(gateway.id!==failed.gatewayRefundId||gateway.payment_id!==payment.providerReference||
       gateway.amount!==failed.amount*100||gateway.currency!=='INR'||gateway.status!=='failed')
      throw fail(409,'Razorpay did not confirm the previous refund failed.');
    const result=await serial(async tx=>{
      const requestKey='retry:'+failed.id;
      const previous=await tx.refund.findUnique({where:{requestKey}});
      if(previous)return previous;
      const current=await tx.refund.findUniqueOrThrow({where:{id:failed.id},include:{order:true}});
      const {_sum}=await tx.refund.aggregate({where:{orderId:current.orderId,status:{not:'FAILED'}},_sum:{amount:true}});
      if(current.status!=='FAILED'||current.order.paymentStatus!=='PAID'||(_sum.amount||0)+current.amount>current.order.total)
        throw fail(409,'The original amount is unavailable for retry.');
      if(current.orderItemId){
        const item=await tx.orderItem.findFirstOrThrow({where:{id:current.orderItemId,orderId:current.orderId}});
        const itemLimit=item.lineTotal-Math.ceil(current.order.discount*item.lineTotal/Math.max(current.order.subtotal,1));
        const committed=await tx.refund.aggregate({where:{orderId:current.orderId,orderItemId:item.id,status:{not:'FAILED'}},_sum:{amount:true}});
        if((committed._sum.amount||0)+current.amount>itemLimit)throw fail(409,'The original item amount is unavailable for retry.');
      }
      await tx.refund.update({where:{id:current.id},data:{cancellationOrderId:null,returnRequestId:null}});
      const retry=await tx.refund.create({data:{requestKey,orderId:current.orderId,orderItemId:current.orderItemId,
        amount:current.amount,reason:current.reason,cancellationOrderId:current.cancellationOrderId,returnRequestId:current.returnRequestId}});
      await tx.auditLog.create({data:{userId:req.user.id,action:'FAILED_REFUND_REQUEUED',entity:'Refund',entityId:retry.id,
        metadata:{previousRefundId:current.id}}});
      return retry;
    });
    res.status(201).json(result);
  }));
  const ownOrder = async (user, orderNumber) => {
    const order = await prisma.order.findFirst({ where: { orderNumber, userId: user, paymentMethod: 'RAZORPAY' } });
    if (!order) throw fail(404, 'Online order not found.');
    return order;
  };
  app.post('/api/orders/:number/razorpay', auth, asyncHandler(async (req, res) => {
    if (!razorpayReady()) throw fail(503, 'Online payments are not configured.');
    const order = await ownOrder(req.user.id, req.params.number);
    if (order.cancellationRequestedAt) throw fail(409, 'This order has a cancellation request. Refresh payment status from your order.');
    if (order.paymentStatus === 'PAID') return res.json({ status: 'PAID' });
    if (order.status !== 'PENDING' || order.paymentStatus !== 'PENDING') throw fail(409, 'This order cannot be paid.');
    const payment = await prisma.payment.findFirstOrThrow({ where: { orderId: order.id, provider: 'RAZORPAY' } });
    let orderId = payment.checkoutOrderId;
    if(!orderId&&!newOnlinePaymentsEnabled()&&payment.reservationExpiresAt&&!payment.initClaimedAt)throw fail(503,'New online payment attempts are paused. Cash on Delivery is available.');
    if(!orderId&&(!payment.reservationTracked||!payment.reservationExpiresAt)){
      orderId=await recoverGatewayOrder({...payment,order});
      if(!orderId)throw fail(409,'This earlier payment needs review before checkout can resume.');
    }
    if (!orderId) {
      if(!newOnlinePaymentsEnabled()){
        orderId=await recoverGatewayOrder({...payment,order});
        if(!orderId)throw fail(409,'This payment is awaiting reconciliation.');
        return res.json({status:'PENDING',orderId,currency:'INR',amount:amountFor(order),keyId:process.env.RAZORPAY_KEY_ID});
      }
      const claim=await serial(async tx=>{
        const current=await tx.order.findUniqueOrThrow({where:{id:order.id}});
        if(current.status!=='PENDING'||current.paymentStatus!=='PENDING'||current.cancellationRequestedAt)throw fail(409,'This order cannot be paid.');
        const now=new Date();
        return tx.payment.updateMany({where:{id:payment.id,status:'PENDING',checkoutOrderId:null,initClaimedAt:null,
          reservationTracked:true,reservationExpiresAt:{gt:now}},data:{initClaimedAt:now}});
      });
      if(!claim.count){
        const latest=await prisma.payment.findUniqueOrThrow({where:{id:payment.id}});
        const recovered=latest.checkoutOrderId||
          (latest.status==='PENDING'&&latest.initClaimedAt&&Date.now()-latest.initClaimedAt.getTime()>=120000
            ?await recoverGatewayOrder({...latest,order}):null);
        if(!recovered)throw fail(409,'Payment initialization is pending review or this reservation expired.');
        return res.json({status:'PENDING',orderId:recovered,currency:'INR',amount:amountFor(order),keyId:process.env.RAZORPAY_KEY_ID});
      }
      const gateway = await razorpay('/orders', { amount: amountFor(order), currency: 'INR', receipt: order.orderNumber });
      if (!providerId('order').safeParse(gateway.id).success || gateway.receipt !== order.orderNumber || gateway.amount !== amountFor(order) || gateway.currency !== 'INR') {
        throw fail(502, 'Razorpay returned an unexpected order.');
      }
      const saved = await prisma.payment.updateMany({
        where: { id: payment.id, checkoutOrderId: null, status: 'PENDING' },
        data: { checkoutOrderId: gateway.id }
      });
      orderId = saved.count ? gateway.id : (await prisma.payment.findUnique({ where: { id: payment.id } })).checkoutOrderId;
      if (!orderId) throw fail(409, 'This order cannot be paid.');
    }
    res.json({ status: 'PENDING', orderId, currency: 'INR', amount: amountFor(order), keyId: process.env.RAZORPAY_KEY_ID });
  }));
  app.post('/api/orders/:number/razorpay/reconcile', auth, asyncHandler(async(req,res)=>{
    if(!razorpayReady()) throw fail(503,'Online payments are not configured.');
    const order=await ownOrder(req.user.id,req.params.number);
    if(order.paymentStatus!=='PENDING') return res.json({status:order.paymentStatus});
    const record=await prisma.payment.findFirst({where:{orderId:order.id,provider:'RAZORPAY'}});
    if(!record)return res.json({status:'PENDING'});
    const gatewayId=record.checkoutOrderId||((!record.reservationTracked || !record.reservationExpiresAt || (record.initClaimedAt&&Date.now()-record.initClaimedAt.getTime()>=120000))?await recoverGatewayOrder({...record,order}):null);
    if(!gatewayId)return res.json({status:'PENDING'});
    const attempts=await razorpay('/orders/'+gatewayId+'/payments');
    const captured=attempts.items?.find(payment=>payment.status==='captured'&&providerId('pay').safeParse(payment.id).success);
    const status=captured ? await confirmCaptured(captured.id,gatewayId) : 'PENDING';
    res.json({status});
  }));
  app.post('/api/orders/:number/razorpay/verify', auth, asyncHandler(async (req, res) => {
    if (!razorpayReady()) throw fail(503, 'Online payments are not configured.');
    const { razorpay_payment_id: paymentId, razorpay_order_id: gatewayOrderId, razorpay_signature: signature } = parse(z.object({
      razorpay_payment_id: providerId('pay'), razorpay_order_id: providerId('order'), razorpay_signature: signatureSchema
    }), req.body);
    const order = await ownOrder(req.user.id, req.params.number);
    const record = await prisma.payment.findUnique({ where: { checkoutOrderId: gatewayOrderId } });
    if (!record || record.orderId !== order.id || !validSignature(record.checkoutOrderId + '|' + paymentId, signature, process.env.RAZORPAY_KEY_SECRET)) {
      throw fail(400, 'Payment signature did not match your order.');
    }
    const status = await confirmCaptured(paymentId, gatewayOrderId);
    res.json({ status });
  }));
}

