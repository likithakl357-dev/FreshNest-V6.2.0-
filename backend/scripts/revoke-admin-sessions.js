import 'dotenv/config';
import {prisma} from '../src/db.js';

try{
  const email=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if(!email)throw Error('Configure ADMIN_EMAIL first.');
  const revoked=await prisma.user.updateMany({where:{loginEmail:email,role:'ADMIN'},data:{sessionVersion:{increment:1}}});
  if(!revoked.count)throw Error('Configured administrator was not found.');
  console.log('Administrator sessions revoked.');
}finally{
  await prisma.$disconnect();
}
