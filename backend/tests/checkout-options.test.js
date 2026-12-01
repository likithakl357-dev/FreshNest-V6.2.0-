import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { gstBilling, deliveryOrderView, resolveCheckoutOptions } from '../src/checkoutOptions.js';

const billing={gstin:'33ABCDE1234F1Z9',name:'FreshNest QA',address:'Fixture billing address'};
test('checkout options validate billing fields and redact billing for delivery assignments',()=>{
  assert.deepEqual(gstBilling.parse(billing),billing);
  assert.equal(gstBilling.safeParse({...billing,gstin:'INVALID'}).success,false);
  assert.throws(()=>resolveCheckoutOptions({bagFee:null,gstin:false},{bag:true}),{status:409});
  assert.throws(()=>resolveCheckoutOptions({bagFee:10,gstin:false},{billing}),{status:409});
  const details=resolveCheckoutOptions({bagFee:10,gstin:true},{bag:true,billing});
  assert.deepEqual(details,{bagFee:10,billing});
  assert.deepEqual(deliveryOrderView({checkoutDetails:details}),{checkoutDetails:{bagFee:10}});
});

test('staging server quotes bag fee and records billing once', {skip:process.env.FRESHNEST_V3_DB_QA!=='true'}, async()=>{
  const url=new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname,'127.0.0.1');
  assert.match(url.pathname,/^\/freshnest_v3_qa_/);
  const [{app},{prisma}]=await Promise.all([import('../src/app.js'),import('../src/db.js')]);
  const server=app.listen(0,'127.0.0.1');
  await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  const root='http://127.0.0.1:'+server.address().port+'/api';
  async function request(path, {method='GET',token,body,status=200}={}){
    const res=await fetch(root+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await res.json();
    assert.equal(res.status,status,path+' '+(data.error||''));
    return data;
  }
  try {
    const [customer,admin]=await Promise.all([
      prisma.user.create({data:{email:'v3-shopper@example.test',name:'QA Shopper',role:'CUSTOMER'}}),
      prisma.user.create({data:{email:process.env.ADMIN_EMAIL,loginEmail:process.env.ADMIN_EMAIL,name:'QA Admin',role:'ADMIN'}})
    ]);
    const tokenFor=user=>jwt.sign({sub:user.id,version:user.sessionVersion,...(user.role==='ADMIN'?{adminMfaAt:Math.floor(Date.now()/1000)}:{})},process.env.JWT_SECRET,{expiresIn:'5m'});
    const token=tokenFor(customer),adminToken=tokenFor(admin);
    const oldCustomer=jwt.sign({sub:admin.id,role:'CUSTOMER',version:admin.sessionVersion-1},process.env.JWT_SECRET,{expiresIn:'5m'});
    const missingMfa=jwt.sign({sub:admin.id,version:admin.sessionVersion},process.env.JWT_SECRET,{expiresIn:'5m'});
    const staleMfa=jwt.sign({sub:admin.id,version:admin.sessionVersion,adminMfaAt:Math.floor(Date.now()/1000)-901},process.env.JWT_SECRET,{expiresIn:'5m'});
    await request('/admin/overview',{token:oldCustomer,status:401});
    await request('/admin/overview',{token:missingMfa,status:401});
    await request('/admin/checkout-options',{method:'PUT',token:staleMfa,body:{bagFee:7,gstin:true},status:403});
    const now = Math.floor(Date.now()/30000);
    const counter=Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(now));
    const hmac=createHmac('sha1','12345678901234567890').update(counter).digest();
    const code=String((hmac.readUInt32BE(hmac.at(-1)&15)&0x7fffffff)%1000000).padStart(6,'0');
    process.env.ADMIN_TOTP_SECRET='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const challenge=jwt.sign({sub:admin.id,version:admin.sessionVersion,browser:false},
      process.env.JWT_SECRET,{audience:'freshnest-admin-mfa',expiresIn:'3m'});
    await request('/admin/overview',{token:challenge,status:401});
    const mfa=await request('/auth/admin/mfa',{method:'POST',body:{challenge,code}});
    assert.equal(mfa.user.id,admin.id);
    await request('/auth/admin/mfa',{method:'POST',body:{challenge,code},status:401});
    const options={bagFee:7,gstin:true};
    await request('/admin/checkout-options',{method:'PUT',token,body:options,status:403});
    await request('/admin/checkout-options',{method:'PUT',token:adminToken,body:options});
    assert.deepEqual((await request('/config')).checkoutOptions,options);
    const address=await request('/addresses',{method:'POST',token,status:201,body:{label:'QA',line1:'14 Sample Street',city:'Chennai',state:'Tamil Nadu',pin:'600020'}});
    const {items}=await request('/products?limit=500');
    const candidate=items.find(row=>row.stock>=8&&Math.round(row.price*(100-row.discount)/100)>=50);
    assert.ok(candidate);
    await request('/cart/items/'+candidate.id,{method:'PUT',token,body:{quantity:1}});
    const base={addressId:address.id};
    const standard=await request('/checkout/quote',{method:'POST',token,body:base});
    const quote=await request('/checkout/quote',{method:'POST',token,body:{...base,bag:true,bagFee:999}});
    assert.equal(quote.totals.total-standard.totals.total,7);
    assert.equal(quote.totals.bagFee,7);
    const orderBody={...base,bag:true,billing,paymentMethod:'COD',expectedTotal:quote.totals.total,idempotencyKey:randomUUID()};
    const order=await request('/orders',{method:'POST',token,body:orderBody,status:201});
    assert.equal(order.checkoutDetails.bagFee,7);
    assert.deepEqual(order.checkoutDetails.billing,billing);
    const retry=await request('/orders',{method:'POST',token,body:orderBody,status:201});
    assert.equal(retry.id,order.id);
    assert.equal(await prisma.order.count({where:{userId:customer.id}}),1);
    const listId=randomUUID();
    const listBody={name:'Weekly groceries',text:'Milk 1 L\nRice 1 kg'};
    await request('/shopping-lists/'+listId,{method:'PUT',token,body:listBody});
    assert.equal((await request('/shopping-lists',{token}))[0].text,listBody.text);
    assert.deepEqual(await request('/shopping-lists',{token:adminToken}),[]);
    await request('/shopping-lists/'+listId,{method:'DELETE',token:adminToken});
    assert.equal((await request('/shopping-lists',{token})).length,1);
    await prisma.order.update({where:{id:order.id},data:{status:'DELIVERED'}});
    const issue={itemId:order.items[0].id,kind:'Missing item',message:'QA sample issue'};
    await request('/orders/'+order.orderNumber+'/issues',{method:'POST',token:adminToken,body:issue,status:404});
    const ticket=await request('/orders/'+order.orderNumber+'/issues',{method:'POST',token,body:issue,status:201});
    assert.equal(ticket.userId,customer.id);
    assert.ok(ticket.subject.includes(order.orderNumber));
    const {incrementCounter}=await import('../src/securityLimits.js');
    const counts=await Promise.all(Array.from({length:5},()=>incrementCounter('test-counter',60000)));
    assert.deepEqual(counts.map(row=>row.totalHits).sort((a,b)=>a-b),[1,2,3,4,5]);

    process.env.RAZORPAY_KEY_ID='rzp_test_fixture';
    process.env.RAZORPAY_KEY_SECRET=randomUUID();
    process.env.RAZORPAY_NEW_PAYMENTS_ENABLED='false';
    assert.equal((await request('/config')).onlinePayments,false);
    await request('/orders',{method:'POST',token,body:{...base,paymentMethod:'RAZORPAY'},status:503});
    await request('/cart/items/'+candidate.id,{method:'PUT',token,body:{quantity:1}});
    const disabledCod=await request('/orders',{method:'POST',token,body:base,status:201});
    await request('/orders/'+disabledCod.id+'/cancel',{method:'POST',token});
    process.env.RAZORPAY_NEW_PAYMENTS_ENABLED='true';
    assert.equal((await request('/config')).onlinePayments,true);

    await request('/cart/items/'+candidate.id,{method:'PUT',token,body:{quantity:1}});
    const unpaid=await request('/orders',{method:'POST',token,body:{...base,paymentMethod:'RAZORPAY',idempotencyKey:randomUUID()},status:201});
    const payment=await prisma.payment.findFirstOrThrow({where:{orderId:unpaid.id}});
    await prisma.payment.update({where:{id:payment.id},data:{reservationExpiresAt:new Date(0)}});
    const {expirePaymentReservations}=await import('../src/razorpay.js');
    await Promise.all([expirePaymentReservations(),expirePaymentReservations()]);
    await expirePaymentReservations();
    assert.equal((await prisma.order.findUniqueOrThrow({where:{id:unpaid.id}})).status,'CANCELLED');
    assert.equal(await prisma.orderStatusHistory.count({where:{orderId:unpaid.id,status:'CANCELLED'}}),1);
    assert.equal(await prisma.paymentResolution.count({where:{orderId:unpaid.id,outcome:'UNINITIALIZED_RELEASE'}}),1);
    const orderOnline=async()=>{
      await request('/cart/items/'+candidate.id,{method:'PUT',token,body:{quantity:1}});
      return request('/orders',{method:'POST',token,body:{...base,paymentMethod:'RAZORPAY',idempotencyKey:randomUUID()},status:201});
    };
    const legacy=await orderOnline();
    await prisma.payment.updateMany({where:{orderId:legacy.id},data:{reservationTracked:false,reservationExpiresAt:null}});
    const legacyCancel=await request('/orders/'+legacy.id+'/cancel',{method:'POST',token,status:409});
    assert.match(legacyCancel.error,/verified resolution/);
    await request('/admin/orders/'+legacy.id+'/status',{method:'PATCH',token:mfa.token,body:{status:'CANCELLED'},status:409});


    await request('/cart/items/'+candidate.id,{method:'PUT',token,body:{quantity:1}});
    const uncertain=await request('/orders',{method:'POST',token,body:{...base,paymentMethod:'RAZORPAY',idempotencyKey:randomUUID()},status:201});
    await prisma.payment.updateMany({where:{orderId:uncertain.id},data:{reservationExpiresAt:new Date(0),initClaimedAt:new Date(0)}});
    await expirePaymentReservations();
    assert.equal((await prisma.order.findUniqueOrThrow({where:{id:uncertain.id}})).status,'PENDING');
    assert.ok((await request('/admin/payment-review',{token:mfa.token})).some(row=>row.order.orderNumber===uncertain.orderNumber));
    await request('/admin/checkout-options',{method:'PUT',body:options,status:401});
    await request('/ADMIN/checkout-options',{method:'PUT',token:staleMfa,body:options,status:403});
    await request('/admin/checkout-options',{method:'PUT',token:staleMfa,body:options,status:403});

    const keys=Array.from({length:48},()=>randomUUID());
    await prisma.shoppingList.createMany({data:keys.map(id=>({id,userId:customer.id,...listBody}))});
    const ids=[randomUUID(),randomUUID()];
    const createList=id=>fetch(root+'/shopping-lists/'+id,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(listBody)});
    const writes=await Promise.all(ids.map(createList));
    assert.deepEqual(writes.map(res=>res.status).sort(),[200,409]);
    assert.equal(await prisma.shoppingList.count({where:{userId:customer.id}}),50);
    await request('/shopping-lists/'+keys[0],{method:'PUT',token,body:{...listBody,name:'Revised list'}});

    const realFetch=globalThis.fetch;
    const gateway={id:'order_Fixture',receipt:uncertain.orderNumber,amount:uncertain.total*100,currency:'INR'};
    let fullyRefunded=false;
    let processed=false;
    let gatewayCreates=0;
    let secondGateway;
    const capture={id:'pay_Fixture',order_id:gateway.id,amount:gateway.amount,currency:'INR',status:'captured'};
    process.env.RAZORPAY_WEBHOOK_SECRET=randomUUID();
    const body=JSON.stringify({event:'payment.captured',payload:{payment:{entity:capture}}});
    const signature=createHmac('sha256',process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex');
    const deliver=()=>fetch(root+'/webhooks/razorpay',{method:'POST',body,headers:{'Content-Type':'application/json','X-Razorpay-Signature':signature}});
    try{
      globalThis.fetch=(url,opts)=>{
        const uri=new URL(url);
        if(uri.hostname!=='api.razorpay.com')return realFetch(url,opts);
        if(uri.pathname==='/v1/orders'&&opts?.method==='POST'){
          gatewayCreates++;
          if(gatewayCreates===1)throw Error('Synthetic network interruption');
          const create=JSON.parse(opts.body);
          secondGateway={id:'order_Second',receipt:create.receipt,amount:create.amount,currency:'INR',status:'created'};
          return Promise.resolve(Response.json(secondGateway));
        }
        if(uri.pathname==='/v1/orders'){
          const receipt=uri.searchParams.get('receipt');
          return Promise.resolve(Response.json({items:receipt===uncertain.orderNumber?[{...gateway,status:'paid',amount_paid:gateway.amount}]:
            receipt===secondGateway?.receipt?[secondGateway]:[]}));
        }
        if(uri.pathname==='/v1/orders/'+gateway.id+'/payments')return Promise.resolve(Response.json({items:[capture]}));
        if(uri.pathname==='/v1/payments/'+capture.id)return Promise.resolve(Response.json(fullyRefunded?
          {...capture,status:'refunded',refund_status:'full',amount_refunded:capture.amount}:capture));
        if(uri.pathname==='/v1/payments/'+capture.id+'/refunds')return Promise.resolve(Response.json({items:[{
          id:'rfnd_Fixture',payment_id:capture.id,currency:'INR',amount:capture.amount,status:processed?'processed':'pending'
        }]}));
        throw Error('Unexpected payment test fixture route');
      };
      process.env.RAZORPAY_NEW_PAYMENTS_ENABLED='false';
      const redelivery=await Promise.all([deliver(),deliver()]);
      assert.deepEqual(redelivery.map(response=>response.status),[202,202]);
      assert.equal(await prisma.verifiedWebhook.count({where:{state:'DEFERRED'}}),1);
      const {reconcilePendingPayments}=await import('../src/razorpay.js');
      await Promise.all([
        reconcilePendingPayments(new Date(Date.now()+360000)),
        request('/orders/'+uncertain.id+'/cancel',{method:'POST',token,status:409})
      ]);
      assert.equal((await deliver()).status,200);
      assert.equal((await prisma.order.findUniqueOrThrow({where:{id:uncertain.id}})).paymentStatus,'PAID');
      assert.equal(await prisma.verifiedWebhook.count({where:{state:'COMPLETED'}}),1);
      const resolution='/admin/orders/'+uncertain.id+'/payment-resolution';
      await request(resolution,{method:'POST',token,body:{paymentId:capture.id},status:403});
      await request(resolution,{method:'POST',token:mfa.token,body:{paymentId:capture.id},status:409});
      fullyRefunded=true;
      await request(resolution,{method:'POST',token:mfa.token,body:{paymentId:capture.id},status:409});
      processed=true;
      const settled=await Promise.all([1,2].map(()=>request(resolution,{method:'POST',token:mfa.token,body:{paymentId:capture.id}})));
      assert.ok(settled.every(row=>row.status==='CANCELLED'&&row.paymentStatus==='REFUNDED'));
      assert.equal(await prisma.paymentResolution.count({where:{orderId:uncertain.id,outcome:'REFUNDED_RELEASE'}}),1);
      assert.equal(await prisma.stockMovement.count({where:{reference:uncertain.id,reason:'ORDER_CANCELLED'}})+
        await prisma.storeStockEvent.count({where:{reference:uncertain.id,reason:'ORDER_CANCELLED'}}),1);
      assert.equal((await deliver()).status,200);
      assert.equal((await prisma.order.findUniqueOrThrow({where:{id:uncertain.id}})).paymentStatus,'REFUNDED');

      await request('/orders/'+legacy.orderNumber+'/razorpay/reconcile',{method:'POST',token});
      process.env.RAZORPAY_NEW_PAYMENTS_ENABLED='true';
      const failed=await orderOnline();
      await request('/orders/'+failed.orderNumber+'/razorpay',{method:'POST',token,status:503});
      await request('/orders/'+failed.orderNumber+'/razorpay',{method:'POST',token,status:409});
      assert.equal(gatewayCreates,1);
      const expires=await orderOnline();
      await request('/cart/items/'+candidate.id,{method:'PUT',token,body:{quantity:1}});
      await request('/orders',{method:'POST',token,body:{...base,paymentMethod:'RAZORPAY'},status:409});
      await prisma.payment.updateMany({where:{orderId:expires.id},data:{reservationExpiresAt:new Date(0)}});
      const lost=await orderOnline();
      assert.equal((await prisma.order.findUniqueOrThrow({where:{id:expires.id}})).status,'CANCELLED');
      await prisma.$executeRawUnsafe(`CREATE FUNCTION reject_fixture_order() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW."checkoutOrderId" = 'order_Second' THEN RAISE EXCEPTION 'fixture save interruption'; END IF; RETURN NEW; END; $$`);
      await prisma.$executeRawUnsafe('CREATE TRIGGER reject_fixture_order BEFORE UPDATE ON "Payment" FOR EACH ROW EXECUTE FUNCTION reject_fixture_order()');
      try{
        const responses=await Promise.all([1,2].map(()=>fetch(root+'/orders/'+lost.orderNumber+'/razorpay',{method:'POST',headers:{Authorization:'Bearer '+token}})));
        assert.deepEqual(responses.map(response=>response.status).sort(),[409,500]);
        assert.equal(gatewayCreates,2);
      }finally{
        await prisma.$executeRawUnsafe('DROP TRIGGER reject_fixture_order ON "Payment"');
        await prisma.$executeRawUnsafe('DROP FUNCTION reject_fixture_order()');
      }
      await prisma.payment.updateMany({where:{orderId:lost.id},data:{initClaimedAt:new Date(0)}});
      process.env.RAZORPAY_NEW_PAYMENTS_ENABLED='false';
      const recovered=await request('/orders/'+lost.orderNumber+'/razorpay',{method:'POST',token});
      assert.equal(recovered.orderId,'order_Second');
      assert.equal(gatewayCreates,2);
      await request('/orders/'+lost.id+'/cancel',{method:'POST',token,status:409});

    }finally{globalThis.fetch=realFetch;}


  }finally{
    await new Promise(resolve=>server.close(resolve));
    await prisma.$disconnect();
  }
});
