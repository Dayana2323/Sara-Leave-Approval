/**
 * Record interactive Sara demo.
 * First ~50s: intro + full Teams chat conversation (scrolling up is OK).
 * Then: manager approve, notify, Zoho.
 */
const path = require("path");
const fs = require("fs");
const { chromium } = require("/Users/ppdayana/Desktop/Recordly Repo/Recordly/node_modules/playwright");

const OUT_DIR = path.join(__dirname, "assets", "ui-video");
const BASE = process.env.DEMO_URL || "http://127.0.0.1:4173/";

const DEFAULT_SCENES = {
  intro: 10,
  employeeBeforeSend: 5,
  afterSend: 12,
  afterConfirm: 8,
  showConversation: 10,
  managerBeforeApprove: 6,
  afterApprove: 3,
  employeeNotify: 8,
  zoho: 4,
};

const scenes = process.env.SCENE_SECONDS
  ? JSON.parse(process.env.SCENE_SECONDS)
  : DEFAULT_SCENES;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function timedScene(name, seconds, work) {
  const budgetMs = Math.max(0, Number(seconds) || 0) * 1000;
  const started = Date.now();
  console.log(`▶ ${name} (${(budgetMs / 1000).toFixed(2)}s)`);
  await work();
  const used = Date.now() - started;
  const remain = budgetMs - used;
  if (remain > 40) await pause(remain);
  else if (remain < -300) console.warn(`⚠ ${name} overran by ${(-remain / 1000).toFixed(2)}s`);
  console.log(`■ ${name} done (actual ${((Date.now() - started) / 1000).toFixed(2)}s)`);
}

/** Scroll chat so the entire Teams conversation can be seen (older messages go up). */
async function revealFullConversation(page) {
  await page.evaluate(async () => {
    const el = document.getElementById("employeeMessages");
    if (!el) return;
    el.scrollTop = 0;
    await new Promise((r) => setTimeout(r, 700));
    const start = el.scrollTop;
    const end = el.scrollHeight;
    const steps = 24;
    for (let i = 1; i <= steps; i++) {
      el.scrollTop = start + ((end - start) * i) / steps;
      await new Promise((r) => setTimeout(r, 90));
    }
    el.scrollTop = el.scrollHeight;
  });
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
  page.setDefaultTimeout(60000);

  console.log("Opening", BASE);
  console.log("Scene seconds:", scenes);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForSelector("#btnStartDemo", { state: "visible" });

  await timedScene("intro", scenes.intro, async () => {
    // Full introductory page on screen
  });

  await timedScene("employeeBeforeSend", scenes.employeeBeforeSend, async () => {
    await page.locator("#introAudioEnabled").uncheck({ force: true }).catch(() => {});
    await page.locator("#btnStartDemo").click();
    await page.waitForSelector("#btnSendRequest", { state: "visible" });
    const mute = page.locator("#btnToggleMute");
    if (await mute.count()) {
      const label = await mute.textContent();
      if (label && /Mute audio/i.test(label)) await mute.click();
    }
    await pause(400);
    await page.locator('.prompt-chip:has-text("Casual leave (2 days)")').click();
  });

  await timedScene("afterSend", scenes.afterSend, async () => {
    await pause(400);
    await page.locator("#btnSendRequest").click();
    console.log("Clicked Send");
    // Wait until the full Sara confirmation ask is on screen
    await page.waitForFunction(
      () => document.body.innerText.includes("Yes, submit") || document.body.innerText.includes("Please confirm"),
      { timeout: 20000 }
    );
    await page.waitForSelector("#employeeActions:not([hidden])", { state: "visible" });
    // Let the latest messages settle; older ones may scroll up
    await page.evaluate(() => {
      const el = document.getElementById("employeeMessages");
      if (el) el.scrollTop = el.scrollHeight;
    });
  });

  await timedScene("afterConfirm", scenes.afterConfirm, async () => {
    await pause(1000);
    await page.locator("#btnConfirmYes").click();
    console.log("Clicked Yes, submit");
    await page.waitForFunction(() => document.body.innerText.includes("Submitted"), { timeout: 15000 });
    await page.evaluate(() => {
      const el = document.getElementById("employeeMessages");
      if (el) el.scrollTop = el.scrollHeight;
    });
  });

  // Show the entire Teams conversation (scroll from top to bottom)
  await timedScene("showConversation", scenes.showConversation, async () => {
    await revealFullConversation(page);
  });

  await timedScene("managerBeforeApprove", scenes.managerBeforeApprove, async () => {
    await page.locator('.view-tab[data-view="manager"]').click();
    await page.waitForSelector("#approvalCard:not([hidden])", { state: "visible" });
    const reviewMs = Math.max(1200, scenes.managerBeforeApprove * 1000 - 2000);
    await pause(reviewMs);
    await page.locator("#btnApprove").click();
    console.log("Clicked Approve");
    // Wait until the employee chat notification exists in the DOM (not just the manager pill)
    await page.waitForFunction(() => {
      const chat = document.getElementById("employeeMessages");
      return chat && /Good news|has been\s+approved/i.test(chat.innerText);
    }, { timeout: 15000 });
  });

  await timedScene("afterApprove", scenes.afterApprove, async () => {
    // Brief beat on manager approved card
  });

  await timedScene("employeeNotify", scenes.employeeNotify, async () => {
    await page.locator('.view-tab[data-view="employee"]').click();
    await page.waitForSelector("#viewEmployee:not([hidden])", { state: "visible" });

    // Force the approval notification bubble into view
    await page.waitForFunction(() => {
      const chat = document.getElementById("employeeMessages");
      return chat && /Good news|has been\s+approved/i.test(chat.innerText);
    }, { timeout: 10000 });

    await page.evaluate(() => {
      const chat = document.getElementById("employeeMessages");
      if (!chat) return;
      const messages = chat.querySelectorAll(".msg");
      const last = messages[messages.length - 1];
      if (last) last.scrollIntoView({ behavior: "smooth", block: "center" });
      chat.scrollTop = chat.scrollHeight;
    });

    // Keep the notification on screen so it is clearly visible in the video
    await pause(2500);
  });

  await timedScene("zoho", scenes.zoho, async () => {
    await page.locator('.view-tab[data-view="zoho"]').click();
    await page.waitForSelector("#viewZoho:not([hidden])", { state: "visible" });
  });

  await context.close();
  await browser.close();

  const files = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith(".webm"));
  if (!files.length) throw new Error("No Playwright video was written");
  const src = path.join(OUT_DIR, files[0]);
  const dest = path.join(__dirname, "assets", "ui-capture.webm");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  console.log("Saved", dest);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
