import L from "leaflet";

const freeway = /^(primary|secondary|trunk|motorway)/;
const foot = /^(footway|steps|path|track|pedestrian|cycleway)/;
const shorten = (s) =>
  s
    .replace(" Boulevard", " Blvd")
    .replace(" Avenue", " Ave")
    .replace(" Parkway", " Pkwy")
    .replace(" Street", " St")
    .replace(" Drive", " Dr")
    .replace(" Road", " Rd");

// The tile canvas draws the local OSM extract, independent of third-party tile servers.
export function atlasLayer(data, network) {
  const projection = new Map();
  const project = (pos) => {
    const key = pos.join(",");
    if (!projection.has(key))
      projection.set(
        key,
        L.CRS.EPSG3857.latLngToPoint(L.latLng(pos), 0).divideBy(256),
      );
    return projection.get(key);
  };
  const buildings = [],
    streets = [],
    names = new Map();
  function feature(paths, props) {
    const lines = paths.map((line) => line.map(project));
    return { lines, box: L.bounds(lines.flat()), ...props };
  }
  for (const [type, rings] of data.buildings)
    buildings.push(feature(rings, { type }));
  // Route corridors extend the atlas beyond the campus street extract.
  for (const line of Object.values(network.shapes)) {
    streets.push(feature([line], { rank: 2, name: "", corridor: true }));
  }
  for (const [a, b, type, street, , middle] of data.edges) {
    const rank = foot.test(type)
      ? 0
      : type === "service"
        ? 1
        : freeway.test(type)
          ? 4
          : 3;
    const line = [data.nodes[a], ...middle, data.nodes[b]];
    const shape = feature([line], { rank, name: street });
    streets.push(shape);
    if (street && rank >= 3) {
      const points = shape.lines[0],
        distance = points[0].distanceTo(points.at(-1));
      if (!names.has(street) || names.get(street).distance < distance) {
        names.set(street, {
          distance,
          start: points[0],
          end: points.at(-1),
          rank,
        });
      }
    }
  }
  streets.sort((a, b) => a.rank - b.rank);
  // The small spatial index avoids scanning the entire extract on each tile.
  const buckets = new Map(),
    indexScale = 4096;
  const register = (f, type) => {
    for (
      let x = Math.floor(f.box.min.x * indexScale);
      x <= Math.floor(f.box.max.x * indexScale);
      x++
    ) {
      for (
        let y = Math.floor(f.box.min.y * indexScale);
        y <= Math.floor(f.box.max.y * indexScale);
        y++
      ) {
        const key = x + ":" + y;
        if (!buckets.has(key)) buckets.set(key, { streets: [], buildings: [] });
        buckets.get(key)[type].push(f);
      }
    }
  };
  buildings.forEach((f) => register(f, "buildings"));
  streets.forEach((f) => register(f, "streets"));
  const Tile = L.GridLayer.extend({
    createTile(coords) {
      const tile = document.createElement("canvas");
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = 256,
        scale = size * 2 ** coords.z;
      tile.width = tile.height = size * dpr;
      const ctx = tile.getContext("2d");
      ctx.scale(dpr, dpr);
      const x0 = coords.x * size,
        y0 = coords.y * size,
        pad = 8;
      const bounds = L.bounds(
        [(x0 - pad) / scale, (y0 - pad) / scale],
        [(x0 + size + pad) / scale, (y0 + size + pad) / scale],
      );
      const bs = new Set(),
        rs = new Set();
      for (
        let x = Math.floor(bounds.min.x * indexScale);
        x <= Math.floor(bounds.max.x * indexScale);
        x++
      ) {
        for (
          let y = Math.floor(bounds.min.y * indexScale);
          y <= Math.floor(bounds.max.y * indexScale);
          y++
        ) {
          const bin = buckets.get(x + ":" + y);
          bin?.buildings.forEach((f) => {
            if (bounds.intersects(f.box)) bs.add(f);
          });
          bin?.streets.forEach((f) => {
            if (bounds.intersects(f.box)) rs.add(f);
          });
        }
      }
      function trace(f, close) {
        for (const line of f.lines) {
          if (!line.length) continue;
          ctx.moveTo(line[0].x * scale - x0, line[0].y * scale - y0);
          for (let i = 1; i < line.length; i++)
            ctx.lineTo(line[i].x * scale - x0, line[i].y * scale - y0);
          if (close) ctx.closePath();
        }
      }
      const z = Math.min(4, 2 ** (coords.z - 15));
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      if (coords.z >= 14) {
        for (const f of bs) {
          ctx.beginPath();
          trace(f, true);
          ctx.fillStyle = f.type === "stadium" ? "#c1cdc0" : "#dad7cb";
          ctx.fill("evenodd");
          ctx.lineWidth = 0.65;
          ctx.strokeStyle = "#c7c5b8";
          ctx.stroke();
        }
      }
      const strokes = [
        ["#f8f7ef", 0.85],
        ["#fffdf4", 1.8],
        ["#fffdf5", 3.5],
        ["#fffdf5", 4.8],
        ["#fffdf7", 7],
      ];
      for (let rank = 0; rank <= 4; rank++) {
        if (coords.z < 14 && rank < 2) continue;
        ctx.beginPath();
        for (const r of rs) if (r.rank === rank) trace(r, false);
        if (rank >= 2) {
          ctx.strokeStyle = rank === 4 ? "#c9c5b4" : "#d2cebf";
          ctx.lineWidth = strokes[rank][1] * z + 1.5;
          ctx.stroke();
        }
        ctx.strokeStyle = strokes[rank][0];
        ctx.lineWidth = Math.max(0.55, strokes[rank][1] * z);
        ctx.stroke();
      }
      return tile;
    },
  });
  return {
    tiles: new Tile({
      pane: "atlasRoads",
      maxNativeZoom: 18,
      maxZoom: 19,
      keepBuffer: 1,
    }),
    names,
  };
}

export function drawStreetNames(map, group, names, avoid = []) {
  group.clearLayers();
  if (map.getZoom() < 14) return;
  const positions = [...avoid];
  const size = map.getSize(),
    scale = 256 * 2 ** map.getZoom();
  const sorted = [...names.entries()].sort(
    (a, b) => b[1].rank - a[1].rank || b[1].distance - a[1].distance,
  );
  for (const [name, { start, end, distance }] of sorted) {
    if (distance * scale < 30) continue;
    const center = map.unproject(start.add(end).divideBy(2).multiplyBy(scale));
    const at = map.latLngToContainerPoint(center);
    if (at.x < 10 || at.y < 20 || at.x > size.x - 10 || at.y > size.y - 20)
      continue;
    if (
      positions.some(
        (p) => Math.abs(p.x - at.x) < 110 && Math.abs(p.y - at.y) < 39,
      )
    )
      continue;
    positions.push(at);
    const angle =
      (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
    const tag = document.createElement("span");
    tag.className = "street-name";
    tag.textContent = shorten(name);
    tag.style.transform =
      "translate(-50%,-50%) rotate(" +
      (angle > 90 ? angle - 180 : angle < -90 ? angle + 180 : angle) +
      "deg)";
    L.marker(center, {
      pane: "atlasText",
      interactive: false,
      keyboard: false,
      icon: L.divIcon({
        html: tag,
        className: "text-anchor",
        iconSize: [0, 0],
      }),
    }).addTo(group);
  }
}
