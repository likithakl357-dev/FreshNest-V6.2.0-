import { api } from '../lib/api.js';
import React, { useState, useEffect } from 'react';

import { useApp, go } from '../lib/store.jsx';

const FAQ = [
  ['How fast is delivery?', 'Check your delivery PIN to see an estimated delivery time.'],
  ['How do I cancel an order?', 'Use My orders to cancel a pending or confirmed order.'],
  ['What if an item is missing or damaged?', 'Create a support ticket and include the order number and affected items.'],
  ['How do I pay?', 'Pay in cash when your order is delivered.'],
  ['How do refunds work?', 'Check Returns & refunds for the status of your request.']
];
const ISSUES = ['Delivery issue', 'Payment issue', 'Refund issue', 'Missing product', 'Damaged product', 'Wrong product', 'Cancellation question', 'Other'];

export default function Support() {
  const { route } = useApp(); const [tab, setTab] = useState(route.params.tab || 'faq');
  const tabs = [['faq', 'FAQs'], ['ticket', 'Create ticket'], ['tickets', 'My tickets'], ['returns', 'Returns & refunds']];
  return <section className="day3-page"><div className="page-topline"><button className="back-link" onClick={() => go('/')}>← Back</button><span className="eyebrow">HELP CENTRE</span></div><div className="page-title"><div><h1>Customer support</h1><p>Find answers, report an order problem, or follow an existing request.</p></div></div>
    <div className="type-row wrap">{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'chosen' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === 'faq' && <div className="panel">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>}
    {tab === 'ticket' && <Ticket onDone={() => setTab('tickets')} />}{tab === 'tickets' && <Tickets />}{tab === 'returns' && <Returns initialOrder={route.params.order} onSupport={()=>setTab('ticket')} />}</section>;
}

function Ticket({ onDone, preset }) {
  const { orders, tickets, setTickets, notify } = useApp(); const [f, setF] = useState({ issue: ISSUES[0], order: '', text: '' }); const [err, setErr] = useState('');
  const submit=async e=>{e.preventDefault();if(f.text.trim().length<10)return setErr('Describe the problem (at least 10 characters).');try{await api('/support/tickets',{method:'POST',body:{subject:f.issue,orderNumber:f.order||undefined,message:[f.order?`Order ${f.order}:`:'',f.text].join(' ')}});notify('Ticket created');onDone();}catch(e){setErr(e.message);}};
  return <form className="panel account-info" onSubmit={submit}><label className="field-label">ISSUE TYPE</label><select value={f.issue} onChange={e => setF({ ...f, issue: e.target.value })}>{ISSUES.map(i => <option key={i}>{i}</option>)}</select><label className="field-label">ORDER (OPTIONAL)</label><select value={f.order} onChange={e => setF({ ...f, order: e.target.value })}><option value="">Not about a specific order</option>{orders.map(o => <option key={o.id} value={o.id}>#{o.id}</option>)}</select><label className="field-label">DESCRIBE THE PROBLEM</label><textarea rows={4} value={f.text} onChange={e => setF({ ...f, text: e.target.value })} />{err && <p className="error">{err}</p>}<button className="primary" type="submit">Submit ticket</button></form>;
}
function Tickets() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const reload = async () => setRows(await api('/support/tickets'));
  useEffect(() => { reload().catch(error => setError(error.message)); }, []);
  return <div className="panel">
    {error && <p className="error" role="alert">{error}</p>}
    {!rows && !error && <p>Loading tickets…</p>}
    {rows?.length === 0 && <p>No tickets yet.</p>}
    {rows?.map(ticket => <TicketThread key={ticket.id} ticket={ticket} reload={reload} />)}
  </div>;
}

function TicketThread({ ticket, reload }) {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const reply = async event => {
    event.preventDefault();
    setSending(true);
    setError('');
    try {
      await api('/support/tickets/' + ticket.id + '/messages', {
        method: 'POST', body: { message: message.trim() }
      });
      setMessage('');
      await reload();
    } catch (error) {
      setError(error.message);
    } finally {
      setSending(false);
    }
  };
  return <article className="panel">
    <h3>{ticket.subject}</h3>
    <p>{ticket.status.replaceAll('_', ' ')}</p>
    {ticket.messages.map(row => <p key={row.id}>
      <b>{row.senderId === ticket.userId ? 'You' : 'Support'} </b>{row.message}
    </p>)}
    {ticket.status !== 'CLOSED' && <form className="account-info" onSubmit={reply}>
      <label>Reply<textarea value={message} onChange={event => setMessage(event.target.value)} maxLength={2000} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="secondary" disabled={sending || message.trim().length < 2}>Send reply</button>
    </form>}
  </article>;
}

function Returns({initialOrder,onSupport}){
  const {orders,refreshOrders,notify}=useApp();
  const [order,setOrder]=useState(initialOrder||'');
  const [options,setOptions]=useState(null);
  const [itemId,setItemId]=useState('');
  const [quantity,setQuantity]=useState(1);
  const [reason,setReason]=useState('');
  const [comments,setComments]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const delivered=orders.filter(row=>row.status==='delivered');
  const item=options?.items.find(row=>row.id===itemId);
  useEffect(()=>{
    if(!order)return;
    let current=true;
    api('/orders/'+encodeURIComponent(order)+'/returns/eligibility')
      .then(value=>{if(current)setOptions(value);})
      .catch(failure=>{if(current)setError(failure.message);});
    return ()=>{current=false;};
  },[order]);
  async function submit(event){
    event.preventDefault();
    if(busy||!item)return;
    setBusy(true);setError('');
    try{
      await api('/orders/'+encodeURIComponent(order)+'/returns',{method:'POST',body:{orderItemId:item.id,quantity,reason,comments}});
      await refreshOrders();
      setOrder('');setOptions(null);setItemId('');setQuantity(1);setReason('');setComments('');
      notify('Return request submitted.');
    }catch(failure){setError(failure.message);}
    finally{setBusy(false);}
  }
  return <>
    <form className="panel account-info" onSubmit={submit}>
      <h2>Request a return</h2>
      <label className="field-label">Delivered order
        <select required value={order} onChange={event=>{setOrder(event.target.value);setOptions(null);setItemId('');setQuantity(1);setError('');}}>
          <option value="">Select order</option>{delivered.map(row=><option key={row.id}>{row.id}</option>)}
        </select>
      </label>
      {order&&!options&&!error&&<p role="status">Checking return eligibility…</p>}
      {options?.items.length===0&&<p>No items are currently eligible through this form. <button type="button" className="text-link" onClick={onSupport}>Contact support</button></p>}
      {options&&orders.find(row=>row.id===order)?.items.filter(line=>!options.items.some(item=>item.id===line.lineId))
        .map(line=><p className="muted" key={line.lineId}>{line.name} · Return unavailable</p>)}
      {!!options?.items.length&&<>
        <label className="field-label">Product
          <select required value={itemId} onChange={event=>{setItemId(event.target.value);setQuantity(1);}}>
            <option value="">Select product</option>{options.items.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        {item&&<label className="field-label">Quantity<input required type="number" min="1" max={item.quantity} value={quantity} onChange={event=>setQuantity(Number(event.target.value))}/></label>}
        <label className="field-label">Reason
          <select required value={reason} onChange={event=>setReason(event.target.value)}><option value="">Select reason</option>{options.reasons.map(value=><option key={value}>{value}</option>)}</select>
        </label>
        <label className="field-label">Comments (optional)<textarea maxLength={500} value={comments} onChange={event=>setComments(event.target.value)}/></label>
        <button className="primary" disabled={busy||!item}>{busy?'Submitting…':'Submit request'}</button>
      </>}
      {error&&<p className="error" role="alert">{error}</p>}
    </form>
    <div className="panel"><h2>Return and refund history</h2>
      {orders.flatMap(row=>row.returns.map(request=><div className="account-order" key={request.id}><div>
        <b>{row.id} · {request.status.toLowerCase().replaceAll('_',' ')}</b>
        <p>{row.items.find(line=>line.lineId===request.orderItemId)?.name}{request.quantity?' × '+request.quantity:''}</p>
        <p>{request.reason}</p>
      </div></div>))}
      {orders.flatMap(row=>row.refunds.map(refund=><p key={refund.id}>{row.id} · Refund ₹{refund.amount} · {refund.status.toLowerCase()}</p>))}
    </div>
  </>;
}

