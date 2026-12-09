// Sara: Teams bot that applies leave in Zoho People for the person messaging her.
import { AgentApplication, MemoryStorage } from '@microsoft/agents-hosting';
import { startServer } from '@microsoft/agents-hosting-express';
import { getUserEmail } from './graph.js';
import { findEmployeeByEmail, getLeaveTypes, applyLeave } from './zoho.js';
import { understand } from './ai.js';

const agent = new AgentApplication({ storage: new MemoryStorage() });

// Pending confirmations, keyed by the Teams user's Microsoft ID. Expire after 10 minutes.
const pending = new Map();
const PENDING_TTL = 10 * 60 * 1000;

const fmt = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function log(event, details) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...details }));
}

agent.onActivity('message', async (context) => {
  const activity = context.activity;
  const aadId = activity.from?.aadObjectId;

  // Only serve people from our own Microsoft tenant.
  const tenant = activity.conversation?.tenantId || activity.channelData?.tenant?.id;
  if (process.env.tenantId && tenant && tenant !== process.env.tenantId) {
    await context.sendActivity("Sorry, I only work for our organisation's employees.");
    return;
  }

  // Remove the "@Sara" mention from the text.
  const text = (activity.text || '').replace(/<at>.*?<\/at>/gi, '').trim();
  if (!text) {
    await context.sendActivity('Hi! Tell me something like "apply casual leave on 19 October".');
    return;
  }

  try {
    // 1. Who is this? (from Teams identity, never from the message text)
    const me = await getUserEmail(aadId);

    // 2. Waiting for a yes/no?
    const p = pending.get(aadId);
    if (p && Date.now() - p.createdAt < PENDING_TTL) {
      if (/^(y|yes|yep|yeah|ok|okay|confirm|sure|go ahead)\b/i.test(text)) {
        pending.delete(aadId);
        const result = await applyLeave(p.request);
        log('apply_leave', { email: me.email, request: p.request, result });
        if (result.ok) {
          await context.sendActivity(
            `✅ Done. Your ${p.typeName} for ${p.summary} has been submitted in Zoho People and sent to your reporting manager for approval.`
          );
        } else {
          await context.sendActivity(`❌ Zoho didn't accept it: ${result.error}`);
        }
        return;
      }
      if (/^(n|no|nope|cancel|stop)\b/i.test(text)) {
        pending.delete(aadId);
        await context.sendActivity('Okay, cancelled. Nothing was applied.');
        return;
      }
      pending.delete(aadId); // anything else = treat as a new request
    }

    // 3. Find them in Zoho
    const employee = await findEmployeeByEmail(me.email);
    if (!employee) {
      await context.sendActivity(
        `I couldn't find a Zoho People employee with the email ${me.email}. Please ask HR to check your email in Zoho matches your Teams email.`
      );
      return;
    }
    const types = await getLeaveTypes(employee.recordId);

    // 4. Understand the message
    const ask = await understand(text, types.map((t) => t.name));

    if (ask.on_behalf_of_someone_else) {
      await context.sendActivity("I can only apply leave for you, the person messaging me. Your colleague can message me themselves.");
      return;
    }

    if (ask.intent === 'list_leave_types' || ask.intent === 'help' || ask.intent === 'other') {
      const list = types
        .map((t) => `• ${t.name}${t.balance != null ? ` (balance: ${t.balance})` : ''}`)
        .join('\n');
      await context.sendActivity(
        `I can apply leave for you in Zoho People. Try: "apply casual leave on 19 October" or "sick leave tomorrow, first half".\n\nYour leave types:\n${list}`
      );
      return;
    }

    if (!ask.from) {
      await context.sendActivity('Which date(s) do you want leave for?');
      return;
    }
    const from = ask.from;
    const to = ask.to || ask.from;
    if (to < from) {
      await context.sendActivity("The end date is before the start date. Can you tell me the dates again?");
      return;
    }
    if (ask.half_day && from !== to) {
      await context.sendActivity('Half-day leave can only be for a single date. Please send one request per day.');
      return;
    }

    const type = types.find((t) => t.name?.toLowerCase() === (ask.leave_type || '').toLowerCase());
    if (!type) {
      await context.sendActivity(
        `Which leave type? ${types.map((t) => t.name).join(', ')}.\n(Please send the full request again, e.g. "casual leave on ${fmt(from)}".)`
      );
      return;
    }

    // 5. Confirm before doing anything
    const summary =
      from === to
        ? `${fmt(from)}${ask.half_day ? ` (${ask.half_day} half)` : ''}`
        : `${fmt(from)} to ${fmt(to)}`;
    pending.set(aadId, {
      createdAt: Date.now(),
      typeName: type.name,
      summary,
      request: {
        recordId: employee.recordId,
        leaveTypeId: type.id,
        from,
        to,
        halfDay: ask.half_day,
        reason: ask.reason,
      },
    });
    await context.sendActivity(
      `Please confirm, ${employee.name || me.name}:\n\n**${type.name}** on **${summary}**${ask.reason ? `\nReason: ${ask.reason}` : ''}\n\nReply **yes** to apply or **no** to cancel.`
    );
  } catch (err) {
    log('error', { aadId, message: err.message });
    await context.sendActivity(`Something went wrong: ${err.message}`);
  }
});

startServer(agent);
