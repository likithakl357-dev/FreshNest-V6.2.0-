const cache=new Map();
const load=url=>{
  if(!cache.has(url)){
    const task=new Promise((resolve,reject)=>{
      const element=document.createElement('script');element.src=url;element.async=true;
      element.onload=resolve;element.onerror=()=>{element.remove();reject(Error('Provider could not load.'));};
      document.head.append(element);
    });
    cache.set(url,task);task.catch(()=>cache.delete(url));
  }
  return cache.get(url);
};
export const nativeGoogleAvailable=()=>false;
export const nativePaymentAvailable=()=>true;
export async function googleCredential(){throw Error('Sign in with Google in the FreshNest website or installed app.');}
export async function openPayment(options){
  await load('https://checkout.razorpay.com/v1/checkout.js');
  return new Promise((resolve,reject)=>{
    const checkout=new window.Razorpay({...options,handler:resolve,modal:{ondismiss:()=>reject(Error('Checkout closed. You can resume from Orders.'))}});
    checkout.open();
  });
}
