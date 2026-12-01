import 'dotenv/config';
import {prisma} from '../src/db.js';
import {expirePaymentReservations,reconcilePendingPayments} from '../src/razorpay.js';
try{
  const released=await expirePaymentReservations();
  const result=await reconcilePendingPayments();
  const reviewQueue=await prisma.payment.count({where:{provider:'RAZORPAY',status:'PENDING',order:{status:'PENDING'},
    OR:[{initClaimedAt:{not:null}},{reservationExpiresAt:null},{reservationTracked:false},{checkoutOrderId:{not:null}}]}});
  console.log('Payment reconciliation',JSON.stringify({...result,released,reviewQueue}));
  await prisma.verifiedWebhook.deleteMany({where:{state:'COMPLETED',createdAt:{lt:new Date(Date.now()-30*86400000)}}});
  await prisma.securityCounter.deleteMany({where:{expiresAt:{lt:new Date()}}});
  await prisma.deliveryLocation.deleteMany({where:{OR:[{recordedAt:{lt:new Date(Date.now()-86400000)}},
    {assignment:{status:{in:['DELIVERED','CANCELLED','REJECTED']}}}]}});
}finally{await prisma.$disconnect();}
