/**
 * Whether the position may be read without asking. Only a press on «Где я» (or the GPS button in the
 * route planner) may bring up the permission dialog; everything automatic asks this first.
 */
export async function locationGranted():Promise<boolean>{
 // In the Android app the WebView's Permissions API never says «granted», so the app answers itself.
 const native=(window as unknown as {CaviNative?:{hasLocation?:()=>boolean}}).CaviNative;
 if(typeof native?.hasLocation==='function'){try{return !!native.hasLocation()}catch{return false}}
 try{return (await navigator.permissions?.query({name:'geolocation'}))?.state==='granted'}catch{return false}
}
