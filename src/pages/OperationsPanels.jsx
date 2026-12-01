import React, { useEffect, useState } from 'react';
import DeliveryMap from '../components/DeliveryMap.jsx';
import { api } from '../lib/api.js';
import { useApp } from '../lib/store.jsx';
import { money } from '../lib/money.js';
import { products } from '../data/products.js';

const optionalNumber=(data,key)=>data.get(key)===''?null:Number(data.get(key));
const fields={freeDeliveryAbove:'Free delivery threshold',deliveryFee:'Standard delivery',handling:'Handling charge',
  smallCartBelow:'Small-basket threshold',smallCartFee:'Small-basket fee',giftPacking:'Gift packing',minOrder:'Minimum order'};

function useWorkspace(load) {
  const [data,setData]=useState(null);
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const refresh=()=>load().then(setData).catch(error=>setNotice(error.message));
  useEffect(()=>{refresh();},[]);
  const save=async task=>{
    if(busy)return;
    setBusy(true);
    setNotice('');
    try {await task();await refresh();setNotice('Changes saved.');}
    catch(error){setNotice(error.message);}
    finally{setBusy(false);}
  };
  return {data,notice,busy,save};
}
const submit = callback => event => { event.preventDefault(); callback(new FormData(event.currentTarget)); };

function ZoneForm({zone,busy,save}) {
  return <form className="panel ops-form" onSubmit={submit(data=>save(data.get('pin'),{
    area:data.get('area'),eta:optionalNumber(data,'eta'),serviceable:data.get('serviceable')==='on',
    deliveryFee:optionalNumber(data,'deliveryFee')
  }))}>
    <label>PIN <input name="pin" defaultValue={zone?.pin} readOnly={!!zone} pattern="[0-9]{6}" required /></label>
    <label>Area <input name="area" defaultValue={zone?.area} required /></label>
    <label>ETA in minutes <input name="eta" type="number" min="1" defaultValue={zone?.eta??''} /></label>
    <label>Delivery fee override <input name="deliveryFee" type="number" min="0" defaultValue={zone?.deliveryFee??''} /></label>
    <label><input type="checkbox" name="serviceable" defaultChecked={zone?.serviceable??true} /> Delivery available</label>
    <button className="secondary" disabled={busy}>{zone?'Save zone':'Add zone'}</button>
  </form>;
}

export function DeliverySettings() {
  const {refreshConfig}=useApp();
  const {data,busy,notice,save}=useWorkspace(()=>api('/config'));
  const updateZone=(pin,body)=>save(async()=>{await api('/admin/delivery-zones/'+encodeURIComponent(pin),{method:'PUT',body});await refreshConfig();});
  return <section>
    {notice && <p role="status">{notice}</p>}
    <h2>Delivery pricing</h2>
    {data && <form className="panel ops-form" onSubmit={submit(values=>save(async()=>{
      const body=Object.fromEntries(Object.keys(fields).map(key=>[key,Number(values.get(key))]));
      await api('/admin/delivery-pricing',{method:'PUT',body});
      await refreshConfig();
    }))}>
      {Object.entries(fields).map(([key,label])=><label key={key}>{label} (₹)
        <input name={key} type="number" min="0" required defaultValue={data.fees[key]} />
      </label>)}
      <button className="primary" disabled={busy}>Save pricing</button>
    </form>}
    {data?.checkoutOptions&&<><h2>Checkout options</h2><form className="panel ops-form" onSubmit={submit(values=>save(async()=>{
      const amount=String(values.get('bagFee')||'').trim();
      await api('/admin/checkout-options',{method:'PUT',body:{bagFee:amount===''?null:Number(amount),gstin:values.get('gstin')==='on'}});
      await refreshConfig();
    }))}>
      <label>Shopping bag fee in rupees (blank to disable)<input name="bagFee" type="number" min="0" max="500" step="1" defaultValue={data.checkoutOptions.bagFee??''}/></label>
      <label><input type="checkbox" name="gstin" defaultChecked={data.checkoutOptions.gstin}/> Collect GSTIN billing details</label>
      <button className="primary" disabled={busy}>Save checkout options</button>
    </form></>}
    <h2>Delivery zones</h2>
    <ZoneForm busy={busy} save={updateZone} />
    {data?.serviceAreas.map(zone=><ZoneForm key={zone.pin} zone={zone} busy={busy} save={updateZone}/>)}
  </section>;
}
export function StoreApproval() {
  const {data,notice,busy,save}=useWorkspace(()=>Promise.all([api('/admin/stores'),api('/admin/store-orders')]));
  const [stores,settlements]=data||[[],[]];
  return <section className="panel"><h2>Store approval</h2>{notice&&<p role="status">{notice}</p>}
    {stores.length===0&&<p>No store applications yet.</p>}
    {stores.map(store=><form key={store.id} className="ops-form" onSubmit={submit(values=>save(()=>api('/admin/stores/'+store.id,{
      method:'PATCH',body:{active:values.get('active')==='on',commissionBps:Math.round(Number(values.get('commission'))*100)}
    })))}>
      <strong>{store.name} · {store.seller.storeName}</strong>
      <p>{store.address} · {store.pins.join(', ')}</p>
      <label><input type="checkbox" name="active" defaultChecked={store.active} /> Approve for fulfilment</label>
      <label>Commission (%) <input name="commission" type="number" min="0" max="100" step="0.01" defaultValue={store.commissionBps/100} required/></label>
      <button className="secondary" disabled={busy}>Save store</button>
    </form>)}
    <h3>Seller settlements</h3>
    {settlements.map(row=><article className="account-order col" key={row.id}>
      <b>{row.store.name} · {row.order.orderNumber}</b>
      <p>Commission {money(row.commission)} · {row.settledAt ? 'Recorded ' + money(row.settledAmount) : 'Net before refunds ' + money(row.net)}</p>
      {!row.settledAt && row.order.status==='DELIVERED' && row.order.paymentStatus==='PAID' &&
        <button className="secondary" disabled={busy} onClick={()=>{
          const reference=prompt('Reference for the externally verified settlement');
          if(reference?.trim().length>=5)save(()=>api('/admin/store-orders/'+row.id+'/settlement',{method:'POST',body:{reference}}));
        }}>Record verified settlement</button>}
    </article>)}
  </section>;
}
function ListingEditor({store,listing,busy,save}) {
  return <form className="ops-form" onSubmit={submit(values=>save(()=>api(
    '/seller/stores/'+store.id+'/listings/'+encodeURIComponent(values.get('product')), {method:'PUT',body:{
      price:Number(values.get('price')),stock:Number(values.get('stock')),active:values.get('active')==='on'
    }}
  )))}>
    {listing?<><b>{listing.product.name}</b><input type="hidden" name="product" value={listing.productId}/></>:<label>Product
      <select name="product" required defaultValue=""><option value="" disabled>Choose product</option>
      {products.filter(p=>!store.listings.some(l=>l.productId===p.id)).map(p=><option key={p.id} value={p.id}>{p.name} · {p.brand}</option>)}</select>
    </label>}
    <label>Price (₹) <input name="price" type="number" min="1" required defaultValue={listing?.price}/></label>
    <label>Units in stock <input key={listing?.stock} name="stock" type="number" min="0" required defaultValue={listing?.stock}/></label>
    <label><input name="active" type="checkbox" defaultChecked={listing?.active??true}/> Available</label>
    <button className="secondary" disabled={busy}>{listing?'Update listing':'Add listing'}</button>
  </form>;
}
export function SellerStores() {
  const {data,notice,busy,save}=useWorkspace(async()=>Promise.all([api('/seller/stores'),api('/seller/fulfilment')]));
  const [stores,orders]=data||[[],[]];
  const [storePin,setStorePin]=useState({latitude:null,longitude:null});
  return <section>
    <h2>Independent stores</h2>
    {notice&&<p role="status">{notice}</p>}
    <form className="panel ops-form" onSubmit={submit(values=>save(()=>api('/seller/stores',{method:'POST',body:{
      name:values.get('name'),address:values.get('address'),pins:values.get('pins').split(/[\s,]+/).filter(Boolean),
      minOrder:Number(values.get('minOrder')),latitude:optionalNumber(values,'latitude'),
      longitude:optionalNumber(values,'longitude'),radiusKm:optionalNumber(values,'radiusKm')
    }})))}>
      <label>Store name <input name="name" required /></label><label>Pickup address <input name="address" required /></label>
      <label>Delivery PINs <input name="pins" placeholder="600001, 600020" required /></label>
      <label>Minimum order (₹) <input name="minOrder" type="number" min="0" required defaultValue="0" /></label>
      <label>Latitude <input name="latitude" type="number" step="any" min="-90" max="90" value={storePin.latitude??''} onChange={e=>setStorePin(p=>({...p,latitude:e.target.value===''?null:Number(e.target.value)}))}/></label>
      <label>Longitude <input name="longitude" type="number" step="any" min="-180" max="180" value={storePin.longitude??''} onChange={e=>setStorePin(p=>({...p,longitude:e.target.value===''?null:Number(e.target.value)}))}/></label>
      <DeliveryMap destination={storePin} onPick={setStorePin} label="Store pickup location"/>
      <label>Radius (km) <input name="radiusKm" type="number" step="any" min="0" /></label>
      <button className="primary" disabled={busy}>Request store approval</button>
    </form>
    {stores.map(store=><section className="panel" key={store.id}><h3>{store.name}</h3>
      <p>{store.active?'Active':'Pending approval or suspended'}</p>
      <form className="ops-form" onSubmit={submit(values=>save(()=>{
        const opens=String(values.get('opens')||'').trim(),closes=String(values.get('closes')||'').trim();
        const days=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
        const operatingHours=Object.fromEntries(days.map(day=>[day,opens&&closes?[{opens,closes}]:[]]));
        const cap=String(values.get('maxActiveOrders')||'').trim();
        return api('/seller/stores/'+store.id,{method:'PATCH',body:{operatingHours,
          holidays:String(values.get('holidays')||'').split(/[\s,]+/).filter(Boolean),timezone:values.get('timezone'),
          temporarilyClosed:values.get('temporarilyClosed')==='on',maxActiveOrders:cap===''?null:Number(cap)}});
      }))}>
        <h4>Store availability</h4>
        <label>Open daily from <input name="opens" type="time" defaultValue={store.operatingHours?.monday?.[0]?.opens||''}/></label>
        <label>Open daily until <input name="closes" type="time" defaultValue={store.operatingHours?.monday?.[0]?.closes||''}/></label>
        <label>Time zone <input name="timezone" defaultValue={store.timezone||'Asia/Kolkata'} required/></label>
        <label>Holiday dates (YYYY-MM-DD, comma separated) <input name="holidays" defaultValue={(store.holidays||[]).join(', ')}/></label>
        <label>Maximum active store orders <input name="maxActiveOrders" type="number" min="1" max="10000" defaultValue={store.maxActiveOrders??''}/></label>
        <label><input name="temporarilyClosed" type="checkbox" defaultChecked={store.temporarilyClosed}/> Temporarily closed</label>
        <button className="secondary" disabled={busy}>Save availability</button>
      </form>
      <ListingEditor store={store} busy={busy} save={save} />
      {store.listings.map(listing=><ListingEditor key={listing.id} store={store} listing={listing} busy={busy} save={save}/>)}
    </section>)}
    <section className="panel"><h2>Orders to fulfil</h2>
      {!orders.length&&<p>No store orders yet.</p>}
      {orders.map(row=>{
        const next={PENDING:'ACCEPTED',ACCEPTED:'PICKING',PICKING:'PACKED'}[row.status];
        return <article className="account-order col" key={row.id}>
          <b>{row.store.name} · {row.order.orderNumber} · {row.status.toLowerCase()}</b>
          <p>{row.items.map(item=>item.productName+' × '+item.quantity).join(', ')}</p>
          <p>Subtotal {money(row.subtotal)} · Discount {money(row.discount)} · Commission {money(row.commission)} · Net before refunds {money(row.net)}</p>
          {next && (row.order.paymentMethod==='COD'||row.order.paymentStatus==='PAID') &&
            <button className="secondary" disabled={busy} onClick={()=>save(()=>api('/seller/fulfilment/'+row.id,{method:'PATCH',body:{status:next}}))}>{next.toLowerCase()}</button>}
        </article>;
      })}
    </section>
  </section>;
}

export function StaffPicker({role}){
  const [search,setSearch]=useState(''),[fixtures,setFixtures]=useState(false),[rows,setRows]=useState([]),[notice,setNotice]=useState('');
  useEffect(()=>{
    let active=true;setRows([]);setNotice('');
    if(search.trim().length<2)return;
    const timer=setTimeout(()=>api('/admin/staff-candidates?'+new URLSearchParams({search:search.trim(),fixtures}))
      .then(data=>{if(active){const eligible=data.filter(x=>x.role==='CUSTOMER'||x.role===role);setRows(eligible);setNotice(eligible.length?'':'No eligible accounts found.');}}).catch(e=>{if(active)setNotice(e.message);}),250);
    return ()=>{active=false;clearTimeout(timer);};
  },[search,fixtures,role]);
  return <><label>Find a registered account<input maxLength={150} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Name or email"/></label>
    <label className="fn-inline"><input type="checkbox" checked={fixtures} onChange={e=>setFixtures(e.target.checked)}/> Include test-domain accounts</label>
    <label>Account<select name="userId" defaultValue="" required><option value="">Select a matching account</option>{rows.map(x=><option value={x.id} key={x.id}>{x.name?x.name+' · ':''}{x.loginEmail||x.email||x.phone}</option>)}</select></label>
    {notice&&<p role="status">{notice}</p>}</>;
}
export function DeliveryStaff(){
  const {data,notice,busy,save}=useWorkspace(()=>api('/admin/delivery-partners'));
  return <section className="panel"><form className="ops-form" onSubmit={submit(values=>save(()=>api('/admin/staff/delivery/'+encodeURIComponent(values.get('userId')),{method:'PUT'})))}>
  <h3>Assign delivery partner</h3><details><summary>Onboard someone new</summary><p>Have the partner open the storefront and sign in with Google or email to register. Then search for that email below and assign the role.</p></details><StaffPicker/><button className="primary" disabled={busy}>Assign delivery role</button></form><p role="status">{notice}</p><p>Ask assigned partners to sign in again and open Delivery workspace.</p>
  {data?.map(x=><p key={x.id}>{x.name||x.loginEmail} · {x.phone||'No phone on file'}</p>)}</section>;
}

export function WarehouseConsole({admin=false}) {
  const {data,notice,busy,save}=useWorkspace(async()=>Promise.all([api('/warehouses'),api('/stock-transfers')]));
  const [warehouses,transfers]=data||[[],[]];
  const [selected,setSelected]=useState('');
  const [stores,setStores]=useState([]),[stockError,setStockError]=useState('');
  useEffect(()=>{if(admin)api('/admin/stores').then(setStores).catch(e=>setStockError(e.message));},[admin]);
  const warehouse=warehouses.find(row=>row.id===selected);
  const [location,setLocation]=useState({latitude:null,longitude:null});
  const [inventory,setInventory]=useState([]);
  const [transferLines,setTransferLines]=useState(1);
  useEffect(()=>{let active=true;setInventory([]);if(selected)api('/warehouses/'+selected+'/inventory').then(rows=>{if(active)setInventory(rows);}).catch(e=>{if(active)setStockError(e.message);});return ()=>{active=false;};},[selected,data]);
  const createWarehouse=values=>save(async()=>{const opens=String(values.get('opens')||'').trim(),closes=String(values.get('closes')||'').trim();const days=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];const operatingHours=opens&&closes?Object.fromEntries(days.map(day=>[day,[{opens,closes}]])):null;const row=await api('/admin/warehouses',{method:'POST',body:{code:values.get('code').trim().toUpperCase(),name:values.get('name'),type:values.get('type'),description:values.get('description')||null,contactName:values.get('contactName')||null,contactPhone:values.get('contactPhone')||null,email:values.get('email')||null,address:values.get('address'),city:values.get('city')||null,state:values.get('state')||null,pin:values.get('pin')||null,pins:String(values.get('pins')).split(/[\s,]+/).filter(Boolean),latitude:location.latitude,longitude:location.longitude,radiusKm:values.get('radiusKm')?Number(values.get('radiusKm')):null,maxCapacity:values.get('maxCapacity')?Number(values.get('maxCapacity')):null,operatingHours,timezone:values.get('timezone'),priority:Number(values.get('priority')||0)}});setSelected(row.id);setLocation({latitude:null,longitude:null});});
  return <section>
    <h2>Warehouse operations</h2>{notice&&<p role="status">{notice}</p>}
    {admin&&<form className="panel ops-form" onSubmit={submit(createWarehouse)}>
      <h3>Add warehouse</h3><label>Warehouse code<input name="code" required pattern="[A-Za-z0-9-]{2,30}"/></label><label>Name<input name="name" required minLength="2"/></label>
      <label>Type<select name="type" defaultValue="LOCAL"><option value="CENTRAL">Central warehouse</option><option value="REGIONAL">Regional warehouse</option><option value="LOCAL">Local warehouse</option><option value="DARK_STORE">Dark store</option><option value="DISTRIBUTION_CENTER">Distribution center</option></select></label>
      <label>Description<textarea name="description" maxLength="1000"/></label><label>Contact person<input name="contactName" maxLength="100"/></label><label>Contact number<input name="contactPhone" inputMode="numeric" pattern="[6-9][0-9]{9}"/></label><label>Email<input name="email" type="email" maxLength="254"/></label>
      <label>Complete address<input name="address" required minLength="5"/></label><label>City<input name="city"/></label><label>State<input name="state"/></label><label>Warehouse PIN<input name="pin" pattern="[0-9]{6}"/></label>
      <label>Service PINs<input name="pins" required placeholder="600001, 600020"/></label><label>Delivery radius (km)<input name="radiusKm" type="number" min="0.1" max="500" step="0.1"/></label>
      <label>Maximum storage capacity (units)<input name="maxCapacity" type="number" min="1" max="100000000"/></label><label>Open daily from<input name="opens" type="time"/></label><label>Open daily until<input name="closes" type="time"/></label><label>Time zone<input name="timezone" defaultValue="Asia/Kolkata" required/></label><label>Fulfillment priority<input name="priority" type="number" min="0" max="100000" defaultValue="0"/></label>
      <label>Latitude<input type="number" value={location.latitude??''} readOnly/></label><label>Longitude<input type="number" value={location.longitude??''} readOnly/></label><DeliveryMap destination={location} onPick={setLocation} label="Select warehouse location"/>
      <button className="primary" disabled={busy}>Create warehouse</button>
    </form>}
    <div className="panel"><label>Warehouse<select value={selected} onChange={event=>setSelected(event.target.value)}><option value="">Select assigned warehouse</option>{warehouses.map(row=><option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}</select></label>
      {admin&&warehouse&&<div className="row-actions"><button className="secondary" disabled={busy} onClick={()=>save(()=>api(`/admin/warehouses/${warehouse.id}`,{method:'PATCH',body:{active:!warehouse.active}}))}>{warehouse.active?'Deactivate warehouse':'Activate warehouse'}</button><button className="secondary" disabled={busy} onClick={()=>save(()=>api(`/admin/warehouses/${warehouse.id}`,{method:'PATCH',body:{temporarilyClosed:!warehouse.temporarilyClosed}}))}>{warehouse.temporarilyClosed?'Reopen warehouse':'Temporarily close warehouse'}</button><span>{warehouse.active?'Active':'Inactive'} · {warehouse.temporarilyClosed?'Temporarily closed':'Open'}</span></div>}
      {admin&&selected&&<form className="ops-form" onSubmit={submit(values=>save(()=>api(`/admin/warehouses/${selected}/managers/${encodeURIComponent(values.get('userId'))}`,{method:'PUT'})))}><StaffPicker role="WAREHOUSE_MANAGER"/><small>Role changes revoke the current session. The manager must sign in again.</small><button className="secondary" disabled={busy}>Assign warehouse manager</button></form>}
      {admin&&selected&&<form className="ops-form" onSubmit={submit(values=>save(()=>api(`/admin/warehouses/${selected}/stores/${encodeURIComponent(values.get('storeId'))}`,{method:'PUT',body:{primary:values.get('primary')==='on',priority:Number(values.get('priority')||0)}})))}><label>Store<select name="storeId" required defaultValue=""><option value="">Select store</option>{stores.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></label><label>Link priority<input name="priority" type="number" min="0" max="100000" defaultValue="0"/></label><label><input name="primary" type="checkbox"/> Primary warehouse for store</label><button className="secondary" disabled={busy}>Link store</button></form>}
      {warehouse?.linkedStores?.length>0&&<p>Linked stores: {warehouse.linkedStores.map(link=>link.store.name).join(', ')}</p>}
      {stockError&&<p role="alert">{stockError}</p>}
      {admin&&warehouse?.managers?.map(x=><div className="account-order" key={x.user.id}><span>{x.user.name||x.user.loginEmail}</span><button className="secondary" disabled={busy} onClick={()=>window.confirm('Revoke warehouse access?')&&save(()=>api('/admin/warehouses/'+selected+'/managers/'+x.user.id,{method:'DELETE'}))}>Revoke access</button></div>)}
      {selected&&<form className="ops-form" onSubmit={submit(v=>save(()=>api('/warehouses/'+selected+'/inventory/'+encodeURIComponent(v.get('product')),{method:'PUT',body:{quantity:Number(v.get('quantity')),reason:v.get('reason')}})))}>
        <h3>Add stock or set a physical count</h3><label>Product<select required name="product" defaultValue=""><option value="">Select product</option>{products.map(x=><option key={x.id} value={x.id}>{x.name} · {x.unit}</option>)}</select></label>
        <label>Count<input name="quantity" type="number" min="0" required/></label><label>Reason<input name="reason" minLength="3" maxLength="100" required/></label><button className="primary" disabled={busy}>Save count</button></form>}
      {selected&&<><h3>Inventory</h3>{!inventory.length&&<p>No stock found. Use the physical count form to add inventory.</p>}<div className="tbl-wrap"><table className="tbl"><thead><tr><th>Product</th><th>On hand</th><th>Reserved</th><th>Available</th><th>Adjustment</th></tr></thead><tbody>{inventory.map(row=><tr key={row.id}><td>{row.product.name} · {row.product.unit}</td><td>{row.quantity}</td><td>{row.reserved}</td><td>{row.quantity-row.reserved}</td><td><button className="secondary" disabled={busy} onClick={()=>{const value=prompt('Set verified physical quantity',String(row.quantity));if(value!=null&&/^\d+$/.test(value))save(()=>api(`/warehouses/${selected}/inventory/${row.productId}`,{method:'PUT',body:{quantity:Number(value),reason:'MANAGER_STOCK_COUNT'}}));}}>Set count</button></td></tr>)}</tbody></table></div><p>Transfers are available below. Only assigned managers can access this warehouse.</p></>}
      {!selected&&<p role="status">{warehouses.length?'Select an assigned warehouse to view stock.':admin?'No warehouse exists yet. Use Add warehouse above.':'No warehouse is assigned to this account. Ask an administrator to assign one, then sign in again.'}</p>}
    </div>
    {selected&&<form className="panel ops-form" onSubmit={submit(values=>save(()=>api(`/warehouses/${selected}/transfers`,{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:{destinationId:values.get('destinationId'),lines:values.getAll('productId').map((productId,index)=>({productId,quantity:Number(values.getAll('quantity')[index])})),note:values.get('note')||undefined}})))}>
      <h3>Request stock transfer</h3><label>Destination<select name="destinationId" required defaultValue=""><option value="" disabled>Select warehouse</option>{warehouses.filter(row=>row.id!==selected).map(row=><option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}</select></label>
      {Array.from({length:transferLines},(_,i)=><fieldset key={i} className="fn-review"><legend>Product {i+1}</legend><label>Product<select name="productId" required defaultValue=""><option value="">Select stock at source</option>{inventory.filter(x=>x.quantity>x.reserved).map(x=><option value={x.productId} key={x.id}>{x.product.name} · {x.product.unit} · {x.quantity-x.reserved} available</option>)}</select></label><label>Quantity<input name="quantity" type="number" min="1" max="100000" required/></label></fieldset>)}
      <div className="row-actions"><button className="secondary" type="button" disabled={busy||transferLines>=20} onClick={()=>setTransferLines(n=>n+1)}>Add another product</button><button className="secondary" type="button" disabled={busy||transferLines<=1} onClick={()=>setTransferLines(n=>n-1)}>Remove last product</button></div><label>Note<input name="note" maxLength="300"/></label><button className="secondary" disabled={busy}>Request transfer</button>
    </form>}
    <div className="panel"><h3>Stock transfers</h3>{transfers.map(row=><article className="account-order" key={row.id}><div><b>{row.source.code} → {row.destination.code} · {row.status}</b><p>{row.lines.map(line=>`${line.product.name} × ${line.quantity}`).join(', ')}</p></div>{row.status==='REQUESTED'&&(admin||row.sourceId===selected)&&<button className="secondary" disabled={busy} onClick={()=>save(()=>api(`/stock-transfers/${row.id}/dispatch`,{method:'POST'}))}>Dispatch</button>}{row.status==='DISPATCHED'&&(admin||row.destinationId===selected)&&<button className="secondary" disabled={busy} onClick={()=>save(()=>api(`/stock-transfers/${row.id}/receive`,{method:'POST'}))}>Receive</button>}</article>)}{!transfers.length&&<p>No transfers recorded.</p>}</div>
  </section>;
}

export function StoreManagerConsole() {
  const {data,notice,busy,save}=useWorkspace(async()=>api('/manager/stores'));
  const stores=data||[];
  const [selected,setSelected]=useState('');
  const [orders,setOrders]=useState({});
  useEffect(()=>{if(stores.length&&!stores.some(store=>store.id===selected))setSelected(stores[0].id);},[stores,selected]);
  const [activity,setActivity]=useState([]),[orderError,setOrderError]=useState('');
  useEffect(()=>{let active=true;setOrders({});setActivity([]);setOrderError('');
    if(selected)Promise.all([api('/manager/stores/'+selected+'/orders'),api('/manager/stores/'+selected+'/activity')])
      .then(([rows,events])=>{if(active){setOrders({[selected]:rows});setActivity(events);}}).catch(e=>{if(active)setOrderError(e.message);});
    return ()=>{active=false;};},[selected,data]);
  const store=stores.find(row=>row.id===selected);
  return <section><h2>Store manager</h2>{notice&&<p role="status">{notice}</p>}{stores.length>1&&<label>Assigned store<select value={selected} onChange={event=>setSelected(event.target.value)}>{stores.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}{store&&<article className="panel" key={store.id}>
    <h3>{store.name}</h3><p>{store.address} · {store.active?'Active':'Inactive'}</p>
    <form className="ops-form" key={store.id+store.temporarilyClosed+'-'+store.maxActiveOrders} onSubmit={submit(d=>save(()=>api('/manager/stores/'+store.id+'/settings',{method:'PATCH',body:{temporarilyClosed:d.has('closed'),maxActiveOrders:optionalNumber(d,'capacity'),holidays:String(d.get('holidays')||'').split(',').map(s=>s.trim()).filter(Boolean)}})))}>
      <h4>Operations</h4><label><input type="checkbox" name="closed" defaultChecked={store.temporarilyClosed}/> Temporarily closed</label><label>Active order limit<input type="number" name="capacity" min={1} max={10000} defaultValue={store.maxActiveOrders||''}/></label><label>Holidays (YYYY-MM-DD, separated by commas)<input name="holidays" defaultValue={store.holidays.join(', ')}/></label><button disabled={busy}>Save settings</button></form>
    {orderError&&<p role="alert">{orderError}</p>}<p>{store.listings.reduce((n,r)=>n+r.stock,0)} units across {store.listings.length} listings</p>
    <details><summary>Adjust a listing</summary>{store.listings.map(r=><form key={r.id+':'+r.stock+':'+r.price} className="ops-form" onSubmit={submit(d=>save(()=>api('/manager/stores/'+store.id+'/listings/'+r.id,{method:'PATCH',body:{price:Number(d.get('price')),delta:Number(d.get('delta')),active:d.has('active'),reason:d.get('reason')}})))}><h4>{r.product.name}</h4><label>Price ₹<input type="number" name="price" min={1} required defaultValue={r.price}/></label><label>Stock change (+ or −)<input type="number" name="delta" defaultValue={0} required/></label><label><input type="checkbox" name="active" defaultChecked={r.active}/> Listed for sale</label><label>Reason<input name="reason" required minLength={3}/></label><button disabled={busy}>Save adjustment</button></form>)}</details>
    <details><summary>Inventory history</summary>{!activity.length&&<p>No movements recorded.</p>}{activity.map(r=><p key={r.id}>{r.listing.product.name} · {r.delta} · {r.reason} · {new Date(r.createdAt).toLocaleString('en-IN')}</p>)}</details>
    <h4>Store inventory</h4><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Product</th><th>Price</th><th>Stock</th></tr></thead><tbody>{store.listings.map(row=><tr key={row.id}><td>{row.product.name}</td><td>{money(row.price)}</td><td>{row.stock}</td></tr>)}</tbody></table></div>
    <h4>Orders</h4>{(orders[store.id]||[]).map(order=><div className="account-order" key={order.id}><div><b>{order.order.orderNumber} · {order.status}</b><p>{order.items.map(item=>`${item.productName} × ${item.quantity}`).join(', ')}</p></div>
      {({PENDING:'ACCEPTED',ACCEPTED:'PICKING',PICKING:'PACKED'})[order.status]&&<button className="secondary" disabled={busy} onClick={()=>save(()=>api(`/manager/stores/${store.id}/fulfilment/${order.id}`,{method:'PATCH',body:{status:({PENDING:'ACCEPTED',ACCEPTED:'PICKING',PICKING:'PACKED'})[order.status]}}))}>Advance fulfilment</button>}</div>)}
  </article>}{data===null&&!notice&&<p role="status">Loading assigned stores…</p>}{data&&!stores.length&&<p role="status">No store is assigned to this account. Ask an administrator to assign a store, then sign in again.</p>}</section>;
}

export function StoreManagerAdmin() {
  const [data,setData]=useState(null), [query,setQuery]=useState(''), [store,setStore]=useState('');
  const [status,setStatus]=useState(''), [message,setMessage]=useState(''), [error,setError]=useState('');
  const [revision,setRevision]=useState(0), [saving,setSaving]=useState(false), [loading,setLoading]=useState(true);
  useEffect(()=>{
    let active=true;
    setLoading(true);setError('');
    const timer=setTimeout(()=>api('/admin/manager-directory?search='+encodeURIComponent(query.trim()))
      .then(rows=>{if(active)setData(rows);}).catch(e=>{if(active)setError(e.message);})
      .finally(()=>{if(active)setLoading(false);}),180);
    return ()=>{active=false;clearTimeout(timer);};
  },[query,revision]);
  async function change(method,userId,storeId){
    if(!storeId || saving)return;
    if(method==='DELETE'&&!window.confirm('Revoke access to this store?'))return;
    setSaving(true);setMessage('');setError('');
    try{await api('/admin/stores/'+encodeURIComponent(storeId)+'/managers/'+encodeURIComponent(userId),{method});
      setMessage(method==='PUT'?'Manager assigned. Ask them to sign in again.':'Store access revoked.');setRevision(v=>v+1);
    }catch(e){setError(e.message);}finally{setSaving(false);}
  }
  const rows=(data?.assignments||[]).filter(r=>(!store||r.storeId===store)&&(!status||r.user.isActive===(status==='active'))&&
    [r.user.name,r.user.loginEmail,r.user.email].some(v=>String(v||'').toLowerCase().includes(query.trim().toLowerCase())));
  return <section><h1>Store managers</h1>{loading&&<p role="status">Loading directory…</p>}{error&&<p role="alert">{error} <button onClick={()=>setRevision(v=>v+1)}>Retry</button></p>}{message&&<p role="status">{message}</p>}
    {data&&<><div className="panel ops-form"><h2>Assign a manager</h2>{!data.stores.length?<p>There are no stores to assign. Approve a seller and have them register a store. <a href="#/admin?tab=Stores">Manage stores</a></p>:<>
    <label>Store<select value={store} onChange={e=>setStore(e.target.value)}><option value="">All stores</option>{data.stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    <label>Find a registered account<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Name or email"/></label>
    {!store&&<p>Select a store to assign a registered account.</p>}{query.trim().length>=2&&!loading&&!error&&(!data.candidates.length?<p>No eligible accounts found.</p>:data.candidates.map(u=><div className="account-order" key={u.id}><span>{u.name} · {u.loginEmail||u.email}</span><button className="secondary" disabled={!store||saving||data.assignments.some(a=>a.userId===u.id&&a.storeId===store)} onClick={()=>change('PUT',u.id,store)}>Assign manager</button></div>))}</>}</div>
    <div className="panel"><h2>Assignments</h2><label>Account status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">All</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
    {!rows.length&&<p>No assignments match these filters.</p>}{rows.map(r=><div className="account-order" key={r.storeId+r.userId}><div><b>{r.user.name||r.user.loginEmail}</b><p>{r.user.loginEmail||r.user.email} · {r.user.phone} · {r.user.isActive?'Active':'Inactive'}</p>{r.store.name} · {new Date(r.createdAt).toLocaleDateString('en-IN')}</div><button disabled={saving} onClick={()=>change('DELETE',r.userId,r.storeId)}>Revoke access</button></div>)}</div>
    <div className="panel"><h2>Recent assignment history</h2>{!data.history.length&&<p>No changes recorded yet.</p>}{data.history.map(h=><p key={h.id}>{new Date(h.createdAt).toLocaleString('en-IN')} · {h.action} · {h.metadata?.store||data.stores.find(s=>s.id===h.metadata?.storeId)?.name||'Store unavailable'} · {h.metadata?.manager||data.assignments.find(a=>a.userId===h.metadata?.userId)?.user?.name||'Former account'}</p>)}</div></>}
  </section>;
}

export function DeliveryConfirmation({id,mutate}) {
  const [code,setCode]=useState('');
  return <form className="row-actions" onSubmit={event=>{event.preventDefault();mutate('/delivery/assignments/'+id+'/confirm','POST',{code});}}>
    <label>Customer delivery code <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code}
      onChange={event=>setCode(event.target.value.replace(/\D/g,''))} required/></label>
    <button className="primary" disabled={code.length!==6}>Confirm delivery</button>
  </form>;
}

export function DriverAvailability() {
  const {data,notice,busy,save}=useWorkspace(()=>api('/delivery/availability'));
  return <div className="panel"><h3>Delivery availability</h3>
    {notice&&<p role="status">{notice}</p>}
    {data&&<label><input type="checkbox" checked={data.available} disabled={busy}
      onChange={event=>{const available=event.target.checked;save(()=>api('/delivery/availability',{method:'PUT',body:{available}}));}}/> Available for new deliveries</label>}
  </div>;
}

export function DeliveryGps({id,destination,initialPartner}) {
  const [enabled,setEnabled]=useState(false);
  const [error,setError]=useState('');
  const [reported,setReported]=useState(null);
  useEffect(()=>{
    if(!enabled||!navigator.geolocation)return;
    let active=true, pending=false, latest=null, last=0;
    const send=()=>{
      if(!active||pending||!latest||Date.now()-latest.timestamp>45000||Date.now()-last<15000)return;
      pending=true;last=Date.now();
      const {latitude,longitude}=latest.coords;
      api('/delivery/assignments/'+id+'/location',{method:'POST',body:{latitude,longitude}})
        .then(row=>{if(active){setError('');setReported(row);}}).catch(err=>{if(active){setError(err.message);if([401,403,404,409].includes(err.status))setEnabled(false);}}).finally(()=>{pending=false;});
    };
    const watcher=navigator.geolocation.watchPosition(position=>{latest=position;send();},err=>{if(active){setError(err.message);setEnabled(false);}},{enableHighAccuracy:true,maximumAge:15000,timeout:20000});
    const timer=setInterval(()=>{if(active&&!pending&&(!latest||Date.now()-latest.timestamp>30000))navigator.geolocation.getCurrentPosition(p=>{if(active){latest=p;send();}},()=>{}, {maximumAge:15000,timeout:10000});else send();},15000);
    return ()=>{active=false;clearInterval(timer);navigator.geolocation.clearWatch(watcher);};
  },[enabled,id]);
  return <div className="row-actions">
    {navigator.geolocation&&<label><input type="checkbox" checked={enabled}
      onChange={event=>{setError('');setEnabled(event.target.checked);}}/> Share delivery location while this page stays open</label>}
    {error&&<p role="alert">{error}</p>}
    <DeliveryMap destination={destination} partner={reported||initialPartner}/>
  </div>;
}

function CouponForm({row,busy,save}) {
  return <form className="panel ops-form" onSubmit={submit(data=>save(()=>api('/admin/coupons/'+encodeURIComponent(data.get('code')),{
    method:'PUT',body:{type:data.get('type'),value:Number(data.get('value')),minOrder:Number(data.get('minOrder')),
      maxDiscount:optionalNumber(data,'maxDiscount'),usageLimit:optionalNumber(data,'usageLimit'),active:data.get('active')==='on',
      startsAt:data.get('startsAt')?new Date(data.get('startsAt')).toISOString():null,
      expiresAt:data.get('expiresAt')?new Date(data.get('expiresAt')).toISOString():null}
  })))}>
    <label>Code <input name="code" defaultValue={row?.code} readOnly={!!row} required /></label>
    <label>Discount type <select name="type" defaultValue={row?.type||'FLAT'}><option value="FLAT">Fixed amount</option>
      <option value="PERCENT">Percentage</option><option value="FREE_DELIVERY">Free delivery</option></select></label>
    <label>Value (0 for free delivery) <input type="number" name="value" min="0" required defaultValue={row?.value??0}/></label>
    <label>Minimum order <input type="number" name="minOrder" min="0" required defaultValue={row?.minOrder??0}/></label>
    <label>Maximum discount <input type="number" name="maxDiscount" min="1" defaultValue={row?.maxDiscount??''}/></label>
    <label>Usage limit <input type="number" name="usageLimit" min="1" defaultValue={row?.usageLimit??''}/></label>
    <label>Start time (browser time zone) <input type="datetime-local" name="startsAt" defaultValue={localTime(row?.startsAt)} /></label>
    <label>End time (browser time zone) <input type="datetime-local" name="expiresAt" defaultValue={localTime(row?.expiresAt)} /></label>
    <label><input type="checkbox" name="active" defaultChecked={row?.active??true} /> Active</label>
    <button className="secondary" disabled={busy}>{row?'Save coupon':'Create coupon'}</button>
  </form>;
}
function localTime(value) {
  if(!value)return '';
  const date=new Date(value);
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
export function CouponManagement() {
  const { data,notice,busy,save }=useWorkspace(()=>api('/admin/coupons'));
  return <section><h2>Coupons</h2>{notice&&<p role="status">{notice}</p>}
    <CouponForm busy={busy} save={save}/>
    {data?.map(row=><CouponForm key={row.code} row={row} busy={busy} save={save}/>)}
  </section>;
}

export function RefundRequest({order,mutate}) {
  const [requestKey,setRequestKey]=useState(null);
  return <details><summary>Request refund</summary>
    <form className="ops-form" onChange={()=>setRequestKey(null)} onSubmit={async event=>{
      event.preventDefault();
      const data=new FormData(event.currentTarget);
      const key=requestKey||crypto.randomUUID();
      setRequestKey(key);
      await mutate('/admin/orders/'+order.id+'/refund-request','POST',{
        amount:Number(data.get('amount')),reason:data.get('reason'),requestKey:key,
        orderItemId:data.get('item')||undefined
      });
    }}>
      <label>Scope <select name="item"><option value="">Order adjustment</option>
        {order.items.map(item=><option key={item.id} value={item.id}>{item.productName} × {item.quantity}</option>)}
      </select></label>
      <label>Refund (₹) <input name="amount" required type="number" min="1" max={order.total} /></label>
      <label>Reason <input name="reason" required minLength="5" maxLength="400" /></label>
      <button className="secondary">Save request</button>
    </form>
  </details>;
}
