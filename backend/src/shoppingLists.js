import rateLimit from 'express-rate-limit';
import {serial,fail} from './operations.js';
import {counterStore} from './securityLimits.js';
import {z} from 'zod';
import {prisma} from './db.js';
import {auth} from './middleware/auth.js';
import {asyncHandler} from './utils/http.js';

const input=z.object({name:z.string().trim().min(1).max(60),text:z.string().trim().min(1).max(4500)});
const maxLists=50;
const writeLimit=rateLimit({windowMs:15*60000,limit:150,keyGenerator:req=>req.user.id,
  store:counterStore('shopping-list-account',15*60000),standardHeaders:'draft-7',legacyHeaders:false,
  message:{error:'You have made too many list changes. Please try again shortly.'}});
export function registerShoppingLists(app,parse){
  app.get('/api/shopping-lists',auth,asyncHandler(async(req,res)=>{
    res.json(await prisma.shoppingList.findMany({where:{userId:req.user.id},orderBy:{updatedAt:'desc'},take:maxLists}));
  }));
  app.put('/api/shopping-lists/:id',auth,writeLimit,asyncHandler(async(req,res)=>{
    const id=parse(z.string().uuid(),req.params.id);
    const data=parse(input,req.body);
    const userId=req.user.id;
    const row=await serial(async tx=>{
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId} FOR UPDATE`;
      const key={userId_id:{userId,id}};
      const existing=await tx.shoppingList.findUnique({where:key});
      if(existing)return tx.shoppingList.update({where:key,data});
      if(await tx.shoppingList.count({where:{userId}})>=maxLists)throw fail(409,'You can save up to 50 shopping lists. Delete a list to save a new one.');
      return tx.shoppingList.create({data:{userId,id,...data}});
    });
    res.json(row);
  }));
  app.delete('/api/shopping-lists/:id',auth,writeLimit,asyncHandler(async(req,res)=>{
    const id=parse(z.string().uuid(),req.params.id);
    await prisma.shoppingList.deleteMany({where:{id,userId:req.user.id}});
    res.json({ok:true});
  }));
}
