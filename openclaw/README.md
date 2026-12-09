# Sara on OpenClaw (Pari-style framework)

Employee **apply-leave** agent for Teams + Zoho People.

- **Framework copied from Pari:** `openclaw.json`, Docker, gateway ports, workspace files, skill CLI pattern.
- **Behavior is Sara’s:** identify via Graph, Zoho leave types, **yes/no before apply**, manager approval in Zoho.
- **Logic reused from:** `../src/graph.js` and `../src/zoho.js` (ported into `workspace/skills/zoho-leave/leave_tool.js`).

Start here: [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md)  
Human checklist: `../OpenClaw-Sara-Simple-Guide copy 2.html`
