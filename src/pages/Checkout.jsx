import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck, ArrowRight, MapPin } from 'lucide-react';
import { useApp, go } from '../lib/store.jsx';
import { computeBill, evaluateCoupon } from '../lib/pricing.js';
import { COUPONS } from '../data/config.js';
import { sellPrice, productById, products } from '../data/products.js';
import { money } from '../lib/money.js';
import { api } from '../lib/api.js';
import { payOrder } from '../lib/onlinePayment.js';
import { QtyControl } from '../components/ProductCard.jsx';
import { ProductThumb } from '../components/ProductImage.jsx';
import { AddressList } from '../components/AddressManager.jsx';

const DAYS = [0, 1, 2].map(d => { const t = new Date(Date.now() + d * 864e5); return { v: t.toDateString(), label: d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : t.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) }; });
const SLOTS = [['8 AM – 10 AM', 8], ['10 AM – 12 PM', 10], ['12 PM – 2 PM', 12], ['4 PM – 6 PM', 16], ['6 PM – 8 PM', 18], ['8 PM – 10 PM', 20]];
const slotOk = (dayIdx, h) => !(dayIdx === 0 && h <= new Date().getHours());

export default function Checkout() {
  const { cart, orders, selectedAddress, savedCoupons, placeOrder, notify, subPref, setSubPref, catalogVersion, profile, refreshOrders, configuration, changeQty, refreshCatalog, removeFromCart } = useApp();
  const [dealPrice, setDealPrice] = useState(null);
  const [couponChecking,setCouponChecking]=useState(false);
  const [bag, setBag] = useState(false);
  const [addBilling, setAddBilling] = useState(false);
  const [billing, setBilling] = useState({gstin:'',name:'',address:''});
  const options = configuration.checkoutOptions || {};
  const bagEnabled = bag && Number.isInteger(options.bagFee);
  const billingEnabled = addBilling && options.gstin;
  const [couponInput, setCouponInput] = useState(''); const [coupon, setCoupon] = useState(null); const [couponMsg, setCouponMsg] = useState('');
  const [gift, setGift] = useState(false); const [giftMsg, setGiftMsg] = useState(''); const [giftTo, setGiftTo] = useState('');
  const [tipSel, setTipSel] = useState(0); const [customTip, setCustomTip] = useState('');
  const [mode, setMode] = useState('asap'); const [dayIdx, setDayIdx] = useState(0); const [slot, setSlot] = useState('');
  const [note, setNote] = useState('');
  const orderAttempt = useRef(null);
  const addressPicker = useRef(null);
  const paymentSection = useRef(null);
  const [method, setMethod] = useState('COD');
  const [wallet,setWallet]=useState(null);
  useEffect(()=>{let active=true;if(method==='FRESHNEST_MONEY')api('/wallet').then(r=>{if(active)setWallet(Number(r.balancePaise)/100);}).catch(()=>{});return ()=>{active=false;};},[method]);
  const online = configuration.onlinePayments;
  const [quote,setQuote] = useState(null);
  const [quoteError,setQuoteError] = useState('');
  const [quoteVersion,retryQuote] = useState(0);
  const [pay, setPay] = useState({ state: 'idle', message: '' }); const [showTax, setShowTax] = useState(false);
  const tip = tipSel === -1 ? Number(customTip) || 0 : tipSel;
  const FEES=configuration.fees;
  const coupons=configuration.coupons||COUPONS;
  const estimate = useMemo(() => computeBill({ cart, coupon, gift, tip, fees:FEES }), [cart,coupon,gift,tip,catalogVersion,FEES]);
  const area = configuration.serviceAreas.find(a => a.pin === selectedAddress?.pin);
  const quoteKey=JSON.stringify([cart,selectedAddress?.id,selectedAddress?.lat,selectedAddress?.lon,selectedAddress?.pin,coupon?.code,gift,tip,bagEnabled,quoteVersion]);
  useEffect(() => {
    setQuoteError('');
    if (!selectedAddress || !area?.serviceable || !estimate.lines.length || !Number.isInteger(tip) || tip<0 || tip>500) return;
    let active=true;
    api('/checkout/quote',{method:'POST',body:{addressId:selectedAddress.id,couponCode:coupon?.code,gift,tip,...(bagEnabled?{bag:true}:{})}})
      .then(data=>{if(active)setQuote({key:quoteKey,data});})
      .catch(error=>{if(active)setQuoteError(error.message);});
    return ()=>{active=false;};
  },[quoteKey,area?.serviceable]);
  const confirmedQuote=quote?.key===quoteKey ? quote.data : null;
  const totals=confirmedQuote?.totals;
  const unavailable=confirmedQuote?.items.filter(line=>!productById[line.productId]||
    (line.productName&&productById[line.productId].name!==line.productName))||[];
  const unavailableCartIds=Object.keys(cart).filter(id=>!productById[id]||unavailable.some(line=>line.productId===id));
  const catalogueBlocked=unavailable.length>0||unavailableCartIds.length>0;
  const bill=totals ? {...estimate,
    lines: confirmedQuote.items.filter(line=>!unavailable.includes(line)).map(line=>{
      const p=productById[line.productId];
      return {p,qty:line.quantity,unit:line.unitPrice,total:line.lineTotal,mrpTotal:Math.max(line.unitPrice,p.price)*line.quantity,
        gstRate:line.taxRate,gstAmount:line.lineTotal-line.lineTotal/(1+line.taxRate/100)};
    }),
    subtotal:totals.subtotal, couponDiscount:totals.discount, delivery:totals.deliveryFee,
    handling:totals.handlingFee,smallCart:totals.smallCartFee,giftFee:totals.giftFee,bagFee:totals.bagFee,tipValue:totals.tip,gstTotal:totals.taxTotal,total:totals.total
  } : estimate;
  if (totals) {
    bill.mrpTotal=bill.lines.reduce((sum,line)=>sum+line.mrpTotal,0);
    bill.productDiscount=bill.mrpTotal-bill.subtotal;
  }

  // Re-validate an applied coupon whenever the cart changes (min-order may no longer hold).
  const live = coupon ? evaluateCoupon(coupon.code, bill.subtotal, orders.length > 0, coupons) : null;
  useEffect(() => {
    if (live && !live.ok) { setCoupon(null); setCouponMsg(live.message); }
  }, [live?.ok, live?.message]);

  const apply = code => { const r = evaluateCoupon(code, bill.subtotal, orders.length > 0, coupons); if (!r.ok) { setCouponMsg(r.message); return; } setCoupon(r.coupon); setCouponInput(r.coupon.code); setCouponMsg(`${r.coupon.code} applied`); };
  async function bestServerCoupon(){
    if(!selectedAddress||couponChecking)return;
    setCouponChecking(true);setCouponMsg('');
    try{
      const base={addressId:selectedAddress.id,gift,tip,...(bagEnabled?{bag:true}:{})};
      const quoteFor=couponCode=>api('/checkout/quote',{method:'POST',body:{...base,couponCode}});
      const standard=await quoteFor();
      const candidates=coupons.filter(row=>!row.min||row.min<=standard.totals.subtotal).slice(0,12);
      const quotes=await Promise.allSettled(candidates.map(async row=>({row,total:(await quoteFor(row.code)).totals.total})));
      const pick=quotes.flatMap(q=>q.status==='fulfilled'?[q.value]:[]).filter(x=>x.total<standard.totals.total).sort((a,b)=>a.total-b.total)[0];
      if(!pick){setCouponMsg('No listed coupon lowers this basket total.');return;}
      setCoupon(pick.row);setCouponInput(pick.row.code);setCouponMsg(pick.row.code+' selected. Review your updated total.');
    }catch(e){setCouponMsg(e.message);}
    finally{setCouponChecking(false);}
  }
  const problems = [];
  if(Object.keys(cart).some(id=>!productById[id])) problems.push('Remove unavailable products from your cart.');
  if (!bill.lines.length) problems.push('Your cart is empty.');
  if (quoteError) problems.push(quoteError);
  else if (selectedAddress && area?.serviceable && !confirmedQuote) problems.push('Checking current prices and stock…');
  if (!selectedAddress) problems.push('Add a delivery address.');
  else if (!area?.serviceable) problems.push('We don’t deliver to the selected address.');
  if (mode === 'scheduled' && !slot) problems.push('Pick a delivery slot.');
  if (tipSel === -1 && (customTip === '' || Number(customTip) < 0 || Number(customTip) > 500 || !Number.isInteger(Number(customTip)))) problems.push('Enter a tip between ₹0 and ₹500.');
  if (gift && !giftTo.trim()) problems.push('Enter the gift recipient’s name.');
  if(billingEnabled&&(!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(billing.gstin)||billing.name.trim().length<2))problems.push('Enter a valid GSTIN format and billing name.');

  const submit = async () => {
    if (problems.length || pay.state === 'processing') return;
    if(catalogueBlocked)return;
    const details = {
      slot: mode === 'asap' ? 'As soon as possible' : `${DAYS[dayIdx].v}, ${slot}`,
      note, gift, giftMsg, giftTo, tip, paymentMethod: method, expectedTotal: bill.total, coupon: coupon?.code, substitution: subPref,
      ...(bagEnabled?{bag:true}:{}),...(billingEnabled?{billing}:{})
    };
    const signature = JSON.stringify([selectedAddress.id, cart, details]);
    if (orderAttempt.current?.signature !== signature) {
      orderAttempt.current = { signature, key: crypto.randomUUID() };
    }
    setPay({ state: 'processing', message: '' });
    try {
      const order = await placeOrder({ ...details, key: orderAttempt.current.key });
      if (method === 'RAZORPAY') {
        go('/track/' + order.id);
        try {
          const status = await payOrder(order.id, { ...profile, phone: selectedAddress.phone || profile.phone });
          await refreshOrders();
          if (status === 'PAID') go('/confirmed/' + order.id);
          else if (status === 'PENDING') notify('Payment is being confirmed. Check the order status shortly.');
        } catch (error) { notify(error.message); }
      } else {
        go('/confirmed/' + order.id);
      }
    } catch (error) {
      if (error.status === 409) retryQuote(v=>v+1);
      setPay({ state: 'failed', message: error.message });
      notify(error.message);
    }
  };

  if (!catalogueBlocked && !bill.lines.length) return <section className="day3-page"><div className="empty-state"><h3>Your cart is empty</h3><p>Add items to continue to checkout.</p><button className="primary" onClick={() => go('/search?q=')}>Start shopping</button></div></section>;
  const row = (label, val, cls = '') => <div className={`bill-line ${cls}`}><span>{label}</span><b>{val}</b></div>;
  const availableDeals = products.filter(product => product.stock > 0 && product.discount > 0 && !cart[product.id]);
  const tiers = [29, 49].filter(price => availableDeals.some(product => sellPrice(product) === price));
  const picks = availableDeals.filter(product => dealPrice === null || sellPrice(product) === dealPrice).slice(0, 6);
  const orderLabel = pay.state === 'processing' ? 'Processing…' : (method === 'RAZORPAY' ? 'Continue to payment' : 'Place order') + ' · ' + money(bill.total);
  const orderBlocked = catalogueBlocked || problems.length > 0 || pay.state === 'processing';
  return <section className="day3-page checkout-page">
    <div className="page-topline"><button className="back-link" onClick={() => go('/')}>← Continue shopping</button></div>
    <div className="page-title"><div><h1>Checkout</h1><p>Review your basket and delivery details before placing your order.</p></div><span className="secure-pill"><ShieldCheck size={16} /> Payment options</span></div>
    <section className="panel fn-delivery-row">
      <MapPin size={21} aria-hidden="true"/>
      <div><strong>{selectedAddress ? (mode === 'asap' && area?.serviceable && (confirmedQuote?.delivery?.etaMinutes ?? area.eta) != null ? `About ${confirmedQuote?.delivery?.etaMinutes ?? area.eta} min` : 'Delivery to ' + selectedAddress.type) : 'Select a delivery address'}</strong>
      {selectedAddress && <p>{[selectedAddress.text,selectedAddress.city].filter(Boolean).join(', ')}</p>}</div>
      <button className="secondary" onClick={()=>addressPicker.current.showModal()}>{selectedAddress?'Change address':'Choose address'}</button>
    </section>
    <dialog ref={addressPicker} className="panel fn-address-dialog" aria-labelledby="fn-address-title">
      <div className="fn-delivery-row"><h2 id="fn-address-title">Delivery addresses</h2><form method="dialog"><button className="secondary">Done</button></form></div>
      <AddressList selectable />
    </dialog>
    {catalogueBlocked&&<div className="panel" role="alert">An item in this basket is unavailable or has changed. Update your basket before placing the order.
      <button className="secondary" onClick={()=>refreshCatalog().then(()=>retryQuote(value=>value+1)).catch(()=>notify('Could not refresh your basket. Try again.'))}>Refresh products</button>
      {unavailableCartIds.length>0&&<button className="secondary" onClick={async()=>{for(const id of unavailableCartIds)await removeFromCart(id);}}>Remove unavailable items</button>}
    </div>}
    <div className="checkout-layout"><div className="checkout-main">
      <section className="panel"><div className="panel-heading"><div><span className="step-number">1</span><h2>Your items <small>({bill.lines.length} products)</small></h2></div></div>
        {bill.lines.map(l => <div className="checkout-item" key={l.p.id}><div className="checkout-item-art"><ProductThumb product={l.p} /></div><div className="checkout-item-copy"><b>{l.p.name}</b><small>{l.p.brand} · {l.p.unit}</small><strong>{money(l.total)}</strong>{l.p.discount > 0 && <del>{money(l.mrpTotal)}</del>}</div><QtyControl id={l.p.id} /></div>)}
        <label className="field-label">IF AN ITEM IS UNAVAILABLE</label><select value={subPref} onChange={e => setSubPref(e.target.value)}><option value="replace">Replace with a similar item</option><option value="remove">Remove it from my order</option><option value="call">Call me first</option></select></section>

      <section className="panel"><div className="panel-heading"><div><span className="step-number">3</span><h2>Delivery time</h2></div></div>
        <div className="type-row"><button className={mode === 'asap' ? 'chosen' : ''} onClick={() => setMode('asap')}>ASAP</button><button className={mode === 'scheduled' ? 'chosen' : ''} onClick={() => setMode('scheduled')}>Schedule</button></div>
        {mode === 'scheduled' && <><div className="type-row">{DAYS.map((d, i) => <button key={d.v} className={dayIdx === i ? 'chosen' : ''} onClick={() => { setDayIdx(i); setSlot(''); }}>{d.label}</button>)}</div><div className="slot-grid">{SLOTS.map(([l, h]) => <button key={l} disabled={!slotOk(dayIdx, h)} className={slot === l ? 'chosen' : ''} onClick={() => setSlot(l)}>{l}{!slotOk(dayIdx, h) && <small>Unavailable</small>}</button>)}</div><small className="muted">Requested time is subject to confirmation.</small></>}
        <label className="field-label">DELIVERY / ORDER NOTE (OPTIONAL)</label><textarea rows="2" value={note} onChange={e => setNote(e.target.value)} placeholder="E.g. Call when you reach the gate" /></section>
      <section className="panel"><div className="panel-heading"><div><span className="step-number">4</span><h2>Coupons & offers</h2></div></div>
        <div className="coupon-input"><input value={couponInput} onChange={e => setCouponInput(e.target.value.toUpperCase())} placeholder="Enter coupon code" aria-label="Coupon code" /><button className="primary" onClick={() => apply(couponInput)} disabled={!couponInput.trim()}>Apply</button>{coupon && <button className="secondary" onClick={() => { setCoupon(null); setCouponInput(''); setCouponMsg('Coupon removed'); }}>Remove</button>}</div>
        {couponMsg && <p className={coupon ? 'ok-note' : 'error'}>{couponMsg}</p>}
        <button className="secondary" disabled={!selectedAddress||couponChecking} onClick={bestServerCoupon}>{couponChecking?'Checking offers…':'Find best coupon'}</button>
        <details><summary>Coupon eligibility</summary>
          {coupons.map(c=><p key={c.code}><b>{c.code}</b> · {c.title||c.description||'Checkout offer'}{c.min&&bill.subtotal<c.min?' · Add '+money(c.min-bill.subtotal)+' to meet the minimum':''}</p>)}
        </details>
        <div className="chips">{[...new Set([...savedCoupons, ...coupons.map(c => c.code)])].map(c => <button className="chip" key={c} onClick={() => apply(c)}>{c}</button>)}</div>
      </section>
      {availableDeals.length > 0 && <section className="panel checkout-picks"><h2>Offers on extra items</h2>
        {tiers.length > 0 && <div className="type-row">{[null, ...tiers].map(price => <button key={price ?? 'all'} aria-pressed={dealPrice === price} className={dealPrice === price ? 'chosen' : ''} onClick={() => setDealPrice(price)}>{price === null ? 'All' : money(price)}</button>)}</div>}
        {picks.length === 0 && <p>No other products at this price are available.</p>}
        <div className="checkout-pick-rail">{picks.map(product => <article className="checkout-pick" key={product.id}><div className="checkout-item-art"><ProductThumb product={product} /></div><b title={product.name}>{product.name}</b><span>{money(sellPrice(product))}</span><button className="secondary" onClick={() => changeQty(product.id, 1)} aria-label={'Add ' + product.name}>Add</button></article>)}</div>
      </section>}
      <section className="panel"><div className="panel-heading"><div><span className="step-number">5</span><h2>Make it special</h2></div></div>
        {Number.isInteger(options.bagFee)&&<label className="option-row"><span className="option-copy"><b>Shopping bag</b></span><span className="option-price">{money(options.bagFee)}</span><input type="checkbox" checked={bag} onChange={e=>setBag(e.target.checked)}/></label>}
        <label className="option-row"><span className="option-icon">🎁</span><span className="option-copy"><b>Gift packing</b><small>Neatly packed with a gift message</small></span><span className="option-price">₹{FEES.giftPacking}</span><input type="checkbox" checked={gift} onChange={e => setGift(e.target.checked)} /></label>
        {gift && <><input className="gift-note" value={giftTo} onChange={e => setGiftTo(e.target.value)} placeholder="Recipient name" aria-label="Gift recipient" /><textarea className="gift-note" rows="2" maxLength={150} value={giftMsg} onChange={e => setGiftMsg(e.target.value)} placeholder="Gift message (optional, max 150 characters)" /></>}
        <div className="tip-area"><b>Tip your delivery partner</b><small>Optional. Included in your order total.</small><div className="tip-options">{[0, 10, 20, 30].map(v => <button key={v} className={tipSel === v ? 'chosen' : ''} onClick={() => setTipSel(v)}>{v === 0 ? 'No tip' : `₹${v}`}</button>)}<button className={tipSel === -1 ? 'chosen' : ''} onClick={() => setTipSel(-1)}>Custom</button></div>{tipSel === -1 && <input type="number" min="0" max="500" value={customTip} onChange={e => setCustomTip(e.target.value)} placeholder="Enter tip in ₹" />}</div></section>
      {options.gstin&&<section className="panel"><h2>GSTIN billing details</h2><label className="option-row"><span>Include GSTIN details</span><input type="checkbox" checked={addBilling} onChange={e=>setAddBilling(e.target.checked)}/></label>
        {addBilling&&<div className="checkout-billing">{[['gstin','GSTIN',15],['name','Billing name',120],['address','Billing address (optional)',300]].map(([key,label,maxLength])=><label key={key}>{label}<input maxLength={maxLength} value={billing[key]} onChange={e=>setBilling(prev=>({...prev,[key]:key==='gstin'?e.target.value.trim().toUpperCase():e.target.value}))}/></label>)}</div>}
      </section>}
      <section className="panel" ref={paymentSection} tabIndex={-1}><div className="panel-heading"><div><span className="step-number">6</span><h2>Payment method</h2></div></div>
        <div className="payment-options" role="radiogroup" aria-label="Payment method">
          <label className="payment-option"><input type="radio" name="payment" checked={method === 'COD'}
            onChange={() => setMethod('COD')} /> <span><b>Cash on Delivery</b><small>Pay when your order arrives.</small></span></label>
          <label className="payment-option"><input type="radio" name="payment" checked={method==='FRESHNEST_MONEY'} onChange={()=>setMethod('FRESHNEST_MONEY')}/><span><b>FreshNest Money</b><small>Pay the full order total from your available balance.</small></span></label>
           {method==='FRESHNEST_MONEY'&&wallet!==null&&<p>Available {money(wallet)} · Order total {money(bill.total)} · Shortfall {money(Math.max(0,bill.total-wallet))} <a href="#/account/wallet">Open FreshNest Money</a></p>}
          {online && <label className="payment-option"><input type="radio" name="payment" checked={method === 'RAZORPAY'}
            onChange={() => setMethod('RAZORPAY')} /> <span><b>Pay online with Razorpay</b><small>UPI, debit or credit card, net banking and supported wallets.</small></span></label>}
        </div>
        {pay.state === 'failed' && <p className="error" role="alert">{pay.message}</p>}
      </section>
    </div>
    <aside className="checkout-summary panel"><span className="eyebrow">ORDER SUMMARY</span><h2>Bill details</h2>
      {row('Item total (MRP)', money(bill.mrpTotal))}{bill.productDiscount > 0 && row('Product discounts', `−${money(bill.productDiscount)}`, 'saving-line')}{row('Subtotal', money(bill.subtotal))}
      {coupon && row(`Coupon (${coupon.code})`, coupon.type === 'freedelivery' ? 'Free delivery' : `−${money(bill.couponDiscount)}`, 'saving-line')}
      {row('Delivery fee', bill.delivery ? money(bill.delivery) : 'FREE')}{row('Handling fee', money(bill.handling))}{bill.smallCart > 0 && row(`Small-cart fee (under ${money(FEES.smallCartBelow)})`, money(bill.smallCart))}
      {gift && row('Gift packing', money(bill.giftFee))}{bill.tipValue > 0 && row('Delivery partner tip', money(bill.tipValue))}
      {bill.bagFee!=null&&row('Shopping bag',money(bill.bagFee))}
      <div className="bill-total"><span>To pay</span><strong>{money(bill.total)}</strong></div>
      <button className="text-link" onClick={() => setShowTax(!showTax)}>{showTax ? 'Hide' : 'View'} GST estimate (incl. in prices): {money(Math.round(bill.gstTotal * 100) / 100)}</button>
      {showTax && <table className="tax-table"><thead><tr><th>Item</th><th>Rate</th><th>GST</th></tr></thead><tbody>{bill.lines.map(l => <tr key={l.p.id}><td>{l.p.name} ×{l.qty}</td><td>{l.gstRate}%</td><td>{money(l.gstAmount.toFixed(2))}</td></tr>)}</tbody></table>}
      <small className="tax-note">Estimated GST is included in the displayed item prices.</small>
      {confirmedQuote?.delivery?.distanceKm!=null ? <p className="muted">Farthest fulfilment point: {confirmedQuote.delivery.distanceKm} km straight-line. Estimated preparation and travel: {confirmedQuote.delivery.etaMinutes} min. Free-delivery rules still apply.</p> : confirmedQuote && <p className="muted">Standard zone pricing applies because a fulfilment or delivery pin is unavailable.</p>}
      {confirmedQuote?.stores.length>0 && <p className="muted">Fulfilled by {confirmedQuote.stores.map(store=>store.name).join(', ')}.</p>}
      {problems.length > 0 && <ul className="problems">{problems.map(p => <li key={p}>{p}</li>)}</ul>}
      <button className="primary wide place-order fn-desktop-order" disabled={orderBlocked} onClick={submit}>{orderLabel} <ArrowRight size={17}/></button>

    </aside></div>
    <aside className="fn-checkout-dock" aria-label="Checkout actions">
      <div className="fn-delivery-row"><div><strong>{selectedAddress?'Delivering to '+selectedAddress.type:'Select delivery address'}</strong>
        {selectedAddress && <p>{selectedAddress.text}</p>}</div>
        <button className="secondary" onClick={()=>addressPicker.current.showModal()}>{selectedAddress?'Change address':'Choose address'}</button>
      </div>
      <div className="fn-checkout-pay"><button className="text-link" type="button" onClick={()=>{paymentSection.current.focus({preventScroll:true});paymentSection.current.scrollIntoView({block:'center'});}}>{method==='COD'?'Cash on delivery':method==='FRESHNEST_MONEY'?'FreshNest Money':'Razorpay'} · Change</button>
        <button className="primary place-order" disabled={orderBlocked} onClick={submit}>{orderLabel}</button>
      </div>
    </aside></section>;
}

