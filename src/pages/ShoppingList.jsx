import React,{useEffect,useRef,useState} from 'react';
import {Mic} from 'lucide-react';
import {api} from '../lib/api.js';
import {go,useApp} from '../lib/store.jsx';
import {products,sellPrice} from '../data/products.js';
import {listMatches,parseList} from '../lib/shopping.mjs';
import {ProductCard} from '../components/ProductCard.jsx';
import {applyFilters,DEFAULT_FILTERS} from '../lib/search.js';

export default function ShoppingList(){
  const {authUser,cart}=useApp();
  const [value,setValue]=useState('');
  const [name,setName]=useState('');
  const [id,setId]=useState('');
  const [lines,setLines]=useState(null);
  const [draft,setDraft]=useState('');
  const [excluded,setExcluded]=useState([]);
  const [saved,setSaved]=useState([]);
  const [remote,setRemote]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [listening,setListening]=useState(false);
  const recorder=useRef(null);

  const speech=window.SpeechRecognition||window.webkitSpeechRecognition;
  const key='freshnest-v4-lists'+(authUser?.id?'-'+authUser.id:'');
  useEffect(()=>{
    let active=true;
    setSaved([]);setRemote(false);setId('');setLines(null);setValue('');setDraft('');setExcluded([]);setName('');
    async function load(){
      if(authUser?.id){
        try{const rows=await api('/shopping-lists');if(active){setSaved(rows);setRemote(true);}return;}
        catch(e){if(e.status!==404){if(active)setError(e.message);return;}}
      }
      try{if(active)setSaved(JSON.parse(localStorage.getItem(key))||[]);}catch{}
    }
    load();
    return()=>{active=false;recorder.current?.abort();};
  },[key]);
  function edit(text){setValue(text.slice(0,4500));setLines(null);setExcluded([]);}
  async function act(fn){if(busy)return;setBusy(true);setError('');try{await fn();}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function persist(remove){
    const nextId=id||crypto.randomUUID();
    const row={id:nextId,name:name.trim(),text:value.trim()};
    if(remote)await api('/shopping-lists/'+(remove||nextId),remove?{method:'DELETE'}:{method:'PUT',body:{name:row.name,text:row.text}});
    const next=(remove?saved.filter(r=>r.id!==remove):[row,...saved.filter(r=>r.id!==nextId)]).slice(0,50);
    if(!remote)localStorage.setItem(key,JSON.stringify(next));
    setSaved(next);setId(remove?(remove===id?'':id):nextId);
  }
  function dictate(){
    if(listening||!speech)return;
    setError('');
    try{const rec=new speech();recorder.current=rec;rec.lang='en-IN';
      rec.onresult=e=>{if(recorder.current===rec)setDraft(e.results[e.resultIndex][0].transcript.replace(/\s+and\s+/gi,', '));};
      rec.onerror=e=>{if(recorder.current===rec&&e.error!=='aborted')setError(e.error==='not-allowed'?'Microphone access was declined. You can type or paste your list.':'Speech recognition failed. You can type or paste your list.');};
      rec.onend=()=>{if(recorder.current===rec){recorder.current=null;setListening(false);}};rec.start();setListening(true);
    }catch(e){setError(e.message);}
  }
  const search=query=>query?applyFilters(products,query,DEFAULT_FILTERS,'relevance'):[];
  const entries=value.split(/\n/).filter(Boolean);
  function append(raw){
    const items=raw.split(/[,;\n]/).map(t=>t.trim().slice(0,150)).filter(Boolean);
    const next=[...entries];
    for(const text of items)if(!next.some(v=>v.toLowerCase()===text.toLowerCase()))next.push(text);
    if(next.length>30){setError('A list can contain up to 30 items.');return;}
    edit(next.join('\n'));setDraft('');setError('');
  }
  const results=(lines||[]).map(line=>({line,matches:listMatches(line,search,sellPrice)}));
  return <section className="day3-page fn-list list-builder"><h1>Your shopping list</h1><div className="panel">
    <form onSubmit={e=>{e.preventDefault();append(draft);}} className="type-row wrap"><label>Add items<input maxLength={4500} value={draft} placeholder="Milk, Bread" onChange={e=>setDraft(e.target.value)}/></label><button disabled={!draft.trim()} className="secondary">Add items</button>
    {speech&&<button type="button" aria-label="Dictate items" disabled={listening} onClick={dictate}><Mic size={19}/></button>}</form>
    {listening&&<button onClick={()=>recorder.current?.stop()}>Finish dictation</button>}
    {entries.map((item,i)=><div className="list-editor-row" key={i}>
      <input type="checkbox" aria-label={'Include '+item} checked={!excluded.includes(i)} onChange={()=>{setExcluded(old=>old.includes(i)?old.filter(v=>v!==i):[...old,i]);setLines(null);}}/>
      <input aria-label={'Edit item '+(i+1)} value={item} maxLength={150} onChange={e=>{const rows=[...entries];rows[i]=e.target.value.replace(/[,;\n]/g,' ');edit(rows.join('\n'));}}/>
      <button aria-label={'Remove '+item} onClick={()=>edit(entries.filter((_,idx)=>idx!==i).join('\n'))}>Remove</button></div>)}
    <button className="primary" disabled={!entries.some((t,i)=>t.trim()&&!excluded.includes(i))} onClick={()=>setLines(parseList(entries.filter((_,i)=>!excluded.includes(i)).join('\n')))}>Let's build the cart</button></div>
    {error&&<p role="alert">{error}</p>}
    {lines&&<><p role="status">{results.filter(r=>r.matches.some(m=>cart[m.product.id]>0)).length} of {results.length} list items in your cart</p>{results.map(({line,matches},i)=><section className="panel" key={i}><h2>{line.text}</h2>{!matches.length&&<p>No matching products. Edit this item or try another name.</p>}<div className="list-products">{matches.map(({product,exactSize})=><div key={product.id}>{line.pack&&!exactSize&&<small>Alternative pack size</small>}<ProductCard p={product} hideRating/></div>)}</div></section>)}</>}
    <div className="panel"><h2>Saved lists</h2><p>{remote?'Available on your signed-in devices.':'Saved in this browser.'}</p>
      <label>List name<input value={name} maxLength={60} onChange={e=>setName(e.target.value)}/></label>
      <button className="secondary" disabled={busy||!value.trim()||!name.trim()} onClick={()=>act(()=>persist())}>{id?'Update saved list':'Save list'}</button>
      {saved.map(row=><div className="type-row" key={row.id}><button className="secondary" onClick={()=>{setName(row.name);setId(row.id);edit(parseList(row.text).map(r=>r.text).join('\n'));}}>{row.name}</button><button className="secondary" disabled={busy} onClick={()=>act(()=>persist(row.id))}>Remove</button></div>)}
    </div>
  </section>;
}

