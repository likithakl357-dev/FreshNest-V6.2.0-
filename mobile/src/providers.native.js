import { NativeModules, TurboModuleRegistry } from 'react-native';

export const nativeGoogleAvailable=()=>Boolean(TurboModuleRegistry.get('RNGoogleSignin')||NativeModules.RNGoogleSignin);
export const nativePaymentAvailable=()=>Boolean(NativeModules.RNRazorpayCheckout);
export async function googleCredential(clientId){
  const {GoogleSignin}=await import('@react-native-google-signin/google-signin');
  GoogleSignin.configure({webClientId:clientId,iosClientId:process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID});
  const {Platform}=await import('react-native');
  if(Platform.OS==='android')await GoogleSignin.hasPlayServices({showPlayServicesUpdateDialog:true});
  const result=await GoogleSignin.signIn();
  const credential=result?.data?.idToken??result?.idToken;
  if(result?.type==='cancelled')throw Error('Google sign-in was cancelled.');
  if(!credential)throw Error('Google sign-in did not return a credential.');
  return credential;
}
export async function openPayment(options){
  const {default:checkout}=await import('react-native-razorpay');
  return checkout.open(options);
}
