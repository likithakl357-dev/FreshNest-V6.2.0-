import test from 'node:test';
import assert from 'node:assert/strict';
import {assertWalletCapture} from '../src/razorpay.js';
test('wallet funding requires matching INR amount, order, identity and unrefunded capture',()=>{
 const row={gatewayOrderId:'order_test',amountPaise:10000};
 const payment={id:'pay_test',order_id:'order_test',currency:'INR',amount:10000,captured:true,status:'captured',amount_refunded:0};
 assert.equal(assertWalletCapture(payment,'pay_test',row),true);
 for(const changed of [{amount:9000},{currency:'USD'},{order_id:'order_other'},{id:'pay_other'}])
   assert.throws(()=>assertWalletCapture({...payment,...changed},'pay_test',row));
 for(const changed of [{amount_refunded:1},{captured:false},{status:'failed'}])
   assert.equal(assertWalletCapture({...payment,...changed},'pay_test',row),false);
});
