# IndiaMART leads in Google Sheets

A script for people without a server. It asks IndiaMART's **Pull API** for new leads every 10 minutes and adds one row per lead to your Google Sheet, with a WhatsApp link that already has the buyer's name and product in the message.

You need a paid IndiaMART plan, because IndiaMART gives the key only to paying sellers.

1. In seller.indiamart.com, open Lead Manager > ⋮ > Import/Export Leads > Pull API and create a key.
2. Open a new Google Sheet. Click Extensions > Apps Script, paste [`Code.gs`](Code.gs) and save.
3. Reload the sheet. In the new **IndiaMART** menu, choose *1. Enter the key*, then *3. Get new leads every 10 minutes*.

*Bring in old leads too* fetches up to 365 days, one week at a time, because IndiaMART hands out seven days per call and answers once every five minutes. That takes about a day.

- A lead that is already in the sheet isn't added again.
- A buyer's text that starts with `=` or `+` is stored as text and never runs as a formula.
- The key is kept in your own Google account. Other people who edit the sheet don't see it.

**The guide, with old leads and the Excel download:** [IndiaMART leads in Google Sheets and Excel](https://workflowdecoded.in/indiamart-leads-to-google-sheets.html)

JustDial has no key for fetching leads. It sends each one to a web address, which is what [`receiver.mjs`](../receiver.mjs) in this repository is for.
