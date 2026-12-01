import {randomBytes} from 'node:crypto';
import {z} from 'zod';
import {prisma} from './db.js';
import {auth,roles} from './middleware/auth.js';
import {asyncHandler} from './utils/http.js';
const day=86400000;
const error=(status,message)=>Object.assign(new Error(message),{status});
const live=now=>({active:true,starts:{lte:now},ends:{gt:now}});
export async function issueCards(tx,order){
  if(order.paymentStatus!=='PAID')return;
  const now=new Date();
  const invite=await tx.referralLink.findUnique({where:{customerId:order.userId}});
  const first=invite&&!(await tx.order.findFirst({where:{id:{not:order.id},userId:order.userId,status:{in:['DELIVERED','RETURNED']}}}));
  const campaigns=await tx.engagementCampaign.findMany({where:{...live(now),minOrder:{lte:order.total},OR:[{type:'LOYALTY'},...(first?[{type:'REFERRAL',id:invite.campaignId}]:[])]},orderBy:{id:'asc'}});
  for(const c of campaigns){
    const recipients=c.type==='LOYALTY'?[[order.userId,c.points]]:[[invite.referrerId,c.points],[order.userId,c.friendPoints]];
    const cost=recipients.reduce((n,[,points])=>n+points,0);
    if(await tx.rewardCard.count({where:{campaignId:c.id,orderId:order.id}}))continue;
    const reserved=await tx.engagementCampaign.updateMany({where:{id:c.id,committed:{lte:c.budget-cost}},data:{committed:{increment:cost}}});
    if(!reserved.count)continue;
    const unlockAt=new Date(now.getTime()+c.waitDays*day),expiresAt=new Date(unlockAt.getTime()+c.expiryDays*day);
    await tx.rewardCard.createMany({data:recipients.map(([userId,points])=>({userId,orderId:order.id,campaignId:c.id,points,unlockAt,expiresAt}))});
  }
}
export async function voidCards(tx,orderId){
  const cards=await tx.rewardCard.findMany({where:{orderId,voidedAt:null}});
  for(const card of cards){
    await tx.rewardCard.update({where:{id:card.id},data:{voidedAt:new Date()}});
    if(card.revealedAt)await tx.pointEntry.create({data:{userId:card.userId,cardId:card.id,amount:-card.points,kind:'RETURN'}});
  }
}
export function registerEngagement(app,parse,serial){
  const endpoint=(method,path,role,handler)=>app[method]('/api'+path,auth,roles(role),asyncHandler(handler));
  endpoint('get','/admin/reward-campaigns','ADMIN',async(req,res)=>res.json(await prisma.engagementCampaign.findMany({orderBy:{starts:'desc'},take:200})));
  endpoint('post','/admin/reward-campaigns','ADMIN',async(req,res)=>{
    const n=z.number().int().min(1).max(1000000);
    const v=parse(z.object({name:z.string().trim().min(2).max(100),type:z.enum(['LOYALTY','REFERRAL']),starts:z.iso.date(),ends:z.iso.date(),minOrder:n,points:n,friendPoints:n,budget:n,waitDays:z.number().int().min(0).max(365),expiryDays:n.max(365)}).refine(v=>v.starts<v.ends&&v.budget>=v.points+(v.type==='REFERRAL'?v.friendPoints:0),'Check dates and award budget.'),req.body);
    res.status(201).json(await prisma.engagementCampaign.create({data:{...v,starts:new Date(v.starts+'T00:00:00+05:30'),ends:new Date(v.ends+'T00:00:00+05:30')}}));
  });
  endpoint('patch','/admin/reward-campaigns/:id','ADMIN',async(req,res)=>res.json(await prisma.engagementCampaign.update({where:{id:req.params.id},data:parse(z.object({active:z.boolean()}),req.body)})));
  endpoint('get','/rewards','CUSTOMER',async(req,res)=>{
    const userId=req.user.id;
    const [cards,total,entries]=await prisma.$transaction([prisma.rewardCard.findMany({where:{userId},orderBy:{expiresAt:'desc'},take:100}),prisma.pointEntry.aggregate({where:{userId},_sum:{amount:true}}),prisma.pointEntry.findMany({where:{userId},orderBy:{createdAt:'desc'},take:100})],{isolationLevel:'RepeatableRead'});
    res.json({points:total._sum.amount||0,cards:cards.map(c=>({...c,points:c.revealedAt?c.points:undefined})),entries});
  });
  endpoint('post','/rewards/:id/reveal','CUSTOMER',async(req,res)=>res.json(await serial(async tx=>{
    const card=await tx.rewardCard.findFirst({where:{id:req.params.id,userId:req.user.id}});
    if(!card)throw error(404,'Reward not found.');
    if(card.voidedAt)throw error(409,'This order reward was reversed.');
    if(card.revealedAt)return {points:card.points};
    const now=new Date();
    if(now<card.unlockAt||now>=card.expiresAt)throw error(409,'Reward is outside its reveal period.');
    const order=await tx.order.findUnique({where:{id:card.orderId},select:{status:true,paymentStatus:true}});
    if(order?.status!=='DELIVERED'||order.paymentStatus!=='PAID'||await tx.refund.count({where:{orderId:card.orderId,status:{not:'FAILED'}}})||await tx.returnRequest.count({where:{orderId:card.orderId,status:{not:'REJECTED'}}}))throw error(409,'Order is no longer eligible.');
    await tx.rewardCard.update({where:{id:card.id},data:{revealedAt:now}});
    await tx.pointEntry.create({data:{userId:card.userId,cardId:card.id,kind:'REVEAL',amount:card.points}});
    return {points:card.points};
  })));
  endpoint('get','/referrals','CUSTOMER',async(req,res)=>{
    const userId=req.user.id;
    const code=await prisma.inviteCode.upsert({where:{userId},create:{userId,code:randomBytes(9).toString('hex')},update:{}});
    const campaigns=await prisma.engagementCampaign.findMany({where:{type:'REFERRAL',...live(new Date())},orderBy:{ends:'asc'}});
    const history=await prisma.referralLink.findMany({where:{referrerId:userId},select:{createdAt:true,campaignId:true},orderBy:{createdAt:'desc'},take:100});
    res.json({code:code.code,campaigns,history});
  });
  endpoint('post','/referrals','CUSTOMER',async(req,res)=>{
    const {code,campaignId}=parse(z.object({code:z.string().regex(/^[0-9a-f]{18}$/),campaignId:z.string().max(100)}),req.body);
    await serial(async tx=>{const userId=req.user.id,inviter=await tx.inviteCode.findUnique({where:{code}});
      if(!inviter||inviter.userId===userId)throw error(400,'Enter another customer’s valid code.');
      if(!await tx.engagementCampaign.findFirst({where:{id:campaignId,type:'REFERRAL',...live(new Date())}}))throw error(409,'Campaign is closed.');
      if(await tx.order.count({where:{userId}})||await tx.referralLink.findUnique({where:{customerId:userId}}))throw error(409,'Referrals must be registered once, before the first order.');
      await tx.referralLink.create({data:{customerId:userId,referrerId:inviter.userId,campaignId}});
    });res.status(201).json({ok:true});
  });
}
