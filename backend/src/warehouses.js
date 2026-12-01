import { z } from 'zod';
import { prisma } from './db.js';
import { auth, roles } from './middleware/auth.js';
import { asyncHandler } from './utils/http.js';
import { fail, serial } from './operations.js';
import { operatingHoursSchema,storeOperationalFields } from './storeAvailability.js';

const parseId=z.string().trim().min(1).max(100);
const linesSchema=z.array(z.object({productId:parseId,quantity:z.number().int().min(1).max(100000)})).min(1).max(100)
  .refine(rows=>new Set(rows.map(row=>row.productId)).size===rows.length,'Each product can appear only once.');
const activeRoles=['WAREHOUSE_MANAGER','CUSTOMER'];
const warehouseFields={
  code:z.string().trim().min(2).max(30).regex(/^[A-Z0-9-]+$/),name:z.string().trim().min(2).max(100),
  address:z.string().trim().min(5).max(300),pins:z.array(z.string().regex(/^\d{6}$/)).min(1).max(100),
  type:z.enum(['CENTRAL','REGIONAL','LOCAL','DARK_STORE','DISTRIBUTION_CENTER']).default('LOCAL'),
  description:z.string().trim().max(1000).nullable().optional(),contactName:z.string().trim().max(100).nullable().optional(),
  contactPhone:z.string().regex(/^[6-9]\d{9}$/).nullable().optional(),email:z.string().email().max(254).nullable().optional(),
  city:z.string().trim().max(100).nullable().optional(),state:z.string().trim().max(100).nullable().optional(),
  pin:z.string().regex(/^\d{6}$/).nullable().optional(),latitude:z.number().min(-90).max(90).nullable().optional(),
  longitude:z.number().min(-180).max(180).nullable().optional(),radiusKm:z.number().positive().max(500).nullable().optional(),
  maxCapacity:z.number().int().positive().max(100000000).nullable().optional(),operatingHours:operatingHoursSchema.nullable().optional(),
  timezone:z.string().trim().min(1).max(100).refine(value=>{try{new Intl.DateTimeFormat('en',{timeZone:value}).format();return true;}catch{return false;}},'Enter a valid IANA time zone.').optional(),
  priority:z.number().int().min(0).max(100000).optional(),active:z.boolean().optional(),temporarilyClosed:z.boolean().optional()
};

export function registerWarehouses(app,parse){
  const recentAdminMfa=(req,res,next)=>{
    if(req.user?.role!=='ADMIN')return next();
    if(!Number.isInteger(req.sessionClaims?.adminMfaAt)||Math.floor(Date.now()/1000)-req.sessionClaims.adminMfaAt>900)return res.status(403).json({error:'Sign in again with administrator MFA before changing warehouse data.'});
    next();
  };
  const route=(method,path,allowed,fn)=>app[method]('/api'+path,auth,roles(...allowed),
    ...(!['get','head','options'].includes(method)?[recentAdminMfa]:[]),asyncHandler(fn));
  const canManage=async(tx,userId,warehouseId)=>await tx.warehouseManager.findUnique({where:{warehouseId_userId:{warehouseId,userId}}})!=null;
  const canManageStore=async(tx,userId,storeId)=>await tx.storeManager.findUnique({where:{storeId_userId:{storeId,userId}}})!=null;

  route('get','/manager/stores',['STORE_MANAGER'],async(req,res)=>res.json(await prisma.store.findMany({where:{managers:{some:{userId:req.user.id}}},include:{listings:{include:{product:{select:{id:true,name:true,unit:true}}}}}})));
  route('get','/manager/stores/:id/orders',['STORE_MANAGER'],async(req,res)=>{
    const allowed=await canManageStore(prisma,req.user.id,req.params.id); if(!allowed)throw fail(404,'Store not found.');
    res.json(await prisma.sellerOrder.findMany({where:{storeId:req.params.id},take:100,orderBy:{createdAt:'desc'},include:{items:true,order:{select:{orderNumber:true,status:true,paymentMethod:true,paymentStatus:true}}}}));
  });
  route('patch','/manager/stores/:id/listings/:listingId',['STORE_MANAGER'],async(req,res)=>{
    const v=parse(z.object({price:z.number().int().positive().max(1000000),active:z.boolean(),delta:z.number().int().min(-100000).max(100000),reason:z.string().trim().min(3).max(160)}),req.body);
    res.json(await serial(async tx=>{
      const storeId=req.params.id;
      if(!await canManageStore(tx,req.user.id,storeId))throw fail(404,'Store not found.');
      const id=req.params.listingId;
      const row=await tx.storeListing.findFirst({where:{id,storeId}});
      if(!row)throw fail(404,'Listing not found.');
      if(row.stock+v.delta<0)throw fail(409,'Adjustment would make stock negative.');
      const changed=await tx.storeListing.update({where:{id},data:{price:v.price,active:v.active,stock:{increment:v.delta}}});
      if(v.delta)await tx.storeStockEvent.create({data:{listingId:id,delta:v.delta,reason:v.reason,reference:req.user.id}});
      await tx.auditLog.create({data:{userId:req.user.id,entity:'StoreListing',entityId:id,action:'MANAGER_UPDATE',metadata:{storeId,delta:v.delta,price:v.price,reason:v.reason}}});
      return changed;
    }));
  });
  route('patch','/manager/stores/:id/settings',['STORE_MANAGER'],async(req,res)=>{
    const input=parse(z.object(storeOperationalFields).partial().strict(),req.body);
    res.json(await serial(async tx=>{
      if(!await canManageStore(tx,req.user.id,req.params.id))throw fail(404,'Store not found.');
      const data=Object.fromEntries(Object.entries(input).filter(([key])=>Object.hasOwn(req.body,key)));
      return tx.store.update({where:{id:req.params.id},data});
    }));
  });
  route('get','/manager/stores/:id/activity',['STORE_MANAGER'],async(req,res)=>{
    const storeId=req.params.id;
    if(!await canManageStore(prisma,req.user.id,storeId))throw fail(404,'Store not found.');
    res.json(await prisma.storeStockEvent.findMany({where:{listing:{storeId,store:{managers:{some:{userId:req.user.id}}}}},include:{listing:{select:{product:{select:{name:true}}}}},orderBy:{createdAt:'desc'},take:50}));
  });
  route('patch','/manager/stores/:id/fulfilment/:orderId',['STORE_MANAGER'],async(req,res)=>{
    const status=parse(z.enum(['ACCEPTED','PICKING','PACKED']),req.body?.status);
    const row=await serial(async tx=>{
      if(!await canManageStore(tx,req.user.id,req.params.id))throw fail(404,'Store order not found.');
      const order=await tx.sellerOrder.findFirst({where:{id:req.params.orderId,storeId:req.params.id},include:{order:true}});
      if(!order||order.order.cancellationRequestedAt||!['PENDING','CONFIRMED','PROCESSING'].includes(order.order.status)||(order.order.paymentMethod==='RAZORPAY'&&order.order.paymentStatus!=='PAID'))throw fail(409,'Order is not available for preparation.');
      const next={PENDING:'ACCEPTED',ACCEPTED:'PICKING',PICKING:'PACKED'}[order.status];
      if(next!==status)throw fail(409,'Invalid fulfilment step.');
      return tx.sellerOrder.update({where:{id:order.id},data:{status}});
    });
    res.json(row);
  });
  const publicManager = {id:true,name:true,loginEmail:true,email:true,phone:true,isActive:true};
  const excludeFixtures={AND:['loginEmail','email'].map(field=>({OR:[{[field]:null},{NOT:{[field]:{endsWith:'.test',mode:'insensitive'}}}]}))};
  route('get','/admin/staff-candidates',['ADMIN'],async(req,res)=>{
    const search=parse(z.string().trim().min(2).max(150),req.query.search);
    res.json(await prisma.user.findMany({where:{isActive:true,role:{in:['CUSTOMER','STORE_MANAGER','WAREHOUSE_MANAGER','DELIVERY_PARTNER']},
      ...(req.query.fixtures==='true'?{}:excludeFixtures),
      OR:['name','loginEmail','email'].map(field=>({[field]:{contains:search,mode:'insensitive'}}))},select:{...publicManager,role:true},take:30,orderBy:[{name:'asc'},{id:'asc'}]}));
  });
  route('put','/admin/staff/delivery/:userId',['ADMIN'],async(req,res)=>{
    res.json(await serial(async tx=>{
      const user=await tx.user.findUnique({where:{id:req.params.userId}});
      if(!user?.isActive||user.role!=='CUSTOMER')throw fail(409,'Select an active customer account.');
      await tx.user.update({where:{id:user.id},data:{role:'DELIVERY_PARTNER',sessionVersion:{increment:1}}});
      await tx.auditLog.create({data:{userId:req.user.id,entity:'Staff',entityId:user.id,action:'DELIVERY_PARTNER_ASSIGNED',metadata:{name:user.name,email:user.loginEmail}}});
      return {ok:true};
    }));
  });
  route('get','/admin/manager-directory',['ADMIN'],async(req,res)=>{
    const search=parse(z.string().trim().max(150),req.query.search || '');
    const [stores, assignments, candidates, history]=await Promise.all([
      prisma.store.findMany({select:{id:true,name:true,active:true},orderBy:{name:'asc'}}),
      prisma.storeManager.findMany({include:{user:{select:publicManager},store:{select:{name:true}}},orderBy:{createdAt:'desc'}}),
      search.length<2?[]:prisma.user.findMany({where:{isActive:true,role:{in:['CUSTOMER','STORE_MANAGER']},...(req.query.fixtures==='true'?{}:excludeFixtures),OR:
        ['name','loginEmail','email'].map(field=>({[field]:{contains:search,mode:'insensitive'}}))},select:publicManager,take:30,orderBy:{id:'asc'}}),
      prisma.auditLog.findMany({where:{entity:'StoreManager'},select:{action:true,metadata:true,createdAt:true,id:true},orderBy:{createdAt:'desc'},take:50})
    ]);
    res.json({stores,assignments,candidates,history});
  });
  route('put','/admin/stores/:id/managers/:userId',['ADMIN'],async(req,res)=>{
    const storeId=parseId.parse(req.params.id),userId=parseId.parse(req.params.userId);
    res.json(await serial(async tx=>{
      const [store,user]=await Promise.all([tx.store.findUnique({where:{id:storeId}}),tx.user.findUnique({where:{id:userId}})]);
      if(!store||!user||!user.isActive||!['STORE_MANAGER','CUSTOMER'].includes(user.role))throw fail(400,'Select an active customer or store manager.');
      const existing=await tx.storeManager.findUnique({where:{storeId_userId:{storeId,userId}}});
      if(existing)return existing;
      const result=await tx.storeManager.create({data:{storeId,userId}});
      await tx.user.update({where:{id:userId},data:{role:'STORE_MANAGER',sessionVersion:{increment:1}}});
      await tx.auditLog.create({data:{userId:req.user.id,entity:'StoreManager',entityId:userId,action:'ASSIGNED',metadata:{storeId,userId,store:store.name,manager:user.name||user.loginEmail}}});
      return result;
    }));
  });
  route('delete','/admin/stores/:id/managers/:userId',['ADMIN'],async(req,res)=>{
    const storeId=parseId.parse(req.params.id),userId=parseId.parse(req.params.userId);
    res.json(await serial(async tx=>{
      const deleted=await tx.storeManager.deleteMany({where:{storeId,userId}});
      if(deleted.count){await tx.auditLog.create({data:{userId:req.user.id,entity:'StoreManager',action:'REVOKED',entityId:userId,metadata:{storeId,userId}}});const remaining=await tx.storeManager.count({where:{userId}});await tx.user.updateMany({where:{id:userId,role:'STORE_MANAGER'},data:{role:remaining?'STORE_MANAGER':'CUSTOMER',sessionVersion:{increment:1}}});}
      return {ok:true};
    }));
  });

  route('get','/warehouses',['ADMIN','WAREHOUSE_MANAGER'],async(req,res)=>{
    const where=req.user.role==='ADMIN'?{}:{managers:{some:{userId:req.user.id}}};
    res.json(await prisma.warehouse.findMany({where,orderBy:{priority:'desc'},include:{_count:{select:{stocks:true}},linkedStores:{include:{store:{select:{id:true,name:true,active:true}}}},managers:{include:{user:{select:{id:true,name:true,loginEmail:true,phone:true}}}}}}));
  });
  route('post','/admin/warehouses',['ADMIN'],async(req,res)=>{
    const body=parse(z.object(warehouseFields).refine(value=>(value.latitude==null)===(value.longitude==null),'Latitude and longitude must be provided together.'),req.body);
    res.status(201).json(await prisma.warehouse.create({data:body}));
  });
  route('patch','/admin/warehouses/:id',['ADMIN'],async(req,res)=>{
    const body=parse(z.object(warehouseFields).partial().refine(value=>Object.keys(value).length>0,'At least one field is required.').refine(value=>
      (value.latitude===undefined&&value.longitude===undefined)||(value.latitude==null)===(value.longitude==null),'Latitude and longitude must be provided together.'),req.body);
    const row=await serial(async tx=>{
      const current=await tx.warehouse.findUnique({where:{id:req.params.id}});if(!current)throw fail(404,'Warehouse not found.');
      const capacity=body.maxCapacity===undefined?current.maxCapacity:body.maxCapacity;
      if(capacity!=null){const sum=await tx.warehouseInventory.aggregate({where:{warehouseId:current.id},_sum:{quantity:true}});if((sum._sum.quantity||0)>capacity)throw fail(409,'Capacity cannot be set below current on-hand inventory.');}
      return tx.warehouse.update({where:{id:current.id},data:body,include:{linkedStores:{include:{store:{select:{id:true,name:true}}}},managers:{include:{user:{select:{id:true,name:true,loginEmail:true,phone:true}}}}}});
    });res.json(row);
  });
  route('put','/admin/warehouses/:id/stores/:storeId',['ADMIN'],async(req,res)=>{
    const {primary,priority}=parse(z.object({primary:z.boolean().default(false),priority:z.number().int().min(0).max(100000).default(0)}),req.body||{});
    res.json(await serial(async tx=>{
      const [warehouse,store]=await Promise.all([tx.warehouse.findUnique({where:{id:req.params.id}}),tx.store.findUnique({where:{id:req.params.storeId}})]);
      if(!warehouse||!store)throw fail(404,'Select an existing warehouse and store.');
      if(primary)await tx.storeWarehouse.updateMany({where:{storeId:store.id},data:{primary:false}});
      return tx.storeWarehouse.upsert({where:{storeId_warehouseId:{storeId:store.id,warehouseId:warehouse.id}},create:{storeId:store.id,warehouseId:warehouse.id,primary,priority},update:{primary,priority}});
    }));
  });
  route('delete','/admin/warehouses/:id/stores/:storeId',['ADMIN'],async(req,res)=>{
    await prisma.storeWarehouse.deleteMany({where:{warehouseId:req.params.id,storeId:req.params.storeId}});res.json({ok:true});
  });
  route('put','/admin/warehouses/:id/managers/:userId',['ADMIN'],async(req,res)=>{
    const warehouseId=parseId.parse(req.params.id),userId=parseId.parse(req.params.userId);
    res.json(await serial(async tx=>{
      const [warehouse,user]=await Promise.all([tx.warehouse.findUnique({where:{id:warehouseId}}),tx.user.findUnique({where:{id:userId}})]);
      if(!warehouse||!user||!user.isActive||!activeRoles.includes(user.role))throw fail(400,'Select an active, unprivileged user and warehouse.');
      const result=await tx.warehouseManager.upsert({where:{warehouseId_userId:{warehouseId,userId}},create:{warehouseId,userId},update:{}});
      if(user.role!=='WAREHOUSE_MANAGER')await tx.user.update({where:{id:userId},data:{role:'WAREHOUSE_MANAGER',sessionVersion:{increment:1}}});
      return result;
    }));
  });
  route('delete','/admin/warehouses/:id/managers/:userId',['ADMIN'],async(req,res)=>{
    const warehouseId=parseId.parse(req.params.id),userId=parseId.parse(req.params.userId);
    res.json(await serial(async tx=>{
      const deleted=await tx.warehouseManager.deleteMany({where:{warehouseId,userId}});
      if(deleted.count){await tx.auditLog.create({data:{userId:req.user.id,entity:'StoreManager',action:'REVOKED',entityId:userId,metadata:{storeId,userId}}});const remaining=await tx.warehouseManager.count({where:{userId}});if(!remaining){await tx.user.updateMany({where:{id:userId,role:'WAREHOUSE_MANAGER'},data:{role:'CUSTOMER',sessionVersion:{increment:1}}});}}
      return {ok:true};
    }));
  });

  route('get','/warehouses/:id/inventory',['ADMIN','WAREHOUSE_MANAGER'],async(req,res)=>{
    if(req.user.role!=='ADMIN'&&!await canManage(prisma,req.user.id,req.params.id))throw fail(404,'Warehouse not found.');
    res.json(await prisma.warehouseInventory.findMany({where:{warehouseId:req.params.id},include:{product:{select:{id:true,name:true,unit:true,isActive:true}}},orderBy:{product:{name:'asc'}}}));
  });
  route('put','/warehouses/:id/inventory/:productId',['ADMIN','WAREHOUSE_MANAGER'],async(req,res)=>{
    const {quantity,reason}=parse(z.object({quantity:z.number().int().min(0).max(1000000),reason:z.string().trim().min(3).max(80)}),req.body);
    const row=await serial(async tx=>{
      if(req.user.role!=='ADMIN'&&!await canManage(tx,req.user.id,req.params.id))throw fail(404,'Warehouse not found.');
      const product=await tx.product.findFirst({where:{id:req.params.productId,isActive:true}});if(!product)throw fail(404,'Product not found.');
      const warehouse=await tx.warehouse.findUnique({where:{id:req.params.id}});if(!warehouse)throw fail(404,'Warehouse not found.');
      const key={warehouseId_productId:{warehouseId:req.params.id,productId:product.id}};
      const current=await tx.warehouseInventory.findUnique({where:key});
      if(current&&quantity<current.reserved)throw fail(409,'Quantity cannot be below reserved transfer stock.');
      if(warehouse.maxCapacity!=null){const total=await tx.warehouseInventory.aggregate({where:{warehouseId:warehouse.id},_sum:{quantity:true}});if((total._sum.quantity||0)-(current?.quantity||0)+quantity>warehouse.maxCapacity)throw fail(409,'Warehouse storage capacity would be exceeded.');}
      const updated=await tx.warehouseInventory.upsert({where:key,create:{warehouseId:req.params.id,productId:product.id,quantity},update:{quantity}});
      const delta=quantity-(current?.quantity||0);
      if(delta)await tx.warehouseStockEvent.create({data:{inventoryId:updated.id,productId:product.id,delta,reason,actorId:req.user.id}});
      return updated;
    });res.json(row);
  });

  route('get','/stock-transfers',['ADMIN','WAREHOUSE_MANAGER'],async(req,res)=>{
    const scoped=req.user.role==='ADMIN'?{}:{OR:[{source:{managers:{some:{userId:req.user.id}}}},{destination:{managers:{some:{userId:req.user.id}}}}]};
    res.json(await prisma.stockTransfer.findMany({where:scoped,take:200,orderBy:{createdAt:'desc'},include:{source:{select:{id:true,code:true,name:true}},destination:{select:{id:true,code:true,name:true}},lines:{include:{product:{select:{id:true,name:true,unit:true}}}}}}));
  });
  route('post','/warehouses/:id/transfers',['ADMIN','WAREHOUSE_MANAGER'],async(req,res)=>{
    const idempotencyKey=parse(z.string().trim().min(16).max(100),req.get('idempotency-key'));
    const {destinationId,lines,note}=parse(z.object({destinationId:parseId,lines:linesSchema,note:z.string().trim().max(300).optional()}),req.body);
    const created=await serial(async tx=>{
      if(req.user.role!=='ADMIN'&&!await canManage(tx,req.user.id,req.params.id))throw fail(404,'Warehouse not found.');
      const prior=await tx.stockTransfer.findUnique({where:{idempotencyKey},include:{lines:true}});if(prior)return prior;
      if(req.params.id===destinationId)throw fail(400,'Choose a different destination warehouse.');
      const destination=await tx.warehouse.findFirst({where:{id:destinationId,active:true}});if(!destination)throw fail(404,'Destination warehouse not found.');
      for(const line of lines){
        const stock=await tx.warehouseInventory.findUnique({where:{warehouseId_productId:{warehouseId:req.params.id,productId:line.productId}}});
        if(!stock||stock.quantity-stock.reserved<line.quantity)throw fail(409,'Insufficient available stock for transfer.');
        const changed=await tx.warehouseInventory.updateMany({where:{id:stock.id,quantity:stock.quantity,reserved:stock.reserved},data:{reserved:{increment:line.quantity}}});
        if(!changed.count)throw fail(409,'Stock changed. Retry the transfer.');
      }
      const transfer=await tx.stockTransfer.create({data:{sourceId:req.params.id,destinationId,createdById:req.user.id,idempotencyKey,note,
        lines:{create:lines}}});
      for(const line of lines){const stock=await tx.warehouseInventory.findUnique({where:{warehouseId_productId:{warehouseId:req.params.id,productId:line.productId}}});await tx.warehouseStockEvent.create({data:{inventoryId:stock.id,productId:line.productId,delta:0,reason:'TRANSFER_RESERVED',reference:transfer.id,actorId:req.user.id}});}
      return transfer;
    });res.status(201).json(created);
  });
  route('post','/stock-transfers/:id/dispatch',['ADMIN','WAREHOUSE_MANAGER'],async(req,res)=>{
    res.json(await serial(async tx=>{
      const row=await tx.stockTransfer.findUnique({where:{id:req.params.id},include:{lines:true}});if(!row)throw fail(404,'Transfer not found.');
      if(req.user.role!=='ADMIN'&&!await canManage(tx,req.user.id,row.sourceId))throw fail(404,'Transfer not found.');
      if(row.status!=='REQUESTED')throw fail(409,'Transfer is not awaiting dispatch.');
      for(const line of row.lines){const stock=await tx.warehouseInventory.findUnique({where:{warehouseId_productId:{warehouseId:row.sourceId,productId:line.productId}}});if(!stock||stock.reserved<line.quantity||stock.quantity<line.quantity)throw fail(409,'Reserved source stock is inconsistent.');await tx.warehouseInventory.update({where:{id:stock.id},data:{quantity:{decrement:line.quantity},reserved:{decrement:line.quantity}}});await tx.warehouseStockEvent.create({data:{inventoryId:stock.id,productId:line.productId,delta:-line.quantity,reason:'TRANSFER_DISPATCHED',reference:row.id,actorId:req.user.id}});}
      return tx.stockTransfer.update({where:{id:row.id},data:{status:'DISPATCHED',dispatchedAt:new Date()}});
    }));
  });
  route('post','/stock-transfers/:id/receive',['ADMIN','WAREHOUSE_MANAGER'],async(req,res)=>{
    res.json(await serial(async tx=>{
      const row=await tx.stockTransfer.findUnique({where:{id:req.params.id},include:{lines:true}});if(!row)throw fail(404,'Transfer not found.');
      if(req.user.role!=='ADMIN'&&!await canManage(tx,req.user.id,row.destinationId))throw fail(404,'Transfer not found.');
      if(row.status!=='DISPATCHED')throw fail(409,'Transfer is not awaiting receipt.');
      const destination=await tx.warehouse.findUnique({where:{id:row.destinationId}});
      for(const line of row.lines){
        if(destination?.maxCapacity!=null){const total=await tx.warehouseInventory.aggregate({where:{warehouseId:destination.id},_sum:{quantity:true}});if((total._sum.quantity||0)+line.quantity>destination.maxCapacity)throw fail(409,'Receiving this transfer would exceed destination capacity.');}
        const key={warehouseId_productId:{warehouseId:row.destinationId,productId:line.productId}};const stock=await tx.warehouseInventory.upsert({where:key,create:{warehouseId:row.destinationId,productId:line.productId,quantity:line.quantity},update:{quantity:{increment:line.quantity}}});await tx.warehouseStockEvent.create({data:{inventoryId:stock.id,productId:line.productId,delta:line.quantity,reason:'TRANSFER_RECEIVED',reference:row.id,actorId:req.user.id}});
      }
      return tx.stockTransfer.update({where:{id:row.id},data:{status:'RECEIVED',receivedAt:new Date()}});
    }));
  });
  route('post','/stock-transfers/:id/cancel',['ADMIN','WAREHOUSE_MANAGER'],async(req,res)=>{
    res.json(await serial(async tx=>{
      const row=await tx.stockTransfer.findUnique({where:{id:req.params.id},include:{lines:true}});if(!row)throw fail(404,'Transfer not found.');
      if(req.user.role!=='ADMIN'&&!await canManage(tx,req.user.id,row.sourceId))throw fail(404,'Transfer not found.');
      if(row.status!=='REQUESTED')throw fail(409,'Only a requested transfer can be cancelled.');
      for(const line of row.lines){const key={warehouseId_productId:{warehouseId:row.sourceId,productId:line.productId}};const stock=await tx.warehouseInventory.findUnique({where:key});if(!stock||stock.reserved<line.quantity)throw fail(409,'Reserved source stock is inconsistent.');await tx.warehouseInventory.update({where:{id:stock.id},data:{reserved:{decrement:line.quantity}}});await tx.warehouseStockEvent.create({data:{inventoryId:stock.id,productId:line.productId,delta:0,reason:'TRANSFER_RELEASED',reference:row.id,actorId:req.user.id}});}
      return tx.stockTransfer.update({where:{id:row.id},data:{status:'CANCELLED'}});
    }));
  });
}
