import { lazy, Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import { Map } from 'lucide-react';
import type { NoticeLayer } from '../../contracts/restrictions';

const Atlas=lazy(()=>import('./NoticeAtlas'));

export function NoticeLauncher({layer='airRestrictions',selected,short}: {
  layer?:NoticeLayer; selected?:string; short?:boolean;
}) {
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className="ge-btn ge-btn-small" aria-haspopup="dialog" onClick={()=>setOpen(true)}>
      <Map size={14}/>{short?'Compare air and sea':'Open notice map'}
    </button>
    {open && createPortal(<Suspense fallback={<div role="status" className="fixed inset-x-0 top-8 text-center">Opening notice map…</div>}>
      <Atlas initial={layer} selected={selected} close={()=>setOpen(false)}/>
    </Suspense>,document.body)}
  </>;
}
