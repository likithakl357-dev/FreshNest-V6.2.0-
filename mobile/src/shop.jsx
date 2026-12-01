import React,{createContext,useContext,useEffect,useRef,useState} from 'react';
import { randomUUID } from 'expo-crypto';
import { api,storage } from './api';
import { bundledProducts,bundledCategories } from './catalogue';
import { cartRows,rowsToCart } from './domain.mjs';
const Context=createContext(null);
export const useShop=()=>useContext(Context);

export function ShopProvider({children}){
  const [state,setState]=useState({products:bundledProducts,categories:bundledCategories,live:false,loading:true,config:{serviceAreas:[],coupons:[]},user:null,token:null});
  const [guest,setGuest]=useState({id:null,items:{}});
  const [accountCart,setAccountCart]=useState({});
  const [notice,setNotice]=useState('');
  const [pendingCart,setPendingCart]=useState(0);
  const [error,setError]=useState('');
  const ref=useRef({guest:{id:null,items:{}},token:null,cart:{}});
  const timer=useRef(null);
  const queue=useRef(Promise.resolve());
  function announce(value){setNotice(value);clearTimeout(timer.current);timer.current=setTimeout(()=>setNotice(''),5000);}
  async function getCart(token){
    const data=await api('/cart',{token});
    const value=rowsToCart(data.items);
    if(ref.current.token===token){ref.current.cart=value;setAccountCart(value);}
  }
  async function loadCatalogue(){
    setError('');
    setState(prev=>({...prev,loading:true}));
    try{
      const [first,config]=await Promise.all([api('/products?limit=500&page=1'),api('/config')]);
      const rest=await Promise.all(Array.from({length:Math.max(0,first.pages-1)},(_,index)=>api('/products?limit=500&page='+(index+2))));
      setState(s=>({...s,loading:false,live:true,config,products:[...first.items,...rest.flatMap(page=>page.items)]}));
    }catch(err){
      setState(s=>({...s,loading:false,live:false}));setError(err.message);
    }
  }
  async function establish(token,user){
    ref.current.token=token;
    await storage.writeToken(token);
    const pending=ref.current.guest;
    if(pending.id&&cartRows(pending.items).length){
      try {
        await api('/cart/merge',{token,method:'POST',body:{mergeId:pending.id,items:cartRows(pending.items)}});
        if(ref.current.token!==token)return;
        ref.current.guest={id:null,items:{}};
        await storage.write('freshnest-guest',ref.current.guest);
        setGuest(ref.current.guest);
      } catch {
        announce('Your guest basket is saved on this device. Retry merging it from your cart.');
      }
    }
    if(ref.current.token!==token)return;
    setState(s=>({...s,token,user}));
    try{await getCart(token);}catch(err){announce(err.message);}
  }
  async function restore(){
    const saved=await storage.read('freshnest-guest',{id:null,items:{}});
    ref.current.guest=saved;setGuest(saved);
    const token=await storage.readToken().catch(()=>null);
    if(!token)return;
    try{const {user}=await api('/auth/me',{token});await establish(token,user);}
    catch(err){if(err.status===401)await storage.writeToken(null);else announce('Sign-in check could not finish. Retry when connected.');}
  }
  useEffect(()=>{loadCatalogue();restore();return()=>clearTimeout(timer.current);},[]);
  async function signOut(all=false){
    const token=ref.current.token;
    if(token){
      try{await api(all?'/auth/logout-all':'/auth/logout',{token,method:'POST'});}
      catch(err){if(err.status!==401)throw err;}
    }
    ref.current.token=null;ref.current.cart={};
    await storage.writeToken(null);
    setAccountCart({});setState(s=>({...s,user:null,token:null}));
  }
  function change(product,delta){
    const run=async()=>{
      const token=ref.current.token;
      const current=token?ref.current.cart:ref.current.guest.items;
      const old=current[product.id]||0;
      if(delta>0&&old>=Math.min(20,product.stock||0))throw Error('No more units are available.');
      const quantity=delta===null?0:delta>0?Math.min(20,product.stock,old+delta):Math.max(0,old+delta);
      if(token){
        await api('/cart/items/'+encodeURIComponent(product.id),{token,method:'PUT',body:{quantity}});
        await getCart(token);
      }else{
        const items={...current};if(quantity)items[product.id]=quantity;else delete items[product.id];
        const next={id:randomUUID(),items};
        await storage.write('freshnest-guest',next);
        ref.current.guest=next;setGuest(next);
      }
    };
    setPendingCart(n=>n+1);
    const task=queue.current.catch(()=>{}).then(run).finally(()=>setPendingCart(n=>n-1));
    queue.current=task.catch(error=>announce(error.message));
  }
  function addList(mergeId,items){
    const token=ref.current.token;
    const task=queue.current.catch(()=>{}).then(async()=>{
      if(ref.current.token!==token)throw Error('Your session changed. Try again.');
      if(token){
        await api('/cart/merge',{token,method:'POST',body:{mergeId,items}});
        await getCart(token);
      }else{
        const quantities={...ref.current.guest.items};
        for(const {productId,quantity} of items){
          const stock=state.products.find(p=>p.id===productId)?.stock||0;
          const previous=quantities[productId]||0;
          const next=Math.max(previous,Math.min(20,stock,previous+quantity));
          if(next>0)quantities[productId]=next;
        }
        const next={id:randomUUID(),items:quantities};
        await storage.write('freshnest-guest',next);
        ref.current.guest=next;setGuest(next);
      }
    });
    queue.current=task;
    return task;
  }
  const call=(path,opts)=>api(path,{...opts,token:state.token});
  return <Context.Provider value={{...state,error,notice,announce,loadCatalogue,establish,signOut,change,reorder:addList,addList,call,
    cart:state.token?accountCart:guest.items,cartBusy:pendingCart>0,pendingMerge:!!state.token&&cartRows(guest.items).length>0,
    retryMerge:()=>establish(state.token,state.user),refreshCart:()=>getCart(ref.current.token)}}>{children}</Context.Provider>;
}
