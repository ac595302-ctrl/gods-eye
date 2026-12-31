import type * as THREE from 'three';

/** A minimal binary glTF 2.0 writer for exported constructs: one mesh per part (positions, normals, indices),
 * one PBR material per colour, world transforms baked in. Written here instead of three's GLTFExporter, which
 * pulls many unrelated core classes (animation, textures) into the shared three.js chunk. */
export function writeGlb(root:THREE.Object3D):ArrayBuffer{
 const chunks:Uint8Array[]=[],views:object[]=[],accessors:object[]=[],meshes:object[]=[],nodes:object[]=[],materials:object[]=[],materialIndex=new Map<string,number>();
 let offset=0;
 const push=(data:Float32Array|Uint32Array,target:number)=>{const bytes=new Uint8Array(data.buffer,data.byteOffset,data.byteLength),pad=(4-bytes.byteLength%4)%4;chunks.push(bytes);if(pad)chunks.push(new Uint8Array(pad));views.push({buffer:0,byteOffset:offset,byteLength:bytes.byteLength,target});offset+=bytes.byteLength+pad;return views.length-1;};
 root.updateMatrixWorld(true);
 root.traverse(node=>{
  const mesh=node as THREE.Mesh;if(!(mesh as {isMesh?:boolean}).isMesh)return;
  const geometry=mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);geometry.computeVertexNormals();
  const position=new Float32Array(geometry.getAttribute('position').array),normal=new Float32Array(geometry.getAttribute('normal').array);
  const index=geometry.index?Uint32Array.from(geometry.index.array):Uint32Array.from({length:position.length/3},(_,i)=>i);
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<position.length;i+=3)for(let a=0;a<3;a++){min[a]=Math.min(min[a],position[i+a]);max[a]=Math.max(max[a],position[i+a]);}
  const p=accessors.push({bufferView:push(position,34962),componentType:5126,count:position.length/3,type:'VEC3',min,max})-1;
  const n=accessors.push({bufferView:push(normal,34962),componentType:5126,count:normal.length/3,type:'VEC3'})-1;
  const i=accessors.push({bufferView:push(index,34963),componentType:5125,count:index.length,type:'SCALAR'})-1;
  const colour=(mesh.material as THREE.MeshStandardMaterial).color;const key=colour?colour.getHexString():'b9c2cc';
  if(!materialIndex.has(key)){const c=colour?[colour.r,colour.g,colour.b]:[.73,.76,.8];materialIndex.set(key,materials.push({pbrMetallicRoughness:{baseColorFactor:[...c,1],metallicFactor:.1,roughnessFactor:.6}})-1);}
  meshes.push({name:mesh.name,primitives:[{attributes:{POSITION:p,NORMAL:n},indices:i,material:materialIndex.get(key)}]});
  nodes.push({name:mesh.name,mesh:meshes.length-1});geometry.dispose();
 });
 const json={asset:{version:'2.0',generator:"God's Eye node engine"},scene:0,scenes:[{name:root.name,nodes:nodes.map((_,k)=>k)}],nodes,meshes,materials,accessors,bufferViews:views,buffers:[{byteLength:offset}]};
 const text=new TextEncoder().encode(JSON.stringify(json)),jsonPad=(4-text.byteLength%4)%4,jsonLength=text.byteLength+jsonPad;
 const out=new Uint8Array(12+8+jsonLength+8+offset),view=new DataView(out.buffer);
 view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true);view.setUint32(8,out.byteLength,true);
 view.setUint32(12,jsonLength,true);view.setUint32(16,0x4e4f534a,true);out.set(text,20);out.fill(0x20,20+text.byteLength,20+jsonLength);
 view.setUint32(20+jsonLength,offset,true);view.setUint32(24+jsonLength,0x004e4942,true);
 let at=28+jsonLength;for(const chunk of chunks){out.set(chunk,at);at+=chunk.byteLength;}
 return out.buffer;
}
