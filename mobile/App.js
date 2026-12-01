import React,{useEffect,useState} from 'react';
import {ActivityIndicator,BackHandler,Linking,Image,Keyboard,Pressable,ScrollView,StatusBar,StyleSheet,View,useWindowDimensions} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {useFonts} from 'expo-font';
import {ShopProvider,useShop} from './src/shop';
import {C,Text,Button,Empty,Field,Heading,Muted,Panel,Photo} from './src/ui';
import {cartRows,rupees,sellPrice} from './src/domain.mjs';
import {Discovery,SearchScreen,Icon,IconButton} from './src/Discovery';
import Auth from './src/Auth';
import {ShoppingList,ProductBrowser} from './src/ShoppingV4';
import {Checkout,OrderDetails,AddressEditor,useResource,ResourceState} from './src/Orders';
import {Account,AccountPage} from './src/Account';
import {storage} from './src/api';
import {locateAddress} from './src/location';

const tabs=[['home','home-outline','Home'],['categories','grid-outline','Categories'],['reorder','repeat-outline','Reorder'],['offers','pricetag-outline','Offers'],['account','person-outline','Account']];
const initial={name:'home'};
const shoppingRoutes=['home','categories','search','product','saved','offers','list','reorder'];
export default function App(){
  const [loaded,error]=useFonts({
    FreshNestRegular:require('./assets/fonts/Inter-Regular.ttf'),
    FreshNestSemibold:require('./assets/fonts/Inter-Semibold.ttf'),
    FreshNestBold:require('./assets/fonts/Inter-Bold.ttf')
  });
  if(!loaded&&!error)return <View style={{flex:1,alignItems:'center',justifyContent:'center',gap:12,backgroundColor:C.paper}}>
    <Image source={require('./assets/icon.png')} resizeMode="contain" style={{width:112,height:112}}/>
    <Text style={{fontSize:29,fontWeight:'800',color:C.dark}}>FreshNest</Text>
    <Muted>Fresh groceries for everyday life</Muted>
    <ActivityIndicator color={C.green} accessibilityLabel="Opening FreshNest"/>
  </View>;
  return <SafeAreaProvider><StartupBoundary><ShopProvider><Shell/></ShopProvider></StartupBoundary></SafeAreaProvider>;
}
class StartupBoundary extends React.Component {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(!this.state.failed)return this.props.children;
    return <SafeAreaView style={{flex:1,justifyContent:'center',padding:22,backgroundColor:C.paper}}>
      <Panel><Heading>FreshNest could not open</Heading><Muted>Try opening the store again.</Muted>
        <Button label="Try again" onPress={()=>this.setState({failed:false})}/>
      </Panel>
    </SafeAreaView>;
  }
}
function Shell(){
  const {width}=useWindowDimensions();
  const contentWidth=Math.min(1120,width);
  const shop=useShop();
  const [stack,setStack]=useState([initial]);
  const [area,setArea]=useState(null);
  const [address,setAddress]=useState(null);
  const [keyboard,setKeyboard]=useState(false);
  const saved=useResource(shop.user?'/addresses':null);
  const route=stack.at(-1);
  const zone=shop.config.serviceAreas?.find(z=>String(z.pin)===String(address?.pin||area?.pin||'')&&z.serviceable);
  useEffect(()=>{storage.read('freshnest-delivery-area',null).then(setArea);},[]);
  useEffect(()=>{setAddress(null);},[shop.user?.id]);
  useEffect(()=>{if(!address&&saved.data?.length)setAddress(saved.data.find(row=>row.isDefault)||saved.data[0]);},[saved.data]);
  useEffect(()=>{
    const show=Keyboard.addListener('keyboardDidShow',()=>setKeyboard(true));
    const hide=Keyboard.addListener('keyboardDidHide',()=>setKeyboard(false));
    return()=>{show.remove();hide.remove();};
  },[]);
  function go(name,id){Keyboard.dismiss();setStack(s=>[...s,{name,id}]);}
  function tab(name){Keyboard.dismiss();setStack(name==='home'?[initial]:[initial,{name}]);}
  function back(){Keyboard.dismiss();setStack(s=>s.length>1?s.slice(0,-1):s);}
  useEffect(()=>{const sub=BackHandler.addEventListener('hardwareBackPress',()=>{if(stack.length===1)return false;back();return true;});return ()=>sub.remove();},[stack.length]);
  function requireLogin(name,id){if(shop.user)go(name,id);else go('auth',{name,id});}
  useEffect(()=>{
    let active=true;
    function open(url){
      if(!active||typeof url!=='string')return;
      const match=/^freshnest:\/\/referral\?code=([a-f0-9]{18})&campaign=([A-Za-z0-9_-]{1,100})$/i.exec(url);
      if(match)setStack(current=>[...current,{name:'referrals',id:{code:match[1].toLowerCase(),campaign:match[2]}}]);
    }
    Linking.getInitialURL().then(open).catch(()=>{});
    const events=Linking.addEventListener('url',event=>open(event.url));
    return ()=>{active=false;events.remove();};
  },[]);
  function choose(selection,row){setArea(selection);setAddress(row||null);storage.write('freshnest-delivery-area',selection).catch(()=>{});back();}
  const shopping=shoppingRoutes.includes(route.name);
  const browseHeader=['home','categories','saved','offers'].includes(route.name);
  const rows=cartRows(shop.cart);
  const count=rows.reduce((n,row)=>n+row.quantity,0);
  const total=rows.reduce((n,row)=>{const product=shop.products.find(p=>p.id===row.productId);return n+(product?sellPrice(product)*row.quantity:0);},0);
  const threshold=shop.live?Number(shop.config.fees?.freeDeliveryAbove):0;
  const thumbnails=rows.slice(0,2).map(row=>shop.products.find(p=>p.id===row.productId)).filter(Boolean);
  const nav=<View style={s.nav} accessibilityRole="tablist">{tabs.map(([name,icon,label])=><Pressable key={name} accessibilityRole="tab" accessibilityState={{selected:route.name===name}} accessibilityLabel={label} onPress={()=>tab(name)} style={s.tab}><Icon name={icon} size={20} color={route.name===name?C.dark:C.muted}/><Text style={[s.tabText,route.name===name&&{color:C.dark}]}>{label}</Text></Pressable>)}</View>;
  const locationTitle=zone?.eta?'About '+zone.eta+' min':address?.label||area?.area||'Set delivery area';
  const locationDetail=address?[address.line1,address.city].filter(Boolean).join(', '):area?.area||'Check delivery availability';
  const location=<Pressable accessibilityRole="button" accessibilityLabel={area||address?'Change delivery area':'Set delivery area'} onPress={()=>go('location')} style={s.location}>
    <View style={s.locationMark}><Icon name="location-outline" size={18} color={C.dark}/></View>
    <View style={{flex:1,minWidth:0}}><Text style={s.locationTitle} numberOfLines={1}>{locationTitle}</Text><Text style={s.locationDetail} numberOfLines={1}>{locationDetail}</Text></View><Icon name="chevron-down" size={15} color={C.dark}/>
  </Pressable>;
  let page;
  switch(route.name){
    case 'home':page=<Discovery go={go}/>;break;
    case 'categories':case 'reorder':case 'offers':page=<ProductBrowser key={route.name} kind={route.name} width={contentWidth} go={go} requireLogin={requireLogin}/>;break;
    case 'list':page=<ShoppingList go={go}/>;break;
    case 'search':page=<SearchScreen category={route.id} go={go} back={back} width={contentWidth}/>;break;
    case 'product':page=<Details id={route.id} wide={contentWidth>=680} requireLogin={requireLogin}/>;break;
    case 'cart':page=<Cart go={go} requireLogin={requireLogin}/>;break;
    case 'checkout':break;
    case 'order':page=<OrderDetails key={route.id} id={route.id} go={go}/>;break;
    case 'auth':page=<Auth back={back} done={()=>{const next=route.id;setStack(a=>[...a.slice(0,-1),next?.name?next:{name:'account'}]);}}/>;break;
    case 'location':page=<Delivery selected={address} saved={saved} onSelect={choose} requireLogin={requireLogin}/>;break;
    case 'account':page=<Account go={go}/>;break;
    default:page=<AccountPage key={route.name+String(route.id)} name={route.name} id={route.id} go={go} requireLogin={requireLogin} width={contentWidth} back={back}/>;
  }
  const hasCheckout=!!shop.user&&stack.some(entry=>entry.name==='checkout');
  const regularNav=['home','categories','reorder','offers','account'].includes(route.name);
  return <SafeAreaView style={s.safe}><StatusBar barStyle="dark-content"/>
    {(browseHeader||route.name==='checkout'||route.name==='cart')&&<View style={s.header}>
      <View style={s.headRow}>
        {!browseHeader&&<IconButton icon="arrow-back" label="Go back" onPress={back}/>}
        {location}
        {browseHeader?<IconButton icon="person-circle-outline" label="Account" onPress={()=>go('account')}/>:<><IconButton icon="search-outline" label="Search" onPress={()=>go('search')}/><IconButton icon="bookmark-outline" label="Saved items" onPress={()=>go('saved')}/></>}
      </View>
      {browseHeader&&<View style={s.headRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Search groceries" onPress={()=>go('search')} style={s.search}><Icon name="search-outline" size={19}/><Text numberOfLines={1} style={{fontSize:13,flex:1,color:C.muted}}>Search groceries and brands</Text></Pressable>
        <IconButton icon="list-outline" label="Shopping list" onPress={()=>go('list')}/>
        <IconButton icon="bookmark-outline" label="Saved items" onPress={()=>go('saved')}/>
      </View>}
    </View>}
    {hasCheckout&&<View style={{flex:1,display:route.name==='checkout'?'flex':'none'}}><Checkout go={go} visible={route.name==='checkout'} preferredAddress={address?.id} changeAddress={()=>go('location')} keyboard={keyboard}/></View>}
    {route.name!=='checkout'&&<ScrollView key={route.name+String(route.id)} style={{flex:1}} contentContainerStyle={{alignItems:'center'}} keyboardShouldPersistTaps="handled">
      <View style={s.content}>
        {!browseHeader&&stack.length>1&&!['auth','checkout','search','cart'].includes(route.name)&&<IconButton icon="arrow-back" label="Go back" onPress={back}/>}
        {!!shop.notice&&<View style={s.notice}><Text accessibilityLiveRegion="polite">{shop.notice}</Text></View>}
        {page}
      </View>
    </ScrollView>}
    {shopping&&count>0&&!keyboard&&<Pressable style={s.cartbar} accessibilityRole="button" accessibilityLabel={'Open cart, '+count+' items'} onPress={()=>go('cart')}>
      <View style={{flex:1,gap:3}}><Text style={s.cartText}>{threshold>0&&total<threshold?'Add '+rupees(threshold-total)+' for free delivery':count+' '+(count===1?'item':'items')+' in your basket'}</Text>
      {threshold>0&&<View style={s.progress}><View style={[s.progressFill,{width:Math.min(100,100*total/threshold)+'%'}]}/></View>}</View>
      {thumbnails.map(p=><View key={p.id} style={{width:27}}><Photo product={p} style={{height:29,padding:1,borderRadius:5}}/></View>)}
      <Text style={s.cartText}>Cart</Text><Icon name="chevron-forward" size={15} color="#fff"/>
    </Pressable>}
    {regularNav&&!keyboard&&nav}
  </SafeAreaView>;
}
function Delivery({selected,saved,onSelect,requireLogin}){
  const shop=useShop();
  const [query,setQuery]=useState('');
  const [busy,setBusy]=useState(false);
  const [editor,setEditor]=useState(false);
  const [error,setError]=useState('');
  const pending=shop.config.serviceAreas||[];
  const areas=query.trim()?pending.filter(row=>(row.area+' '+row.pin).toLowerCase().includes(query.trim().toLowerCase())):[];
  const addresses=(saved.data||[]).filter(row=>[row.label,row.line1,row.city,row.pin].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  async function choose(pin,row){
    const response=await shop.call('/service-areas');
    const zones=Array.isArray(response)?response:response.areas||response.serviceAreas||response.items||[];
    const match=zones.find(z=>String(z.pin)===String(pin)&&z.serviceable);
    if(!match)throw Error('Delivery is unavailable for this PIN.');
    onSelect({pin:String(pin),area:match.area},row);
  }
  async function perform(run){
    if(busy)return;
    setBusy(true);setError('');
    try{await run();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <>
    <Heading>Delivery location</Heading>
    <Field label="Search saved addresses, areas or PIN" value={query} onChangeText={setQuery}/>
    <View style={s.actions}>
      <Button style={{flex:1}} label="Use current location" soft busy={busy} onPress={()=>perform(async()=>{const place=await locateAddress(shop.call);if(!place.pin)throw Error('Enter the delivery PIN manually.');setQuery(place.pin);await choose(place.pin);})}/>
      <Button style={{flex:1}} label="Add address" soft onPress={()=>shop.user?setEditor(true):requireLogin('location')}/>
    </View>
    {!!error&&<Text accessibilityRole="alert" style={{color:C.bad}}>{error}</Text>}
    {editor&&<AddressEditor onCancel={()=>setEditor(false)} onSaved={row=>{setEditor(false);saved.refresh();perform(()=>choose(row.pin,row));}}/>}
    {/^[0-9]{6}$/.test(query.trim())&&<Button label="Check availability" soft disabled={busy} onPress={()=>perform(()=>choose(query.trim()))}/>}
    {areas.map(z=><Button key={z.pin} label={z.area+' · '+z.pin} disabled={busy} soft onPress={()=>perform(()=>choose(z.pin))}/>)}
    <Heading>Saved addresses</Heading><ResourceState resource={saved}/>
    {addresses.length?<Panel>{addresses.map(row=><Pressable key={row.id} accessibilityRole="button" onPress={()=>perform(()=>choose(row.pin,row))} style={s.addressRow}>
      <Icon name="home-outline" color={C.dark}/><View style={{flex:1}}><Text style={{fontWeight:'700'}}>{row.label||'Delivery address'}{selected?.id===row.id?' · Selected':''}</Text><Muted>{[row.line1,row.city,row.pin].filter(Boolean).join(', ')}</Muted></View><Icon name="chevron-forward" size={15}/>
    </Pressable>)}</Panel>:<Muted>{shop.user?'No matching saved addresses.':'Sign in to access your saved addresses.'}</Muted>}
  </>;
}
const s=StyleSheet.create({
  safe:{flex:1,backgroundColor:C.paper},header:{backgroundColor:C.surface,borderBottomWidth:1,borderColor:C.border,paddingHorizontal:12,paddingVertical:6,gap:4},
  headRow:{width:'100%',maxWidth:1120,alignSelf:'center',flexDirection:'row',alignItems:'center',gap:6},
  location:{flex:1,minWidth:0,minHeight:48,flexDirection:'row',alignItems:'center',gap:8,paddingRight:5},locationMark:{backgroundColor:C.sky,borderRadius:12,width:33,height:33,alignItems:'center',justifyContent:'center'},
  locationTitle:{fontSize:16,fontWeight:'800',color:C.ink},locationDetail:{fontSize:12,color:C.muted},
  search:{flex:1,minWidth:0,minHeight:44,flexDirection:'row',alignItems:'center',gap:9,paddingHorizontal:12,borderRadius:11,backgroundColor:C.paper},
  content:{width:'100%',maxWidth:1120,paddingHorizontal:14,paddingTop:12,paddingBottom:22,gap:11},
  nav:{flexDirection:'row',borderTopWidth:1,borderColor:C.border,backgroundColor:C.surface,alignSelf:'center',width:'100%',maxWidth:1120},tab:{flex:1,minHeight:48,alignItems:'center',justifyContent:'center',gap:2},tabText:{fontSize:11,color:C.muted,fontWeight:'700'},
  cartbar:{width:'94%',maxWidth:540,alignSelf:'center',paddingHorizontal:12,paddingVertical:8,minHeight:50,marginVertical:5,borderRadius:12,backgroundColor:C.cart,flexDirection:'row',alignItems:'center',gap:7},
  cartText:{color:'#fff',fontSize:12,fontWeight:'700'},progress:{height:3,backgroundColor:'#ffffff55',borderRadius:3},progressFill:{height:3,backgroundColor:'#fff',borderRadius:3},
  notice:{padding:10,backgroundColor:C.sky,borderRadius:10},actions:{flexDirection:'row',gap:8},addressRow:{flexDirection:'row',gap:10,minHeight:50,alignItems:'center',paddingVertical:5},
  stack:{gap:10},detailWide:{flexDirection:'row',gap:20},detailPhoto:{width:'100%',height:245},detailPhotoWide:{width:'42%',height:340},price:{fontSize:20,fontWeight:'800',color:C.ink},
  cartRow:{flexDirection:'row',alignItems:'center',gap:7},cartImage:{height:54,width:54},name:{color:C.ink,fontWeight:'700'}
});

function Details({id,wide,requireLogin}){
  const shop=useShop();
  const product=shop.products.find(p=>p.id===id);
  if(!product)return <Empty title="Product unavailable"/>;
  const qty=shop.cart[id]||0;
  async function action(path,method,body){
    if(!shop.user){requireLogin('product',id);return;}
    try{await shop.call(path,{method,body});shop.announce(path.startsWith('/wishlist')?'Saved to your wishlist.':'Stock alert requested.');}catch(err){shop.announce(err.message);}
  }
  return <Panel style={wide?s.detailWide:null}>
    <Photo product={product} style={wide?s.detailPhotoWide:s.detailPhoto}/>
    <View style={[s.stack,wide&&{flex:1}]}>
      <Muted>{product.brand} · {product.category}</Muted><Heading>{product.name}</Heading><Muted>{product.unit}</Muted>
      {shop.live&&<Text style={s.price}>{rupees(sellPrice(product))}</Text>}
      <Muted>{product.desc||product.description}</Muted>
      <Button label={product.stock?(qty?'Add another ('+qty+' in cart)':'Add to cart'):'Out of stock'} disabled={!shop.live||!product.stock} onPress={()=>shop.change(product,1)}/>
      {!!qty&&<Button label="Remove one" soft onPress={()=>shop.change(product,-1)}/>}
      <Button label="Save to wishlist" soft onPress={()=>action('/wishlist/'+encodeURIComponent(id),'PUT',{saved:true})}/>
      {shop.live&&!product.stock&&<Button label="Notify me when available" soft onPress={()=>action('/products/'+encodeURIComponent(id)+'/stock-watch','PUT',{enabled:true})}/>}
    </View>
  </Panel>;
}
function Cart({go,requireLogin}){
  const shop=useShop();
  const items=cartRows(shop.cart).map(row=>({...row,product:shop.products.find(p=>p.id===row.productId)}));
  return <>
    <Heading>Your cart</Heading>
    {shop.pendingMerge&&<Panel><Muted>Some items from your guest cart are waiting to sync.</Muted><Button label="Retry syncing" onPress={shop.retryMerge}/></Panel>}
    {!items.length?<Empty title="Your basket is empty" detail="Add your favourites to get started." action={<Button label="Browse groceries" onPress={()=>go('home')}/>}/>:
      <><Panel>{items.map(({productId,quantity,product})=><View key={productId} style={s.cartRow}>
        {product&&<Photo product={product} style={s.cartImage}/>}
        <View style={{flex:1,minWidth:0}}><Text style={s.name}>{product?.name||'Unavailable product'}</Text><Muted>{quantity} × {product?rupees(sellPrice(product)):'—'}</Muted></View>
        {product&&<><Button label="−" soft onPress={()=>shop.change(product,-1)}/><Button label="+" soft disabled={!shop.live||quantity>=product.stock} onPress={()=>shop.change(product,1)}/></>}
      </View>)}</Panel>
      <Panel><Heading>{rupees(items.reduce((sum,row)=>sum+(row.product?sellPrice(row.product)*row.quantity:0),0))}</Heading>
      <Muted>Delivery charges and discounts are calculated at checkout.</Muted>
      <Button label="Continue to checkout" disabled={!shop.live} onPress={()=>requireLogin('checkout')}/></Panel></>}
  </>;
}
