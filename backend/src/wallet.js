import {z} from 'zod';
import {auth,roles} from './middleware/auth.js';
import {prisma} from './db.js';
import {asyncHandler} from './utils/http.js';

export async function moveWallet(tx,{userId,deltaPaise,reference,kind,reason,actorId=null,orderId=null}){
  const delta=BigInt(deltaPaise);
  if(delta===0n)return;
  if(delta>0n){
    await tx.walletAccount.upsert({where:{userId},create:{userId,balancePaise:delta},update:{balancePaise:{increment:delta}}});
  }else{
    const changed=await tx.walletAccount.updateMany({where:{userId,balancePaise:{gte:-delta}},data:{balancePaise:{increment:delta}}});
    if(!changed.count)throw Object.assign(new Error('Insufficient FreshNest Money balance.'),{status:409});
  }
  await tx.walletEntry.create({data:{userId,deltaPaise:delta,reference,kind,reason,actorId,orderId}});
}
export function registerWallet(app,parse,serial){
  app.get('/api/wallet',auth,asyncHandler(async(req,res)=>{
    const {page,kind}=parse(z.object({page:z.coerce.number().int().positive().max(100000).default(1),kind:z.enum(['ADJUSTMENT','PURCHASE','REFUND','TOPUP']).optional()}),req.query);
    const where={userId:req.user.id,...(kind?{kind}:{})};
    const [account,rows,count]=await prisma.$transaction([
      prisma.walletAccount.findUnique({where:{userId:req.user.id}}),
      prisma.walletEntry.findMany({where,orderBy:[{createdAt:'desc'},{id:'asc'}],skip:(page-1)*30,take:30}),
      prisma.walletEntry.count({where})
    ],{isolationLevel:'RepeatableRead'});
    res.json({balancePaise:String(account?.balancePaise||0),count,rows:rows.map(({deltaPaise,actorId,userId,...r})=>({...r,deltaPaise:String(deltaPaise)}))});
  }));
  app.get('/api/admin/wallet/summary',auth,roles('ADMIN'),asyncHandler(async(req,res)=>{
    const [accounts,ledger]=await prisma.$transaction([
      prisma.walletAccount.aggregate({_sum:{balancePaise:true},_count:true}),
      prisma.walletEntry.groupBy({by:['kind'],_sum:{deltaPaise:true}})
    ],{isolationLevel:'RepeatableRead'});
    const balance=accounts._sum.balancePaise||0n,total=ledger.reduce((v,r)=>v+r._sum.deltaPaise,0n);
    res.json({accounts:accounts._count,balance:String(balance),difference:String(balance-total),totals:Object.fromEntries(ledger.map(r=>[r.kind,String(r._sum.deltaPaise)]))});
  }));
  app.post('/api/admin/wallet/credit',auth,roles('ADMIN'),asyncHandler(async(req,res)=>{
    const input=parse(z.object({email:z.email(),amountPaise:z.number().int().positive().max(100000000),reference:z.string().trim().min(3).max(100),reason:z.string().trim().min(3).max(300)}),req.body);
    await serial(async tx=>{
      const user=await tx.user.findFirst({where:{loginEmail:{equals:input.email,mode:'insensitive'},role:'CUSTOMER',isActive:true}});
      if(!user)throw Object.assign(new Error('Active registered customer not found.'),{status:404});
      const ref='admin:'+input.reference;
      if(await tx.walletEntry.findUnique({where:{reference:ref}}))throw Object.assign(new Error('This adjustment reference has already been used.'),{status:409});
      await moveWallet(tx,{userId:user.id,deltaPaise:input.amountPaise,reference:ref,kind:'ADJUSTMENT',reason:input.reason,actorId:req.user.id});
      await tx.auditLog.create({data:{entity:'Wallet',entityId:user.id,userId:req.user.id,action:'CREDIT',metadata:{reference:ref,amountPaise:input.amountPaise}}});
    });res.status(201).json({ok:true});
  }));
}
