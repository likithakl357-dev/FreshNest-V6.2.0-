import React,{useEffect,useState} from 'react';
import {api} from '../lib/api.js';
const kinds={CAPITAL:'Capital contribution',LOAN:'Loan proceeds',CAPEX:'Capital expenditure',EXPENSE:'Operating expense',OTHER_INCOME:'Other income'};
const currency=value=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(value/100);
const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
export default function Business({products=[]}){
  const [filters,setFilters]=useState(()=>({from:today().slice(0,7)+'-01',to:today(),kind:'',storeId:'',warehouseId:'',page:1}));
  const [places,setPlaces]=useState([[],[]]),[report,setReport]=useState(null),[error,setError]=useState(''),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false);
  const [sales,setSales]=useState(null),[salesError,setSalesError]=useState('');
  useEffect(()=>{let active=true;setSales(null);setSalesError('');
    if(filters.warehouseId)return;
    const query=new URLSearchParams({from:filters.from,to:filters.to,...(filters.storeId?{storeId:filters.storeId}:{})});
    api('/admin/business/sales?'+query).then(r=>{if(active)setSales(r);}).catch(e=>{if(active)setSalesError(e.message);});return ()=>{active=false;};
  },[filters.from,filters.to,filters.storeId,filters.warehouseId,revision]);
  async function recordCost(e){e.preventDefault();const form=e.currentTarget;const d=Object.fromEntries(new FormData(form));setBusy(true);
    try{await api('/admin/business/costs',{method:'POST',body:{productId:d.productId,supplier:d.supplier,unitPaise:Math.round(Number(d.cost)*100)}});form.reset();setError('Purchase cost recorded for future company sales.');}catch(err){setError(err.message);}finally{setBusy(false);}}
  const [requestKey,setKey]=useState(()=>crypto.randomUUID());
  useEffect(()=>{Promise.all([api('/admin/stores'),api('/warehouses')]).then(setPlaces).catch(e=>setError(e.message));},[]);
  useEffect(()=>{let active=true;setReport(null);setError('');
    const query=new URLSearchParams(Object.entries(filters).filter(([,v])=>v));
    api('/admin/business/report?'+query).then(r=>{if(active)setReport(r);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};},[filters,revision]);
  function field(key,value){setFilters(f=>({...f,[key]:value,page:1}));}
  async function post(event){event.preventDefault();const form=event.currentTarget;
    const data=Object.fromEntries([...new FormData(form)].filter(([,v])=>v));
    const amountPaise=Math.round(Number(data.amount)*100);delete data.amount;
    setBusy(true);setError('');
    try{await api('/admin/business/entries',{method:'POST',body:{...data,amountPaise,requestKey}});setKey(crypto.randomUUID());form.reset();setRevision(v=>v+1);}
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function reverse(id){const reason=window.prompt('Reason for reversing this entry');if(!reason?.trim())return;
    setBusy(true);try{await api('/admin/business/entries/'+id+'/reverse',{method:'POST',body:{reason,day:today()}});setRevision(v=>v+1);}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function exportEntries(){
    setBusy(true);
    try{
      const params=new URLSearchParams(Object.entries(filters).filter(([,v])=>v));
      const rows=[];let page=1,count;
      do{params.set('page',String(page++));const result=await api('/admin/business/report?'+params);count=result.count;if(!result.rows.length)break;rows.push(...result.rows);}while(rows.length<count);
      const csvCell=v=>{const raw=String(v??'');const safe=/^[=+@\t\r-]/.test(raw)?"'"+raw:raw;return '"'+safe.replaceAll('"','""')+'"';};
      const table=[['Day','Classification','Title','Party','Category','Signed amount (paise)','Reference'],...rows.map(r=>[r.day.slice(0,10),r.kind,r.title,r.party,r.category,r.amountPaise,r.reference])];
      const url=URL.createObjectURL(new Blob([table.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
      const a=document.createElement('a');a.href=url;a.download='freshnest-business-register.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  const locations=(key,i,filter)=> <label key={key}>{i?'Warehouse':'Store'}<select name={key} {...(filter?{value:filters[key],onChange:e=>field(key,e.target.value)}:{})}><option value="">{filter?'All locations':'Business wide'}</option>{places[i].map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>;
  return <section><h2>Business finance register</h2><p>Record money received or paid on its transaction date. These totals cover manual entries only. Record sales and gateway refunds through Orders.</p>
    {error&&<p role="alert">{error}</p>}
    <form className="panel ops-form" onSubmit={post}><h3>Record a transaction</h3>
      <label>Classification<select name="kind">{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      {['title','category','party','method','reference','notes'].map((name,i)=><label key={name}>{['Title','Category','Investor, payee or payer','Payment method','Invoice or reference','Notes'][i]}<input name={name} maxLength={name==='notes'?1500:160} required={i<4}/></label>)}
      <label>Amount ₹<input name="amount" type="number" step=".01" min=".01" max="21474836.47" required/></label><label>Transaction date<input type="date" name="day" defaultValue={today()} required/></label>
      {locations('storeId',0,false)}{locations('warehouseId',1,false)}<button className="primary" disabled={busy}>Record transaction</button></form>
    <form className="panel ops-form" onSubmit={recordCost}><h3>Record purchase cost</h3><label>Product<select name="productId" required><option value="">Choose product</option>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Supplier<input name="supplier" required/></label><label>Unit purchase cost ₹<input name="cost" type="number" min="0" step=".01" required/></label><button disabled={busy}>Save purchase cost</button></form>
    <section className="panel"><h3>Statement</h3><div className="type-row wrap">{['from','to'].map(k=><label key={k}>{k}<input type="date" value={filters[k]} onChange={e=>field(k,e.target.value)}/></label>)}{locations('storeId',0,true)}{locations('warehouseId',1,true)}
    <label>Classification<select value={filters.kind} onChange={e=>field('kind',e.target.value)}><option value="">All</option>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></div>
    <h3>Sales by order date</h3><p>For orders placed in the selected period, sales include paid delivered merchandise after discounts. Seller sales belong to the seller. Confirmed refunds are shown separately for the business. Stock costs use the purchase cost captured at checkout.</p>
    {salesError&&<p role="alert">{salesError}</p>}{filters.warehouseId&&<p>Orders have no recorded warehouse attribution.</p>}
    {sales&&<><div className="stat-grid">{Object.entries({merchandise:'Delivered merchandise',sellerSales:'Seller merchandise',commission:'Platform commission before adjustments',outstanding:'Unsettled seller entitlement',...(!filters.storeId?{pendingCod:'Outstanding COD for these orders',pendingOnline:'Pending online payments',discounts:'Delivered order discounts',deliveryRevenue:'Delivery fees charged',fees:'Handling, small cart and gift fees',ownedSales:'FreshNest merchandise',confirmedRefunds:'Confirmed refunds',cost:'Known company stock costs'}:{})}).map(([k,l])=><div key={k} className="stat panel"><small>{l}</small><strong>{currency(sales.sums[k])}</strong></div>)}</div>
    <p>{sales.sums.completed} completed · {sales.sums.cancelled} cancelled · {sales.sums.orders} orders placed. {sales.sums.unknownUnits>0&&sales.sums.unknownUnits+' units lack historical cost.'}</p>
    <h4>Daily delivered merchandise by order date</h4>{sales.trend.length?sales.trend.map(([date,value])=><div key={date}><time>{date}</time> <meter min={0} max={Math.max(1,...sales.trend.map(r=>r[1]))} value={value}/> {currency(value)}</div>):<p>No paid deliveries in this period.</p>}</>}
    {report?<><div className="stat-grid">{Object.entries(kinds).filter(([k])=>!filters.kind||k===filters.kind).map(([k,v])=><div className="stat panel" key={k}><small>{v}</small><strong>{currency(report.totals[k]||0)}</strong></div>)}</div>
    <h4>Recorded cash movements</h4><p>Manual inflows {currency((report.totals.CAPITAL||0)+(report.totals.LOAN||0)+(report.totals.OTHER_INCOME||0))} · Manual outflows {currency((report.totals.CAPEX||0)+(report.totals.EXPENSE||0))}</p>{sales&&!filters.kind&&<p>Seller settlements paid in this period {currency(sales.settlementsPaid)}.</p>}
    <p>Opening and closing cash balances require a reconciled opening balance and dated payment collections and refunds. Historical order values alone do not establish cash movement dates.</p>
    {sales&&!filters.storeId&&!filters.kind&&<><h4>Merchandise contribution</h4><p>Company merchandise plus seller commission, less known unit costs, before fees and operating costs.</p>{sales.sums.unknownUnits||sales.sums.confirmedRefunds?<p>Unavailable for this period because historical costs or attribution of confirmed refunds are incomplete.</p>:<strong>{currency(sales.sums.ownedSales+sales.sums.commission-sales.sums.cost)}</strong>}<p>Operating expenses recorded separately: {currency(report.totals.EXPENSE||0)}. Net profit requires complete costs, tax and reconciliation records.</p></>}
    <p>{report.count} matching entries</p><button disabled={busy||!report.count} onClick={exportEntries}>Export filtered register</button> <button onClick={()=>window.print()}>Print statement</button>{report.rows.map(r=><article className="account-order" key={r.id}><div><b>{r.title} · {currency(r.amountPaise)}</b><p>{r.day.slice(0,10)} · {kinds[r.kind]} · {r.party} · {r.category}</p>{r.notes}</div>{r.reversalOf?<small>Reversal</small>:<button disabled={busy} onClick={()=>reverse(r.id)}>Reverse</button>}</article>)}
    <button disabled={filters.page===1} onClick={()=>setFilters({...filters,page:filters.page-1})}>Previous</button> <button disabled={filters.page*50>=report.count} onClick={()=>setFilters({...filters,page:filters.page+1})}>Next</button></>:!error&&<p role="status">Loading statement…</p>}</section></section>;
}
