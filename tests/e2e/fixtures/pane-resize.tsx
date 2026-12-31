import React, {useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {useAskFeedResize} from '../../../src/features/global-feed/hooks/useAskFeedResize';
const metrics=(window as any).resizeFixture={renders:0};
function Pane(){
  metrics.renders++;
  const [width,setWidth]=useState(440),[open,setOpen]=useState(true),[active,setActive]=useState(false);
  const ref=useRef<HTMLDivElement|null>(null);
  const resize=useAskFeedResize({pane:ref,width,open,onWidth:setWidth,onActive:setActive});
  return <><button onClick={()=>setOpen(value=>!value)}>Toggle pane</button><output>{width}</output><div role="separator" aria-label="Resize pane" onPointerDown={resize}>Resize</div><div ref={ref} data-testid="pane" data-open={open} data-resizing={active} style={{'--ask-feed-width':`${width}px`} as React.CSSProperties}/></>;
}
function Fixture(){const [mounted,setMounted]=useState(true);return <><button onClick={()=>setMounted(false)}>Unmount pane</button>{mounted&&<Pane/>}</>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
