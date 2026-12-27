/// <reference types="vite/client" />
import "@fontsource/young-serif";
import "@fontsource-variable/onest";
import "./style.css";
import { check } from "./check.ts";
import { find, make, slackText } from "./dom.ts";
import {
  type Item,
  type Memory,
  run,
  type Step,
  type Workflow,
} from "./engine/run.ts";
import { createWorld, servicesOf, type World } from "./services.ts";
import { hasSound, knock, ring, setSound } from "./sound.ts";
import {
  type Case,
  startOf,
  STORIES,
  type Story,
  wordsFor,
} from "./stories.ts";
import { type House, plan, type Town } from "./town/plan.ts";
import { Ride } from "./town/ride.ts";
import { type Leg, tourOf, tripOf } from "./town/trip.ts";
import { flat, picturesOf, View } from "./town/view.ts";

const FILES = import.meta.glob<Workflow>("../workflows/*.json", {
  eager: true,
  import: "default",
});
const fileOf = (story: Story) => FILES[`../workflows/${story.file}.json`]!;

const still = window.matchMedia("(prefers-reduced-motion: reduce)");
const narrow = window.matchMedia("(max-width: 63.99rem)");
const view = new View(find<HTMLCanvasElement>("#canvas"));
const labels = find("#labels");
const bubble = find("#bubble");
const arrived = find("#arrived");
const look = find("#look");
const skip = find("#skip");

let workflow: Workflow;
let story: Story | null = null;
let town: Town;
let ride: Ride | null = null;
let last: Leg | null = null;
/** Steps of this run that are done, by the name of the house. */
const steps = new Map<string, Step>();
const lights = new Map<
  string,
  { since: number; isOn: boolean; isRed: boolean }
>();
const tags = new Map<string, HTMLButtonElement>();
let isWide = true;
let isFree = false;
let morning = 0;

/** What the example workflows know: rows, messages, and what they have seen. */
const worlds = new Map<string, { world: World; memory: Memory }>();
const worldOf = ({ id }: Story) => {
  // The first two workflows work with the same sheet.
  const key = id === "ai" ? "lead" : id;
  if (!worlds.has(key))
    worlds.set(key, { world: createWorld(), memory: new Map() });
  return worlds.get(key)!;
};

// ---------------------------------------------------------------- the town

function build(next: Workflow) {
  workflow = next;
  town = plan(workflow);
  ride = null;
  last = null;
  steps.clear();
  lights.clear();
  view.build(town);
  view.rider.isHidden = true;
  dawn(0);
  isWide = true;
  isFree = false;
  bubble.hidden = true;
  skip.hidden = true;
  find("#stamp").replaceChildren();
  tags.clear();
  labels.replaceChildren(
    ...[...town.houses.values()].map((house) => {
      const tag = make(
        "button",
        { type: "button", className: "tag" },
        house.node.name,
      );
      tag.addEventListener("click", () => showStep(house));
      tags.set(house.node.name, tag);
      return tag;
    }),
  );
  // In the evening only the first house is open.
  for (const { node } of town.start.slice(0, 1)) switchOn(node.name);
  void view.load(picturesOf(town, "-s")).then(() => {
    document.body.dataset["ready"] = "";
    void view.load([...picturesOf(town, ""), "rider-night"]);
  });
  showLook();
  aim(1);
}

/** 1 lets the sun rise, 0 makes it night again. */
function dawn(light: 0 | 1) {
  morning = light;
  document.body.classList.toggle("morning", light === 1);
}

function switchOn(name: string, isRed = false) {
  if (lights.get(name)?.isOn && !isRed) return;
  lights.set(name, { since: performance.now(), isOn: true, isRed });
}

/** A lamp flickers before it burns. */
const FLICKER = [0, 0.8, 0.15, 1, 0.45, 0.9];

/** The part of the screen that no paper covers. */
function freeBox() {
  const { width, height } = view;
  if (narrow.matches)
    return { left: 14, top: 74, right: width - 14, bottom: height - 60 };
  const letter = find("#letter").getBoundingClientRect();
  const papers = arrived.getBoundingClientRect();
  return {
    left: letter.right + 26,
    top: 92,
    right: papers.left - 26,
    bottom: height - 66,
  };
}

function aim(passed: number) {
  const box = freeBox();
  view.focus = {
    x: (box.left + box.right) / 2 / view.width,
    y: (box.top + box.bottom) / 2 / view.height,
  };
  if (isFree) return;
  const near = narrow.matches ? 44 : 64;
  const place = flat(view.rider.x, view.rider.y);
  // Before the first letter the right side is empty, and the town can be bigger.
  const hasPapers = arrived.querySelector(".paper") !== null;
  const all = view.overview(
    narrow.matches
      ? box
      : {
          left: box.left + 10,
          top: 96,
          right: hasPapers ? box.right + 10 : view.width - 36,
          bottom: view.height - 72,
        },
  );
  const goal =
    isWide || view.rider.isHidden
      ? all
      : { x: place.x + 0.7, y: place.y - 1.9, zoom: near };
  const soft = 1 - Math.exp(-passed * (isWide ? 2.2 : 3.6));
  const { camera } = view;
  camera.zoom *= (goal.zoom / camera.zoom) ** soft;
  camera.x += (goal.x - camera.x) * soft;
  camera.y += (goal.y - camera.y) * soft;
}

view.onFrame = (passed) => {
  if (!town) return;
  ride?.update(passed);
  aim(passed);
  view.morning +=
    (morning - view.morning) * (1 - Math.exp(-passed * (morning ? 1.1 : 5)));

  const now = performance.now();
  for (const [name, { since, isOn, isRed }] of lights) {
    const step = Math.floor((now - since) / 70);
    const level = isRed
      ? 0.35 + 0.35 * Math.sin(now / 140)
      : (FLICKER[step] ?? 1);
    view.glow.set(name, isOn ? level : 0);
  }
  place();
};

/** Puts the names and the words of the postman where they belong. */
function place() {
  const { zoom } = view.camera;
  labels.dataset["size"] = zoom > 46 ? "big" : zoom > 13 ? "small" : "none";
  for (const house of town.houses.values()) {
    const p = view.screen(flat(house.x, house.y - 1.02));
    const tag = tags.get(house.node.name)!;
    tag.style.translate = `calc(${p.x}px - 50%) ${p.y}px`;
  }
  if (!bubble.hidden && last) {
    const p = view.screen(flat(last.to.x, last.to.y, 1.95));
    bubble.style.translate = `calc(${p.x}px - 50%) calc(${p.y}px - 100%)`;
  }
}

// ---------------------------------------------------------------- the ride

function start(legs: Leg[], onEnd: () => void) {
  steps.clear();
  lights.clear();
  view.glow.clear();
  dawn(0);
  isWide = still.matches;
  isFree = false;
  tags.forEach((tag) => delete tag.dataset["state"]);
  last = null;
  bubble.hidden = true;
  ride = new Ride(view, legs, {
    onDoor: atDoor,
    onEnd() {
      skip.hidden = true;
      isWide = true;
      showLook();
      onEnd();
    },
  });
  skip.hidden = false;
  showLook();
  void view.load(["rider-dawn"]);
  if (still.matches) ride.finish();
}

function atDoor(leg: Leg, tries: number, isLast: boolean) {
  const { step, to } = leg;
  const name = to.node.name;
  last = leg;
  steps.set(name, step);
  const hasFailed = Boolean(step.error);
  if (hasFailed) {
    switchOn(name, true);
    knock();
  } else {
    switchOn(name);
    for (const { house, of } of town.helpers)
      if (of === to) switchOn(house.node.name);
    ring();
  }
  const tag = tags.get(name)!;
  tag.dataset["state"] = hasFailed ? "failed" : "done";

  const world = story && worldOf(story).world;
  const words = wordsFor(story, step, world, tries, isLast) ?? kindName(to);
  bubble.textContent = words;
  bubble.dataset["state"] = hasFailed ? "failed" : "done";
  bubble.hidden = false;
  if (isLast) deliver(step);
}

const KIND_NAMES: Partial<Record<House["kind"], string>> = {
  post: "It starts here",
  workshop: "Changes the data",
  gate: "Which way?",
  barrier: "Only some may pass",
  clock: "Tells people about it",
  archive: "Saves or reads data",
  hall: "Talks to another program",
  observatory: "An AI thinks about it",
  mast: "Calls another service",
  home: "Answers",
};
const kindName = ({ kind }: House) => KIND_NAMES[kind] ?? "One more step";

skip.addEventListener("click", () => ride?.finish());
look.addEventListener("click", () => {
  isFree = false;
  isWide = !isWide;
  showLook();
});
function showLook() {
  look.hidden = !ride || ride.isOver;
  look.textContent = isWide ? "Follow the postman" : "See the whole town";
}

// ---------------------------------------------------------------- the letter

const form = find<HTMLFormElement>("#form");

function open(next: Story) {
  story = next;
  build(fileOf(next));
  selectTab(next.id);
  find("#title").textContent = next.title;
  find("#text").textContent = next.text;
  document.body.dataset["mode"] = "story";

  const inputs = next.fields.map(({ name, label, isLong }) => {
    const input = isLong
      ? make("textarea", { name, rows: 3, required: false })
      : make("input", { name, type: "text", autocomplete: "off" });
    return make("label", {}, make("span", {}, label), input);
  });
  const buttons = next.cases.map((one) => {
    const button = make(
      "button",
      { type: "button", className: "case" },
      one.name,
    );
    button.addEventListener("click", () => {
      write(one);
      post(one);
    });
    return button;
  });
  const [main] = next.cases;
  form.replaceChildren(
    ...inputs,
    make("button", { type: "submit", className: "main" }, next.button),
    make(
      "fieldset",
      { className: "cases" },
      make("legend", {}, "Or see what happens with"),
      ...buttons.slice(1),
    ),
  );
  form.onsubmit = (event) => {
    event.preventDefault();
    post(main!, values());
  };
  write(main!);
  showArrived();
}

function values() {
  return Object.fromEntries(
    [...new FormData(form)].map(([key, value]) => [key, String(value)]),
  );
}

function write(one: Case) {
  for (const input of form.querySelectorAll<HTMLInputElement>("[name]")) {
    input.value = String(one.start[input.name] ?? "");
  }
}

const isBefore = new Set<string>();

function post(one: Case, written: Record<string, string> = {}) {
  const current = story!;
  const { world, memory } = worldOf(current);
  const file = fileOf(current);
  const [main] = current.cases;
  // "Again" only makes sense after the first time.
  const key = `${current.id}/${main!.name}`;
  if (one !== main && /again/i.test(one.name) && !isBefore.has(key)) {
    world.down.clear();
    run(file, startOf(current, main!, {}), servicesOf(world), memory);
  }
  if (one === main || /again/i.test(one.name)) isBefore.add(key);

  world.down = new Set(one.down);
  world.answers = [];
  world.messages = [];
  const before = structuredClone(world.sheets);
  const result = run(
    file,
    startOf(current, one, written),
    servicesOf(world),
    memory,
  );
  papers = [];
  marks = { world, before };
  stampLetter();
  if (narrow.matches) window.scrollTo({ top: 0, behavior: "smooth" });

  start(tripOf(result, town), () => {
    if (result.error) {
      papers.push(brokenPaper(current, result.steps.at(-1)!));
      showArrived();
    } else {
      setTimeout(() => dawn(1), 350);
      bubble.hidden = true;
    }
  });
  showArrived();
}

function stampLetter() {
  const stamp = find("#stamp");
  const time = new Date().toTimeString().slice(0, 5);
  stamp.replaceChildren(
    make("span", {}, "Dakiya"),
    make("b", {}, time),
    make("span", {}, "Night post"),
  );
  stamp.classList.remove("new");
  void stamp.offsetWidth;
  stamp.classList.add("new");
}

// ---------------------------------------------------------------- what arrives

let papers: HTMLElement[] = [];
let marks: { world: World; before: Record<string, Item[]> } | null = null;

function showArrived() {
  if (!story) return;
  const heading = make("h2", {}, "What has arrived");
  arrived.replaceChildren(
    heading,
    ...(papers.length
      ? papers.toReversed()
      : [
          make(
            "p",
            { className: "nothing" },
            ride && !ride.isOver
              ? "He is on his way."
              : "Nothing yet. Post the letter and follow him.",
          ),
        ]),
  );
}

const COLUMNS: Record<string, string[]> = {
  Leads: ["Name", "Messages", "Score", "Last contact"],
  Orders: ["Order", "Customer", "Total", "Items"],
};

function deliver(step: Step) {
  const { world } = marks ?? {};
  if (!world || step.error) return;
  const type = step.node.type.split(".").at(-1);
  const paper = (kind: string, title: string, ...children: Node[]) => {
    papers.push(
      make(
        "article",
        { className: `paper ${kind}` },
        make("h3", {}, title),
        ...children,
      ),
    );
    showArrived();
  };

  if (type === "respondToWebhook") {
    const { responseBody, options } = step.settings;
    const problems: string[] = responseBody.problems ?? [];
    paper(
      "answer",
      "Answer to the visitor",
      problems.length
        ? make("ul", {}, ...problems.map((one) => make("li", {}, one)))
        : make("p", {}, "Thank you, we have your message."),
      make(
        "code",
        {},
        `${options?.responseCode ?? 200} ${JSON.stringify(responseBody.problems ? { ok: false } : responseBody)}`,
      ),
    );
  }
  if (type === "slack") {
    const { channelId, text } = step.settings;
    paper(
      "chat",
      `Slack, ${channelId.value}`,
      make("p", {}, ...slackText(text)),
    );
  }
  if (type === "hubspot") {
    const { email, additionalFields: more } = step.settings;
    paper(
      "crm",
      "Contact in HubSpot",
      make(
        "p",
        {},
        make("strong", {}, `${more.firstName} ${more.lastName}`),
        make("br"),
        email,
      ),
    );
  }
  if (type === "googleSheets" && step.settings["operation"] !== "read") {
    const name = step.settings["sheetName"].value as string;
    const auto = step.settings["columns"].mappingMode === "autoMapInputData";
    const row = auto ? step.input[0]! : step.settings["columns"].value;
    const all = world.sheets[name] ?? [];
    const shown = all.length ? all : [row];
    const hasScore = shown.some((one) => "Score" in one);
    const columns = COLUMNS[name]!.filter((column) =>
      column === "Score" ? hasScore : !(hasScore && column === "Last contact"),
    );
    const id = name === "Leads" ? "Email" : "Order";
    papers = papers.filter((one) => !one.classList.contains("sheet"));
    paper(
      "sheet",
      `Google Sheet, ${name}`,
      make(
        "table",
        {},
        make("tr", {}, ...columns.map((column) => make("th", {}, column))),
        ...shown
          .slice(-4)
          .map((one) =>
            make(
              "tr",
              one[id] === row[id] ? { className: "new" } : {},
              ...columns.map((column) =>
                make("td", {}, String(one[column] ?? "")),
              ),
            ),
          ),
      ),
    );
  }
}

function brokenPaper(current: Story, step: Step) {
  const button = make(
    "button",
    { type: "button", className: "case" },
    "See what workflow 4 does now",
  );
  button.addEventListener("click", () => {
    const alert = STORIES.find(({ id }) => id === "alert")!;
    open(alert);
    post(alert.cases[0]!);
  });
  return make(
    "article",
    { className: "paper broken" },
    make("h3", {}, `It stops at ${step.node.name}`),
    make(
      "p",
      {},
      `He knocked ${step.tries} times. ${
        current.id === "lead"
          ? "The visitor already has the answer, and the lead is saved in the sheet."
          : ""
      }`,
    ),
    button,
  );
}

function showStep(house: House) {
  const { node } = house;
  const step = steps.get(node.name);
  const back = make("button", { type: "button", className: "case" }, "Back");
  back.addEventListener("click", () =>
    story ? showArrived() : showFindings(),
  );
  const data = (title: string, value: unknown) => [
    make("h3", {}, title),
    make("pre", {}, JSON.stringify(value, null, 2)),
  ];
  const code = node.parameters["jsCode"] as string | undefined;
  arrived.replaceChildren(
    make("h2", {}, node.name),
    back,
    make(
      "article",
      { className: "paper step" },
      make("p", {}, `n8n step: ${node.type.split(".").at(-1)}`),
      ...(step && story
        ? [
            ...data("What comes in", step.input[0] ?? {}),
            ...(step.error
              ? [make("h3", {}, "What goes wrong"), make("p", {}, step.error)]
              : data(
                  "What goes out",
                  step.output.flat()[0] ?? "Nothing. The way ends here.",
                )),
          ]
        : []),
      ...(code
        ? [make("h3", {}, "The code of this step"), make("pre", {}, code)]
        : []),
      ...(!code && !(step && story)
        ? data("Its settings", node.parameters)
        : []),
    ),
  );
  arrived.scrollTop = 0;
}

// ---------------------------------------------------------------- your own file

const input = find<HTMLInputElement>("#file");
input.addEventListener("change", () => {
  if (input.files?.[0]) void openFile(input.files[0]);
  input.value = "";
});
addEventListener("dragover", (event) => {
  event.preventDefault();
  document.body.dataset["drop"] = "";
});
addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) delete document.body.dataset["drop"];
});
addEventListener("drop", (event) => {
  event.preventDefault();
  delete document.body.dataset["drop"];
  const file = event.dataTransfer?.files[0];
  if (file) void openFile(file);
});

function openOwn(problem = "") {
  selectTab("own");
  if (story || problem || !workflow) {
    find("#title").textContent = "Your own workflow as a town";
    find("#text").textContent =
      problem ||
      "In n8n, open the menu with the three dots and choose Download. Then bring the file here. It stays on your computer.";
    const choose = make(
      "button",
      { type: "button", className: "main" },
      "Choose a file",
    );
    choose.addEventListener("click", () => input.click());
    form.replaceChildren(choose);
  }
}

async function openFile(file: File) {
  try {
    const data = JSON.parse(await file.text()) as Workflow;
    if (!Array.isArray(data.nodes) || !data.connections || !data.nodes.length) {
      return openOwn(
        "This is not a workflow from n8n. It needs “nodes” and “connections”.",
      );
    }
    showOwn(data, file.name.replace(/\.json$/, ""));
  } catch {
    openOwn("This file can't be read. Please download it from n8n again.");
  }
}

function showOwn(data: Workflow, name: string) {
  story = null;
  build(data);
  selectTab("own");
  document.body.dataset["mode"] = "own";
  const count = data.nodes.filter(
    ({ type }) => !type.endsWith("stickyNote"),
  ).length;
  find("#title").textContent = data.name || name;
  find("#text").textContent =
    `${count} ${count === 1 ? "step" : "steps"} and ${town.roads.length} roads. Click on a name to see what is inside. Nothing is sent, and nothing leaves your computer.`;
  const go = make(
    "button",
    { type: "button", className: "main" },
    "Ride through it",
  );
  const tour = () => start(tripOf(tourOf(town), town), () => dawn(1));
  go.addEventListener("click", tour);
  const other = make(
    "button",
    { type: "button", className: "case" },
    "Another file",
  );
  other.addEventListener("click", () => input.click());
  form.replaceChildren(go, make("div", { className: "cases" }, other));
  showFindings();
}

function showFindings() {
  arrived.replaceChildren(
    make("h2", {}, "What the postman noticed"),
    ...check(workflow).map(({ level, title, text, steps: names }) =>
      make(
        "article",
        { className: `paper finding ${level}` },
        make("h3", {}, title),
        make("p", {}, text),
        names.length > 0 &&
          make(
            "p",
            { className: "names" },
            names.slice(0, 6).join(", ") +
              (names.length > 6 ? ` and ${names.length - 6} more` : ""),
          ),
      ),
    ),
  );
}

// ---------------------------------------------------------------- the header

const tabs = new Map<string, HTMLButtonElement>();
for (const one of STORIES) addTab(one.id, one.tab, () => open(one));
addTab("own", "Your own file", () => openOwn());

function addTab(id: string, text: string, onClick: () => void) {
  const tab = make("button", { type: "button" }, text);
  tab.addEventListener("click", onClick);
  tabs.set(id, tab);
  find("#tabs").append(tab);
}
function selectTab(id: string) {
  tabs.forEach((tab, key) =>
    tab.setAttribute("aria-pressed", String(key === id)),
  );
}

const sound = find("#sound");
sound.addEventListener("click", async () => {
  await setSound(!hasSound());
  sound.setAttribute("aria-pressed", String(hasSound()));
  sound.textContent = hasSound() ? "Sound on" : "Sound off";
});

// The town can be pulled around, and made bigger with the wheel.
const canvas = find("#canvas");
let held: { x: number; y: number } | null = null;
canvas.addEventListener("pointerdown", (event) => {
  held = { x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", (event) => {
  if (!held) return;
  view.camera.x -= (event.clientX - held.x) / view.camera.zoom;
  view.camera.y -= (event.clientY - held.y) / view.camera.zoom;
  held = { x: event.clientX, y: event.clientY };
  isFree = true;
});
for (const name of ["pointerup", "pointercancel"] as const)
  canvas.addEventListener(name, () => (held = null));
canvas.addEventListener(
  "wheel",
  (event) => {
    if (narrow.matches) return;
    event.preventDefault();
    const { camera } = view;
    const zoom = Math.min(
      110,
      Math.max(14, camera.zoom * Math.exp(-event.deltaY * 0.0016)),
    );
    // The point under the mouse stays where it is.
    const dx = event.clientX - view.width * view.focus.x;
    const dy = event.clientY - view.height * view.focus.y;
    camera.x += dx / camera.zoom - dx / zoom;
    camera.y += dy / camera.zoom - dy / zoom;
    camera.zoom = zoom;
    isFree = true;
  },
  { passive: false },
);

open(STORIES[0]!);
