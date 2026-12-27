import { DateTime } from "luxon";

/** One piece of data on its way through a workflow, as in n8n. */
export type Item = Record<string, any>;

export type Node = {
  name: string;
  type: string;
  position: [number, number];
  parameters: Record<string, any>;
  retryOnFail?: boolean;
  maxTries?: number;
  alwaysOutputData?: boolean;
  onError?: string;
};

export type Workflow = {
  name: string;
  nodes: Node[];
  connections: Record<
    string,
    Record<string, ({ node: string; index: number }[] | null)[]>
  >;
};

/** What happened at one step. */
export type Step = {
  node: Node;
  /** The step from which the data came, and through which of its exits. */
  from?: { name: string; exit: number };
  input: Item[];
  /** The settings, with every {{ }} filled in. */
  settings: Record<string, any>;
  /** What it passes on, for each of its exits. */
  output: Item[][];
  tries: number;
  error?: string;
};

export type Run = { steps: Step[]; error?: string };

/** A step to the outside: gets its settings and its data, and answers. */
export type Service = (
  settings: Record<string, any>,
  input: Item[],
  node: Node,
) => Item[];

/** What the steps to the outside do, by the last part of their type. */
export type Services = Record<string, Service>;

/** Things that a workflow remembers from one run to the next. */
export type Memory = Map<string, Set<string>>;

const kindOf = (node: Node) => node.type.split(".").at(-1)!;
export const isNote = (node: Node) => kindOf(node) === "stickyNote";
export const isStart = (node: Node) =>
  /^(webhook|formTrigger|\w*[tT]rigger)$/.test(kindOf(node));

/**
 * Runs a workflow file from n8n, step by step, in the same order as n8n: one
 * branch to its end, then the next one, from the top to the bottom.
 */
export function run(
  workflow: Workflow,
  start: Item[],
  services: Services,
  memory: Memory = new Map(),
): Run {
  const steps: Step[] = [];
  const nodes = new Map(workflow.nodes.map((node) => [node.name, node]));
  const first = workflow.nodes.find(isStart);
  if (!first) throw new Error("This workflow has no start.");

  type Job = { node: Node; input: Item[]; from?: Step["from"] };
  const waiting: Job[] = [{ node: first, input: start }];

  while (waiting.length) {
    const { node, input, from } = waiting.shift()!;
    const step: Step = {
      node,
      from,
      input,
      settings: {},
      output: [],
      tries: 0,
    };
    steps.push(step);

    const most = node.retryOnFail ? (node.maxTries ?? 3) : 1;
    while (step.tries < most) {
      step.tries += 1;
      step.error = undefined;
      try {
        step.output = work(step, steps, services, memory);
        break;
      } catch (error) {
        step.error = error instanceof Error ? error.message : String(error);
      }
    }

    if (step.error !== undefined) {
      if (node.onError === "continueErrorOutput") {
        step.output = [[], [{ error: step.error }]];
      } else if (node.onError === "continueRegularOutput") {
        step.output = [[{ error: step.error }]];
      } else {
        return { steps, error: step.error };
      }
    }
    if (node.alwaysOutputData && !step.output.flat().length) {
      step.output = [[{}]];
    }

    const next: Job[] = [];
    (workflow.connections[node.name]?.["main"] ?? []).forEach((wires, exit) => {
      const items = step.output[exit] ?? [];
      if (!items.length) return;
      for (const wire of wires ?? []) {
        const target = nodes.get(wire.node);
        if (target)
          next.push({
            node: target,
            input: items,
            from: { name: node.name, exit },
          });
      }
    });
    next.sort(
      ({ node: a }, { node: b }) =>
        a.position[1] - b.position[1] || a.position[0] - b.position[0],
    );
    waiting.unshift(...next);
  }

  return { steps };
}

/** Does the work of one step, and returns what leaves through each exit. */
function work(
  step: Step,
  steps: Step[],
  services: Services,
  memory: Memory,
): Item[][] {
  const { node, input } = step;
  const kind = kindOf(node);
  if (steps.length === 1) return [input];

  // Every item is seen on its own, as in the mode "Run once for each item".
  const scopes = input.map((json, i) => scopeOf(json, i, input, steps));
  const settings = scopes.map((scope) => fill(node.parameters, scope));
  step.settings = settings[0] ?? {};

  if (kind === "code") {
    if (node.parameters["mode"] === "runOnceForEachItem") {
      return [scopes.map((scope) => call(node.parameters["jsCode"], scope))];
    }
    const all = call(node.parameters["jsCode"], scopes[0]!);
    return [[all].flat().map((one: Item) => (one["json"] as Item) ?? one)];
  }

  if (kind === "if") {
    const exits: Item[][] = [[], []];
    input.forEach((json, i) => {
      exits[isTrue(settings[i]!["conditions"]) ? 0 : 1]!.push(json);
    });
    return exits;
  }

  if (kind === "removeDuplicates") {
    const seen = memory.get(node.name) ?? new Set();
    memory.set(node.name, seen);
    const fresh = input.filter((_, i) => {
      const value = String(settings[i]!["dedupeValue"]);
      if (seen.has(value)) return false;
      seen.add(value);
      return true;
    });
    return [fresh];
  }

  const service = services[kind];
  return [service ? service(step.settings, input, node) : input];
}

type Rule = {
  leftValue: unknown;
  rightValue: unknown;
  operator: { type: string; operation: string };
};

function isTrue(group: { conditions: Rule[]; combinator: string }) {
  const results = group.conditions.map(
    ({ leftValue, rightValue, operator }) => {
      switch (operator.operation) {
        case "true":
          return leftValue === true;
        case "false":
          return leftValue === false;
        case "equals":
          return leftValue === rightValue;
        case "notEquals":
          return leftValue !== rightValue;
        default:
          throw new Error(`This page can't check "${operator.operation}".`);
      }
    },
  );
  return group.combinator === "or"
    ? results.some(Boolean)
    : results.every(Boolean);
}

type Scope = Record<string, unknown>;

/** The names that n8n offers inside {{ }} and in the code of a step. */
function scopeOf(json: Item, i: number, input: Item[], steps: Step[]): Scope {
  const wrap = (item: Item | undefined) => ({ json: item ?? {} });
  const look = (name: string) => {
    const step = steps.findLast(({ node }) => node.name === name);
    if (!step) throw new Error(`There is no data from "${name}" yet.`);
    const items = step.output.flat();
    return {
      item: wrap(items[i] ?? items[0]),
      first: () => wrap(items[0]),
      last: () => wrap(items.at(-1)),
      all: () => items.map(wrap),
      isExecuted: true,
    };
  };

  return {
    $json: json,
    $: look,
    $now: DateTime.now(),
    $today: DateTime.now().startOf("day"),
    $itemIndex: i,
    $input: {
      item: wrap(json),
      first: () => wrap(input[0]),
      last: () => wrap(input.at(-1)),
      all: () => input.map(wrap),
    },
  };
}

/** Runs the code of a step with the names of its scope. */
const call = (code: string, scope: Scope) =>
  new Function(...Object.keys(scope), `"use strict";${code}`)(
    ...Object.values(scope),
  );

const HOLE = /\{\{([^]*?)\}\}(?!\})/g;

/** Fills in every {{ }} in the settings of a step. */
export function fill(value: any, scope: Scope): any {
  if (typeof value === "string") {
    if (!value.startsWith("=")) return value;
    const text = value.slice(1);
    const holes = [...text.matchAll(HOLE)];
    // One hole and nothing around it stays what it is: a number or a list.
    if (holes.length === 1 && holes[0]![0] === text.trim()) {
      return call(`return (${holes[0]![1]})`, scope);
    }
    return text.replace(HOLE, (_, code: string) =>
      String(call(`return (${code})`, scope) ?? ""),
    );
  }
  if (Array.isArray(value)) return value.map((one) => fill(one, scope));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, one]) => [key, fill(one, scope)]),
    );
  }
  return value;
}
