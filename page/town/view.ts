import { along, type House, type Kind, type Point, type Town } from "./plan.ts";
import sizes from "./sprites.json" with { type: "json" };

/** Where the camera stood when the houses were photographed. */
const A = (28 * Math.PI) / 180;
const E = (34 * Math.PI) / 180;
const [COS, SIN, FLAT, TALL] = [
  Math.cos(A),
  Math.sin(A),
  Math.sin(E),
  Math.cos(E),
];
/** Pixels for one unit in the photos. */
const PHOTO = 100;
const TURNS = 32;
const PEDALS = 4;

type State = "night" | "glow" | "dawn";
type Sprite = { w: number; h: number; x: number; y: number };
const SPRITES = sizes as unknown as Record<string, Sprite>;

/** From a place in the town to the flat picture, still in units. */
export const flat = (x: number, y: number, z = 0) => ({
  x: x * COS + y * SIN,
  y: (x * SIN - y * COS) * FLAT - z * TALL,
});
/** And back: the place on the ground that is seen at a point of the picture. */
const ground = (x: number, y: number): Point => ({
  x: x * COS + (y / FLAT) * SIN,
  y: x * SIN - (y / FLAT) * COS,
});
/** Things that are further away are drawn first. */
const depthOf = (x: number, y: number) => y * COS - x * SIN;

type Thing = Point & {
  name: string;
  depth: number;
  house?: House;
  /** How bright it shines when nobody has switched it. */
  shine?: number;
};
type Field = { x: number; y: number; w: number; h: number; tone: number };

export type Rider = Point & { turn: number; way: number; isHidden: boolean };

type Colour = readonly number[];
const mix = (a: Colour, b: Colour, t: number) =>
  `rgb(${a.map((one, i) => Math.round(one + (b[i]! - one) * t)).join(" ")})`;
const COLOURS: Record<
  "ground" | "fields" | "edge" | "road" | "trail",
  readonly [night: Colour, morning: Colour]
> = {
  ground: [
    [30, 50, 66],
    [126, 146, 104],
  ],
  fields: [
    [36, 58, 74],
    [142, 160, 112],
  ],
  edge: [
    [25, 42, 57],
    [112, 126, 88],
  ],
  road: [
    [62, 82, 98],
    [214, 196, 158],
  ],
  trail: [
    [255, 205, 132],
    [196, 35, 28],
  ],
};

export class View {
  rider: Rider = { x: 0, y: 0, turn: 0, way: 0, isHidden: true };
  /** 0 is night, 1 is morning. */
  morning = 0;
  /** What the camera looks at, in units of the flat picture. */
  camera = { x: 0, y: 0, zoom: 40 };
  /** Where the middle of the free space is, from 0 to 1. */
  focus = { x: 0.5, y: 0.5 };
  /** The way that he has taken so far. */
  trail: Point[] = [];
  width = 1;
  height = 1;
  readonly glow = new Map<string, number>();
  onFrame: (passed: number) => void = () => {};

  private readonly canvas: HTMLCanvasElement;
  private readonly pen: CanvasRenderingContext2D;
  private town?: Town;
  private things: Thing[] = [];
  private fields: Field[] = [];
  private flies: { x: number; y: number; seed: number }[] = [];
  private density = 1;
  private last = 0;
  private readonly pictures = new Map<string, HTMLImageElement>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.pen = canvas.getContext("2d")!;
    new ResizeObserver(() => this.fit()).observe(canvas);
    this.fit();
    requestAnimationFrame(this.tick);
  }

  private fit() {
    this.width = this.canvas.clientWidth || 1;
    this.height = this.canvas.clientHeight || 1;
    this.density = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.density);
    this.canvas.height = Math.round(this.height * this.density);
  }

  private picture(name: string) {
    let image = this.pictures.get(name);
    if (!image) {
      image = new Image();
      image.decoding = "async";
      image.src = `./town/${name}.webp`;
      this.pictures.set(name, image);
    }
    return image.complete && image.naturalWidth ? image : null;
  }

  /** Resolves when all houses of the town are there. */
  async load(names: Iterable<string>) {
    await Promise.all(
      [...names].map(async (name) => {
        this.picture(name);
        await this.pictures
          .get(name)!
          .decode()
          .catch(() => {});
      }),
    );
  }

  build(town: Town) {
    this.town = town;
    this.trail = [];
    this.glow.clear();
    this.things = [];
    const random = dice(town.houses.size * 7 + town.roads.length);
    const lines = town.roads.map(({ line }) => line);

    for (const house of town.houses.values()) {
      this.add(house.kind, house.x, house.y, { house }, 2.1);
    }

    // Lamps along the roads, each only once where roads run together.
    const lamps: Point[] = [];
    for (const road of town.roads) {
      for (let far = 2.9; far < road.length - 1.4; far += 5.8) {
        const { x, y, turn } = along(road.line, far);
        const side = {
          x: x - Math.sin(turn) * 0.74,
          y: y + Math.cos(turn) * 0.74,
        };
        if (lamps.some((one) => distance(one, side) < 2.4)) continue;
        lamps.push(side);
        this.add("lamp", side.x, side.y, { shine: 0.62 });
      }
    }

    // The land around the town, as far as the widest screen can see.
    const corners = [...town.houses.values()].map(({ x, y }) => flat(x, y));
    const middle = {
      x: (least(corners, "x") + most(corners, "x")) / 2,
      y: (least(corners, "y") + most(corners, "y")) / 2,
    };
    const reach = {
      x: (most(corners, "x") - least(corners, "x")) / 2 + 34,
      y: (most(corners, "y") - least(corners, "y")) / 2 + 24,
    };
    const place = () =>
      ground(
        middle.x + (random() * 2 - 1) * reach.x,
        middle.y + (random() * 2 - 1) * reach.y,
      );
    /** 0 in the town, 1 far away from it. */
    const outside = (p: Point) => {
      const { x, y } = flat(p.x, p.y);
      const far = Math.max(
        Math.abs(x - middle.x) - reach.x + 34,
        (Math.abs(y - middle.y) - reach.y + 24) * 1.4,
      );
      return Math.min(1, Math.max(0, (far - 7) / 16));
    };
    const fromRoads = (p: Point) =>
      Math.min(
        99,
        ...lines.flatMap((line) =>
          line.filter((_, i) => i % 2 === 0).map((one) => distance(one, p)),
        ),
      );
    const isFree = (p: Point, room: number) =>
      [...town.houses.values()].every(
        (house) =>
          Math.abs(p.x - house.x) > 2.4 + room ||
          p.y > house.y + 3.9 + room ||
          p.y < house.y - 2.5 - room,
      );

    this.fields = [];
    for (let i = 0; i < 220 && this.fields.length < 60; i++) {
      const [p, w, h] = [place(), 3.5 + random() * 4.5, 2.6 + random() * 3];
      const middle = { x: p.x + w / 2, y: p.y + h / 2 };
      const isClear =
        fromRoads(middle) > Math.max(w, h) / 2 + 1.4 &&
        isFree(middle, Math.max(w, h) / 2) &&
        this.fields.every(
          (one) =>
            p.x > one.x + one.w + 0.5 ||
            p.x + w < one.x - 0.5 ||
            p.y > one.y + one.h + 0.5 ||
            p.y + h < one.y - 0.5,
        );
      if (isClear)
        this.fields.push({ ...p, w, h, tone: 0.45 + random() * 0.55 });
    }

    const trees: Point[] = [];
    for (let i = 0; i < reach.x * reach.y * 7; i++) {
      const p = place();
      if (random() < outside(p) * 0.72) continue;
      // Trees like to stand together.
      const wood =
        Math.sin(p.x * 0.42 + 1.3) +
        Math.sin(p.y * 0.51 - 0.6) +
        random() * 1.7;
      if (wood < 0.7) continue;
      if (fromRoads(p) < 1.5 || !isFree(p, 0.1)) continue;
      if (trees.some((one) => distance(one, p) < 1.15)) continue;
      if (
        this.fields.some(
          (one) =>
            p.x > one.x - 0.3 &&
            p.x < one.x + one.w + 0.3 &&
            p.y > one.y - 0.3 &&
            p.y < one.y + one.h + 0.3,
        )
      )
        continue;
      trees.push(p);
      const kind = random();
      const name =
        kind < 0.36
          ? "tree1"
          : kind < 0.62
            ? "tree2"
            : kind < 0.82
              ? "tree3"
              : "bush";
      this.add(name, p.x, p.y);
    }
    this.flies = trees
      .filter((_, i) => i % 5 === 0)
      .map((p) => ({ ...p, seed: random() * 100 }));

    this.things.sort((a, b) => b.depth - a.depth);
  }

  private add(name: string, x: number, y: number, more = {}, deep = 0) {
    this.things.push({ name, x, y, depth: depthOf(x, y + deep), ...more });
  }

  /** From the flat picture to the screen. */
  screen(p: Point) {
    return {
      x: (p.x - this.camera.x) * this.camera.zoom + this.width * this.focus.x,
      y: (p.y - this.camera.y) * this.camera.zoom + this.height * this.focus.y,
    };
  }

  /** The camera that shows the whole town in a box on the screen. */
  overview(box: { left: number; top: number; right: number; bottom: number }) {
    const corners = [...(this.town?.houses.values() ?? [])].flatMap(
      ({ x, y }) => [
        flat(x - 2.3, y - 1.4),
        flat(x + 2.3, y + 3.4),
        flat(x, y + 2, 5.4),
      ],
    );
    const xs = corners.map((p) => p.x);
    const ys = corners.map((p) => p.y);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    const zoom = Math.min(
      62,
      (box.right - box.left) / (x1 - x0),
      (box.bottom - box.top) / (y1 - y0),
    );
    // The middle of the box, seen from the point that the camera calls middle.
    const dx = (box.left + box.right) / 2 - this.width * this.focus.x;
    const dy = (box.top + box.bottom) / 2 - this.height * this.focus.y;
    return { x: (x0 + x1) / 2 - dx / zoom, y: (y0 + y1) / 2 - dy / zoom, zoom };
  }

  private tick = (now: number) => {
    const passed = Math.min(0.05, (now - (this.last || now)) / 1000);
    this.last = now;
    this.onFrame(passed);
    this.draw(now / 1000);
    requestAnimationFrame(this.tick);
  };

  private draw(now: number) {
    const { pen, camera, density, morning } = this;
    const zoom = camera.zoom * density;
    const cx = (this.width * this.focus.x - camera.x * camera.zoom) * density;
    const cy = (this.height * this.focus.y - camera.y * camera.zoom) * density;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.fillStyle = mix(...COLOURS.ground, morning);
    pen.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.town) return;

    // Everything on the ground is drawn from above, and laid down flat.
    pen.setTransform(
      COS * zoom,
      SIN * FLAT * zoom,
      SIN * zoom,
      -COS * FLAT * zoom,
      cx,
      cy,
    );
    this.drawFields();
    this.drawRoads();
    if (morning < 0.95 && !this.rider.isHidden) this.drawBeam();
    pen.setTransform(1, 0, 0, 1, cx, cy);

    const left = -cx / zoom;
    const top = -cy / zoom;
    const right = left + this.canvas.width / zoom;
    const bottom = top + this.canvas.height / zoom;
    const riderDepth = depthOf(this.rider.x, this.rider.y);
    let isRiding = !this.rider.isHidden;

    for (const thing of this.things) {
      if (isRiding && thing.depth < riderDepth) {
        this.drawRider(zoom);
        isRiding = false;
      }
      const p = flat(thing.x, thing.y);
      if (
        p.x < left - 8 ||
        p.x > right + 5 ||
        p.y < top - 3 ||
        p.y > bottom + 9
      )
        continue;
      this.stamp(
        thing.name,
        "night",
        p,
        zoom,
        1 - Math.max(0, morning * 2 - 1),
      );
      if (morning > 0)
        this.stamp(thing.name, "dawn", p, zoom, Math.min(1, morning * 2));
      const shine = thing.house
        ? (this.glow.get(thing.house.node.name) ?? 0)
        : (thing.shine ?? 0);
      const bright = shine * (1 - morning);
      if (bright > 0.01) {
        pen.globalCompositeOperation = "lighter";
        this.stamp(thing.name, "glow", p, zoom, bright);
        pen.globalCompositeOperation = "source-over";
      }
    }
    if (isRiding) this.drawRider(zoom);
    this.drawCables(zoom, now);
    if (morning < 0.9) this.drawFlies(zoom, now);
  }

  private stamp(
    name: string,
    state: State,
    p: Point,
    zoom: number,
    alpha: number,
  ) {
    if (alpha <= 0) return;
    const key = `${name}-${state}`;
    const sprite = SPRITES[key];
    const isSmall = zoom < PHOTO * 0.45;
    const image = this.picture(isSmall ? `${key}-s` : key);
    if (!sprite || !image) return;
    const k = zoom / PHOTO;
    this.pen.globalAlpha = Math.min(1, alpha);
    this.pen.drawImage(
      image,
      p.x * zoom - sprite.x * k,
      p.y * zoom - sprite.y * k,
      sprite.w * k,
      sprite.h * k,
    );
    this.pen.globalAlpha = 1;
  }

  private drawFields() {
    const { pen, morning } = this;
    for (const { x, y, w, h, tone } of this.fields) {
      pen.globalAlpha = tone * 0.55;
      pen.fillStyle = mix(...COLOURS.fields, morning);
      pen.beginPath();
      pen.roundRect(x, y, w, h, 0.35);
      pen.fill();
      pen.globalAlpha = tone * 0.5;
      pen.strokeStyle = mix(...COLOURS.edge, morning);
      pen.lineWidth = 0.05;
      pen.beginPath();
      for (let line = y + 0.35; line < y + h - 0.2; line += 0.42) {
        pen.moveTo(x + 0.25, line);
        pen.lineTo(x + w - 0.25, line);
      }
      pen.stroke();
    }
    pen.globalAlpha = 1;
  }

  private path(line: Point[]) {
    this.pen.beginPath();
    line.forEach(({ x, y }, i) =>
      i ? this.pen.lineTo(x, y) : this.pen.moveTo(x, y),
    );
  }

  private drawRoads() {
    const { pen, morning, town } = this;
    pen.lineCap = "round";
    pen.lineJoin = "round";
    for (const [colour, width] of [
      [COLOURS.edge, 1.36],
      [COLOURS.road, 1.14],
    ] as const) {
      pen.strokeStyle = mix(...colour, morning);
      pen.lineWidth = width;
      for (const { line } of town!.roads) {
        this.path(line);
        pen.stroke();
      }
      // A small square in front of every door
      pen.fillStyle = mix(...colour, morning);
      for (const { x, y } of town!.houses.values()) {
        const r = (width - 1.14) / 2;
        pen.beginPath();
        pen.roundRect(
          x - 0.62 - r,
          y - 0.57 - r,
          1.24 + 2 * r,
          1.5 + 2 * r,
          0.3,
        );
        pen.fill();
      }
    }
    if (this.trail.length > 1) {
      pen.strokeStyle = mix(...COLOURS.trail, morning);
      pen.globalAlpha = 0.5;
      pen.lineWidth = 0.075;
      this.path(this.trail);
      pen.stroke();
      pen.globalAlpha = 1;
    }
  }

  /** The light of his lamp on the road. */
  private drawBeam() {
    const { pen, rider, morning } = this;
    pen.save();
    pen.globalCompositeOperation = "lighter";
    pen.translate(rider.x, rider.y);
    pen.rotate(rider.turn);
    pen.globalAlpha = 0.62 * (1 - morning);
    const light = pen.createRadialGradient(0.45, 0, 0.05, 1.55, 0, 1.75);
    light.addColorStop(0, "rgb(255 214 150 / .85)");
    light.addColorStop(0.35, "rgb(255 200 130 / .38)");
    light.addColorStop(1, "rgb(255 190 120 / 0)");
    pen.fillStyle = light;
    pen.beginPath();
    pen.moveTo(0.4, 0);
    pen.lineTo(3.3, 1.35);
    pen.quadraticCurveTo(3.8, 0, 3.3, -1.35);
    pen.closePath();
    pen.fill();
    pen.restore();
  }

  private drawRider(zoom: number) {
    const { rider, morning } = this;
    const turn = Math.round((rider.turn / (Math.PI * 2)) * TURNS);
    const column = ((turn % TURNS) + TURNS) % TURNS;
    const row = Math.floor(rider.way * 2.1) % PEDALS;
    const p = flat(rider.x, rider.y);
    const put = (state: "night" | "dawn", alpha: number) => {
      const sprite = SPRITES[`rider-${state}`];
      const image = this.picture(`rider-${state}`);
      if (!sprite || !image || alpha <= 0) return;
      const k = zoom / (sprite as Sprite & { photo: number }).photo;
      this.pen.globalAlpha = alpha;
      this.pen.drawImage(
        image,
        column * sprite.w,
        row * sprite.h,
        sprite.w,
        sprite.h,
        p.x * zoom - sprite.x * k,
        p.y * zoom - sprite.y * k,
        sprite.w * k,
        sprite.h * k,
      );
      this.pen.globalAlpha = 1;
    };
    put("night", 1 - Math.max(0, morning * 2 - 1));
    put("dawn", Math.min(1, morning * 2));
  }

  /** From the hut of an AI model to the house that asks it. */
  private drawCables(zoom: number, now: number) {
    const { pen } = this;
    for (const { house, of } of this.town!.helpers) {
      const a = flat(house.x + 0.45, house.y + 1.6, 3.1);
      const b = flat(of.x, of.y + 2.2, 3.7);
      const low = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 0.75 };
      pen.strokeStyle =
        this.morning > 0.5 ? "rgb(43 42 46 / .8)" : "rgb(12 20 30 / .9)";
      pen.lineWidth = Math.max(1, zoom * 0.022);
      pen.beginPath();
      pen.moveTo(a.x * zoom, a.y * zoom);
      pen.quadraticCurveTo(low.x * zoom, low.y * zoom, b.x * zoom, b.y * zoom);
      pen.stroke();
      const busy = this.glow.get(of.node.name) ?? 0;
      if (busy < 0.05) continue;
      const t = (now * 0.9) % 1;
      const s = 1 - t;
      const spark = {
        x: s * s * a.x + 2 * s * t * low.x + t * t * b.x,
        y: s * s * a.y + 2 * s * t * low.y + t * t * b.y,
      };
      pen.fillStyle = `rgb(255 226 170 / ${busy * (1 - this.morning)})`;
      pen.beginPath();
      pen.arc(spark.x * zoom, spark.y * zoom, zoom * 0.06, 0, 7);
      pen.fill();
    }
  }

  private drawFlies(zoom: number, now: number) {
    const { pen } = this;
    for (const { x, y, seed } of this.flies) {
      const t = now * 0.5 + seed;
      const blink = Math.max(0, Math.sin(t * 2.3)) ** 3 * (1 - this.morning);
      if (blink < 0.05) continue;
      const p = flat(
        x + Math.sin(t) * 0.9 + 0.6,
        y + Math.cos(t * 0.8) * 0.8 - 0.8,
        0.5 + Math.sin(t * 1.3) * 0.3,
      );
      pen.fillStyle = `rgb(255 232 150 / ${blink * 0.9})`;
      pen.beginPath();
      pen.arc(p.x * zoom, p.y * zoom, zoom * 0.032, 0, 7);
      pen.fill();
    }
  }
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const least = (all: Point[], way: "x" | "y") =>
  Math.min(...all.map((one) => one[way]));
const most = (all: Point[], way: "x" | "y") =>
  Math.max(...all.map((one) => one[way]));

/** The same numbers every time, so that a town always looks the same. */
function dice(seed: number) {
  let state = seed + 0x6d2b79f5;
  return () => {
    state = Math.imul(state ^ (state >>> 15), state | 1);
    state ^= state + Math.imul(state ^ (state >>> 7), state | 61);
    return ((state ^ (state >>> 14)) >>> 0) / 4294967296;
  };
}

/** All pictures that a town needs. */
export function picturesOf(town: Town, size: "" | "-s") {
  const kinds = new Set<Kind | string>(
    [...town.houses.values()].map(({ kind }) => kind),
  );
  return [
    ...[...kinds, "lamp"].flatMap((kind) => [
      `${kind}-night${size}`,
      `${kind}-glow${size}`,
      `${kind}-dawn${size}`,
    ]),
    ...["tree1", "tree2", "tree3", "bush"].flatMap((kind) => [
      `${kind}-night${size}`,
      `${kind}-dawn${size}`,
    ]),
  ];
}
