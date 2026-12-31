// Lens opened with pictures another feature sent together (synthetic fixture, 3 Dec 2026). Server answers are stubbed by
// the spec; global styles match App.tsx (index.css, glass.css, loadingSkeleton.css).
import {createRoot} from 'react-dom/client';
import Lens from '../../../src/features/lens/ui';
import './appStyles';
const pictures=[1,2,3].map(index=>({imageUrl:`https://images.example.test/flood-${index}.jpg`,title:'Flood in the valley'}));
createRoot(document.getElementById('root')!).render(<div style={{height:'100vh'}}><Lens launchData={{pictures,title:'Flood in the valley'}}/></div>);
