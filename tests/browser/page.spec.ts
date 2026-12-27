import { expect, type Page, test } from "@playwright/test";

let problems: string[] = [];
test.beforeEach(async ({ page }) => {
  problems = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("response", (answer) => {
    if (answer.status() >= 400) problems.push(answer.url());
  });
  await page.goto("/");
  await expect(page.locator("body")).toHaveAttribute("data-ready", "");
});
test.afterEach(() => expect(problems).toEqual([]));

const press = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();
const paper = (page: Page, kind: string) => page.locator(`.paper.${kind}`);

test("a visitor posts his own lead", async ({ page }) => {
  await page.getByLabel("Name").fill("Ali Raza");
  await page.getByLabel("Email").fill("ali@example.com");
  await page.getByLabel("Message").fill("Can you build a booking page?");
  await press(page, "Post it");

  await expect(paper(page, "answer")).toContainText("we have your message");
  await expect(paper(page, "sheet").locator(".new")).toContainText("Ali Raza");
  await expect(paper(page, "chat")).toContainText(
    "Can you build a booking page?",
  );

  await page.getByLabel("Email").fill("ali@example");
  await press(page, "Post it");
  await expect(paper(page, "answer")).toContainText("400");
  await expect(paper(page, "chat")).toHaveCount(0);
});

test("a formula stays a text", async ({ page }) => {
  await press(page, "A trick");
  await expect(paper(page, "sheet")).toContainText("=IMPORTXML(");
  await expect(paper(page, "chat")).toContainText("<!channel>");
});

test("Slack is down, and workflow 4 tells about it", async ({ page }) => {
  await press(page, "Slack is down");
  await expect(paper(page, "answer")).toContainText("we have your message");
  await expect(paper(page, "broken")).toContainText("3 times");
  await expect(
    page.locator('.tag[data-state="failed"]', { hasText: "Tell the team" }),
  ).toBeVisible();

  await press(page, "See what workflow 4 does now");
  await expect(paper(page, "chat")).toContainText("Tell the team");
});

test("only good leads reach the sales team", async ({ page }) => {
  await press(page, "AI rating");
  await press(page, "Rate it");
  await expect(paper(page, "chat")).toHaveCount(1);
  await press(page, "Give me 100 points");
  await expect(paper(page, "sheet")).toHaveCount(1);
  await expect(paper(page, "chat")).toHaveCount(0);
});

test("the same order counts once", async ({ page }) => {
  await press(page, "Shop order");
  await press(page, "Send the order");
  await expect(paper(page, "chat")).toHaveCount(1);
  await press(page, "The same order again");
  await expect(paper(page, "chat")).toHaveCount(0);
});

test("a file of the visitor becomes a town", async ({ page }) => {
  await press(page, "Your own file");
  await page
    .locator("#file")
    .setInputFiles("workflows/3-woocommerce-order.json");
  await expect(page.locator(".tag")).toHaveCount(7);
  await expect(page.locator("h1")).toContainText("Paid WooCommerce order");
  await press(page, "Ride through it");
  await expect(page.locator('.tag[data-state="done"]')).toHaveCount(7);

  await page.locator("#file").setInputFiles({
    name: "holiday.json",
    mimeType: "application/json",
    buffer: Buffer.from("[1, 2, 3]"),
  });
  await expect(page.locator("#text")).toContainText("not a workflow from n8n");
});
