import * as THREE from 'three';
import {CLOTH_INPUTS_V1} from '../../../components/nodeEngine/clothSceneInputs';
import {TACTICS_PITCH} from '../../../components/nodeEngine/soccerPitchDimensions';

/** Orientation aid: the solver's actual collider. This is a guide, never
 * counted, saved or exposed as an extra node or evidence link. */
export function clothColliderGuide(scale:number){
  const {center,radius}=CLOTH_INPUTS_V1.sphere;
  const positions:number[]=[];
  const line=(point:(angle:number)=>[number,number,number])=>{
    const steps=48;
    for(let i=0;i<steps;i++)positions.push(...point(i*2*Math.PI/steps),...point((i+1)*2*Math.PI/steps));
  };
  for(let row=1;row<=7;row++){
    const tilt=Math.PI*(row/8-.5), ring=radius*Math.cos(tilt), height=radius*Math.sin(tilt);
    line(a=>[Math.cos(a)*ring,height,Math.sin(a)*ring]);
  }
  for(let col=0;col<6;col++){
    const tilt=col*Math.PI/6;
    line(a=>[Math.cos(a)*Math.cos(tilt)*radius,Math.sin(a)*radius,Math.cos(a)*Math.sin(tilt)*radius]);
  }
  const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  const guide=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:'#7896b4',transparent:true,opacity:.35,depthWrite:false}));
  guide.name='cloth-collider-guide';
  guide.position.set(center[0]*scale,center[1]*scale,center[2]*scale);
  guide.scale.setScalar(scale);
  return guide;
}


export function tacticsPitchGuide(scale:number){
  const half=TACTICS_PITCH.sceneLength/2,wide=half*TACTICS_PITCH.width/TACTICS_PITCH.length;
  const y=-.012;
  const positions=[-half,y,-wide,half,y,-wide, half,y,-wide,half,y,wide,
    half,y,wide,-half,y,wide, -half,y,wide,-half,y,-wide, 0,y,-wide,0,y,wide];
  const radius=TACTICS_PITCH.sceneLength*9.15/TACTICS_PITCH.length;
  for(let i=0;i<48;i++){
    const a=i*Math.PI/24,b=(i+1)*Math.PI/24;
    positions.push(radius*Math.cos(a),y,radius*Math.sin(a),radius*Math.cos(b),y,radius*Math.sin(b));
  }
  const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  const guide=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:'#7292b2',transparent:true,opacity:.44,depthWrite:false}));
  guide.name='tactics-pitch-guide';
  guide.scale.setScalar(scale);
  return guide;
}
