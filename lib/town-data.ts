// Figures and a short description of each town, fetched ahead of time by scripts/build-town-data.mjs from the
// Russian Wikipedia (CC BY-SA 4.0) and Wikidata (CC0), so the card has them without a network.
import data from './town-data.json';
import {cityByName} from './cities.mjs';

export type TownData={title:string;url:string;about:string;population?:number;populationYear?:number;area?:number;height?:number;founded?:number;zip?:string;phone?:string};

/** The town's record, only when the place shown is that town and not a village of the same name. */
export function townData(name:string,lat:number,lon:number):(TownData&{region:string})|undefined{
 const found=(data as Record<string,TownData>)[name],city=cityByName(name);
 if(!found||!city||Math.abs(city.lat-lat)>0.15||Math.abs(city.lon-lon)>0.15)return undefined;
 // A very large area in Wikidata is the district's, not the town's. A postcode or a phone code that
 // two towns share is wrong for at least one of them, so neither shows it.
 const own=(key:'zip'|'phone')=>found[key]&&Object.values(data as Record<string,TownData>).filter(other=>other[key]===found[key]).length===1?found[key]:undefined;
 return {...found,region:city.region,area:found.area&&found.area<200?found.area:undefined,zip:own('zip'),phone:own('phone')};
}
