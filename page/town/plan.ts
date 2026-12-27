import { isNote, isStart, type Node, type Workflow } from "../engine/run.ts";

/** Which model stands for which kind of step. */
export type Kind =
  | "post"
  | "workshop"
  | "archive"
  | "clock"
  | "home"
  | "home2"
  | "home3"
  | "gate"
  | "observatory"
  | "hall"
  | "barrier"
  | "shop"
  | "station"
  | "mast"
  | "hut";

export type Point = { x: number; y: number };

/** A house stands behind the street. The postman stops at `x`, `y`. */
export type House = Point & { node: Node; kind: Kind };
export type Road = {
  from: House;
  to: House;
  exit: number;
  /** Points along the road, close enough to be a smooth line. */
  line: Point[];
  length: number;
};
export type Town = {
  houses: Map<string, House>;
  roads: Road[];
  /** Houses that only help another one, such as an AI model. */
  helpers: { house: House; of: House }[];
  start: House[];
};

const KINDS: [RegExp, Kind][] = [
  [/wooCommerceTrigger|shopifyTrigger|stripeTrigger/i, "shop"],
  [/errorTrigger|stopAndError/i, "station"],
  [/scheduleTrigger|cron|^wait$/i, "clock"],
  [/trigger$|^webhook$|^start$/i, "post"],
  [/respondToWebhook|^form$/i, "home"],
  [/^if$|switch|filter|compareDatasets/i, "gate"],
  [/removeDuplicates|limit|splitInBatches|splitOut/i, "barrier"],
  [
    /^code$|function|^set$|editFields|merge|aggregate|itemLists|sort|summarize|dateTime|html|xml|crypto|markdown|executeCommand/i,
    "workshop",
  ],
  [
    /sheets?|airtable|excel|postgres|mysql|mongo|redis|supabase|database|dataTable|baserow|nocoDb|notion|drive|dropbox|s3|ftp|file/i,
    "archive",
  ],
  [
    /slack|telegram|discord|teams|mattermost|whatsApp|twilio|sms|pushover|chat$/i,
    "clock",
  ],
  [
    /hubspot|salesforce|pipedrive|zoho|crm|mailchimp|activeCampaign|calendar|asana|trello|jira|clickUp/i,
    "hall",
  ],
  [/agent|openAi/i, "observatory"],
  [/httpRequest|graphql|rss|mqtt|webhook/i, "mast"],
  [/mail|imap|smtp/i, "post"],
  [/wooCommerce|shopify|stripe|payPal/i, "shop"],
];

export function kindOf(node: Node): Kind {
  const type = node.type.split(".").at(-1)!;
  // All steps in which an AI thinks come from the same package.
  if (node.type.includes("langchain.")) return "observatory";
  const found = KINDS.find(([pattern]) => pattern.test(type));
  if (found) return found[1];
  // The same kind of step always gets the same house.
  const sum = [...type].reduce((all, one) => all + one.charCodeAt(0), 0);
  return sum % 2 ? "home2" : "home3";
}

/** From one house to the next, in units. A house is about four units wide. */
export const COLUMN = 5.8;
const ROW = 6.4;

/**
 * Builds a town from a workflow. The steps keep their order from left to right
 * and from top to bottom, but every house gets enough room.
 */
export function plan(workflow: Workflow): Town {
  const nodes = workflow.nodes.filter((node) => !isNote(node));
  const byName = new Map(nodes.map((node) => [node.name, node]));
  const wires: { from: Node; to: Node; exit: number }[] = [];
  const helps: { from: Node; to: Node }[] = [];

  for (const [name, kinds] of Object.entries(workflow.connections ?? {})) {
    const from = byName.get(name);
    if (!from) continue;
    for (const [kind, exits] of Object.entries(kinds)) {
      (exits ?? []).forEach((targets, exit) => {
        for (const target of targets ?? []) {
          const to = byName.get(target.node);
          if (!to) continue;
          if (kind !== "main") helps.push({ from, to });
          else if (!wires.some((w) => w.from === from && w.to === to))
            wires.push({ from, to, exit });
        }
      });
    }
  }

  const helpers = new Set(helps.map(({ from }) => from));
  const walkers = nodes.filter((node) => !helpers.has(node));
  const column = columns(walkers, wires);
  const row = rows(walkers, wires, column);

  const houses = new Map<string, House>();
  for (const node of walkers) {
    houses.set(node.name, {
      node,
      kind: kindOf(node),
      x: column.get(node)! * COLUMN,
      y: -row.get(node)! * ROW,
    });
  }

  const roads = wires.map(({ from, to, exit }) => {
    const [a, b] = [houses.get(from.name)!, houses.get(to.name)!];
    const line = lineBetween(a, b);
    return { from: a, to: b, exit, line, length: lengthOf(line) };
  });

  const used = new Map<string, number>();
  const besides = helps.flatMap(({ from, to }) => {
    const of = houses.get(to.name);
    if (!of || [...used.keys()].includes(from.name)) return [];
    used.set(from.name, 1);
    const many = helps
      .filter((help) => help.to === to)
      .indexOf(helps.find((help) => help.from === from && help.to === to)!);
    const house: House = {
      node: from,
      kind: "hut",
      x: of.x - 1.4 + many * 2.7,
      y: of.y - 4.6,
    };
    houses.set(from.name, house);
    return [{ house, of }];
  });

  const isTarget = new Set(wires.map(({ to }) => to));
  const start = walkers
    .filter((node) => isStart(node) || !isTarget.has(node))
    .filter((node) => isStart(node) || wires.some((w) => w.from === node))
    .map((node) => houses.get(node.name)!);

  return { houses, roads, helpers: besides, start };
}

/** The longest way from a start decides in which column a step stands. */
function columns(nodes: Node[], wires: { from: Node; to: Node }[]) {
  const column = new Map(nodes.map((node) => [node, 0]));
  const back = loops(nodes, wires);
  for (let round = 0; round < nodes.length; round++) {
    let moved = false;
    for (const wire of wires) {
      if (back.has(wire)) continue;
      const wanted = column.get(wire.from)! + 1;
      if (column.get(wire.to)! < wanted) {
        column.set(wire.to, wanted);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return column;
}

/** Wires that lead back to an earlier step. */
function loops<W extends { from: Node; to: Node }>(nodes: Node[], wires: W[]) {
  const back = new Set<W>();
  const state = new Map<Node, "open" | "done">();
  const visit = (node: Node) => {
    state.set(node, "open");
    for (const wire of wires) {
      if (wire.from !== node) continue;
      if (state.get(wire.to) === "open") back.add(wire);
      else if (!state.has(wire.to)) visit(wire.to);
    }
    state.set(node, "done");
  };
  for (const node of nodes) if (!state.has(node)) visit(node);
  return back;
}

/** A step stands in the row of the step before it, if there is room. */
function rows(
  nodes: Node[],
  wires: { from: Node; to: Node }[],
  column: Map<Node, number>,
) {
  const row = new Map<Node, number>();
  const last = Math.max(0, ...column.values());
  for (let c = 0; c <= last; c++) {
    const here = nodes
      .filter((node) => column.get(node) === c)
      .sort((a, b) => a.position[1] - b.position[1]);
    const wish = here.map((node) => {
      const before = wires.filter(
        (wire) => wire.to === node && row.has(wire.from),
      );
      if (!before.length) return null;
      const first = before[0]!.from;
      const next = wires
        .filter((wire) => wire.from === first && column.get(wire.to) === c)
        .map((wire) => wire.to)
        .sort((a, b) => a.position[1] - b.position[1]);
      return row.get(first)! + next.indexOf(node);
    });
    let free = -Infinity;
    here.forEach((node, i) => {
      const wanted = wish[i] ?? (free === -Infinity ? 0 : free);
      const place = Math.max(wanted, free);
      row.set(node, place);
      free = place + 1;
    });
  }
  return row;
}

/** Straight in a row, and a soft double bend into another one. */
function lineBetween(a: Point, b: Point): Point[] {
  const steps = 40;
  const line: Point[] = [];
  if (b.x > a.x) {
    const bend = Math.min(2.9, (b.x - a.x) / 2);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      line.push(
        a.y === b.y
          ? { x: a.x + (b.x - a.x) * t, y: a.y }
          : bezier(
              a,
              { x: a.x + bend, y: a.y },
              { x: b.x - bend, y: b.y },
              b,
              t,
            ),
      );
    }
    return line;
  }
  // Back to an earlier step: around the outside, in front of all houses.
  const low = Math.min(a.y, b.y) - 2.6;
  const corners: Point[] = [
    a,
    { x: a.x + 2.2, y: a.y },
    { x: a.x + 2.2, y: low },
    { x: b.x - 2.2, y: low },
    { x: b.x - 2.2, y: b.y },
    b,
  ];
  return rounded(corners, 1.2);
}

const bezier = (a: Point, b: Point, c: Point, d: Point, t: number): Point => {
  const s = 1 - t;
  const mix = (k: "x" | "y") =>
    s * s * s * a[k] +
    3 * s * s * t * b[k] +
    3 * s * t * t * c[k] +
    t * t * t * d[k];
  return { x: mix("x"), y: mix("y") };
};

function rounded(corners: Point[], radius: number): Point[] {
  const line: Point[] = [corners[0]!];
  for (let i = 1; i < corners.length - 1; i++) {
    const [a, b, c] = [corners[i - 1]!, corners[i]!, corners[i + 1]!];
    const near = (p: Point) => {
      const far = Math.hypot(p.x - b.x, p.y - b.y);
      const k = Math.min(radius, far / 2) / far;
      return { x: b.x + (p.x - b.x) * k, y: b.y + (p.y - b.y) * k };
    };
    const [p, q] = [near(a), near(c)];
    for (let s = 0; s <= 8; s++) {
      const t = s / 8;
      line.push(bezier(p, mid(p, b), mid(b, q), q, t));
    }
  }
  line.push(corners.at(-1)!);
  return line;
}
const mid = (a: Point, b: Point) => ({
  x: a.x + (b.x - a.x) * 0.66,
  y: a.y + (b.y - a.y) * 0.66,
});

export const lengthOf = (line: Point[]) =>
  line.reduce(
    (sum, point, i) =>
      i
        ? sum + Math.hypot(point.x - line[i - 1]!.x, point.y - line[i - 1]!.y)
        : 0,
    0,
  );

/** Where someone is after riding `far` along a line, and where he looks. */
export function along(line: Point[], far: number) {
  let rest = far;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const piece = Math.hypot(b.x - a.x, b.y - a.y);
    if (rest <= piece || i === line.length - 1) {
      const t = piece ? Math.min(1, rest / piece) : 0;
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        turn: Math.atan2(b.y - a.y, b.x - a.x),
      };
    }
    rest -= piece;
  }
  return { ...line[0]!, turn: 0 };
}
