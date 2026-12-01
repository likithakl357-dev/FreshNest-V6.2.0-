import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const src=new URL('../../',import.meta.url);
const port=8263;
const url='http://127.0.0.1:'+port;
const server=spawn(process.execPath,[fileURLToPath(new URL('mobile/preview.mjs',src))],{cwd:fileURLToPath(new URL('website/',src)),env:{...process.env,FRESHNEST_PREVIEW_PORT:String(port)},windowsHide:true});
let browser;
try{
  for(let attempt=0;attempt<30;attempt++){
    try{if((await fetch(url,{signal:AbortSignal.timeout(1000)})).ok)break;}catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  browser=await chromium.launch({executablePath:process.env.FRESHNEST_CHROME||undefined,headless:true});
  const page=await browser.newPage({viewport:{width:390,height:850}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>localStorage.setItem('fn_signed_in','yes'));
  const address={id:'a1',label:'Home',line1:'Sample Street',city:'Chennai',pin:'600020',isDefault:true};
  const otherAddress={...address,id:'a2',label:'Work',line1:'Second Sample Street',isDefault:false};
  const product={id:'0-0',name:'Alphonso Mango',brand:'FreshNest',category:'Fruits & Vegetables',unit:'250 g',price:75,stock:9};
  const config={serviceAreas:[{pin:'600020',serviceable:true,eta:18}],fees:{freeDeliveryAbove:499},coupons:[]};
  const fixtures={'/products':{items:[product],pages:1},'/config':config,'/auth/me':{user:{id:'u1',name:'Test Shopper',role:'CUSTOMER'}},'/cart':{items:[{productId:'0-0',quantity:1}]},'/addresses':[address,otherAddress],'/orders':[],'/wishlist':{items:[]},'/checkout/quote':{items:[{productId:process.env.CHANGED_QUOTE==='true'?'0-0':'retired-product',productName:'A different item',quantity:1,unitPrice:75,lineTotal:75,taxRate:0}],stores:[],totals:{subtotal:75,discount:0,deliveryFee:20,handlingFee:5,taxTotal:0,tip:0,total:100},delivery:{etaMinutes:19}}};
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname.slice(4);
    return route.fulfill({json:fixtures[path]??{},status:path in fixtures?200:404});
  });
  await page.goto(url+'/#/checkout');
  const alert=page.getByRole('alert').filter({hasText:'An item in this basket is unavailable or has changed'});
  await alert.waitFor();
  assert.equal(await page.getByRole('button',{name:/Place order/}).last().isDisabled(),true);
  assert.deepEqual(errors,[]);
  console.log('Checkout catalogue drift is blocked without a rendering crash.');

}finally{
  await browser?.close();
  server.kill();
}


