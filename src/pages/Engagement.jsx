import React,{useEffect,useState} from 'react';
import {api} from '../lib/api.js';
function useResource(path){
  const [data,setData]=useState(null),[message,setMessage]=useState(''),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false);
  useEffect(()=>{let active=true;api(path).then(d=>{if(active)setData(d);}).catch(e=>{if(active)setMessage(e.message);});return ()=>{active=false;};},[path,revision]);
  async function act(fn,success){setBusy(true);try{await fn();setMessage(success);setRevision(v=>v+1);}catch(e){setMessage(e.message);}finally{setBusy(false);}}
  return {data,message,busy,act};
}
export function Campaigns(){
  const {data,message,busy,act}=useResource('/admin/reward-campaigns');
  return <section><h2>Rewards and referral campaigns</h2><form className="panel ops-form" onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const v=Object.fromEntries(new FormData(form));for(const k of ['minOrder','points','friendPoints','budget','waitDays','expiryDays'])v[k]=Number(v[k]);act(async()=>{await api('/admin/reward-campaigns',{method:'POST',body:v});form.reset();},'Campaign created.');}}>
  <label>Name<input required maxLength={100} name="name"/></label><label>Type<select name="type"><option value="LOYALTY">Delivered order</option><option value="REFERRAL">First delivered referral order</option></select></label>
  <label>Start date (India)<input type="date" name="starts" required/></label><label>End date (exclusive)<input type="date" name="ends" required/></label>
  {[['minOrder','Minimum order ₹'],['points','Customer or referrer points'],['friendPoints','Referred customer points (referral campaigns)'],['budget','Total points budget'],['waitDays','Waiting days'],['expiryDays','Days to reveal']].map(([k,l])=><label key={k}>{l}<input type="number" name={k} min={k==='waitDays'?0:1} required defaultValue={k==='waitDays'?0:undefined}/></label>)}<button className="primary" disabled={busy}>Create campaign</button></form>
  <p role="status">{message}</p>{data?.length===0&&<p>No campaigns configured.</p>}{data?.map(c=><div className="account-order" key={c.id}><div><b>{c.name}</b><p>{c.committed} of {c.budget} points allocated · {c.type}</p></div><button disabled={busy} onClick={()=>act(()=>api('/admin/reward-campaigns/'+c.id,{method:'PATCH',body:{active:!c.active}}),'Campaign updated.')}>{c.active?'Pause':'Activate'}</button></div>)}</section>;
}
export function Rewards(){
  const {data,message,busy,act}=useResource('/rewards');
  const now=Date.now();
  return <section><p role="status">{message||(!data?'Loading rewards…':'')}</p>{data&&<><div className="panel"><h3>Loyalty points</h3><strong>{data.points}</strong></div><h3>Your reward cards</h3>{!data.cards.length&&<p>Eligible delivered orders earn cards when a campaign is running.</p>}
  {data.cards.map(c=><article className="panel" key={c.id}><h3>{c.voidedAt?'Reversed reward':c.revealedAt?c.points+' points collected':'FreshNest reward card'}</h3><p>Reveal by {new Date(c.expiresAt).toLocaleString('en-IN')}</p>{!c.voidedAt&&!c.revealedAt&&(now<Date.parse(c.unlockAt)?<p>Available {new Date(c.unlockAt).toLocaleDateString('en-IN')}</p>:now>=Date.parse(c.expiresAt)?<p>Expired</p>:<button disabled={busy} onClick={()=>act(()=>api('/rewards/'+c.id+'/reveal',{method:'POST'}),'Reward revealed.')}>Reveal reward</button>)}</article>)}
  <h3>Points history</h3>{data.entries.map(r=><p key={r.id}>{new Date(r.createdAt).toLocaleDateString('en-IN')} · {r.kind} · {r.amount} points</p>)}</>}</section>;
}
export function Referrals(){
  const {data,message,busy,act}=useResource('/referrals');
  const qs=new URLSearchParams(location.hash.split('?')[1]);
  const [sharing,setSharing]=useState(false),[notice,setNotice]=useState('');
  const campaign=data?.campaigns.find(c=>c.id===qs.get('campaign'))||data?.campaigns[0];
  const url=new URL(import.meta.env.VITE_PUBLIC_SITE_URL||location.origin+location.pathname);
  url.hash='/account/referrals?'+new URLSearchParams({code:data?.code||'',campaign:campaign?.id||''});
  const content='Shop with FreshNest. Use my referral code '+data?.code+' when joining. '+url.href;
  const encoded=encodeURIComponent(content),link=encodeURIComponent(url.href);
  const channels={'WhatsApp':'https://wa.me/?text='+encoded,'Telegram':'https://t.me/share/url?url='+link,'Facebook':'https://www.facebook.com/sharer/sharer.php?u='+link,'X':'https://twitter.com/intent/tweet?text='+encoded,'Email':'mailto:?subject=FreshNest%20referral&body='+encoded,'SMS':'sms:?body='+encoded};
  async function copy(value,label){try{await navigator.clipboard.writeText(value);setNotice(label+' copied.');}catch{setNotice('Select and copy this text: '+value);}}
  async function share(){
    if(!navigator.share){setSharing(true);return;}
    try{await navigator.share({title:'FreshNest referral',text:'Use my code '+data.code,url:url.href});}
    catch(e){if(e.name!=='AbortError')setSharing(true);}
  }
  return <section className="fn-upgrade"><a href="#/account">← Account</a><p role="status">{message||notice||(!data?'Loading referrals…':'')}</p>{data&&<>
    <div className="panel fn-wallet-hero"><h3>Invite friends. Earn rewards.</h3><p>{campaign?'Earn '+campaign.points+' points when your friend completes an eligible delivery. They can earn '+campaign.friendPoints+' points.':'No referral campaign is currently open.'}</p></div>
    <div className="panel"><h3>Your referral code</h3><strong>{data.code}</strong> <button className="secondary" onClick={()=>copy(data.code,'Code')}>Copy code</button>
    {campaign&&<><p><button className="primary" onClick={share}>Share referral</button> <button className="secondary" onClick={()=>setSharing(!sharing)}>Sharing options</button></p>{sharing&&<div className="type-row wrap">{Object.entries(channels).map(([k,v])=><a className="secondary" key={k} href={v} target={v.startsWith('https')?'_blank':undefined} rel="noreferrer">{k}</a>)}<button className="secondary" onClick={()=>copy(url.href,'Link')}>Copy link</button></div>}</>}</div>
    {campaign&&<form className="panel" onSubmit={e=>{e.preventDefault();const code=new FormData(e.currentTarget).get('code').trim().toLowerCase();act(()=>api('/referrals',{method:'POST',body:{code,campaignId:campaign.id}}),'Referral registered.');}}><label>Friend’s code<input name="code" required maxLength={18} defaultValue={qs.get('campaign')===campaign.id?qs.get('code')||'':''}/></label><button className="secondary" disabled={busy}>Register code</button></form>}
    <details className="panel"><summary>Referral history · {data.history.length} recorded</summary>{data.history.map((x,i)=><p key={i}>Friend registered · {new Date(x.createdAt).toLocaleDateString('en-IN')}</p>)}</details>
    <details className="panel"><summary>How it works and campaign terms</summary><ol><li>Share your link or code.</li><li>Your friend registers the code before placing their first order.</li><li>Reveal qualifying rewards after delivery and the waiting period.</li></ol>{campaign&&<p>Minimum order ₹{campaign.minOrder}. Wait {campaign.waitDays} days and reveal within {campaign.expiryDays} days after unlock. Campaign budget and order eligibility apply.</p>}</details></>}</section>;
}
