import React,{forwardRef,useImperativeHandle,useRef,useEffect} from 'react';
// Synthetic SDK facade: measures React ownership only, never Google tile/GPU latency.
const stats=()=>((window as any).globeFixtureCommits??={maps:0,markers:0,mounts:0});
export const Map3D=forwardRef(function Map3D(props:any,ref){
 stats().maps++;
 // Like the real map element, it starts at the camera the component asks for.
 const native=useRef(Object.assign(document.createElement('div'),{center:props.defaultCenter??{lat:0,lng:0,altitude:0},range:props.defaultRange??20000000,heading:props.defaultHeading??0,tilt:props.defaultTilt??0,fov:35,defaultLabelsDisabled:false}));
 (window as any).globeFixtureMap=native.current;
 // A test settles the camera as the real map does after a move.
 const latest=useRef(props);latest.current=props;(window as any).globeFixtureSteady=()=>latest.current.onSteadyChange?.({detail:{isSteady:true}});
 useImperativeHandle(ref,()=>({map3d:native.current,flyCameraTo:(options:any)=>{(window as any).satelliteFixtureCamera=options;Object.assign(native.current,options.endCamera);native.current.dispatchEvent(new Event('gmp-centerchange'));}}),[]);
 useEffect(()=>{stats().mounts++;props.onSteadyChange?.({detail:{isSteady:true}});},[]);
 return <section aria-label="Synthetic SDK globe">{props.children}</section>;
});
export function Marker3D(props:any){stats().markers++;return <button data-fixture-marker aria-label={props.title||props.label||'Synthetic marker'} onClick={props.onClick}>{props.children}</button>;}

export const CollisionBehavior={REQUIRED:'REQUIRED',REQUIRED_AND_HIDES_OPTIONAL:'REQUIRED_AND_HIDES_OPTIONAL',OPTIONAL_AND_HIDES_LOWER_PRIORITY:'OPTIONAL_AND_HIDES_LOWER_PRIORITY'};
export function APIProvider({children}:any){return <>{children}</>;}
