import { readFile } from "node:fs/promises";
import { run } from "../page/engine/run.ts";

/** The engine of the page, used in the same way as the real n8n in n8n.mjs. */
export async function startPage() {
  return {
    async add(file, { start, answers = {} }) {
      const workflow = JSON.parse(await readFile(file, "utf8"));
      const memory = new Map();
      const outside = (settings, input, { name }) => {
        const answer = answers[name];
        if (answer instanceof Error) throw answer;
        return answer ?? input;
      };
      const services = Object.fromEntries(
        [
          "googleSheets",
          "slack",
          "hubspot",
          "respondToWebhook",
          "informationExtractor",
        ].map((kind) => [kind, outside]),
      );

      return async () => {
        const { steps, error } = run(workflow, start, services, memory);

        return {
          error,
          didRun: (name) => steps.some(({ node }) => node.name === name),
          sent: (name) =>
            steps
              .filter(({ node }) => node.name === name)
              .flatMap(({ settings, input }) =>
                input.map((item) => ({ input: item, settings })),
              ),
        };
      };
    },
    stop() {},
  };
}
