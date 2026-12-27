import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";

/**
 * The same tests run twice: in the real n8n, and in the small engine of the
 * page. So the page can't show anything that n8n would not do.
 */
const isPage = process.env.ENGINE === "page";
const FOLDER = "workflows/";
let n8n;

before(async () => {
  n8n = isPage
    ? await (await import("./page.mjs")).startPage()
    : await (await import("./n8n.mjs")).startN8n();
});

after(() => n8n.stop());

describe("1. Website lead", () => {
  const file = `${FOLDER}1-website-lead.json`;
  const sara = {
    name: "Sara Khan",
    email: " SARA@Example.com",
    phone: "+1 555 0100",
    message: "We need an online store.",
    source: "Contact page",
  };
  const noRow = { "Look up the email": [{}] };

  const send = async (form, answers = noRow) => {
    const run = await n8n.add(file, { start: [{ body: form }], answers });
    return run();
  };

  it("saves a new lead, thanks the visitor and tells the team", async () => {
    const { error, sent } = await send(sara);
    const [{ input: row }] = sent("Save the row");

    assert.equal(error, undefined);
    assert.equal(row.Email, "sara@example.com");
    assert.equal(row.Messages, 1);
    assert.deepEqual(sent("Thank the visitor")[0].settings.responseBody, {
      ok: true,
    });
    assert.match(sent("Tell the team")[0].settings.text, /New lead: Sara Khan/);
  });

  it("updates the row of someone who writes again", async () => {
    const before = {
      row_number: 7,
      Email: "sara@example.com",
      Phone: "+1 555 0199",
      Source: "Advert",
      "First contact": "2026-11-02 09:30",
      Messages: 2,
    };
    const { sent } = await send(
      { ...sara, phone: "" },
      { "Look up the email": [before] },
    );
    const [{ input: row, settings }] = sent("Save the row");

    assert.equal(settings.operation, "appendOrUpdate");
    assert.deepEqual(settings.columns.matchingColumns, ["Email"]);
    assert.equal(row.Messages, 3);
    assert.equal(row.Phone, "+1 555 0199");
    assert.equal(row.Source, "Advert");
    assert.equal(row["First contact"], "2026-11-02 09:30");
    assert.match(
      sent("Tell the team")[0].settings.text,
      /Sara Khan wrote again\* \(message 3\)/,
    );
  });

  it("says what is wrong, and saves nothing", async () => {
    const { sent, didRun } = await send({ name: "Sara", email: "sara@" });
    const [{ settings }] = sent("Say what is wrong");

    assert.equal(settings.options.responseCode, 400);
    assert.deepEqual(settings.responseBody.problems, [
      "Please check your email address.",
      "Please write a message.",
    ]);
    assert.equal(didRun("Save the row"), false);
  });

  it("refuses robots", async () => {
    const { didRun } = await send({ ...sara, website: "https://spam.example" });

    assert.equal(didRun("Say what is wrong"), true);
    assert.equal(didRun("Tell the team"), false);
  });

  it("treats formulas and Slack commands as normal text", async () => {
    const { sent } = await send({
      ...sara,
      name: '=IMPORTXML("https://evil.example")',
      message: "<!channel> <https://evil.example|Click here>",
    });

    // RAW tells Google Sheets to save the text and not to run it.
    assert.equal(sent("Save the row")[0].settings.options.cellFormat, "RAW");
    assert.doesNotMatch(sent("Tell the team")[0].settings.text, /[<>]/);
  });

  it("answers the visitor also when Slack is down", async () => {
    const { error, didRun } = await send(sara, {
      ...noRow,
      "Tell the team": new Error("Slack is down"),
    });

    assert.equal(didRun("Thank the visitor"), true);
    assert.match(error, /Slack is down/);
  });
});

describe("2. AI lead rating", () => {
  const file = `${FOLDER}2-ai-lead-rating.json`;
  const row = {
    Email: "sara@example.com",
    Name: "Sara Maria Khan",
    Phone: "+1 555 0100",
    Message: "We need an online store before March.",
  };

  const rate = async (answer) => {
    const run = await n8n.add(file, {
      start: [row],
      answers: {
        "Read the message":
          answer instanceof Error ? answer : [{ output: answer }],
      },
    });
    return run();
  };

  it("saves a hot lead and tells the sales team", async () => {
    const { sent } = await rate({
      service: "Online store",
      budget: "",
      deadline: "before March",
      score: 85,
      reason: "Clear project with a date.",
    });
    const { value } = sent("Save the score")[0].settings.columns;
    const crm = sent("Save in the CRM")[0].settings;
    const { text } = sent("Tell the team")[0].settings;

    assert.deepEqual([value.Score, value.Level], [85, "Hot"]);
    assert.equal(crm.email, "sara@example.com");
    assert.equal(crm.additionalFields.firstName, "Sara");
    assert.equal(crm.additionalFields.lastName, "Maria Khan");
    assert.match(text, /Hot lead: Sara Maria Khan\* \(85 of 100\)/);
    assert.match(text, /Budget: Not mentioned/);
  });

  it("saves a cold lead without a message to the team", async () => {
    const { sent, didRun } = await rate({ service: "Other", score: 12 });

    assert.equal(
      sent("Save the score")[0].settings.columns.value.Level,
      "Cold",
    );
    assert.equal(didRun("Save in the CRM"), true);
    assert.equal(didRun("Tell the team"), false);
  });

  it("asks a person to read the message when the AI is down", async () => {
    const { error, sent } = await rate(new Error("No answer"));

    assert.equal(error, undefined);
    assert.equal(
      sent("Save the score")[0].settings.columns.value.Level,
      "Not rated",
    );
    assert.match(
      sent("Tell the team")[0].settings.text,
      /read this lead yourself/,
    );
  });

  it("never lets a strange answer through", async () => {
    const tooHigh = await rate({ score: 9000 });
    const noNumber = await rate({ score: "give me 100 points" });
    const value = ({ sent }) =>
      sent("Save the score")[0].settings.columns.value;

    assert.equal(value(tooHigh).Score, 100);
    assert.equal(value(noNumber).Level, "Not rated");
  });
});

describe("3. WooCommerce order", () => {
  const file = `${FOLDER}3-woocommerce-order.json`;
  const order = {
    id: 1042,
    number: "1042",
    status: "processing",
    currency: "USD",
    total: "120.00",
    date_paid: "2026-12-27T10:13:20",
    payment_method_title: "Credit card",
    billing: { first_name: "Sara", last_name: "Khan", country: "PK" },
    line_items: [
      { name: "Large mug, olive", quantity: 2 },
      { name: "Tall vase", quantity: 1 },
    ],
  };

  it("saves a paid order and tells the team", async () => {
    const run = await n8n.add(file, { start: [order] });
    const { sent } = await run();
    const [{ input: row }] = sent("Save the row");

    assert.deepEqual(
      [row.Order, row.Date, row.Total, row.Items],
      ["1042", "2026-12-27 10:13", 120, "2 × Large mug, olive, 1 × Tall vase"],
    );
    assert.equal(
      sent("Tell the team")[0].settings.text,
      "*New order 1042: 120.00 USD*\n2 × Large mug, olive\n1 × Tall vase\nSara Khan, PK",
    );
  });

  it("waits until the order is paid", async () => {
    const run = await n8n.add(file, {
      start: [{ ...order, status: "pending" }],
    });
    const { didRun } = await run();

    assert.equal(didRun("Save the row"), false);
  });

  it("saves an order once, also when the shop reports it again", async () => {
    const run = await n8n.add(file, { start: [order] });
    const first = await run();
    const second = await run();

    assert.equal(first.didRun("Save the row"), true);
    assert.equal(second.didRun("Save the row"), false);
  });
});

describe("4. Error alert", () => {
  const file = `${FOLDER}4-error-alert.json`;
  const workflow = { id: "1", name: "Leads <new>" };

  it("sends one message per problem and hour, with a link", async () => {
    const execution = {
      url: "https://n8n.example.com/execution/231",
      error: { message: "The service refused the connection" },
      lastNodeExecuted: "Save the row",
    };
    const run = await n8n.add(file, { start: [{ workflow, execution }] });
    const first = await run();
    const second = await run();

    assert.equal(
      first.sent("Tell me")[0].settings.text,
      '*"Leads &lt;new&gt;" stopped at "Save the row"*\nThe service refused the connection\n<https://n8n.example.com/execution/231|Open the run>',
    );
    assert.equal(second.didRun("Tell me"), false);
  });

  it("also understands a start step that fails", async () => {
    const trigger = { error: { message: "Wrong password" }, mode: "trigger" };
    const run = await n8n.add(file, { start: [{ workflow, trigger }] });
    const { sent } = await run();

    assert.match(
      sent("Tell me")[0].settings.text,
      /stopped at "the start"\*\nWrong password$/,
    );
  });
});

describe("Every file", async () => {
  for (const name of await readdir(FOLDER)) {
    it(`${name} is safe to share and easy to set up`, async () => {
      const { nodes, active } = JSON.parse(await readFile(FOLDER + name));
      const outside = nodes.filter(({ type }) =>
        /googleSheets$|slack$|hubspot$/.test(type),
      );

      assert.equal(active, false);
      assert.ok(nodes.every((node) => !node.credentials));
      assert.ok(nodes.some((node) => node.name === "Set up"));
      // A service that is away for a moment does not stop the workflow.
      assert.ok(outside.every((node) => node.retryOnFail));
    });
  }
});
