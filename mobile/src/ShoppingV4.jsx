import React,{useEffect,useMemo,useRef,useState} from 'react';
import {ActivityIndicator,Platform,Pressable,ScrollView,View} from 'react-native';
import {randomUUID} from 'expo-crypto';
import {ExpoSpeechRecognitionModule,useSpeechRecognitionEvent} from 'expo-speech-recognition';
import {Icon} from './Discovery';
import {Button,C,ErrorMessage,Field,Heading,Muted,Panel,Photo,ProductCard,Text} from './ui';
import {storage} from './api';
import {useShop} from './shop';
import {useResource,ResourceState} from './Orders';
import {findProducts,rupees,sellPrice} from './domain.mjs';
import {listMatches,parseList,reorderProducts} from './shopping.mjs';

const deviceKey='freshnest-v4-lists';
export function ShoppingList({go}){
  const shop=useShop();
  const [text,setText]=useState('');
  const [name,setName]=useState('');
  const [activeId,setActiveId]=useState('');
  const [review,setReview]=useState(null);
  const [selected,setSelected]=useState({});
  const [saved,setSaved]=useState([]);
  const [remote,setRemote]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [listening,setListening]=useState(false);
  const recognition=useRef(null);
  const attempt=useRef(null);
  const nativeSession=useRef(null);
  const draft=useRef(text);
  draft.current=text;
  const speech=Platform.OS==='web'&&(globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition);
  const native=Platform.OS!=='web'&&ExpoSpeechRecognitionModule.isRecognitionAvailable();
  useSpeechRecognitionEvent('result',event=>{
    if(nativeSession.current&&event.isFinal)appendVoice(event.results[0]?.transcript);
  });
  useSpeechRecognitionEvent('error',event=>{
    if(nativeSession.current&&event.error!=='aborted')setError('Speech recognition could not complete. Try again or type your list.');
  });
  useSpeechRecognitionEvent('end',()=>{
    if(nativeSession.current){nativeSession.current=null;setListening(false);}
  });
  const scope=shop.user?.id;
  const key=scope?deviceKey+'-'+scope:deviceKey;
  useEffect(()=>{
    let alive=true;
    setRemote(false);setSaved([]);setActiveId('');setReview(null);
    async function load(){
      if(scope){
        try{const rows=await shop.call('/shopping-lists');if(alive){setRemote(true);setSaved(rows);}return;}
        catch(e){if(e.status!==404){if(alive)setError(e.message);return;}}
      }
      const rows=await storage.read(key,[]);
      if(alive)setSaved(rows);
    }
    load();
    return()=>{alive=false;if(recognition.current)recognition.current.abort();if(nativeSession.current){nativeSession.current=null;ExpoSpeechRecognitionModule.abort();}};
  },[key]);
  async function act(callback){
    if(busy)return;
    setError('');setBusy(true);
    try{await callback();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  function update(value){setText(value.slice(0,4500));setReview(null);setSelected({});attempt.current=null;}
  function appendVoice(transcript){
    if(!transcript?.trim())return;
    const value=[draft.current,transcript.replace(/\s+and\s+/gi,', ')].filter(Boolean).join('\n');
    draft.current=value;
    update(value);
  }
  async function voice(){
    if(listening||nativeSession.current)return;
    setError('');
    if(native){
      const session={};
      nativeSession.current=session;
      try{
        const permission=await ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if(nativeSession.current!==session)return;
        if(!permission.granted)throw Error('Microphone or speech access was declined. You can type your list.');
        ExpoSpeechRecognitionModule.start({lang:'en-IN',interimResults:false});
        setListening(true);
      }catch(error){
        if(nativeSession.current===session){nativeSession.current=null;setError(error.message);}
      }
      return;
    }
    if(!speech)return;
    try{
      const input=new speech();
      recognition.current=input;
      input.lang='en-IN';
      input.onresult=event=>{if(recognition.current===input)appendVoice(event.results[event.resultIndex][0].transcript);};
      input.onerror=event=>{if(recognition.current===input&&event.error!=='aborted')setError(event.error==='not-allowed'?'Microphone access was declined. You can type your list.':'Speech recognition could not complete. Try again or type your list.');};
      input.onend=()=>{if(recognition.current===input){recognition.current=null;setListening(false);}};
      input.start();setListening(true);
    }catch(e){recognition.current=null;setError(e.message);}
  }
  function stopVoice(cancel){
    if(nativeSession.current){
      if(cancel){nativeSession.current=null;ExpoSpeechRecognitionModule.abort();}
      else ExpoSpeechRecognitionModule.stop();
    }
    if(recognition.current){
      const input=recognition.current;
      if(cancel){recognition.current=null;input.abort();}
      else input.stop();
    }
    if(cancel)setListening(false);
  }
  async function save(){
    const id=activeId||randomUUID();
    const row={id,name:name.trim(),text:text.trim()};
    if(remote)await shop.call('/shopping-lists/'+id,{method:'PUT',body:{name:row.name,text:row.text}});
    const next=[row,...saved.filter(item=>item.id!==id)].slice(0,50);
    if(!remote)await storage.write(key,next);
    setSaved(next);setActiveId(id);
  }
  async function remove(id){
    if(remote)await shop.call('/shopping-lists/'+id,{method:'DELETE'});
    const next=saved.filter(item=>item.id!==id);
    if(!remote)await storage.write(key,next);
    if(activeId===id)setActiveId('');
    setSaved(next);
  }
  async function add(){
    const quantities={};
    for(const [index,id] of Object.entries(selected))if(id)quantities[id]=Math.min(20,(quantities[id]||0)+review[index].quantity);
    const items=Object.entries(quantities).map(([productId,quantity])=>({productId,quantity}));
    if(!items.length)return;
    const key=JSON.stringify(items);
    if(attempt.current?.key!==key)attempt.current={key,id:randomUUID()};
    await shop.addList(attempt.current.id,items);
    attempt.current=null;
    go('cart');
  }
  const results=useMemo(()=>review?.map(line=>listMatches(line,query=>findProducts(shop.products,{query}),sellPrice)),[review,shop.products]);
  return <>
    <Heading>Shopping list</Heading>
    <Panel style={{backgroundColor:C.washed}}><Muted>Type or paste items separated by commas or new lines. Review the products before adding them.</Muted>
      <View style={{flexDirection:'row',alignItems:'flex-start',gap:8}}>
        <View style={{flex:1,minWidth:0}}><Field label="Items" value={text} onChangeText={update} multiline maxLength={4500} placeholder={'Milk 1 L\nEggs 6\nRice 1 kg'} style={{minHeight:92,textAlignVertical:'top',paddingTop:8}}/></View>
        {(speech||native)&&<Pressable accessibilityRole="button" accessibilityLabel="Dictate list" disabled={listening}
          onPress={voice} style={{padding:12,marginTop:18,borderRadius:12,backgroundColor:C.surface}}>
          <Icon name="mic-outline" color={C.dark}/>
        </Pressable>}
      </View>
      {listening&&<View style={{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:8}}>
        <ActivityIndicator color={C.green}/><Muted>Listening…</Muted>
        <Button soft label="Stop listening" onPress={()=>stopVoice(false)}/>
        <Button soft label="Cancel" onPress={()=>stopVoice(true)}/>
      </View>}
      {!speech&&!native&&<Muted>Voice input is unavailable here. Type your list or use your keyboard microphone.</Muted>}
      <Button label="Find products" disabled={!parseList(text).length} onPress={()=>{setReview(parseList(text));setSelected({});attempt.current=null;}}/>
    </Panel>
    <ErrorMessage message={error}/>
    {results&&<><Heading>Review matches</Heading><Muted>{results.filter(matches=>matches.some(({product})=>shop.cart[product.id]>0)).length} of {results.length} list items in your basket</Muted>{results.map((matches,index)=><Panel key={index}><Text style={{fontWeight:'700'}}>{review[index].text}</Text>
      {!matches.length&&<Muted>No matching product in the catalogue.</Muted>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>{matches.map(({product,exactSize})=><View key={product.id} style={{width:145,gap:6}}>
        <ProductCard product={product} badge={review[index].pack&&!exactSize?'Alternative pack':undefined} quantity={shop.cart[product.id]||0} live={shop.live}
          open={()=>go('product',product.id)} add={()=>shop.change(product,1)} remove={()=>shop.change(product,-1)}/>
        <Button soft={selected[index]!==product.id} disabled={!shop.live||!product.stock} label={selected[index]===product.id?'Selected for list':'Select for list'} onPress={()=>setSelected(prev=>({...prev,[index]:prev[index]===product.id?undefined:product.id}))}/>
      </View>)}</ScrollView>
    </Panel>)}<Button label="Add selected to basket" disabled={!Object.values(selected).some(Boolean)||!shop.live} busy={busy} onPress={()=>act(add)}/></>}
    <Panel><Heading>Saved lists</Heading><Muted>{remote?'Available on your signed-in devices.':'Saved on this device.'}</Muted>
      <Field label="List name" value={name} onChangeText={setName} maxLength={60}/>
      <Button soft label={activeId?'Update saved list':'Save list'} disabled={!text.trim()||!name.trim()||busy} onPress={()=>act(save)}/>
      {saved.map(row=><View key={row.id} style={{flexDirection:'row',gap:8}}><Button label={row.name} soft disabled={busy} style={{flex:1}} onPress={()=>{setActiveId(row.id);setName(row.name);update(row.text);}}/><Button label="Remove" soft disabled={busy} onPress={()=>act(()=>remove(row.id))}/></View>)}
    </Panel>
  </>;
}
export function ProductBrowser({kind,width,go,requireLogin}){
  const shop=useShop();
  const history=useResource(kind==='reorder'&&shop.user?'/orders':null);
  const [category,setCategory]=useState('');
  const [query,setQuery]=useState('');
  const [sort,setSort]=useState('featured');
  const [limit,setLimit]=useState(24);
  const reordered=reorderProducts(Array.isArray(history.data)?history.data:[],shop.products);
  const historyIds=new Set(reordered.map(row=>row.product.id));
  const candidate=kind==='reorder'?reordered.map(row=>row.product):kind==='offers'?shop.products.filter(p=>p.discount>0&&p.stock>0):shop.products;
  const categories=[...new Set(candidate.map(p=>p.category))];
  const results=findProducts(candidate,{query,category,sort});
  const railWidth=width>=650?126:78;
  const gridWidth=width-28-railWidth-8;
  const cols=width>=950?5:width>=650?4:2;
  const itemWidth=Math.floor((gridWidth-(cols-1)*7)/cols);
  const [showCoupons,setShowCoupons]=useState(false);
  return <>
    <Heading>{kind==='reorder'?'Buy again':kind==='offers'?'FreshNest offers':'Browse categories'}</Heading>
    {kind==='offers'&&<><Button soft label={showCoupons?'Hide coupons':'View coupons'} onPress={()=>setShowCoupons(v=>!v)}/>
      {showCoupons&&(shop.config.coupons||[]).map(c=><Panel key={c.code}><Text style={{fontWeight:'700'}}>{c.code}</Text><Muted>{c.title||c.description}</Muted>{Number.isFinite(c.min)&&<Muted>Minimum order {rupees(c.min)}</Muted>}</Panel>)}</>}
    {kind==='reorder'&&(!shop.user?<Button label="Sign in to see past purchases" onPress={()=>requireLogin('reorder')}/>:<><ResourceState resource={history}/><Button label="View order history" soft onPress={()=>go('orders')}/></>)}
    <Field label={kind==='reorder'?'Search past purchases':'Find products'} value={query} onChangeText={value=>{setQuery(value);setLimit(24);}}/>
    <View style={{flexDirection:'row',alignItems:'flex-start',gap:8}}>
      <View style={{width:railWidth,gap:4}}>{['',...categories].map(name=><Pressable key={name||'all'} accessibilityRole="button" accessibilityState={{selected:category===name}} onPress={()=>{setCategory(name);setLimit(24);}}
        style={{minHeight:44,padding:6,justifyContent:'center',borderRadius:8,backgroundColor:category===name?C.washed:C.surface}}><Text style={{fontSize:11,fontWeight:category===name?'700':'normal'}}>{name||'All'}</Text></Pressable>)}</View>
      <View style={{flex:1,minWidth:0,gap:7}}>
        <Button soft label={sort==='low'?'Sort by relevance':'Sort by lowest price'} onPress={()=>setSort(sort==='low'?'featured':'low')}/>
        {!results.length&&<Muted>{kind==='reorder'?'Delivered purchases will appear here.':'No matching products.'}</Muted>}
        <View style={{flexDirection:'row',flexWrap:'wrap',gap:7}}>{results.slice(0,limit).map(p=><View style={{width:itemWidth}} key={p.id}><ProductCard product={p} badge={historyIds.has(p.id)?'Buy again':undefined} quantity={shop.cart[p.id]||0} live={shop.live} open={()=>go('product',p.id)} add={()=>shop.change(p,1)} remove={()=>shop.change(p,-1)}/></View>)}</View>
        {limit<results.length&&<Button soft label="Show more" onPress={()=>setLimit(n=>n+24)}/>}
      </View>
    </View>
  </>;
}
