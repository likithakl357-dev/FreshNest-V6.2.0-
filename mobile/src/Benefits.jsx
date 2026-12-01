import React,{useEffect,useRef,useState} from 'react';
import {Share,View} from 'react-native';
import {randomUUID} from 'expo-crypto';
import {useShop} from './shop';
import {nativePaymentAvailable,openPayment} from './providers';
import {ResourceState,useResource} from './Orders';
import {Button,Field,Heading,Muted,Panel,Text} from './ui';
import {rupees} from './domain.mjs';

export function Wallet({back}){
  const {call,announce}=useShop();
  const [kind,setKind]=useState(''),[page,setPage]=useState(1),[amount,setAmount]=useState(''),[busy,setBusy]=useState(false);
  const lock=useRef(false),attempt=useRef(null);
  const wallet=useResource('/wallet?page='+page+(kind?'&kind='+kind:''));
  const topups=useResource('/wallet/topups');
  async function act(fn){
    if(lock.current)return;lock.current=true;setBusy(true);
    try{await fn();}catch(e){announce(e.message);}
    finally{await Promise.allSettled([wallet.refresh(),topups.refresh()]);lock.current=false;setBusy(false);}
  }
  function fund(){return act(async()=>{
    const m=/^([0-9]{1,5})(?:[.]([0-9]{1,2}))?$/.exec(amount.trim());
    const paise=m?Number(m[1])*100+Number((m[2]||'').padEnd(2,'0')):0;
    if(paise<topups.data.min||paise>topups.data.max)throw Error('Enter an eligible amount with at most two decimal places.');
    if(attempt.current?.paise!==paise)attempt.current={paise,key:randomUUID()};
    const order=await call('/wallet/topups',{method:'POST',body:{amountPaise:paise,requestKey:attempt.current.key}});
    const receipt=await openPayment({key:order.keyId,order_id:order.orderId,amount:order.amount,currency:order.currency,name:'FreshNest',description:'Wallet top-up'});
    const result=await call('/wallet/topups/'+order.id+'/verify',{method:'POST',body:receipt});
    if(result.status==='PAID'){attempt.current=null;setAmount('');announce('Money added.');}
    else announce('Payment pending. Check its status below.');
  });}
  const labels={TOPUP:'Added',PURCHASE:'Paid',REFUND:'Refunds',ADJUSTMENT:'Adjustments'};
  return <><Panel style={{backgroundColor:'#dff2e6'}}><Heading>FreshNest Money</Heading><Muted>Available wallet balance</Muted>
    <ResourceState resource={wallet}/>{wallet.data&&<Text style={{fontSize:32,fontWeight:'700'}}>{rupees(Number(wallet.data.balancePaise)/100)}</Text>}
    {back&&<Button soft label="Return to checkout" onPress={back}/>}</Panel>
    <Panel><Heading>Add money</Heading><ResourceState resource={topups}/>
    {topups.data?.enabled&&nativePaymentAvailable()?<>
      <Field label="Amount in rupees" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} maxLength={8}/>
      <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{[100,250,500,1000].map(n=><Button key={n} soft label={rupees(n)} disabled={busy} onPress={()=>setAmount(String(n))}/>)}</View>
      <Muted>{rupees(topups.data.min/100)} to {rupees(topups.data.max/100)} per attempt. Test Mode.</Muted>
      <Button label="Proceed to payment" busy={busy} disabled={busy||!amount.trim()} onPress={fund}/>
    </>:topups.data&&<Muted>Top-ups are unavailable on this backend or device.</Muted>}
    {topups.data?.rows?.filter(row=>row.status==='PENDING').map(row=><Button key={row.id} soft disabled={busy} label={'Check pending '+rupees(row.amountPaise/100)} onPress={()=>act(async()=>{
      const result=await call('/wallet/topups/'+row.id+'/reconcile',{method:'POST'});if(result.status==='PAID'||result.status==='CREDITED')attempt.current=null;
      announce(result.status==='PAID'?'Payment credited.':'Payment status: '+result.status);
    })}/>)}</Panel>
    <Panel><Heading>Transactions</Heading><View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>{['',...Object.keys(labels)].map(k=><Button key={k} label={labels[k]||'All'} soft={kind!==k} onPress={()=>{setPage(1);setKind(k);}}/>)}</View>
    {wallet.data?.rows?.length===0&&<Muted>No transactions in this view.</Muted>}{wallet.data?.rows?.map(row=><View key={row.id}><Text>{row.reason} · {rupees(Number(row.deltaPaise)/100)}</Text><Muted>{new Date(row.createdAt).toLocaleString()} · {labels[row.kind]||row.kind}</Muted></View>)}
    {page>1&&<Button soft label="Previous page" onPress={()=>setPage(page-1)}/>}
    {wallet.data?.count>page*30&&<Button soft label="Next page" onPress={()=>setPage(page+1)}/>}</Panel></>;
}

export function Rewards(){
  const {call,announce}=useShop();const resource=useResource('/rewards');
  const [busy,setBusy]=useState('');
  async function reveal(id){if(busy)return;setBusy(id);try{const result=await call('/rewards/'+id+'/reveal',{method:'POST'});await resource.refresh();announce(result.points+' points revealed.');}catch(e){announce(e.message);}finally{setBusy('');}}
  return <><Panel><Heading>FreshNest Rewards</Heading><ResourceState resource={resource}/>{resource.data&&<Text>{resource.data.points} loyalty points</Text>}</Panel>
    {resource.data?.cards?.map(card=>{
      const available=Date.parse(card.unlockAt)<=Date.now()&&Date.now()<Date.parse(card.expiresAt);
      return <Panel key={card.id}><Heading>{card.voidedAt?'Reward reversed':card.revealedAt?card.points+' points collected':'Reward card'}</Heading><Muted>Reveal by {new Date(card.expiresAt).toLocaleString()}</Muted>
        {!card.voidedAt&&!card.revealedAt&&(available?<Button disabled={!!busy} busy={busy===card.id} label="Reveal reward" onPress={()=>reveal(card.id)}/>:<Muted>Available from {new Date(card.unlockAt).toLocaleString()} until expiry.</Muted>)}</Panel>;
    })}
    {resource.data&&!resource.data.cards.length&&<Muted>Eligible deliveries earn cards when a campaign is active.</Muted>}
    {!!resource.data?.entries?.length&&<Panel><Heading>Points history</Heading>{resource.data.entries.map(e=><Muted key={e.id}>{e.kind} · {e.amount} points · {new Date(e.createdAt).toLocaleDateString()}</Muted>)}</Panel>}</>;
}
export function Referrals({invite}){
  const {call,announce}=useShop();const resource=useResource('/referrals');
  const [code,setCode]=useState(invite?.code||''),[busy,setBusy]=useState(false);
  useEffect(()=>{setCode(invite?.code||'');},[invite?.code]);
  const campaign=resource.data?.campaigns?.find(x=>x.id===invite?.campaign)||(!invite?resource.data?.campaigns?.[0]:null);
  async function share(){
    try{const url=new URL(process.env.EXPO_PUBLIC_SITE_URL||'https://fresh-nest.onrender.com/');
      url.hash='/account/referrals?code='+encodeURIComponent(resource.data.code)+'&campaign='+encodeURIComponent(campaign.id);
      await Share.share({message:'Use my FreshNest referral code '+resource.data.code+' before your first order. '+url.href});
    }catch(e){announce(e.message);}
  }
  async function register(){if(busy||!campaign)return;setBusy(true);try{await call('/referrals',{method:'POST',body:{code:code.trim().toLowerCase(),campaignId:campaign.id}});announce('Referral registered.');setCode('');}catch(e){announce(e.message);}finally{setBusy(false);}}
  return <><Panel><Heading>Refer and Earn</Heading><ResourceState resource={resource}/>
    {campaign?<Muted>{campaign.points} points for you and {campaign.friendPoints} for your friend after an eligible delivery. Minimum order {rupees(campaign.minOrder)}, subject to campaign limits.</Muted>:resource.data&&<Muted>{invite?'This campaign is no longer accepting referrals.':'No referral campaign is open.'}</Muted>}
    {resource.data&&<Text selectable>Your code: {resource.data.code}</Text>}{campaign&&<Button label="Share referral" onPress={share}/>}</Panel>
    {campaign&&<Panel><Heading>Invited by a friend?</Heading><Field label="Referral code" value={code} onChangeText={setCode} maxLength={18} autoCapitalize="none"/><Button label="Register code" disabled={busy||code.trim().length!==18} busy={busy} onPress={register}/></Panel>}
    {resource.data&&<Panel><Heading>Referral history</Heading><Muted>{resource.data.history.length} registrations recorded</Muted>{resource.data.history.map((item,i)=><Muted key={i}>{new Date(item.createdAt).toLocaleDateString()}</Muted>)}</Panel>}</>;
}
