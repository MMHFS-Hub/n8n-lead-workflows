import { isNote, isStart, type Node, type Workflow } from "./engine/run.ts";

export type Finding = {
  level: "danger" | "look" | "good";
  title: string;
  text: string;
  steps: string[];
};

const KEYS =
  /sk-[\w-]{16,}|xox[baprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|gh[pousr]_\w{20,}|Bearer\s+[\w.-]{16,}|AIza[\w-]{30,}/;

/** Steps that only work inside of n8n. All others talk to somebody else. */
const INSIDE =
  /^(code|function|functionItem|if|switch|filter|set|merge|wait|noOp|limit|sort|aggregate|summarize|splitOut|splitInBatches|removeDuplicates|itemLists|dateTime|html|xml|crypto|markdown|executeWorkflow|respondToWebhook|stopAndError|compareDatasets|renameKeys|convertToFile|extractFromFile)$/;

const typeOf = (node: Node) => node.type.split(".").at(-1)!;
const names = (nodes: Node[]) => nodes.map(({ name }) => name);

/** Looks through a workflow for things that go wrong sooner or later. */
export function check(workflow: Workflow & { settings?: Record<string, any> }) {
  const nodes = workflow.nodes.filter((node) => !isNote(node));
  const wires = Object.entries(workflow.connections ?? {});
  const linked = new Set(
    wires.flatMap(([from, kinds]) => {
      const targets = Object.values(kinds)
        .flat(2)
        .flatMap((wire) => (wire ? [wire.node] : []));
      return targets.length ? [from, ...targets] : [];
    }),
  );
  const findings: Finding[] = [];
  const add = (
    level: Finding["level"],
    title: string,
    text: string,
    steps: Node[] = [],
  ) => findings.push({ level, title, text, steps: names(steps) });

  const open = nodes.filter((node) =>
    KEYS.test(JSON.stringify(node.parameters)),
  );
  if (open.length)
    add(
      "danger",
      "A key is written in the file",
      "Everybody who gets this file can use it. Make a new key, and put it into the credentials of n8n.",
      open,
    );

  const outside = nodes.filter(
    (node) =>
      !INSIDE.test(typeOf(node)) &&
      !isStart(node) &&
      !/lmChat|memory|outputParser|embeddings/i.test(typeOf(node)),
  );
  const weak = outside.filter((node) => !node.retryOnFail);
  if (weak.length)
    add(
      "look",
      "One short failure stops everything",
      "These steps talk to other services, and don't try again when one is away for a moment. Switch on “Retry On Fail”.",
      weak,
    );
  else if (outside.length)
    add(
      "good",
      "It tries again",
      "Every step to another service has a second chance.",
    );

  const isAlert = nodes.some((node) => typeOf(node) === "errorTrigger");
  if (!workflow.settings?.["errorWorkflow"] && !isAlert)
    add(
      "look",
      "Nobody hears about a failure",
      "There is no error workflow in the settings. Number 4 of the examples can be one.",
    );

  const doors = nodes.filter(
    (node) =>
      typeOf(node) === "webhook" &&
      (node.parameters["authentication"] ?? "none") === "none",
  );
  if (doors.length)
    add(
      "look",
      "The door is open",
      "Everybody who knows the address can start this. That is right for a form on a website, if the next step checks what comes in.",
      doors,
    );

  const off = nodes.filter(
    (node) => (node as Node & { disabled?: boolean }).disabled,
  );
  if (off.length)
    add(
      "look",
      "Switched off",
      "These steps do nothing. Are they still needed?",
      off,
    );

  const lonely = nodes.filter(
    (node) => !linked.has(node.name) && nodes.length > 1,
  );
  if (lonely.length)
    add(
      "look",
      "No road leads here",
      "These steps are not connected to anything.",
      lonely,
    );

  const nameless = nodes.filter((node) =>
    /^(HTTP Request|Code|If|Set|Edit Fields|Merge|Switch|Function|Webhook|Google Sheets|Slack)\d*$/.test(
      node.name,
    ),
  );
  if (nameless.length > 2)
    add(
      "look",
      "Names that say nothing",
      "In half a year nobody knows what these steps do. A name like “Save the order” helps.",
      nameless,
    );

  if (!findings.some(({ level }) => level !== "good"))
    add(
      "good",
      "Nothing to complain about",
      "This workflow is ready for the night.",
    );
  return findings;
}
