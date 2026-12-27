import type { Item, Services } from "./engine/run.ts";

/** The places outside of n8n. Here they live in the memory of the page. */
export type World = {
  sheets: Record<string, Item[]>;
  messages: { channel: string; text: string }[];
  contacts: Item[];
  /** What the website answers to the visitor. */
  answers: { status: number; body: unknown }[];
  /** Services that are switched off for this run. */
  down: Set<"slack" | "ai" | "sheets">;
};

export const createWorld = (): World => ({
  sheets: { Leads: [], Orders: [] },
  messages: [],
  contacts: [],
  answers: [],
  down: new Set(),
});

const refuse = (name: string) => {
  throw new Error(`${name} does not answer`);
};

export function servicesOf(world: World): Services {
  return {
    googleSheets(settings, input) {
      if (world.down.has("sheets")) refuse("Google Sheets");
      const name = settings["sheetName"].value as string;
      const rows = (world.sheets[name] ??= []);

      if (settings["operation"] === "read") {
        const { lookupColumn, lookupValue } = settings["filtersUI"].values[0];
        const found = rows.filter((row) => row[lookupColumn] === lookupValue);
        return found.slice(0, 1).map((row) => ({ ...row }));
      }

      const { columns } = settings;
      const isAuto = columns.mappingMode === "autoMapInputData";
      for (const item of input) {
        const row = isAuto ? item : columns.value;
        const keys: string[] = columns.matchingColumns ?? [];
        const old = rows.find(
          (one) =>
            keys.length > 0 && keys.every((key) => one[key] === row[key]),
        );
        if (old) Object.assign(old, row);
        else if (settings["operation"] !== "update") rows.push({ ...row });
      }
      return input;
    },

    slack(settings, input) {
      if (world.down.has("slack")) refuse("Slack");
      world.messages.push({
        channel: settings["channelId"].value,
        text: settings["text"],
      });
      return input;
    },

    hubspot(settings, input) {
      const { email, additionalFields } = settings;
      const old = world.contacts.find((contact) => contact["email"] === email);
      if (old) Object.assign(old, additionalFields);
      else world.contacts.push({ email, ...additionalFields });
      return input;
    },

    respondToWebhook(settings, input) {
      world.answers.push({
        status: settings["options"]?.responseCode ?? 200,
        body: settings["responseBody"],
      });
      return input;
    },

    informationExtractor(settings) {
      if (world.down.has("ai")) refuse("The AI");
      return [{ output: readLikeAnAi(settings["text"]) }];
    },
  };
}

const SERVICES: [RegExp, string][] = [
  [/shop|store|e-?commerce|products?|woocommerce/i, "Online store"],
  [/automat|n8n|workflow|zapier/i, "Automation"],
  [/dashboard|web app|platform|portal|saas/i, "Web app"],
  [/website|landing|site|page/i, "Website"],
];
const MONTH =
  "january|february|march|april|may|june|july|august|september|october|november|december";

/**
 * The page has no key for a real AI, and it should not have one. This plays its
 * part: it looks for words and numbers, and answers in the same five fields.
 */
export function readLikeAnAi(text: string) {
  const message = text.replace(/^Name:.*$/m, "");
  const service = SERVICES.find(([words]) => words.test(message))?.[1];
  const budget = message.match(
    /(?:[$€£]\s?\d[\d,.]*\s?k?|\d[\d,.]*\s?(?:dollars|euros?|usd|eur|k\b))/i,
  )?.[0];
  const deadline = message.match(
    new RegExp(
      `(?:before|by|until|in|this|next)\\s+(?:${MONTH}|week|month|\\d+ (?:days|weeks|months)|friday|monday)`,
      "i",
    ),
  )?.[0];
  const words = message.split(/\s+/).filter(Boolean).length;
  const score =
    (service ? 30 : 5) +
    (budget ? 25 : 0) +
    (deadline ? 20 : 0) +
    Math.min(15, Math.round(words * 0.8));
  const known = [
    service && "a clear service",
    budget && "a budget",
    deadline && "a deadline",
  ].filter(Boolean);

  return {
    service: service ?? "Other",
    budget: budget?.replace(/[.,]$/, "") ?? "",
    deadline: deadline ?? "",
    score,
    reason: known.length
      ? `The message names ${known.join(", ").replace(/, ([^,]*)$/, " and $1")}.`
      : "The message does not say what is needed.",
  };
}
