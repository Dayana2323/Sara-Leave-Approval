#!/usr/bin/env python3
"""Generate docs/Sara-OpenClaw-User-Guide.pdf — one-by-one live step order."""

from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    HRFlowable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

OUT = Path(__file__).resolve().parent / "Sara-OpenClaw-User-Guide.pdf"

INK = HexColor("#0A1020")
MUTED = HexColor("#5B6472")
LINE = HexColor("#D0D7DE")
SOFT = HexColor("#EEF2F6")
ACCENT = HexColor("#1B4F72")
WARN_BG = HexColor("#FFF8C5")
WARN_BD = HexColor("#D4A72C")
WHITE = HexColor("#FFFFFF")
COVER_SUB = HexColor("#C9D1D9")
STEP_BG = HexColor("#E8F1F8")

styles = getSampleStyleSheet()
_style_defs = [
    ("CoverTitle", dict(fontName="Helvetica-Bold", fontSize=20, leading=26, textColor=WHITE, spaceAfter=6)),
    ("CoverSub", dict(fontName="Helvetica", fontSize=10.5, leading=14, textColor=COVER_SUB, spaceAfter=3)),
    ("H1Doc", dict(fontName="Helvetica-Bold", fontSize=13, leading=16, textColor=INK, spaceBefore=12, spaceAfter=5)),
    ("BodyDoc", dict(fontName="Helvetica", fontSize=9.5, leading=13, textColor=INK, spaceAfter=5)),
    ("BodyTight", dict(fontName="Helvetica", fontSize=9, leading=12, textColor=INK, spaceAfter=3)),
    ("Why", dict(fontName="Helvetica-Oblique", fontSize=9, leading=12, textColor=MUTED, spaceAfter=4)),
    ("BulletDoc", dict(fontName="Helvetica", fontSize=9, leading=12, textColor=INK, leftIndent=8, spaceAfter=2)),
    ("CodeDoc", dict(fontName="Courier", fontSize=8, leading=11, textColor=INK, backColor=SOFT, leftIndent=3, rightIndent=3, spaceBefore=3, spaceAfter=5)),
    ("TableCell", dict(fontName="Helvetica", fontSize=8.5, leading=11, textColor=INK)),
    ("TableHead", dict(fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=MUTED)),
    ("NoteDoc", dict(fontName="Helvetica", fontSize=8.5, leading=11, textColor=INK)),
    ("StepTitle", dict(fontName="Helvetica-Bold", fontSize=11, leading=14, textColor=INK)),
    ("FootDoc", dict(fontName="Helvetica", fontSize=8, leading=10, textColor=MUTED, alignment=TA_CENTER)),
]
for name, kwargs in _style_defs:
    base = {} if "alignment" in kwargs else {"alignment": TA_LEFT}
    styles.add(ParagraphStyle(name=name, **base, **kwargs))


def hr():
    return HRFlowable(width="100%", thickness=1, color=LINE, spaceBefore=2, spaceAfter=6)


def p(text, style="BodyDoc"):
    return Paragraph(text, styles[style])


def code_block(text):
    safe = (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("\n", "<br/>")
    )
    return Paragraph(f"<font face='Courier' size='8'>{safe}</font>", styles["CodeDoc"])


def bullet(text):
    return Paragraph(f"• {text}", styles["BulletDoc"])


def step_banner(num, title):
    t = Table(
        [[Paragraph(f"<b>Step {num}</b> — {title}", styles["StepTitle"])]],
        colWidths=[170 * mm],
    )
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), STEP_BG),
                ("BOX", (0, 0), (-1, -1), 1, ACCENT),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ]
        )
    )
    return t


def warn_box(text):
    t = Table(
        [[Paragraph(text, styles["NoteDoc"])]],
        colWidths=[170 * mm],
    )
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), WARN_BG),
                ("BOX", (0, 0), (-1, -1), 1, WARN_BD),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    return t


def styled_table(rows, col_widths):
    data = []
    for i, row in enumerate(rows):
        style = styles["TableHead"] if i == 0 else styles["TableCell"]
        data.append([Paragraph(cell, style) for cell in row])
    t = Table(data, colWidths=col_widths)
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), SOFT),
                ("BOX", (0, 0), (-1, -1), 0.5, LINE),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, LINE),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return t


def add_step(story, num, title, why, did, done, code=None, note=None):
    story.append(Spacer(1, 8))
    story.append(step_banner(num, title))
    story.append(Spacer(1, 4))
    story.append(p(f"<b>Why:</b> {why}", "Why"))
    story.append(p("<b>What you did next:</b>", "BodyTight"))
    for item in did:
        story.append(bullet(item))
    if code:
        story.append(code_block(code))
    if note:
        story.append(Spacer(1, 3))
        story.append(warn_box(note))
    story.append(p(f"<b>Done when:</b> {done}", "BodyTight"))


def build():
    story = []

    cover = Table(
        [
            [Paragraph("Sara Leave Agent", styles["CoverTitle"])],
            [Paragraph("Simple OpenClaw User Guide — Step by Step", styles["CoverSub"])],
            [
                Paragraph(
                    "Exact order of what you did · live path only · for others building agents like this<br/>"
                    "18 Dec 2026 · GOAI",
                    styles["CoverSub"],
                )
            ],
        ],
        colWidths=[170 * mm],
    )
    cover.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), INK),
                ("LEFTPADDING", (0, 0), (-1, -1), 16),
                ("RIGHTPADDING", (0, 0), (-1, -1), 16),
                ("TOPPADDING", (0, 0), (0, 0), 16),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 14),
                ("TOPPADDING", (0, 1), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -2), 2),
            ]
        )
    )
    story.append(cover)
    story.append(Spacer(1, 8))

    story.append(
        p(
            "Read this <b>from Step 1 to the last step</b>. Each step is what you did "
            "<b>after</b> the one before. Only the live / working path is included."
        )
    )
    story.append(
        p(
            "<b>Big idea:</b> Employee talks to Sara in Teams → OpenClaw receives the message → "
            "Sara files leave in Zoho → manager approves in Zoho (not inside Sara)."
        )
    )

    # Quick map
    story.append(p("Quick map of the order", "H1Doc"))
    story.append(hr())
    story.append(
        styled_table(
            [
                ["#", "After this…", "You did this next"],
                ["1", "Start", "Confirm Microsoft app ID (Entra)"],
                ["2", "Step 1", "Create Teams-managed bot in Developer Portal"],
                ["3", "Step 2", "Put Bot Id + secret into Sara files"],
                ["4", "Step 3", "Get Graph email permission (admin)"],
                ["5", "Step 4", "Connect Zoho People"],
                ["6", "Step 5", "Build OpenClaw folder (like Pari)"],
                ["7", "Step 6", "Start Docker on port 3979"],
                ["8", "Step 7", "Start ngrok (public HTTPS URL)"],
                ["9", "Step 8", "Paste Bot endpoint in Developer Portal + Save"],
                ["10", "Step 9", "Install Teams app + test help"],
                ["11", "Step 10", "Harden Sara (sessions, confirm, lists, etc.)"],
                ["12", "Step 11", "Safety checks (secret rotate, smoke, privacy URLs)"],
            ],
            [12 * mm, 28 * mm, 130 * mm],
        )
    )

    # ---- STEPS IN ORDER ----
    story.append(p("The steps (one by one)", "H1Doc"))
    story.append(hr())

    add_step(
        story,
        1,
        "Confirm Sara’s Microsoft ID (Entra)",
        "Sara needs a Microsoft app identity so Teams and Graph trust her.",
        [
            "Opened <font face='Courier'>entra.microsoft.com</font> → Applications → App registrations.",
            "Opened Sara’s app (live name: <b>Sara-Openclaw</b>).",
            "Copied Application (client) ID and Directory (tenant) ID.",
            "Checked Certificates & secrets (create a new secret if expired; copy Value once).",
        ],
        "You have App ID + Tenant ID + a working secret Value ready for later.",
    )

    add_step(
        story,
        2,
        "Create the bot in Teams Developer Portal (not Azure Bot)",
        "This is the phone line from Teams chat to your server. You chose Pari’s way: "
        "set this in the <b>Developer Portal</b>, not Azure Bot Configuration.",
        [
            "Opened <font face='Courier'>https://dev.teams.microsoft.com/</font>.",
            "Went to <b>Tools → Bot management</b>.",
            "Opened tab <b>Teams-managed bots</b> (not Azure-managed).",
            "Created / opened bot <b>Sara-Openclaw</b> "
            "(new Teams-managed bot if an older one showed “Bot not found”).",
            "Opened <b>Client secrets</b> → created a secret → copied the Value once.",
            "Copied the <b>Bot Id</b>. Live Id: "
            "<font face='Courier'>4a0a0a25-f71c-41ae-b2a1-46b9843c0860</font>.",
        ],
        "Sara-Openclaw exists as a Teams-managed bot with a Bot Id and a secret Value.",
        note="<b>Do not use</b> Azure Portal → Azure Bot → Configuration for Sara’s messaging URL. "
        "That is not the live path you used.",
    )

    add_step(
        story,
        3,
        "Put the same Bot Id and secret into Sara’s files",
        "OpenClaw, the Teams zip, and Microsoft must all use the <b>same</b> Bot Id. "
        "If they differ, Teams can send messages but Sara cannot reply.",
        [
            "In <font face='Courier'>openclaw/.env</font> set "
            "<font face='Courier'>MSTEAMS_APP_ID</font>, "
            "<font face='Courier'>MSTEAMS_APP_PASSWORD</font> (secret Value), and "
            "<font face='Courier'>MSTEAMS_TENANT_ID</font> "
            "(live tenant: <font face='Courier'>bcf1b4cd-030f-407d-b619-8beff8e53076</font>).",
            "Made sure <font face='Courier'>openclaw/openclaw.json</font> Teams appId uses that same Id.",
            "Made sure <font face='Courier'>teams-app/manifest.json</font> "
            "<font face='Courier'>id</font> and <font face='Courier'>bots[0].botId</font> match.",
        ],
        "One Bot Id everywhere: .env, openclaw.json, and manifest.",
        note="After any Bot Id change later, rebuild with "
        "<font face='Courier'>docker compose up -d --build --force-recreate</font> "
        "so JWT audience matches.",
    )

    add_step(
        story,
        4,
        "Allow Sara to read work email (Graph admin consent)",
        "Sara must know who is talking from Teams identity — never from a typed name.",
        [
            "In Entra → Sara’s app → API permissions.",
            "Added Microsoft Graph → Application permission → <b>User.Read.All</b>.",
            "Admin clicked <b>Grant admin consent</b> until it showed green Granted.",
        ],
        "User.Read.All shows green “Granted for …”.",
    )

    add_step(
        story,
        5,
        "Connect Zoho People",
        "Leave is saved and approved in Zoho. Sara’s skill needs Zoho API access.",
        [
            "Opened Zoho API Console (India: <font face='Courier'>api-console.zoho.in</font>) → Self Client.",
            "Used scopes: ZOHOPEOPLE.forms.ALL, ZOHOPEOPLE.leave.ALL, ZOHOPEOPLE.employee.READ.",
            "Got a refresh token and put into <font face='Courier'>openclaw/.env</font>: "
            "ZOHO_DC, ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN, ZOHO_DATE_FORMAT.",
            "Live values used: ZOHO_DC=zoho.in, ZOHO_DATE_FORMAT=dd-MMM-yyyy.",
            "Ran safe check (applies nothing): "
            "<font face='Courier'>npm run check-zoho -- your.email@company.com</font>.",
        ],
        "check-zoho finds the employee and lists leave types. No leave is created by that test.",
    )

    add_step(
        story,
        6,
        "Build OpenClaw Sara (same shape as Pari, leave behaviour)",
        "OpenClaw runs the chat. You write rules + a skill tool instead of growing long Node chat code.",
        [
            "Created <font face='Courier'>openclaw/</font> like Pari: openclaw.json, Dockerfile, "
            "docker-compose.yml, docker-entrypoint.sh, workspace files.",
            "Wrote rules in AGENTS.md / SOUL.md / IDENTITY.md / USER.md "
            "(always reply; yes/no before apply; refuse on-behalf).",
            "Built skill <font face='Courier'>workspace/skills/zoho-leave/</font> as a <b>shell CLI</b> "
            "(not a fake dispatch_action tool).",
            "Filled OpenRouter key + model (gpt-4o-mini) + COMPANY_TIMEZONE=Asia/Kolkata in .env.",
            "Live commands: whoami, resolve-me, find-employee, list-types, list-leaves, "
            "preview-leave, apply-leave, preview-cancel, cancel-leave, help.",
        ],
        "openclaw/ exists with rules + zoho-leave skill + secrets filled.",
        code=(
            "# How Sara must call Zoho (cwd = workspace):\n"
            "node skills/zoho-leave/leave_tool.js <command> [options]\n"
            "# Never call zoho-leave.* as a dispatch_action tool id"
        ),
        note="apply-leave and cancel-leave require <font face='Courier'>--confirmed yes</font> "
        "only after the user says yes in Teams.",
    )

    add_step(
        story,
        7,
        "Start OpenClaw with Docker on port 3979",
        "Teams will send messages to OpenClaw’s Teams webhook on port <b>3979</b>. "
        "(Port <b>18790</b> is the OpenClaw gateway — do not put that in the endpoint.)",
        [
            "Filled remaining keys in <font face='Courier'>openclaw/.env</font> "
            "(including OPENCLAW_GATEWAY_TOKEN).",
            "Fixed Docker volumes: mount only workspace, openclaw.json, and "
            "data/state + logs + agents + client — <b>not</b> all of data/ over OpenClaw "
            "(that caused MODULE_NOT_FOUND).",
            "Set private folder permissions, then started Docker.",
        ],
        "Container sara-teams-agent is running and port 3979 is listening.",
        code=(
            "cd openclaw\n"
            "chmod 700 data/client data/state data/agents\n"
            "docker compose up -d --build\n"
            "docker compose logs -f"
        ),
    )

    add_step(
        story,
        8,
        "Make a public HTTPS URL with ngrok",
        "Your laptop is private. Teams on the internet cannot reach localhost. "
        "ngrok creates a temporary public HTTPS address that forwards to port 3979.",
        [
            "Opened a <b>second</b> terminal (keep Docker logs in the first).",
            "Ran ngrok pointed at 3979.",
            "Copied the HTTPS host ngrok showed. The host used while proving Sara was "
            "<font face='Courier'>https://encode-phrasing-exert.ngrok-free.dev</font>.",
        ],
        "ngrok is online and forwarding to localhost:3979.",
        code="ngrok http 3979",
        note="If ngrok restarts and the host name changes, you must update the Developer Portal "
        "endpoint again (next step).",
    )

    add_step(
        story,
        9,
        "Paste the Bot endpoint address in Developer Portal and Save",
        "This tells Microsoft: “send every Sara chat message to this URL.” "
        "That URL is called the <b>Bot endpoint address</b> (messaging endpoint).",
        [
            "Built the full endpoint = ngrok HTTPS host + <font face='Courier'>/api/messages</font>.",
            "Went back to Developer Portal.",
            "Opened either: <b>Tools → Bot management → Sara-Openclaw</b>, "
            "or Sara app → <b>Configure → Bot</b>.",
            "Pasted the full URL into <b>Bot endpoint address</b>.",
            "Clicked <b>Save</b>.",
            "Kept OpenClaw running on 3979 while doing this.",
        ],
        "Endpoint is saved; later ngrok shows Microsoft-BotFramework POSTs to /api/messages.",
        code=(
            "https://encode-phrasing-exert.ngrok-free.dev/api/messages\n"
            "# shape: https://YOUR-NGROK-HOST/api/messages"
        ),
        note="<b>Tips from your setup:</b> OpenClaw + ngrok should already be up before Save. "
        "Click outside the box if Save stays grey. Always keep "
        "<font face='Courier'>/api/messages</font> at the end — not only the host. "
        "Never put port 18790 in this field.",
    )

    add_step(
        story,
        10,
        "Install the Teams app and prove Sara replies",
        "Sideload puts Sara in your Teams so you can chat. Prove the full path works.",
        [
            "Made the zip with only three root files (not a folder).",
            "Uploaded / sideloaded the zip in Teams.",
            "Opened Sara chat and sent <b>help</b>.",
            "Confirmed Sara replied (OpenClaw path working — not old npm start).",
            "Optional while testing: ask for leave → Sara shows summary → asks yes/no.",
        ],
        "Sara replies to help in Teams.",
        code=(
            "cd teams-app\n"
            "zip -X sara-app-prod.zip manifest.json color.png outline.png\n"
            "# live package version: 1.0.6"
        ),
    )

    add_step(
        story,
        11,
        "Harden the live agent (fixes that stayed)",
        "After first replies worked, you locked in safety and clarity fixes. "
        "These are part of the live code (host tests 22/22 PASS on 16 Dec 2026).",
        [
            "Set session.dmScope to per-channel-peer (each person has own Sara memory).",
            "Filtered leave lists so people only see their own leaves.",
            "Made Docker refuse to start if MSTEAMS_APP_PASSWORD is empty.",
            "Entrypoint runs openclaw doctor --fix on every start.",
            "Leave-only welcome prompts: help, leave types, my leaves.",
            "Teams-safe list numbering 1) 2) 3); paste teams_message as-is.",
            "Hard yes gate: apply-leave / cancel-leave need --confirmed yes.",
            "Manager reminders only via Zoho Reporting_To.MailID (no fuzzy name match).",
            "Manifest v1.0.6 leave commands (no Casual / Half day View prompts).",
        ],
        "Regression suite passes; behaviour matches AGENTS.md / leave_tool.js.",
    )

    add_step(
        story,
        12,
        "Safety checks before company publish",
        "Protect secrets and prove the happy path before wider use.",
        [
            "Rotated Teams client secret after it briefly appeared in .env.example; "
            "new value only in openclaw/.env; removed old secret; docker compose restart.",
            "Smoke test: help → leave types → my leaves → cancel preview → reply <b>no</b> first.",
            "Confirmed privacy/terms URLs (goai.solutions/privacy and /terms) and remade zip if needed.",
        ],
        "Secret only in .env; smoke path clean; production zip ready (v1.0.6).",
    )

    # End notes
    story.append(Spacer(1, 10))
    story.append(p("What is not live yet (so you do not mix it into the order above)", "H1Doc"))
    story.append(hr())
    story.append(
        warn_box(
            "These are <b>not</b> finished live steps — do not insert them into the sequence above as done:<br/>"
            "• Azure Container Apps always-on deploy (script <font face='Courier'>deploy-azure.sh</font> "
            "exists like Pari, but deploy was blocked — no Azure subscription on the builder account)<br/>"
            "• Company-wide Teams Admin Center publish as finished (zip is ready; org upload is admin work)<br/>"
            "• Cloudflare as production host<br/>"
            "• Old Node <font face='Courier'>npm start</font> as the live brain<br/><br/>"
            "<b>Live host today:</b> laptop Docker + ngrok + Developer Portal endpoint "
            "(Steps 7–9)."
        )
    )

    story.append(Spacer(1, 8))
    story.append(p("Useful files", "H1Doc"))
    story.append(hr())
    story.append(
        styled_table(
            [
                ["File", "Use"],
                ["openclaw/DEPLOYMENT_GUIDE.md", "Ports and Docker notes"],
                ["openclaw/openclaw.json", "Teams /api/messages on 3979"],
                ["openclaw/docker-compose.yml", "Correct volume mounts"],
                ["openclaw/workspace/AGENTS.md", "Sara’s rules"],
                ["openclaw/workspace/skills/zoho-leave/SKILL.md", "How to call leave CLI"],
                ["teams-app/manifest.json", "Teams package identity"],
            ],
            [78 * mm, 92 * mm],
        )
    )

    story.append(Spacer(1, 12))
    story.append(hr())
    story.append(
        p(
            "End — Sara OpenClaw guide · Steps 1→12 in order · 18 Dec 2026<br/>"
            "Also see: docs/Sara-Agent-Issues-Fixes-Test-Report.pdf",
            "FootDoc",
        )
    )

    def page_num(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(MUTED)
        canvas.drawCentredString(
            A4[0] / 2, 12 * mm, f"Sara OpenClaw User Guide · page {doc.page}"
        )
        canvas.restoreState()

    doc = SimpleDocTemplate(
        str(OUT),
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=14 * mm,
        bottomMargin=18 * mm,
        title="Sara OpenClaw User Guide — Step by Step",
        author="GOAI / Dayana P P",
    )
    doc.build(story, onFirstPage=page_num, onLaterPages=page_num)
    print(f"Wrote {OUT} ({OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    build()
