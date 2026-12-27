import type { Leg } from "./trip.ts";
import { along, lengthOf, type Point } from "./plan.ts";
import type { View } from "./view.ts";

const ease = (t: number) => t * t * (3 - 2 * t);

/** Lets the postman ride from door to door. */
export class Ride {
  private readonly view: View;
  private readonly legs: Leg[];
  private readonly events: {
    /** He stands at a door. Every new try of a step is one call. */
    onDoor: (leg: Leg, tries: number, isLast: boolean) => void;
    onEnd: () => void;
  };
  private index = 0;
  private time = 0;
  private tries = 0;
  private isAtDoor = false;
  private done: Point[] = [];
  isOver = false;

  constructor(view: View, legs: Leg[], events: Ride["events"]) {
    this.view = view;
    this.events = events;
    const first = legs[0]!.to;
    // He comes from outside of the town.
    this.legs = legs.map((leg, i) =>
      i ? leg : { ...leg, line: [{ x: first.x - 7, y: first.y }, first] },
    );
    view.trail = [];
    view.rider = {
      x: first.x - 7,
      y: first.y,
      turn: 0,
      way: 0,
      isHidden: false,
    };
  }

  get leg() {
    return this.legs[this.index]!;
  }

  update(passed: number) {
    if (this.isOver) return;
    this.time += passed;
    if (this.isAtDoor) return this.stand();

    const { line, isBack } = this.leg;
    const length = lengthOf(line);
    const lasts = 0.4 + length / (isBack ? 11 : 7.4);
    const t = Math.min(1, this.time / lasts);
    const far = length * ease(t);
    const { rider } = this.view;
    const place = along(line, far);
    rider.way += Math.hypot(place.x - rider.x, place.y - rider.y);
    Object.assign(rider, place);
    if (this.index) this.view.trail = [...this.done, ...upTo(line, far)];

    if (t === 1) {
      this.isAtDoor = true;
      this.time = 0;
      this.tries = 0;
      if (this.index) this.done.push(...line);
      this.stand();
    }
  }

  private stand() {
    const { step } = this.leg;
    if (this.tries < step.tries && this.time >= this.tries * 0.95) {
      this.tries += 1;
      this.events.onDoor(this.leg, this.tries, this.tries === step.tries);
    }
    const lasts = 0.95 * step.tries + (step.error ? 0.9 : 0.25);
    if (this.time < lasts) return;

    this.isAtDoor = false;
    this.time = 0;
    this.index += 1;
    if (this.index === this.legs.length) {
      this.index -= 1;
      this.isOver = true;
      this.events.onEnd();
    }
  }

  /** Everything at once, for people who don't want to wait. */
  finish() {
    if (this.isOver) return;
    const from = this.isAtDoor && this.tries ? this.index + 1 : this.index;
    for (const leg of this.legs.slice(from)) {
      if (leg !== this.legs[0]) this.done.push(...leg.line);
      this.events.onDoor(leg, leg.step.tries, true);
    }
    const last = this.legs.at(-1)!;
    Object.assign(this.view.rider, along(last.line, 1e9));
    this.view.trail = this.done;
    this.isOver = true;
    this.events.onEnd();
  }
}

function upTo(line: Point[], far: number) {
  const part: Point[] = [];
  let sum = 0;
  for (let i = 0; i < line.length; i++) {
    if (i)
      sum += Math.hypot(
        line[i]!.x - line[i - 1]!.x,
        line[i]!.y - line[i - 1]!.y,
      );
    if (sum > far) break;
    part.push(line[i]!);
  }
  const { x, y } = along(line, far);
  return [...part, { x, y }];
}
