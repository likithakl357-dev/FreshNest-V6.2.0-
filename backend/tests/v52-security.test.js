import assert from 'node:assert/strict';
import {test} from 'node:test';
import {matchTotp,validAdminFactor} from '../src/adminMfa.js';
import {customerDelivery,partnerAssignment} from '../src/deliveryPrivacy.js';

test('admin factors match the RFC 6238 SHA1 vector and reject invalid or future claims',()=>{
  const seed='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(matchTotp(seed,'287082',59000),1);
  assert.equal(matchTotp(seed,'000000',59000),null);
  assert.equal(matchTotp(seed,'000000',0),null);
  assert.equal(matchTotp(seed,'287082',0),1);
  assert.equal(matchTotp('invalid','287082',59000),null);
  assert.equal(validAdminFactor({},59000),false);
  assert.equal(validAdminFactor({adminMfaAt:60},59000),false);
  assert.equal(validAdminFactor({adminMfaAt:59},59000),true);
});
test('closed or unaccepted assignments omit address, phone and GPS history',()=>{
  const order={id:'o',orderNumber:'FN1',status:'OUT_FOR_DELIVERY',addressSnapshot:{line1:'Example street',phone:'fixture'},items:[]};
  const assignment={id:'a',status:'OUT_FOR_DELIVERY',order,partner:{name:'Rider',phone:'fixture'},locations:[{latitude:12,longitude:77}]};
  assert.equal(partnerAssignment(assignment).order.address.line1,'Example street');
  for(const status of ['ASSIGNED','REJECTED','DELIVERED','CANCELLED']){
    assert.equal(partnerAssignment({...assignment,status}).order.address,undefined);
    assert.equal(customerDelivery({...order,deliveryAssignment:{...assignment,status}}).deliveryAssignment.locations,undefined);
  }
  for(const status of ['DELIVERED','CANCELLED','RETURNED']){
    assert.equal(partnerAssignment({...assignment,order:{...order,status}}).order.address,undefined);
    assert.equal(customerDelivery({...order,status,deliveryAssignment:assignment}).deliveryAssignment.locations,undefined);
  }
  assert.equal(customerDelivery({...order,deliveryAssignment:assignment}).deliveryAssignment.partner.phone,undefined);
});
