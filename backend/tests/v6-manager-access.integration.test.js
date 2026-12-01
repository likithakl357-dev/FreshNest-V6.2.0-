import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import { once } from 'node:events';
import { prisma } from '../src/db.js';
import { adminWriteGuard } from '../src/middleware/auth.js';
import { registerWarehouses } from '../src/warehouses.js';

const databaseUrl=process.env.FRESHNEST_V6_QA_DATABASE_URL;
test('warehouse creation and store/warehouse manager scopes are database-backed', {skip:!databaseUrl}, async()=>{
  if(databaseUrl)process.env.DATABASE_URL=databaseUrl;
  process.env.JWT_SECRET='freshnest-v6-isolated-test-secret-only-never-deploy';
  const parse=(schema,data)=>{const result=schema.safeParse(data);if(!result.success)throw Object.assign(new Error(result.error.issues.map(issue=>issue.message).join('; ')),{status:400});return result.data;};
  const suffix=Date.now().toString(36)+Math.random().toString(36).slice(2,8);
  const admin=await prisma.user.create({data:{loginEmail:`admin-${suffix}@example.test`,role:'ADMIN'}});
  const storeManager=await prisma.user.create({data:{loginEmail:`store-${suffix}@example.test`}});
  const warehouseManager=await prisma.user.create({data:{loginEmail:`warehouse-${suffix}@example.test`}});
  const unauthorized=await prisma.user.create({data:{loginEmail:`other-${suffix}@example.test`}});
  const sellerUser=await prisma.user.create({data:{loginEmail:`seller-${suffix}@example.test`,role:'SELLER'}});
  const seller=await prisma.seller.create({data:{userId:sellerUser.id,storeName:`Test ${suffix}`,approved:true}});
  const store=await prisma.store.create({data:{sellerId:seller.id,name:`Test store ${suffix}`,address:'1 Test Street, City, State',pins:['600001'],active:true}});
  const brand=await prisma.brand.create({data:{name:`QA ${suffix}`}});const category=await prisma.category.create({data:{name:`QA ${suffix}`}});
  const product=await prisma.product.create({data:{id:`qa-${suffix}`,name:`QA product ${suffix}`,brandId:brand.id,categoryId:category.id,unit:'each',price:100,discount:0,gst:0}});
  const previousAdminEmail=process.env.ADMIN_EMAIL;process.env.ADMIN_EMAIL=admin.loginEmail;
  const auth=(user,adminMfaAt)=>'Bearer '+jwt.sign({sub:user.id,version:user.sessionVersion,...(adminMfaAt?{adminMfaAt}:{})},process.env.JWT_SECRET,{algorithm:'HS256'});
  const app=express();app.use(express.json());app.use('/api/admin',adminWriteGuard);registerWarehouses(app,parse);
  const server=app.listen(0,'127.0.0.1');
  let warehouse,otherWarehouse;
  try{
    await once(server,'listening');const base=`http://127.0.0.1:${server.address().port}`;
    const create=await fetch(base+'/api/admin/warehouses',{method:'POST',headers:{Authorization:auth(admin,Math.floor(Date.now()/1000)),'Content-Type':'application/json'},body:JSON.stringify({code:`QA-${suffix}`.toUpperCase(),name:'Isolated QA warehouse',type:'REGIONAL',contactName:'QA Contact',contactPhone:'9876543210',email:'warehouse@example.test',address:'1 Test Street, City, State',city:'Chennai',state:'Tamil Nadu',pin:'600001',pins:['600001'],latitude:13.0827,longitude:80.2707,radiusKm:20,maxCapacity:5,timezone:'Asia/Kolkata',priority:8})});
    assert.equal(create.status,201);warehouse=await create.json();
    assert.equal(warehouse.type,'REGIONAL');assert.equal(warehouse.maxCapacity,5);assert.equal(warehouse.priority,8);
    otherWarehouse=await prisma.warehouse.create({data:{code:`QB-${suffix}`.toUpperCase(),name:'Unassigned QA warehouse',address:'2 Test Street, City, State',pins:['600002']}});
    const assignWarehouse=await fetch(`${base}/api/admin/warehouses/${warehouse.id}/managers/${warehouseManager.id}`,{method:'PUT',headers:{Authorization:auth(admin,Math.floor(Date.now()/1000))}});
    assert.equal(assignWarehouse.status,200);
    const freshWarehouseManager=await prisma.user.findUnique({where:{id:warehouseManager.id}});
    const assignedWarehouses=await fetch(base+'/api/warehouses',{headers:{Authorization:auth(freshWarehouseManager)}});
    const warehouseRows=await assignedWarehouses.json();assert.equal(assignedWarehouses.status,200,JSON.stringify(warehouseRows));
    assert.deepEqual(warehouseRows.map(row=>row.id),[warehouse.id]);
    const tooMuch=await fetch(`${base}/api/warehouses/${warehouse.id}/inventory/${product.id}`,{method:'PUT',headers:{Authorization:auth(freshWarehouseManager),'Content-Type':'application/json'},body:JSON.stringify({quantity:6,reason:'QA capacity check'})});assert.equal(tooMuch.status,409,await tooMuch.clone().text());
    const allowedStock=await fetch(`${base}/api/warehouses/${warehouse.id}/inventory/${product.id}`,{method:'PUT',headers:{Authorization:auth(freshWarehouseManager),'Content-Type':'application/json'},body:JSON.stringify({quantity:4,reason:'QA initial stock'})});assert.equal(allowedStock.status,200);assert.equal((await allowedStock.json()).quantity,4);
    const forbiddenStock=await fetch(`${base}/api/warehouses/${otherWarehouse.id}/inventory`,{headers:{Authorization:auth(freshWarehouseManager)}});
    assert.equal(forbiddenStock.status,404);

    const assignStore=await fetch(`${base}/api/admin/stores/${store.id}/managers/${storeManager.id}`,{method:'PUT',headers:{Authorization:auth(admin,Math.floor(Date.now()/1000))}});
    assert.equal(assignStore.status,200);
    const freshStoreManager=await prisma.user.findUnique({where:{id:storeManager.id}});
    const assignedStores=await fetch(base+'/api/manager/stores',{headers:{Authorization:auth(freshStoreManager)}});
    assert.deepEqual((await assignedStores.json()).map(row=>row.id),[store.id]);
    const linkStore=await fetch(`${base}/api/admin/warehouses/${warehouse.id}/stores/${store.id}`,{method:'PUT',headers:{Authorization:auth(admin,Math.floor(Date.now()/1000)),'Content-Type':'application/json'},body:JSON.stringify({primary:true,priority:4})});
    assert.equal(linkStore.status,200);
    const updated=await fetch(`${base}/api/admin/warehouses/${warehouse.id}`,{method:'PATCH',headers:{Authorization:auth(admin,Math.floor(Date.now()/1000)),'Content-Type':'application/json'},body:JSON.stringify({active:false,temporarilyClosed:true})});
    assert.equal(updated.status,200);const saved=await updated.json();assert.equal(saved.active,false);assert.equal(saved.temporarilyClosed,true);
    const noAssignment=await fetch(base+'/api/manager/stores',{headers:{Authorization:auth(unauthorized)}});
    assert.equal(noAssignment.status,403);
  }finally{
    await new Promise(resolve=>server.close(resolve));
    if(otherWarehouse)await prisma.warehouse.delete({where:{id:otherWarehouse.id}});
    if(warehouse){await prisma.warehouseStockEvent.deleteMany({where:{inventory:{warehouseId:warehouse.id}}});await prisma.warehouseInventory.deleteMany({where:{warehouseId:warehouse.id}});}
    if(warehouse)await prisma.warehouse.delete({where:{id:warehouse.id}});
    await prisma.store.delete({where:{id:store.id}});
    await prisma.product.delete({where:{id:product.id}});await prisma.brand.delete({where:{id:brand.id}});await prisma.category.delete({where:{id:category.id}});
    await prisma.seller.delete({where:{id:seller.id}});
    await prisma.user.deleteMany({where:{id:{in:[admin.id,storeManager.id,warehouseManager.id,unauthorized.id,sellerUser.id]}}});
    if(previousAdminEmail===undefined)delete process.env.ADMIN_EMAIL;else process.env.ADMIN_EMAIL=previousAdminEmail;
    await prisma.$disconnect();
  }
});
