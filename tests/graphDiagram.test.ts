import assert from 'node:assert/strict';
import {graphDiagram} from '../src/shared/graphDiagram';
const nodes=Array.from({length:60},(_,i)=>({objectId:'node-'+i}));
const edge=(a:number,b:number)=>({sourceObjectId:nodes[a].objectId,targetObjectId:nodes[b].objectId});
for(const n of [1,2,3,4,5,6,7,8,9,10,11,12]){
  const links=Array.from({length:n-1},(_,i)=>edge(i,i+1));
  const chart=graphDiagram(nodes.slice(0,n),links);
  assert.ok(chart,'chain of '+n);
  assert.equal(chart.routes.length,links.length);
  for(const p of [...chart.nodes,...chart.routes.map(r=>r.label)]){
    assert.ok(p.x>=24&&p.x<chart.width-24&&p.y>=24&&p.y<chart.height-24);
  }
}
const skipped=graphDiagram(nodes.slice(0,4),[edge(0,1),edge(2,1),edge(1,3)])!;
assert.ok(skipped&&skipped.routes.length===3);
for(const [i,p] of skipped.nodes.entries())if(i!==1&&i!==3){
  const [ax,ay,cx,cy,bx,by]=skipped.routes[2].path.split(' ').filter(n=>Number.isFinite(Number(n))).map(Number);
  for(let j=0;j<=500;j++){
    const t=j/500,u=1-t;
    assert.ok(Math.hypot(u*u*ax+2*u*t*cx+t*t*bx-p.x,u*u*ay+2*u*t*cy+t*t*by-p.y)>28);
  }
}
const double=graphDiagram(nodes.slice(0,3),[edge(0,1),edge(1,0)])!;
assert.ok(double&&double.routes[0].label.y!==double.routes[1].label.y);
assert.equal(graphDiagram(nodes.slice(0,4),[edge(0,1),edge(1,0),edge(0,1),edge(0,1)]),undefined);
assert.equal(graphDiagram(nodes.slice(0,3),[edge(0,0)]),undefined);
assert.equal(graphDiagram(nodes,[]),undefined);
