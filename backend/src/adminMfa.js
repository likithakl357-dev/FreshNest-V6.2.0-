import {createHmac,timingSafeEqual} from 'node:crypto';

export function adminTotpSecret(value) {
  const secret = value?.trim().toUpperCase();
  return /^[A-Z2-7]{32,128}$/.test(secret || '') ? secret : null;
}

export function matchTotp(secret,code,now=Date.now()){
  secret = adminTotpSecret(secret);
  if(!secret||!/^\d{6}$/.test(code))return null;
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits=[...secret].map(char=>alphabet.indexOf(char).toString(2).padStart(5,'0')).join('');
  const key=Buffer.from(bits.match(/.{8}/g).map(byte=>parseInt(byte,2)));
  const current=Math.floor(now/30000);
  for(const step of [current,current-1,current+1]){
    if(step<0)continue;
    const counter=Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const hmac=createHmac('sha1',key).update(counter).digest();
    const n=hmac.readUInt32BE(hmac.at(-1)&15)&0x7fffffff;
    const expected=Buffer.from(String(n%1000000).padStart(6,'0'));
    if(timingSafeEqual(expected,Buffer.from(code)))return step;
  }
  return null;
}
export function validAdminFactor(claims,now=Date.now()){
  return Number.isInteger(claims.adminMfaAt)&&claims.adminMfaAt<=Math.floor(now/1000);
}
