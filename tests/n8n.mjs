import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

/** The steps that talk to the outside world. The tests never do that. */
const OUTSIDE = new Set([
  "n8n-nodes-base.googleSheets",
  "n8n-nodes-base.slack",
  "n8n-nodes-base.hubspot",
  "n8n-nodes-base.respondToWebhook",
  "@n8n/n8n-nodes-langchain.informationExtractor",
]);

const isStart = ({ type }) => /\.(webhook|\w+Trigger)$/.test(type);
const isExtra = ({ type }) => /stickyNote$|lmChat/.test(type);
const sentBy = (name) => `${name} (what it gets)`;

/** A new, empty n8n with its own database. */
export async function startN8n(command = "n8n") {
  const folder = await mkdtemp(join(tmpdir(), "n8n-test-"));
  const env = {
    ...process.env,
    N8N_USER_FOLDER: folder,
    N8N_DIAGNOSTICS_ENABLED: "false",
  };
  let count = 0;

  async function n8n(...args) {
    const options = { env, maxBuffer: 64 * 1024 * 1024 };

    try {
      return (await execute(command, args, options)).stdout;
    } catch (error) {
      // A run that stops at a step is a result too, and tests can look at it.
      if (error.stdout?.includes("Execution error:")) return error.stdout;

      const lastLines = String(error.stdout ?? error)
        .trim()
        .split("\n");
      throw new Error(lastLines.slice(-5).join("\n"));
    }
  }

  return {
    /** Adds a workflow and returns a function that runs it once. */
    async add(file, { start, answers = {} }) {
      const workflow = JSON.parse(await readFile(file, "utf8"));
      const id = `test${(count += 1)}`;
      const copy = join(folder, `${id}.json`);

      await writeFile(
        copy,
        JSON.stringify({ ...replaceOutside(workflow, start, answers), id }),
      );
      await n8n("import:workflow", `--input=${copy}`);

      return async () => {
        const output = await n8n("execute", `--id=${id}`, "--rawOutput");
        // The result is between the lines of the log.
        const [result] = output.match(/^\{$[^]*^\}$/m);

        return readResult(JSON.parse(result));
      };
    },
    stop: () => rm(folder, { recursive: true, force: true }),
  };
}

/**
 * Makes a copy of a workflow where every step to the outside is a pair of
 * stand-ins. The first writes down what the real step would have sent. It uses
 * the settings of the real step, so a mistake in those is found too. The second
 * gives the answer that the test wants. All other steps stay as they are.
 */
function replaceOutside(workflow, start, answers) {
  const nodes = [];
  const connections = structuredClone(workflow.connections);

  for (const node of workflow.nodes) {
    if (isExtra(node)) {
      delete connections[node.name];
    } else if (isStart(node)) {
      nodes.push(
        { ...node, ...step("manualTrigger", 1), name: "Start", id: "start" },
        { ...node, ...giveItems(start) },
      );
      connections["Start"] = { main: [[to(node.name)]] };
    } else if (OUTSIDE.has(node.type)) {
      const name = sentBy(node.name);

      nodes.push(
        { ...node, ...writeDown(node.parameters), name, id: `${node.id}-in` },
        { ...node, ...giveItems(answers[node.name]), retryOnFail: false },
      );
      redirect(connections, node.name, name);
      connections[name] = { main: [[to(node.name)]] };
    } else {
      nodes.push(node);
    }
  }

  return { ...workflow, nodes, connections, pinData: {} };
}

const step = (type, typeVersion, parameters = {}) => ({
  type: `n8n-nodes-base.${type}`,
  typeVersion,
  parameters,
});

const to = (node) => ({ node, type: "main", index: 0 });

function redirect(connections, from, target) {
  for (const { main = [] } of Object.values(connections)) {
    for (const wire of main.flat()) {
      if (wire.node === from) wire.node = target;
    }
  }
}

/** Without an answer, a step passes on what it gets, like most real ones. */
function giveItems(answer) {
  if (answer instanceof Error) {
    const message = JSON.stringify(answer.message);
    return step("code", 2, { jsCode: `throw new Error(${message});` });
  }

  const items = answer
    ? JSON.stringify(answer)
    : "$input.all().map(({ json }) => json.input)";

  return step("code", 2, {
    jsCode: `return ${items}.map((json, pairedItem) => ({ json, pairedItem }));`,
  });
}

/** Turns the settings of a step into one object that n8n fills in. */
function writeDown(parameters) {
  return {
    ...step("set", 3.4, {
      mode: "raw",
      jsonOutput: `={{ { settings: ${toCode(parameters)}, input: $json } }}`,
      options: {},
    }),
    onError: undefined,
  };
}

function toCode(value) {
  if (Array.isArray(value)) return `[${value.map(toCode).join(", ")}]`;

  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(
      ([key, item]) => `${JSON.stringify(key)}: ${toCode(item)}`,
    );
    return `{ ${entries.join(", ")} }`;
  }

  if (typeof value !== "string" || !value.startsWith("=")) {
    return JSON.stringify(value) ?? "null";
  }

  // "=Name: {{ $json.Name }}" becomes ["Name: ", ($json.Name)].join("")
  const parts = value.slice(1).split(/\{\{([^]+?)\}\}(?!\})/);
  const code = parts.map((part, index) =>
    index % 2 ? `(${part.trim()})` : JSON.stringify(part),
  );

  return parts.length === 3 && !parts[0] && !parts[2]
    ? code[1]
    : `[${code.join(", ")}].join("")`;
}

/** Makes the long answer of n8n easy to check. */
function readResult({ data }) {
  const { runData, error } = data.resultData;
  const items = (name) =>
    (runData[name] ?? []).flatMap((once) =>
      (once.data?.main ?? []).flat().map((item) => item?.json),
    );

  return {
    error: error?.message,
    didRun: (name) => name in runData,
    /** What a step sent to the outside: its settings and its input. */
    sent: (name) => items(sentBy(name)),
    items,
  };
}
