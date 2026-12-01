export function apiOrigin(value) {
  if (!value) return '';
  const url = new URL(value);
  const local = ['localhost','127.0.0.1','10.0.2.2'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash) {
    throw Error('Use the public HTTPS FreshNest API URL.');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export const columnsFor = width => width >= 1050 ? 5 : width >= 760 ? 4 : width >= 570 ? 3 : 2;
export const rupees = amount => '₹' + Number(amount || 0).toLocaleString('en-IN');
export const rowsToCart = rows => Object.fromEntries(rows.map(row => [row.productId,row.quantity]));
export const cartRows = cart => Object.entries(cart).filter(([,q])=>q>0).map(([productId,quantity])=>({productId,quantity}));
export const sellPrice = product => Math.round(product.price*(100-(product.discount||0))/100);
const words = value => String(value||'').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,' ').trim().split(/\s+/).filter(Boolean);
function near(a,b) {
  if(a.length<4||Math.abs(a.length-b.length)>1)return false;
  let i=0,j=0,changes=0;
  while(i<a.length&&j<b.length){
    if(a[i]===b[j]){i++;j++;continue;}
    if(++changes>1)return false;
    if(a.length>=b.length)i++;
    if(b.length>=a.length)j++;
  }
  return changes + (a.length-i)+(b.length-j)<=1;
}
export function findProducts(products,{query='',category='',sort='featured',inStock=false,brand=''}={}) {
  const queryWords=words(query);
  const matches=[];
  for(const p of products){
    if(category&&p.category!==category||inStock&&!p.stock||brand&&p.brand!==brand)continue;
    const primary=words(p.name+' '+p.brand);
    const secondary=words(p.category);
    let score=0;
    let passed=true;
    for(const term of queryWords){
      if(primary.includes(term))score+=8;
      else if(primary.some(w=>w.startsWith(term)||term===w+'s'))score+=5;
      else if(secondary.includes(term))score+=2;
      else if(primary.some(w=>near(term,w)))score+=1;
      else{passed=false;break;}
    }
    if(passed)matches.push({p,score});
  }
  return matches.sort((a,b)=>sort==='low'?sellPrice(a.p)-sellPrice(b.p):sort==='high'?sellPrice(b.p)-sellPrice(a.p):sort==='az'?a.p.name.localeCompare(b.p.name):b.score-a.score).map(row=>row.p);
}
