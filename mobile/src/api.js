import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { apiOrigin } from './domain.mjs';

const base=()=>process.env.EXPO_PUBLIC_API_URL==='/api'&&Platform.OS==='web'?'/api':apiOrigin(process.env.EXPO_PUBLIC_API_URL || 'https://freshnest-api.onrender.com/api');
export const configured=()=>Boolean(base());
export async function api(path,{token,method='GET',body,signal}={}){
  const url=base();
  if(!url)throw Error('FreshNest API is not connected.');
  const web=Platform.OS==='web';
  const response=await fetch(url+path,{method,signal,...(web?{credentials:'include'}:{}),headers:{Accept:'application/json',...(body!==undefined?{'Content-Type':'application/json'}:{}),...(web?{'X-FreshNest-Client':'browser'}:token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const value=await response.json().catch(()=>null);
  if(!response.ok||value===null){
    const error=Error(value?.error||'FreshNest could not complete the request. Try again.');
    error.status=response.status;throw error;
  }
  if(web&&method==='POST'&&['/auth/email/verify','/auth/google','/auth/otp/verify','/auth/admin/mfa'].includes(path)){
    if(value.mfaChallenge)return value;
    if(value.token)throw Error('Update the FreshNest API to enable secure browser sign-in.');
    return {...value,token:'browser'};
  }
  return value;
}
export const storage={
  async read(key,fallback){
    try {return JSON.parse(await AsyncStorage.getItem(key))??fallback;}catch{return fallback;}
  },
  async write(key,value){await AsyncStorage.setItem(key,JSON.stringify(value));},
  async readToken(){
    if(Platform.OS!=='web')return SecureStore.getItemAsync('freshnest-session');
    await AsyncStorage.removeItem('freshnest-session');
    return (await AsyncStorage.getItem('freshnest-signed-in'))==='yes'?'browser':null;
  },
  writeToken(value){
    if(Platform.OS==='web')return value?AsyncStorage.setItem('freshnest-signed-in','yes'):AsyncStorage.removeItem('freshnest-signed-in');
    return value?SecureStore.setItemAsync('freshnest-session',value):SecureStore.deleteItemAsync('freshnest-session');
  }
};


