import {issueCards,voidCards} from './engagement.js';
import {moveWallet} from './wallet.js';
import { partnerAssignment } from './deliveryPrivacy.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { prisma } from './db.js';
import { auth, roles } from './middleware/auth.js';
import { sendStockNotices } from './stockWatch.js';
import { assignAvailablePartner } from './dispatch.js';
import { publishNotification } from './notifications.js';
import { asyncHandler, publicProduct } from './utils/http.js';
export const fail=(status,message)=>Object.assign(new Error(message),{status});
const parse=(schema,data)=>{const r=schema.safeParse(data);if(!r.success)throw fail(400,r.error.issues.map(x=>x.message).join('; '));return r.data;};
export async function serial(fn){for(let i=0;i<3;i++){try{return await prisma.$transaction(fn,{isolationLevel:'Serializable',maxWait:10000,timeout:20000});}catch(e){if(e.code!=='P2034'||i===2)throw e;}}}
const orderSteps={PENDING:['CONFIRMED','CANCELLED'],CONFIRMED:['PROCESSING','CANCELLED'],PROCESSING:['PACKED'],PACKED:['OUT_FOR_DELIVERY'],OUT_FOR_DELIVERY:['DELIVERED'],DELIVERED:[],CANCELLED:[],RETURNED:[]};
async function refund(tx,o){if(!['PAID','AUTHORIZED'].includes(o.paymentStatus))return o.paymentStatus==='PENDING'?'FAILED':o.paymentStatus;const demo=await tx.payment.findFirst({where:{orderId:o.id,provider:'DEMO'}});const allocated=(await tx.refund.aggregate({where:{orderId:o.id,status:{not:'FAILED'}},_sum:{amount:true}}))._sum.amount||0;const amount=Math.max(0,o.total-allocated);if(o.paymentMethod==='FRESHNEST_MONEY'){
    if(amount){await moveWallet(tx,{userId:o.userId,deltaPaise:BigInt(amount)*100n,reference:'cancel:'+o.id,kind:'REFUND',reason:'Order cancellation',orderId:o.id});
      await tx.refund.create({data:{orderId:o.id,cancellationOrderId:o.id,amount,status:'REFUNDED',reason:'Returned to FreshNest Money'}});}
    return 'REFUNDED';
  }if(amount)await tx.refund.create({data:{orderId:o.id,amount,status:demo?'REFUNDED':'REQUESTED'}});return demo?'REFUNDED':o.paymentStatus;}
export async function onlineCancellationResolution(tx,order){
  const payments=await tx.payment.findMany({where:{orderId:order.id,provider:'RAZORPAY'}});
  if(payments.length===1){
    const [payment]=payments;
    if(order.status==='PENDING'&&order.paymentStatus==='PENDING'&&payment.status==='PENDING'&&
       payment.reservationTracked&&payment.reservationExpiresAt&&!payment.initClaimedAt&&!payment.checkoutOrderId)
      return {outcome:'UNINITIALIZED_RELEASE',evidence:payment.id};
    if(order.paymentStatus==='REFUNDED'&&payment.status==='REFUNDED'&&payment.checkoutOrderId&&payment.providerReference){
      const verified=await tx.paymentResolution.findFirst({where:{orderId:order.id,outcome:'PROVIDER_FULL_REFUND',evidence:payment.providerReference}});
      if(verified)return {outcome:'REFUNDED_RELEASE',evidence:payment.providerReference};
    }
  }
  return null;
}
export async function queueCancellationRefund(tx, order) {
  if (!order.cancellationRequestedAt || order.cancellationReview==='AWAITING_REVIEW' || order.paymentStatus !== 'PAID') return;
  const existing = await tx.refund.findUnique({where:{cancellationOrderId:order.id}});
  if (existing) return;
  const { _sum } = await tx.refund.aggregate({where:{orderId:order.id,status:{not:'FAILED'}},_sum:{amount:true}});
  const amount = order.total - (_sum.amount || 0);
  if (amount > 0) await tx.refund.create({data:{orderId:order.id,amount,cancellationOrderId:order.id,reason:'Order cancellation'}});
}
async function recordReturnDecision(tx,id,input,actorId){
  const {status,note}=input;
  const request=await tx.returnRequest.findUnique({where:{id},include:{order:true}});
  if(!request)throw fail(404,'Return not found.');
  const next={REQUESTED:['APPROVED','REJECTED'],APPROVED:['PICKED_UP'],PICKED_UP:['RETURNED']};
  if(!next[request.status]?.includes(status))throw fail(409,'Invalid return transition.');
  const order=request.order;
  if(input.restock&&status!=='RETURNED')throw fail(400,'Record stock only after receipt and inspection.');
  if(status==='RETURNED'){
    await voidCards(tx,order.id);
    if(order.status!=='DELIVERED')throw fail(409,'Return receipt requires a delivered order.');
    const item=request.orderItemId?await tx.orderItem.findFirstOrThrow({where:{id:request.orderItemId,orderId:order.id}}):null;
    if(input.restock){
      if(!item||!note||!['Product not as described','Other'].includes(request.reason))
        throw fail(409,'This return is unavailable for restocking.');
      if(item.storeListingId){
        await tx.storeListing.update({where:{id:item.storeListingId},data:{stock:{increment:request.quantity}}});
        await tx.storeStockEvent.create({data:{listingId:item.storeListingId,delta:request.quantity,reason:'RETURN_INSPECTED',reference:id}});
      }else{
        await tx.inventory.update({where:{productId:item.productId},data:{quantity:{increment:request.quantity}}});
        await tx.stockMovement.create({data:{productId:item.productId,delta:request.quantity,reason:'RETURN_INSPECTED',reference:id}});
      }
    }
    if(order.paymentStatus==='PAID'&&['COD','RAZORPAY','FRESHNEST_MONEY'].includes(order.paymentMethod)){
      const refunds=await tx.refund.findMany({where:{orderId:order.id,status:{not:'FAILED'}}});
      let limit=order.total;
      if(item){
        const itemTotal=item.lineTotal-Math.ceil(order.discount*item.lineTotal/Math.max(order.subtotal,1));
        const itemRemaining=itemTotal-refunds.filter(row=>row.orderItemId===item.id).reduce((sum,row)=>sum+row.amount,0);
        limit=Math.min(itemRemaining,Math.floor(itemTotal*request.quantity/item.quantity));
      }
      const amount=Math.min(limit,order.total-refunds.reduce((sum,row)=>sum+row.amount,0));
      if(amount>0&&order.paymentMethod==='FRESHNEST_MONEY')await moveWallet(tx,{userId:order.userId,deltaPaise:BigInt(amount)*100n,reference:'return:'+request.id,kind:'REFUND',reason:'Return received',orderId:order.id});
      if(amount>0)await tx.refund.create({data:{orderId:order.id,...(order.paymentMethod==='FRESHNEST_MONEY'?{status:'REFUNDED'}:{}),orderItemId:request.orderItemId,
        amount,returnRequestId:request.id,reason:'Return received'}});
    }
    if(!request.orderItemId){
      await tx.order.update({where:{id:order.id},data:{status:'RETURNED'}});
      await tx.orderStatusHistory.create({data:{orderId:order.id,status:'RETURNED',note:'Return received'}});
    }
  }
  await tx.auditLog.create({data:{userId:actorId,action:'RETURN_'+status,entity:'ReturnRequest',entityId:id,metadata:{note:note||null,restocked:Boolean(input.restock)}}});
  return tx.returnRequest.update({where:{id},data:{status}});
}
async function recordCodRefund(tx,id,input,actorId){
  const row=await tx.refund.findUnique({where:{id},include:{order:true}});
  if(!row||row.order.paymentMethod!=='COD'||row.order.paymentStatus!=='PAID'||
      !['REQUESTED','PROCESSING'].includes(row.status))throw fail(409,'This COD refund is unavailable.');
  if(await tx.refund.findFirst({where:{id:{not:id},order:{paymentMethod:'COD'},providerReference:input.reference}}))
    throw fail(409,'This refund reference is already recorded.');
  const status=input.processing?'PROCESSING':'REFUNDED';
  const updated=await tx.refund.update({where:{id},data:{status,providerReference:input.reference}});
  await tx.auditLog.create({data:{userId:actorId,action:'COD_REFUND_'+status,entity:'Refund',entityId:id,
    metadata:{amount:row.amount,reference:input.reference}}});
  if(status==='REFUNDED'){
    if(row.returnRequestId)await tx.returnRequest.updateMany({where:{id:row.returnRequestId,status:'RETURNED'},data:{status:'REFUNDED'}});
    const {_sum}=await tx.refund.aggregate({where:{orderId:row.orderId,status:'REFUNDED'},_sum:{amount:true}});
    if(_sum.amount>=row.order.total){
      await tx.order.update({where:{id:row.orderId},data:{paymentStatus:'REFUNDED'}});
      await tx.payment.updateMany({where:{orderId:row.orderId},data:{status:'REFUNDED'}});
      await tx.returnRequest.updateMany({where:{orderId:row.orderId,orderItemId:null,status:'RETURNED'},data:{status:'REFUNDED'}});
    }
  }
  return updated;
}
export async function transitionOrder(tx,id,status,note,actorId=null){const o=await tx.order.findUnique({where:{id},include:{items:true,deliveryAssignment:true}});if(!o)throw fail(404,'Order not found.');if(o.status===status)return o;let resolution;

if(o.cancellationRequestedAt&&status!=='CANCELLED')throw fail(409,'Resolve the cancellation request before advancing fulfillment.');
if(o.paymentMethod==='RAZORPAY'){
  if(status==='CANCELLED'){
    resolution=await onlineCancellationResolution(tx,o);
    if(!resolution)throw fail(409,'Online payment requires verified resolution before cancellation.');
  }
  else if(o.paymentStatus!=='PAID')throw fail(409,'Online payment must be verified before changing this order.');
}
if(o.cancellationReview==='AWAITING_REVIEW'&&status==='CANCELLED'&&!resolution)throw fail(409,'Review the customer cancellation request first.');
if(!orderSteps[o.status]?.includes(status))throw fail(409,`Cannot move ${o.status} to ${status}.`);let paymentStatus=o.paymentStatus;if(status==='PACKED'&& await tx.sellerOrder.count({where:{orderId:id,status:{not:'PACKED'}}}))throw fail(409,'All seller orders must be packed first.');if(status==='CANCELLED'){if(resolution)await tx.paymentResolution.create({data:{orderId:id,actorId,...resolution}});for(const i of o.items){if(i.storeListingId){await tx.storeListing.update({where:{id:i.storeListingId},data:{stock:{increment:i.quantity}}});await tx.storeStockEvent.create({data:{listingId:i.storeListingId,delta:i.quantity,reason:'ORDER_CANCELLED',reference:id}});continue;}await tx.inventory.update({where:{productId:i.productId},data:{quantity:{increment:i.quantity}}});await tx.stockMovement.create({data:{productId:i.productId,delta:i.quantity,reason:'ORDER_CANCELLED',reference:id}});}await tx.sellerOrder.updateMany({where:{orderId:id},data:{status:'CANCELLED'}});paymentStatus=await refund(tx,o);await tx.deliveryAssignment.updateMany({where:{orderId:id},data:{status:'CANCELLED'}});}if(status==='DELIVERED'&&!(await tx.deliveryProof.findUnique({where:{orderId:id}}))?.confirmedAt)throw fail(409,'Delivery confirmation is required.');if(status==='DELIVERED'&&o.paymentMethod==='COD')paymentStatus='PAID';if(paymentStatus!==o.paymentStatus)await tx.payment.updateMany({where:{orderId:id},data:{status:paymentStatus}});if(['OUT_FOR_DELIVERY','DELIVERED'].includes(status)&&o.deliveryAssignment)await tx.deliveryAssignment.update({where:{orderId:id},data:{status}});if(o.deliveryAssignment&&['DELIVERED','CANCELLED'].includes(status))await tx.deliveryLocation.deleteMany({where:{assignmentId:o.deliveryAssignment.id}});const row=await tx.order.update({where:{id},data:{status,paymentStatus}});if(status==='DELIVERED')await issueCards(tx,row);
if(status==='PACKED')await assignAvailablePartner(tx,row);await tx.orderStatusHistory.create({data:{orderId:id,status,note}});await publishNotification(tx,o.userId,'Order status updated',status.toLowerCase().replaceAll('_',' '),'/track/'+o.orderNumber);return row;}
const productInclude={brand:true,category:true,inventory:true,images:true};
const productInput=z.object({name:z.string().trim().min(2).max(150),brand:z.string().trim().min(1).max(100),category:z.string().trim().min(1).max(100),unit:z.string().trim().min(1).max(50),price:z.number().int().min(1).max(1000000),discount:z.number().int().min(0).max(90),gst:z.number().int().min(0).max(40),quantity:z.number().int().min(0).max(1000000)});
async function createProduct(tx,body,sellerId){const {brand,category,quantity,...data}=parse(productInput.extend({discount:productInput.shape.discount.default(0),gst:productInput.shape.gst.default(5),quantity:productInput.shape.quantity.default(0)}),body);const b=await tx.brand.upsert({where:{name:brand},update:{},create:{name:brand}});const c=await tx.category.upsert({where:{name:category},update:{},create:{name:category}});return tx.product.create({data:{...data,id:randomUUID(),brandId:b.id,categoryId:c.id,isActive:!sellerId,emoji:'🛒',inventory:{create:{quantity}},...(sellerId?{sellerProducts:{create:{sellerId,approved:false}}}:{})},include:productInclude});}
async function editProduct(tx,id,body,sellerId){const {brand,category,quantity,...data}=parse(productInput.partial().extend({isActive:z.boolean().optional(),returnable:z.boolean().optional()}),body);const current=await tx.product.findUnique({where:{id},include:{sellerProducts:true}});if(!current)throw fail(404,'Product not found.');if(sellerId){if(!current.sellerProducts.some(x=>x.sellerId===sellerId))throw fail(404,'Listing not found.');delete data.returnable;delete data.isActive;data.isActive=false;await tx.sellerProduct.updateMany({where:{productId:id,sellerId},data:{approved:false}});}else if(data.isActive&&current.sellerProducts.some(x=>!x.approved))throw fail(409,'Approve the seller listing first.');if(brand)data.brandId=(await tx.brand.upsert({where:{name:brand},update:{},create:{name:brand}})).id;if(category)data.categoryId=(await tx.category.upsert({where:{name:category},update:{},create:{name:category}})).id;if(quantity!==undefined)await stock(tx,id,quantity,'PRODUCT_EDIT');return tx.product.update({where:{id},data,include:productInclude});}
async function stock(tx,id,quantity,reason){const old=await tx.inventory.findUnique({where:{productId:id}});if(!old)throw fail(404,'Inventory not found.');if(quantity<old.reserved)throw fail(409,'Quantity cannot be below reserved stock.');const row=await tx.inventory.update({where:{productId:id},data:{quantity}});if(quantity!==old.quantity)await tx.stockMovement.create({data:{productId:id,delta:quantity-old.quantity,reason}});if(quantity>old.quantity)await sendStockNotices(tx,id);return row;}
const inventoryInput=z.object({quantity:z.number().int().min(0).max(1000000),reason:z.string().max(100).default('STOCK_ADJUSTMENT')});
async function sellerFor(userId,tx=prisma){const seller=await tx.seller.findUnique({where:{userId}});if(!seller?.approved)throw fail(403,'Seller account is awaiting approval.');return seller;}
export function registerOperations(app){const route=(method,path,role,fn)=>app[method]('/api'+path,auth,...(role?[roles(...role)]:[]),asyncHandler(fn));const A=['ADMIN'], S=['SELLER'], D=['DELIVERY_PARTNER'];
 const sellerDetails=z.object({
   legalName:z.string().trim().min(2).max(100),contact:z.string().regex(/^[6-9][0-9]{9}$/),position:z.string().trim().min(2).max(80),
   storeName:z.string().trim().min(2).max(120),businessType:z.string().trim().min(2).max(80),category:z.string().trim().min(2).max(120),
   address:z.string().trim().min(8).max(350),city:z.string().trim().min(2).max(100),pin:z.string().regex(/^[1-9][0-9]{5}$/),
   registration:z.string().trim().min(2).max(120),settlementContact:z.email().max(254),accepted:z.literal(true)
 }).strict();
 route('get','/seller/application',['CUSTOMER','SELLER'],async(req,res)=>res.json(await prisma.sellerApplication.findUnique({where:{userId:req.user.id}})));
 route('put','/seller/application',['CUSTOMER'],async(req,res)=>{
   const draftFields=z.object(Object.fromEntries(Object.keys(sellerDetails.shape).map(k=>[k,k==='accepted'?z.boolean().optional():z.string().max(350).optional()]))).strict();
   const {submit,details}=parse(z.object({submit:z.boolean(),details:draftFields}),req.body);
   if(submit)parse(sellerDetails,details);
   res.json(await serial(async tx=>{
     const userId=req.user.id,existing=await tx.sellerApplication.findUnique({where:{userId}});
     if(existing&&!['DRAFT','NEEDS_INFO'].includes(existing.status))throw fail(409,'Application is closed for editing.');
     const data={details,status:submit?'SUBMITTED':existing?.status||'DRAFT',...(submit?{submittedAt:new Date(),reviewNote:null}:{})};
     if(submit)await tx.seller.upsert({where:{userId},update:{storeName:details.storeName},create:{userId,storeName:details.storeName}});
     return tx.sellerApplication.upsert({where:{userId},update:data,create:{...data,userId}});
   }));
 });
 route('post','/seller/apply',['CUSTOMER','SELLER'],async(req,res)=>{throw fail(409,'Complete the application in the seller website workspace.');});
 route('get','/admin/seller-applications',A,async(req,res)=>res.json(await prisma.sellerApplication.findMany({where:{status:{not:'DRAFT'}},orderBy:{updatedAt:'desc'},take:200})));
 route('post','/admin/seller-applications/:id/review',A,async(req,res)=>{
   const {status,reason}=parse(z.object({status:z.enum(['NEEDS_INFO','REJECTED']),reason:z.string().trim().min(3).max(500)}),req.body);
   await serial(async tx=>{const result=await tx.sellerApplication.updateMany({where:{userId:req.params.id,status:'SUBMITTED'},data:{status,reviewNote:reason}});
     if(!result.count)throw fail(409,'Application is no longer pending.');
     await tx.auditLog.create({data:{userId:req.user.id,entity:'SellerApplication',entityId:req.params.id,action:status,metadata:{reason}}});
   });res.json({ok:true});
 });
 route('get','/seller/me',['CUSTOMER','SELLER'],async(req,res)=>res.json(await prisma.seller.findUnique({where:{userId:req.user.id},include:{settlements:true}})));
 route('get','/seller/products',S,async(req,res)=>{const s=await sellerFor(req.user.id);res.json(await prisma.sellerProduct.findMany({where:{sellerId:s.id},include:{product:{include:productInclude}}}));});
 route('post','/seller/products',S,async(req,res)=>res.status(201).json(await serial(async tx=>createProduct(tx,req.body,(await sellerFor(req.user.id,tx)).id))));
 route('patch','/seller/products/:id',S,async(req,res)=>res.json(await serial(async tx=>editProduct(tx,req.params.id,req.body,(await sellerFor(req.user.id,tx)).id))));
 route('patch','/seller/products/:id/inventory',S,async(req,res)=>{const v=parse(inventoryInput,req.body);res.json(await serial(async tx=>{const s=await sellerFor(req.user.id,tx);if(!await tx.sellerProduct.findFirst({where:{sellerId:s.id,productId:req.params.id}}))throw fail(404,'Listing not found.');return stock(tx,req.params.id,v.quantity,'SELLER_ADJUSTMENT');}));});
 route('delete','/seller/products/:id',S,async(req,res)=>{await serial(async tx=>{const s=await sellerFor(req.user.id,tx);if(!await tx.sellerProduct.findFirst({where:{sellerId:s.id,productId:req.params.id}}))throw fail(404,'Listing not found.');await tx.sellerProduct.updateMany({where:{sellerId:s.id,productId:req.params.id},data:{approved:false}});await tx.product.update({where:{id:req.params.id},data:{isActive:false}});});res.json({ok:true});});
 route('post','/admin/orders/:id/cancellation-review',A,async(req,res)=>{
  const {decision,reason}=parse(z.object({decision:z.enum(['APPROVED','REJECTED']),reason:z.string().trim().min(3).max(500)}),req.body);
  res.json(await serial(async tx=>{
   const order=await tx.order.findUnique({where:{id:req.params.id}});
   if(!order||!order.cancellationRequestedAt||order.cancellationReview!=='AWAITING_REVIEW')throw fail(409,'No cancellation is awaiting review.');
   if(!['PENDING','CONFIRMED'].includes(order.status))throw fail(409,'The order is no longer eligible.');
   const reviewed=await tx.order.update({where:{id:order.id},data:{cancellationReview:decision,...(decision==='REJECTED'?{cancellationRequestedAt:null}:{})}});
   await tx.auditLog.create({data:{userId:req.user.id,action:'CANCELLATION_'+decision,entity:'Order',entityId:order.id,metadata:{reason}}});
   await publishNotification(tx,order.userId,'Cancellation '+decision.toLowerCase(),reason,'/track/'+order.orderNumber);
   if(decision==='REJECTED')return reviewed;
   if(order.paymentMethod!=='RAZORPAY'||await onlineCancellationResolution(tx,reviewed))
     return transitionOrder(tx,order.id,'CANCELLED',reason,req.user.id);
   await queueCancellationRefund(tx,reviewed);
   return reviewed;
  }));
 });
 route('get','/admin/support/tickets',A,async(_req,res)=> {
  const tickets = await prisma.supportTicket.findMany({
    take: 100,
    orderBy: { updatedAt: 'desc' },
    include: { order:{select:{id:true,orderNumber:true,status:true,total:true,paymentMethod:true,paymentStatus:true,cancellationReview:true,cancellationReason:true,refunds:{select:{status:true,amount:true,id:true}},items:{select:{productName:true,quantity:true}}}},user: { select: { phone: true, name: true,loginEmail:true } }, messages: { orderBy: { createdAt: 'asc' } } }
  });
  res.json(tickets);
 });
 route('patch','/admin/support/tickets/:id',A,async(req,res)=> {
  const { status, message } = parse(z.object({
    status: z.enum(['OPEN','IN_PROGRESS','RESOLVED','CLOSED']),
    message: z.string().trim().min(2).max(2000).optional()
  }), req.body);
  const ticket = await serial(async tx=>{
   const current=await tx.supportTicket.findUniqueOrThrow({where:{id:req.params.id},include:{order:{select:{cancellationReview:true,refunds:{select:{status:true}}}}}});
   if(['RESOLVED','CLOSED'].includes(status)&&current.status!==status){
     if(!message)throw fail(400,'Add a resolution note before closing the ticket.');
     if(current.order?.cancellationReview==='AWAITING_REVIEW'||current.order?.refunds.some(x=>['REQUESTED','PROCESSING'].includes(x.status)))
       throw fail(409,'Resolve pending financial actions first.');
     await tx.auditLog.create({data:{userId:req.user.id,entity:'SupportTicket',entityId:current.id,action:status,metadata:{note:message}}});
   }
   const updated=await tx.supportTicket.update({
    where: { id: req.params.id },
    data: { status, ...(message ? { messages: { create: { senderId: req.user.id, message } } } : {}) }
   });
   if(message)await publishNotification(tx,updated.userId,'Support replied',updated.subject,'/support');
   return updated;
  });
  res.json(ticket);
 });
 route('get','/admin/overview',A,async(_req,res)=>{const [products,orders,customers,revenue,lowStock,stores,sellers,completedOrders,cancelledOrders,pendingPayments,refunds,activePartners]=await Promise.all([prisma.product.count({where:{isActive:true}}),prisma.order.count(),prisma.user.count({where:{role:'CUSTOMER'}}),prisma.order.aggregate({where:{paymentStatus:'PAID',paymentMethod:{in:['COD','RAZORPAY']},status:{notIn:['CANCELLED','RETURNED']}},_sum:{total:true}}),prisma.inventory.count({where:{quantity:{lte:10},product:{isActive:true}}}),prisma.store.count(),prisma.seller.count(),prisma.order.count({where:{status:'DELIVERED'}}),prisma.order.count({where:{status:'CANCELLED'}}),prisma.order.count({where:{paymentStatus:'PENDING',paymentMethod:'RAZORPAY'}}),prisma.refund.aggregate({where:{status:'REFUNDED'},_sum:{amount:true}}),prisma.user.count({where:{role:'DELIVERY_PARTNER',deliveryAvailable:true,isActive:true}})]);res.json({products,orders,customers,paidRevenue:revenue._sum.total||0,lowStock,stores,sellers,completedOrders,cancelledOrders,pendingPayments,refundTotal:refunds._sum.amount||0,activePartners});});
 route('get','/admin/products',A,async(_req,res)=>res.json((await prisma.product.findMany({include:{...productInclude,sellerProducts:{include:{seller:true}}},orderBy:{name:'asc'}})).map(p=>({...publicProduct(p),isActive:p.isActive,returnable:p.returnable,quantity:p.inventory?.quantity||0,sellerProducts:p.sellerProducts}))));
 route('post','/admin/products',A,async(req,res)=>res.status(201).json(await serial(tx=>createProduct(tx,req.body))));
 route('patch','/admin/products/:id',A,async(req,res)=>res.json(await serial(tx=>editProduct(tx,req.params.id,req.body))));
 route('delete','/admin/products/:id',A,async(req,res)=>{await prisma.product.update({where:{id:req.params.id},data:{isActive:false}});res.json({ok:true});});
 route('patch','/admin/products/:id/inventory',A,async(req,res)=>{const v=parse(inventoryInput,req.body);res.json(await serial(tx=>stock(tx,req.params.id,v.quantity,v.reason)));});
 route('get','/admin/orders',A,async(_req,res)=>res.json(await prisma.order.findMany({include:{user:{select:{phone:true,name:true}},address:true,items:true,deliveryAssignment:{include:{partner:{select:{phone:true,name:true}}}}},orderBy:{createdAt:'desc'}})));
 route('patch','/admin/orders/:id/status',A,async(req,res)=>{const status=parse(z.enum(['CONFIRMED','PROCESSING','PACKED','OUT_FOR_DELIVERY','DELIVERED','CANCELLED']),req.body.status);res.json(await serial(tx=>transitionOrder(tx,req.params.id,status,'Updated by admin '+req.user.id,req.user.id)));});
 route('get','/admin/sellers',A,async(_req,res)=>res.json(await prisma.seller.findMany({include:{user:{select:{phone:true,name:true,email:true}}},orderBy:{createdAt:'desc'}})));
 route('patch','/admin/sellers/:id/approve',A,async(req,res)=>{const {approved}=parse(z.object({approved:z.boolean().default(true)}),req.body||{});res.json(await serial(async tx=>{const s=await tx.seller.findUnique({where:{id:req.params.id},include:{user:true}});if(!s)throw fail(404,'Seller not found.');if(!['CUSTOMER','SELLER'].includes(s.user.role))throw fail(409,'Account has a different privileged role.');if(approved&&!s.approved){
    const result=await tx.sellerApplication.updateMany({where:{userId:s.userId,status:'SUBMITTED'},data:{status:'APPROVED',reviewNote:null}});
    if(!result.count)throw fail(409,'A completed application is required for approval.');
    await tx.auditLog.create({data:{userId:req.user.id,entity:'SellerApplication',entityId:s.userId,action:'APPROVED'}});
  }else if(!approved&&s.approved){await tx.sellerApplication.updateMany({where:{userId:s.userId},data:{status:'NEEDS_INFO',reviewNote:'Approval withdrawn. Please contact support before resubmitting.'}});}
  const row=await tx.seller.update({where:{id:s.id},data:{approved}});const role=approved?'SELLER':'CUSTOMER';if(s.user.role!==role)await tx.user.update({where:{id:s.userId},data:{role,sessionVersion:{increment:1}}});if(!approved){await tx.sellerProduct.updateMany({where:{sellerId:s.id},data:{approved:false}});await tx.product.updateMany({where:{sellerProducts:{some:{sellerId:s.id}}},data:{isActive:false}});}if(approved)await publishNotification(tx,s.userId,'Seller approved','Your FreshNest seller account was approved.','/seller');return row;}));});
 route('patch','/admin/listings/:id',A,async(req,res)=>{const {approved}=parse(z.object({approved:z.boolean()}),req.body);res.json(await serial(async tx=>{const l=await tx.sellerProduct.findUnique({where:{id:req.params.id},include:{seller:true}});if(!l)throw fail(404,'Listing not found.');if(approved&&!l.seller.approved)throw fail(409,'Approve the seller first.');await tx.product.update({where:{id:l.productId},data:{isActive:approved}});if(approved)await publishNotification(tx,l.seller.userId,'Product approved','Your listing was approved.','/seller');return tx.sellerProduct.update({where:{id:l.id},data:{approved}});}));});
 route('get','/admin/returns',A,async(_req,res)=>res.json(await prisma.returnRequest.findMany({include:{order:{include:{refunds:true,items:true}}},orderBy:{createdAt:'desc'}})));
 route('patch','/admin/returns/:id',A,async(req,res)=>{
   const input=parse(z.object({status:z.enum(['APPROVED','REJECTED','PICKED_UP','RETURNED']),
     note:z.string().trim().max(500).optional(),restock:z.boolean().optional()}),req.body);
   res.json(await serial(tx=>recordReturnDecision(tx,req.params.id,input,req.user.id)));
 });
 route('get','/admin/refunds',A,async(_req,res)=>res.json(await prisma.refund.findMany({include:{order:{select:{orderNumber:true,paymentMethod:true}}},orderBy:{createdAt:'desc'}})));
 route('patch','/admin/refunds/:id',A,async(req,res)=>{
   const input=parse(z.object({reference:z.string().trim().min(3).max(150),processing:z.boolean().default(false)}),req.body);
   res.json(await serial(tx=>recordCodRefund(tx,req.params.id,input,req.user.id)));
 });
 route('get','/admin/delivery-partners',A,async(_req,res)=>res.json(await prisma.user.findMany({where:{role:'DELIVERY_PARTNER',isActive:true},select:{id:true,name:true,phone:true,loginEmail:true}})));
 route('post','/admin/orders/:id/delivery-assignment',A,async(req,res)=>{const {partnerPhone,partnerId}=parse(z.object({partnerPhone:z.string().regex(/^[6-9]\d{9}$/).optional(),partnerId:z.string().min(1).max(100).optional()}).refine(value=>Boolean(value.partnerId||value.partnerPhone),'Select a delivery partner.'),req.body);res.status(201).json(await serial(async tx=>{const [o,p]=await Promise.all([tx.order.findUnique({where:{id:req.params.id},include:{deliveryAssignment:true}}),tx.user.findUnique({where:partnerId?{id:partnerId}:{phone:partnerPhone}})]);if(!o||!p||p.role!=='DELIVERY_PARTNER'||!p.isActive)throw fail(400,'Select an order and approved partner.');if(!['CONFIRMED','PROCESSING','PACKED'].includes(o.status)||o.deliveryAssignment&&!['ASSIGNED','ACCEPTED','REJECTED'].includes(o.deliveryAssignment.status))throw fail(409,'Order cannot be assigned at this stage.');if(o.deliveryAssignment)await tx.deliveryLocation.deleteMany({where:{assignmentId:o.deliveryAssignment.id}});return tx.deliveryAssignment.upsert({where:{orderId:o.id},update:{partnerId:p.id,status:'ASSIGNED',assignedAt:new Date()},create:{orderId:o.id,partnerId:p.id}});}));});
 route('get','/delivery/assignments',D,async(req,res)=>res.json((await prisma.deliveryAssignment.findMany({where:{partnerId:req.user.id},include:{order:{include:{address:true,items:true,sellerOrders:{include:{store:{select:{name:true,address:true}}}}}},locations:{orderBy:{recordedAt:'desc'},take:1}},orderBy:{assignedAt:'desc'}})).map(partnerAssignment)));
 route('patch','/delivery/assignments/:id/status',D,async(req,res)=>{const {status}=parse(z.object({status:z.enum(['ACCEPTED','REJECTED','PICKED_UP','OUT_FOR_DELIVERY'])}),req.body);res.json(await serial(async tx=>{const a=await tx.deliveryAssignment.findFirst({where:{id:req.params.id,partnerId:req.user.id},include:{order:true}});if(!a)throw fail(404,'Assignment not found.');if(status==='REJECTED'&&a.status==='ASSIGNED')return tx.deliveryAssignment.update({where:{id:a.id},data:{status}});if(({ASSIGNED:'ACCEPTED',ACCEPTED:'PICKED_UP',PICKED_UP:'OUT_FOR_DELIVERY',OUT_FOR_DELIVERY:'DELIVERED'})[a.status]!==status)throw fail(409,'Invalid delivery transition.');if(['CANCELLED','RETURNED','DELIVERED'].includes(a.order.status))throw fail(409,'Order is closed.');if(status==='PICKED_UP'&&a.order.status!=='PACKED')throw fail(409,'Order must be packed before pickup.');if(['OUT_FOR_DELIVERY','DELIVERED'].includes(status))await transitionOrder(tx,a.orderId,status,'Delivery partner: '+status);return tx.deliveryAssignment.update({where:{id:a.id},data:{status}});}));});
 route('post','/delivery/assignments/:id/location',D,async(req,res)=>{const v=parse(z.object({latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180)}),req.body);res.status(201).json(await serial(async tx=>{const a=await tx.deliveryAssignment.findFirst({where:{id:req.params.id,partnerId:req.user.id,status:{in:['ACCEPTED','PICKED_UP','OUT_FOR_DELIVERY']},order:{status:{notIn:['DELIVERED','RETURNED','CANCELLED']}}}});if(!a)throw fail(404,'Active assignment not found.');const latest=await tx.deliveryLocation.findFirst({where:{assignmentId:a.id},orderBy:{recordedAt:'desc'}});if(latest&&Date.now()-latest.recordedAt.getTime()<15000)return latest;await tx.deliveryLocation.deleteMany({where:{assignmentId:a.id}});return tx.deliveryLocation.create({data:{...v,assignmentId:a.id}});}));});
}
