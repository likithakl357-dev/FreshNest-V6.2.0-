import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import { ActivityIndicator, AppState, Linking, Modal, Platform, ScrollView, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { locateAddress } from './location';
import { useShop } from './shop';
import { Button, C, Empty, ErrorMessage, Field, Heading, Muted, Panel, Photo, ProductCard, Text, styles } from './ui';
import { cartRows, rupees, sellPrice } from './domain.mjs';
import { nativePaymentAvailable,openPayment } from './providers';

export function useResource(path){
  const {call,token}=useShop();
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const sequence=useRef(0),requestApi=useRef(call);
  requestApi.current=call;
  const refresh=useCallback(async()=>{
    if(!path||!token)return;
    const request=++sequence.current;
    setBusy(true);setError('');
    try{const value=await requestApi.current(path);if(sequence.current===request)setData(value);}
    catch(err){if(sequence.current===request)setError(err.message);}
    finally{if(sequence.current===request)setBusy(false);}
  },[path,token]);
  useEffect(()=>{
    setData(null);setError('');setBusy(false);
    refresh();
    const listener=AppState.addEventListener('change',state=>{if(state==='active')refresh();});
    return()=>{sequence.current++;listener.remove();};
  },[path,token,refresh]);
  return {data,error,busy,refresh};
}
export function ResourceState({resource}){
  if(resource.error)return <><ErrorMessage message={resource.error}/><Button label="Retry" soft onPress={resource.refresh}/></>;
  if(resource.busy&&!resource.data)return <ActivityIndicator accessibilityLabel="Loading"/>;
  return null;
}
export function AddressEditor({onSaved,existing,onCancel}){
  const {call}=useShop();
  const [draft,setDraft]=useState(existing||{line1:'',city:'',state:'',pin:'',phone:'',instructions:''});
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const edit=(key,value)=>setDraft(current=>({...current,[key]:value}));
  async function locate(){
    setBusy(true);setError('');
    try{
      const place=await locateAddress(call,coords=>setDraft(current=>({...current,...coords})));
      setDraft(current=>({...current,line1:place.text||current.line1,city:place.city||current.city,state:place.state||current.state,pin:place.pin||current.pin}));
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  async function save(){
    setError('');setBusy(true);
    try{
      if(!draft.line1.trim()||!draft.city.trim()||!draft.state.trim()||!/^\d{6}$/.test(draft.pin))throw Error('Enter an address, city, state, and six-digit PIN.');
      const address=await call('/addresses'+(existing?'/'+existing.id:''),{method:existing?'PUT':'POST',body:{
        label:draft.label||'Home',line1:draft.line1.trim(),city:draft.city.trim(),state:draft.state.trim(),pin:draft.pin,
        ...(draft.phone?{phone:draft.phone}:{}),...(draft.instructions?{instructions:draft.instructions}:{}),
        ...(Number.isFinite(draft.latitude)&&Number.isFinite(draft.longitude)?{latitude:draft.latitude,longitude:draft.longitude}:{})
      }});
      onSaved(address);
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <Panel><Heading>{existing?'Edit address':'Delivery address'}</Heading>
    <Button label="Use my location" soft disabled={busy} onPress={locate}/>
    <ErrorMessage message={error}/>
    <Field label="Street address" value={draft.line1} onChangeText={value=>edit('line1',value)}/>
    <View style={styles.row}>{['city','state'].map(key=><View key={key} style={{flex:1,minWidth:105}}><Field label={key==='city'?'City':'State'} value={draft[key]} onChangeText={value=>edit(key,value)}/></View>)}</View>
    <Field label="PIN code" value={draft.pin} onChangeText={value=>edit('pin',value.replace(/\D/g,'').slice(0,6))} keyboardType="number-pad"/>
    <Field label="Delivery phone (optional)" value={draft.phone||''} onChangeText={value=>edit('phone',value)} keyboardType="phone-pad"/>
    <Field label="Delivery instructions (optional)" value={draft.instructions||''} onChangeText={value=>edit('instructions',value)}/>
    <View style={styles.row}><Button label="Save address" busy={busy} onPress={save}/>{onCancel&&<Button label="Cancel" soft onPress={onCancel}/>}</View>
  </Panel>;
}

async function pay(call,order,user){
  const path='/orders/'+encodeURIComponent(order.orderNumber)+'/razorpay';
  const latest=await call(path+'/reconcile',{method:'POST'});
  if(latest.status==='PAID')return latest;
  const checkout=await call(path,{method:'POST'});
  if(checkout.status==='PAID')return checkout;
  const response=await openPayment({key:checkout.keyId,order_id:checkout.orderId,amount:checkout.amount,currency:checkout.currency,
    name:'FreshNest',description:'Order '+order.orderNumber,prefill:{name:user.name||'',email:user.email||'',contact:user.phone||''},theme:{color:'#286241'}});
  return call(path+'/verify',{method:'POST',body:response});
}

export function Checkout({go,preferredAddress,changeAddress,keyboard,visible=true}){
  const {call,cart,config,user,refreshCart,announce,products,change,live,cartBusy}=useShop();
  const addresses=useResource('/addresses');
  const [coupon,setCoupon]=useState('');
  const [draftCoupon,setDraftCoupon]=useState('');
  const [couponOpen,setCouponOpen]=useState(false);
  const [couponError,setCouponError]=useState('');
  const [checkingCoupon,setCheckingCoupon]=useState(false);
  const [tip,setTip]=useState('');
  const [gift,setGift]=useState(false);
  const [bag,setBag]=useState(false);
  const [addBilling,setAddBilling]=useState(false);
  const [billing,setBilling]=useState({gstin:'',name:'',address:''});
  const [method,setMethod]=useState('COD');
  const wallet=useResource(method==='FRESHNEST_MONEY'?'/wallet':null);
  useEffect(()=>{if(visible&&method==='FRESHNEST_MONEY')wallet.refresh();},[visible,method]);
  const [quote,setQuote]=useState(null);
  const [error,setError]=useState('');
  const [quoteError,setQuoteError]=useState('');
  const [busy,setBusy]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const orderAttempt=useRef(null);
  const submitting=useRef(false);
  const address=addresses.data?.find(row=>row.id===preferredAddress)||addresses.data?.find(row=>row.isDefault)||addresses.data?.[0];
  const options=config.checkoutOptions||{};
  const billingEnabled=options.gstin&&addBilling;
  const billingValid=!billingEnabled||(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(billing.gstin.trim())&&billing.name.trim().length>=2);
  const body={addressId:address?.id,couponCode:coupon||undefined,gift,tip:Number(tip)||0,...(bag&&Number.isInteger(options.bagFee)?{bag:true}:{})};
  const key=JSON.stringify([body,cart,refresh]);
  useEffect(()=>{
    let active=true;
    setQuoteError('');
    if(!address||!Object.keys(cart).length||body.tip>500)return;
    call('/checkout/quote',{method:'POST',body}).then(data=>{if(active)setQuote({key,data});})
      .catch(err=>{if(active)setQuoteError(err.message);});
    return()=>{active=false;};
  },[key]);
  const current=quote?.key===key?quote.data:null;
  const balance=wallet.data?Number(wallet.data.balancePaise):null;
  const walletBlocked=method==='FRESHNEST_MONEY'&&(balance===null||balance<(current?.totals.total||0)*100);
  const couponSubtotal=current?.totals.subtotal??cartRows(cart).reduce((total,row)=>{const product=products.find(p=>p.id===row.productId);return total+(product?sellPrice(product)*row.quantity:0);},0);
  const coupons=(config.coupons||[]).filter(row=>row.code.toLowerCase().includes(draftCoupon.toLowerCase()));
  const getCouponQuote=code=>call('/checkout/quote',{method:'POST',body:{...body,couponCode:code||undefined}});
  async function chooseCoupon(code){
    if(!address||checkingCoupon)return;
    setCheckingCoupon(true);setCouponError('');
    try{
      if(code)await getCouponQuote(code);
      else{
        const standard=await getCouponQuote();
        const candidates=(config.coupons||[]).filter(row=>!row.min||row.min<=standard.totals.subtotal).slice(0,12);
        const quotes=await Promise.allSettled(candidates.map(async row=>({code:row.code,total:(await getCouponQuote(row.code)).totals.total})));
        code=quotes.flatMap(q=>q.status==='fulfilled'?[q.value]:[]).filter(q=>q.total<standard.totals.total).sort((a,b)=>a.total-b.total)[0]?.code;
        if(!code)throw Error('No listed coupon lowers this basket total.');
      }
      setCoupon(code);setDraftCoupon('');setCouponOpen(false);
    }catch(error){setCouponError(error.message);}
    finally{setCheckingCoupon(false);}
  }
  async function place(){
    if(!current||walletBlocked||!billingValid||cartBusy||submitting.current)return;
    submitting.current=true;
    setBusy(true);setError('');
    try{
      const orderBody={...body,...(billingEnabled?{billing}:{}),paymentMethod:method,expectedTotal:current.totals.total};
      const signature=JSON.stringify([orderBody,cart]);
      if(orderAttempt.current?.signature!==signature)orderAttempt.current={signature,id:randomUUID()};
      const order=await call('/orders',{method:'POST',body:{...orderBody,idempotencyKey:orderAttempt.current.id}});
      await refreshCart().catch(()=>{});
      if(method==='RAZORPAY'){
        try{const result=await pay(call,order,user);announce(result.status==='PAID'?'Payment confirmed.':'Payment is pending.');}
        catch(err){announce(err.message||'Checkout closed. Resume payment from Orders.');}
      }
      go('order',order.orderNumber);
    }catch(err){setError(err.message);if(err.status===409)setRefresh(n=>n+1);}
    finally{submitting.current=false;setBusy(false);}
  }
  const [paymentPicker,setPaymentPicker]=useState(false);
  const [policy,setPolicy]=useState(false);
  const rows=cartRows(cart);
  const [dealTier,setDealTier]=useState(null);
  const eligibleDeals=products.filter(p=>p.stock>0&&p.discount>0&&!cart[p.id]);
  const related=eligibleDeals.filter(p=>dealTier===null||sellPrice(p)===dealTier).slice(0,8);
  const dealTiers=[29,49].filter(price=>eligibleDeals.some(p=>sellPrice(p)===price));
  const recommended=products.filter(p=>p.stock>0&&!cart[p.id]&&!related.some(item=>item.id===p.id)).slice(0,6);
  const methodName=method==='COD'?'Cash on delivery':method==='FRESHNEST_MONEY'?'FreshNest Money':'Razorpay · UPI, card and more';
  const checkoutShelf=(title,items)=>items.length>0&&<Panel><Heading>{title}</Heading>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>
      {items.map(product=><View key={product.id} style={{width:111}}>
        <ProductCard product={product} open={()=>go('product',product.id)} add={()=>change(product,1)} remove={()=>change(product,-1)} live={live} quantity={cart[product.id]||0}/>
      </View>)}
    </ScrollView>
  </Panel>;
  return <View style={{flex:1}}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{alignItems:'center'}}>
    <View style={{width:'100%',maxWidth:780,padding:12,gap:10}}>
      {current?.totals.discount>0&&<Panel style={{backgroundColor:C.washed}}><Text style={styles.label}>Coupon savings {rupees(current.totals.discount)}</Text></Panel>}
      {dealTiers.length>0&&<Panel><Heading>Price picks</Heading><View style={styles.row}>{[null,...dealTiers].map(price=><Button key={price??'all'} soft={dealTier!==price} label={price===null?'All':rupees(price)} onPress={()=>setDealTier(price)}/>)}</View></Panel>}
      {checkoutShelf('Offers on extra items',related)}
      <Panel><Heading>Your basket</Heading>
        {!rows.length&&<Muted>Your basket is empty.</Muted>}
        {rows.map(({productId,quantity})=>{
          const p=products.find(product=>product.id===productId);
          const item=current?.items.find(line=>line.productId===productId);
          if(!p)return <Muted key={productId}>{item?.productName||'Unavailable product'} · {quantity}</Muted>;
          return <View key={productId} style={styles.spread}>
            <Photo product={p} style={{height:48,width:48}}/>
            <View style={{flex:1,minWidth:0}}><Text style={styles.label}>{p.name}</Text><Muted>{p.unit} · {rupees(item?.lineTotal??sellPrice(p)*quantity)}</Muted></View>
            <Button soft label="−" onPress={()=>change(p,-1)} style={{paddingHorizontal:11}}/>
            <Text>{quantity}</Text>
            <Button soft label="+" disabled={!live||quantity>=Math.min(20,p.stock)} onPress={()=>change(p,1)} style={{paddingHorizontal:11}}/>
          </View>;
        })}
        <Button soft label="Add more items" onPress={()=>go('search')}/>
      </Panel>
      <Panel><Heading>Savings and coupons</Heading>
        {!!coupon&&<Muted>Selected coupon {coupon}</Muted>}
        <Button soft label="Browse and apply coupons" disabled={!address} onPress={()=>{setDraftCoupon('');setCouponError('');setCouponOpen(true);}}/>
        {!!coupon&&<Button soft label="Remove coupon" onPress={()=>setCoupon('')}/>}
      </Panel>
      {checkoutShelf('Something to add?',recommended)}
      <Panel><Heading>Packing</Heading><Button soft label={gift?'Remove gift packing':'Add gift packing'} onPress={()=>setGift(!gift)}/>
        {Number.isInteger(options.bagFee)&&<Button soft label={bag?'Remove shopping bag':'Add shopping bag · '+rupees(options.bagFee)} onPress={()=>setBag(v=>!v)}/>}
      </Panel>
      {options.gstin&&<Panel><Heading>GSTIN billing details</Heading><Button soft label={addBilling?'Remove GSTIN details':'Add GSTIN details'} onPress={()=>setAddBilling(v=>!v)}/>
        {addBilling&&<><Field label="GSTIN" value={billing.gstin} maxLength={15} autoCapitalize="characters" onChangeText={v=>setBilling(prev=>({...prev,gstin:v.toUpperCase().trim()}))}/>
          <Field label="Billing name" value={billing.name} maxLength={120} onChangeText={v=>setBilling(prev=>({...prev,name:v}))}/>
          <Field label="Billing address (optional)" value={billing.address} maxLength={300} onChangeText={v=>setBilling(prev=>({...prev,address:v}))}/>
          {!billingValid&&<Muted>Enter a valid GSTIN format and billing name to continue.</Muted>}
        </>}
      </Panel>}
      <Panel><Heading>Bill details</Heading>
        {current&&Object.entries({'Item total':'subtotal','Coupon discount':'discount','Handling fee':'handlingFee','Small cart fee':'smallCartFee','Gift packing':'giftFee','Shopping bag':'bagFee'})
          .filter(([,field])=>Number.isFinite(current.totals[field])).map(([label,field])=><View key={field} style={styles.spread}><Text>{label}</Text><Text style={styles.label}>{field==='discount'&&current.totals[field]>0?'−':''}{rupees(current.totals[field])}</Text></View>)}
        <Field label="Delivery partner tip (₹0–500)" value={tip} onChangeText={value=>setTip(value.replace(/\D/g,'').slice(0,3))} keyboardType="number-pad"/>
        <View style={styles.row}>{[0,10,20,50].map(value=><Button key={value} soft={Number(tip)!==value} label={value===0?'No tip':rupees(value)} onPress={()=>setTip(String(value))}/>)}</View>
        {current&&<><View style={styles.spread}><Text>Delivery fee</Text><Text style={styles.label}>{rupees(current.totals.deliveryFee)}</Text></View><View style={styles.spread}><Text style={styles.label}>To pay</Text><Text style={styles.label}>{rupees(current.totals.total)}</Text></View></>}
        {current?.stores?.length>0&&<Muted>Fulfilled by {current.stores.map(store=>store.name).join(', ')}</Muted>}
        {!address&&<Muted>Choose an address for your final bill.</Muted>}
        {address&&!current&&rows.length>0&&!quoteError&&<Muted>{Number(tip)>500?'Tip cannot exceed ₹500.':'Updating your bill…'}</Muted>}
        <ErrorMessage message={quoteError}/>
        {!!quoteError&&<Button soft label="Retry quote" onPress={()=>setRefresh(n=>n+1)}/>}
      </Panel>
      <Panel><Heading>Cancellation and refunds</Heading><Muted>Pending and confirmed orders can be cancelled from My orders.</Muted>
        <Button soft label={policy?'Hide cancellation policy':'Read cancellation policy'} onPress={()=>setPolicy(v=>!v)}/>
        {policy&&<><Muted>Contact FreshNest support for orders further along in preparation and for returns or refunds.</Muted><Button soft label="Open help and support" onPress={()=>go('support')}/></>}
      </Panel>
    </View>
    </ScrollView>
    <Modal visible={couponOpen} animationType="none" onRequestClose={()=>{if(!checkingCoupon)setCouponOpen(false);}}>
      <ScrollView contentContainerStyle={{padding:16,gap:12,paddingTop:45}} keyboardShouldPersistTaps="handled">
        <Heading>Coupons</Heading><Button soft label="Close coupons" disabled={checkingCoupon} onPress={()=>setCouponOpen(false)}/>
        <Field label="Search or enter a coupon code" value={draftCoupon} onChangeText={setDraftCoupon} maxLength={30} autoCapitalize="characters"/>
        <Button label="Apply entered code" disabled={!draftCoupon.trim()} busy={checkingCoupon} onPress={()=>chooseCoupon(draftCoupon.trim().toUpperCase())}/>
        <Button soft label="Find best coupon" disabled={checkingCoupon} onPress={()=>chooseCoupon()}/>
        <ErrorMessage message={couponError}/>
        {[true,false].map(eligible=><View key={String(eligible)} style={{gap:8}}><Heading>{eligible?'Meets basket minimum':'Below basket minimum'}</Heading>
          {coupons.filter(row=>(couponSubtotal>=(row.min||0))===eligible).map(row=><Panel key={row.code}><Text style={styles.label}>{row.code}</Text><Muted>{row.title||row.description}{row.firstOrderOnly?' · First order only':''}</Muted>
            {eligible?<Button soft label={'Apply '+row.code} disabled={checkingCoupon} onPress={()=>chooseCoupon(row.code)}/>:<Muted>Add {rupees(row.min-couponSubtotal)} to meet the minimum.</Muted>}
          </Panel>)}
        </View>)}
      </ScrollView>
    </Modal>
    {!keyboard&&<Panel style={{width:'100%',maxWidth:780,alignSelf:'center',borderRadius:0}}>
      <ResourceState resource={addresses}/>
      <View style={styles.spread}>
        <View style={{flex:1,minWidth:0}}>
          <Text style={styles.label}>{address ? 'Delivering to '+(address.label||'your address') : 'Select delivery address'}</Text>
          {address&&<Text numberOfLines={1} style={{color:C.muted}}>{[address.line1,address.city].filter(Boolean).join(', ')}</Text>}
        </View>
        <Button soft label={address?'Change address':'Choose address'} onPress={changeAddress}/>
      </View>
      <ErrorMessage message={error}/>
      <View style={styles.spread}><View style={{flex:1}}><Muted>Pay using</Muted><Text style={styles.label}>{methodName}</Text></View>
        <Button soft label={paymentPicker?'Close':'Change'} disabled={busy} onPress={()=>setPaymentPicker(v=>!v)}/></View>
      {paymentPicker&&<View style={styles.row}>
        <Button label="Cash on delivery" soft={method!=='COD'} onPress={()=>{setMethod('COD');setPaymentPicker(false);}}/>
        <Button label="FreshNest Money" soft={method!=='FRESHNEST_MONEY'} onPress={()=>{setMethod('FRESHNEST_MONEY');setPaymentPicker(false);}}/>
        {config.onlinePayments&&nativePaymentAvailable()&&<Button label="Razorpay" soft={method!=='RAZORPAY'} onPress={()=>{setMethod('RAZORPAY');setPaymentPicker(false);}}/>}
      </View>}
      {method==='FRESHNEST_MONEY'&&<View style={{gap:6}}>
        <Muted>{wallet.error|| (balance===null?'Checking wallet balance…':'Wallet balance '+rupees(balance/100))}</Muted>
        {walletBlocked&&<Button soft label="Open FreshNest Money" onPress={()=>go('wallet','checkout')}/>}
      </View>}
      <Button style={{backgroundColor:C.cart,borderColor:C.cart}} label={(method==='RAZORPAY'?'Continue to payment':'Place order')+(current?' · '+rupees(current.totals.total):'')} disabled={!current||walletBlocked||!rows.length||!billingValid||cartBusy} busy={busy} onPress={place}/>
    </Panel>}
  </View>;
}


async function shareReceipt(order){
  const {PDFDocument,StandardFonts}=await import('pdf-lib');
  const document=await PDFDocument.create();
  const font=await document.embedFont(StandardFonts.Helvetica);
  let page=document.addPage(), y=775;
  const line=(value,size=11)=>{
    if(y<45){page=document.addPage();y=775;}
    page.drawText(String(value).replace(/[^\x20-\x7e]/g,' ').slice(0,95),{x:38,y,size,font});
    y-=size+9;
  };
  line('FreshNest order receipt',22);line(order.orderNumber+' | '+new Date(order.createdAt).toLocaleDateString());
  for(const item of order.items||[])line(item.productName+' x '+item.quantity+' | INR '+item.lineTotal);
  line('Subtotal: INR '+order.subtotal);line('Discount: INR '+order.discount);line('Delivery: INR '+order.deliveryFee);
  line('Handling: INR '+order.handlingFee);line('Small-basket fee: INR '+order.smallCartFee);line('Gift packing: INR '+order.giftFee);
  if(order.checkoutDetails?.bagFee!=null)line('Shopping bag: INR '+order.checkoutDetails.bagFee);
  line('Tip: INR '+order.tip);line('Total: INR '+order.total,16);line(order.paymentMethod+' | '+order.paymentStatus);
  const bytes=await document.save();
  const name='FreshNest-'+order.orderNumber+'.pdf';
  if(Platform.OS==='web'){
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
    const link=window.document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }else{
    const {File,Paths}=await import('expo-file-system');
    const sharing=await import('expo-sharing');
    const file=new File(Paths.cache,name);file.create({overwrite:true});file.write(bytes);
    await sharing.shareAsync(file.uri,{mimeType:'application/pdf'});
  }
}
export function OrderDetails({id,go}){
  const {call,user,announce,reorder}=useShop();
  const resource=useResource('/orders/'+encodeURIComponent(id));
  const order=resource.data;
  const [proof,setProof]=useState('');
  const eligibility=useResource(order?.status==='DELIVERED'?'/orders/'+encodeURIComponent(id)+'/returns/eligibility':null);
  const [returnItem,setReturnItem]=useState(''),[returnQuantity,setReturnQuantity]=useState('1');
  const [returnReason,setReturnReason]=useState(''),[cancelReason,setCancelReason]=useState('');
  const selectedReturn=eligibility.data?.items?.find(row=>row.id===returnItem);
  const validReturn=selectedReturn&&/^[1-9][0-9]*$/.test(returnQuantity)&&Number(returnQuantity)<=selectedReturn.quantity&&eligibility.data.reasons.includes(returnReason);
  const [issueItem,setIssueItem]=useState('');
  const [issueKind,setIssueKind]=useState('Missing item');
  const [issueText,setIssueText]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const reorderId=useRef(null);
  useEffect(()=>{const timer=setInterval(()=>{if(AppState.currentState==='active')resource.refresh();},15000);return()=>clearInterval(timer);},[resource.refresh]);
  const act=async fn=>{if(busy)return;setBusy(true);setError('');try{await fn();}catch(err){setError(err.message);}finally{setBusy(false);}};
  if(!order)return <ResourceState resource={resource}/>;
  async function buyAgain(){
    const items=order.items.filter(item=>item.productId&&item.quantity>0)
      .map(({productId,quantity})=>({productId,quantity:Math.min(quantity,20)}));
    if(!items.length)throw Error('This order has no items available to add.');
    reorderId.current??=randomUUID();
    await reorder(reorderId.current,items);
    reorderId.current=null;
    announce('Review your basket for current stock and prices.');
    go('cart');
  }
  return <View style={{gap:12}}>
    <Panel><Heading>{order.orderNumber}</Heading><Muted>{order.status.replaceAll('_',' ')} · {order.paymentMethod} · {order.paymentStatus}</Muted>
    <ErrorMessage message={error}/>
    {order.items.map(item=><View key={item.id} style={styles.spread}><Text style={{flex:1}}>{item.productName} × {item.quantity}</Text><Text>{rupees(item.lineTotal)}</Text></View>)}
    <Text style={styles.label}>Total {rupees(order.total)}</Text>
    <View style={styles.row}><Button soft label="Share PDF receipt" disabled={busy} onPress={()=>act(()=>shareReceipt(order))}/>
      {order.status==='DELIVERED'&&<Button soft label="Buy again" disabled={busy} onPress={()=>act(buyAgain)}/>}
      <Button soft label="Refresh status" onPress={resource.refresh}/></View>
    </Panel>
    {!!order.sellerOrders?.length&&<Panel><Heading>Fulfilment</Heading>{order.sellerOrders.map(row=><Muted key={row.id}>{row.store?.name} · {row.status}</Muted>)}</Panel>}
    {order.deliveryAssignment?.locations?.[0]&&<Button soft label="Open rider location" onPress={()=>{
      const point=order.deliveryAssignment.locations[0];Linking.openURL('https://www.openstreetmap.org/?mlat='+point.latitude+'&mlon='+point.longitude+'#map=16/'+point.latitude+'/'+point.longitude);
    }}/>}
    {order.status==='OUT_FOR_DELIVERY'&&<Panel><Heading>Delivery confirmation</Heading><Muted>Share the code in person when you receive your order.</Muted>
      {proof?<Text style={styles.title}>{proof}</Text>:<Button label="Show delivery code" disabled={busy} onPress={()=>act(async()=>{const row=await call('/orders/'+id+'/delivery-code',{method:'POST'});setProof(row.code);})}/>}
    </Panel>}
    {order.paymentMethod==='RAZORPAY'&&order.paymentStatus==='PENDING'&&nativePaymentAvailable()&&<Button label="Resume Razorpay payment" disabled={busy} onPress={()=>act(async()=>{const response=await pay(call,order,user);announce(response.status);await resource.refresh();})}/>}
    {order.cancellationReview&&<Panel><Heading>Cancellation</Heading><Muted>{({AWAITING_REVIEW:'Awaiting administrator review',APPROVED:'Cancellation approved',REJECTED:'Cancellation request declined'})[order.cancellationReview]}</Muted></Panel>}
    {['PENDING','CONFIRMED'].includes(order.status)&&!order.cancellationRequestedAt&&<Panel><Field label="Cancellation reason" value={cancelReason} onChangeText={setCancelReason} maxLength={500}/>
      <Button soft label="Request cancellation" disabled={busy} onPress={()=>act(async()=>{await call('/orders/'+encodeURIComponent(id)+'/cancellation-request',{method:'POST',body:{reason:cancelReason.trim()||undefined}});await resource.refresh();})}/></Panel>}
    <Button soft label="Get support for this order" onPress={()=>go('support',order.orderNumber)}/>
    {order.status==='DELIVERED'&&<Panel><Heading>Get help with an item</Heading>
      {order.items.map(item=><Button key={item.id} label={item.productName} soft={issueItem!==item.id} onPress={()=>setIssueItem(item.id)}/>)}
      {!!issueItem&&<><View style={styles.row}>{['Missing item','Damaged item','Wrong item','Other'].map(kind=><Button key={kind} soft={kind!==issueKind} label={kind} onPress={()=>setIssueKind(kind)}/>)}</View>
        <Field label="Describe the item issue" value={issueText} onChangeText={setIssueText} maxLength={1500} multiline/>
        <Button label="Send to support" disabled={busy||issueText.trim().length<2} onPress={()=>act(async()=>{const ticket=await call('/orders/'+encodeURIComponent(order.orderNumber)+'/issues',{method:'POST',body:{itemId:issueItem,kind:issueKind,message:issueText}});go('ticket',ticket.id);})}/>
      </>}
      <Heading>Item returns</Heading><ResourceState resource={eligibility}/>
      {eligibility.data?.items?.length===0&&<Muted>No items are currently eligible for a return.</Muted>}
      {eligibility.data?.items?.map(item=><Button key={item.id} soft={returnItem!==item.id} label={item.name+' · up to '+item.quantity} onPress={()=>{setReturnItem(item.id);setReturnQuantity('1');}}/>)}
      {selectedReturn&&<><Field label="Return quantity" keyboardType="number-pad" value={returnQuantity} onChangeText={setReturnQuantity}/>
        <Muted>Choose a reason</Muted><View style={styles.row}>{eligibility.data.reasons.map(reason=><Button key={reason} label={reason.replaceAll('_',' ')} soft={reason!==returnReason} onPress={()=>setReturnReason(reason)}/>)}</View>
        <Button label="Request item return" disabled={busy||!validReturn} onPress={()=>act(async()=>{
          await call('/orders/'+encodeURIComponent(id)+'/returns',{method:'POST',body:{orderItemId:returnItem,quantity:Number(returnQuantity),reason:returnReason}});
          setReturnItem('');await Promise.all([resource.refresh(),eligibility.refresh()]);
        })}/></>}</Panel>}
    {!!order.returns?.length&&<Panel><Heading>Return requests</Heading>{order.returns.map(item=><Muted key={item.id}>{item.reason} · {item.status}</Muted>)}</Panel>}
    {!!order.refunds?.length&&<Panel><Heading>Refunds</Heading>{order.refunds.map(item=><Muted key={item.id}>{rupees(item.amount)} · {item.status}</Muted>)}</Panel>}
    <Panel><Heading>Order timeline</Heading>{order.statusHistory?.map(event=><Muted key={event.id}>{event.status} · {new Date(event.createdAt).toLocaleString()}</Muted>)}</Panel>
    <Button label="Back to orders" soft onPress={()=>go('orders')}/>
  </View>;
}
