// One geometry for the sphere, exposure forecast and plan queue. Azimuth is
// clockwise from north. Keep a local polygon continuous across the 0° seam.
function polygon(points) {
  const vertices = [];
  for (let [x, y] of points) {
    const previous = vertices.at(-1)?.[0] ?? x;
    x -= 360 * Math.round((x - previous) / 360);
    vertices.push([x, y]);
  }
  const center = vertices.reduce((sum, p) => sum + p[0], 0) / vertices.length;
  function contains(az, h) {
    const x = az - 360 * Math.round((az - center) / 360);
    let inside = false;
    for (let i = 0; i < vertices.length; i++) {
      const [a, b] = vertices[i], [c, d] = vertices[(i + 1) % vertices.length];
      if (Math.abs((x - a) * (d - b) - (h - b) * (c - a)) < 1e-8 &&
          (x - a) * (x - c) <= 1e-8 && (h - b) * (h - d) <= 1e-8) return true;
      if ((b > h) !== (d > h) && x < (c - a) * (h - b) / (d - b) + a) inside = !inside;
    }
    return inside;
  }
  return { contains, outline: [...vertices, vertices[0]] };
}

export function geometry(window, minAltitude) {
  if (window.kind === 'polygon') return polygon(window.points);
  const samples = window.kind === 'horizon'
    ? [...new Map(window.points.map(([x, h]) => [x % 360, h]))].sort(([a], [b]) => a - b)
    : [[0, window.minAltitude ?? minAltitude]];
  const [first, height] = samples[0];
  const outline = [...samples, [first + 360, height]];
  function floor(az) {
    let x = az % 360;
    if (x < first) x += 360;
    let lo = 0, hi = samples.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (outline[mid][0] <= x) lo = mid;
      else hi = mid;
    }
    const [a, b] = outline[lo], [c, d] = outline[hi];
    return b + (d - b) * (x - a) / (c - a);
  }
  return { floor, contains: (az, h) => h >= floor(az), outline };
}
