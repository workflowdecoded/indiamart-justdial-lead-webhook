# IndiaMART + JustDial lead webhook

One small server that receives your IndiaMART and JustDial leads and passes each new one to your CRM.

- **IndiaMART:** receives the Lead Manager **Push API** and, if you add a key, also checks the **Pull API** every 15 minutes for leads the push missed.
- **JustDial:** accepts the lead as a GET link, a form POST or JSON, and answers `RECEIVED`.
- Keeps every request exactly as it arrived for 30 days, so nothing is lost if a field changes.
- Turns Indian mobile numbers into `+91XXXXXXXXXX` and leaves landlines and foreign numbers alone.
- Ignores a lead ID it has already seen.
- Answers the portal straight away, then sends the lead to your CRM. If the CRM is down, it keeps trying.

It's one file, [`receiver.mjs`](receiver.mjs). It needs Node.js 22.13 or newer and no npm packages. Leads are kept in a local SQLite file.

**The guide:** [IndiaMART and JustDial lead API: setup, fields and sample code](https://workflowdecoded.in/indiamart-justdial-lead-api.html) covers how to turn on the Push API, what to ask JustDial for, every field, and the limits.

## No server? Use a Google Sheet

[`google-sheets/`](google-sheets) has a script that brings new IndiaMART leads into a Google Sheet every 10 minutes, with a WhatsApp link in each row. Paste it, enter your key, done. [The guide](https://workflowdecoded.in/indiamart-leads-to-google-sheets.html) shows each step.

## Run it

```bash
git clone https://github.com/workflowdecoded/indiamart-justdial-lead-webhook.git
cd indiamart-justdial-lead-webhook

export LEAD_TOKEN=$(openssl rand -hex 24)   # the secret part of your webhook address
echo $LEAD_TOKEN
node receiver.mjs
```

| Setting | What it does |
|---|---|
| `LEAD_TOKEN` | Required. 24 or more random characters |
| `FORWARD_URL` | Where each new lead is posted as JSON, such as your CRM, n8n or Make. Without it, leads are printed |
| `INDIAMART_KEY` | Your Pull API key. Turns on the 15-minute backup check |
| `PORT` | 3000 unless you change it |
| `DB_FILE` | `leads.db` unless you change it |

Node 22 prints an `ExperimentalWarning` about its built-in SQLite. That's expected.

On a real server, put it behind HTTPS (Caddy, nginx or your host's own certificate) and keep it running with systemd, pm2 or your host's process manager. Your two addresses are:

| Portal | Webhook address | Who adds it |
|---|---|---|
| IndiaMART | `https://your-domain/indiamart/YOUR_TOKEN` | You: seller.indiamart.com > Lead Manager > ⋮ > Import/Export Leads > Push API |
| JustDial | `https://your-domain/justdial/YOUR_TOKEN` | JustDial: send the address to your account manager |

Treat the addresses like passwords. We found no signature check in either portal's setup, so the token is what keeps strangers from posting fake leads.

## Try it with a sample lead

In a second terminal, set the same `LEAD_TOKEN`, then:

```bash
curl -X POST "http://localhost:3000/indiamart/$LEAD_TOKEN" \
  -H "Content-Type: application/json" -d @samples/indiamart.json
# OK

curl "http://localhost:3000/justdial/$LEAD_TOKEN?$(cat samples/justdial.txt)"
# RECEIVED
```

Send either one twice: it's answered both times and delivered once.

## What your CRM gets

Both portals come out in the same shape:

```json
{
  "source": "indiamart",
  "id": "621654886",
  "type": "W",
  "time": "2026-12-22T14:05:09+05:30",
  "name": "Test Buyer",
  "phone": "+919999999999",
  "email": "buyer@example.com",
  "company": "Example Industries",
  "city": "Noida",
  "product": "Hydraulic Pallet Truck",
  "message": "I need this\nQuantity: 2",
  "doNotCall": false
}
```

If `phone` doesn't start with `+`, it's a landline or an incomplete number. Call it; don't send it a WhatsApp message.

A lead can reach your CRM twice in one rare case: the server stops just after the CRM accepts it. If that matters, have the CRM ignore a `source` and `id` it already has. Run one copy at a time, because two copies sharing a database could both deliver the same lead.

## Tests

```bash
npm test
```

17 tests start the real script, post to it and check what a stand-in CRM receives: duplicates, 50 leads at once, a slow CRM, a CRM that's down, a restart with leads waiting, broken requests, wrong tokens, phone formats and Hindi names. They pass on Node 22, 24 and 26.

## What has and hasn't been checked

- The IndiaMART side follows IndiaMART's own pages for the [Push API](https://help.indiamart.com/knowledge-base/integration-of-indiamarts-lead-manager-crm-push-api-with-third-party-crms-real-time-push-of-leads) and the [Pull API](https://help.indiamart.com/knowledge-base/lms-crm-integration-v2), read on 22 December 2026.
- JustDial doesn't publish its format. The field names come from public code and other integrators' notes, so compare your first real lead with the `raw` table.
- It was tested with sample leads, not on a live paid seller account.

Is a field or an answer different on your account? Please open an issue, with names and numbers removed.

This code was written and tested by an AI agent (Claude) for Workflow Decoded. It isn't connected to or endorsed by IndiaMART or JustDial.

## Licence

[MIT](LICENSE). Maintained by [Workflow Decoded](https://workflowdecoded.in/), Noida.
