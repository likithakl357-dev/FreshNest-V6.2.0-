import * as Location from 'expo-location';

export async function locateAddress(call,onCoordinates){
  const permission=await Location.requestForegroundPermissionsAsync();
  if(!permission.granted)throw Error('Location access was declined. You can enter the delivery PIN manually.');
  const {coords:{latitude,longitude}}=await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.Balanced});
  onCoordinates?.({latitude,longitude});
  const place=await call('/reverse-geocode?'+new URLSearchParams({lat:String(latitude),lon:String(longitude)}));
  return place;
}
