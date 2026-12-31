import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SportsDetailModal } from '../../../src/features/global-feed/ui/sports';
import './appStyles';
function Fixture() {
  const [open,setOpen] = useState(true);
  return <div className="sports-command-shell" style={{ margin:30,height:'calc(100dvh - 60px)',maxWidth:1000 }}>
    {open ? <SportsDetailModal match={{ id:'fixture',name:'Fixture game',status:'FINAL',statusDetail:'Final',venue:'Fixture stadium',league:'NFL',home:{id:'home',name:'Home team',score:'27'},away:{id:'away',name:'Away team',score:'24'} }} onClose={() => setOpen(false)}/> : <p>Game closed</p>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
