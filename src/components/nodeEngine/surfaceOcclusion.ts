/** Cheap ambient occlusion for sampled surfaces (Smooth quality). A surface point is darker when
 * other samples sit in front of it (the hemisphere its normal faces): creases between fingers, the
 * inside of a ring, the underside of a wing. One spatial-hash pass over the points of one build, no
 * GPU work and no per-frame cost. Returns a light factor per point: 1 = open, down to 1 - maxDarken. */
export function surfaceOcclusion(positions: ArrayLike<number>, normals: ArrayLike<number>, start: number, end: number, spacing: number, maxDarken = 0.55): Float32Array {
  const job = occlusionJob(positions, normals, start, end, spacing, maxDarken);
  while (!job.step(Infinity));
  return job.result;
}

/** The same pass, sliced so a renderer can spread it over frames: step(ms) returns true when done.
 * Besides occlusion it smooths shading across neighbouring surface discs: each normal and each
 * occlusion value is averaged (Gaussian, ~1.5 spacings) with neighbours that face the same way, so
 * adjacent discs shade alike and their edges stop showing. Creases are kept: a neighbour turned
 * more than ~60 degrees away never contributes. `normals` holds the smoothed normals at the end,
 * `curvature` the per-sample mean curvature (1/units; positive where the surface bulges outward) and
 * `shape` the per-sample shape operator in world space (xx,yy,zz,xy,xz,yz), which also knows that a
 * tube curves around its girth but not along its length. */
export function occlusionJob(positions: ArrayLike<number>, normals: ArrayLike<number>, start: number, end: number, spacing: number, maxDarken = 0.55, partOf?: ArrayLike<number>, surfaceOf?: ArrayLike<number>) {
  const count = Math.max(0, end - start), result = new Float32Array(count).fill(1), smoothed = new Float32Array(count * 3), curvature = new Float32Array(count), shape = new Float32Array(count * 6);
  for (let i = 0; i < count * 3; i++) smoothed[i] = normals[start * 3 + i];
  if (count < 8 || !(spacing > 0) || !Number.isFinite(spacing)) return { result, normals: smoothed, curvature, shape, step: () => true };
  const radius = spacing * 3, radius2 = radius * radius, cell = radius;
  const blend = spacing * 1.5, blend2 = blend * blend, falloff = 1 / (2 * (spacing * 0.75) ** 2);
  // The curvature fit looks wider than the blend (fewer, noisier neighbours make facets; 3 spacings is the
  // neighbour search radius, so it costs nothing extra), within one part only:
  // a neck buried in a body must not bend the body's shading.
  const fit = spacing * 3, fit2 = fit * fit, fitFalloff = 1 / (2 * (spacing * 1.6) ** 2);
  const samePart = (i: number, j: number) => !partOf || partOf[i - start] === partOf[j - start];
  // `surfaceOf` joins parts that form one continuous surface (the skin parts of one figure: head, jaw, chin, neck).
  // Shading is smoothed across them, and a like-facing sample of a joined part is the same skin, not something in
  // front of it: counted as an occluder, the 5-10 percent overlap between joined volumes left a dark line along every
  // join (owner, 25 Nov 2026: blotchy skin, a line across the chin). Without it each part is its own surface.
  const sameSurface = (i: number, j: number) => surfaceOf ? surfaceOf[i - start] === surfaceOf[j - start] : samePart(i, j);
  // Numeric cell keys (a spatial hash), much cheaper than string keys at 100k+ samples. Collisions
  // only add candidates, which the distance test rejects.
  const hash = (x: number, y: number, z: number) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) | 0;
  const grid = new Map<number, number[]>();
  for (let i = start; i < end; i++) {
    const k = hash(Math.floor(positions[i * 3] / cell), Math.floor(positions[i * 3 + 1] / cell), Math.floor(positions[i * 3 + 2] / cell));
    const bucket = grid.get(k); if (bucket) bucket.push(i); else grid.set(k, [i]);
  }
  // Visits every sample within `radius` of i, from the 27 surrounding cells.
  const near = (i: number, visit: (j: number, ox: number, oy: number, oz: number, d2: number) => void) => {
    const px = positions[i * 3], py = positions[i * 3 + 1], pz = positions[i * 3 + 2];
    const cx = Math.floor(px / cell), cy = Math.floor(py / cell), cz = Math.floor(pz / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const bucket = grid.get(hash(cx + dx, cy + dy, cz + dz)); if (!bucket) continue;
      for (const j of bucket) {
        if (j === i) continue;
        const ox = positions[j * 3] - px, oy = positions[j * 3 + 1] - py, oz = positions[j * 3 + 2] - pz;
        const d2 = ox * ox + oy * oy + oz * oz; if (d2 > radius2 || d2 < 1e-12) continue;
        visit(j, ox, oy, oz, d2);
      }
    }
  };
  // A flat open surface has neighbours in its own plane, not in front, so it stays near 1. About a
  // dozen samples clearly in front marks a deep crease.
  const deep = 7, raw = new Float32Array(count).fill(1);
  let phase = 0, next = start;
  const step = (budgetMs: number) => {
    const until = performance.now() + budgetMs;
    for (; phase < 2; phase++, next = start) for (let i = next; i < end; i++) {
      if ((i & 1023) === 0 && i !== next && performance.now() > until) { next = i; return false; }
      const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
      if (nx * nx + ny * ny + nz * nz < 0.01) continue;
      if (phase === 0) {
        // Occlusion count, and the Gaussian-weighted normal of like-facing neighbours.
        // Curvature: how fast the normal turns per unit of distance along the surface (1/R on a sphere
        // of radius R; negative where the surface is hollow). Used to bend the normal across each disc.
        let front = 0, sx = nx, sy = ny, sz = nz, bend = 0, bendWeight = 0;
        // Shape operator fit in the tangent plane: dn ~ S o, least squares over like-facing neighbours.
        const ax = Math.abs(nx) < .9 ? 1 : 0, ay = ax ? 0 : 1; let t1x = ay * nz - 0 * ny, t1y = 0 * nx - ax * nz, t1z = ax * ny - ay * nx; const t1l = Math.hypot(t1x, t1y, t1z) || 1; t1x /= t1l; t1y /= t1l; t1z /= t1l;
        const t2x = ny * t1z - nz * t1y, t2y = nz * t1x - nx * t1z, t2z = nx * t1y - ny * t1x;
        let a11 = 0, a12 = 0, a22 = 0, b11 = 0, b12 = 0, b21 = 0, b22 = 0;
        near(i, (j, ox, oy, oz, d2) => {
          const mx = normals[j * 3], my = normals[j * 3 + 1], mz = normals[j * 3 + 2], alike = mx * nx + my * ny + mz * nz >= 0.5;
          if (ox * nx + oy * ny + oz * nz > 0.55 * Math.sqrt(d2) && !(alike && !samePart(i, j) && sameSurface(i, j))) front++;
          if (d2 > fit2 || !sameSurface(i, j) || !alike) return;
          if (d2 <= blend2) { const w = Math.exp(-d2 * falloff); sx += mx * w; sy += my * w; sz += mz * w; bend += w * ((mx - nx) * ox + (my - ny) * oy + (mz - nz) * oz) / d2; bendWeight += w; }
          const w = Math.exp(-d2 * fitFalloff);
          const u = ox * t1x + oy * t1y + oz * t1z, v = ox * t2x + oy * t2y + oz * t2z, du = (mx - nx) * t1x + (my - ny) * t1y + (mz - nz) * t1z, dv = (mx - nx) * t2x + (my - ny) * t2y + (mz - nz) * t2z;
          a11 += w * u * u; a12 += w * u * v; a22 += w * v * v; b11 += w * du * u; b12 += w * du * v; b21 += w * dv * u; b22 += w * dv * v;
        });
        { // S = B A^-1, symmetrised, then lifted to world space: W = T S T^T (stored xx,yy,zz,xy,xz,yz).
          const det = a11 * a22 - a12 * a12, at = (i - start) * 6;
          if (det > 1e-12 * (a11 + a22) * (a11 + a22) && a11 + a22 > 0) {
            const i11 = a22 / det, i12 = -a12 / det, i22 = a11 / det;
            const s11 = b11 * i11 + b12 * i12, s12r = b11 * i12 + b12 * i22, s21 = b21 * i11 + b22 * i12, s22 = b21 * i12 + b22 * i22, s12 = (s12r + s21) / 2;
            const w = (a1: number, a2: number, b1: number, b2: number) => s11 * a1 * b1 + s12 * (a1 * b2 + a2 * b1) + s22 * a2 * b2;
            shape[at] = w(t1x, t2x, t1x, t2x); shape[at + 1] = w(t1y, t2y, t1y, t2y); shape[at + 2] = w(t1z, t2z, t1z, t2z);
            shape[at + 3] = w(t1x, t2x, t1y, t2y); shape[at + 4] = w(t1x, t2x, t1z, t2z); shape[at + 5] = w(t1y, t2y, t1z, t2z);
          }
        }
        curvature[i - start] = bendWeight ? bend / bendWeight : 0;
        raw[i - start] = 1 - maxDarken * Math.min(1, front / deep);
        const length = Math.hypot(sx, sy, sz) || 1, at = (i - start) * 3;
        smoothed[at] = sx / length; smoothed[at + 1] = sy / length; smoothed[at + 2] = sz / length;
      } else {
        // Occlusion averaged the same way, so crease shading fades in rather than speckling.
        let total = raw[i - start], weight = 1;
        near(i, (j, _ox, _oy, _oz, d2) => {
          if (d2 > blend2 || !sameSurface(i, j) || normals[j * 3] * nx + normals[j * 3 + 1] * ny + normals[j * 3 + 2] * nz < 0.5) return;
          const w = Math.exp(-d2 * falloff); total += raw[j - start] * w; weight += w;
        });
        result[i - start] = total / weight;
      }
    }
    return true;
  };
  return { result, normals: smoothed, curvature, shape, step };
}
