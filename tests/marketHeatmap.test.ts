import assert from 'node:assert/strict';
import {marketHeatmap} from '../src/features/stock-desk/ui/lib/marketHeatmap';
const overlaps=(a:any,b:any)=>Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>1e-8&&Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)>1e-8;
for(const size of [1,2,3,8,60]){
 const input=Array.from({length:size},(_,i)=>({symbol:'S'+i,volume:(i+1)*100}));
 const {cells,weighted}=marketHeatmap(input);assert.equal(weighted,true);assert.equal(cells.length,size);
 const total=input.reduce((sum,row)=>sum+row.volume,0);
 for(const cell of cells){assert.ok(cell.x>=0&&cell.y>=0&&cell.x+cell.width<100.00001&&cell.y+cell.height<100.00001);assert.ok(Math.abs(cell.width*cell.height/10000-input.find(row=>row.symbol===cell.symbol)!.volume/total)<1e-9);}
 for(let i=0;i<size;i++)for(let j=i+1;j<size;j++)assert.equal(overlaps(cells[i],cells[j]),false);
}
const incomplete=marketHeatmap([{symbol:'A',volume:0},{symbol:'B',volume:10},{symbol:'C',volume:NaN}]);assert.equal(incomplete.weighted,false);assert.ok(incomplete.cells.every(cell=>Math.abs(cell.width*cell.height-10000/3)<1e-7));assert.deepEqual(marketHeatmap([]),{cells:[],weighted:false});
console.log('Market heatmap area, overlap and incomplete-volume qualification passed.');
