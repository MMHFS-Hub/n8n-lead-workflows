# n8n workflows for leads and orders

Four workflows that you can import into n8n.
Every lead and every order reaches your team, once, and nothing gets lost when a service is down.

| Workflow                                                                     | From                 | To                               |
| ---------------------------------------------------------------------------- | -------------------- | -------------------------------- |
| [1. Website lead](#1-website-lead-to-google-sheets-and-slack)                | Your website form    | Google Sheets, Slack             |
| [2. AI lead rating](#2-ai-reads-the-message-and-rates-the-lead)              | New row in the sheet | OpenAI, HubSpot, sheet and Slack |
| [3. WooCommerce order](#3-paid-woocommerce-order-to-google-sheets-and-slack) | Your online shop     | Google Sheets, Slack             |
| [4. Error alert](#4-tell-me-when-a-workflow-fails)                           | Any other workflow   | Slack                            |

## Use them

1. Download a file from [`workflows/`](workflows)
2. In n8n, make a new workflow, open the menu with the three dots and choose **Import from file**
3. Follow the steps in the green note. They say what to connect, and where

Each workflow has an example inside, so you can see it work before you send real data.

## 1. Website lead to Google Sheets and Slack

![The workflow checks the form, saves the row, answers the visitor and tells the team](docs/website-lead.webp)

- Refuses robots and wrong email addresses, and tells the visitor what to correct
- Someone who writes again gets no second row: the old one gets the new message
- The visitor gets an answer even when Slack is down

## 2. AI reads the message and rates the lead

![The AI reads the message, the score goes to the sheet and the CRM, and the team hears about the best leads](docs/ai-lead-rating.webp)

- Finds the service, the budget and the deadline, and gives a score from 0 to 100 with a reason
- Saves the person in HubSpot, and the score in the sheet
- Tells the sales team only about the best leads
- When the AI does not answer, a person is asked to read the message

## 3. Paid WooCommerce order to Google Sheets and Slack

![Paid orders go to the sheet and to Slack, each one once](docs/woocommerce-order.webp)

- Waits until the order is paid
- WooCommerce reports an order again after every small change. Here it counts once

## 4. Tell me when a workflow fails

![An error becomes one message in Slack per problem and hour](docs/error-alert.webp)

- Says which workflow stopped, at which step and why, with a link to the run
- One message per problem and hour, not sixty

## What strangers can't do

A form on a website is open to everyone. These two things are easy to forget, and both have a test here:

- **Run a formula in your sheet.** A name like `=IMPORTXML(...)` is saved as text.
- **Call your whole team in Slack.** `<!channel>` in a message is only text.

The AI also gets told that the message is only a text to rate. And whatever it answers, the next step accepts nothing but a number from 0 to 100.

## The tests

19 tests run the workflows in a real n8n, version 2 and version 3. Only the steps that talk to Google, Slack, HubSpot, OpenAI and the visitor are replaced, by stand-ins that write down what would have been sent. You need Docker:

```bash
docker run --rm -v "$PWD:/work" -w /work --entrypoint node n8nio/n8n --test tests/workflows.test.mjs
```

## Need something like this?

I connect n8n with the tools you already use, and hand it over tested and explained.

**Muhammad Hammad**, full stack developer: [Fiverr](https://www.fiverr.com/hammadwebexpert) · [CodesKitchen](https://codeskitchen.com) · [more projects](https://github.com/MMHFS-Hub)

## License

[MIT](LICENSE). Use the workflows as you like.
