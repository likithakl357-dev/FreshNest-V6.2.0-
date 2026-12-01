const clean = value => String(value ?? '').trim();
const measure = /^(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|g|ml|litres?|liters?|ltr|l|pieces?|pcs|eggs?)$/i;
export function packSize(value) {
  const match=clean(value).match(measure);
  if(!match)return null;
  const [,packs,amount,unit]=match;
  const u=unit.toLowerCase();
  const size=Number(amount)*Number(packs||1);
  if(!(size>0))return null;
  if(u==='kg'||u==='g')return {kind:'g',size:size*(u==='kg'?1000:1)};
  if(u==='ml'||u.startsWith('l'))return {kind:'ml',size:size*(u==='ml'?1:1000)};
  return {kind:'piece',size};
}
export function unitPrice(price,unit) {
  const pack=packSize(unit);
  if(!pack||!Number.isFinite(price)||price<0)return null;
  const base=pack.kind==='piece'?1:100;
  return {price:price*base/pack.size,unit:base===1?'piece':'100 '+pack.kind};
}
export function parseList(input) {
  return clean(input).split(/[,;\n]+/).map(clean).filter(Boolean).slice(0,30).map(text=>{
    const match=text.match(/\s+(\d+(?:\.\d+)?\s*(?:kg|g|ml|litres?|liters?|ltr|l|pieces?|pcs))$/i);
    const count=text.match(/^(.+?)\s+(\d+)$/);
    const many=text.match(/^(\d+)\s*[x×]\s+(.+)$/i);
    const query=clean(match?text.slice(0,match.index):many?many[2]:count?count[1]:text);
    const pack=match?packSize(match[1]):null;
    const pieces=count?packSize(count[2]+' pieces'):null;
    return {text:text.slice(0,150),query,pack:pack||pieces,quantity:many&&!pack?Math.min(20,Math.max(1,Number(many[1]))):1};
  });
}
export function listMatches(line,search,price) {
  const sameSize=p=>{
    const pack=packSize(p.unit);
    return Boolean(line.pack&&pack&&pack.kind===line.pack.kind&&pack.size===line.pack.size);
  };
  const query=line.query.toLowerCase();
  const eligible=product=>{
    if(query!=='milk')return true;
    return /\bmilk\b/i.test(product.name)&&!/chocolate|candy|lolly|biscuit|cookie|condensed|powder|milkshake|ice cream/i.test(product.name);
  };
  return search(line.query).filter(eligible).slice(0,30).map((product,index)=>({product,index,exactSize:sameSize(product)}))
    .sort((a,b)=>Number(b.product.stock>0)-Number(a.product.stock>0)||Number(b.exactSize)-Number(a.exactSize)||a.index-b.index||price(a.product)-price(b.product)).slice(0,4);
}
export function reorderProducts(orders,products){
  const byId=new Map(products.map(p=>[p.id,p]));
  const result=new Map();
  for(const order of orders){
    if(String(order.status).toUpperCase()!=='DELIVERED')continue;
    for(const item of order.items||[]){
      const id=item.productId??item.id;
      const product=byId.get(id);
      if(!product)continue;
      const previous=result.get(id);
      result.set(id,{product,quantity:(previous?.quantity||0)+(item.quantity??item.qty??1)});
    }
  }
  return [...result.values()].sort((a,b)=>b.quantity-a.quantity);
}
