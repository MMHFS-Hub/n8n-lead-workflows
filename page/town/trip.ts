import type { Run, Step } from "../engine/run.ts";
import type { House, Point, Town } from "./plan.ts";

/** One ride: along a line to a house, where something happens. */
export type Leg = {
  line: Point[];
  to: House;
  step: Step;
  /** He rides back to a fork before he takes the other road. */
  isBack: boolean;
};

/** Turns a run into rides. n8n finishes one branch before it starts the next. */
export function tripOf(run: Run, town: Town): Leg[] {
  const legs: Leg[] = [];
  const cameFrom = new Map<string, string>();
  let here: string | null = null;

  for (const step of run.steps) {
    const to = town.houses.get(step.node.name)!;
    const from = step.from?.name;
    if (!from || here === null) {
      legs.push({ line: [to, to], to, step, isBack: false });
    } else {
      const back: Point[] = [];
      let place: string = here;
      while (place !== from) {
        const before = cameFrom.get(place);
        if (!before) break;
        back.push(...roadLine(town, before, place).toReversed());
        place = before;
      }
      legs.push({
        line: [...back, ...roadLine(town, from, step.node.name)],
        to,
        step,
        isBack: back.length > 0,
      });
      cameFrom.set(step.node.name, from);
    }
    here = step.node.name;
  }
  return legs;
}

const roadLine = (town: Town, from: string, to: string) =>
  town.roads.find(
    (road) => road.from.node.name === from && road.to.node.name === to,
  )?.line ?? [town.houses.get(from)!, town.houses.get(to)!];

/** Visits every house once, for a file that this page can't run. */
export function tourOf(town: Town): Run {
  const steps: Step[] = [];
  const seen = new Set<string>();
  const visit = (house: House, from?: string) => {
    if (seen.has(house.node.name)) return;
    seen.add(house.node.name);
    steps.push({
      node: house.node,
      from: from ? { name: from, exit: 0 } : undefined,
      input: [],
      settings: {},
      output: [],
      tries: 1,
    });
    town.roads
      .filter((road) => road.from === house)
      .sort((a, b) => b.to.y - a.to.y)
      .forEach((road) => visit(road.to, house.node.name));
  };
  for (const house of town.start) visit(house);
  return { steps };
}
