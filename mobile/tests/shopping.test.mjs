import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseList,packSize,unitPrice,listMatches,reorderProducts} from '../src/shopping.mjs';

test('lists handle quantities and unknown packs without inventing a size',()=>{
  const [milk,eggs,rice]=parseList('Milk 1 L, eggs 6\n2 x rice');
  assert.deepEqual(milk.pack,{kind:'ml',size:1000});
  assert.deepEqual(eggs.pack,{kind:'piece',size:6});
  assert.equal(rice.quantity,2);
  assert.deepEqual(packSize('2 x 500 g'),{kind:'g',size:1000});
  assert.equal(packSize('450–800 g'),null);
  assert.equal(unitPrice(75,'Pack size unspecified'),null);
  assert.deepEqual(unitPrice(75,'250 g'),{price:30,unit:'100 g'});
});

test('available exact packs rank first and only delivered orders count toward reorder',()=>{
  const products=[{id:'a',name:'Toned Milk',stock:2,unit:'500 ml'},{id:'b',name:'Toned Milk',stock:5,unit:'1 L'}];
  assert.equal(listMatches(parseList('milk 1 l')[0],()=>products,()=>10)[0].product.id,'b');
  assert.deepEqual(reorderProducts([{status:'delivered',items:[{id:'a',qty:3}]},{status:'CANCELLED',items:[{id:'b',qty:9}]}],products),[{product:products[0],quantity:3}]);
});
test('a plain milk request ignores confectionery',()=>{
  const products=[{name:'Milk Chocolate Bar',stock:10,unit:'100 g'},{name:'Toned Milk',stock:1,unit:'1 L'}];
  assert.deepEqual(listMatches(parseList('milk 1 L')[0],()=>products,()=>10).map(row=>row.product.name),['Toned Milk']);
});
