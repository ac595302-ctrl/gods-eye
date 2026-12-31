import type React from 'react';
import { Building2, Box, CalendarDays, ChartNoAxesCombined, CircleUserRound, FileText,
  Globe2, Landmark, Lightbulb, MapPin, Network, Plane, Ship, Trophy } from 'lucide-react';
import type {EditorIcon,EditorTone} from '../../../../shared/entityEditing';

export const marks={person:CircleUserRound,building:Building2,pin:MapPin,calendar:CalendarDays,lightbulb:Lightbulb,document:FileText,
  box:Box,plane:Plane,ship:Ship,landmark:Landmark,trophy:Trophy,chart:ChartNoAxesCombined,globe:Globe2,network:Network};
export const toneColors:Record<EditorTone,string>={sky:'#8ac9ff',jade:'#69dccc',lilac:'#beacff',amber:'#ffc885',rose:'#ffaabd',slate:'#bccde1'};
export function RecordIcon({icon,tone,photo}:{icon:EditorIcon;tone:EditorTone;photo?:string|null}){
  const Mark=marks[icon]||Box;
  return <span className="ee-mark" style={{'--color':toneColors[tone]} as React.CSSProperties}>{photo?<img src={photo} alt=""/>:<Mark size={26} strokeWidth={1.65}/>}</span>;
}
