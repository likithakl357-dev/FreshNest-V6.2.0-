import { z } from 'zod';

export const optionSettings = z.object({
  bagFee: z.number().int().min(0).max(500).nullable(),
  gstin: z.boolean()
});
export const gstBilling = z.object({
  gstin: z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid GSTIN format.'),
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(300).optional()
});
export async function checkoutOptions(db) {
  const row = await db.shopSettings.findUnique({ where: { id: 'checkout-options' } });
  const value = optionSettings.safeParse(row?.fees);
  return value.success ? value.data : { bagFee:null, gstin:false };
}
export function resolveCheckoutOptions(settings, {bag, billing}) {
  if (bag && settings.bagFee === null) throw Object.assign(Error('Shopping bags are currently unavailable.'), {status:409});
  if (billing && !settings.gstin) throw Object.assign(Error('GSTIN details are currently unavailable.'), {status:409});
  return { ...(bag ? {bagFee:settings.bagFee} : {}), ...(billing ? {billing} : {}) };
}
export function deliveryOrderView(order){
  if(!order?.checkoutDetails?.billing)return order;
  const {billing,...details}=order.checkoutDetails;
  return {...order,checkoutDetails:details};
}
