/** Cavi Maps' own icons for the four sections: drawn in outline, filled solid for the open section.
    Details inside a filled shape take the colour behind it (--nav-hole). */
import type {ReactNode} from 'react';

type Props={active?:boolean;size?:number};
function Icon({size=24,children}:{size?:number;children:ReactNode}){
 return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>;
}
export function SearchIcon({active,size}:Props){return <Icon size={size}>
 <circle cx="10.5" cy="10.5" r="6.5" fill={active?'currentColor':'none'}/>
 <path d="m15.5 15.5 5 5" strokeWidth="2.8"/>
 {active&&<circle cx="10.5" cy="10.5" r="2.4" fill="var(--nav-hole,#fff)" stroke="none"/>}
</Icon>}
export function RouteIcon({active,size}:Props){return <Icon size={size}>
 <circle cx="5.5" cy="18.5" r="2.7" fill={active?'currentColor':'none'}/>
 <path d="M8.2 18.5H15a3.2 3.2 0 0 0 0-6.4H9a3.1 3.1 0 0 1 0-6.2h3"/>
 <path d="M18 10.8s-3.3-3-3.3-5.2a3.3 3.3 0 0 1 6.6 0c0 2.2-3.3 5.2-3.3 5.2Z" fill={active?'currentColor':'none'}/>
 <circle cx="18" cy="5.6" r="1.1" fill={active?'var(--nav-hole,#fff)':'currentColor'} stroke="none"/>
</Icon>}
export function NavigatorIcon({active,size}:Props){return <Icon size={size}>
 <path d="M12 2.8 19.6 20.2c.3.7-.4 1.3-1.1 1L12 17.8l-6.5 3.4c-.7.3-1.4-.3-1.1-1Z" fill={active?'currentColor':'none'}/>
</Icon>}
export function ProfileIcon({active,size}:Props){return <Icon size={size}>
 <circle cx="12" cy="7.8" r="4.3" fill={active?'currentColor':'none'}/>
 <path d="M4.2 20.8c.6-4 3.8-6.2 7.8-6.2s7.2 2.2 7.8 6.2Z" fill={active?'currentColor':'none'}/>
</Icon>}
