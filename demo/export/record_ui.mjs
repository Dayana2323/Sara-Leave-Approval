/**
 * Record the interactive Sara demo UI with real clicks (Playwright video).
 * Output: demo/export/assets/ui-capture.webm
 */
import playwright from "/Users/ppdayana/Desktop/Recordly Repo/Recordly/node_modules/playwright/index.js";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = playwright?.chromium ? playwright : require("/Users/ppdayana/Desktop/Recordly Repo/Recordly/node_modules/playwright");
const browserType = chromium || playwright.chromium;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "assets", "ui-video");
const BASE = process.env.DEMO_URL || "http://127.0.0.1:4173/?record=1";

async function pause(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function main() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    recordVideo: { dir: OUT_DIR, size: { width: 1920, height: 1080 } },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);

  console.log("Opening", BASE);
  await page.goto(BASE, { waitUntil: "networkidle" });

  // Intro appears briefly, then record mode auto-enters the Teams UI
  await pause(1200);
  await page.waitForSelector("#btnSendRequest", { state: "visible" });
  await pause(800);

  // Highlight default casual leave chip (already selected) and Send
  await page.locator(".prompt-chip.active").first().click({ force: true }).catch(() => {});
  await pause(500);
  await page.locator("#btnSendRequest").click();
  console.log("Clicked Send");

  // Wait for confirmation buttons
  await page.waitForSelector("#employeeActions:not([hidden])", { state: "visible" });
  await pause(700);
  await page.locator("#btnConfirmYes").click();
  console.log("Clicked Yes, submit");

  await page.waitForFunction(() => window.document.body.innerText.includes("Submitted"));
  await pause(900);

  // Manager view
  await page.locator('.view-tab[data-view="manager"]').click();
  console.log("Opened Manager view");
  await page.waitForSelector("#approvalCard:not([hidden])", { state: "visible" });
  await pause(1000);
  await page.locator("#btnApprove").click();
  console.log("Clicked Approve");
  await page.waitForFunction(() => window.document.body.innerText.includes("Approved"));
  await pause(900);

  // Back to employee notification
  await page.locator('.view-tab[data-view="employee"]').click();
  await pause(1200);

  // Zoho record
  await page.locator('.view-tab[data-view="zoho"]').click();
  console.log("Opened Zoho view");
  await page.waitForSelector("#viewZoho:not([hidden])", { state: "visible" });
  await pause(1800);

  await context.close();
  await browser.close();

  const files = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith(".webm"));
  if (!files.length) throw new Error("No Playwright video was written");
  const src = path.join(OUT_DIR, files[0]);
  const dest = path.join(__dirname, "assets", "ui-capture.webm");
  fs.copyFileSync(src, dest);
  console.log("Saved", dest);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
