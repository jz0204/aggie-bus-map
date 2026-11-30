"""Pedestrian access legs on the bundled OpenStreetMap network."""

from functools import lru_cache
from heapq import heappop, heappush
import json
from math import inf
from .network import ROOT, meters


class Walking:
    def __init__(self):
        data = json.loads((ROOT / "public/campus.json").read_text())
        self.nodes = data["nodes"]
        self.edges = data["edges"]
        self.adj = [[] for _ in self.nodes]
        for i, (a, b, _, _, length, _, walkable) in enumerate(self.edges):
            if walkable:
                self.adj[a].append((b, length, i))
                self.adj[b].append((a, length, i))
        self.grid = {}
        for i, point in enumerate(self.nodes):
            if self.adj[i]:
                self.grid.setdefault(self.cell(point), []).append(i)

    @staticmethod
    def cell(point):
        return int(point[0] * 500), int(-point[1] * 500)

    def snap(self, point):
        x, y = self.cell(point)
        nearby = [
            i
            for dx in (-1, 0, 1)
            for dy in (-1, 0, 1)
            for i in self.grid.get((x + dx, y + dy), [])
        ]
        if nearby:
            node = min(nearby, key=lambda i: meters(point, self.nodes[i]))
            if meters(point, self.nodes[node]) <= 130:
                return node
        return None

    @lru_cache(maxsize=64)
    def tree(self, origin):
        dist, prev = [inf] * len(self.nodes), {}
        dist[origin] = 0
        queue = [(0, origin)]
        while queue:
            cost, here = heappop(queue)
            if cost > dist[here]:
                continue
            for there, weight, edge in self.adj[here]:
                new = cost + weight
                if new < dist[there] and new < 4500:
                    dist[there] = new
                    prev[there] = (here, edge)
                    heappush(queue, (new, there))
        return dist, prev

    def leg(self, a, b, max_m):
        direct = meters(a, b)
        if direct < 2:
            return {
                "kind": "walk",
                "seconds": 0,
                "meters": 0,
                "approximate": False,
                "points": [a, b],
            }
        if direct > max_m:
            return None
        start, end = self.snap(a), self.snap(b)
        approx = start is None or end is None
        if approx:
            length, points = direct * 1.28, [a, b]
        else:
            dist, prev = self.tree(start)
            length = (
                dist[end] + meters(a, self.nodes[start]) + meters(b, self.nodes[end])
            )
            if length > max_m:
                return None
            path = []
            node = end
            while node != start:
                parent, i = prev[node]
                ea, _, _, _, _, mid, _ = self.edges[i]
                section = [
                    self.nodes[parent],
                    *(mid if parent == ea else reversed(mid)),
                ]
                path.append(section)
                node = parent
            points = [
                a,
                *(point for section in reversed(path) for point in section),
                self.nodes[end],
                b,
            ]
        if length > max_m:
            return None
        return {
            "kind": "walk",
            "seconds": round(length / 1.32),
            "meters": round(length),
            "approximate": approx,
            "points": points,
        }
