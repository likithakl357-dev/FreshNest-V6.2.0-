import {test} from 'node:test';
import assert from 'node:assert/strict';
import {apiOrigin,columnsFor,findProducts,cartRows,rowsToCart,sellPrice} from '../src/domain.mjs';
const mango={id:'0-0',name:'Alphonso Mango',brand:'FreshNest Farm',category:'Fruits',price:100,discount:15,stock:12};
const apple={id:'0-2',name:'Shimla Apple',brand:'FreshNest Farm',category:'Fruits',price:80,stock:0};
test('responsive breakpoints keep narrow phones at two columns',()=>assert.deepEqual([320,425,600,800,1200].map(columnsFor),[2,2,3,4,5]));
test('search tolerates a typo and combines price and stock filters',()=>{
  assert.deepEqual(findProducts([mango,apple],{query:'mngo'}),[mango]);
  assert.deepEqual(findProducts([mango,apple],{category:'Fruits',sort:'low'}),[apple,mango]);
  assert.deepEqual(findProducts([mango,apple],{inStock:true,brand:'FreshNest Farm'}),[mango]);
});
test('guest carts retain only positive quantities',()=>assert.deepEqual(rowsToCart(cartRows({'0-0':2,'0-1':0})),{'0-0':2}));
test('sale price rounds in rupees',()=>assert.equal(sellPrice(mango),85));
test('API configuration permits HTTPS and local dev',()=>{
  assert.equal(apiOrigin('https://freshnest-api.onrender.com/api/'),'https://freshnest-api.onrender.com/api');
  assert.equal(apiOrigin('http://127.0.0.1:3000/api'),'http://127.0.0.1:3000/api');
  assert.throws(()=>apiOrigin('http://freshnest-api.onrender.com/api'));
});
