import React from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text as NativeText, TextInput, View } from 'react-native';
import { isLoaded } from 'expo-font';
import { photos } from './catalogue';
import { rupees,sellPrice } from './domain.mjs';
import { unitPrice } from './shopping.mjs';

export const C={ink:'#202522',muted:'#5b665e',green:'#2e7d32',dark:'#216543',cart:'#2e7d32',cartWash:'#eaf5ec',washed:'#eaf5ec',surface:'#fff',paper:'#f5f7f5',border:'#e4e9e5',bad:'#b52525',sky:'#edf3ee',lavender:'#f1eef6',peach:'#f5eeea',font:Platform.select({android:'sans-serif',ios:'System',default:'Arial, sans-serif'})};
export function Text({style,...props}){
  const weight=StyleSheet.flatten(style)?.fontWeight;
  const family=weight==='bold'||Number(weight)>=700?'FreshNestBold':Number(weight)>=500?'FreshNestSemibold':'FreshNestRegular';
  const font=isLoaded(family)?{fontFamily:family,fontWeight:'normal'}:{fontFamily:C.font};
  return <NativeText {...props} style={[{color:C.ink},style,font]}/>;
}
export const styles=StyleSheet.create({
  root:{flex:1,backgroundColor:C.paper}, text:{color:C.ink}, muted:{color:C.muted,fontSize:14,lineHeight:21},
  title:{fontSize:32,lineHeight:37,letterSpacing:-1,fontWeight:'800',color:C.ink},
  heading:{fontSize:18,lineHeight:23,letterSpacing:-.3,fontWeight:'800',color:C.ink},
  label:{fontSize:13,fontWeight:'700',color:C.ink},panel:{padding:13,borderRadius:14,borderWidth:1,borderColor:C.border,backgroundColor:C.surface,gap:9},
  row:{flexDirection:'row',alignItems:'center',gap:10,flexWrap:'wrap'},spread:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  input:{borderWidth:1,borderColor:C.border,borderRadius:10,paddingHorizontal:12,minHeight:44,color:C.ink,backgroundColor:'#fff',fontFamily:C.font},
  button:{minHeight:44,paddingVertical:11,paddingHorizontal:15,alignItems:'center',justifyContent:'center',borderRadius:11,backgroundColor:C.dark,borderWidth:1,borderColor:C.dark},
  buttonSoft:{backgroundColor:C.sky,borderColor:C.border}, buttonText:{fontWeight:'700',color:'#fff',textAlign:'center',fontSize:13},
  error:{color:C.bad,backgroundColor:'#fff1f0',padding:11,borderRadius:10}, notice:{color:C.dark,backgroundColor:C.washed,padding:11,borderRadius:10},
  image:{width:'100%',height:'100%'}, card:{flex:1,backgroundColor:'#fff',borderRadius:11,borderWidth:1,borderColor:C.border,padding:5,gap:4,minWidth:0},
  media:{height:120,backgroundColor:C.paper,borderRadius:11,padding:6,overflow:'hidden'},
});
export function Button({label,onPress,soft=false,disabled=false,busy=false,style}){
  return <Pressable accessibilityRole="button" accessibilityState={{disabled:disabled||busy,busy}} onPress={onPress} disabled={disabled||busy}
    style={({pressed})=>[styles.button,soft&&styles.buttonSoft,(pressed||disabled)&&{opacity:.62},style]}>
    {busy?<ActivityIndicator color={soft?C.dark:'#fff'}/>:<Text style={[styles.buttonText,soft&&{color:C.dark}]}>{label}</Text>}
  </Pressable>;
}
export function Field({label,...props}){
  return <View style={{gap:5}}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} placeholderTextColor={C.muted} {...props} style={[styles.input,props.style,isLoaded('FreshNestRegular')&&{fontFamily:'FreshNestRegular'}]}/></View>;
}
export const Heading=({children})=><Text accessibilityRole="header" style={styles.heading}>{children}</Text>;
export const Muted=({children})=><Text style={styles.muted}>{children}</Text>;
export const ErrorMessage=({message})=>message?<Text accessibilityRole="alert" style={styles.error}>{message}</Text>:null;
export const Panel=({children,style})=><View style={[styles.panel,style]}>{children}</View>;
export function Photo({product,style}){
  const source=photos[product.id] || (/^https:\/\//i.test(product.image?.url||'')?{uri:product.image.url}:null);
  return <View style={[styles.media,style]}>{source?<Image source={source} resizeMode="contain" accessibilityLabel={product.name} style={styles.image}/>:<Text style={{textAlign:'center',fontSize:38}}>{product.emoji||'🛒'}</Text>}</View>;
}
export function ProductCard({product,open,add,remove,quantity,live,badge}){
  const price=unitPrice(sellPrice(product),product.unit);
  return <View style={styles.card}>
    <Pressable accessibilityRole="button" accessibilityLabel={'View '+product.name} onPress={open} style={{gap:6,flex:1}}>
      <Photo product={product} style={{height:undefined,aspectRatio:1,backgroundColor:C.paper,padding:4}}/>
      {!!badge&&<Text style={{fontSize:10,color:C.green,fontWeight:'700'}}>{badge}</Text>}
      <Text numberOfLines={2} style={[styles.label,{fontSize:12,minHeight:32,lineHeight:16}]}>{product.name}</Text>
      <Text numberOfLines={1} style={{fontSize:11,color:C.muted}}>{product.unit}</Text>
    </Pressable>
    <View style={{flexDirection:'row',gap:4,flexWrap:'wrap'}}><Text style={styles.label}>{rupees(sellPrice(product))}</Text>{product.discount>0&&<Text style={{fontSize:11,color:C.muted,textDecorationLine:'line-through'}}>{rupees(product.price)}</Text>}</View>
    {price&&<Text style={{fontSize:10,color:C.muted}}>₹{price.price.toFixed(2)} / {price.unit}</Text>}
    {live&&(product.stock>0||quantity>0)?<View style={{flexDirection:'row',gap:3,alignItems:'center'}}>
      {quantity>0&&remove&&<Pressable accessibilityRole="button" accessibilityLabel={'Remove one '+product.name} onPress={remove} style={{flex:1,minHeight:44,justifyContent:'center',alignItems:'center',backgroundColor:C.cartWash,borderRadius:8}}><Text style={{color:C.cart,fontWeight:'800'}}>−</Text></Pressable>}
      <Pressable accessibilityRole="button" accessibilityLabel={'Add '+product.name} disabled={quantity>=Math.min(20,product.stock)} onPress={add} style={{flex:1,minHeight:44,justifyContent:'center',alignItems:'center',backgroundColor:C.cartWash,borderRadius:8}}><Text style={{color:C.cart,fontWeight:'800',fontSize:12}}>{quantity?'+'+' '+quantity:'Add +'}</Text></Pressable>
    </View>:<Muted>{live?'Sold out':'Catalogue'}</Muted>}
  </View>;
}
export function Empty({title,detail,action}){
  return <Panel><Heading>{title}</Heading><Muted>{detail}</Muted>{action}</Panel>;
}
