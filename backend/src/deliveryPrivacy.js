const active = new Set(['ACCEPTED','PICKED_UP','OUT_FOR_DELIVERY']);
const closed = new Set(['DELIVERED','CANCELLED','RETURNED','REJECTED']);
export function activeDelivery(status, orderStatus) {
  return active.has(status) && !closed.has(orderStatus);
}
export function partnerAssignment(row) {
  const {order} = row;
  const view = {id:row.id,status:row.status,assignedAt:row.assignedAt,
    order:{id:order.id,orderNumber:order.orderNumber,status:order.status}};
  if(!activeDelivery(row.status,order.status))return view;
  const address=order.addressSnapshot||order.address;
  view.order.address=address?Object.fromEntries(['line1','line2','city','state','pin','landmark','instructions','recipient','phone','latitude','longitude'].map(key=>[key,address[key]])):null;
  Object.assign(view.order,{paymentMethod:order.paymentMethod,paymentStatus:order.paymentStatus,total:order.total,
    items:order.items?.map(({productName,quantity})=>({productName,quantity})),
    sellerOrders:order.sellerOrders?.map(({id,store})=>({id,store}))});
  view.locations=(row.locations||[]).map(({recordedAt,latitude,longitude})=>({recordedAt,latitude,longitude}));
  return view;
}
export function customerDelivery(order) {
  const {deliveryAssignment:row}=order;
  order={
    ...order,
    ...(order.statusHistory?{statusHistory:order.statusHistory.map(entry=>({
      ...entry,note:entry.note?.startsWith('Updated by admin ') ? 'Updated by the store' : entry.note
    }))}:{}),
    ...(order.refunds?{refunds:order.refunds.map(({id,amount,status,createdAt,orderItemId,returnRequestId,cancellationOrderId,gatewayRefundId})=>({
      id,amount,status,createdAt,orderItemId,returnRequestId,cancellationOrderId,
      reviewRequired:order.paymentMethod==='RAZORPAY'&&status==='PROCESSING'&&!gatewayRefundId
    }))}:{})
  };
  if(!row)return order;
  const current=activeDelivery(row.status,order.status);
  return {...order,deliveryAssignment:{status:row.status,
    ...(current?{partner:{name:row.partner?.name},locations:(row.locations||[]).map(({latitude,longitude,recordedAt})=>({latitude,longitude,recordedAt}))}:{})}};
}
