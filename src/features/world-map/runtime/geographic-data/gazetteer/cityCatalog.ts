import cities from './cities.json' with {type:'json'};

// A JS module keeps browser/Vite and native Node JSON import attributes compatible.
export { default as cityParents } from './cityParents.json' with { type: 'json' };
export default cities;
