import React,{useState,useEffect} from 'react';
import {api} from '../lib/api.js';
const steps=[['Personal information',{legalName:'Full legal name',contact:'Contact mobile',position:'Role in business'}],['Business',{storeName:'Trading name',businessType:'Business type',category:'Product categories'}],['Store location',{address:'Pickup address',city:'City',pin:'PIN code'}],['Verification',{registration:'Business registration or applicable licence reference'}],['Settlement',{settlementContact:'Settlement contact email'}],['Agreement',{}]];
export function SellerApplication(){
  const [step,setStep]=useState(0),[data,setData]=useState({}),[record,setRecord]=useState(undefined),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{api('/seller/application').then(r=>{setRecord(r);setData(r?.details||{});}).catch(e=>setMsg(e.message));},[]);
  async function save(submit){setBusy(true);try{const r=await api('/seller/application',{method:'PUT',body:{details:data,submit}});setRecord(r);setMsg(submit?'Application submitted.':'Draft saved.');return true;}catch(e){setMsg(e.message);return false;}finally{setBusy(false);}}
  if(record===undefined)return <p role="status">{msg||'Loading application…'}</p>;
  return <section className="panel fn-seller-wizard"><h2>Seller registration</h2><p>{record?.status||'New application'} · {record?.reviewNote}</p>
    {(!record||['DRAFT','NEEDS_INFO'].includes(record.status))&&<form className="ops-form" onSubmit={async e=>{e.preventDefault();if(busy)return;if(step===2&&!await save(false))return;if(step<5)setStep(step+1);else await save(true);}}><progress aria-label="Registration progress" value={step+1} max={6}/><h3>{step+1} of 6 · {steps[step][0]}</h3><div className="fn-seller-fields">
    {Object.entries(steps[step][1]).map(([key,label])=><label key={key}>{label}<input value={data[key]||''} required maxLength={key==='address'?350:key==='settlementContact'?254:120} type={key==='settlementContact'?'email':'text'} pattern={key==='contact'?'[6-9][0-9]{9}':key==='pin'?'[1-9][0-9]{5}':undefined} onChange={e=>setData({...data,[key]:e.target.value})}/></label>)}
    </div>{step===3&&<Documents/>}{step===4&&<p>Settlement coordination uses the email above. The team confirms setup after approval.</p>}
    {step===5&&<div className="fn-seller-fields">{steps.slice(0,5).map(([title,fields],i)=><article className="panel" key={title}><h4>{title}</h4>{Object.entries(fields).map(([k,v])=><p key={k}>{v}: {data[k]}</p>)}<button type="button" className="secondary" onClick={()=>setStep(i)}>Edit {title.toLowerCase()}</button></article>)}</div>}{step===5&&<label className="fn-seller-agreement"><input type="checkbox" required checked={!!data.accepted} onChange={e=>setData({...data,accepted:e.target.checked})}/> I confirm these business and contact details are accurate and authorize FreshNest to review this application. See the <a href="#/info/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.</label>}
    <div className="fn-wizard-footer"><button className="secondary" type="button" disabled={!step||busy} onClick={()=>setStep(step-1)}>Back</button><button className="secondary" type="button" disabled={busy} onClick={()=>save(false)}>{busy?"Saving…":"Save draft"}</button><button className="primary" disabled={busy}>{step===5?'Submit application':'Continue'}</button></div></form>}<p role="status">{msg}</p>{record?.updatedAt&&<p>Last saved {new Date(record.updatedAt).toLocaleString("en-IN")}</p>}{record?.status==="SUBMITTED"&&<p>Reference {record.userId}. The review team may request more information. <a href="#/support">Contact support</a></p>}</section>;
}
export function SellerReviews({sellers,mutate}){
  const [rows,setRows]=useState([]),[message,setMessage]=useState(''),[version,setVersion]=useState(0),[busy,setBusy]=useState(false);
  useEffect(()=>{api('/admin/seller-applications').then(setRows).catch(e=>setMessage(e.message));},[version]);
  async function decide(r,status){const seller=sellers.find(s=>s.userId===r.userId);if(!seller)return;
    const reason=status==='APPROVED'?null:window.prompt('Reason shown to applicant');if(status!=='APPROVED'&&!reason?.trim())return;
    setBusy(true);try{const ok=status==='APPROVED'?await mutate('/admin/sellers/'+seller.id+'/approve','PATCH',{approved:true},true):await mutate('/admin/seller-applications/'+r.userId+'/review','POST',{status,reason});if(ok)setVersion(v=>v+1);}finally{setBusy(false);}
  }
  return <section className="panel"><h2>Seller verification</h2>{message&&<p role="alert">{message}</p>}{!rows.length&&<p>No submitted applications.</p>}
    {rows.map(r=><details key={r.userId}><summary>{r.details.storeName} · {r.status}</summary><Documents userId={r.userId}/><dl>{steps.flatMap(([,fields])=>Object.entries(fields)).map(([k,v])=><div key={k}><dt>{v}</dt><dd>{r.details[k]}</dd></div>)}</dl>{r.reviewNote&&<p>{r.reviewNote}</p>}{r.status==='SUBMITTED'&&['APPROVED','NEEDS_INFO','REJECTED'].map((status,i)=><button key={status} disabled={busy} onClick={()=>decide(r,status)}>{['Approve','Request information','Reject'][i]}</button>)}</details>)}</section>;
}

function Documents({userId}){
  const [docs,setDocs]=useState([]),[category,setCategory]=useState('BUSINESS_REGISTRATION'),[message,setMessage]=useState(''),[version,setVersion]=useState(0);
  useEffect(()=>{let active=true;api(userId?'/admin/seller-evidence/'+userId:'/seller/evidence').then(r=>{if(active)setDocs(r);}).catch(e=>{if(active)setMessage(e.message);});return ()=>{active=false;};},[userId,version]);
  async function upload(file){
    if(!file)return;if(file.size>614400){setMessage('Choose a file smaller than 600 KiB.');return;}
    try{const reader=new FileReader();const result=await new Promise((ok,fail)=>{reader.onload=()=>ok(reader.result);reader.onerror=()=>fail(Error('Could not read file.'));reader.readAsDataURL(file);});
      await api('/seller/evidence',{method:'PUT',body:{category,payload:result.split(',')[1]}});setMessage('Document saved.');setVersion(v=>v+1);
    }catch(e){setMessage(e.message);}
  }
  async function download(id){
    try{const r=await api('/admin/seller-evidence/'+id+'/read',{method:'POST'});const bytes=Uint8Array.from(atob(r.payload),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));const a=document.createElement('a');a.href=url;a.download='seller-document.'+r.ext;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);}
    catch(e){setMessage(e.message);}
  }
  return <fieldset className="fn-documents"><legend>Supporting documents</legend>{!userId&&<><p>Attach evidence applicable to your business. Uploading the same document type replaces the previous file.</p><label>Document type<select value={category} onChange={e=>setCategory(e.target.value)}>{['BUSINESS_REGISTRATION','FOOD_LICENCE','TAX_REGISTRATION','ADDRESS_PROOF'].map(s=><option key={s}>{s}</option>)}</select></label><label>PDF or PNG, up to 600 KiB<input type="file" accept="application/pdf,image/png" onChange={e=>upload(e.target.files[0])}/></label></>}
  {!docs.length&&<p>No documents on file.</p>}{docs.map(d=><p key={d.id}>{d.category} {userId&&<button type="button" onClick={()=>download(d.id)}>Download for review</button>}</p>)}<p role="status">{message}</p></fieldset>;
}
