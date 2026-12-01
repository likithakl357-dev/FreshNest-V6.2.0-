import React,{useEffect,useRef,useState} from 'react';
import { AccessibilityInfo, Animated, View } from 'react-native';
import { Button, ErrorMessage, Field, Heading, Muted, Panel, Text, styles } from './ui';
import { api } from './api';
import { googleCredential,nativeGoogleAvailable } from './providers';
import { useShop } from './shop';

export default function Auth({back,done}){
  const {establish}=useShop();
  const [email,setEmail]=useState('');
  const [otp,setOtp]=useState('');
  const [sent,setSent]=useState(false);
  const [until,setUntil]=useState(0);
  const [time,setTime]=useState(Date.now());
  const [error,setError]=useState('');
  const [config,setConfig]=useState(null);
  const [busy,setBusy]=useState(false);
  const [challenge,setChallenge]=useState('');
  const [factor,setFactor]=useState('');
  const opacity=useRef(new Animated.Value(1)).current;
  useEffect(()=>{api('/auth/options').then(setConfig).catch(err=>setError(err.message));},[]);
  useEffect(()=>{
    if(!sent)return;
    let active=true;
    AccessibilityInfo.isReduceMotionEnabled().then(reduce=>{
      if(reduce||!active)return;
      opacity.setValue(0.45);
      Animated.timing(opacity,{toValue:1,duration:220,useNativeDriver:true}).start();
    }).catch(()=>{});
    return()=>{active=false;opacity.stopAnimation();opacity.setValue(1);};
  },[sent,opacity]);
  useEffect(()=>{if(!until)return;const timer=setInterval(()=>setTime(Date.now()),1000);return()=>clearInterval(timer);},[until]);
  const waiting=Math.max(0,Math.ceil((until-time)/1000));
  async function action(fn){
    setError('');setBusy(true);
    try{await fn();}catch(err){setError(err.message);}finally{setBusy(false);}
  }
  const send=()=>action(async()=>{
    const result=await api('/auth/email/request',{method:'POST',body:{email:email.trim()}});
    setSent(true);setOtp('');setTime(Date.now());setUntil(Date.now()+1000*(result.resendAfterSeconds||60));
  });
  const finish=async result=>{if(result.mfaChallenge){setChallenge(result.mfaChallenge);return;}await establish(result.token,result.user);done();};
  if(challenge)return <Panel><Heading>Verify administrator sign-in</Heading>
    <Field label="Authenticator code" keyboardType="number-pad" value={factor} onChangeText={value=>setFactor(value.replace(/\D/g,'').slice(0,6))}/>
    <ErrorMessage message={error}/>
    <Button label="Verify" disabled={factor.length!==6} busy={busy} onPress={()=>action(async()=>finish(await api('/auth/admin/mfa',{method:'POST',body:{challenge,code:factor}})))}/>
    <Button label="Start again" soft disabled={busy} onPress={()=>{setChallenge('');setFactor('');setSent(false);setError('');}}/>
  </Panel>;
  return <Panel style={{width:'100%',maxWidth:480,alignSelf:'center',padding:22,gap:15}}>
    <Heading>{sent?'Check your email':'Welcome to FreshNest'}</Heading>
    <Muted>{sent?'Enter the six-digit code sent to '+email.trim()+'.':'Sign in to manage your basket, deliveries and orders.'}</Muted>
    <ErrorMessage message={error}/>
    {sent?<Animated.View style={{opacity,gap:12}}>
      <Field label="Verification code" value={otp} onChangeText={value=>setOtp(value.replace(/\D/g,'').slice(0,6))}
        keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} style={{fontSize:23,letterSpacing:6}}/>
      <Button label="Verify and sign in" busy={busy} disabled={otp.length!==6} onPress={()=>action(async()=>finish(await api('/auth/email/verify',{method:'POST',body:{email:email.trim(),otp}})))}/>
      <View style={styles.row}><Button soft label="Change email" disabled={busy} onPress={()=>{setSent(false);setError('');}}/>
      <Button soft label={waiting?'Resend in '+waiting+'s':'Resend code'} disabled={busy||waiting>0} onPress={send}/></View>
    </Animated.View>:<>
      <Field label="Email address" placeholder="you@example.com" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address"/>
      <Button label="Continue with email" disabled={!config?.emailAvailable||!/^\S+@\S+\.\S+$/.test(email.trim())} busy={busy} onPress={send}/>
      {config?.googleClientId&&nativeGoogleAvailable()&&<><Text style={{textAlign:'center'}}>or</Text><Button soft label="Continue with Google" disabled={busy}
        onPress={()=>action(async()=>{const credential=await googleCredential(config.googleClientId);await finish(await api('/auth/google',{method:'POST',body:{credential}}));})}/></>}
      {config&&!config.emailAvailable&&<Muted>Email sign-in is unavailable on this API.</Muted>}
    </>}
    <Button label="Continue browsing" soft onPress={back}/>
  </Panel>;
}

