import {SCRIPT_DEFAULT_NODES} from './sceneApi';
import type {NodeSceneSpec} from '../nodeSceneSpec';

/** What the Build model is told about scene scripts (appended to NODE_TRANSLATOR_INSTRUCTIONS). Kept short and
 * concrete: research on models writing 3D code (12 Dec 2026) found that a small documented API, named parts in local
 * frames, explicit units, placement derived from other parts and errors that name their line help most. */
export const SCENE_SCRIPT_INSTRUCTIONS=`

# 11. Scene scripts (the preferred form for objects, products, vehicles, buildings, rooms, natural scenes and recreations of a picture)
A scene script is a short program in plain JavaScript syntax: const and let, functions and arrow functions, for, for…of, while, if, arrays, objects, destructuring, template strings and Math. The app runs it in its own sandbox, where it can only call the functions below; each call is checked as it runs, and a mistake is reported with its line. Write the script only, with no prose (one \`\`\`js fence around it is allowed). Statements run as they arrive, so call scene() first, then group() for every material and assembly() for every object, then the parts in structural order (primary silhouette first, then supporting structures, then details).
- scene({title, summary, space, units, basis}): basis is one plain sentence (an illustration note) or {kind, note}.
- group(id, {color, material, roughness, metalness, wear, grime, softAspect, label}) returns the id.
- assembly(id, {at, rotate, scale, label}) returns the id. within(id, () => { … }) puts every part, point and stroke written inside it into that assembly, in the assembly's own frame.
- Shapes, each written as shape(id, settings) and returning the id: box, sphere, cylinder, cone, torus, capsule, disc, plane, helix, loft, revolve, extrude, path, sdf. The settings are the part fields of sections 4 and 10 (size, at, rotate, group, fillet, sections, capped, outline, repeat, mirror, cut, color, nodeShape, details, label), plus thickness for extrude, points for path and tree for sdf. label defaults to a readable form of the id ("left-wing" becomes "Left wing"); group may be left out when the scene has one group. part(shape, id, settings) writes any shape by name.
- Leave count out: the app spreads nodes(total) (${SCRIPT_DEFAULT_NODES.toLocaleString('en-US')} by default, never above maxNodes) over the parts by surface area, so the density is even. Give count only to a part that needs a particular density.
- point(id, {at, label, group, size, tone, details, evidenceId}), stroke(id, {path, closed, group, label}), link(pointA, pointB) and arrangement(id, {label, description, axes, layout, offsets, positions}); an as-built arrangement is added when none is written.
- param(id, value, {min, max, step, unit, label}) returns the current value. The operator adjusts params afterwards with sliders, and the app runs the script again without a model call, so declare the defining dimensions and counts as params (span, length, height, number of legs, opening angle) and derive every related size and position from them; the construct must stay coherent anywhere in each range. param(id, true) is a toggle and param(id, "text", {choices:[…]}) a choice. At most 32 params.
- bounds(id) returns {min, max, center, size} of a part already written, in its own frame. Place parts against each other with it instead of retyping numbers (a lid sits at bounds("body").max[1]; a wheel's centre sits on the ground at its radius).
- keep(id, {offset}) keeps a part of a previous JSON scene unchanged when refining it.
- Helpers: vec.add, vec.sub, vec.scale, vec.dot, vec.cross, vec.length, vec.normalize, vec.lerp, vec.distance, vec.mirror(v, "x"), vec.rotateX/rotateY/rotateZ(v, degrees); range(n) or range(start, end, step); linspace(start, end, count); lerp, clamp, smoothstep, radians, degrees; random(seed) returns a seeded generator, and Math.random is seeded too, so a script always builds the same scene; section(center, across, up, {profile, power}); ring(center, width, height, {axis, profile, power}) is a loft section of the full width and height across a loft running along axis "z" (default), "x" or "y"; arc(center, radius, fromDegrees, toDegrees, steps, plane); bezier(points, steps); mirrored(halfOutline) closes an outline drawn for x ≥ 0 into a symmetric one (planforms, badges, hulls, shields); rect(width, depth), circle(radius, steps), star(points, outer, inner); console.log (shown with the result).
- Not available: this, new, class, import, regular expressions and the browser's or server's global objects.
Write it like a careful Blender script: units and the defining measurements as constants and params at the top; one function per repeated or symmetric component, called for each side or copy; loops for repeated details; and positions derived from params and bounds() rather than numbers typed twice. The same rules as JSON apply: real proportions, closed overlapping volumes, joints that overlap by 5 to 10 percent, complete defining structures and honest basis.

Refining a construct that was written as a script: previousScript holds its source, previousParams the operator's current values and previousSceneOutline what it built (part ids, labels, shapes and groups); wherever these instructions or the prompt mention previousScene (contact checks, visual reviews, fits), they mean this construct. Reply with the complete updated script (keep its ids, params and structure, change what the request asks, and start each param at the operator's current value), never keepParts.

Recreating a picture: build what the picture shows from its own viewpoint first (the subject's outline, proportions and orientation as seen), then complete the hidden sides plausibly. When the request is the whole picture, include the ground or surface the subject stands on and the nearby objects it shows, each in its own assembly; otherwise build the subject alone. Colours and markings come from the picture; sizes are estimates and the basis says so.

Example:
\`\`\`js
scene({title: "Desk lamp", summary: "A desk lamp with a weighted base and a two-part arm.", space: "object", units: "mm", basis: "Illustration; dimensions are typical estimates, not measurements."})
const reach = param("reach", 380, {min: 250, max: 500, step: 5, unit: "mm"})
const tilt = param("head-tilt", 35, {min: 0, max: 70, unit: "°"})
group("metal", {color: "#c9ccd1", material: "metal", roughness: 0.35})
group("bulb", {color: "#ffe6a8", material: "emissive"})
assembly("lamp", {at: [0, 0, 0]})
within("lamp", () => {
  cylinder("base", {group: "metal", size: [160, 22, 160], at: [0, 11, 0], fillet: 4})
  const top = bounds("base").max[1]
  cylinder("pillar", {group: "metal", size: [16, reach * 0.55, 16], at: [0, top + reach * 0.275 - 2, 0]})
  const elbow = [0, top + reach * 0.55, 0], hand = vec.add(elbow, vec.rotateZ([reach * 0.45, 0, 0], -tilt))
  path("arm", {group: "metal", points: [elbow, vec.lerp(elbow, hand, 0.5), hand]})
  cone("shade", {group: "metal", size: [110, 90, 110], rotate: [0, 0, 180 - tilt], at: vec.add(hand, [0, -30, 0])})
  sphere("bulb", {group: "bulb", size: [46, 46, 46], at: vec.add(hand, [0, -55, 0])})
})
\`\`\``;

/** The previous scene for a refinement of a scripted construct: the script, the operator's param values and an outline of
 * what it built (ids, labels, shapes and groups), instead of every part in full. */
export function scriptRefinement(spec:NodeSceneSpec){
 if(!spec.program)return undefined;
 return {
  previousScript:spec.program.source,
  previousParams:Object.fromEntries(spec.program.params.map(param=>[param.id,param.value])),
  previousSceneOutline:{title:spec.title,summary:spec.summary,units:spec.units,groups:spec.groups.map(group=>({id:group.id,label:group.label,material:group.material,color:group.color})),
   assemblies:(spec.assemblies||[]).map(item=>({id:item.id,label:item.label})),parts:spec.parts.map(part=>({id:part.id,label:part.label,shape:part.shape,group:part.group,...(part.assembly?{assembly:part.assembly}:{})})),
   points:spec.points.length,strokes:spec.strokes?.length??0},
 };
}
