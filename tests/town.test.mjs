import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { check } from "../page/check.ts";
import { run } from "../page/engine/run.ts";
import { createWorld, servicesOf } from "../page/services.ts";
import { startOf, STORIES, wordsFor } from "../page/stories.ts";
import { lengthOf, plan } from "../page/town/plan.ts";
import { tourOf, tripOf } from "../page/town/trip.ts";

const read = async (name) =>
  JSON.parse(await readFile(`workflows/${name}`, "utf8"));
const files = await Promise.all((await readdir("workflows")).map(read));

const node = (name, x, y, more = {}) => ({
  name,
  type: "n8n-nodes-base.code",
  position: [x, y],
  parameters: {},
  ...more,
});
const start = { type: "n8n-nodes-base.webhook" };
const wires = (...pairs) => {
  const connections = {};
  for (const [from, to] of pairs) {
    connections[from] ??= { main: [[]] };
    connections[from].main[0].push({ node: to, type: "main", index: 0 });
  }
  return connections;
};

/** Somebody put all steps on one pile, with a loop and two starts. */
const pile = {
  name: "Pile",
  nodes: [
    node("In", 0, 0, start),
    node("Two", 5, 0),
    node("Three", 0, 5),
    node("Four", 0, 0),
    node("Five", 0, 0),
    node("Clock", 0, 0, { type: "n8n-nodes-base.scheduleTrigger" }),
  ],
  connections: wires(
    ["In", "Two"],
    ["Two", "Three"],
    ["Two", "Four"],
    ["Four", "Two"],
    ["Clock", "Five"],
    ["Five", "Three"],
  ),
};

describe("The town", () => {
  for (const workflow of [...files, pile]) {
    const town = plan(workflow);
    const houses = [...town.houses.values()];

    it(`gives every step of "${workflow.name}" a house with enough room`, () => {
      const walkers = workflow.nodes.filter(
        ({ type }) => !type.endsWith("stickyNote"),
      );
      assert.equal(houses.length, walkers.length);
      houses.forEach((a, i) => {
        for (const b of houses.slice(i + 1)) {
          const isApart = Math.abs(a.x - b.x) > 2.5 || Math.abs(a.y - b.y) > 4;
          assert.ok(isApart, `${a.node.name} stands in ${b.node.name}`);
        }
      });
    });

    it(`builds a road for every wire of "${workflow.name}"`, () => {
      const count = Object.values(workflow.connections)
        .flatMap(({ main = [] }) => main.flat())
        .filter(Boolean).length;
      const double = workflow.name.startsWith("2.") ? 1 : 0;
      assert.equal(town.roads.length, count - double);
      assert.ok(town.roads.every(({ length }) => length > 3));
    });

    it(`lets the postman reach every house of "${workflow.name}"`, () => {
      const legs = tripOf(tourOf(town), town);
      const helpers = town.helpers.map(({ house }) => house);
      assert.equal(legs.length, houses.length - helpers.length);
      // He never jumps: every ride starts where the last one ended.
      legs.slice(1).forEach((leg, i) => {
        if (town.start.includes(leg.to)) return;
        const [before] = [legs[i].line.at(-1)];
        const gap = lengthOf([before, leg.line[0]]);
        assert.ok(gap < 0.01, `${leg.to.node.name}: ${gap}`);
      });
    });
  }
});

describe("The stories of the page", () => {
  const play = (story, one, world, memory) => {
    const file = files.find(({ name }) => name.startsWith(story.file[0]));
    world.down = new Set(one.down);
    const result = run(
      file,
      startOf(story, one, {}),
      servicesOf(world),
      memory,
    );
    return { result, names: result.steps.map(({ node }) => node.name) };
  };

  for (const story of STORIES) {
    for (const one of story.cases) {
      it(`${story.tab}: the postman has words for every step of "${one.name}"`, () => {
        const world = createWorld();
        const { result } = play(story, one, world, new Map());
        for (const step of result.steps) {
          const isLast = step === result.steps.at(-1);
          const words = wordsFor(story, step, world, step.tries, isLast);
          assert.ok(words && !/undefined|null|NaN/.test(words), step.node.name);
        }
      });
    }
  }

  const [lead, ai, order, alert] = STORIES;

  it("a new lead arrives at three places", () => {
    const world = createWorld();
    play(lead, lead.cases[0], world, new Map());
    assert.equal(world.sheets.Leads.length, 1);
    assert.equal(world.messages.length, 1);
    assert.deepEqual(world.answers, [{ status: 200, body: { ok: true } }]);
  });

  it("the same person has one row", () => {
    const [world, memory] = [createWorld(), new Map()];
    play(lead, lead.cases[0], world, memory);
    play(lead, lead.cases[1], world, memory);
    assert.equal(world.sheets.Leads.length, 1);
    assert.equal(world.sheets.Leads[0].Messages, 2);
  });

  it("a visitor has the answer even when Slack is down", () => {
    const world = createWorld();
    const { result } = play(lead, lead.cases.at(-1), world, new Map());
    assert.equal(world.answers.length, 1);
    assert.match(result.error, /Slack/);
    assert.equal(result.steps.at(-1).tries, 3);
    assert.equal(
      wordsFor(lead, result.steps.at(-1), world, 2, true),
      "Slack does not answer. Try 2 of 3",
    );
  });

  it("only a clear project wakes up the sales team", () => {
    const rung = ai.cases.map((one) => {
      const world = createWorld();
      play(ai, one, world, new Map());
      return world.messages.length;
    });
    assert.deepEqual(rung, [1, 0, 0, 1]);
  });

  it("an order and a problem count once", () => {
    for (const story of [order, alert]) {
      const [world, memory] = [createWorld(), new Map()];
      play(story, story.cases[0], world, memory);
      play(story, story.cases[1], world, memory);
      assert.equal(world.messages.length, 1);
    }
  });
});

describe("The check of a file", () => {
  const titles = (workflow) => check(workflow).map(({ title }) => title);

  it("has nothing bad to say about the examples but what they are", () => {
    for (const workflow of files) {
      const bad = check(workflow).filter(({ level }) => level === "danger");
      assert.deepEqual(bad, []);
      assert.ok(titles(workflow).includes("It tries again"));
    }
  });

  it("finds a key, a weak step and a step without a road", () => {
    const workflow = {
      ...pile,
      nodes: [
        ...pile.nodes,
        node("Call", 9, 9, {
          type: "n8n-nodes-base.httpRequest",
          parameters: { header: "Bearer abcdefghijklmnop1234567890" },
        }),
      ],
    };
    const found = titles(workflow);
    assert.ok(found.includes("A key is written in the file"));
    assert.ok(found.includes("One short failure stops everything"));
    assert.ok(found.includes("No road leads here"));
    assert.ok(found.includes("The door is open"));
  });
});
