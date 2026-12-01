import {createHmac} from 'node:crypto';
import {prisma} from './db.js';

export async function incrementCounter(id,windowMs){
  const now=new Date();
  const expires=new Date(now.getTime()+windowMs);
  const [row]=await prisma.$queryRaw`
    INSERT INTO "SecurityCounter" ("id","hits","expiresAt") VALUES (${id},1,${expires})
    ON CONFLICT ("id") DO UPDATE SET
      "hits"=CASE WHEN "SecurityCounter"."expiresAt" <= ${now} THEN 1 ELSE "SecurityCounter"."hits"+1 END,
      "expiresAt"=CASE WHEN "SecurityCounter"."expiresAt" <= ${now} THEN ${expires} ELSE "SecurityCounter"."expiresAt" END
    RETURNING "hits","expiresAt"`;
  return {totalHits:row.hits,resetTime:row.expiresAt};
}
export function counterStore(namespace,windowMs){
  const id=key=>namespace+':'+createHmac('sha256',process.env.JWT_SECRET).update(key).digest('hex');
  return {
    prefix:namespace+':',
    increment:key=>incrementCounter(id(key),windowMs),
    decrement:key=>prisma.securityCounter.updateMany({where:{id:id(key),hits:{gt:0}},data:{hits:{decrement:1}}}),
    resetKey:key=>prisma.securityCounter.deleteMany({where:{id:id(key)}})
  };
}
