import {Wallet,Rewards,Referrals} from './Benefits';
import React,{useState} from 'react';
import {Linking,Modal,Pressable,View} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import {AddressEditor,ResourceState,useResource} from './Orders';
import {C,Text,Button,Empty,Field,Heading,Muted,Panel} from './ui';
import {useShop} from './shop';

const asList=data=>Array.isArray(data)?data:data?.items||[];
const web=(process.env.EXPO_PUBLIC_SITE_URL||'https://fresh-nest.onrender.com/').replace(/[/]?$/,'/');
const roleTitle={SELLER:'Seller workspace',DELIVERY_PARTNER:'Delivery workspace',ADMIN:'Admin workspace',STORE_MANAGER:'Store manager workspace',WAREHOUSE_MANAGER:'Warehouse workspace'};

export function Account({go}){
  const shop=useShop();
  const role=shop.user?.role;
  const recent=useResource(shop.user?'/orders':null);
  const [confirmSessions,setConfirmSessions]=useState(false);
  const [menu,setMenu]=useState(false);
  const [confirmLogout,setConfirmLogout]=useState(false);
  const shortcuts=[['addresses','Addresses','location-outline'],['orders','My orders','receipt-outline'],['refunds','Refunds','card-outline'],['support','Help centre','help-circle-outline']];
  return <>
    <Panel style={{backgroundColor:C.sky}}>
      <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}><Text style={{color:C.dark,fontSize:12,fontWeight:'700'}}>FreshNest account</Text>
        {shop.user&&<Pressable accessibilityRole="button" accessibilityLabel="Account options" onPress={()=>setMenu(v=>!v)} style={{width:44,height:44,alignItems:'center',justifyContent:'center'}}><Ionicons name="ellipsis-vertical" size={20} color={C.dark}/></Pressable>}
      </View>
      {menu&&shop.user&&<Button soft label="Log out" onPress={()=>{setMenu(false);setConfirmLogout(true);}}/>}
      {shop.user?<><Heading>{shop.user.name||shop.user.email}</Heading><Muted>{shop.user.email}</Muted></>:<><Heading>Welcome to FreshNest</Heading><Muted>Sign in to see orders and saved addresses.</Muted><Button label="Sign in" onPress={()=>go('auth')}/></>}
    </Panel>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
      {shortcuts.map(([key,label,icon])=><Pressable key={key} accessibilityRole="button" accessibilityLabel={label} onPress={()=>go(key)} style={{flexGrow:1,flexBasis:70,minHeight:70,padding:7,gap:4,justifyContent:'center',backgroundColor:C.surface,borderRadius:11,borderWidth:1,borderColor:C.border}}>
        <Ionicons name={icon} size={20} color={C.dark}/><Text style={{fontSize:12,fontWeight:'700'}}>{label}</Text>
      </Pressable>)}
    </View>
    {shop.user&&<Panel>
      {[['profile','Edit profile'],['list','Shopping lists'],['saved','Wishlist'],['wallet','FreshNest Money'],...(role==='CUSTOMER'?[['rewards','FreshNest Rewards'],['referrals','Refer and Earn']]:[]),['payments','Payment methods'],['notifications','Notifications'],['about','About and policies'],['workspace',roleTitle[role]||'Become a seller']].map(([key,label])=><Pressable key={key} accessibilityRole="button" accessibilityLabel={label} onPress={()=>go(key)} style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center',minHeight:44,borderBottomWidth:1,borderColor:C.border}}><Text>{label}</Text><Ionicons name="chevron-forward" size={16} color={C.dark}/></Pressable>)}
    </Panel>}
    {shop.user&&<><Heading>Recent orders</Heading><ResourceState resource={recent}/>{asList(recent.data).slice(0,3).map(order=><Panel key={order.id||order.orderNumber}><Text style={{fontWeight:'700'}}>{order.orderNumber}</Text><Muted>{fmt(order.status)} · {order.items?.length||0} products</Muted><Button soft label="View order" onPress={()=>go('order',order.orderNumber)}/></Panel>)}</>}
    <Panel><Button label="View offers" soft onPress={()=>go('offers')}/><Button label="Open FreshNest website" soft onPress={()=>Linking.openURL(web)}/></Panel>
    {shop.user&&<Panel>{confirmSessions?<><Muted>Sign out of FreshNest on every device?</Muted><Button label="Confirm sign-out on all devices" onPress={()=>shop.signOut(true).catch(error=>shop.announce(error.message))}/><Button label="Cancel" soft onPress={()=>setConfirmSessions(false)}/></>:<Button label="Sign out on all devices" soft onPress={()=>setConfirmSessions(true)}/>}</Panel>}
    <Modal transparent visible={confirmLogout} onRequestClose={()=>setConfirmLogout(false)}>
      <View style={{flex:1,justifyContent:'center',padding:25,backgroundColor:'#17253b70'}}><Panel style={{maxWidth:400,width:'100%',alignSelf:'center'}}>
        <Heading>Log out of FreshNest?</Heading><Muted>You can sign in again from Account.</Muted>
        <View style={{flexDirection:'row',gap:8}}><Button style={{flex:1}} soft label="Cancel" onPress={()=>setConfirmLogout(false)}/><Button style={{flex:1}} label="Confirm logout" onPress={()=>{setConfirmLogout(false);shop.signOut().catch(error=>shop.announce(error.message));}}/></View>
      </Panel></View>
    </Modal>
  </>;
}

export function AccountPage({name,id,go,requireLogin,back}){
  const shop=useShop();
  if(name==='offers')return <><Heading>Offers</Heading>{!shop.config.coupons?.length&&<Muted>No public offers are available right now.</Muted>}
    {shop.config.coupons?.map(c=><Panel key={c.code}><Heading>{c.code}</Heading><Muted>{c.description||c.label||'Enter this code at checkout.'}</Muted></Panel>)}</>;
  if(!shop.user)return <Empty title={name==='saved'?'Your wishlist':'Sign in required'} detail="Sign in to see your account information." action={<Button label="Sign in" onPress={()=>requireLogin(name,id)}/>}/>;
  if(name==='wallet')return <Wallet back={id==='checkout'?back:undefined}/>;
  if(name==='rewards')return <Rewards/>;
  if(name==='referrals')return <Referrals invite={id}/>;
  if(name==='profile')return <Profile/>;
  if(name==='payments')return <Panel><Heading>Payment methods</Heading><Muted>Cash on delivery</Muted>{shop.config.onlinePayments&&<Muted>Razorpay checkout offers the online methods available for your order.</Muted>}</Panel>;
  if(name==='workspace')return <Workspace/>;
  if(name==='about')return <Panel><Heading>About FreshNest</Heading><Muted>Shop produce, dairy, bakery and household essentials. Use your account to track orders, view refunds or get help.</Muted>{[['About FreshNest','about'],['Terms and conditions','terms'],['Privacy policy','privacy'],['Returns and refunds','returns']].map(([label,slug])=><Button key={slug} soft label={label} onPress={()=>Linking.openURL(web+'#/info/'+slug)}/>)}</Panel>;
  return <Collection name={name} id={id} go={go}/>;
}

function useMutation(reload){
  const shop=useShop();
  const [busy,setBusy]=useState(false);
  async function mutate(path,method,body,done){
    if(busy)return;
    setBusy(true);
    try{await shop.call(path,{method,body});done?.();reload?.();}
    catch(error){shop.announce(error.message);}
    finally{setBusy(false);}
  }
  return {busy,mutate};
}
function Profile(){
  const shop=useShop();
  const [name,setName]=useState(shop.user.name||'');
  const [phone,setPhone]=useState(shop.user.phone||'');
  const action=useMutation();
  return <Panel><Heading>Edit profile</Heading><Muted>{shop.user.email}</Muted><Field label="Name" value={name} onChangeText={setName}/><Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad"/>
    <Button label="Save profile" busy={action.busy} disabled={name.trim().length<2} onPress={()=>action.mutate('/auth/profile','PATCH',{name:name.trim(),...(phone?{phone}: {})},async()=>{try{const data=await shop.call('/auth/me');await shop.establish(shop.token,data.user||data);shop.announce('Profile saved.');}catch(e){shop.announce(e.message);}})}/></Panel>;
}

const sources={orders:'/orders',refunds:'/orders',addresses:'/addresses',saved:'/wishlist',notifications:'/notifications',support:'/support/tickets',ticket:'/support/tickets'};
const labels={orders:'My orders',addresses:'Delivery addresses',saved:'Your wishlist',notifications:'Notifications',support:'Help and support',ticket:'Support conversation'};
const fmt=value=>String(value||'').replaceAll('_',' ').toLowerCase();
function Collection({name,id,go}){
  const shop=useShop();
  const resource=useResource(sources[name]||null);
  const action=useMutation(resource.refresh);
  const [editor,setEditor]=useState(null);
  const [subject,setSubject]=useState('');
  const [message,setMessage]=useState('');
  const rows=asList(resource.data);
  if(name==='refunds'){
    const refunds=rows.flatMap(order=>(order.refunds||[]).map(refund=>({...refund,orderNumber:order.orderNumber})));
    return <><Heading>Refunds</Heading><ResourceState resource={resource}/>{refunds.length?refunds.map(refund=><Panel key={refund.id}><Text>{refund.orderNumber}</Text><Muted>{fmt(refund.status)} · ₹{refund.amount}</Muted><Button soft label="View order" onPress={()=>go('order',refund.orderNumber)}/></Panel>):<Muted>No refunds to show.</Muted>}</>;
  }
  if(name==='addresses'&&editor)return <AddressEditor existing={editor.id?editor:null} onCancel={()=>setEditor(null)} onSaved={()=>{setEditor(null);resource.refresh();}}/>;
  const ticket=name==='ticket'?rows.find(t=>t.id===id):null;
  return <>
    <Heading>{labels[name]||'Account'}</Heading><ResourceState resource={resource}/>
    {name==='notifications'&&rows.some(row=>!row.readAt)&&<Button label="Mark all as read" soft busy={action.busy} onPress={()=>action.mutate('/notifications/read','POST')}/>}
    {name==='addresses'&&<Button label="Add address" onPress={()=>setEditor({})}/>}
    {name==='support'&&<Panel>{id&&<Muted>About order {id}</Muted>}<Field label="Subject" value={subject} onChangeText={setSubject}/><Field label="Message" value={message} onChangeText={setMessage} multiline/>
      <Button label="Create ticket" busy={action.busy} disabled={subject.trim().length<4||message.trim().length<5} onPress={()=>action.mutate('/support/tickets','POST',{subject,message,orderNumber:id||undefined},()=>{setSubject('');setMessage('');})}/></Panel>}
    {name==='ticket'?ticket&&<Panel><Heading>{ticket.subject}</Heading><Muted>{fmt(ticket.status)}</Muted>{ticket.messages?.map(m=><Muted key={m.id}>{m.message}</Muted>)}
      <Field label="Reply" value={message} onChangeText={setMessage} multiline/><Button label="Send reply" busy={action.busy} disabled={message.trim().length<3} onPress={()=>action.mutate('/support/tickets/'+id+'/messages','POST',{message},()=>setMessage(''))}/></Panel>:
    rows.map(row=>{
      if(name==='saved'){const product=shop.products.find(p=>p.id===(typeof row==='string'?row:row.productId));if(!product)return null;
        return <Panel key={product.id}><Heading>{product.name}</Heading><Button label="View product" onPress={()=>go('product',product.id)}/><Button label="Remove from wishlist" soft busy={action.busy} onPress={()=>action.mutate('/wishlist/'+product.id,'PUT',{saved:false})}/></Panel>;}
      if(name==='orders')return <Panel key={row.id||row.orderNumber}><Heading>{row.orderNumber}</Heading><Muted>{fmt(row.status)}</Muted><Button label="View order" onPress={()=>go('order',row.orderNumber)}/></Panel>;
      if(name==='addresses')return <Panel key={row.id}><Heading>{row.label||row.fullName||'Delivery address'}</Heading><Muted>{[row.line1,row.line2,row.city,row.pin].filter(Boolean).join(', ')}</Muted><Button label="Edit address" soft onPress={()=>setEditor(row)}/><Button label="Delete address" soft busy={action.busy} onPress={()=>action.mutate('/addresses/'+row.id,'DELETE')}/></Panel>;
      if(name==='notifications'){const match=row.href?.match(/^\/track\/([A-Za-z0-9-]+)$/);return <Panel key={row.id}><Heading>{row.title}</Heading><Muted>{row.message||row.body}</Muted>{!row.readAt&&<Muted>Unread</Muted>}{match&&<Button soft label="View order" onPress={()=>go('order',match[1])}/>}</Panel>;}
      return <Panel key={row.id}><Heading>{row.subject}</Heading><Muted>{fmt(row.status)}</Muted><Button label="Open conversation" soft onPress={()=>go('ticket',row.id)}/></Panel>;
    })}
    {!!resource.data&&!rows.length&&<Muted>There’s nothing here yet.</Muted>}
  </>;
}
function Workspace(){
  const {user}=useShop();
  const target=({ADMIN:'admin',SELLER:'seller',STORE_MANAGER:'store-manager',WAREHOUSE_MANAGER:'warehouse-manager',DELIVERY_PARTNER:'delivery'})[user?.role]||'seller';
  return <Panel><Heading>Business workspace</Heading><Muted>Manage your application or assigned operations in the FreshNest website.</Muted><Button label="Open workspace in browser" onPress={()=>Linking.openURL(web+'#/'+target)}/></Panel>;
}
