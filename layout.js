// Локальная ось Y в Blender соответствует −Z в Three.js.
export function footprint(item, pose, margin = 0) {
  const [a, b] = item.bbox_local_m;
  const u = (a[0] + b[0]) / 2, v = -(a[1] + b[1]) / 2;
  const c = Math.cos(pose.rotation), s = Math.sin(pose.rotation);
  return {
    x: pose.x + u * c + v * s, z: pose.z - u * s + v * c, c, s,
    w: (b[0] - a[0]) / 2 + margin, d: (b[1] - a[1]) / 2 + margin
  };
}

export function fits(room, id, pose) {
  if (![pose.x,pose.z,pose.rotation].every(Number.isFinite)) return false;
  const a = footprint(room.get(id).item, pose, .015);
  if (Math.abs(a.x) + a.w*Math.abs(a.c) + a.d*Math.abs(a.s) > 5.76 ||
      Math.abs(a.z) + a.w*Math.abs(a.s) + a.d*Math.abs(a.c) > 9.73) return false;
  for (const [other,{box:b}] of room) {
    if (other === id) continue;
    // Теорема о разделяющей оси для двух повёрнутых прямоугольников.
    const axes = [[a.c,-a.s],[a.s,a.c],[b.c,-b.s],[b.s,b.c]];
    const separate = axes.some(([x,z]) => {
      const radius = r => r.w*Math.abs(r.c*x-r.s*z) + r.d*Math.abs(r.s*x+r.c*z);
      return Math.abs(x*(a.x-b.x) + z*(a.z-b.z)) > radius(a)+radius(b);
    });
    if (!separate) return false;
  }
  return true;
}

export function walkable(room, x, z, radius = .225) {
  if (!Number.isFinite(x+z) || Math.abs(x)>5.76-radius || Math.abs(z)>9.7-radius) return false;
  for (const {box:b} of room.values()) {
    const dx=x-b.x,dz=z-b.z;
    const u=Math.max(0, Math.abs(b.c*dx-b.s*dz)-b.w);
    const v=Math.max(0, Math.abs(b.s*dx+b.c*dz)-b.d);
    if(u*u+v*v < radius*radius) return false;
  }
  return true;
}

export function spawn(room, x, z) {
  if (walkable(room,x,z)) return [x,z];
  for(let r=.1;r<24;r+=.1) {
    for(let i=0;i<64;i++){
      const a=i*Math.PI/32, u=x+r*Math.cos(a), v=z+r*Math.sin(a);
      if(walkable(room,u,v)) return [u,v];
    }
  }
  throw new Error('На плане нет свободного места для камеры');
}
