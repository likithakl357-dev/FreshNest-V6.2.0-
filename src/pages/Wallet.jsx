import {loadScript} from '../lib/loadScript.js';
import {WalletCards} from 'lucide-react';
import React,{useState,useEffect} from 'react';
import {api} from '../lib/api.js';
const rupees=p=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(Number(p)/100);
function TopUp({onChange}){
  const [state,setState]=useState(null),[amount,setAmount]=useState(''),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
  const [attempt,setAttempt]=useState(null);
  async function refresh(){try{setState(await api('/wallet/topups'));}catch(e){setMsg(e.message);}}
  useEffect(()=>{refresh();},[]);
  async function pay(e){
    e.preventDefault();
    const match=/^([0-9]{1,5})(?:[.]([0-9]{1,2}))?$/.exec(amount.trim());
    const cents=match?Number(match[1])*100+Number((match[2]||'').padEnd(2,'0')):0;
    if(!match||cents<state.min||cents>state.max){setMsg('Enter '+rupees(state.min)+' to '+rupees(state.max)+' with up to two decimal places.');return;}
    const key=attempt?.amount===cents?attempt.key:crypto.randomUUID();
    setAttempt({amount:cents,key});setBusy(true);setMsg('');
    try{
      const checkout=await api('/wallet/topups',{method:'POST',body:{amountPaise:cents,requestKey:key}});
      await loadScript('https://checkout.razorpay.com/v1/checkout.js');
      const status=await new Promise((resolve,reject)=>{
        new window.Razorpay({key:checkout.keyId,order_id:checkout.orderId,amount:checkout.amount,currency:checkout.currency,name:'FreshNest',description:'FreshNest Money top-up',
          modal:{ondismiss:()=>resolve('DISMISSED')},
          handler:async response=>{try{resolve((await api('/wallet/topups/'+checkout.id+'/verify',{method:'POST',body:response})).status);}catch(error){reject(error);}}
        }).open();
      });
      if(status==='PAID'){setAttempt(null);setAmount('');setMsg('Money added to your wallet.');onChange();}
      else setMsg('Check pending payments below if you were charged.');
    }catch(error){setMsg(error.message);}finally{await refresh();setBusy(false);}
  }
  async function reconcile(id){
    setBusy(true);
    try{const r=await api('/wallet/topups/'+id+'/reconcile',{method:'POST'});setMsg(['PAID','CREDITED'].includes(r.status)?'Payment credited.':'Payment is '+r.status.toLowerCase()+'.');if(r.status==='PAID')setAttempt(null);onChange();}
    catch(e){setMsg(e.message);}finally{await refresh();setBusy(false);}
  }
  return <section className="panel fn-upgrade"><h3>Add money</h3>{state?.enabled?<form onSubmit={pay}>
    <label>Amount (₹)<input inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} required/></label>
    <p>{rupees(state.min)}–{rupees(state.max)} per attempt · {rupees(state.daily)} per rolling 24 hours · Razorpay Test Mode</p>
    <div className="type-row wrap">{[100,250,500,1000].map(v=><button type="button" className="secondary" key={v} onClick={()=>setAmount(String(v))}>₹{v}</button>)}</div>
    <button className="primary" disabled={busy}>{busy?'Checking payment…':'Proceed to pay'}</button></form>:<p>{state?'Wallet funding is currently unavailable.':'Loading funding options…'}</p>}
    {msg&&<p role="status">{msg}</p>}
    {state?.rows.some(x=>x.status==='PENDING')&&<details><summary>Check pending payments</summary>{state.rows.filter(x=>x.status==='PENDING').map(x=><div className="account-order" key={x.id}><span>{rupees(x.amountPaise)} · {new Date(x.createdAt).toLocaleString('en-IN')}</span><button disabled={busy} onClick={()=>reconcile(x.id)}>Check payment</button></div>)}</details>}
    <p><a href="#/checkout">Go to checkout</a> · <a href="#/info/payment">Payment terms</a> · <a href="#/support">Get help</a></p></section>;
}
export default function Wallet(){
  const [revision,reload]=useState(0);
  const [page,setPage]=useState(1),[kind,setKind]=useState(''),[data,setData]=useState(null),[error,setError]=useState('');
  useEffect(()=>{let active=true;setData(null);setError('');api('/wallet?page='+page+(kind?'&kind='+kind:'')).then(d=>{if(active)setData(d);}).catch(e=>{if(active)setError(e.message);});return ()=>{active=false;};},[page,kind,revision]);
  return <section><div className="panel fn-wallet-hero"><WalletCards/><h3>Available balance</h3><strong>{data?rupees(data.balancePaise):'—'}</strong><p>Use your balance at checkout. Eligible refunds for wallet purchases return here.</p></div>
    <TopUp onChange={()=>reload(n=>n+1)}/><h3>Transaction history</h3><label>Filter transactions<select value={kind} onChange={e=>{setKind(e.target.value);setPage(1);}}><option value="">All</option>{Object.entries({TOPUP:'Added',PURCHASE:'Paid',REFUND:'Refunds',ADJUSTMENT:'Adjustments'}).map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></label>
    {error?<p role="alert">{error}</p>:!data?<p role="status">Loading transactions…</p>:<>{!data.rows.length&&<p>No transactions in this view.</p>}{data.rows.map(r=><article className="account-order" key={r.id}><div><b>{r.reason}</b><p>{new Date(r.createdAt).toLocaleString('en-IN')} · {r.kind}</p></div>{rupees(r.deltaPaise)}</article>)}<button disabled={page===1} onClick={()=>setPage(page-1)}>Previous</button> <button disabled={page*30>=data.count} onClick={()=>setPage(page+1)}>Next</button></>}</section>;
}
export function WalletAdmin(){
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [summary,setSummary]=useState(null),[revision,setRevision]=useState(0);
  useEffect(()=>{api('/admin/wallet/summary').then(setSummary).catch(e=>setMessage(e.message));},[revision]);
  async function credit(e){e.preventDefault();const form=e.currentTarget;const d=Object.fromEntries(new FormData(form));
    if(!window.confirm('Credit ₹'+d.amount+' to '+d.email+'?'))return;
    setBusy(true);try{await api('/admin/wallet/credit',{method:'POST',body:{email:d.email,reference:d.reference,reason:d.reason,amountPaise:Math.round(Number(d.amount)*100)}});form.reset();setMessage('Credit posted.');setRevision(v=>v+1);}catch(err){setMessage(err.message);}finally{setBusy(false);}
  }
  return <form className="panel ops-form" onSubmit={credit}><h2>Wallet credit adjustment</h2>{summary&&<div><h3>Wallet liability</h3><p>{rupees(summary.balance)} outstanding across {summary.accounts} accounts · Ledger difference {rupees(summary.difference)}</p><p>Adjustment credits {rupees(summary.totals.ADJUSTMENT||0)} · Purchases {rupees(-(summary.totals.PURCHASE||0))} · Refund credits {rupees(summary.totals.REFUND||0)}</p></div>}<label>Registered customer email<input type="email" name="email" required/></label><label>Amount ₹<input type="number" name="amount" step=".01" min=".01" max="1000000" required/></label><label>Unique reference<input name="reference" required minLength={3} maxLength={100}/></label><label>Reason<input name="reason" required minLength={3} maxLength={300}/></label><button className="primary" disabled={busy}>Issue credit</button><p role="status">{message}</p></form>;
}
