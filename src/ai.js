// Uses an LLM (via OpenRouter) to turn "I want leave on 19th" into structured data.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({
  apiKey: process.env.OPENROUTER_API_KEY,
  baseURL: 'https://openrouter.ai/api',
});

function todayInCompanyTz() {
  const tz = process.env.COMPANY_TIMEZONE || 'Asia/Kolkata';
  const d = new Date();
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(d);
  return { iso, weekday };
}

const tool = {
  name: 'leave_request',
  description: 'Structured interpretation of the user message.',
  input_schema: {
    type: 'object',
    properties: {
      intent: {
        type: 'string',
        enum: ['apply_leave', 'list_leave_types', 'help', 'other'],
        description: 'What the user wants.',
      },
      from: { type: ['string', 'null'], description: 'Start date YYYY-MM-DD, or null if not given.' },
      to: { type: ['string', 'null'], description: 'End date YYYY-MM-DD (same as from for one day), or null.' },
      half_day: { type: ['string', 'null'], enum: ['first', 'second', null], description: 'Half day session if asked, else null.' },
      leave_type: { type: ['string', 'null'], description: 'The leave type name the user mentioned (pick the closest from the allowed list), or null.' },
      reason: { type: ['string', 'null'], description: 'Reason for leave if the user gave one, else null.' },
      on_behalf_of_someone_else: { type: 'boolean', description: 'True if the user asks to apply leave for another person.' },
    },
    required: ['intent', 'from', 'to', 'half_day', 'leave_type', 'reason', 'on_behalf_of_someone_else'],
  },
};

export async function understand(message, leaveTypeNames) {
  const { iso, weekday } = todayInCompanyTz();
  const res = await client.messages.create({
    model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
    max_tokens: 400,
    tools: [tool],
    tool_choice: { type: 'tool', name: 'leave_request' },
    system:
      `You read messages sent to an HR leave bot. Today is ${weekday}, ${iso}. ` +
      `Dates without a year mean the next upcoming occurrence. ` +
      `Allowed leave types: ${leaveTypeNames.join(', ') || '(unknown)'}. ` +
      `Only set leave_type if the user clearly indicated one; do not guess.`,
    messages: [{ role: 'user', content: message }],
  });
  const block = res.content.find((b) => b.type === 'tool_use');
  return block?.input ?? { intent: 'other' };
}
