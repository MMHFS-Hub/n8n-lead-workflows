# Dakiya

Four n8n workflows for leads and orders. Every lead reaches your team once, and you hear about it when something fails.
You can watch them work, as a little town at night.

**[Post a lead](https://mmhfs-hub.github.io/n8n-lead-workflows/)**

[![A postman on a red bicycle carries a lead from house to house. Each house lights up when its step is done, and at the end the sun rises](docs/dakiya.webp)](https://mmhfs-hub.github.io/n8n-lead-workflows/)

Every house is a step of a real workflow file. Write your own lead, or let a robot write one. Click on a house to see what comes in and what goes out. You can also bring your own n8n file: it becomes a town too, and the postman tells you what could go wrong with it.

> My own project. Dakiya is Urdu for postman. On the page nothing is sent, and your file stays on your computer.

## The workflows

| File                                                       | From                 | To                               |
| ---------------------------------------------------------- | -------------------- | -------------------------------- |
| [1. Website lead](workflows/1-website-lead.json)           | Your website form    | Google Sheets, Slack             |
| [2. AI lead rating](workflows/2-ai-lead-rating.json)       | New row in the sheet | OpenAI, HubSpot, sheet and Slack |
| [3. WooCommerce order](workflows/3-woocommerce-order.json) | Your online shop     | Google Sheets, Slack             |
| [4. Error alert](workflows/4-error-alert.json)             | Any other workflow   | Slack                            |

To use one, download the file. In n8n, make a new workflow, open the menu with the three dots and choose **Import from file**. The green note inside says what to connect, and where.

<details>
<summary>How they look in n8n</summary>

![The website lead: check the form, save the row, answer the visitor, tell the team](docs/website-lead.webp)
![The AI lead rating: the score goes to the sheet and the CRM, and the team hears about the best leads](docs/ai-lead-rating.webp)
![The WooCommerce order: paid orders go to the sheet and to Slack, each one once](docs/woocommerce-order.webp)
![The error alert: one message per problem and hour](docs/error-alert.webp)

</details>

## What they take care of

**1. Website lead**

- Refuses robots and wrong email addresses, and tells the visitor what to correct
- Someone who writes again gets no second row: the old one gets the new message
- The visitor gets an answer even when Slack is down

**2. AI lead rating**

- Finds the service, the budget and the deadline, and gives a score from 0 to 100 with a reason
- Tells the sales team only about the best leads
- When the AI does not answer, a person is asked to read the message

**3. WooCommerce order**

- Waits until the order is paid
- WooCommerce reports an order again after every small change. Here it counts once

**4. Error alert**

- Says which workflow stopped, at which step and why, with a link to the run
- One message per problem and hour, not sixty

A form on a website is open to everyone. So a name like `=IMPORTXML(...)` is saved as text and runs nothing in your sheet, and `<!channel>` in a message does not call your whole team.

## What makes it hard

**The page runs the real files.** A [small engine](page/engine/run.ts) does what n8n does: it reads the wires, fills in the `{{ }}`, remembers what it has seen, and tries again when a service is down. The same 19 tests run in this engine and in the real n8n, version 2 and version 3. So the page can't show anything that n8n would not do.

**A town for every workflow.** The page [plans the streets](page/town/plan.ts) from the wires of the file, also when all steps lie on one pile or the wires go in a circle. The postman never jumps, and no house stands in another one. Tests check both.

**It feels like a model, and stays light.** All houses, trees and the postman are photos of 3D models: once at night, once in the morning, and once with only their lamps on. The page puts them together 60 times a second or more.

**It looks for mistakes in your file:** keys that everybody can read, steps that give up at the first failure, open doors, steps without a wire. See [`page/check.ts`](page/check.ts).

On the page, a simple search for words plays the AI. It says how the answers look, not how clever a real AI is.

## Run it on your computer

You need Node.js 22.18 or newer.

```bash
npm install
npm run dev
```

| Command                | What it does                                         |
| ---------------------- | ---------------------------------------------------- |
| `npm test`             | Runs the workflows in the engine, and plans the town |
| `npm run test:browser` | Posts leads and orders in real Chrome                |
| `npm run types`        | Checks the types                                     |
| `npm run build`        | Builds the page                                      |

And with Docker, the 19 tests in the real n8n:

```bash
docker run --rm -v "$PWD:/work" -w /work --entrypoint node n8nio/n8n --test tests/workflows.test.mjs
```

Only the steps that talk to Google, Slack, HubSpot, OpenAI and the visitor are replaced there, by stand-ins that write down what would have been sent.

## License

[MIT](LICENSE). Use the workflows as you like. The Urdu letters in the logo are from [Noto Nastaliq Urdu](page/fonts/NotoNastaliqUrdu-LICENSE.txt).
