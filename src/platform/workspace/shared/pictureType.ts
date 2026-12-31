/** The real picture format from the bytes. The name and the sender's type are not trusted. */
export function pictureType(bytes:Buffer):string|null{
 const at=(start:number,text:string)=>bytes.toString('latin1',start,start+text.length)===text;
 if(bytes[0]===0xff&&bytes[1]===0xd8)return 'image/jpeg';
 if(at(1,'PNG'))return 'image/png';
 if(at(0,'RIFF')&&at(8,'WEBP'))return 'image/webp';
 if(at(0,'GIF8'))return 'image/gif';
 if(at(0,'BM'))return 'image/bmp';
 if(at(0,'II*\0')||at(0,'MM\0*'))return 'image/tiff';
 if(at(4,'ftyp')){const brand=bytes.toString('latin1',8,12);if(/^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(brand))return 'image/heic';if(/^avi[fs]$/.test(brand))return 'image/avif';}
 return null;
}
