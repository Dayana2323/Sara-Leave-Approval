/**
 * Leave Approval AI Agent — Simulated Demo
 * Scripted UI only. No Azure, Teams, Zoho, or OpenRouter calls.
 */

const EMPLOYEE = {
  name: "Palki Sharma",
  id: "EMP001",
  dept: "Finance",
  manager: "Priya",
  balance: 12,
};

/**
 * Suggested prompts the employee can choose from.
 * kind: "apply" → confirm → manager flow
 * kind: "info"  → answer only, stay ready for another prompt
 */
const PROMPTS = [
  {
    id: "casual-2day",
    chip: "Casual leave (2 days)",
    text: "Hi, I want to apply for two days of casual leave on 16 and 17 November.",
    kind: "apply",
    leave: {
      type: "Casual Leave",
      fromLabel: "Mon, 16 Nov 2026",
      toLabel: "Tue, 17 Nov 2026",
      datesShort: "16–17 Nov 2026",
      mgrDates: "16 Nov 2026 – 17 Nov 2026",
      fromZoho: "16-Nov-2026",
      toZoho: "17-Nov-2026",
      days: 2,
      daysLabel: "2 days",
      halfDay: null,
      reason: null,
      understood: [
        "Leave type: Casual Leave",
        "Dates: 16 and 17 November 2026",
        "Duration: 2 days",
      ],
      missing: false,
    },
  },
  {
    id: "sick-tomorrow",
    chip: "Sick leave tomorrow",
    text: "I need sick leave tomorrow.",
    kind: "apply",
    leave: {
      type: "Sick Leave",
      fromLabel: "Wed, 12 Nov 2026",
      toLabel: "Wed, 12 Nov 2026",
      datesShort: "12 Nov 2026",
      mgrDates: "12 Nov 2026",
      fromZoho: "12-Nov-2026",
      toZoho: "12-Nov-2026",
      days: 1,
      daysLabel: "1 day",
      halfDay: null,
      reason: null,
      understood: [
        "Leave type: Sick Leave",
        "Date: tomorrow (12 November 2026)",
        "Duration: 1 full day",
      ],
      missing: false,
    },
  },
  {
    id: "half-day",
    chip: "Half-day casual leave",
    text: "Apply casual leave tomorrow, first half.",
    kind: "apply",
    leave: {
      type: "Casual Leave",
      fromLabel: "Wed, 12 Nov 2026 (first half)",
      toLabel: "Wed, 12 Nov 2026 (first half)",
      datesShort: "12 Nov 2026 (first half)",
      mgrDates: "12 Nov 2026 · First half",
      fromZoho: "12-Nov-2026",
      toZoho: "12-Nov-2026",
      days: 0.5,
      daysLabel: "0.5 day (first half)",
      halfDay: "first",
      reason: null,
      understood: [
        "Leave type: Casual Leave",
        "Date: tomorrow (12 November 2026)",
        "Session: First half",
      ],
      missing: false,
    },
  },
  {
    id: "privilege",
    chip: "Privilege leave (3 days)",
    text: "Please apply privilege leave from 24 to 26 November.",
    kind: "apply",
    leave: {
      type: "Privilege Leave",
      fromLabel: "Tue, 24 Nov 2026",
      toLabel: "Thu, 26 Nov 2026",
      datesShort: "24–26 Nov 2026",
      mgrDates: "24 Nov 2026 – 26 Nov 2026",
      fromZoho: "24-Nov-2026",
      toZoho: "26-Nov-2026",
      days: 3,
      daysLabel: "3 days",
      halfDay: null,
      reason: null,
      understood: [
        "Leave type: Privilege Leave",
        "Dates: 24 to 26 November 2026",
        "Duration: 3 days",
      ],
      missing: false,
    },
  },
  {
    id: "missing-dates",
    chip: "Ask without dates",
    text: "I want to apply for casual leave.",
    kind: "apply",
    leave: {
      type: "Casual Leave",
      fromLabel: "Mon, 16 Nov 2026",
      toLabel: "Tue, 17 Nov 2026",
      datesShort: "16–17 Nov 2026",
      mgrDates: "16 Nov 2026 – 17 Nov 2026",
      fromZoho: "16-Nov-2026",
      toZoho: "17-Nov-2026",
      days: 2,
      daysLabel: "2 days",
      halfDay: null,
      reason: null,
      understood: ["Leave type: Casual Leave", "Dates: not provided yet"],
      missing: true,
      followUpText: "16 and 17 November",
      followUpUnderstood: [
        "Leave type: Casual Leave",
        "Dates: 16 and 17 November 2026",
        "Duration: 2 days",
      ],
    },
  },
  {
    id: "leave-types",
    chip: "Show my leave types",
    text: "What leave types do I have, and what’s my balance?",
    kind: "info",
  },
  {
    id: "help",
    chip: "How do I apply?",
    text: "Help — how do I apply for leave?",
    kind: "info",
  },
  {
    id: "with-reason",
    chip: "Leave with reason",
    text: "Apply casual leave on 20 November for a family function.",
    kind: "apply",
    leave: {
      type: "Casual Leave",
      fromLabel: "Fri, 20 Nov 2026",
      toLabel: "Fri, 20 Nov 2026",
      datesShort: "20 Nov 2026",
      mgrDates: "20 Nov 2026",
      fromZoho: "20-Nov-2026",
      toZoho: "20-Nov-2026",
      days: 1,
      daysLabel: "1 day",
      halfDay: null,
      reason: "Family function",
      understood: [
        "Leave type: Casual Leave",
        "Date: 20 November 2026",
        "Duration: 1 day",
        "Reason: Family function",
      ],
      missing: false,
    },
  },
];

/** @typedef {'idle'|'awaitingConfirm'|'submitted'|'approved'|'rejected'|'cancelled'} DemoStatus */

const NARRATION = {
  intro:
    "Welcome to Sara, the Leave Approval A I Agent. " +
    "Purpose: employees apply for leave by chatting in Microsoft Teams, instead of filling long H R forms. " +
    "Usage: Sara understands the leave type and dates, confirms before submitting, and sends the request to the manager. " +
    "Outcome: the employee is notified, and in the real product the leave is stored in Zoho People. " +
    "This interactive demo is simulated. A separate two-minute explainer video is also available in the demo export folder. " +
    "Next, you will try employee chat, manager approval, notification, and an illustrative Zoho record.",
  employeeStart:
    "You are in the employee view as Palki Sharma from Finance. Purpose of this step: show how an employee asks for leave in simple chat. Choose any leave prompt below, then click Send. Sara will read the message and prepare a clear request summary.",
  afterUnderstand:
    "Sara understood the leave request and matched it to the employee profile, including employee I D, department, manager, and leave balance. Next comes confirmation, so nothing is submitted by accident.",
  awaitingConfirm:
    "Please review the leave summary carefully. Click Yes, submit to send the request to the manager, or No, cancel to stop. In this demo, nothing is written to live Zoho.",
  submitted:
    "The leave request is now pending. Usage tip: open the Manager view to continue. There, Priya can approve or reject the request, just like a real approval inbox.",
  managerView:
    "This is the manager experience. Purpose: give managers a simple place to decide. Priya can see the employee name, leave type, dates, and number of days, then Approve or Reject. In production, Zoho’s workflow would drive this step.",
  approved:
    "The leave has been approved. The employee now receives a clear notification in chat. Open the Zoho Record view to see the illustrative leave entry with approved status.",
  rejected:
    "The leave has been rejected. The employee is notified in chat with a clear update. Open the Zoho Record view to see the illustrative rejected status.",
  zohoView:
    "This Zoho People leave record is for demonstration only. It shows employee name, leave type, start date, end date, number of days, and approval status. No real Zoho A P I call was made.",
  infoDone:
    "Sara answered with helpful leave guidance in simple language. You can pick another prompt and continue exploring how employees would use the agent day to day.",
  cancelled:
    "The request was cancelled on purpose. Nothing was applied. Click Reset Demo when you want to start the walkthrough again from the beginning.",
};

const state = {
  /** @type {DemoStatus} */
  status: "idle",
  view: "employee",
  busy: false,
  selectedPromptId: "casual-2day",
  /** @type {typeof PROMPTS[0]['leave'] | null} */
  activeLeave: null,
  demoStarted: false,
  introPlaying: false,
  audioMuted: false,
  lastNarrationKey: "employeeStart",
};

const el = {
  introScreen: document.getElementById("introScreen"),
  introAudioEnabled: document.getElementById("introAudioEnabled"),
  introCaption: document.getElementById("introCaption"),
  btnStartDemo: document.getElementById("btnStartDemo"),
  btnReplayIntro: document.getElementById("btnReplayIntro"),
  app: document.getElementById("app"),
  narratorCaption: document.getElementById("narratorCaption"),
  btnToggleMute: document.getElementById("btnToggleMute"),
  btnReplayNarration: document.getElementById("btnReplayNarration"),
  employeeMessages: document.getElementById("employeeMessages"),
  employeeInput: document.getElementById("employeeInput"),
  employeeActions: document.getElementById("employeeActions"),
  employeeHint: document.getElementById("employeeHint"),
  promptPicker: document.getElementById("promptPicker"),
  promptChips: document.getElementById("promptChips"),
  btnSendRequest: document.getElementById("btnSendRequest"),
  btnConfirmYes: document.getElementById("btnConfirmYes"),
  btnConfirmNo: document.getElementById("btnConfirmNo"),
  btnApprove: document.getElementById("btnApprove"),
  btnReject: document.getElementById("btnReject"),
  btnReset: document.getElementById("btnReset"),
  managerEmpty: document.getElementById("managerEmpty"),
  approvalCard: document.getElementById("approvalCard"),
  approvalActions: document.getElementById("approvalActions"),
  approvalResult: document.getElementById("approvalResult"),
  approvalStatusPill: document.getElementById("approvalStatusPill"),
  managerHint: document.getElementById("managerHint"),
  mgrBadge: document.getElementById("mgrBadge"),
  mgrListPreview: document.getElementById("mgrListPreview"),
  listPreview: document.getElementById("listPreview"),
  stageTitle: document.getElementById("stageTitle"),
  stageSub: document.getElementById("stageSub"),
  railAvatar: document.getElementById("railAvatar"),
  zohoStatus: document.getElementById("zohoStatus"),
  zohoRecordId: document.getElementById("zohoRecordId"),
  zohoFootnote: document.getElementById("zohoFootnote"),
  mgrLeaveType: document.getElementById("mgrLeaveType"),
  mgrLeaveDates: document.getElementById("mgrLeaveDates"),
  mgrLeaveDays: document.getElementById("mgrLeaveDays"),
  mgrLeaveBalance: document.getElementById("mgrLeaveBalance"),
  zohoLeaveType: document.getElementById("zohoLeaveType"),
  zohoStart: document.getElementById("zohoStart"),
  zohoEnd: document.getElementById("zohoEnd"),
  zohoDays: document.getElementById("zohoDays"),
};

/** Browser speech narration (no audio files required). Works best in Chrome. */
const Narrator = {
  supported: typeof window !== "undefined" && "speechSynthesis" in window,
  speakingIntro: false,

  stop() {
    if (!this.supported) return;
    window.speechSynthesis.cancel();
  },

  pickVoice() {
    const voices = window.speechSynthesis.getVoices();
    return (
      voices.find((v) => /en-IN/i.test(v.lang) && /female|zira|samantha|google/i.test(v.name)) ||
      voices.find((v) => /en-IN/i.test(v.lang)) ||
      voices.find((v) => /en-GB/i.test(v.lang)) ||
      voices.find((v) => /^en/i.test(v.lang)) ||
      null
    );
  },

  speak(text, { captionEl, key, force = false } = {}) {
    if (captionEl) captionEl.textContent = text;
    if (key) state.lastNarrationKey = key;
    if (!this.supported) {
      if (captionEl) captionEl.textContent = text + " (Audio not supported in this browser — captions only.)";
      return;
    }
    if (state.audioMuted && !force) return;

    this.stop();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.02;
    utter.pitch = 1;
    const voice = this.pickVoice();
    if (voice) utter.voice = voice;
    window.speechSynthesis.speak(utter);
  },

  explain(key, captionEl = el.narratorCaption) {
    const text = NARRATION[key];
    if (!text) return;
    this.speak(text, { captionEl, key });
  },
};

if (Narrator.supported) {
  window.speechSynthesis.onvoiceschanged = () => Narrator.pickVoice();
}

const RECORD_MODE = new URLSearchParams(window.location.search).has("record");
// Keep chat replies readable on camera so the full Teams conversation can be seen
const SLEEP_SCALE = RECORD_MODE ? 0.75 : 1;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(80, ms * SLEEP_SCALE)));
}

function getSelectedPrompt() {
  return PROMPTS.find((p) => p.id === state.selectedPromptId) || PROMPTS[0];
}

function currentLeave() {
  return state.activeLeave || getSelectedPrompt().leave || PROMPTS[0].leave;
}

function balanceAfter(days) {
  const left = Math.max(0, EMPLOYEE.balance - days);
  return `${left} days (illustrative)`;
}

function syncLeaveDetails() {
  const leave = currentLeave();
  if (!leave) return;
  if (el.mgrLeaveType) el.mgrLeaveType.textContent = leave.type;
  if (el.mgrLeaveDates) el.mgrLeaveDates.textContent = leave.mgrDates;
  if (el.mgrLeaveDays) el.mgrLeaveDays.textContent = String(leave.daysLabel || leave.days);
  if (el.mgrLeaveBalance) el.mgrLeaveBalance.textContent = balanceAfter(leave.days);
  if (el.zohoLeaveType) el.zohoLeaveType.textContent = leave.type;
  if (el.zohoStart) el.zohoStart.textContent = leave.fromZoho;
  if (el.zohoEnd) el.zohoEnd.textContent = leave.toZoho;
  if (el.zohoDays) el.zohoDays.textContent = String(leave.days);
}

function setProgress(activeStep) {
  document.querySelectorAll(".progress-step").forEach((node) => {
    const step = Number(node.dataset.step);
    node.classList.remove("current", "done");
    if (step < activeStep) node.classList.add("done");
    if (step === activeStep) node.classList.add("current");
  });
  document.querySelectorAll(".progress-line").forEach((line, index) => {
    line.classList.toggle("done", index + 1 < activeStep);
  });
}

function progressForStatus(status) {
  switch (status) {
    case "idle":
      return 1;
    case "awaitingConfirm":
      return 2;
    case "submitted":
      return 3;
    case "approved":
    case "rejected":
      return 4;
    case "cancelled":
      return 2;
    default:
      return 1;
  }
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function setVisible(node, visible) {
  if (!node) return;
  node.hidden = !visible;
  node.setAttribute("aria-hidden", visible ? "false" : "true");
}

function switchView(view) {
  state.view = view;

  document.querySelectorAll(".view").forEach((section) => {
    const isActive = section.id === `view${capitalize(view)}`;
    section.classList.toggle("active", isActive);
    section.hidden = !isActive;
  });

  document.querySelectorAll(".view-tab").forEach((tab) => {
    const on = tab.dataset.view === view;
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", String(on));
  });

  document.querySelectorAll(".chat-list-item").forEach((item) => {
    item.classList.toggle("active", item.dataset.go === view);
  });

  if (view === "employee") {
    el.stageTitle.textContent = "Leave Approval AI Agent";
    el.stageSub.textContent = "Employee view · Palki Sharma (EMP001)";
    el.railAvatar.textContent = "PS";
  } else if (view === "manager") {
    el.stageTitle.textContent = "Priya · Leave Approvals";
    el.stageSub.textContent = "Manager view · Simulated approval inbox";
    el.railAvatar.textContent = "PR";
  } else {
    el.stageTitle.textContent = "Zoho People · Leave Record";
    el.stageSub.textContent = "Illustrative record · Not a live Zoho update";
    el.railAvatar.textContent = "ZH";
  }

  refreshChrome();
}

function switchViewAndNarrate(view) {
  const previous = state.view;
  switchView(view);
  if (!state.demoStarted || previous === view) return;
  if (view === "manager") Narrator.explain("managerView");
  if (view === "zoho") Narrator.explain("zohoView");
}

function appendMessage({ role, html, avatar }) {
  const row = document.createElement("div");
  row.className = `msg ${role}`;

  const av = document.createElement("div");
  av.className = `avatar ${role === "agent" ? "bot" : ""}`;
  av.textContent = avatar;

  const body = document.createElement("div");
  body.className = "msg-body";
  body.innerHTML = html;

  row.appendChild(av);
  row.appendChild(body);
  el.employeeMessages.appendChild(row);
  el.employeeMessages.scrollTop = el.employeeMessages.scrollHeight;
  return row;
}

function showTyping() {
  return appendMessage({
    role: "agent",
    avatar: "SA",
    html: `<div class="msg-label">Sara · Leave Approval AI Agent</div><div class="typing" aria-label="Agent is typing"><i></i><i></i><i></i></div>`,
  });
}

function replaceTyping(node, html) {
  node.querySelector(".msg-body").innerHTML = html;
}

function renderPromptChips() {
  el.promptChips.innerHTML = "";
  PROMPTS.forEach((prompt) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "prompt-chip" + (prompt.id === state.selectedPromptId ? " active" : "");
    btn.textContent = prompt.chip;
    btn.dataset.promptId = prompt.id;
    btn.disabled = state.status !== "idle" || state.busy;
    btn.addEventListener("click", () => selectPrompt(prompt.id));
    el.promptChips.appendChild(btn);
  });
}

function selectPrompt(id) {
  if (state.status !== "idle" || state.busy) return;
  state.selectedPromptId = id;
  const prompt = getSelectedPrompt();
  el.employeeInput.value = prompt.text;
  renderPromptChips();
  el.employeeHint.innerHTML = `Selected: <strong>${prompt.chip}</strong>. Click <strong>Send</strong> when ready.`;
}

function setEmployeeControls() {
  const canSend = state.status === "idle" && !state.busy;
  el.btnSendRequest.disabled = !canSend;
  el.employeeInput.disabled = state.status !== "idle";
  setVisible(el.promptPicker, state.status === "idle");
  renderPromptChips();

  const showConfirm = state.status === "awaitingConfirm" && !state.busy;
  setVisible(el.employeeActions, showConfirm);
  el.btnConfirmYes.disabled = !showConfirm;
  el.btnConfirmNo.disabled = !showConfirm;
}

function updateManagerPanel() {
  const hasRequest =
    state.status === "submitted" ||
    state.status === "approved" ||
    state.status === "rejected";

  setVisible(el.managerEmpty, !hasRequest);
  setVisible(el.approvalCard, hasRequest);
  syncLeaveDetails();

  if (!hasRequest) {
    setVisible(el.mgrBadge, false);
    el.mgrListPreview.textContent = "Manager inbox (simulated)";
    el.managerHint.textContent = "Waiting for a leave request from the employee view.";
    return;
  }

  const leave = currentLeave();

  if (state.status === "submitted") {
    setVisible(el.mgrBadge, true);
    el.mgrListPreview.textContent = `1 pending · ${leave.type}`;
    el.managerHint.textContent = "Review Palki’s request, then Approve or Reject.";
    el.approvalStatusPill.textContent = "Pending approval";
    el.approvalStatusPill.className = "pill pending";
    setVisible(el.approvalActions, true);
    setVisible(el.approvalResult, false);
    el.btnApprove.disabled = false;
    el.btnReject.disabled = false;
  } else if (state.status === "approved") {
    setVisible(el.mgrBadge, false);
    el.mgrListPreview.textContent = `Approved · ${leave.type}`;
    el.managerHint.textContent = "Request approved. Check Employee and Zoho views next.";
    el.approvalStatusPill.textContent = "Approved";
    el.approvalStatusPill.className = "pill approved";
    setVisible(el.approvalActions, false);
    setVisible(el.approvalResult, true);
    el.approvalResult.className = "approval-result ok";
    el.approvalResult.textContent =
      "Approved (simulated). Palki will receive a notification in the Employee view. No Zoho workflow was triggered.";
  } else if (state.status === "rejected") {
    setVisible(el.mgrBadge, false);
    el.mgrListPreview.textContent = `Rejected · ${leave.type}`;
    el.managerHint.textContent = "Request rejected. Check Employee and Zoho views.";
    el.approvalStatusPill.textContent = "Rejected";
    el.approvalStatusPill.className = "pill rejected";
    setVisible(el.approvalActions, false);
    setVisible(el.approvalResult, true);
    el.approvalResult.className = "approval-result bad";
    el.approvalResult.textContent =
      "Rejected (simulated). Palki will receive a notification in the Employee view. No Zoho workflow was triggered.";
  }
}

function updateZohoPanel() {
  syncLeaveDetails();

  if (state.status === "idle" || state.status === "awaitingConfirm" || state.status === "cancelled") {
    el.zohoStatus.innerHTML = `<span class="status-chip draft">Not submitted yet</span>`;
    el.zohoRecordId.textContent = "—";
    el.zohoFootnote.textContent =
      "Submit and approve the leave in the Employee and Manager views to populate this illustrative record.";
    return;
  }

  if (state.status === "submitted") {
    el.zohoStatus.innerHTML = `<span class="status-chip pending">Pending approval</span>`;
    el.zohoRecordId.textContent = "SIM-LEAVE-2026-001 (fictional)";
    el.zohoFootnote.textContent =
      "Illustrative pending record. In production, Zoho People would route this to Priya. No real API call was made.";
    return;
  }

  if (state.status === "approved") {
    el.zohoStatus.innerHTML = `<span class="status-chip approved">Approved</span>`;
    el.zohoRecordId.textContent = "SIM-LEAVE-2026-001 (fictional)";
    el.zohoFootnote.textContent =
      "Illustrative approved record for demo recording. This is simulated data — Zoho was not updated.";
    return;
  }

  if (state.status === "rejected") {
    el.zohoStatus.innerHTML = `<span class="status-chip rejected">Rejected</span>`;
    el.zohoRecordId.textContent = "SIM-LEAVE-2026-001 (fictional)";
    el.zohoFootnote.textContent =
      "Illustrative rejected record for demo recording. This is simulated data — Zoho was not updated.";
  }
}

function refreshChrome() {
  setProgress(
    state.view === "zoho" &&
      (state.status === "approved" || state.status === "rejected" || state.status === "submitted")
      ? 5
      : progressForStatus(state.status)
  );
  setEmployeeControls();
  updateManagerPanel();
  updateZohoPanel();

  if (state.status === "idle") {
    el.listPreview.textContent = "Sara · Leave assistant";
    const prompt = getSelectedPrompt();
    el.employeeHint.innerHTML = `Choose a prompt (selected: <strong>${prompt.chip}</strong>), then click <strong>Send</strong>.`;
  } else if (state.status === "awaitingConfirm") {
    el.listPreview.textContent = "Please confirm your leave request";
    el.employeeHint.innerHTML =
      "Review the summary, then click <strong>Yes, submit</strong> or <strong>No, cancel</strong>.";
  } else if (state.status === "submitted") {
    el.listPreview.textContent = "Leave submitted · awaiting Priya";
    el.employeeHint.innerHTML =
      "Request submitted. Open the <strong>Manager</strong> view to continue the demo.";
  } else if (state.status === "approved") {
    el.listPreview.textContent = "Leave approved by Priya";
    el.employeeHint.innerHTML =
      "Approval notification delivered. Open <strong>Zoho Record</strong> for the illustrative entry.";
  } else if (state.status === "rejected") {
    el.listPreview.textContent = "Leave rejected by Priya";
    el.employeeHint.innerHTML =
      "Rejection notification delivered. Open <strong>Zoho Record</strong> for the illustrative entry.";
  } else if (state.status === "cancelled") {
    el.listPreview.textContent = "Request cancelled";
    el.employeeHint.innerHTML =
      "Request cancelled. Click <strong>Reset Demo</strong> to start again.";
  }
}

function employeeCardHtml() {
  return `<div class="summary-card">
    <strong>${EMPLOYEE.name}</strong><br/>
    Employee ID: ${EMPLOYEE.id}<br/>
    Department: ${EMPLOYEE.dept}<br/>
    Reporting manager: ${EMPLOYEE.manager}<br/>
    Leave balance: ${EMPLOYEE.balance} days
  </div>`;
}

function confirmCardHtml(leave) {
  return `<div class="summary-card">
    <strong>${leave.type}</strong><br/>
    ${leave.fromLabel === leave.toLabel ? leave.fromLabel : `${leave.fromLabel} to ${leave.toLabel}`}<br/>
    ${leave.daysLabel} · Manager: ${EMPLOYEE.manager}
    ${leave.reason ? `<br/>Reason: ${leave.reason}` : ""}
  </div>`;
}

async function handleInfoPrompt(prompt) {
  const typing = showTyping();
  await sleep(800);

  if (prompt.id === "leave-types") {
    replaceTyping(
      typing,
      `<div class="msg-label">Sara · Leave Approval AI Agent</div>
       <p>I can apply leave for you in Zoho People (simulated). Here are your leave types:</p>
       <ul>
         <li><strong>Casual Leave</strong> (balance: 12)</li>
         <li><strong>Sick Leave</strong> (balance: 8)</li>
         <li><strong>Privilege Leave</strong> (balance: 15)</li>
       </ul>
       <p>Try: <em>“apply casual leave on 16 and 17 November”</em> or pick another prompt below.</p>
       <p style="font-size:12px;color:#616161"><em>Simulated balances — not live Zoho data.</em></p>`
    );
  } else {
    replaceTyping(
      typing,
      `<div class="msg-label">Sara · Leave Approval AI Agent</div>
       <p>Here’s how to ask me for leave:</p>
       <ul>
         <li>“apply casual leave on 16 and 17 November”</li>
         <li>“sick leave tomorrow”</li>
         <li>“casual leave tomorrow, first half”</li>
         <li>“privilege leave from 24 to 26 November”</li>
         <li>“what are my leave types?”</li>
       </ul>
       <p>I’ll confirm with you before anything is submitted. Pick a prompt chip and click <strong>Send</strong>.</p>`
    );
  }

  state.status = "idle";
  state.busy = false;
  refreshChrome();
  Narrator.explain("infoDone");
}

async function handleApplyPrompt(prompt) {
  let leave = { ...prompt.leave };
  state.activeLeave = leave;

  const typing = showTyping();
  await sleep(900);

  const list = leave.understood.map((line) => `<li><strong>${line.split(":")[0]}:</strong>${line.slice(line.indexOf(":") + 1)}</li>`).join("");

  replaceTyping(
    typing,
    `<div class="msg-label">Sara · Leave Approval AI Agent</div>
     <p>Got it, Palki. I’ve understood your request as follows:</p>
     <ul>${list}</ul>
     <p>Let me pull up your employee details (simulated)…</p>`
  );

  await sleep(700);
  const typing2 = showTyping();
  await sleep(850);

  if (leave.missing) {
    replaceTyping(
      typing2,
      `<div class="msg-label">Sara · Leave Approval AI Agent</div>
       <p>Here’s what I found for you:</p>
       ${employeeCardHtml()}
       <p style="margin-top:10px"><strong>Which date(s) do you want leave for?</strong></p>
       <p style="font-size:12px;color:#616161"><em>Simulated follow-up — same behaviour as the real Sara bot when dates are missing.</em></p>`
    );

    await sleep(600);
    appendMessage({
      role: "user",
      avatar: "PS",
      html: `<div class="msg-label">Palki Sharma</div><p>${leave.followUpText}</p>`,
    });

    leave = {
      ...leave,
      missing: false,
      understood: leave.followUpUnderstood,
    };
    state.activeLeave = leave;

    const typing3 = showTyping();
    await sleep(850);
    replaceTyping(
      typing3,
      `<div class="msg-label">Sara · Leave Approval AI Agent</div>
       <p>Thanks — I’ve got the dates now.</p>
       <ul>
         ${leave.understood.map((line) => `<li><strong>${line.split(":")[0]}:</strong>${line.slice(line.indexOf(":") + 1)}</li>`).join("")}
       </ul>`
    );
  } else {
    replaceTyping(
      typing2,
      `<div class="msg-label">Sara · Leave Approval AI Agent</div>
       <p>Here’s what I found for you:</p>
       ${employeeCardHtml()}
       <p style="margin-top:10px">Everything looks complete — no missing information needed.</p>`
    );
  }

  await sleep(650);
  const typingConfirm = showTyping();
  await sleep(800);

  replaceTyping(
    typingConfirm,
    `<div class="msg-label">Sara · Leave Approval AI Agent</div>
     <p>Please confirm before I submit this (simulated) request:</p>
     ${confirmCardHtml(leave)}
     <p style="margin-top:10px">Reply <strong>Yes, submit</strong> to continue or <strong>No, cancel</strong>.</p>
     <p style="margin-top:8px;font-size:12px;color:#616161"><em>Simulated confirmation — mirrors the real Sara bot’s yes/no step. No Zoho call will be made.</em></p>`
  );

  state.status = "awaitingConfirm";
  state.busy = false;
  refreshChrome();
  Narrator.explain("awaitingConfirm");
}

async function handleSendRequest() {
  if (state.status !== "idle" || state.busy) return;
  const prompt = getSelectedPrompt();
  state.busy = true;
  setEmployeeControls();

  appendMessage({
    role: "user",
    avatar: "PS",
    html: `<div class="msg-label">Palki Sharma</div><p>${prompt.text}</p>`,
  });

  el.btnSendRequest.disabled = true;

  if (prompt.kind === "info") {
    await handleInfoPrompt(prompt);
    return;
  }

  await handleApplyPrompt(prompt);
}

async function handleConfirmYes() {
  if (state.status !== "awaitingConfirm" || state.busy) return;
  state.busy = true;
  setEmployeeControls();

  const leave = currentLeave();

  appendMessage({
    role: "user",
    avatar: "PS",
    html: `<div class="msg-label">Palki Sharma</div><p>Yes, submit</p>`,
  });

  const typing = showTyping();
  await sleep(900);

  replaceTyping(
    typing,
    `<div class="msg-label">Sara · Leave Approval AI Agent</div>
     <p>✅ <strong>Submitted</strong> (simulated).</p>
     <p>Your <strong>${leave.type}</strong> for <strong>${leave.datesShort}</strong> has been recorded as pending and sent to <strong>Priya</strong> for approval.</p>
     <p style="font-size:12px;color:#616161"><em>Demo only — no live Zoho People insert was performed.</em></p>
     <p>Open the <strong>Manager</strong> view to continue the demonstration.</p>`
  );

  state.status = "submitted";
  state.busy = false;
  refreshChrome();
  Narrator.explain("submitted");
}

async function handleConfirmNo() {
  if (state.status !== "awaitingConfirm" || state.busy) return;
  state.busy = true;
  setEmployeeControls();

  appendMessage({
    role: "user",
    avatar: "PS",
    html: `<div class="msg-label">Palki Sharma</div><p>No, cancel</p>`,
  });

  const typing = showTyping();
  await sleep(700);

  replaceTyping(
    typing,
    `<div class="msg-label">Sara · Leave Approval AI Agent</div>
     <p>Okay, cancelled. Nothing was applied.</p>
     <p style="font-size:12px;color:#616161"><em>Simulated cancellation — same safety behaviour as the real Sara bot.</em></p>
     <p>Click <strong>Reset Demo</strong> when you want to start again.</p>`
  );

  state.status = "cancelled";
  state.busy = false;
  refreshChrome();
  Narrator.explain("cancelled");
}

async function handleApprove() {
  if (state.status !== "submitted" || state.busy) return;
  state.busy = true;
  el.btnApprove.disabled = true;
  el.btnReject.disabled = true;

  await sleep(500);

  const leave = currentLeave();
  state.status = "approved";
  state.busy = false;
  refreshChrome();

  appendMessage({
    role: "agent",
    avatar: "SA",
    html: `<div class="msg-label">Sara · Leave Approval AI Agent</div>
       <p>🎉 <strong>Good news, Palki!</strong></p>
       <p>Your <strong>${leave.type}</strong> for <strong>${leave.datesShort}</strong> has been <strong>approved</strong> by Priya.</p>
       <p style="font-size:12px;color:#616161"><em>Simulated employee notification — not a live Teams message.</em></p>
       <p>You can open the <strong>Zoho Record</strong> view to see the illustrative leave entry.</p>`,
  });

  setProgress(4);
  Narrator.explain("approved");
}

async function handleReject() {
  if (state.status !== "submitted" || state.busy) return;
  state.busy = true;
  el.btnApprove.disabled = true;
  el.btnReject.disabled = true;

  await sleep(500);

  const leave = currentLeave();
  state.status = "rejected";
  state.busy = false;
  refreshChrome();

  appendMessage({
    role: "agent",
    avatar: "SA",
    html: `<div class="msg-label">Sara · Leave Approval AI Agent</div>
       <p>Your <strong>${leave.type}</strong> for <strong>${leave.datesShort}</strong> was <strong>rejected</strong> by Priya.</p>
       <p>Please contact your manager if you need more context.</p>
       <p style="font-size:12px;color:#616161"><em>Simulated employee notification — not a live Teams message.</em></p>
       <p>You can open the <strong>Zoho Record</strong> view to see the illustrative leave entry.</p>`,
  });

  setProgress(4);
  Narrator.explain("rejected");
}

function updateMuteButton() {
  if (!el.btnToggleMute) return;
  el.btnToggleMute.textContent = state.audioMuted ? "Unmute audio" : "Mute audio";
}

function playIntroAudio() {
  Narrator.speak(NARRATION.intro, {
    captionEl: el.introCaption,
    key: "intro",
    force: true,
  });
}

let introFallbackTimer = null;

function startDemo() {
  if (state.demoStarted) return;

  // Second click while intro audio is playing → skip into the demo
  if (state.introPlaying) {
    if (introFallbackTimer) clearTimeout(introFallbackTimer);
    Narrator.stop();
    enterDemoWorkspace();
    return;
  }

  const playIntro = el.introAudioEnabled?.checked !== false;
  Narrator.stop();

  if (playIntro && Narrator.supported) {
    state.introPlaying = true;
    let opened = false;
    const openOnce = () => {
      if (opened || state.demoStarted) return;
      opened = true;
      if (introFallbackTimer) clearTimeout(introFallbackTimer);
      enterDemoWorkspace();
    };
    introFallbackTimer = setTimeout(openOnce, 24000);
    const utter = new SpeechSynthesisUtterance(NARRATION.intro);
    utter.rate = 1.02;
    const voice = Narrator.pickVoice();
    if (voice) utter.voice = voice;
    if (el.introCaption) el.introCaption.textContent = NARRATION.intro;
    utter.onend = openOnce;
    utter.onerror = openOnce;
    window.speechSynthesis.speak(utter);
    if (el.btnStartDemo) {
      el.btnStartDemo.textContent = "Skip intro & enter demo";
    }
    return;
  }

  enterDemoWorkspace();
}

function enterDemoWorkspace() {
  state.introPlaying = false;
  state.demoStarted = true;
  if (el.btnStartDemo) {
    el.btnStartDemo.disabled = false;
    el.btnStartDemo.textContent = "Start interactive demo";
  }
  setVisible(el.introScreen, false);
  setVisible(el.app, true);
  resetDemo({ speak: !RECORD_MODE && !state.audioMuted });
}

function resetDemo({ speak = true } = {}) {
  Narrator.stop();
  state.status = "idle";
  state.busy = false;
  state.selectedPromptId = "casual-2day";
  state.activeLeave = null;
  el.employeeMessages.innerHTML = "";
  el.employeeInput.value = getSelectedPrompt().text;
  el.btnApprove.disabled = false;
  el.btnReject.disabled = false;
  switchView("employee");

  appendMessage({
    role: "agent",
    avatar: "SA",
    html: `<div class="msg-label">Sara · Leave Approval AI Agent</div>
       <p>Hi Palki — I’m your Leave Approval AI Agent (simulated demo).</p>
       <p>Pick any leave prompt below — casual leave, sick leave, half-day, privilege leave, leave balance, or help — then click <strong>Send</strong>.</p>
       <p style="font-size:12px;color:#616161"><em>This interface mimics Microsoft Teams for recording. It is not connected to Azure, Teams, or Zoho.</em></p>`,
  });

  if (speak && state.demoStarted) {
    Narrator.explain("employeeStart");
  }
}

function bindEvents() {
  el.btnSendRequest.addEventListener("click", handleSendRequest);
  el.btnConfirmYes.addEventListener("click", handleConfirmYes);
  el.btnConfirmNo.addEventListener("click", handleConfirmNo);
  el.btnApprove.addEventListener("click", handleApprove);
  el.btnReject.addEventListener("click", handleReject);
  el.btnReset.addEventListener("click", () => resetDemo({ speak: true }));

  el.btnStartDemo?.addEventListener("click", startDemo);
  el.btnReplayIntro?.addEventListener("click", () => {
    state.audioMuted = false;
    updateMuteButton();
    playIntroAudio();
  });

  el.btnToggleMute?.addEventListener("click", () => {
    state.audioMuted = !state.audioMuted;
    if (state.audioMuted) Narrator.stop();
    updateMuteButton();
    if (el.narratorCaption) {
      el.narratorCaption.textContent = state.audioMuted
        ? "Audio muted. Captions will still appear when you replay an explanation."
        : "Audio unmuted. Explanations will play at each step.";
    }
  });

  el.btnReplayNarration?.addEventListener("click", () => {
    const key = state.lastNarrationKey || "employeeStart";
    const wasMuted = state.audioMuted;
    state.audioMuted = false;
    updateMuteButton();
    Narrator.explain(key);
    // Keep unmuted after intentional replay
    if (wasMuted) {
      /* user explicitly asked to hear it */
    }
  });

  document.querySelectorAll(".view-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchViewAndNarrate(tab.dataset.view));
  });

  document.querySelectorAll("[data-go]").forEach((node) => {
    node.addEventListener("click", () => switchViewAndNarrate(node.dataset.go));
  });

  document.querySelectorAll(".rail-item").forEach((item) => {
    item.addEventListener("click", () => {
      document.querySelectorAll(".rail-item").forEach((n) => n.classList.remove("active"));
      item.classList.add("active");
    });
  });
}

bindEvents();
updateMuteButton();

// ?record=1 → mute speech, skip intro, enter Teams UI ready for automated recording
if (RECORD_MODE) {
  state.audioMuted = true;
  updateMuteButton();
  if (el.introAudioEnabled) el.introAudioEnabled.checked = false;
  // Small delay so the first frame shows the intro briefly, then enter
  setTimeout(() => {
    if (!state.demoStarted) enterDemoWorkspace();
  }, 900);
}
