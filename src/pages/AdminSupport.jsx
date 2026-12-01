import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

export function AdminSupport() {
  const [tickets, setTickets] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/admin/support/tickets').then(setTickets).catch(error => setError(error.message));
  }, []);

  const save = async (id, data) => {
    await api('/admin/support/tickets/' + id, { method: 'PATCH', body: data });
    setTickets(await api('/admin/support/tickets'));
  };

  return <section className="panel">
    <h2>Support tickets</h2>
    {error && <p className="error" role="alert">{error}</p>}
    {!tickets && !error && <p>Loading tickets…</p>}
    {tickets?.length === 0 && <p>No tickets yet.</p>}
    {tickets?.map(ticket => <Ticket key={ticket.id} ticket={ticket} save={save} reload={async()=>setTickets(await api("/admin/support/tickets"))} />)}
  </section>;
}

function Ticket({ ticket, save, reload }) {
  const [status, setStatus] = useState(ticket.status);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async event => {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await save(ticket.id, { status, message: message.trim() || undefined });
      setMessage('');
    } catch (error) {
      setError(error.message);
    } finally {
      setSaving(false);
    }
  };

  return <article className="panel">
    <h3>{ticket.subject}</h3>
    <p>{ticket.user.name || 'Registered customer'} · {ticket.user.loginEmail||ticket.user.phone||'No contact on file'} · {new Date(ticket.createdAt).toLocaleString('en-IN')}</p>
    {ticket.order&&<div className="panel"><h4>Order {ticket.order.orderNumber}</h4><p>{ticket.order.status} · {ticket.order.paymentMethod} · {ticket.order.paymentStatus} · ₹{ticket.order.total}</p>
      <p>{ticket.order.items.map(x=>x.productName+' × '+x.quantity).join(', ')}</p>
      {ticket.order.refunds.map(x=><p key={x.id}>Refund ₹{x.amount} · {x.status}</p>)}
      <CancellationReview order={ticket.order} onDone={reload}/>
    </div>}
    {ticket.messages.map(row => <p key={row.id}>
      <b>{row.senderId === ticket.userId ? 'Customer' : 'Support'} </b>{row.message}
    </p>)}
    <form className="account-info" onSubmit={submit}>
      <label>Status <select value={status} onChange={event => setStatus(event.target.value)}>
        {['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].map(value =>
          <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>
        )}
      </select></label>
      <label>Reply<textarea value={message} maxLength={2000} onChange={event => setMessage(event.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={saving}>Save ticket</button>
    </form>
  </article>;
}

export function CancellationReview({order,onDone}){
  const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[problem,setProblem]=useState('');
  if(order?.cancellationReview!=='AWAITING_REVIEW')return null;
  async function decide(decision){
    setBusy(true);setProblem('');
    try{await api('/admin/orders/'+encodeURIComponent(order.id)+'/cancellation-review',{method:'POST',body:{decision,reason}});await onDone();}
    catch(e){setProblem(e.message);}finally{setBusy(false);}
  }
  return <fieldset className="fn-review"><legend>Cancellation decision</legend>
    <p>{order.cancellationReason||'No reason provided.'}</p>
    <label>Decision note<input value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label>
    {problem&&<p role="alert">{problem}</p>}
    <div className="row-actions"><button className="primary" type="button" disabled={busy||reason.trim().length<3} onClick={()=>decide('APPROVED')}>Approve cancellation</button>
    <button className="secondary" type="button" disabled={busy||reason.trim().length<3} onClick={()=>decide('REJECTED')}>Reject request</button></div>
  </fieldset>;
}
