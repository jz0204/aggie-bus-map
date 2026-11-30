"""Rebuild the small offline datasets from versioned public data exports."""

import ast
import json
import math
from pathlib import Path
import urllib.request
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache" / "sources"
GTFS = "https://raw.githubusercontent.com/Soulless9801/Transit/eab4edd38e8868123c5529126599f1d5c041a004/aggiepulse/app/frontend/public/static/"
OSM = "https://raw.githubusercontent.com/sheida-ghahremani/heatwise-ai-fortyguard/4ee670575a951b9c72d3941660a98df998e08a85/data/osm/"


def source(base, name):
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / name
    if not path.exists():
        with urllib.request.urlopen(base + name, timeout=60) as response:
            data = response.read()
        path.write_bytes(data)
    return path


def write(path, data):
    (ROOT / path).write_text(
        json.dumps(data, separators=(",", ":"), ensure_ascii=False) + "\n"
    )


def latlon(xy):
    return [round(xy[1], 6), round(xy[0], 6)]


def reference():
    def read(name):
        return json.loads(source(GTFS, name).read_bytes())

    routes = {
        r["route_short_name"]: {
            "name": r["route_long_name"],
            "color": "#" + r["route_color"],
        }
        for r in read("routes.json")
    }
    stops = {
        f["properties"]["stop_id"]: {
            "name": f["properties"]["stop_name"],
            "pos": latlon(f["geometry"]["coordinates"]),
        }
        for f in read("stops.geojson")["features"]
    }
    shapes = {}
    features = read("routes.geojson")["features"]
    for feature in features:
        prop, geom = feature["properties"], feature["geometry"]
        ids = (
            prop["shape_id"]
            if isinstance(prop["shape_id"], list)
            else [prop["shape_id"]]
        )
        paths = (
            geom["coordinates"]
            if geom["type"] == "MultiLineString"
            else [geom["coordinates"]]
        )
        for key, points in zip(ids, paths):
            shapes[key] = [latlon(p) for p in points]
    patterns = []
    # Use the most complete pattern in each direction for the undated reference network.
    raw = sorted(read("planner.json"), key=lambda p: -len(p["stops"]))
    seen = set()
    for p in raw:
        kind = (p["route"], p["direction"])
        if kind in seen:
            continue
        seen.add(kind)
        candidates = [
            f
            for f in features
            if (f["properties"]["route_short_name"], f["properties"]["direction_id"])
            == kind
        ]
        keys = candidates[0]["properties"]["shape_id"] if candidates else []
        patterns.append(
            {
                "route": kind[0],
                "direction": kind[1],
                "stops": p["stops"],
                "times": p["times"],
                "shapes": keys if isinstance(keys, list) else [keys],
            }
        )
    write(
        "data/reference.json",
        dict(routes=routes, stops=stops, shapes=shapes, patterns=patterns),
    )


def basemap():
    doc = ET.parse(source(OSM, "TAMU_Full_walk.graphml")).getroot()
    ns = {"g": "http://graphml.graphdrawing.org/xmlns"}
    keys = {k.get("id"): k.get("attr.name") for k in doc.findall("g:key", ns)}

    def props(element):
        return {keys[d.get("key")]: d.text for d in element}

    nodes, lookup, edges, seen = [], {}, [], set()
    for node in doc.findall(".//g:node", ns):
        d = props(node)
        lookup[node.get("id")] = len(nodes)
        nodes.append(latlon([float(d["x"]), float(d["y"])]))
    for edge in doc.findall(".//g:edge", ns):
        a, b = lookup[edge.get("source")], lookup[edge.get("target")]
        d = props(edge)
        pair = (min(a, b), max(a, b), d["osmid"])
        if pair in seen or a == b:
            continue
        seen.add(pair)
        raw = d.get("geometry", "")
        path = (
            [
                latlon(list(map(float, xy.split())))
                for xy in raw.removeprefix("LINESTRING (").removesuffix(")").split(",")
            ]
            if raw
            else []
        )
        if path and math.dist(path[-1], nodes[a]) < math.dist(path[0], nodes[a]):
            path.reverse()
        highway = d["highway"]
        if highway.startswith("["):
            highway = ast.literal_eval(highway)[0]
        name = d.get("name", "")
        if name.startswith("["):
            name = ast.literal_eval(name)[0]
        walkable = highway not in {
            "trunk",
            "trunk_link",
            "motorway",
            "motorway_link",
        } and d.get("access") not in {"private", "no"}
        edges.append(
            [
                a,
                b,
                highway,
                name,
                round(float(d["length"]), 1),
                path[1:-1],
                int(walkable),
            ]
        )
    buildings, places = [], []
    for feature in json.loads(source(OSM, "TAMU_Full_buildings.geojson").read_bytes())[
        "features"
    ]:
        p, geom = feature["properties"], feature["geometry"]
        polygons = (
            geom["coordinates"]
            if geom["type"] == "MultiPolygon"
            else [geom["coordinates"]]
        )
        largest = max(polygons, key=lambda rings: len(rings[0]))[0]
        pos = latlon(
            [sum(x[i] for x in largest[:-1]) / (len(largest) - 1) for i in (0, 1)]
        )
        name = p.get("name") or ""
        address = " ".join(
            str(p[k]) for k in ["addr:housenumber", "addr:street"] if p.get(k)
        )
        if name or address:
            places.append(
                {
                    "name": name or address,
                    "pos": pos,
                    "code": p.get("short_name") or "",
                    "address": address,
                }
            )
        for polygon in polygons:
            buildings.append(
                [
                    p.get("building") or "yes",
                    [[latlon(x) for x in ring] for ring in polygon],
                ]
            )
    write(
        "public/campus.json",
        dict(nodes=nodes, edges=edges, buildings=buildings, places=places),
    )


if __name__ == "__main__":
    reference()
    basemap()
