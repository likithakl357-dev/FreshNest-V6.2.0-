import {z} from 'zod';
import {prisma} from './db.js';
import {auth,roles} from './middleware/auth.js';
import {asyncHandler} from './utils/http.js';
import {serial,fail} from './operations.js';

const day=z.iso.date();
const label=z.string().trim().min(1).max(160);
const entry=z.object({
  kind:z.enum(['CAPITAL','LOAN','CAPEX','EXPENSE','OTHER_INCOME']),title:label,category:label,
  party:label,method:label,day,amountPaise:z.number().int().positive().max(2147483647),
  requestKey:z.uuid(),reference:label.optional(),notes:z.string().max(1500).optional(),
  storeId:label.optional(),warehouseId:label.optional()
}).strict();
export function registerBusiness(app,parse){
  const path='/api/admin/business';
  const route=(method,suffix,handler)=>app[method](path+suffix,auth,roles('ADMIN'),asyncHandler(handler));
  route('post','/entries',async(req,res)=>{
    const input=parse(entry,req.body);
    const row=await serial(async tx=>{
      if(await tx.businessEntry.findUnique({where:{requestKey:input.requestKey}}))throw fail(409,'Entry already recorded. Refresh the register.');
      const saved=await tx.businessEntry.create({data:{...input,day:new Date(input.day),actorId:req.user.id}});
      await tx.auditLog.create({data:{action:'POSTED',entity:'BusinessEntry',entityId:saved.id,userId:req.user.id}});
      return saved;
    });res.status(201).json(row);
  });
  route('post','/entries/:id/reverse',async(req,res)=>{
    const {reason,day:date}=parse(z.object({reason:label,day}),req.body);
    await serial(async tx=>{
      const row=await tx.businessEntry.findUnique({where:{id:req.params.id}});
      if(!row || row.reversalOf)throw fail(400,'Select an original entry.');
      if(new Date(date)<row.day)throw fail(400,'Reversal precedes the original entry.');
      if(await tx.businessEntry.findUnique({where:{reversalOf:row.id}}))throw fail(409,'Already reversed.');
      const {id,createdAt,...copy}=row;
      const reversal=await tx.businessEntry.create({data:{...copy,reversalOf:id,requestKey:'reverse:'+id,day:new Date(date),notes:reason,amountPaise:-row.amountPaise,actorId:req.user.id}});
      await tx.auditLog.create({data:{action:'REVERSED',entity:'BusinessEntry',entityId:id,userId:req.user.id,metadata:{reason,reversalId:reversal.id}}});
    });res.json({ok:true});
  });
  route('post','/costs',async(req,res)=>{
    const data=parse(z.object({productId:label,supplier:label,unitPaise:z.number().int().min(0).max(2147483647)}),req.body);
    res.status(201).json(await prisma.productCost.create({data:{...data,actorId:req.user.id}}));
  });
  route('get','/sales',async(req,res)=>{
    const {from,to,storeId}=parse(z.object({from:day,to:day,storeId:label.optional()}).refine(v=>v.from<=v.to,'Invalid range'),req.query);
    const start=new Date(from+'T00:00:00+05:30'),end=new Date(new Date(to+'T00:00:00+05:30').getTime()+86400000);
    const where={createdAt:{gte:start,lt:end},...(storeId?{sellerOrders:{some:{storeId}}}:{})};
    const orders=await prisma.order.findMany({where,select:{status:true,createdAt:true,total:true,subtotal:true,discount:true,deliveryFee:true,handlingFee:true,giftFee:true,smallCartFee:true,paymentStatus:true,paymentMethod:true,refunds:{where:{status:'REFUNDED'},select:{amount:true}},items:{where:{storeListingId:null},select:{purchaseUnitPaise:true,quantity:true}},sellerOrders:{where:storeId?{storeId}:{},select:{subtotal:true,discount:true,net:true,commission:true,settledAt:true}}}});
    const sums={orders:0,completed:0,cancelled:0,merchandise:0,sellerSales:0,commission:0,outstanding:0,ownedSales:0,confirmedRefunds:0,cost:0,unknownUnits:0,fees:0,discounts:0,pendingCod:0,pendingOnline:0,deliveryRevenue:0};
    const days=new Map();
    for(const o of orders){
      sums.orders++;
      if(!storeId&&o.paymentStatus==='PENDING'&&!['RETURNED','CANCELLED'].includes(o.status)){
        if(o.paymentMethod==='COD')sums.pendingCod+=o.total*100;
        if(o.paymentMethod==='RAZORPAY')sums.pendingOnline+=o.total*100;
      }
      if(o.status==='CANCELLED')sums.cancelled++;
      if(!storeId)sums.confirmedRefunds+=o.refunds.reduce((v,r)=>v+r.amount*100,0);
      if(o.status!=='DELIVERED'||o.paymentStatus!=='PAID')continue;
      sums.completed++;
      if(!storeId){sums.fees+=(o.handlingFee+o.giftFee+o.smallCartFee)*100;sums.deliveryRevenue+=o.deliveryFee*100;sums.discounts+=o.discount*100;}

      const seller=o.sellerOrders.reduce((v,r)=>v+r.subtotal-r.discount,0);
      const net=(storeId?seller:o.subtotal-o.discount)*100;
      sums.merchandise+=net;sums.sellerSales+=seller*100;sums.ownedSales+=net-seller*100;
      for(const r of o.sellerOrders){sums.commission+=r.commission*100;if(!r.settledAt)sums.outstanding+=r.net*100;}
      if(!storeId)for(const item of o.items){if(item.purchaseUnitPaise==null)sums.unknownUnits+=item.quantity;else sums.cost+=item.purchaseUnitPaise*item.quantity;}
      const key=new Date(o.createdAt.getTime()+19800000).toISOString().slice(0,10);days.set(key,(days.get(key)||0)+net);
    }
    const movementRange={gte:start,lt:end};
    // Completed settlements have an explicit cash movement date. Legacy payment updates
    // do not reliably identify collection or refund dates, so expose coverage explicitly.
    const settlement=await prisma.sellerOrder.aggregate({where:{settledAt:movementRange,...(storeId?{storeId}:{})},_sum:{settledAmount:true}});
    res.json({settlementsPaid:(settlement._sum.settledAmount||0)*100,sums,trend:[...days].sort(([a],[b])=>a.localeCompare(b))});
  });
  route('get','/report',async(req,res)=>{
    const filters=parse(z.object({from:day,to:day,storeId:label.optional(),warehouseId:label.optional(),kind:entry.shape.kind.optional(),page:z.coerce.number().int().min(1).max(100000).default(1)}).refine(v=>v.from<=v.to,'Invalid date range'),req.query);
    const {from,to,page,...scope}=filters;
    const where={...scope,day:{gte:new Date(from),lte:new Date(to)}};
    const [rows,totals,count]=await prisma.$transaction([
      prisma.businessEntry.findMany({where,orderBy:[{day:'desc'},{createdAt:'desc'},{id:'asc'}],skip:(page-1)*50,take:50}),
      prisma.businessEntry.groupBy({by:['kind'],where,_sum:{amountPaise:true}}),prisma.businessEntry.count({where})
    ],{isolationLevel:'RepeatableRead'});
    res.json({rows,count,totals:Object.fromEntries(totals.map(r=>[r.kind,r._sum.amountPaise]))});
  });
}
