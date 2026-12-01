import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

if (process.env.FRESHNEST_QA_CONFIRM !== 'true' || !process.env.DATABASE_URL) {
  throw Error('Set FRESHNEST_QA_CONFIRM=true and DATABASE_URL for a disposable, seeded test database.');
}
const tag = randomUUID().slice(0, 8);
const adminEmail = 'admin-'+tag+'@gmail.com';
// Public RFC 6238 test key, encoded in Base32 for the application.
const adminTotpKey = '12345678901234567890';
const nativeFetch = globalThis.fetch;
const inbox = new Map();
const googleClient = 'freshnest-qa.apps.googleusercontent.com';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = { ...publicKey.export({format:'jwk'}), kid:'freshnest-qa', alg:'RS256' };
Object.assign(process.env, {
  NODE_ENV:'production', AUTH_DEV_OTP:'false', AUTO_ASSIGN_DELIVERY:'true', JWT_SECRET:randomUUID()+randomUUID(),
  ADMIN_EMAIL:adminEmail, ADMIN_TOTP_SECRET:'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  RESEND_API_KEY:'fixture', RESEND_FROM:'FreshNest QA <qa@example.test>', GOOGLE_CLIENT_ID:googleClient,
  RAZORPAY_NEW_PAYMENTS_ENABLED:'true', RAZORPAY_KEY_ID:'rzp_test_fixture',
  RAZORPAY_KEY_SECRET:'fixture-payment-key', RAZORPAY_WEBHOOK_SECRET:'fixture-webhook-key'
});
let gatewayOrder, gatewayRefund, refundProcessed = false;
let captureAvailable = true;
let loseRefundResponse = false;
let refundPosts = 0;
let activePaymentId='pay_fixture';
let orderCount=0;
const refundsByPayment=new Map();
const payments = () => {
  const processed=(refundsByPayment.get(activePaymentId)||[]).filter(row=>row.status==='processed').reduce((sum,row)=>sum+row.amount,0);
  const full=processed===gatewayOrder.amount;
  return {id:activePaymentId,order_id:gatewayOrder.id,amount:gatewayOrder.amount,currency:'INR',
    status:full?'refunded':'captured',amount_refunded:processed,refund_status:full?'full':processed?'partial':null};
};
globalThis.fetch = async (url, options) => {
  if (url === 'https://api.resend.com/emails') {
    const { to, text } = JSON.parse(options.body);
    inbox.set(to[0],text.match(/\b\d{6}\b/)[0]);
    return Response.json({ id:'delivery-fixture' });
  }
  if (url === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({keys:[key]});
  if (url === 'https://api.razorpay.com/v1/orders') {
    gatewayOrder = { ...JSON.parse(options.body), id:'order_'+tag+(++orderCount) };
    return Response.json(gatewayOrder);
  }
  if (String(url).startsWith('https://api.razorpay.com/v1/orders?')) {
    const receipt=new URL(url).searchParams.get('receipt');
    return Response.json({items:gatewayOrder?.receipt===receipt?[{...gatewayOrder,status:'paid',amount_paid:gatewayOrder.amount}]:[]});
  }
  if (url === 'https://api.razorpay.com/v1/payments/'+activePaymentId) return Response.json(payments());
  if (gatewayOrder && url === 'https://api.razorpay.com/v1/orders/'+gatewayOrder.id+'/payments') return Response.json({items:captureAvailable?[payments()]:[]});
  if (url === 'https://api.razorpay.com/v1/payments/'+activePaymentId+'/refunds?count=100') return Response.json({items:refundsByPayment.get(activePaymentId)||[]});
  if (url === 'https://api.razorpay.com/v1/payments/'+activePaymentId+'/refund') {
    const { amount, receipt } = JSON.parse(options.body);
    assert.equal(options.headers['X-Refund-Idempotency'],receipt);
    refundPosts++;
    gatewayRefund = { amount, receipt, id:'rfnd_'+tag+refundPosts, payment_id:activePaymentId, currency:'INR', status:'pending' };
    refundsByPayment.set(activePaymentId,[...(refundsByPayment.get(activePaymentId)||[]),gatewayRefund]);
    if(loseRefundResponse) throw Error('Synthetic gateway timeout after acceptance');
    return Response.json(gatewayRefund);
  }
  if (gatewayRefund && url === 'https://api.razorpay.com/v1/refunds/'+gatewayRefund.id) {
    if(refundProcessed)gatewayRefund.status='processed';
    return Response.json(gatewayRefund);
  }
  if (String(url).startsWith('https://')) throw Error('Unexpected external test request');
  return nativeFetch(url,options);
};
const { app } = await import('../src/app.js');
const { prisma } = await import('../src/db.js');
const server = app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const base='http://127.0.0.1:'+server.address().port+'/api';
async function call(path,{token,method='POST',body,expected=200,headers={}}={}) {
  const response=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),
    ...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},
    body:typeof body==='string'?body:body===undefined?body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  const data=await response.json();
  assert.equal(response.status,expected,path+' '+JSON.stringify(data));
  return data;
}
async function verifyEmail(email) {
  const sent=await call('/auth/email/request',{body:{email}});
  assert.equal(sent.developmentOtp,undefined);
  const otp=inbox.get(email);
  assert.match(otp,/^\d{6}$/);
  const session=await call('/auth/email/verify',{body:{email,otp}});
  return {...session,email,otp};
}
async function signIn(prefix,role) {
  const session=await verifyEmail(prefix+'-'+tag+'@gmail.com');
  if(role) await prisma.user.update({where:{id:session.user.id},data:{role}});
  return session;
}
function authenticatorCode(step=Math.floor(Date.now()/30000)) {
  const counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest=createHmac('sha1',adminTotpKey).update(counter).digest();
  return String((digest.readUInt32BE(digest.at(-1)&15)&0x7fffffff)%1000000).padStart(6,'0');
}
async function signInAdmin() {
  await prisma.user.create({data:{loginEmail:adminEmail,role:'ADMIN',sessionVersion:1}});
  const {mfaChallenge,token}=await verifyEmail(adminEmail);
  assert.equal(token,undefined);
  assert.equal(typeof mfaChallenge,'string');
  const code=authenticatorCode();
  await call('/auth/admin/mfa',{expected:401,body:{challenge:mfaChallenge,code:code==='000000'?'000001':'000000'}});
  const session=await call('/auth/admin/mfa',{body:{challenge:mfaChallenge,code}});
  assert.equal(session.user.role,'ADMIN');
  return session;
}
const hmac=(value,secret)=>createHmac('sha256',secret).update(value).digest('hex');
try {
  assert.equal((await call('/health',{method:'GET'})).ok,true);
  const { items,total }=await call('/products?limit=500',{method:'GET'});
  assert.equal(total,400);
  const usable=items.filter(item=>item.stock>3 && item.price>50);
  const [p1,p2,p3,p4]=usable;
  const customer=await signIn('customer');
  const admin=await signInAdmin();
  const rider=await signIn('rider','DELIVERY_PARTNER');
  const sellers=await Promise.all([signIn('vendorone','SELLER'),signIn('vendortwo','SELLER')]);
  await call('/auth/email/verify',{body:{email:customer.email,otp:customer.otp},expected:400});
  await call('/auth/email/request',{body:{email:customer.email},expected:429});
  const credential=audience=>jwt.sign({email:customer.email,email_verified:true,name:'FreshNest QA'},privateKey,{
    algorithm:'RS256',keyid:key.kid,audience,issuer:'https://accounts.google.com',subject:'qa-'+tag,expiresIn:'5m'
  });
  await call('/auth/google',{body:{credential:credential('incorrect')},expected:401});
  const google=await call('/auth/google',{body:{credential:credential(googleClient)}});
  assert.equal(google.user.id,customer.user.id);
  const adminCredential=jwt.sign({email:adminEmail,email_verified:true},privateKey,{
    algorithm:'RS256',keyid:key.kid,audience:googleClient,issuer:'https://accounts.google.com',subject:'qa-admin-'+tag,expiresIn:'5m'
  });
  const browser={'X-FreshNest-Client':'browser','Sec-Fetch-Site':'same-origin'};
  const adminGoogle=await call('/auth/google',{body:{credential:adminCredential},headers:browser});
  assert.ok(adminGoogle.mfaChallenge);
  assert.equal(adminGoogle.token,undefined);
  const factor=await fetch(base+'/auth/admin/mfa',{method:'POST',headers:{...browser,'Content-Type':'application/json'},
    body:JSON.stringify({challenge:adminGoogle.mfaChallenge,code:authenticatorCode(Math.floor(Date.now()/30000)+1)})});
  assert.equal(factor.status,200);
  assert.equal((await factor.json()).token,undefined);
  const cookie=factor.headers.get('set-cookie');
  assert.match(cookie,/Path=\/api;.*HttpOnly; Secure; SameSite=Lax/i);
  assert.equal((await call('/auth/me',{method:'GET',headers:{...browser,Cookie:cookie.split(';')[0]}})).user.role,'ADMIN');

  await call('/admin/delivery-zones/600001',{method:'PUT',token:customer.token,expected:403,body:{}});
  await call('/admin/delivery-zones/600001',{method:'PUT',token:admin.token,body:{area:'QA delivery zone',eta:20,deliveryFee:35,serviceable:true}});
  await call('/delivery/availability',{method:'PUT',token:rider.token,body:{available:true}});
  for (const [index,seller] of sellers.entries()) {
    await prisma.seller.create({data:{userId:seller.user.id,storeName:'QA Seller '+index,approved:true}});
    const row=await call('/seller/stores',{token:seller.token,expected:201,body:{name:'QA Store '+index,address:'Test pickup address',
      pins:['600001'],minOrder:0,latitude:null,longitude:null,radiusKm:null}});
    seller.store=row;
    await call('/admin/stores/'+row.id,{method:'PATCH',token:admin.token,body:{active:true,commissionBps:1000}});
    await call('/seller/stores/'+row.id+'/listings/'+[p1,p2][index].id,{method:'PUT',token:seller.token,body:{price:85+index,stock:5,active:true}});
  }
  await call('/seller/stores/'+sellers[1].store.id+'/listings/'+p1.id,{method:'PUT',token:sellers[0].token,expected:404,body:{price:1,stock:10,active:true}});
  const token=customer.token;
  const campaign='QA'+tag.toUpperCase();
  await call('/admin/coupons/'+campaign,{method:'PUT',token:admin.token,body:{
    type:'FLAT',value:15,minOrder:150,maxDiscount:null,usageLimit:10,startsAt:null,expiresAt:null,active:true
  }});
  const config=await call('/config',{method:'GET'});
  assert.ok(config.coupons.some(c=>c.code===campaign));
  await prisma.inventory.update({where:{productId:p4.id},data:{quantity:0}});
  await call('/products/'+p4.id+'/stock-watch',{method:'PUT',token});
  await call('/admin/products/'+p4.id+'/inventory',{method:'PATCH',token:admin.token,body:{quantity:8}});
  assert.ok((await call('/notifications',{token,method:'GET'})).some(row=>row.title==='Back in stock'));
  assert.ok((await call('/admin/overview',{token:admin.token,method:'GET'})).stores>=2);
  const merge={mergeId:randomUUID(),items:[{productId:p1.id,quantity:2},{productId:p2.id,quantity:1}]};
  await Promise.all([call('/cart/merge',{token,body:merge}),call('/cart/merge',{token,body:merge})]);
  const cart=await call('/cart',{token,method:'GET'});
  assert.equal(cart.items.find(item=>item.productId===p1.id).quantity,2);
  const address=await call('/addresses',{token,expected:201,body:{line1:'QA customer address',city:'Chennai',state:'Tamil Nadu',pin:'600001'}});
  const quote=await call('/checkout/quote',{token,body:{addressId:address.id}});
  assert.equal(quote.stores.length,2);
  assert.equal(quote.totals.subtotal,256);
  assert.equal(quote.totals.deliveryFee,35);
  assert.equal((await call('/checkout/quote',{token,body:{addressId:address.id,couponCode:campaign}})).totals.discount,15);
  await call('/orders',{token,expected:409,body:{addressId:address.id,expectedTotal:1,idempotencyKey:randomUUID()}});
  const cod=await call('/orders',{token,expected:201,body:{addressId:address.id,expectedTotal:quote.totals.total,idempotencyKey:randomUUID()}});
  for (const seller of sellers) {
    const orders=await call('/seller/fulfilment',{token:seller.token,method:'GET'});
    assert.equal(orders.length,1);
    for (const status of ['ACCEPTED','PICKING','PACKED']) await call('/seller/fulfilment/'+orders[0].id,{token:seller.token,method:'PATCH',body:{status}});
  }
  for (const status of ['CONFIRMED','PROCESSING','PACKED']) await call('/admin/orders/'+cod.id+'/status',{token:admin.token,method:'PATCH',body:{status}});
  const [assignment]=await call('/delivery/assignments',{token:rider.token,method:'GET'});
  assert.equal(assignment.order.id,cod.id);
  for(const status of ['ACCEPTED','PICKED_UP','OUT_FOR_DELIVERY']) await call('/delivery/assignments/'+assignment.id+'/status',{token:rider.token,method:'PATCH',body:{status}});
  await call('/orders/'+cod.orderNumber+'/delivery-code',{token:rider.token,expected:404});
  const {code}=await call('/orders/'+cod.orderNumber+'/delivery-code',{token});
  await call('/delivery/assignments/'+assignment.id+'/confirm',{token:rider.token,expected:400,body:{code:code==='000000'?'000001':'000000'}});
  assert.equal((await call('/delivery/assignments/'+assignment.id+'/confirm',{token:rider.token,body:{code}})).status,'DELIVERED');
  assert.ok((await call('/notifications',{token,method:'GET'})).length>=4);
  const [settlement]=await call('/admin/store-orders',{token:admin.token,method:'GET'});
  assert.ok((await call('/admin/store-orders/'+settlement.id+'/settlement',{token:admin.token,body:{reference:'QA-VERIFIED-'+tag}})).settledAt);

  process.env.ITEM_RETURN_WINDOW_DAYS='7';
  await call('/admin/products/'+p1.id,{token:admin.token,method:'PATCH',body:{returnable:true}});
  const eligible=await call('/orders/'+cod.id+'/returns/eligibility',{token,method:'GET'});
  const returnItem=eligible.items.find(row=>row.quantity===2);
  assert.ok(returnItem);
  const returnInput={orderItemId:returnItem.id,quantity:1,reason:'Damaged product'};
  await call('/orders/'+cod.id+'/returns',{token:rider.token,expected:404,body:returnInput});
  await call('/orders/'+cod.id+'/returns',{token,expected:409,body:{...returnInput,quantity:3}});
  const returned=await call('/orders/'+cod.id+'/returns',{token,expected:201,body:returnInput});
  await call('/orders/'+cod.id+'/returns',{token,expected:409,body:returnInput});
  const decide=(id,status,extra={})=>call('/admin/returns/'+id,{token:admin.token,method:'PATCH',...extra,body:{status,...extra.body}});
  await decide(returned.id,'APPROVED');
  await decide(returned.id,'PICKED_UP');
  await decide(returned.id,'RETURNED',{expected:409,body:{restock:true,note:'Damaged item'}});
  await decide(returned.id,'RETURNED',{body:{note:'Received damaged item'}});
  await decide(returned.id,'RETURNED',{expected:409});
  const codRefund=await prisma.refund.findUniqueOrThrow({where:{returnRequestId:returned.id}});
  assert.ok(codRefund.amount>0&&codRefund.amount<cod.total);
  const manual=(processing,expected=200)=>call('/admin/refunds/'+codRefund.id,{token:admin.token,method:'PATCH',
    expected,body:{reference:'Verified COD receipt '+tag,processing}});
  assert.equal((await manual(true)).status,'PROCESSING');
  assert.equal((await manual(false)).status,'REFUNDED');
  await manual(false,409);
  assert.equal((await prisma.returnRequest.findUnique({where:{id:returned.id}})).status,'REFUNDED');
  const rejected=await call('/orders/'+cod.id+'/returns',{token,expected:201,body:returnInput});
  await decide(rejected.id,'REJECTED',{body:{note:'Fixture decision'}});

  await call('/cart/items/'+p3.id,{token,method:'PUT',body:{quantity:1}});
  const online=await call('/orders',{token,expected:201,body:{addressId:address.id,paymentMethod:'RAZORPAY',idempotencyKey:randomUUID()}});
  const gateway=await call('/orders/'+online.orderNumber+'/razorpay',{token});
  assert.equal(gateway.amount,online.total*100);
  const invalid={razorpay_order_id:gateway.orderId,razorpay_payment_id:'pay_fixture',razorpay_signature:'0'.repeat(64)};
  await call('/orders/'+online.orderNumber+'/razorpay/verify',{token,expected:400,body:invalid});
  assert.equal((await call('/orders/'+online.orderNumber+'/razorpay/reconcile',{token})).status,'PAID');
  const amount=Math.min(20,online.total);
  const refund=await call('/admin/orders/'+online.id+'/refund-request',{token:admin.token,expected:201,body:{amount,reason:'QA partial refund',requestKey:randomUUID()}});
  loseRefundResponse=true;
  await call('/admin/refunds/'+refund.id+'/razorpay',{token:admin.token,expected:503});
  loseRefundResponse=false;
  const initiated=await call('/admin/refunds/'+refund.id+'/razorpay',{token:admin.token});
  assert.equal(initiated.status,'PROCESSING');
  assert.equal(refundPosts,1);
  refundProcessed=true;
  const body=JSON.stringify({event:'refund.processed',payload:{refund:{entity:gatewayRefund}}});
  await call('/webhooks/razorpay',{body,expected:400,headers:{'x-razorpay-signature':'0'.repeat(64)}});
  for(let i=0;i<2;i++)await call('/webhooks/razorpay',{body,headers:{'x-razorpay-signature':hmac(body,process.env.RAZORPAY_WEBHOOK_SECRET)}});
  const order=await call('/orders/'+online.orderNumber,{token,method:'GET'});
  assert.equal(order.refunds[0].status,'REFUNDED');
  assert.equal(order.paymentStatus,'PAID');
  const requested=await call('/orders/'+online.id+'/cancellation-request',{token,expected:202});
  assert.ok(requested.cancellationRequestedAt);
  assert.equal(requested.status,'PENDING');
  await call('/orders/'+online.id+'/cancellation-request',{token,expected:202});
  await call('/orders/'+online.orderNumber+'/razorpay',{token,expected:409});
  await call('/orders/'+online.id+'/cancel',{token,expected:409});
  const queued=await prisma.refund.findUniqueOrThrow({where:{cancellationOrderId:online.id}});
  assert.equal(queued.amount,online.total-amount);
  await call('/admin/refunds/'+queued.id+'/razorpay',{token:admin.token});
  const {reconcilePendingPayments}=await import('../src/razorpay.js');
  await reconcilePendingPayments();
  const cancelled=await call('/orders/'+online.id,{token,method:'GET'});
  assert.equal(cancelled.status,'CANCELLED');
  assert.equal(cancelled.paymentStatus,'REFUNDED');
  assert.equal(await prisma.paymentResolution.count({where:{orderId:online.id,outcome:'REFUNDED_RELEASE'}}),1);
  await call('/orders/'+online.id+'/cancellation-request',{token});
  assert.equal(await prisma.paymentResolution.count({where:{orderId:online.id,outcome:'REFUNDED_RELEASE'}}),1);

  activePaymentId='pay_pending';
  captureAvailable=false;
  await call('/cart/items/'+p3.id,{token,method:'PUT',body:{quantity:1}});
  const pending=await call('/orders',{token,expected:201,body:{addressId:address.id,paymentMethod:'RAZORPAY',idempotencyKey:randomUUID()}});
  await call('/orders/'+pending.orderNumber+'/razorpay',{token});
  await call('/orders/'+pending.id+'/cancellation-request',{token,expected:202});
  assert.equal((await call('/orders/'+pending.orderNumber+'/razorpay/reconcile',{token})).status,'PENDING');
  assert.equal(await prisma.refund.count({where:{cancellationOrderId:pending.id}}),0);
  captureAvailable=true;
  await Promise.all([
    call('/orders/'+pending.orderNumber+'/razorpay/reconcile',{token}),
    call('/orders/'+pending.id+'/cancellation-request',{token,expected:202})
  ]);
  const pendingRefund=await prisma.refund.findUniqueOrThrow({where:{cancellationOrderId:pending.id}});
  assert.equal(pendingRefund.amount,pending.total);
  refundProcessed=false;
  await call('/admin/refunds/'+pendingRefund.id+'/razorpay',{token:admin.token});
  gatewayRefund.status='failed';
  for(const event of ['refund.failed','refund.processed']){
    const body=JSON.stringify({event,payload:{refund:{entity:gatewayRefund}}});
    await call('/webhooks/razorpay',{body,headers:{'x-razorpay-signature':hmac(body,process.env.RAZORPAY_WEBHOOK_SECRET)}});
  }
  assert.equal((await prisma.refund.findUniqueOrThrow({where:{id:pendingRefund.id}})).status,'FAILED');
  assert.equal((await call('/orders/'+pending.id,{token,method:'GET'})).status,'PENDING');
  const retryPath='/admin/refunds/'+pendingRefund.id+'/retry';
  const retry=await call(retryPath,{token:admin.token,expected:201});
  assert.equal(retry.amount,pending.total);
  assert.equal(retry.status,'REQUESTED');
  assert.equal((await call(retryPath,{token:admin.token,expected:201})).id,retry.id);
  for(const [name,status] of [['customer','CUSTOMER'],['admin','ADMIN']]){
    const signed=name==='admin'?admin:customer;
    const expired=jwt.sign({sub:signed.user.id,role:status,version:0},process.env.JWT_SECRET,{expiresIn:-1});
    await call('/auth/me',{token:expired,method:'GET',expected:401});
  }

  await call('/auth/logout',{token});
  await call('/auth/me',{token,method:'GET',expected:401});
  const another=await call('/auth/google',{body:{credential:credential(googleClient)}});
  await call('/auth/logout-all',{token:another.token});
  await call('/auth/me',{token:google.token,method:'GET',expected:401});
  console.log('PASS: authentication, commerce, item returns, COD refunds, Razorpay refunds and webhooks, and verified cancellation.');
} finally {
  await new Promise(resolve=>server.close(resolve));
  await prisma.$disconnect();
  globalThis.fetch=nativeFetch;
}
