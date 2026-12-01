import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {z} from 'zod';
import {prisma} from './db.js';
import {auth,roles} from './middleware/auth.js';
import {asyncHandler} from './utils/http.js';
function key(){
  const text=process.env.SELLER_DOCUMENT_KEY_HEX||'';
  if(!/^[0-9a-f]{64}$/i.test(text))throw Object.assign(new Error('Private document storage requires configuration by the operator.'),{status:503});
  return Buffer.from(text,'hex');
}
const categories=['BUSINESS_REGISTRATION','FOOD_LICENCE','TAX_REGISTRATION','ADDRESS_PROOF'];
export function registerEvidence(app,parse,serial){
  const meta={id:true,category:true,mediaType:true,createdAt:true};
  app.get('/api/seller/evidence',auth,roles('CUSTOMER','SELLER'),asyncHandler(async(req,res)=>res.json(await prisma.sellerEvidence.findMany({where:{userId:req.user.id},select:meta}))));
  app.put('/api/seller/evidence',auth,roles('CUSTOMER'),asyncHandler(async(req,res)=>{
    const {category,payload}=parse(z.object({category:z.enum(categories),payload:z.string().max(850000).regex(/^[A-Za-z0-9+/]+={0,2}$/)}),req.body);
    const plain=Buffer.from(payload,'base64');
    const mediaType=plain.subarray(0,5).equals(Buffer.from('%PDF-'))?'application/pdf':plain.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'image/png':null;
    if(!mediaType||plain.length>614400) return res.status(400).json({error:'Choose a PDF or PNG up to 600 KiB.'});
    const userId=req.user.id,nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),nonce);
    cipher.setAAD(Buffer.from(userId+':'+category));const encrypted=Buffer.concat([cipher.update(plain),cipher.final()]);
    const fields={mediaType,nonce,encrypted,tag:cipher.getAuthTag(),createdAt:new Date()};
    await serial(async tx=>{
      const form=await tx.sellerApplication.findUnique({where:{userId}});
      if(!form||!['DRAFT','NEEDS_INFO'].includes(form.status))throw Object.assign(new Error('Save a draft before uploading; submitted evidence is locked.'),{status:409});
      await tx.sellerEvidence.upsert({where:{userId_category:{userId,category}},create:{userId,category,...fields},update:fields});
    });res.json({ok:true});
  }));
  app.get('/api/admin/seller-evidence/:userId',auth,roles('ADMIN'),asyncHandler(async(req,res)=>res.json(await prisma.sellerEvidence.findMany({where:{userId:req.params.userId},select:meta}))));
  app.post('/api/admin/seller-evidence/:id/read',auth,roles('ADMIN'),asyncHandler(async(req,res)=>{
    const r=await prisma.sellerEvidence.findUniqueOrThrow({where:{id:req.params.id}});
    const cipher=createDecipheriv('aes-256-gcm',key(),r.nonce);cipher.setAuthTag(r.tag);cipher.setAAD(Buffer.from(r.userId+':'+r.category));
    const payload=Buffer.concat([cipher.update(r.encrypted),cipher.final()]).toString('base64');
    await prisma.auditLog.create({data:{userId:req.user.id,entity:'SellerEvidence',entityId:r.id,action:'READ'}});
    res.set('Cache-Control','no-store').json({payload,ext:r.mediaType==='image/png'?'png':'pdf'});
  }));
}
