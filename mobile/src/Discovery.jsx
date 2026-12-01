import React,{useEffect,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import {isLoaded} from 'expo-font';
import {C,Text,Heading,Muted,Photo,ProductCard} from './ui';
import {storage} from './api';
import {useShop} from './shop';
import {useResource} from './Orders';
import {findProducts} from './domain.mjs';

export const Icon=({name,size=20,color=C.ink})=><Ionicons name={name} size={size} color={color}/>;
export function IconButton({icon,label,onPress}){
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={s.iconButton}><Icon name={icon}/></Pressable>;
}
export function Shelf({title,items,go,cart,add,remove,live,more}){
  if(!items.length)return null;
  return <View style={s.section}>
    <View style={s.shelfHead}><Heading>{title}</Heading>{more&&<Pressable onPress={more} accessibilityRole="button" style={s.hit}><Text style={s.link}>Browse</Text></Pressable>}</View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail}>
      {items.slice(0,10).map(p=><View key={p.id} style={s.tile}><ProductCard product={p} open={()=>go('product',p.id)} add={()=>add(p,1)} remove={()=>remove(p,-1)} quantity={cart[p.id]||0} live={live}/></View>)}
    </ScrollView>
  </View>;
}
export function Discovery({go,categoriesOnly=false}){
  const shop=useShop();
  const history=useResource(shop.user&&!categoriesOnly?'/orders':null);
  const ordered=[...new Set((history.data||[]).filter(o=>o.status==='DELIVERED').flatMap(o=>o.items.map(i=>i.productId)))].map(id=>shop.products.find(p=>p.id===id)).filter(Boolean);
  const categories=[...new Set(shop.products.map(p=>p.category))];
  const available=shop.products.filter(p=>p.stock>0);
  const pick=available.length?available:shop.products;
  const produce=pick.filter(p=>p.category==='Fruits & Vegetables');
  const discounts=available.filter(p=>p.discount>0).sort((a,b)=>b.discount-a.discount);
  const sections=[['Fresh from the market',produce,'Fruits & Vegetables'],['Pantry staples',pick.filter(p=>p.category==='Atta, Rice & Dal'),'Atta, Rice & Dal'],['Tea-time favourites',pick.filter(p=>p.category==='Snacks & Munchies'),'Snacks & Munchies']];
  const showcase=[['Market picks',produce,C.sky,'Fruits & Vegetables'],['Pantry restock',sections[1][1],C.washed,'Atta, Rice & Dal'],['Snack break',sections[2][1],C.lavender,'Snacks & Munchies']];
  const shelf={go,cart:shop.cart,add:shop.change,remove:shop.change,live:shop.live};
  return <>
    {!categoriesOnly&&<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail} accessibilityLabel="Featured collections">
      {showcase.filter(([,items])=>items.length).map(([name,items,tint,category])=>
        <Pressable key={name} accessibilityRole="button" accessibilityLabel={name} style={[s.promo,{backgroundColor:tint}]} onPress={()=>go('search',category)}>
          <View style={{flex:1,gap:5}}><Text style={s.promoTitle}>{name}</Text><Text style={s.link}>Explore collection →</Text></View>
          <View style={s.promoImage}><Photo product={items[0]} style={{height:90,backgroundColor:'white'}}/></View>
        </Pressable>)}
    </ScrollView>}
    {!shop.live&&!categoriesOnly&&<Muted>{shop.loading?'Checking live prices and availability…':'The catalogue is available to browse. Live shopping is temporarily unavailable.'}</Muted>}
    <Heading>Shop by aisle</Heading>
    <ScrollView horizontal={!categoriesOnly} contentContainerStyle={categoriesOnly?s.categoryGrid:s.rail}>
      {categories.map((name,i)=>{
        const p=pick.find(row=>row.category===name)||shop.products.find(row=>row.category===name);
        return <Pressable key={name} accessibilityRole="button" accessibilityLabel={name} onPress={()=>go('search',name)} style={s.category}>
          <Photo product={p} style={{height:62,backgroundColor:[C.sky,C.washed,C.lavender][i%3]}}/>
          <Text style={s.categoryLabel} numberOfLines={2}>{name}</Text>
        </Pressable>;
      })}
    </ScrollView>
    {!categoriesOnly&&<>
      <Shelf title="Order again" items={ordered} {...shelf} more={()=>go('orders')}/>
      <Shelf title="Current discounts" items={discounts} {...shelf} more={()=>go('offers')}/>
      {sections.map(([title,items,category])=><Shelf key={title} title={title} items={items} {...shelf} more={()=>go('search',category)}/>)}
      <Shelf title="Explore the catalogue" items={pick} {...shelf} more={()=>go('categories')}/>
    </>}
  </>;
}
const historyKey='freshnest-search-history';
const popular=['Milk','Mango','Rice','Bread','Banana'];
export function SearchScreen({category,go,back,width}){
  const shop=useShop();
  const [query,setQuery]=useState('');
  const [past,setPast]=useState([]);
  const [sort,setSort]=useState('featured');
  const [stock,setStock]=useState(false);
  const [limit,setLimit]=useState(24);
  const [showFilters,setShowFilters]=useState(false);
  const [brand,setBrand]=useState('');
  useEffect(()=>{storage.read(historyKey,[]).then(setPast);},[]);
  const active=!!(query.trim()||category);
  const matches=active?findProducts(shop.products,{query,category,sort,inStock:stock,brand}):[];
  const columns=width>=920?6:width>=620?4:width>=350?3:2;
  const size=Math.floor((width-28-8*(columns-1))/columns);
  const suggestions=query.trim()?[...new Set([...past,...shop.products.flatMap(p=>[p.brand,p.category])])].filter(v=>v&&v.toLowerCase().startsWith(query.trim().toLowerCase())&&v.toLowerCase()!==query.trim().toLowerCase()).slice(0,5):[];
  const brands=[...new Set(matches.map(p=>p.brand).filter(Boolean))].slice(0,12);
  function record(value){
    const term=value.trim();
    if(!term)return;
    const next=[term,...past.filter(p=>p.toLowerCase()!==term.toLowerCase())].slice(0,12);
    setPast(next);storage.write(historyKey,next).catch(()=>{});
  }
  function choose(value){setQuery(value);setLimit(24);setBrand('');record(value);}
  const chips=(items,onTap)=> <View style={s.chips}>{items.map(value=><Pressable accessibilityRole="button" key={value} onPress={()=>onTap(value)} style={s.chip}><Text>{value}</Text></Pressable>)}</View>;
  return <>
    <View style={s.search}><IconButton icon="arrow-back" label="Go back" onPress={back}/>
      <TextInput accessibilityLabel="Search products" value={query} placeholder={category||'Search groceries and brands'} placeholderTextColor={C.muted} autoFocus={!category} returnKeyType="search" onSubmitEditing={()=>record(query)} onChangeText={value=>{setQuery(value);setLimit(24);setBrand('');}} style={[s.input,isLoaded('FreshNestRegular')&&{fontFamily:'FreshNestRegular'}]}/>
      {query!==''&&<IconButton icon="close" label="Clear search" onPress={()=>{setQuery('');setBrand('');}}/>}</View>
    {!active?<>{past.length>0&&<><View style={s.shelfHead}><Heading>Recent searches</Heading><Pressable accessibilityRole="button" style={s.hit} onPress={()=>{setPast([]);storage.write(historyKey,[]).catch(()=>{});}}><Text style={s.link}>Clear history</Text></Pressable></View>{chips(past,choose)}</>}
      <Heading>Popular searches</Heading>{chips(popular,choose)}
      <Shelf title="Find something fresh" items={shop.products.filter(p=>p.stock>0)} go={go} cart={shop.cart} add={shop.change} remove={shop.change} live={shop.live}/>
    </>:<>
      {suggestions.length>0&&chips(suggestions,choose)}
      <View style={s.shelfHead}><Heading>{category||'Search results'}</Heading><Pressable accessibilityRole="button" style={s.hit} onPress={()=>setShowFilters(v=>!v)}><Text style={s.link}>Filters</Text></Pressable></View>
      {showFilters&&<>{chips(['Recommended','Price ascending','Price descending',stock?'Any stock':'In stock'],value=>{if(value.endsWith('stock'))setStock(v=>!v);else setSort({'Recommended':'featured','Price ascending':'low','Price descending':'high'}[value]);})}{chips(brand?['All brands']:brands,value=>setBrand(value==='All brands'?'':value))}</>}
      {matches.length?<View style={s.grid}>{matches.slice(0,limit).map(p=><View key={p.id} style={{width:size}}><ProductCard product={p} open={()=>{record(query);go('product',p.id);}} add={()=>shop.change(p,1)} remove={()=>shop.change(p,-1)} quantity={shop.cart[p.id]||0} live={shop.live}/></View>)}</View>:<Muted>No matching products. Try another search.</Muted>}
      {limit<matches.length&&<Pressable accessibilityRole="button" style={s.hit} onPress={()=>setLimit(n=>n+24)}><Text style={s.link}>Show more products</Text></Pressable>}
    </>}
  </>;
}
const s=StyleSheet.create({
  iconButton:{width:44,height:44,alignItems:'center',justifyContent:'center'},
  rail:{gap:9,paddingVertical:3},section:{gap:4},shelfHead:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:8},
  hit:{minHeight:44,justifyContent:'center',paddingHorizontal:3},link:{color:C.dark,fontWeight:'700',fontSize:13},tile:{width:108},
  promo:{flexDirection:'row',alignItems:'center',gap:8,minHeight:122,width:262,padding:13,borderRadius:15,borderWidth:1,borderColor:C.border},
  promoTitle:{fontSize:22,lineHeight:25,fontWeight:'800',color:C.ink},promoImage:{width:83},
  category:{width:70,gap:4},categoryLabel:{fontSize:11,lineHeight:14,color:C.ink,textAlign:'center',fontWeight:'600'},
  categoryGrid:{flexDirection:'row',flexWrap:'wrap',gap:14},search:{flexDirection:'row',alignItems:'center',borderRadius:12,backgroundColor:C.sky,borderWidth:1,borderColor:C.border},
  input:{flex:1,minWidth:0,minHeight:46,fontFamily:C.font,fontSize:15,color:C.ink},chips:{flexDirection:'row',gap:7,flexWrap:'wrap'},
  chip:{minHeight:44,justifyContent:'center',paddingHorizontal:10,borderWidth:1,borderColor:C.border,borderRadius:10,backgroundColor:C.surface},
  grid:{flexDirection:'row',flexWrap:'wrap',gap:8}
});
